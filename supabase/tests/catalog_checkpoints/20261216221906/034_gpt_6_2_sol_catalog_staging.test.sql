-- AI-MODEL-CATALOG-REFRESH-002A suite 034: GPT-6.2 Sol, staged.
--
-- Owns the one row 20261216221906 inserted: what it is, that staging it moved
-- nothing a user can see or choose, and that no client role can reach it. The
-- older catalog suites keep their own subjects — 012 still owns the catalog as a
-- list, and 028/029 still describe what the 001 refresh left, setting this one
-- row aside by its exact id.
--
-- ## The property this suite exists to defend
--
-- The row is ENABLED, because a canary has to route to it, and it is refused at
-- every client entry point: the model setter, the reasoning setter, and a direct
-- write to either table. So only an operator can point an account at it.
--
-- When a later cutover opens the row, §3 and §4 are what must change with it.
--
-- What a replay against an EMPTY database cannot show — that the migration leaves
-- real preferences, entitlements, counters, credits and telemetry alone, and that
-- it refuses a catalog it was not reviewed against — is proved by the populated
-- lane in `scripts/e2e-local.mjs` (`runCatalogStagingLane`), which then runs this
-- same file on that populated database. Nothing here may therefore assume an
-- empty table.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials; no provider request of any kind. pgTAP
-- is created inside the transaction and rolled back with it.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- Same shape as 011/012/016/018/019/028/029.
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

SELECT plan(37);

-- ════════════════════════════════════════════════════════════════════════════
-- 1. The staged row, exactly
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = ('openai/gpt-6.2-sol','openai','gpt-6.2-sol','GPT-6.2 Sol',
           true,false,80,ARRAY['low','medium','high','xhigh','max'],'low','medium',false)),
  1, 'GPT-6.2 Sol is staged exactly as reviewed: enabled, not selectable, reasoning closed, at 80');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE provider_model = 'gpt-6.2-sol' OR id ILIKE '%gpt-6.2%' OR display_name ILIKE '%GPT-6.2%'),
  1, 'it is the only row naming GPT-6.2 in any form');
-- The provider rejects `none`; the other two are not OpenAI levels for it.
SELECT ok((SELECT NOT reasoning_levels && ARRAY['none','off','minimal'] FROM public.ai_model_catalog
            WHERE id = 'openai/gpt-6.2-sol'),
  'it lists no level the provider rejects');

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
      ('openai/gpt-6.1-sol','openai','gpt-6.1-sol','GPT-6.1 Sol',true,true,70,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',true))),
  7, 'the seven live rows are exactly as the 001 cutover left them, GPT-6.1 Sol included');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog), 8,
  'and with the staged row they are the whole catalog');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. What a signed-in user is offered
-- ════════════════════════════════════════════════════════════════════════════

-- Read as `authenticated`, with the predicates the Settings controls filter on.
-- The staged row's metadata is readable, as every catalog row's is; what matters
-- is that neither list contains it.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3400000-0000-0000-0000-000000000002'),
  $q$SELECT array_agg(id ORDER BY sort_order, id)::text
       FROM public.ai_model_catalog WHERE enabled AND selectable$q$),
  '{google/gemini-3.5-flash,google/gemini-3.6-flash,google/gemini-3.7-flash,google/gemini-3.8-flash,anthropic/claude-sonnet-5-5,anthropic/claude-opus-5-5,openai/gpt-6.1-sol}',
  'the models offered are exactly the seven live ones, in their existing order');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3400000-0000-0000-0000-000000000002'),
  $q$SELECT array_agg(id ORDER BY sort_order, id)::text
       FROM public.ai_model_catalog WHERE reasoning_selectable$q$),
  '{google/gemini-3.5-flash,google/gemini-3.6-flash,google/gemini-3.7-flash,google/gemini-3.8-flash,anthropic/claude-sonnet-5-5,anthropic/claude-opus-5-5,openai/gpt-6.1-sol}',
  'manual reasoning is open on exactly the same seven');

-- ════════════════════════════════════════════════════════════════════════════
-- 4. No client role can reach the staged model
-- ════════════════════════════════════════════════════════════════════════════

--
-- Four accounts: entitled, unentitled, entitled but inactive, and one whose
-- preference an operator wrote.

INSERT INTO auth.users (id, email) VALUES
  ('e3400000-0000-0000-0000-000000000001','suite034-entitled@paperlume.test'),
  ('e3400000-0000-0000-0000-000000000002','suite034-unentitled@paperlume.test'),
  ('e3400000-0000-0000-0000-000000000003','suite034-inactive@paperlume.test'),
  ('e3400000-0000-0000-0000-000000000004','suite034-operator-pinned@paperlume.test');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id IN ('e3400000-0000-0000-0000-000000000001', 'e3400000-0000-0000-0000-000000000004');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'past_due', ai_model_selection_enabled = true
 WHERE user_id = 'e3400000-0000-0000-0000-000000000003';

-- A saved pair that every refusal below must leave alone.
SELECT is(pg_temp.set_model('e3400000-0000-0000-0000-000000000001','openai/gpt-6.1-sol'),
  'ok', 'GPT-6.1 Sol is still selectable while its replacement is staged');
SELECT is(pg_temp.set_level('e3400000-0000-0000-0000-000000000001','xhigh'),
  'ok', 'and still accepts a manual level');
SELECT is(pg_temp.set_model('e3400000-0000-0000-0000-000000000001','openai/gpt-6.2-sol'),
  'model_not_selectable', 'an entitled caller is refused the staged model');
-- The setter takes a catalog id, so the bare wire name is no way around it.
SELECT is(pg_temp.set_model('e3400000-0000-0000-0000-000000000001','gpt-6.2-sol'),
  'unknown_model', 'the bare provider model name is refused too');
SELECT is(pg_temp.pair('e3400000-0000-0000-0000-000000000001'::uuid), 'openai/gpt-6.1-sol:xhigh',
  'both refusals left the saved pair untouched');

SELECT is(pg_temp.set_model('e3400000-0000-0000-0000-000000000002','openai/gpt-6.2-sol'),
  'not_entitled', 'an unentitled caller is refused at the entitlement gate');
SELECT is(pg_temp.set_model('e3400000-0000-0000-0000-000000000003','openai/gpt-6.2-sol'),
  'inactive_entitlement', 'an entitled caller whose plan is not active is refused');
SELECT is(pg_temp.pair('e3400000-0000-0000-0000-000000000002'::uuid) || ' ' || pg_temp.pair('e3400000-0000-0000-0000-000000000003'::uuid), 'NO_ROW NO_ROW',
  'neither refusal created a preference');
SELECT is(pg_temp.errcode_as('anon','',
  $q$SELECT * FROM public.set_current_user_ai_model('openai/gpt-6.2-sol')$q$),
  '42501', 'anon cannot call the model setter');
SELECT is(pg_temp.errcode_as('anon','',
  $q$SELECT count(*) FROM public.ai_model_catalog WHERE id = 'openai/gpt-6.2-sol'$q$),
  '42501', 'anon cannot even read the row');

-- A forged request that skips the RPC and writes a table directly. The entitled
-- account is the strongest caller a client can be, and it holds SELECT only.
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3400000-0000-0000-0000-000000000001'),
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'openai/gpt-6.2-sol'
      WHERE user_id = 'e3400000-0000-0000-0000-000000000001'$q$),
  '42501', 'an entitled caller cannot point their own preference at it directly');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3400000-0000-0000-0000-000000000002'),
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
     VALUES ('e3400000-0000-0000-0000-000000000002','openai/gpt-6.2-sol')$q$),
  '42501', 'nor insert a preference naming it');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3400000-0000-0000-0000-000000000001'),
  $q$UPDATE public.ai_model_catalog SET selectable = true, reasoning_selectable = true
      WHERE id = 'openai/gpt-6.2-sol'$q$),
  '42501', 'nor open the row');
SELECT is(pg_temp.errcode_as('service_role', '',
  $q$UPDATE public.ai_model_catalog SET selectable = true WHERE id = 'openai/gpt-6.2-sol'$q$),
  '42501', 'the service role an Edge Function holds cannot open it either');
SELECT is(pg_temp.pair('e3400000-0000-0000-0000-000000000001'::uuid), 'openai/gpt-6.1-sol:xhigh',
  'the saved pair is still exactly what the entitled caller chose');

-- ════════════════════════════════════════════════════════════════════════════
-- 5. An operator-written preference routes to it, and stays on Automatic
-- ════════════════════════════════════════════════════════════════════════════

--
-- The canary path: the join the runtime resolver performs, with its `enabled`
-- requirement. The runtime half is pinned by gpt62SolStaging.test.ts.

INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
VALUES ('e3400000-0000-0000-0000-000000000004','openai/gpt-6.2-sol');
SELECT is(
  (SELECT c.provider || '/' || c.provider_model || '@'
            || c.auto_analyze_reasoning_level || '/' || c.auto_suggest_reasoning_level
     FROM public.user_ai_preferences p
     JOIN public.ai_model_catalog c ON c.id = p.preferred_model_id
    WHERE p.user_id = 'e3400000-0000-0000-0000-000000000004' AND c.enabled),
  'openai/gpt-6.2-sol@low/medium',
  'an operator-written preference resolves to gpt-6.2-sol on Automatic low / medium');
SELECT is(pg_temp.set_level('e3400000-0000-0000-0000-000000000004','high'),
  'reasoning_not_selectable', 'a manual level is refused even on an account already pinned to it');
SELECT is(pg_temp.pair('e3400000-0000-0000-0000-000000000004'::uuid), 'openai/gpt-6.2-sol:AUTOMATIC',
  'and the refusal left that account on Automatic');
-- Leaving is always possible: clearing removes the row, so a canary account is
-- returned to the system default without an operator.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3400000-0000-0000-0000-000000000004'),
  $q$SELECT cleared::text FROM public.clear_current_user_ai_model()$q$),
  'true', 'the pinned account can clear the preference itself');
SELECT is(pg_temp.pair('e3400000-0000-0000-0000-000000000004'::uuid), 'NO_ROW', 'which returns it to the system default');

-- ════════════════════════════════════════════════════════════════════════════
-- 6. The row obeys the catalog constraints
-- ════════════════════════════════════════════════════════════════════════════

SELECT throws_ok(
  $q$UPDATE public.ai_model_catalog SET reasoning_levels = ARRAY['ultra','low','medium']
      WHERE id = 'openai/gpt-6.2-sol'$q$,
  '23514', NULL, 'an invented level cannot become one of its reasoning levels');
SELECT throws_ok(
  $q$UPDATE public.ai_model_catalog SET auto_analyze_reasoning_level = 'none'
      WHERE id = 'openai/gpt-6.2-sol'$q$,
  '23514', NULL, 'Automatic cannot use a level the row does not list, so `none` stays out');
SELECT throws_ok(
  $q$INSERT INTO public.ai_model_catalog (id, provider, provider_model, display_name)
     VALUES ('openai/gpt-6.2-sol-copy','openai','gpt-6.2-sol','GPT-6.2 Sol copy')$q$,
  '23505', NULL, 'the same provider model cannot be listed twice under another id');

-- ════════════════════════════════════════════════════════════════════════════
-- 7. The security posture around it is unchanged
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
-- 8. Telemetry attributes the staged model to itself
-- ════════════════════════════════════════════════════════════════════════════

--
-- The row mirrors what `buildAiProviderUsageEvent` produces for 1,000 input and
-- 200 output tokens against the shipped 2026-12-16 record.

INSERT INTO public.ai_provider_usage_events
  (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
   model_selection_source, reasoning_source, resolved_reasoning_level,
   provider_outcome, provider_http_status, provider_attempts, operation_outcome,
   usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
   output_tokens, reasoning_output_tokens, provider_total_tokens, has_unmodeled_usage,
   cost_status, list_price_estimate_usd, price_record_id, input_usd_per_mtok,
   cached_input_usd_per_mtok, cache_write_input_usd_per_mtok, output_usd_per_mtok)
VALUES
  ('2026-12-20T12:00:00Z','e3400000-0000-0000-0000-000000000004',1,'analyze','openai','gpt-6.2-sol',
   'user_preference','automatic','low','completed',NULL,1,'succeeded',
   'reported',1000,0,0,200,50,1200,false,
   'estimated',0.004000000000000,'openai/gpt-6.2-sol@2026-12-16',2.00,0.10,2.50,10.00);
SELECT is(
  (SELECT provider || '/' || provider_model || '=' || price_record_id
     FROM public.ai_provider_usage_events WHERE user_id = 'e3400000-0000-0000-0000-000000000004'),
  'openai/gpt-6.2-sol=openai/gpt-6.2-sol@2026-12-16',
  'a GPT-6.2 Sol event is stored with its exact provider model and its own price record');
SELECT throws_ok(
  $q$UPDATE public.ai_provider_usage_events SET price_record_id = 'openai/gpt-6.1-sol@2026-09-30'
      WHERE user_id = 'e3400000-0000-0000-0000-000000000004'$q$,
  '23514', 'new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_record_matches_model"',
  'it cannot carry the GPT-6.1 Sol price record, although the rates are identical');
-- What the adapter records above the standard long-context boundary: the tokens,
-- and no price, because no shipped record covers that tier.
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, has_unmodeled_usage, cost_status)
     VALUES ('2026-12-20T12:00:00Z','e3400000-0000-0000-0000-000000000004',1,'suggest','openai','gpt-6.2-sol',
        'user_preference','automatic','medium','completed',1,'succeeded',
        'reported',272001,0,0,200,false,'unpriced')$q$),
  '00000', 'an event above 272,000 input tokens is storable as unpriced');

SELECT * FROM finish();
ROLLBACK;
