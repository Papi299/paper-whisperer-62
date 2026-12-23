-- ANTHROPIC-MODEL-UPGRADE-001B suite 036: Claude Sonnet 5.6 and Claude Opus 5.6,
-- staged.
--
-- Owns the two rows 20261223191923 inserted: what they are, that staging them
-- moved nothing a user can see or choose, and that no client role can reach
-- them. The older catalog suites keep their own subjects — 012 still owns the
-- catalog as a list, 018 the paid-provider family, 019 manual reasoning, and
-- 028/029/034/035 what the 001 and 002 refreshes left, each setting these two
-- rows aside by their exact ids.
--
-- ## The property this suite exists to defend
--
-- Both rows are ENABLED, because a canary has to route to them, and both are
-- refused at every client entry point: the model setter, the reasoning setter,
-- and a direct write to either table. So only an operator can point an account
-- at one — the acceptance-account path in docs/deployment.md §18.
--
-- When a later cutover opens the rows, §3, §4 and §5 are what must change with
-- it, and this file is frozen under supabase/tests/catalog_checkpoints/ first.
--
-- What a replay against an EMPTY database cannot show — that the migration
-- leaves real preferences, entitlements, counters, credits, internal access and
-- telemetry alone, and that it refuses a catalog it was not reviewed against —
-- is proved by the populated lane in `scripts/e2e-local.mjs`
-- (`runClaude56StagingLane`), which then runs this same file on that populated
-- database. Nothing here may therefore assume an empty table.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials; no provider request of any kind. pgTAP
-- is created inside the transaction and rolled back with it.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- Same shape as 034.
CREATE FUNCTION pg_temp.errcode_as(p_role text, p_claims text, p_sql text)
RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_state text;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), true);
  EXECUTE 'SET LOCAL ROLE ' || quote_ident(p_role);
  BEGIN
    EXECUTE p_sql;
    v_state := '00000';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v_state;
END;
$hlp$;

CREATE FUNCTION pg_temp.scalar_as(p_role text, p_claims text, p_sql text)
RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_result text;
BEGIN
  PERFORM set_config('request.jwt.claims', COALESCE(p_claims, ''), true);
  EXECUTE 'SET LOCAL ROLE ' || quote_ident(p_role);
  EXECUTE p_sql INTO v_result;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v_result;
END;
$hlp$;

CREATE FUNCTION pg_temp.claims(p_uid text) RETURNS text LANGUAGE sql IMMUTABLE AS $hlp$
  SELECT '{"sub":"' || p_uid || '","role":"authenticated"}';
$hlp$;

CREATE FUNCTION pg_temp.pair(p_uid uuid) RETURNS text LANGUAGE sql STABLE AS $hlp$
  SELECT COALESCE(
    (SELECT preferred_model_id || ':' || COALESCE(preferred_reasoning_level, 'AUTOMATIC')
       FROM public.user_ai_preferences WHERE user_id = p_uid),
    'NO_ROW');
$hlp$;

CREATE FUNCTION pg_temp.set_level(p_uid text, p_level text) RETURNS text
LANGUAGE sql AS $hlp$
  SELECT pg_temp.scalar_as('authenticated', pg_temp.claims(p_uid),
    format('SELECT reason FROM public.set_current_user_ai_reasoning(%L)', p_level));
$hlp$;

CREATE FUNCTION pg_temp.set_model(p_uid text, p_model text) RETURNS text
LANGUAGE sql AS $hlp$
  SELECT pg_temp.scalar_as('authenticated', pg_temp.claims(p_uid),
    format('SELECT reason FROM public.set_current_user_ai_model(%L)', p_model));
$hlp$;

-- What the runtime resolver reads, read the way it reads it: as the caller,
-- through the caller's own JWT, so row-level security is in force. The Edge
-- functions ask the access RPC for the entitlement, read the caller's one
-- preference row, then the catalog row it names, and route only if `enabled`.
CREATE FUNCTION pg_temp.resolved_as(p_uid text) RETURNS text
LANGUAGE sql AS $hlp$
  SELECT pg_temp.scalar_as('authenticated', pg_temp.claims(p_uid),
    $q$SELECT (SELECT can_select_ai_model::text FROM public.get_current_user_access()) || ' ' ||
              COALESCE((SELECT c.provider || '/' || c.provider_model || '@'
                               || c.auto_analyze_reasoning_level || '/' || c.auto_suggest_reasoning_level
                          FROM public.user_ai_preferences p
                          JOIN public.ai_model_catalog c ON c.id = p.preferred_model_id
                         WHERE c.enabled), 'NONE')$q$);
$hlp$;

SELECT plan(55);

-- ════════════════════════════════════════════════════════════════════════════
-- 1. The two staged rows, exactly
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = ('anthropic/claude-sonnet-5-6','anthropic','claude-sonnet-5-6','Claude Sonnet 5.6',
           true,false,80,ARRAY['low','medium','high','xhigh','max'],'low','medium',false)),
  1, 'Claude Sonnet 5.6 is staged exactly as reviewed: enabled, not selectable, reasoning closed, at 80');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = ('anthropic/claude-opus-5-6','anthropic','claude-opus-5-6','Claude Opus 5.6',
           true,false,90,ARRAY['low','medium','high','xhigh','max'],'low','medium',false)),
  1, 'Claude Opus 5.6 is staged exactly as reviewed: enabled, not selectable, reasoning closed, at 90');
SELECT is((SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
            WHERE provider_model ILIKE '%5-6%' OR provider_model ILIKE '%5.6%'
               OR id ILIKE '%5-6%' OR id ILIKE '%5.6%' OR display_name ILIKE '%5.6%'),
  ARRAY['anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6'],
  'they are the only rows naming a 5.6 model in any form');
-- Both models take adaptive thinking only: there is no off switch to list, and
-- `none` and `minimal` are other providers' words.
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id IN ('anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6')
              AND reasoning_levels && ARRAY['off','none','minimal']),
  0, 'neither lists a level the provider rejects');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. The seven live rows are unchanged, as whole rows
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable) IN (
      ('google/gemini-3.5-flash','google','gemini-3.5-flash','Gemini 3.5 Flash',true,true,10,
       ARRAY['minimal','low','medium','high'],'minimal','medium',true),
      ('google/gemini-3.6-flash','google','gemini-3.6-flash','Gemini 3.6 Flash',true,true,20,
       ARRAY['minimal','low','medium','high'],'minimal','medium',true),
      ('google/gemini-3.7-flash','google','gemini-3.7-flash','Gemini 3.7 Flash',true,true,30,
       ARRAY['low','medium','high'],'low','medium',true),
      ('google/gemini-3.8-flash','google','gemini-3.8-flash','Gemini 3.8 Flash',true,true,40,
       ARRAY['low','medium','high'],'low','medium',true),
      ('anthropic/claude-sonnet-5-5','anthropic','claude-sonnet-5-5','Claude Sonnet 5.5',true,true,50,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',true),
      ('anthropic/claude-opus-5-5','anthropic','claude-opus-5-5','Claude Opus 5.5',true,true,60,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',true),
      ('openai/gpt-6.2-sol','openai','gpt-6.2-sol','GPT-6.2 Sol',true,true,70,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',true))),
  7, 'the seven live rows are exactly as the 002D cutover left them, both Claude 5.5 rows included');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog), 9,
  'and with the two staged rows they are the whole catalog');
-- Staging moves no preference: nobody may be pointed at a staged row except by
-- the operator fixture in §5, which does not exist yet.
SELECT is((SELECT count(*)::int FROM public.user_ai_preferences
            WHERE preferred_model_id IN ('anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6')),
  0, 'no saved preference names either staged model');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. What a signed-in user is offered
-- ════════════════════════════════════════════════════════════════════════════

-- Read as `authenticated`, with the predicates the Settings controls filter on.
-- The staged rows' metadata is readable, as every catalog row's is; what matters
-- is that neither list contains them.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3600000-0000-0000-0000-000000000002'),
  $q$SELECT array_agg(id ORDER BY sort_order, id)::text
       FROM public.ai_model_catalog WHERE enabled AND selectable$q$),
  '{google/gemini-3.5-flash,google/gemini-3.6-flash,google/gemini-3.7-flash,google/gemini-3.8-flash,anthropic/claude-sonnet-5-5,anthropic/claude-opus-5-5,openai/gpt-6.2-sol}',
  'the models offered are exactly the seven live ones, in their existing order');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3600000-0000-0000-0000-000000000002'),
  $q$SELECT array_agg(id ORDER BY sort_order, id)::text
       FROM public.ai_model_catalog WHERE reasoning_selectable$q$),
  '{google/gemini-3.5-flash,google/gemini-3.6-flash,google/gemini-3.7-flash,google/gemini-3.8-flash,anthropic/claude-sonnet-5-5,anthropic/claude-opus-5-5,openai/gpt-6.2-sol}',
  'manual reasoning is open on exactly the same seven');

-- ════════════════════════════════════════════════════════════════════════════
-- 4. No client role can reach either staged model
-- ════════════════════════════════════════════════════════════════════════════

--
-- Five accounts: entitled, unentitled, entitled but inactive, and two whose
-- preferences an operator writes in §5.

INSERT INTO auth.users (id, email) VALUES
  ('e3600000-0000-0000-0000-000000000001','suite036-entitled@paperlume.test'),
  ('e3600000-0000-0000-0000-000000000002','suite036-unentitled@paperlume.test'),
  ('e3600000-0000-0000-0000-000000000003','suite036-inactive@paperlume.test'),
  ('e3600000-0000-0000-0000-000000000004','suite036-operator-sonnet@paperlume.test'),
  ('e3600000-0000-0000-0000-000000000005','suite036-operator-opus@paperlume.test');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id IN ('e3600000-0000-0000-0000-000000000001', 'e3600000-0000-0000-0000-000000000004',
                   'e3600000-0000-0000-0000-000000000005');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'past_due', ai_model_selection_enabled = true
 WHERE user_id = 'e3600000-0000-0000-0000-000000000003';

-- A saved pair that every refusal below must leave alone: the model 5.6 is meant
-- to replace, which stays selectable while its successor is only staged.
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000001','anthropic/claude-sonnet-5-5'),
  'ok', 'Claude Sonnet 5.5 is still selectable while its successor is staged');
SELECT is(pg_temp.set_level('e3600000-0000-0000-0000-000000000001','xhigh'),
  'ok', 'and still accepts a manual level');
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000001','anthropic/claude-sonnet-5-6'),
  'model_not_selectable', 'an entitled caller is refused the staged Claude Sonnet 5.6');
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000001','anthropic/claude-opus-5-6'),
  'model_not_selectable', 'and the staged Claude Opus 5.6');
-- The setter takes a catalog id, so the bare wire name is no way around it.
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000001','claude-sonnet-5-6'),
  'unknown_model', 'the bare Sonnet provider model name is refused too');
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000001','claude-opus-5-6'),
  'unknown_model', 'and the bare Opus one');
SELECT is(pg_temp.pair('e3600000-0000-0000-0000-000000000001'::uuid), 'anthropic/claude-sonnet-5-5:xhigh',
  'every refusal left the saved pair untouched');

SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000002','anthropic/claude-opus-5-6'),
  'not_entitled', 'an unentitled caller is refused at the entitlement gate');
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000003','anthropic/claude-opus-5-6'),
  'inactive_entitlement', 'an entitled caller whose plan is not active is refused');
SELECT is(pg_temp.pair('e3600000-0000-0000-0000-000000000002'::uuid) || ' ' || pg_temp.pair('e3600000-0000-0000-0000-000000000003'::uuid), 'NO_ROW NO_ROW',
  'neither refusal created a preference');
SELECT is(pg_temp.errcode_as('anon','',
  $q$SELECT * FROM public.set_current_user_ai_model('anthropic/claude-sonnet-5-6')$q$),
  '42501', 'anon cannot call the model setter');
SELECT is(pg_temp.errcode_as('anon','',
  $q$SELECT count(*) FROM public.ai_model_catalog WHERE id = 'anthropic/claude-opus-5-6'$q$),
  '42501', 'anon cannot even read the rows');

-- A forged request that skips the RPC and writes a table directly. The entitled
-- account is the strongest caller a client can be, and it holds SELECT only.
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3600000-0000-0000-0000-000000000001'),
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'anthropic/claude-opus-5-6'
      WHERE user_id = 'e3600000-0000-0000-0000-000000000001'$q$),
  '42501', 'an entitled caller cannot point their own preference at one directly');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3600000-0000-0000-0000-000000000002'),
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
     VALUES ('e3600000-0000-0000-0000-000000000002','anthropic/claude-sonnet-5-6')$q$),
  '42501', 'nor insert a preference naming one');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3600000-0000-0000-0000-000000000001'),
  $q$UPDATE public.ai_model_catalog SET selectable = true, reasoning_selectable = true
      WHERE id IN ('anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6')$q$),
  '42501', 'nor open the rows');
SELECT is(pg_temp.errcode_as('service_role', '',
  $q$UPDATE public.ai_model_catalog SET selectable = true
      WHERE id IN ('anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6')$q$),
  '42501', 'the service role an Edge Function holds cannot open them either');
SELECT is(pg_temp.errcode_as('service_role', '',
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
     VALUES ('e3600000-0000-0000-0000-000000000002','anthropic/claude-opus-5-6')$q$),
  '42501', 'nor write a preference naming one');
SELECT is(pg_temp.pair('e3600000-0000-0000-0000-000000000001'::uuid), 'anthropic/claude-sonnet-5-5:xhigh',
  'the saved pair is still exactly what the entitled caller chose');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id IN ('anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6')
              AND (selectable OR reasoning_selectable)),
  0, 'and both rows are still closed');

-- ════════════════════════════════════════════════════════════════════════════
-- 5. The acceptance path: an operator-written preference routes to each
-- ════════════════════════════════════════════════════════════════════════════

--
-- The canary path an operator would use on the acceptance account: an active,
-- entitled account and a preference row written outside the setters. Read the
-- way the resolver reads it, as that caller, with its `enabled` requirement.
-- The runtime half is pinned by claude56Staging.test.ts.

SELECT is(pg_temp.resolved_as('e3600000-0000-0000-0000-000000000004'), 'true NONE',
  'before the operator writes anything, the entitled account resolves to no saved model');
INSERT INTO public.user_ai_preferences (user_id, preferred_model_id) VALUES
  ('e3600000-0000-0000-0000-000000000004','anthropic/claude-sonnet-5-6'),
  ('e3600000-0000-0000-0000-000000000005','anthropic/claude-opus-5-6');
SELECT is(pg_temp.resolved_as('e3600000-0000-0000-0000-000000000004'),
  'true anthropic/claude-sonnet-5-6@low/medium',
  'an operator-written preference resolves to claude-sonnet-5-6 on Automatic low / medium');
SELECT is(pg_temp.resolved_as('e3600000-0000-0000-0000-000000000005'),
  'true anthropic/claude-opus-5-6@low/medium',
  'and to claude-opus-5-6 on Automatic low / medium');
-- Row-level security still scopes the read: one canary account cannot see the
-- other's preference.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3600000-0000-0000-0000-000000000004'),
  $q$SELECT string_agg(preferred_model_id, ',') FROM public.user_ai_preferences$q$),
  'anthropic/claude-sonnet-5-6', 'each canary account reads only its own preference');
SELECT is(pg_temp.set_level('e3600000-0000-0000-0000-000000000004','high'),
  'reasoning_not_selectable', 'a manual level is refused even on an account already pinned to Sonnet 5.6');
SELECT is(pg_temp.set_level('e3600000-0000-0000-0000-000000000005','max'),
  'reasoning_not_selectable', 'and on one pinned to Opus 5.6');
SELECT is(pg_temp.pair('e3600000-0000-0000-0000-000000000004'::uuid) || ' ' || pg_temp.pair('e3600000-0000-0000-0000-000000000005'::uuid),
  'anthropic/claude-sonnet-5-6:AUTOMATIC anthropic/claude-opus-5-6:AUTOMATIC',
  'and both refusals left those accounts on Automatic');
-- Re-choosing the staged model through the setter is still refused, even for an
-- account already pinned to it: the setter checks the row, not the history.
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000005','anthropic/claude-opus-5-6'),
  'model_not_selectable', 'the setter refuses the staged model even to the account pinned to it');
-- Leaving is always possible: clearing removes the row, so a canary account is
-- returned to the system default without an operator.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3600000-0000-0000-0000-000000000004'),
  $q$SELECT cleared::text FROM public.clear_current_user_ai_model()$q$),
  'true', 'a pinned account can clear the preference itself');
SELECT is(pg_temp.pair('e3600000-0000-0000-0000-000000000004'::uuid), 'NO_ROW', 'which returns it to the system default');
-- A disabled row is not routed even with the preference in place: `enabled` is
-- the resolver's switch, and the one an operator would throw first.
UPDATE public.ai_model_catalog SET enabled = false WHERE id = 'anthropic/claude-opus-5-6';
SELECT is(pg_temp.resolved_as('e3600000-0000-0000-0000-000000000005'), 'true NONE',
  'a disabled staged row is not routed, though the preference names it');
UPDATE public.ai_model_catalog SET enabled = true WHERE id = 'anthropic/claude-opus-5-6';

-- ════════════════════════════════════════════════════════════════════════════
-- 6. The rows obey the catalog constraints
-- ════════════════════════════════════════════════════════════════════════════

SELECT throws_ok(
  $q$UPDATE public.ai_model_catalog SET reasoning_levels = ARRAY['ultra','low','medium']
      WHERE id = 'anthropic/claude-sonnet-5-6'$q$,
  '23514', NULL, 'an invented level cannot become one of its reasoning levels');
SELECT throws_ok(
  $q$UPDATE public.ai_model_catalog SET auto_analyze_reasoning_level = 'off'
      WHERE id = 'anthropic/claude-opus-5-6'$q$,
  '23514', NULL, 'Automatic cannot use a level the row does not list, so `off` stays out');
SELECT throws_ok(
  $q$INSERT INTO public.ai_model_catalog (id, provider, provider_model, display_name)
     VALUES ('anthropic/claude-opus-5-6-copy','anthropic','claude-opus-5-6','Claude Opus 5.6 copy')$q$,
  '23505', NULL, 'the same provider model cannot be listed twice under another id');
SELECT throws_ok(
  $q$DELETE FROM public.ai_model_catalog WHERE id = 'anthropic/claude-opus-5-6'$q$,
  '23503', NULL, 'a row a saved preference names cannot be deleted from under it');

-- ════════════════════════════════════════════════════════════════════════════
-- 7. The security posture around them is unchanged
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(
  (SELECT string_agg(relname || ':' || relrowsecurity || ':' || relforcerowsecurity, ',' ORDER BY relname)
     FROM pg_class WHERE relnamespace = 'public'::regnamespace
      AND relname IN ('ai_model_catalog','user_ai_preferences')),
  'ai_model_catalog:true:true,user_ai_preferences:true:true',
  'row-level security is enabled and forced on both tables');
SELECT is(
  (SELECT string_agg(tablename || ':' || cmd || ':' || array_to_string(roles, '+') || ':' || qual, ' | ' ORDER BY tablename)
     FROM pg_policies WHERE schemaname = 'public'
      AND tablename IN ('ai_model_catalog','user_ai_preferences')),
  'ai_model_catalog:SELECT:authenticated:true | user_ai_preferences:SELECT:authenticated:(auth.uid() = user_id)',
  'each has its one read policy and no other');
SELECT is(
  (SELECT string_agg(DISTINCT table_name || ':' || grantee || ':' || privilege_type, ',')
     FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name IN ('ai_model_catalog','user_ai_preferences')
      AND grantee IN ('PUBLIC','anon','authenticated','service_role')),
  'ai_model_catalog:authenticated:SELECT,user_ai_preferences:authenticated:SELECT',
  'API roles hold SELECT for authenticated and nothing else');
SELECT is(
  (SELECT string_agg(p.proname || ':' || r.rolname, ',' ORDER BY p.proname, r.rolname)
     FROM pg_proc p CROSS JOIN pg_roles r
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('set_current_user_ai_model','clear_current_user_ai_model',
                        'set_current_user_ai_reasoning','clear_current_user_ai_reasoning')
      AND r.rolname IN ('anon','authenticated','service_role')
      AND has_function_privilege(r.oid, p.oid, 'EXECUTE')),
  'clear_current_user_ai_model:authenticated,clear_current_user_ai_reasoning:authenticated,set_current_user_ai_model:authenticated,set_current_user_ai_reasoning:authenticated',
  'the four preference RPCs are executable by authenticated only');

-- ════════════════════════════════════════════════════════════════════════════
-- 8. Telemetry attributes each staged model to itself
-- ════════════════════════════════════════════════════════════════════════════

--
-- The first two rows mirror what `buildAiProviderUsageEvent` produces for 1,000
-- input and 200 output tokens against the 2026-12-23 records: Sonnet 5.6 at $2 /
-- $10 per million, Opus 5.6 at $4 / $20. Neither record prices a cache write, so
-- that column is NULL.

INSERT INTO public.ai_provider_usage_events
  (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
   model_selection_source, reasoning_source, resolved_reasoning_level,
   provider_outcome, provider_http_status, provider_attempts, operation_outcome,
   usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
   output_tokens, reasoning_output_tokens, provider_total_tokens, has_unmodeled_usage,
   cost_status, list_price_estimate_usd, price_record_id, input_usd_per_mtok,
   cached_input_usd_per_mtok, cache_write_input_usd_per_mtok, output_usd_per_mtok)
VALUES
  ('2026-12-23T12:00:00Z','e3600000-0000-0000-0000-000000000004',1,'analyze','anthropic','claude-sonnet-5-6',
   'user_preference','automatic','low','completed',NULL,1,'succeeded',
   'reported',1000,0,0,200,50,NULL,false,
   'estimated',0.004000000000000,'anthropic/claude-sonnet-5-6@2026-12-23',2.00,0.10,NULL,10.00),
  ('2026-12-23T12:00:00Z','e3600000-0000-0000-0000-000000000005',1,'suggest','anthropic','claude-opus-5-6',
   'user_preference','automatic','medium','completed',NULL,1,'succeeded',
   'reported',1000,0,0,200,50,NULL,false,
   'estimated',0.008000000000000,'anthropic/claude-opus-5-6@2026-12-23',4.00,0.20,NULL,20.00);
SELECT is(
  (SELECT string_agg(provider || '/' || provider_model || '=' || price_record_id, ',' ORDER BY provider_model DESC)
     FROM public.ai_provider_usage_events
    WHERE user_id IN ('e3600000-0000-0000-0000-000000000004','e3600000-0000-0000-0000-000000000005')),
  'anthropic/claude-sonnet-5-6=anthropic/claude-sonnet-5-6@2026-12-23,anthropic/claude-opus-5-6=anthropic/claude-opus-5-6@2026-12-23',
  'each 5.6 event is stored with its exact provider model and its own price record');
SELECT throws_ok(
  $q$UPDATE public.ai_provider_usage_events SET price_record_id = 'anthropic/claude-sonnet-5-5@2026-10-07'
      WHERE user_id = 'e3600000-0000-0000-0000-000000000004'$q$,
  '23514', 'new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_record_matches_model"',
  'a Sonnet 5.6 event cannot carry a Sonnet 5.5 price record, although the rates are identical');
SELECT throws_ok(
  $q$UPDATE public.ai_provider_usage_events SET price_record_id = 'anthropic/claude-opus-5-5@2026-09-30'
      WHERE user_id = 'e3600000-0000-0000-0000-000000000005'$q$,
  '23514', 'new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_record_matches_model"',
  'nor an Opus 5.6 event the Opus 5.5 record');
-- A billed failure: `schema_enforcement_failed`, `max_tokens` and `refusal` all
-- end as an incomplete response whose usage is still recorded and priced.
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, has_unmodeled_usage, cost_status, list_price_estimate_usd,
        price_record_id, input_usd_per_mtok, cached_input_usd_per_mtok, output_usd_per_mtok)
     VALUES ('2026-12-23T12:00:00Z','e3600000-0000-0000-0000-000000000005',1,'analyze','anthropic','claude-opus-5-6',
        'user_preference','automatic','low','incomplete_response',1,'failed',
        'reported',1000,0,0,4096,false,'estimated',0.085920000000000,
        'anthropic/claude-opus-5-6@2026-12-23',4.00,0.20,20.00)$q$),
  '00000', 'a billed incomplete response is storable as a failed, priced event');
-- D11: usage served outside the standard `global` geography is billed at a
-- multiplier the record does not model, so the standard-rate amount is a floor.
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, has_unmodeled_usage, cost_status, list_price_estimate_usd,
        price_record_id, input_usd_per_mtok, cached_input_usd_per_mtok, output_usd_per_mtok)
     VALUES ('2026-12-23T12:00:00Z','e3600000-0000-0000-0000-000000000004',1,'suggest','anthropic','claude-sonnet-5-6',
        'user_preference','automatic','medium','completed',1,'succeeded',
        'reported',1000,0,0,200,true,'estimated_lower_bound',0.004000000000000,
        'anthropic/claude-sonnet-5-6@2026-12-23',2.00,0.10,10.00)$q$),
  '00000', 'a non-global inference geography is storable as a lower bound');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, has_unmodeled_usage, cost_status, list_price_estimate_usd,
        price_record_id, input_usd_per_mtok, cached_input_usd_per_mtok, output_usd_per_mtok)
     VALUES ('2026-12-23T12:00:00Z','e3600000-0000-0000-0000-000000000004',1,'suggest','anthropic','claude-sonnet-5-6',
        'user_preference','automatic','medium','completed',1,'succeeded',
        'reported',1000,0,0,200,true,'estimated',0.004000000000000,
        'anthropic/claude-sonnet-5-6@2026-12-23',2.00,0.10,10.00)$q$),
  '23514', 'but never as a complete estimate');
-- Neither record prices a cache write, so an event with one cannot be estimated;
-- it is stored with its tokens and no price.
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, has_unmodeled_usage, cost_status, list_price_estimate_usd,
        price_record_id, input_usd_per_mtok, cached_input_usd_per_mtok, output_usd_per_mtok)
     VALUES ('2026-12-23T12:00:00Z','e3600000-0000-0000-0000-000000000005',1,'suggest','anthropic','claude-opus-5-6',
        'user_preference','automatic','medium','completed',1,'succeeded',
        'reported',1000,0,100,200,false,'estimated',0.008000000000000,
        'anthropic/claude-opus-5-6@2026-12-23',4.00,0.20,20.00)$q$),
  '23514', 'an event with cache-write tokens cannot be estimated without a cache-write rate');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, has_unmodeled_usage, cost_status)
     VALUES ('2026-12-23T12:00:00Z','e3600000-0000-0000-0000-000000000005',1,'suggest','anthropic','claude-opus-5-6',
        'user_preference','automatic','medium','completed',1,'succeeded',
        'reported',1000,0,100,200,false,'unpriced')$q$),
  '00000', 'and is storable as unpriced');

SELECT * FROM finish();
ROLLBACK;
