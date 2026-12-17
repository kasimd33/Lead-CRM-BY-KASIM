-- webhook_create_lead: service-only ingestion RPC for the syvaxia.com webhook
-- edge function. Callable by the backend service role (API key) only — it is
-- NOT granted to anon/authenticated. No auth.uid() requirement.
CREATE OR REPLACE FUNCTION public.webhook_create_lead(
  p_name TEXT,
  p_phone TEXT,
  p_course TEXT,
  p_source TEXT,
  p_email TEXT DEFAULT NULL,
  p_city TEXT DEFAULT NULL,
  p_budget_told INTEGER DEFAULT 0,
  p_joining_month TEXT DEFAULT NULL,
  p_language TEXT DEFAULT 'English',
  p_remark TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_existing public.leads;
  v_new public.leads;
  v_owner UUID;
  v_flag TEXT := 'UNIQUE';
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  p_name := btrim(p_name);
  p_phone := regexp_replace(COALESCE(p_phone, ''), '[^0-9]', '', 'g');
  IF p_phone LIKE '91%' AND length(p_phone) = 12 THEN
    p_phone := substr(p_phone, 3);
  END IF;
  p_email := NULLIF(lower(btrim(COALESCE(p_email, ''))), '');
  p_city := NULLIF(btrim(COALESCE(p_city, '')), '');
  p_remark := NULLIF(btrim(COALESCE(p_remark, '')), '');

  IF length(p_name) < 2 THEN
    RAISE EXCEPTION 'INVALID_NAME';
  END IF;
  IF p_phone !~ '^[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'INVALID_PHONE';
  END IF;

  -- exact duplicate: block, stamp the existing record
  SELECT * INTO v_existing FROM public.leads
  WHERE phone = p_phone AND course = p_course
  LIMIT 1;
  IF FOUND THEN
    INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark)
    VALUES (v_existing.id, NULL, 'System',
      'Re-inquiry received via syvaxia.com webhook — duplicate creation blocked (source: ' || p_source || ')');
    RETURN jsonb_build_object(
      'result', 'duplicate',
      'lead_id', v_existing.id,
      'lead_code', v_existing.lead_code
    );
  END IF;

  -- cross-course: route to the existing counselor
  SELECT assigned_to INTO v_owner FROM public.leads
  WHERE phone = p_phone
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_owner IS NULL THEN
    -- round-robin: least-loaded active counselor
    SELECT id INTO v_owner FROM public.profiles
    WHERE role = 'counselor' AND is_active
    ORDER BY (
      SELECT COUNT(*) FROM public.leads l
      WHERE l.assigned_to = public.profiles.id AND l.status NOT IN ('Enrolled', 'Lost')
    ), full_name
    LIMIT 1;
    IF v_owner IS NULL THEN
      RAISE EXCEPTION 'NO_ACTIVE_COUNSELOR';
    END IF;
  ELSE
    v_flag := 'CROSS-COURSE DUPLICATE';
  END IF;

  INSERT INTO public.leads (
    name, phone, course, status, email, city, source,
    budget_told, joining_month, language, follow_up_date, assigned_to
  ) VALUES (
    p_name, p_phone, p_course, 'New', p_email, p_city, p_source,
    COALESCE(p_budget_told, 0), p_joining_month,
    COALESCE(p_language, 'English'), v_today, v_owner
  )
  RETURNING * INTO v_new;

  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark)
  VALUES (v_new.id, NULL, 'System',
    'Lead captured via syvaxia.com webhook (source: ' || p_source || ')'
    || CASE WHEN v_flag = 'CROSS-COURSE DUPLICATE' THEN ' — CROSS-COURSE DUPLICATE: auto-routed to existing owner' ELSE '' END
    || CASE WHEN p_remark IS NOT NULL THEN E'\n' || p_remark ELSE '' END);

  RETURN jsonb_build_object(
    'result', CASE WHEN v_flag = 'CROSS-COURSE DUPLICATE' THEN 'cross_course' ELSE 'created' END,
    'lead_id', v_new.id,
    'lead_code', v_new.lead_code,
    'assigned_to', v_owner
  );
END;
$$;

-- service role only (API-key traffic runs as project_admin)
GRANT EXECUTE ON FUNCTION public.webhook_create_lead(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT)
  TO project_admin;
REVOKE EXECUTE ON FUNCTION public.webhook_create_lead(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
