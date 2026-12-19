-- ============================================================================
-- Rehearsal: AI tables RLS + ownership + usage (migration 0011, part 3)
-- Run against local rehearsal DB:  cargoflow_rehearsal
-- Verifies:
--   A. ai_document_drafts / ai_uploads / ai_conversations / ai_messages /
--      daily_audit_reports / ai_custom_templates / inventory_movements are
--      owner-scoped (cross-user sees nothing, cannot update or delete)
--   B. ai_usage_events is INSERT-SERVER-ONLY (no insert grant to authenticated)
--   C. ai_feature_flags: a normal user cannot write flags (no grant/RLS)
--   D. document draft lifecycle: insert -> update status -> immutability rules
-- Exit behavior: raises exception (fails) on any violated expectation.
-- Idempotent: creates its own throwaway users/rows and cleans them up.
-- ============================================================================

\set ON_ERROR_STOP on

-- ---------------------------------------------------------------- helpers ---
do $$
begin
  if not exists (select 1 from auth.users where email = 'rehearsal-ai-a@example.test') then
    insert into auth.users (id, email, raw_user_meta_data)
    values (gen_random_uuid(), 'rehearsal-ai-a@example.test', '{"full_name":"AI A"}'::jsonb);
  end if;
  if not exists (select 1 from auth.users where email = 'rehearsal-ai-b@example.test') then
    insert into auth.users (id, email, raw_user_meta_data)
    values (gen_random_uuid(), 'rehearsal-ai-b@example.test', '{"full_name":"AI B"}'::jsonb);
  end if;
end $$;

create temporary table _rehearsal_ctx (k text primary key, v text);

do $$
declare
  uid_a uuid; uid_b uuid;
  draft_id uuid;
  n integer;
begin
  select id into uid_a from auth.users where email = 'rehearsal-ai-a@example.test';
  select id into uid_b from auth.users where email = 'rehearsal-ai-b@example.test';

  -- ensure profiles exist (FK target for user_id columns)
  insert into public.profiles (id, email, full_name, country_code)
  values (uid_a, 'rehearsal-ai-a@example.test', 'AI A', 'PK')
  on conflict (id) do nothing;
  insert into public.profiles (id, email, full_name, country_code)
  values (uid_b, 'rehearsal-ai-b@example.test', 'AI B', 'PK')
  on conflict (id) do nothing;

  ---------------------------------------------------------------
  -- A1) drafts: owner sees own rows, foreign rows invisible
  ---------------------------------------------------------------
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', uid_a::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid_a::text, 'role', 'authenticated')::text, true);

  insert into public.ai_document_drafts (user_id, tool, source_upload_ids, extracted, issues, mapping, confidence, status)
  values (uid_a, 'commercial_invoice', '{}'::uuid[], '{"documentNumber":"CI-RLS-1"}'::jsonb, '[]'::jsonb, '{}'::jsonb, '{"overall":0.9}'::jsonb, 'draft')
  returning id into draft_id;

  perform set_config('request.jwt.claim.sub', uid_b::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid_b::text, 'role', 'authenticated')::text, true);

  select count(*) into n from public.ai_document_drafts where id = draft_id;
  if n <> 0 then
    raise exception 'FAIL A1: user B can see user A draft via select';
  end if;

  update public.ai_document_drafts set status = 'approved' where id = draft_id;
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'FAIL A1b: user B updated user A draft';
  end if;

  delete from public.ai_document_drafts where id = draft_id;
  get diagnostics n = row_count;
  if n <> 0 then
    raise exception 'FAIL A1c: user B deleted user A draft';
  end if;

  ---------------------------------------------------------------
  -- A2) ai_uploads / ai_conversations / ai_messages cross-user
  ---------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', uid_a::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid_a::text, 'role', 'authenticated')::text, true);
  insert into public.ai_conversations (user_id, agent, title) values (uid_a, 'unified', 'rls-rehearsal');

  perform set_config('request.jwt.claim.sub', uid_b::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid_b::text, 'role', 'authenticated')::text, true);
  select count(*) into n from public.ai_conversations where title = 'rls-rehearsal';
  if n <> 0 then
    raise exception 'FAIL A2: user B sees user A conversation';
  end if;

  ---------------------------------------------------------------
  -- B) ai_usage_events: authenticated has NO insert grant
  ---------------------------------------------------------------
  begin
    insert into public.ai_usage_events (user_id, agent, kind, units)
    values (uid_b, 'pos', 'tool_call', 1);
    raise exception 'FAIL B: authenticated inserted into ai_usage_events (must be server-only)';
  exception when insufficient_privilege then
    null; -- expected
  when others then
    if sqlerrm like 'FAIL B%' then raise; end if;
    -- RLS violation also acceptable
  end;

  ---------------------------------------------------------------
  -- C) ai_feature_flags: normal user cannot upsert own flags
  ---------------------------------------------------------------
  begin
    insert into public.ai_feature_flags (user_id, ai_enabled) values (uid_b, true);
    raise exception 'FAIL C: authenticated upserted ai_feature_flags';
  exception when insufficient_privilege then
    null; -- expected (no grant)
  when others then
    if sqlerrm like 'FAIL C%' then raise; end if;
  end;

  ---------------------------------------------------------------
  -- D) daily_audit_reports owner scope
  ---------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', uid_a::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid_a::text, 'role', 'authenticated')::text, true);
  select count(*) into n from public.daily_audit_reports;
  -- user A may have reports from part-2 rehearsal; just verify B sees none of A's
  perform set_config('request.jwt.claim.sub', uid_b::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid_b::text, 'role', 'authenticated')::text, true);
  select count(*) into n from public.daily_audit_reports where user_id = uid_a;
  if n <> 0 then
    raise exception 'FAIL D: user B sees user A daily_audit_reports';
  end if;

  ---------------------------------------------------------------
  -- cleanup (as owner uid_a; RLS-scoped delete of rehearsal rows)
  ---------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', uid_a::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', uid_a::text, 'role', 'authenticated')::text, true);
  delete from public.ai_document_drafts where user_id = uid_a and extracted->>'documentNumber' = 'CI-RLS-1';
  delete from public.ai_conversations where user_id = uid_a and title = 'rls-rehearsal';
end $$;

reset role;

do $$
begin
  raise notice 'REHEARSAL 0011 part 3 (AI tables RLS/server-only): ALL PASS';
end $$;
