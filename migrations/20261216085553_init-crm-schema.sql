-- ============================================================
-- Leads CRM Syvaxia — initial schema
-- Tables: profiles (RBAC), leads, lead_remarks (append-only)
-- View:   crm_leads_view (exact 20-column reporting structure)
-- RPCs:   check_phone, create_lead, save_call_log, assign_lead,
--         ensure_profile, append_remark
-- All date math uses Asia/Kolkata (IST).
-- ============================================================

-- ---------- ENUM value tables are avoided; CHECK constraints used ----------

-- ---------- 1. PROFILES (RBAC) ----------
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'counselor' CHECK (role IN ('admin', 'counselor')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "authenticated can read profiles" ON public.profiles
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);

CREATE POLICY "users can insert own profile" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = (SELECT auth.uid()));

CREATE POLICY "users can update own profile" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));

-- role changes must go through admin RPC; revoke broad update, allow name only
REVOKE UPDATE ON public.profiles FROM anon, authenticated;
GRANT UPDATE (full_name) ON public.profiles TO authenticated;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT ON public.profiles TO authenticated;

-- ---------- 2. RBAC HELPERS (SECURITY DEFINER to avoid RLS recursion) ----------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = (SELECT auth.uid())
      AND role = 'admin'
      AND is_active
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT role FROM public.profiles
  WHERE id = (SELECT auth.uid()) AND is_active
$$;

-- Lazy profile creation: called by the app on every session load
CREATE OR REPLACE FUNCTION public.ensure_profile(
  p_email TEXT DEFAULT NULL,
  p_name TEXT DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_profile public.profiles;
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    (SELECT auth.uid()),
    COALESCE(p_email, ''),
    COALESCE(p_name, '')
  )
  ON CONFLICT (id) DO NOTHING;

  SELECT * INTO v_profile FROM public.profiles WHERE id = (SELECT auth.uid());
  RETURN v_profile;
END;
$$;

GRANT EXECUTE ON FUNCTION public.ensure_profile(TEXT, TEXT) TO authenticated;

-- ---------- 3. LEADS ----------
CREATE TABLE public.leads (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lead_code TEXT GENERATED ALWAYS AS ('SYV-' || (1000 + id)) STORED,
  name TEXT NOT NULL CHECK (length(btrim(name)) >= 2),
  phone TEXT NOT NULL CHECK (phone ~ '^[6-9][0-9]{9}$'),  -- normalized 10-digit Indian mobile
  course TEXT NOT NULL CHECK (course IN (
    'SAP ABAP', 'SAP FICO', 'SAP MM', 'SAP WM', 'SAP SuccessFactors',
    'Full Stack', 'Data Science', 'AI/ML', 'Business Analytics'
  )),
  status TEXT NOT NULL DEFAULT 'New' CHECK (status IN (
    'New', 'Contacted', 'Demo Scheduled', 'Demo Attended', 'Negotiation', 'Enrolled', 'Lost'
  )),
  email TEXT CHECK (email IS NULL OR email = '' OR email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  city TEXT,
  source TEXT NOT NULL CHECK (source IN (
    'Website', 'WhatsApp', 'LinkedIn', 'Instagram', 'Referral', 'Walk-In', 'Bulk Import'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  budget_told INTEGER NOT NULL DEFAULT 0 CHECK (budget_told >= 0),
  joining_month TEXT CHECK (joining_month IS NULL OR joining_month = 'Immediate'
    OR joining_month = 'Undecided' OR joining_month ~ '^[0-9]{4}-[0-9]{2}$'),
  last_contacted TIMESTAMPTZ,
  follow_up_date DATE,
  language TEXT NOT NULL DEFAULT 'English' CHECK (language IN (
    'English', 'Kannada', 'Hindi', 'Telugu', 'Tamil', 'Malayalam'
  )),
  loss_reason TEXT CHECK (loss_reason IN (
    'Budget Issue', 'Joined Competitor', 'Unresponsive', 'Timing Mismatch', 'Course Unavailable', 'Other'
  ) OR loss_reason IS NULL),
  assigned_to UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  unique_key TEXT GENERATED ALWAYS AS (phone || '_' || lower(replace(course, ' ', '-'))) STORED,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Follow-up discipline (QA gate: Mandatory Follow-up)
  CONSTRAINT followup_rules CHECK (
    (status IN ('Enrolled', 'Lost') AND follow_up_date IS NULL)
    OR (status NOT IN ('Enrolled', 'Lost') AND follow_up_date IS NOT NULL)
  ),
  -- Terminal exit validation (FR-2)
  CONSTRAINT enrolled_requires_budget CHECK (
    status <> 'Enrolled' OR (budget_told > 0 AND joining_month IS NOT NULL)
  ),
  CONSTRAINT lost_requires_reason CHECK (
    status <> 'Lost' OR loss_reason IS NOT NULL
  ),
  -- Zero-duplicate gatekeeper at the DB layer (column 19: key)
  CONSTRAINT unique_phone_course UNIQUE (unique_key)
);

CREATE INDEX idx_leads_phone ON public.leads(phone);
CREATE INDEX idx_leads_assigned_to ON public.leads(assigned_to);
CREATE INDEX idx_leads_status ON public.leads(status);
CREATE INDEX idx_leads_follow_up_date ON public.leads(follow_up_date);
CREATE INDEX idx_leads_created_at ON public.leads(created_at DESC);

ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;

CREATE POLICY "counselor reads own leads or admin reads all" ON public.leads
  FOR SELECT TO authenticated
  USING (assigned_to = (SELECT auth.uid()) OR public.is_admin());

CREATE POLICY "counselor inserts own leads or admin inserts any" ON public.leads
  FOR INSERT TO authenticated
  WITH CHECK (assigned_to = (SELECT auth.uid()) OR public.is_admin());

CREATE POLICY "counselor updates own leads or admin updates all" ON public.leads
  FOR UPDATE TO authenticated
  USING (assigned_to = (SELECT auth.uid()) OR public.is_admin())
  WITH CHECK (assigned_to = (SELECT auth.uid()) OR public.is_admin());

CREATE POLICY "admin deletes leads" ON public.leads
  FOR DELETE TO authenticated
  USING (public.is_admin());

-- Immutable facts: created_at and lead_code can never be changed
REVOKE UPDATE ON public.leads FROM anon, authenticated;
GRANT UPDATE (name, phone, course, status, email, city, source, budget_told,
              joining_month, follow_up_date, language, loss_reason, assigned_to)
  ON public.leads TO authenticated;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.leads TO authenticated;

CREATE TRIGGER leads_updated_at
  BEFORE UPDATE ON public.leads
  FOR EACH ROW
  EXECUTE FUNCTION system.update_updated_at();

-- ---------- 4. LEAD REMARKS (append-only) ----------
CREATE TABLE public.lead_remarks (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lead_id BIGINT NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  channel TEXT NOT NULL DEFAULT 'Note' CHECK (channel IN (
    'Call', 'WhatsApp', 'Email', 'Note', 'System', 'Import'
  )),
  remark TEXT NOT NULL CHECK (length(btrim(remark)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_remarks_lead_id ON public.lead_remarks(lead_id, created_at DESC);

ALTER TABLE public.lead_remarks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "read remarks for visible leads" ON public.lead_remarks
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id = lead_remarks.lead_id
        AND l.assigned_to = (SELECT auth.uid())
    )
  );

CREATE POLICY "insert remarks for visible leads" ON public.lead_remarks
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id = lead_remarks.lead_id
        AND l.assigned_to = (SELECT auth.uid())
    )
  );

-- Append-only: no UPDATE or DELETE granted to authenticated
GRANT SELECT, INSERT ON public.lead_remarks TO authenticated;

-- Logging any remark stamps the lead's Last Contacted (column 12)
CREATE OR REPLACE FUNCTION public.stamp_last_contacted()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.leads
  SET last_contacted = NEW.created_at
  WHERE id = NEW.lead_id
    AND (last_contacted IS NULL OR last_contacted < NEW.created_at);
  RETURN NEW;
END;
$$;

CREATE TRIGGER remarks_stamp_last_contacted
  AFTER INSERT ON public.lead_remarks
  FOR EACH ROW
  EXECUTE FUNCTION public.stamp_last_contacted();

-- ---------- 5. CRM LEADS VIEW — exact 20-column reporting structure ----------
CREATE OR REPLACE VIEW public.crm_leads_view
WITH (security_invoker = true) AS
SELECT
  l.lead_code                                AS "lead_id",           -- 1  Lead ID
  l.name                                     AS "name",              -- 2  Name
  l.phone                                    AS "phone",             -- 3  Phone
  l.course                                   AS "course",            -- 4  Course
  l.status                                   AS "status",            -- 5  Status
  COALESCE(l.email, '')                      AS "email",             -- 6  Email
  COALESCE(l.city, '')                       AS "city",              -- 7  City
  l.source                                   AS "source",            -- 8  Source
  l.created_at                               AS "date_added",        -- 9  Date Added
  l.budget_told                              AS "budget_told",       -- 10 Budget Told (₹)
  COALESCE(l.joining_month, '')              AS "joining_month",     -- 11 Joining Month
  l.last_contacted                           AS "last_contacted",    -- 12 Last Contacted
  l.follow_up_date                           AS "follow_up_date",    -- 13 Follow-up Date
  CASE                                                                -- 14 Days to Follow-up (IST)
    WHEN l.follow_up_date IS NULL THEN NULL
    ELSE (l.follow_up_date - (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
  END                                        AS "days_to_followup",
  CASE                                                                -- 15 Follow-up Alert
    WHEN l.status IN ('Enrolled', 'Lost') THEN 'CLOSED'
    WHEN l.follow_up_date IS NULL THEN 'CLOSED'
    WHEN l.follow_up_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date THEN 'OVERDUE'
    WHEN l.follow_up_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date THEN 'TODAY'
    WHEN l.follow_up_date <= (NOW() AT TIME ZONE 'Asia/Kolkata')::date + 2 THEN 'UPCOMING'
    ELSE 'ON TRACK'
  END                                        AS "followup_alert",
  COALESCE(h.history, '')                    AS "remarks_history",   -- 16 Remarks / Call History
  l.language                                 AS "language",          -- 17 Language
  CASE                                                                -- 18 Duplicate Check
    WHEN EXISTS (
      SELECT 1 FROM public.leads d
      WHERE d.phone = l.phone AND d.course <> l.course
    ) THEN 'CROSS-COURSE DUPLICATE'
    ELSE 'UNIQUE'
  END                                        AS "duplicate_check",
  l.unique_key                               AS "key",               -- 19 key
  CASE                                                                -- 20 rank
    WHEN l.status IN ('Enrolled', 'Lost') THEN 99
    WHEN l.follow_up_date IS NULL THEN 99
    WHEN l.follow_up_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date THEN 1
    WHEN l.follow_up_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date THEN 2
    WHEN l.follow_up_date <= (NOW() AT TIME ZONE 'Asia/Kolkata')::date + 2 THEN 3
    ELSE 4
  END                                        AS "rank",
  -- operational extras (not part of the 20-column export)
  l.id                                       AS "id",
  l.assigned_to                              AS "assigned_to",
  COALESCE(p.full_name, 'Unassigned')        AS "counselor_name",
  COALESCE(l.loss_reason, '')                AS "loss_reason",
  l.updated_at                               AS "updated_at"
FROM public.leads l
LEFT JOIN public.profiles p ON p.id = l.assigned_to
LEFT JOIN LATERAL (
  SELECT string_agg(
    '[' || to_char(r.created_at AT TIME ZONE 'Asia/Kolkata', 'DD-Mon HH24:MI')
    || ' - ' || r.channel || '] ' || r.remark,
    E'\n'
  ) AS history
  FROM public.lead_remarks r
  WHERE r.lead_id = l.id
) h ON true;

GRANT SELECT ON public.crm_leads_view TO authenticated;

-- ---------- 6. RPC: real-time phone duplicate check ----------
-- SECURITY DEFINER so a counselor sees whether a number exists globally
-- (minimal exposure: lead_code, course, status, counselor name only).
CREATE OR REPLACE FUNCTION public.check_phone(p_phone TEXT)
RETURNS TABLE (
  lead_id BIGINT,
  lead_code TEXT,
  course TEXT,
  status TEXT,
  name TEXT,
  counselor_name TEXT
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT l.id, l.lead_code, l.course, l.status, l.name,
         COALESCE(p.full_name, 'Unassigned')
  FROM public.leads l
  LEFT JOIN public.profiles p ON p.id = l.assigned_to
  WHERE l.phone = p_phone
  ORDER BY l.created_at DESC
  LIMIT 20
$$;

GRANT EXECUTE ON FUNCTION public.check_phone(TEXT) TO authenticated;

-- ---------- 7. RPC: create_lead — zero-duplicate gatekeeper + cross-course routing ----------
CREATE OR REPLACE FUNCTION public.create_lead(
  p_name TEXT,
  p_phone TEXT,
  p_course TEXT,
  p_source TEXT,
  p_email TEXT DEFAULT NULL,
  p_city TEXT DEFAULT NULL,
  p_budget_told INTEGER DEFAULT 0,
  p_joining_month TEXT DEFAULT NULL,
  p_language TEXT DEFAULT 'English',
  p_follow_up_date DATE DEFAULT NULL,
  p_assigned_to TEXT DEFAULT NULL,   -- admin-only override; 'round_robin' sentinel; counselor uuid otherwise
  p_remark TEXT DEFAULT NULL         -- optional opening remark
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_caller_role TEXT;
  v_existing public.leads;
  v_new public.leads;
  v_owner UUID;
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_flag TEXT;
  v_remark TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT role INTO v_caller_role FROM public.profiles WHERE id = v_uid AND is_active;
  IF v_caller_role IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  -- normalize inputs
  p_name  := btrim(p_name);
  p_phone := regexp_replace(COALESCE(p_phone, ''), '[^0-9]', '', 'g');
  IF p_phone LIKE '91%' AND length(p_phone) = 12 THEN
    p_phone := substr(p_phone, 3);
  END IF;
  p_email := NULLIF(btrim(COALESCE(p_email, '')), '');
  IF p_email IS NOT NULL THEN
    p_email := lower(p_email);
  END IF;
  p_city := NULLIF(btrim(COALESCE(p_city, '')), '');
  p_remark := NULLIF(btrim(COALESCE(p_remark, '')), '');

  IF length(p_name) < 2 THEN
    RAISE EXCEPTION 'INVALID_NAME';
  END IF;
  IF p_phone !~ '^[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'INVALID_PHONE';
  END IF;

  -- EXACT duplicate: same phone + course (key) → block, surface existing record
  SELECT * INTO v_existing FROM public.leads
  WHERE phone = p_phone AND course = p_course
  LIMIT 1;
  IF FOUND THEN
    -- append a re-inquiry remark to the existing record (timestamped note)
    INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark)
    VALUES (v_existing.id, v_uid, 'Note',
      'Re-inquiry received for ' || p_course || ' — duplicate creation blocked (source: ' || p_source || ')');
    RETURN jsonb_build_object(
      'result', 'duplicate',
      'lead_id', v_existing.id,
      'lead_code', v_existing.lead_code,
      'name', v_existing.name,
      'course', v_existing.course,
      'status', v_existing.status,
      'counselor_id', v_existing.assigned_to
    );
  END IF;

  -- CROSS-COURSE: same student, different course → route to the existing counselor
  SELECT assigned_to INTO v_owner FROM public.leads
  WHERE phone = p_phone
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_owner IS NOT NULL THEN
    v_flag := 'CROSS-COURSE DUPLICATE';
  ELSE
    -- fresh lead: admin may assign explicitly or round-robin; counselors own their leads
    IF p_assigned_to IS NOT NULL AND lower(p_assigned_to) = 'round_robin' AND v_caller_role = 'admin' THEN
      SELECT id INTO v_owner FROM public.profiles
      WHERE role = 'counselor' AND is_active
      ORDER BY (
        SELECT COUNT(*) FROM public.leads l
        WHERE l.assigned_to = public.profiles.id AND l.status NOT IN ('Enrolled', 'Lost')
      ), full_name
      LIMIT 1;
      IF v_owner IS NULL THEN
        v_owner := v_uid;
      END IF;
    ELSIF p_assigned_to IS NOT NULL
      AND p_assigned_to ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      AND v_caller_role = 'admin' THEN
      v_owner := p_assigned_to::uuid;
    ELSE
      v_owner := v_uid;
    END IF;
    v_flag := 'UNIQUE';
  END IF;

  -- New leads are active → follow-up date is mandatory; default to today (IST)
  IF p_follow_up_date IS NULL THEN
    p_follow_up_date := v_today;
  END IF;

  INSERT INTO public.leads (
    name, phone, course, status, email, city, source,
    budget_told, joining_month, language, follow_up_date, assigned_to
  ) VALUES (
    p_name, p_phone, p_course, 'New', p_email, p_city, p_source,
    COALESCE(p_budget_told, 0), p_joining_month,
    COALESCE(p_language, 'English'), p_follow_up_date, v_owner
  )
  RETURNING * INTO v_new;

  v_remark := 'Lead created via ' || p_source;
  IF v_flag = 'CROSS-COURSE DUPLICATE' THEN
    v_remark := v_remark || ' — CROSS-COURSE DUPLICATE: same student already owned by another counselor; auto-routed to existing owner';
  END IF;
  IF p_remark IS NOT NULL THEN
    v_remark := v_remark || E'\n' || p_remark;
  END IF;

  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark)
  VALUES (v_new.id, v_uid, CASE WHEN v_flag = 'CROSS-COURSE DUPLICATE' THEN 'System' ELSE 'Note' END, v_remark);

  RETURN jsonb_build_object(
    'result', CASE WHEN v_flag = 'CROSS-COURSE DUPLICATE' THEN 'cross_course' ELSE 'created' END,
    'lead_id', v_new.id,
    'lead_code', v_new.lead_code,
    'name', v_new.name,
    'course', v_new.course,
    'status', v_new.status,
    'counselor_id', v_owner,
    'duplicate_check', v_flag
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_lead(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, DATE, TEXT, TEXT) TO authenticated;

-- ---------- 8. RPC: append_remark — one-click re-inquiry / quick note ----------
CREATE OR REPLACE FUNCTION public.append_remark(
  p_lead_id BIGINT,
  p_remark TEXT,
  p_channel TEXT DEFAULT 'Note'
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_lead public.leads;
BEGIN
  SELECT * INTO v_lead FROM public.leads WHERE id = p_lead_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LEAD_NOT_FOUND';
  END IF;
  IF NOT (v_lead.assigned_to = (SELECT auth.uid()) OR public.is_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark)
  VALUES (p_lead_id, auth.uid(), p_channel, btrim(p_remark));

  RETURN jsonb_build_object('ok', true, 'lead_id', p_lead_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.append_remark(BIGINT, TEXT, TEXT) TO authenticated;

-- ---------- 9. RPC: save_call_log — atomic save enforcement (FR-2) ----------
-- One transaction: validate → log remark → update lead → recalc rank/view.
CREATE OR REPLACE FUNCTION public.save_call_log(
  p_lead_id BIGINT,
  p_remark TEXT,
  p_channel TEXT DEFAULT 'Call',
  p_status TEXT DEFAULT NULL,          -- null = keep current
  p_follow_up_date DATE DEFAULT NULL,  -- null = keep current
  p_budget_told INTEGER DEFAULT NULL,  -- null = keep current
  p_joining_month TEXT DEFAULT NULL,   -- null = keep current
  p_loss_reason TEXT DEFAULT NULL,
  p_language TEXT DEFAULT NULL,
  p_email TEXT DEFAULT NULL,
  p_city TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_lead public.leads;
  v_new_status TEXT;
  v_new_follow_up DATE;
  v_new_budget INTEGER;
  v_new_joining TEXT;
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED';
  END IF;

  SELECT * INTO v_lead FROM public.leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LEAD_NOT_FOUND';
  END IF;
  IF NOT (v_lead.assigned_to = v_uid OR public.is_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  p_remark := btrim(COALESCE(p_remark, ''));
  v_new_status := COALESCE(p_status, v_lead.status);
  v_new_budget := COALESCE(p_budget_told, v_lead.budget_told);
  v_new_joining := COALESCE(p_joining_month, v_lead.joining_month);

  -- ---- Terminal exit validation (FR-2) ----
  IF v_new_status = 'Enrolled' THEN
    IF v_new_budget IS NULL OR v_new_budget <= 0 THEN
      RAISE EXCEPTION 'ENROLL_REQUIRES_BUDGET';
    END IF;
    IF v_new_joining IS NULL OR v_new_joining = '' THEN
      RAISE EXCEPTION 'ENROLL_REQUIRES_JOINING_MONTH';
    END IF;
  END IF;

  IF v_new_status = 'Lost' THEN
    IF btrim(COALESCE(p_loss_reason, '')) = '' THEN
      RAISE EXCEPTION 'LOST_REQUIRES_REASON';
    END IF;
  END IF;

  -- ---- Mandatory follow-up for active statuses (QA gate) ----
  IF v_new_status IN ('Enrolled', 'Lost') THEN
    v_new_follow_up := NULL;  -- automatically cleared on terminal statuses
  ELSE
    v_new_follow_up := COALESCE(p_follow_up_date, v_lead.follow_up_date);
    IF v_new_follow_up IS NULL THEN
      RAISE EXCEPTION 'FOLLOW_UP_REQUIRED';
    END IF;
    IF v_new_follow_up < v_today THEN
      RAISE EXCEPTION 'FOLLOW_UP_IN_PAST';
    END IF;
  END IF;

  -- Single atomic transaction: remark + lead update (rank recalcs via the view)
  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark)
  VALUES (p_lead_id, v_uid, p_channel, p_remark);

  UPDATE public.leads SET
    status        = v_new_status,
    follow_up_date = v_new_follow_up,
    budget_told   = v_new_budget,
    joining_month = v_new_joining,
    loss_reason   = CASE WHEN v_new_status = 'Lost' THEN btrim(COALESCE(p_loss_reason, 'Other')) ELSE NULL END,
    language      = COALESCE(p_language, language),
    email         = COALESCE(NULLIF(btrim(COALESCE(p_email, '')), ''), email),
    city          = COALESCE(NULLIF(btrim(COALESCE(p_city, '')), ''), city),
    last_contacted = NOW()
  WHERE id = p_lead_id;

  RETURN jsonb_build_object(
    'ok', true,
    'lead_id', p_lead_id,
    'status', v_new_status,
    'follow_up_date', v_new_follow_up,
    'last_contacted', NOW()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_call_log(BIGINT, TEXT, TEXT, TEXT, DATE, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- ---------- 10. RPC: assign_lead — admin manual reassignment ----------
CREATE OR REPLACE FUNCTION public.assign_lead(
  p_lead_id BIGINT,
  p_counselor_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  UPDATE public.leads SET assigned_to = p_counselor_id WHERE id = p_lead_id;

  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark)
  VALUES (p_lead_id, v_uid, 'System', 'Lead reassigned by admin');

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.assign_lead(BIGINT, UUID) TO authenticated;

-- ---------- 11. RPC: set_user_role — admin user management ----------
CREATE OR REPLACE FUNCTION public.set_user_role(
  p_user_id UUID,
  p_role TEXT,
  p_is_active BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  IF p_role NOT IN ('admin', 'counselor') THEN
    RAISE EXCEPTION 'INVALID_ROLE';
  END IF;
  IF p_user_id = (SELECT auth.uid()) THEN
    RAISE EXCEPTION 'CANNOT_CHANGE_OWN_ROLE';
  END IF;

  UPDATE public.profiles
  SET role = p_role,
      is_active = COALESCE(p_is_active, is_active)
  WHERE id = p_user_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_user_role(UUID, TEXT, BOOLEAN) TO authenticated;
