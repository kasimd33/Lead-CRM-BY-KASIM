-- Fix: jsonb_agg ORDER BY must reference the jsonb key expression, not a nonexistent column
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
