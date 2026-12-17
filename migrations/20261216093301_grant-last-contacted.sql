-- save_call_log updates last_contacted; the column-level UPDATE grant was missing it
GRANT UPDATE (last_contacted) ON public.leads TO authenticated;
