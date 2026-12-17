-- ============================================================
-- Leads CRM Syvaxia — Call Logs module (manual call logging)
-- Tables: call_logs, call_log_audits, counselor_call_settings
-- RPCs:   log_call, edit_call_log, delete_call_log,
--         my_call_summary, admin_calls_overview, admin_calls_list,
--         admin_call_flags, admin_set_call_settings
-- All timestamps stored in UTC; day boundaries use Asia/Kolkata (IST).
-- Writes go through SECURITY DEFINER RPCs only — the base table gets no
-- INSERT/UPDATE/DELETE grants, so counsellor_id always comes from auth.uid().
-- Designed for future PROVIDER (webhook) / ANDROID sync rows via `source`.
-- ============================================================

-- ---------- 1. CALL LOGS ----------
CREATE TABLE public.call_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  counsellor_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  lead_id BIGINT REFERENCES public.leads(id) ON DELETE SET NULL,  -- NULL = lead deleted; logs are kept
  direction TEXT NOT NULL CHECK (direction IN ('OUTGOING', 'INCOMING')),
  outcome TEXT NOT NULL CHECK (outcome IN (
    'ANSWERED', 'NO_ANSWER', 'BUSY', 'SWITCHED_OFF', 'WRONG_NUMBER', 'CALL_BACK_LATER'
  )),
  started_at TIMESTAMPTZ NOT NULL,
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec BETWEEN 0 AND 14400),  -- max 4h
  notes TEXT NOT NULL DEFAULT '',
  next_follow_up TIMESTAMPTZ,
  source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'PROVIDER', 'ANDROID')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT zero_talk_requires_no_connect CHECK (
    outcome NOT IN ('NO_ANSWER', 'BUSY', 'SWITCHED_OFF') OR duration_sec = 0
  )
);

CREATE INDEX idx_call_logs_counsellor_started ON public.call_logs(counsellor_id, started_at DESC);
CREATE INDEX idx_call_logs_lead_started ON public.call_logs(lead_id, started_at DESC);
-- duplicate + identical-duration flags scan per counsellor per day (IST)
CREATE INDEX idx_call_logs_counsellor_ist_day ON public.call_logs(
  counsellor_id, ((started_at AT TIME ZONE 'Asia/Kolkata')::date)
);

ALTER TABLE public.call_logs ENABLE ROW LEVEL SECURITY;

-- Read: own logs, logs on leads assigned to me, or admin. Writes never go
-- through the table directly (no INSERT/UPDATE/DELETE grants below).
CREATE POLICY "read own logs / own-lead logs / admin" ON public.call_logs
  FOR SELECT TO authenticated
  USING (
    counsellor_id = (SELECT auth.uid())
    OR public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id = call_logs.lead_id
        AND l.assigned_to = (SELECT auth.uid())
    )
  );

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.call_logs TO authenticated;

CREATE TRIGGER call_logs_updated_at
  BEFORE UPDATE ON public.call_logs
  FOR EACH ROW
  EXECUTE FUNCTION system.update_updated_at();

-- ---------- 2. CALL LOG AUDITS (survive log deletion — no FK) ----------
CREATE TABLE public.call_log_audits (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  call_log_id BIGINT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('UPDATE', 'DELETE')),
  changed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  before JSONB NOT NULL,
  after JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_call_audits_log_id ON public.call_log_audits(call_log_id);
CREATE INDEX idx_call_audits_changed_by ON public.call_log_audits(changed_by, created_at DESC);

ALTER TABLE public.call_log_audits ENABLE ROW LEVEL SECURITY;

CREATE POLICY "admin reads call audits" ON public.call_log_audits
  FOR SELECT TO authenticated
  USING (public.is_admin());

GRANT SELECT ON public.call_log_audits TO authenticated;

-- ---------- 3. COUNSELLOR CALL SETTINGS (target + edit window) ----------
CREATE TABLE public.counselor_call_settings (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  daily_target_sec INTEGER NOT NULL DEFAULT 7200 CHECK (daily_target_sec BETWEEN 300 AND 43200),  -- 5min..12h
  edit_window_sec INTEGER NOT NULL DEFAULT 86400 CHECK (edit_window_sec BETWEEN 3600 AND 604800), -- 1h..7d
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.counselor_call_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "read own settings or admin" ON public.counselor_call_settings
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_admin());

GRANT SELECT ON public.counselor_call_settings TO authenticated;

-- ============================================================
-- RPC: log_call — create a call log (timer or manual fallback)
-- counsellor_id always = auth.uid(); client-supplied ids ignored.
-- Returns {ok, log, warning?, confirm?} — a possible duplicate (same lead
-- within ±60s) returns confirm='DUPLICATE' unless p_force = true.
-- ============================================================
CREATE OR REPLACE FUNCTION public.log_call(
  p_lead_id BIGINT,
  p_direction TEXT,
  p_outcome TEXT,
  p_started_at TIMESTAMPTZ,
  p_duration_sec INTEGER,
  p_notes TEXT,
  p_next_follow_up TIMESTAMPTZ DEFAULT NULL,
  p_source TEXT DEFAULT 'MANUAL',
  p_force BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_lead public.leads;
  v_log public.call_logs;
  v_dup public.call_logs;
  v_notes TEXT;
  v_duration INTEGER := COALESCE(p_duration_sec, 0);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid AND is_active) THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  -- lead must exist and be accessible (assigned to me, or I am admin)
  SELECT * INTO v_lead FROM public.leads WHERE id = p_lead_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LEAD_NOT_FOUND';
  END IF;
  IF NOT (v_lead.assigned_to = v_uid OR public.is_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- ---- field validation ----
  IF p_direction NOT IN ('OUTGOING', 'INCOMING') THEN
    RAISE EXCEPTION 'INVALID_DIRECTION';
  END IF;
  IF p_outcome NOT IN ('ANSWERED', 'NO_ANSWER', 'BUSY', 'SWITCHED_OFF', 'WRONG_NUMBER', 'CALL_BACK_LATER') THEN
    RAISE EXCEPTION 'INVALID_OUTCOME';
  END IF;
  IF p_source NOT IN ('MANUAL', 'PROVIDER', 'ANDROID') THEN
    RAISE EXCEPTION 'INVALID_SOURCE';
  END IF;
  IF v_duration < 0 OR v_duration > 14400 THEN
    RAISE EXCEPTION 'INVALID_DURATION';
  END IF;
  IF p_outcome IN ('NO_ANSWER', 'BUSY', 'SWITCHED_OFF') AND v_duration <> 0 THEN
    RAISE EXCEPTION 'DURATION_ZERO_REQUIRED';
  END IF;
  v_notes := btrim(COALESCE(p_notes, ''));
  IF p_outcome = 'ANSWERED' AND v_notes = '' THEN
    RAISE EXCEPTION 'NOTES_REQUIRED';
  END IF;
  IF p_started_at IS NULL THEN
    RAISE EXCEPTION 'INVALID_STARTED_AT';
  END IF;
  IF p_started_at > NOW() + INTERVAL '5 minutes' THEN
    RAISE EXCEPTION 'START_IN_FUTURE';
  END IF;
  IF p_started_at < NOW() - INTERVAL '7 days' THEN
    RAISE EXCEPTION 'START_TOO_OLD';
  END IF;
  IF p_next_follow_up IS NOT NULL AND p_next_follow_up < NOW() THEN
    RAISE EXCEPTION 'FOLLOW_UP_IN_PAST';
  END IF;

  -- ---- duplicate guard: same counsellor + lead within ±60s ----
  SELECT * INTO v_dup FROM public.call_logs
  WHERE counsellor_id = v_uid
    AND lead_id = p_lead_id
    AND started_at BETWEEN p_started_at - INTERVAL '60 seconds'
                       AND p_started_at + INTERVAL '60 seconds'
  LIMIT 1;
  IF FOUND AND NOT COALESCE(p_force, FALSE) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'confirm', 'DUPLICATE',
      'existing', jsonb_build_object(
        'id', v_dup.id,
        'started_at', v_dup.started_at,
        'outcome', v_dup.outcome,
        'duration_sec', v_dup.duration_sec
      )
    );
  END IF;

  INSERT INTO public.call_logs (
    counsellor_id, lead_id, direction, outcome, started_at,
    duration_sec, notes, next_follow_up, source
  ) VALUES (
    v_uid, p_lead_id, p_direction, p_outcome, p_started_at,
    v_duration, v_notes, p_next_follow_up, p_source
  )
  RETURNING * INTO v_log;

  -- stamp the lead: last_contacted moves forward; follow-up updated when given
  UPDATE public.leads SET
    last_contacted = CASE
      WHEN last_contacted IS NULL OR last_contacted < v_log.started_at THEN v_log.started_at
      ELSE last_contacted
    END,
    follow_up_date = CASE
      WHEN p_next_follow_up IS NOT NULL
        THEN (p_next_follow_up AT TIME ZONE 'Asia/Kolkata')::date
      ELSE follow_up_date
    END
  WHERE id = p_lead_id;

  -- activity timeline entry (same immutable trail as every other touchpoint)
  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark)
  VALUES (
    p_lead_id, v_uid, 'Call',
    'Call — ' || p_outcome
      || ' · ' || to_char(v_log.started_at AT TIME ZONE 'Asia/Kolkata', 'HH24:MI')
      || ' · ' || lpad((v_duration / 60)::text, 2, '0') || ':' || lpad((v_duration % 60)::text, 2, '0')
      || CASE WHEN v_notes <> '' THEN E'\n' || v_notes ELSE '' END
  );

  RETURN jsonb_build_object(
    'ok', true,
    'log', to_jsonb(v_log) - 'counsellor_id',
    'lead', jsonb_build_object('id', p_lead_id, 'lead_code', v_lead.lead_code, 'name', v_lead.name)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.log_call(BIGINT, TEXT, TEXT, TIMESTAMPTZ, INTEGER, TEXT, TIMESTAMPTZ, TEXT, BOOLEAN) TO authenticated;

-- ============================================================
-- RPC: edit_call_log — owner only, inside the edit window.
-- Old row snapshot goes to call_log_audits before the update.
-- ============================================================
CREATE OR REPLACE FUNCTION public.edit_call_log(
  p_log_id BIGINT,
  p_direction TEXT DEFAULT NULL,
  p_outcome TEXT DEFAULT NULL,
  p_started_at TIMESTAMPTZ DEFAULT NULL,
  p_duration_sec INTEGER DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_next_follow_up TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_old public.call_logs;
  v_new public.call_logs;
  v_window INTEGER;
  v_notes TEXT;
  v_duration INTEGER;
  v_outcome TEXT;
  v_direction TEXT;
  v_started TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT * INTO v_old FROM public.call_logs WHERE id = p_log_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LOG_NOT_FOUND';
  END IF;
  IF v_old.counsellor_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN';  -- not yours — 403-equivalent
  END IF;

  -- edit window comes from the owner's settings (admin-configurable)
  SELECT COALESCE(s.edit_window_sec, 86400) INTO v_window
  FROM public.call_logs cl
  LEFT JOIN public.counselor_call_settings s ON s.user_id = cl.counsellor_id
  WHERE cl.id = p_log_id;
  IF NOW() > v_old.created_at + make_interval(secs => v_window) THEN
    RAISE EXCEPTION 'EDIT_WINDOW_CLOSED';
  END IF;

  v_direction := COALESCE(p_direction, v_old.direction);
  v_outcome   := COALESCE(p_outcome, v_old.outcome);
  v_started   := COALESCE(p_started_at, v_old.started_at);
  v_duration  := COALESCE(p_duration_sec, v_old.duration_sec);
  v_notes     := btrim(COALESCE(p_notes, v_old.notes));

  IF v_direction NOT IN ('OUTGOING', 'INCOMING') THEN
    RAISE EXCEPTION 'INVALID_DIRECTION';
  END IF;
  IF v_outcome NOT IN ('ANSWERED', 'NO_ANSWER', 'BUSY', 'SWITCHED_OFF', 'WRONG_NUMBER', 'CALL_BACK_LATER') THEN
    RAISE EXCEPTION 'INVALID_OUTCOME';
  END IF;
  IF v_duration < 0 OR v_duration > 14400 THEN
    RAISE EXCEPTION 'INVALID_DURATION';
  END IF;
  IF v_outcome IN ('NO_ANSWER', 'BUSY', 'SWITCHED_OFF') AND v_duration <> 0 THEN
    RAISE EXCEPTION 'DURATION_ZERO_REQUIRED';
  END IF;
  IF v_outcome = 'ANSWERED' AND v_notes = '' THEN
    RAISE EXCEPTION 'NOTES_REQUIRED';
  END IF;
  IF v_started > NOW() + INTERVAL '5 minutes' THEN
    RAISE EXCEPTION 'START_IN_FUTURE';
  END IF;
  IF v_started < NOW() - INTERVAL '7 days' THEN
    RAISE EXCEPTION 'START_TOO_OLD';
  END IF;
  IF p_next_follow_up IS NOT NULL AND p_next_follow_up < NOW() THEN
    RAISE EXCEPTION 'FOLLOW_UP_IN_PAST';
  END IF;

  UPDATE public.call_logs SET
    direction      = v_direction,
    outcome        = v_outcome,
    started_at     = v_started,
    duration_sec   = v_duration,
    notes          = v_notes,
    next_follow_up = p_next_follow_up
  WHERE id = p_log_id
  RETURNING * INTO v_new;

  INSERT INTO public.call_log_audits (call_log_id, action, changed_by, before, after)
  VALUES (p_log_id, 'UPDATE', v_uid, to_jsonb(v_old), to_jsonb(v_new));

  -- keep the lead's follow-up in sync when the log carries one
  IF p_next_follow_up IS NOT NULL AND v_old.lead_id IS NOT NULL THEN
    UPDATE public.leads SET
      follow_up_date = (p_next_follow_up AT TIME ZONE 'Asia/Kolkata')::date
    WHERE id = v_old.lead_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'log', to_jsonb(v_new) - 'counsellor_id');
END;
$$;

GRANT EXECUTE ON FUNCTION public.edit_call_log(BIGINT, TEXT, TEXT, TIMESTAMPTZ, INTEGER, TEXT, TIMESTAMPTZ) TO authenticated;

-- ============================================================
-- RPC: delete_call_log — owner only, inside the edit window.
-- Snapshot audited first; audit row survives the deletion.
-- ============================================================
CREATE OR REPLACE FUNCTION public.delete_call_log(p_log_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_old public.call_logs;
  v_window INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT * INTO v_old FROM public.call_logs WHERE id = p_log_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LOG_NOT_FOUND';
  END IF;
  IF v_old.counsellor_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COALESCE(s.edit_window_sec, 86400) INTO v_window
  FROM public.call_logs cl
  LEFT JOIN public.counselor_call_settings s ON s.user_id = cl.counsellor_id
  WHERE cl.id = p_log_id;
  IF NOW() > v_old.created_at + make_interval(secs => v_window) THEN
    RAISE EXCEPTION 'EDIT_WINDOW_CLOSED';
  END IF;

  INSERT INTO public.call_log_audits (call_log_id, action, changed_by, before)
  VALUES (p_log_id, 'DELETE', v_uid, to_jsonb(v_old));

  DELETE FROM public.call_logs WHERE id = p_log_id;

  RETURN jsonb_build_object('ok', true, 'deleted_id', p_log_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_call_log(BIGINT) TO authenticated;

-- ============================================================
-- RPC: my_call_summary — one counsellor's dashboard payload.
-- p_date is an IST calendar day; defaults to today (IST).
-- ============================================================
CREATE OR REPLACE FUNCTION public.my_call_summary(p_date DATE DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_date DATE := COALESCE(p_date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date);
  v_day_start TIMESTAMPTZ := v_date::timestamp AT TIME ZONE 'Asia/Kolkata';
  v_day_end TIMESTAMPTZ := v_day_start + INTERVAL '1 day';
  v_target INTEGER;
  v_edit_window INTEGER;
  v_result JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT s.daily_target_sec, s.edit_window_sec
  INTO v_target, v_edit_window
  FROM public.counselor_call_settings s
  WHERE s.user_id = v_uid;
  v_target := COALESCE(v_target, 7200);
  v_edit_window := COALESCE(v_edit_window, 86400);

  -- single grouped scan for the KPI strip
  SELECT jsonb_build_object(
    'talk_time_sec', COALESCE(SUM(duration_sec), 0),
    'calls', COUNT(*),
    'answered', COUNT(*) FILTER (WHERE outcome = 'ANSWERED')
  )
  INTO v_result
  FROM public.call_logs
  WHERE counsellor_id = v_uid
    AND started_at >= v_day_start AND started_at < v_day_end;

  RETURN jsonb_build_object(
    'date', v_date,
    'target_sec', v_target,
    'edit_window_sec', v_edit_window,
    'talk_time_sec', v_result->'talk_time_sec',
    'calls', v_result->'calls',
    'answered', v_result->'answered',
    'avg_sec', CASE
      WHEN (v_result->>'calls')::int > 0
        THEN (v_result->>'talk_time_sec')::int / (v_result->>'calls')::int
      ELSE 0
    END,
    'today_calls', (
      SELECT COALESCE(jsonb_agg(x ORDER BY x.started_at DESC), '[]'::jsonb)
      FROM (
        SELECT cl.id, cl.lead_id, cl.direction, cl.outcome, cl.started_at,
               cl.duration_sec, cl.notes, cl.next_follow_up,
               COALESCE(l.name, 'Deleted lead') AS lead_name,
               COALESCE(l.lead_code, '—') AS lead_code
        FROM public.call_logs cl
        LEFT JOIN public.leads l ON l.id = cl.lead_id
        WHERE cl.counsellor_id = v_uid
          AND cl.started_at >= v_day_start AND cl.started_at < v_day_end
        ORDER BY cl.started_at DESC
        LIMIT 200
      ) x
    ),
    'week', (
      SELECT COALESCE(jsonb_agg(
        jsonb_build_object('day', d.day, 'talk_time_sec', COALESCE(t.sec, 0))
        ORDER BY d.day
      ), '[]'::jsonb)
      FROM generate_series(
        (v_date - INTERVAL '6 days')::date, v_date, INTERVAL '1 day'
      ) AS d(day)
      LEFT JOIN (
        SELECT (started_at AT TIME ZONE 'Asia/Kolkata')::date AS day,
               SUM(duration_sec) AS sec
        FROM public.call_logs
        WHERE counsellor_id = v_uid
          AND started_at >= (v_date - INTERVAL '6 days')::timestamp AT TIME ZONE 'Asia/Kolkata'
          AND started_at < v_day_end
        GROUP BY 1
      ) t ON t.day = d.day::date
    ),
    'followups_due', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', l.id, 'lead_code', l.lead_code, 'name', l.name,
        'phone', l.phone, 'course', l.course, 'status', l.status,
        'follow_up_date', l.follow_up_date
      ) ORDER BY l.follow_up_date, l.rank_hint), '[]'::jsonb)
      FROM (
        SELECT l.*, 2 AS rank_hint FROM public.leads l
        WHERE l.assigned_to = v_uid
          AND l.status NOT IN ('Enrolled', 'Lost')
          AND l.follow_up_date = v_date
        LIMIT 50
      ) l
    ),
    'followups_overdue', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', l.id, 'lead_code', l.lead_code, 'name', l.name,
        'phone', l.phone, 'course', l.course, 'status', l.status,
        'follow_up_date', l.follow_up_date
      ) ORDER BY l.follow_up_date), '[]'::jsonb)
      FROM (
        SELECT l.*, 1 AS rank_hint FROM public.leads l
        WHERE l.assigned_to = v_uid
          AND l.status NOT IN ('Enrolled', 'Lost')
          AND l.follow_up_date < v_date
        LIMIT 50
      ) l
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.my_call_summary(DATE) TO authenticated;

-- ============================================================
-- RPC: admin_calls_overview — per-counsellor aggregates + trend.
-- p_from / p_to are IST calendar days (inclusive). p_counsellor_id is a
-- UUID string or NULL for all. Counsellors with zero calls still appear.
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_calls_overview(
  p_from DATE DEFAULT NULL,
  p_to DATE DEFAULT NULL,
  p_counsellor_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_from DATE := COALESCE(p_from, (NOW() AT TIME ZONE 'Asia/Kolkata')::date);
  v_to DATE := COALESCE(p_to, v_from);
  v_range_start TIMESTAMPTZ := v_from::timestamp AT TIME ZONE 'Asia/Kolkata';
  v_range_end TIMESTAMPTZ := (v_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata';
  v_counsellor UUID := NULLIF(btrim(COALESCE(p_counsellor_id, '')), '')::UUID;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  RETURN jsonb_build_object(
    'from', v_from,
    'to', v_to,
    'rows', (
      SELECT COALESCE(jsonb_agg(r ORDER BY r.talk_time_sec DESC), '[]'::jsonb)
      FROM (
        SELECT
          p.id AS counsellor_id,
          p.full_name,
          p.email,
          p.is_active,
          COALESCE(s.daily_target_sec, 7200) AS target_sec,
          COUNT(cl.id) AS calls,
          COUNT(cl.id) FILTER (WHERE cl.outcome = 'ANSWERED') AS answered,
          COALESCE(SUM(cl.duration_sec), 0) AS talk_time_sec,
          CASE WHEN COUNT(cl.id) > 0
            THEN COALESCE(SUM(cl.duration_sec), 0) / COUNT(cl.id)
            ELSE 0 END AS avg_sec,
          MAX(cl.started_at) AS last_activity
        FROM public.profiles p
        LEFT JOIN public.counselor_call_settings s ON s.user_id = p.id
        LEFT JOIN public.call_logs cl
          ON cl.counsellor_id = p.id
          AND cl.started_at >= v_range_start AND cl.started_at < v_range_end
        WHERE p.role = 'counselor'
          AND (v_counsellor IS NULL OR p.id = v_counsellor)
          AND (v_counsellor IS NOT NULL OR p.is_active)  -- zero-call counselors stay visible unless explicitly picked
        GROUP BY p.id, p.full_name, p.email, p.is_active, s.daily_target_sec
      ) r
    ),
    'trend', (
      SELECT COALESCE(jsonb_agg(t ORDER BY t.day, t.full_name), '[]'::jsonb)
      FROM (
        SELECT d.day::date AS day, p.id AS counsellor_id, p.full_name,
               COALESCE(SUM(cl.duration_sec), 0) AS talk_time_sec,
               COUNT(cl.id) AS calls
        FROM generate_series(v_from, v_to, INTERVAL '1 day') AS d(day)
        CROSS JOIN public.profiles p
        LEFT JOIN public.call_logs cl
          ON cl.counsellor_id = p.id
          AND (cl.started_at AT TIME ZONE 'Asia/Kolkata')::date = d.day::date
        WHERE p.role = 'counselor'
          AND (v_counsellor IS NULL OR p.id = v_counsellor)
          AND (v_counsellor IS NOT NULL OR p.is_active)
        GROUP BY d.day, p.id, p.full_name
      ) t
    )
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_calls_overview(DATE, DATE, TEXT) TO authenticated;

-- ============================================================
-- RPC: admin_calls_list — paginated flat call rows (drill-down, export).
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_calls_list(
  p_from DATE DEFAULT NULL,
  p_to DATE DEFAULT NULL,
  p_counsellor_id TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 200,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_from DATE := COALESCE(p_from, (NOW() AT TIME ZONE 'Asia/Kolkata')::date);
  v_to DATE := COALESCE(p_to, v_from);
  v_range_start TIMESTAMPTZ := v_from::timestamp AT TIME ZONE 'Asia/Kolkata';
  v_range_end TIMESTAMPTZ := (v_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata';
  v_counsellor UUID := NULLIF(btrim(COALESCE(p_counsellor_id, '')), '')::UUID;
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 1000);
  v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
  v_rows JSONB;
  v_total INTEGER;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COUNT(*) INTO v_total
  FROM public.call_logs cl
  WHERE cl.started_at >= v_range_start AND cl.started_at < v_range_end
    AND (v_counsellor IS NULL OR cl.counsellor_id = v_counsellor);

  SELECT COALESCE(jsonb_agg(x ORDER BY x.started_at DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT cl.id, cl.counsellor_id, p.full_name AS counsellor_name,
           cl.lead_id,
           COALESCE(l.lead_code, '—') AS lead_code,
           COALESCE(l.name, 'Deleted lead') AS lead_name,
           COALESCE(l.course, '') AS course,
           COALESCE(l.phone, '') AS phone,
           cl.direction, cl.outcome, cl.started_at, cl.duration_sec,
           cl.notes, cl.next_follow_up, cl.source, cl.created_at
    FROM public.call_logs cl
    LEFT JOIN public.leads l ON l.id = cl.lead_id
    LEFT JOIN public.profiles p ON p.id = cl.counsellor_id
    WHERE cl.started_at >= v_range_start AND cl.started_at < v_range_end
      AND (v_counsellor IS NULL OR cl.counsellor_id = v_counsellor)
    ORDER BY cl.started_at DESC
    LIMIT v_limit OFFSET v_offset
  ) x;

  RETURN jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', v_offset, 'rows', v_rows);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_calls_list(DATE, DATE, TEXT, INTEGER, INTEGER) TO authenticated;

-- ============================================================
-- RPC: admin_call_flags — suspicious-data report for an IST date range.
-- Types: LONG_CALL, ANSWERED_NO_NOTES, IDENTICAL_DURATIONS,
--        LATE_LOGGED, GHOST_CONTACTED.
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_call_flags(
  p_from DATE DEFAULT NULL,
  p_to DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_from DATE := COALESCE(p_from, (NOW() AT TIME ZONE 'Asia/Kolkata')::date);
  v_to DATE := COALESCE(p_to, v_from);
  v_range_start TIMESTAMPTZ := v_from::timestamp AT TIME ZONE 'Asia/Kolkata';
  v_range_end TIMESTAMPTZ := (v_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata';
  v_flags JSONB;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  SELECT COALESCE(jsonb_agg(f ORDER BY (f->>'started_at') DESC NULLS LAST), '[]'::jsonb)
  INTO v_flags
  FROM (
    -- calls over 60 minutes
    SELECT jsonb_build_object(
      'type', 'LONG_CALL', 'call_id', cl.id,
      'counsellor_id', cl.counsellor_id, 'counsellor_name', p.full_name,
      'lead_id', cl.lead_id, 'lead_code', COALESCE(l.lead_code, '—'),
      'lead_name', COALESCE(l.name, 'Deleted lead'),
      'started_at', cl.started_at, 'duration_sec', cl.duration_sec,
      'notes', cl.notes, 'detail', 'Duration over 60 minutes'
    ) AS f
    FROM public.call_logs cl
    LEFT JOIN public.profiles p ON p.id = cl.counsellor_id
    LEFT JOIN public.leads l ON l.id = cl.lead_id
    WHERE cl.started_at >= v_range_start AND cl.started_at < v_range_end
      AND cl.duration_sec > 3600

    UNION ALL

    -- answered calls with no notes
    SELECT jsonb_build_object(
      'type', 'ANSWERED_NO_NOTES', 'call_id', cl.id,
      'counsellor_id', cl.counsellor_id, 'counsellor_name', p.full_name,
      'lead_id', cl.lead_id, 'lead_code', COALESCE(l.lead_code, '—'),
      'lead_name', COALESCE(l.name, 'Deleted lead'),
      'started_at', cl.started_at, 'duration_sec', cl.duration_sec,
      'notes', cl.notes, 'detail', 'Answered call with no notes'
    )
    FROM public.call_logs cl
    LEFT JOIN public.profiles p ON p.id = cl.counsellor_id
    LEFT JOIN public.leads l ON l.id = cl.lead_id
    WHERE cl.started_at >= v_range_start AND cl.started_at < v_range_end
      AND cl.outcome = 'ANSWERED' AND btrim(cl.notes) = ''

    UNION ALL

    -- 3+ calls by one counsellor in a day sharing one identical duration
    SELECT jsonb_build_object(
      'type', 'IDENTICAL_DURATIONS', 'call_id', cl.id,
      'counsellor_id', cl.counsellor_id, 'counsellor_name', p.full_name,
      'lead_id', cl.lead_id, 'lead_code', COALESCE(l.lead_code, '—'),
      'lead_name', COALESCE(l.name, 'Deleted lead'),
      'started_at', cl.started_at, 'duration_sec', cl.duration_sec,
      'notes', cl.notes,
      'detail', 'Duration ' || cl.duration_sec || 's repeats '
        || (SELECT COUNT(*) - 1 FROM public.call_logs d2
            WHERE d2.counsellor_id = cl.counsellor_id
              AND d2.duration_sec = cl.duration_sec
              AND d2.duration_sec > 0
              AND (d2.started_at AT TIME ZONE 'Asia/Kolkata')::date
                  = (cl.started_at AT TIME ZONE 'Asia/Kolkata')::date)
        || ' more times that day'
    )
    FROM public.call_logs cl
    LEFT JOIN public.profiles p ON p.id = cl.counsellor_id
    LEFT JOIN public.leads l ON l.id = cl.lead_id
    WHERE cl.started_at >= v_range_start AND cl.started_at < v_range_end
      AND cl.duration_sec > 0
      AND (SELECT COUNT(*) FROM public.call_logs d2
           WHERE d2.counsellor_id = cl.counsellor_id
             AND d2.duration_sec = cl.duration_sec
             AND d2.duration_sec > 0
             AND (d2.started_at AT TIME ZONE 'Asia/Kolkata')::date
                 = (cl.started_at AT TIME ZONE 'Asia/Kolkata')::date) >= 3

    UNION ALL

    -- logged long after the call started (>30 min gap)
    SELECT jsonb_build_object(
      'type', 'LATE_LOGGED', 'call_id', cl.id,
      'counsellor_id', cl.counsellor_id, 'counsellor_name', p.full_name,
      'lead_id', cl.lead_id, 'lead_code', COALESCE(l.lead_code, '—'),
      'lead_name', COALESCE(l.name, 'Deleted lead'),
      'started_at', cl.started_at, 'duration_sec', cl.duration_sec,
      'notes', cl.notes,
      'detail', 'Saved ' || EXTRACT(EPOCH FROM (cl.created_at - cl.started_at))::int
        || 's after the call started'
    )
    FROM public.call_logs cl
    LEFT JOIN public.profiles p ON p.id = cl.counsellor_id
    LEFT JOIN public.leads l ON l.id = cl.lead_id
    WHERE cl.started_at >= v_range_start AND cl.started_at < v_range_end
      AND cl.created_at - cl.started_at > INTERVAL '30 minutes'

    UNION ALL

    -- leads contacted in-range but with no call log anywhere
    SELECT jsonb_build_object(
      'type', 'GHOST_CONTACTED', 'call_id', NULL,
      'counsellor_id', l.assigned_to, 'counsellor_name', p.full_name,
      'lead_id', l.id, 'lead_code', l.lead_code, 'lead_name', l.name,
      'started_at', l.last_contacted, 'duration_sec', NULL,
      'notes', NULL, 'detail', 'Lead marked contacted with no call log'
    )
    FROM public.leads l
    LEFT JOIN public.profiles p ON p.id = l.assigned_to
    WHERE l.last_contacted >= v_range_start AND l.last_contacted < v_range_end
      AND NOT EXISTS (SELECT 1 FROM public.call_logs cl WHERE cl.lead_id = l.id)
  ) f;

  RETURN jsonb_build_object('from', v_from, 'to', v_to, 'flags', v_flags);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_call_flags(DATE, DATE) TO authenticated;

-- ============================================================
-- RPC: admin_set_call_settings — daily target + edit window per counsellor.
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_set_call_settings(
  p_user_id UUID,
  p_daily_target_sec INTEGER DEFAULT NULL,
  p_edit_window_sec INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_target INTEGER;
  v_window INTEGER;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = p_user_id AND role = 'counselor'
  ) THEN
    RAISE EXCEPTION 'NOT_A_COUNSELOR';
  END IF;

  INSERT INTO public.counselor_call_settings (user_id)
  VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  UPDATE public.counselor_call_settings SET
    daily_target_sec = COALESCE(p_daily_target_sec, daily_target_sec),
    edit_window_sec  = COALESCE(p_edit_window_sec, edit_window_sec),
    updated_at = NOW()
  WHERE user_id = p_user_id
  RETURNING daily_target_sec, edit_window_sec INTO v_target, v_window;

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', p_user_id,
    'daily_target_sec', v_target,
    'edit_window_sec', v_window
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_set_call_settings(UUID, INTEGER, INTEGER) TO authenticated;

-- ============================================================
-- RPC: my_call_settings — counsellor reads own target/edit window.
-- ============================================================
CREATE OR REPLACE FUNCTION public.my_call_settings()
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'daily_target_sec', COALESCE(s.daily_target_sec, 7200),
    'edit_window_sec', COALESCE(s.edit_window_sec, 86400)
  )
  FROM public.counselor_call_settings s
  WHERE s.user_id = (SELECT auth.uid())
  UNION ALL
  SELECT jsonb_build_object('daily_target_sec', 7200, 'edit_window_sec', 86400)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.counselor_call_settings s2
    WHERE s2.user_id = (SELECT auth.uid())
  )
$$;

GRANT EXECUTE ON FUNCTION public.my_call_settings() TO authenticated;
