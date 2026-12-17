-- Seed: profiles (RBAC roles) + demo leads + remarks for verification
INSERT INTO public.profiles (id, email, full_name, role) VALUES
  ('e068d552-fdd0-4985-90dd-84592ac50f09', 'admin@syvaxia.com', 'Syvaxia Admin', 'admin'),
  ('7f3ce579-106a-43a8-8ddb-3779392c0061', 'priya@syvaxia.com', 'Priya Sharma', 'counselor'),
  ('8355d3a1-2ab5-4caa-b725-0731a7549ef4', 'rahul@syvaxia.com', 'Rahul Verma', 'counselor')
ON CONFLICT (id) DO NOTHING;

DO $$
DECLARE
  priya UUID := '7f3ce579-106a-43a8-8ddb-3779392c0061';
  rahul UUID := '8355d3a1-2ab5-4caa-b725-0731a7549ef4';
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::date;
  v_id BIGINT;
BEGIN
  INSERT INTO public.leads (name, phone, course, status, email, city, source, budget_told, joining_month, language, follow_up_date, assigned_to)
  VALUES ('Anil Kumar', '9845012345', 'SAP FICO', 'Contacted', 'anil.kumar@gmail.com', 'Bangalore', 'Website', 35000, 'Immediate', 'Kannada', v_today - 3, priya)
  RETURNING id INTO v_id;
  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark, created_at) VALUES
    (v_id, priya, 'Call', 'First call done. Asked for FICO syllabus and fee breakup. Wants weekend batch.', NOW() - INTERVAL '5 days'),
    (v_id, priya, 'WhatsApp', 'Sent FICO syllabus PDF in Kannada. Delivered.', NOW() - INTERVAL '4 days');

  INSERT INTO public.leads (name, phone, course, status, email, city, source, budget_told, joining_month, language, follow_up_date, assigned_to)
  VALUES ('Meera Nair', '9886077890', 'Data Science', 'Demo Attended', 'meera.nair@outlook.com', 'Kochi', 'Instagram', 60000, NULL, 'English', v_today - 1, rahul)
  RETURNING id INTO v_id;
  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark, created_at) VALUES
    (v_id, rahul, 'Call', 'Attended demo on Python basics. Positive but comparing with Great Learning.', NOW() - INTERVAL '3 days'),
    (v_id, rahul, 'Call', 'Demo feedback good. Negotiating on instalments.', NOW() - INTERVAL '2 days');

  INSERT INTO public.leads (name, phone, course, status, email, city, source, budget_told, joining_month, language, follow_up_date, assigned_to)
  VALUES ('Sanjay Gowda', '9740011223', 'SAP ABAP', 'Negotiation', NULL, 'Mysore', 'Referral', 40000, 'Immediate', 'Kannada', v_today, priya)
  RETURNING id INTO v_id;
  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark, created_at) VALUES
    (v_id, priya, 'Call', 'Referred by Anil (FICO student). Wants ABAP with placement support.', NOW() - INTERVAL '6 days'),
    (v_id, priya, 'Call', 'Agreed on 40k. Waiting for family confirmation — call today.', NOW() - INTERVAL '1 day');

  INSERT INTO public.leads (name, phone, course, status, email, city, source, budget_told, joining_month, language, follow_up_date, assigned_to)
  VALUES ('Fatima Begum', '9663344556', 'Full Stack', 'Demo Scheduled', 'fatima.b@gmail.com', 'Hyderabad', 'LinkedIn', 0, 'Undecided', 'English', v_today, rahul)
  RETURNING id INTO v_id;
  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark, created_at) VALUES
    (v_id, rahul, 'WhatsApp', 'Scheduled MERN demo slot for today 6 PM IST.', NOW() - INTERVAL '2 days');

  INSERT INTO public.leads (name, phone, course, status, email, city, source, budget_told, joining_month, language, follow_up_date, assigned_to)
  VALUES ('Ravi Teja', '9701122334', 'SAP MM', 'Contacted', 'ravi.teja@yahoo.com', 'Vijayawada', 'WhatsApp', 25000, NULL, 'Telugu', v_today + 1, priya)
  RETURNING id INTO v_id;
  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark, created_at) VALUES
    (v_id, priya, 'Call', 'Fresh inquiry from WhatsApp campaign. Sent MM overview in Telugu.', NOW() - INTERVAL '2 days');

  INSERT INTO public.leads (name, phone, course, status, email, city, source, budget_told, joining_month, language, follow_up_date, assigned_to)
  VALUES ('Divya Rao', '9812345678', 'AI/ML', 'New', NULL, 'Bangalore', 'Website', 0, NULL, 'English', v_today + 5, rahul);

  INSERT INTO public.leads (name, phone, course, status, email, city, source, budget_told, joining_month, language, follow_up_date, assigned_to)
  VALUES ('Karthik Reddy', '9959887766', 'Business Analytics', 'New', 'karthik.reddy@gmail.com', 'Hyderabad', 'Website', 0, NULL, 'Telugu', v_today + 7, priya);

  INSERT INTO public.leads (name, phone, course, status, email, city, source, budget_told, joining_month, language, follow_up_date, assigned_to)
  VALUES ('Sneha Iyer', '9845998877', 'SAP SuccessFactors', 'Enrolled', 'sneha.iyer@gmail.com', 'Bangalore', 'Walk-In', 55000, 'Immediate', 'English', NULL, priya)
  RETURNING id INTO v_id;
  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark, created_at) VALUES
    (v_id, priya, 'Call', 'Walk-in converted. Paid 55k full fee. Starting SuccessFactors batch immediately.', NOW() - INTERVAL '10 days');

  INSERT INTO public.leads (name, phone, course, status, email, city, source, budget_told, joining_month, language, follow_up_date, assigned_to, loss_reason)
  VALUES ('Vikram Singh', '9900112233', 'SAP WM', 'Lost', NULL, 'Pune', 'Bulk Import', 0, NULL, 'Hindi', NULL, rahul, 'Joined Competitor')
  RETURNING id INTO v_id;
  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark, created_at) VALUES
    (v_id, rahul, 'Call', 'Joined competitor at lower price.', NOW() - INTERVAL '12 days');

  INSERT INTO public.leads (name, phone, course, status, email, city, source, budget_told, joining_month, language, follow_up_date, assigned_to)
  VALUES ('Anil Kumar', '9845012345', 'SAP ABAP', 'New', 'anil.kumar@gmail.com', 'Bangalore', 'Website', 0, NULL, 'Kannada', v_today, priya)
  RETURNING id INTO v_id;
  INSERT INTO public.lead_remarks (lead_id, user_id, channel, remark, created_at) VALUES
    (v_id, priya, 'System', 'Lead created via Website — CROSS-COURSE DUPLICATE: same student already owns FICO inquiry; auto-routed to existing owner', NOW());

  INSERT INTO public.leads (name, phone, course, status, email, city, source, budget_told, joining_month, language, follow_up_date, assigned_to)
  VALUES ('Pooja Hegde', '9866554433', 'SAP FICO', 'New', NULL, 'Udupi', 'Instagram', 0, NULL, 'Kannada', v_today + 2, priya);

  INSERT INTO public.leads (name, phone, course, status, email, city, source, budget_told, joining_month, language, follow_up_date, assigned_to)
  VALUES ('Arjun Menon', '9633998877', 'Full Stack', 'New', 'arjun.menon@gmail.com', 'Chennai', 'LinkedIn', 0, NULL, 'Malayalam', v_today + 3, rahul);
END $$;
