-- enrolled_at: stamped when a lead transitions to Enrolled (for Enrolled This Month KPI)
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS enrolled_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.set_enrolled_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF NEW.status = 'Enrolled' AND OLD.status <> 'Enrolled' THEN
    NEW.enrolled_at := NOW();
  ELSIF NEW.status <> 'Enrolled' THEN
    NEW.enrolled_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS leads_set_enrolled_at ON public.leads;
CREATE TRIGGER leads_set_enrolled_at
  BEFORE UPDATE ON public.leads
  FOR EACH ROW
  EXECUTE FUNCTION public.set_enrolled_at();

-- backfill existing enrolled leads (approximate with last update time)
UPDATE public.leads SET enrolled_at = updated_at WHERE status = 'Enrolled' AND enrolled_at IS NULL;

-- expose in the view (operational extra column)
CREATE OR REPLACE VIEW public.crm_leads_view
WITH (security_invoker = true) AS
SELECT
  l.lead_code                                AS "lead_id",
  l.name                                     AS "name",
  l.phone                                    AS "phone",
  l.course                                   AS "course",
  l.status                                   AS "status",
  COALESCE(l.email, '')                      AS "email",
  COALESCE(l.city, '')                       AS "city",
  l.source                                   AS "source",
  l.created_at                               AS "date_added",
  l.budget_told                              AS "budget_told",
  COALESCE(l.joining_month, '')              AS "joining_month",
  l.last_contacted                           AS "last_contacted",
  l.follow_up_date                           AS "follow_up_date",
  CASE
    WHEN l.follow_up_date IS NULL THEN NULL
    ELSE (l.follow_up_date - (NOW() AT TIME ZONE 'Asia/Kolkata')::date)
  END                                        AS "days_to_followup",
  CASE
    WHEN l.status IN ('Enrolled', 'Lost') THEN 'CLOSED'
    WHEN l.follow_up_date IS NULL THEN 'CLOSED'
    WHEN l.follow_up_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date THEN 'OVERDUE'
    WHEN l.follow_up_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date THEN 'TODAY'
    WHEN l.follow_up_date <= (NOW() AT TIME ZONE 'Asia/Kolkata')::date + 2 THEN 'UPCOMING'
    ELSE 'ON TRACK'
  END                                        AS "followup_alert",
  COALESCE(h.history, '')                    AS "remarks_history",
  l.language                                 AS "language",
  CASE
    WHEN EXISTS (
      SELECT 1 FROM public.leads d
      WHERE d.phone = l.phone AND d.course <> l.course
    ) THEN 'CROSS-COURSE DUPLICATE'
    ELSE 'UNIQUE'
  END                                        AS "duplicate_check",
  l.unique_key                               AS "key",
  CASE
    WHEN l.status IN ('Enrolled', 'Lost') THEN 99
    WHEN l.follow_up_date IS NULL THEN 99
    WHEN l.follow_up_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date THEN 1
    WHEN l.follow_up_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date THEN 2
    WHEN l.follow_up_date <= (NOW() AT TIME ZONE 'Asia/Kolkata')::date + 2 THEN 3
    ELSE 4
  END                                        AS "rank",
  l.id                                       AS "id",
  l.assigned_to                              AS "assigned_to",
  COALESCE(p.full_name, 'Unassigned')        AS "counselor_name",
  COALESCE(l.loss_reason, '')                AS "loss_reason",
  l.updated_at                               AS "updated_at",
  l.enrolled_at                              AS "enrolled_at"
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
