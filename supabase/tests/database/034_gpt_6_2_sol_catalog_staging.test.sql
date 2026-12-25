-- AI-MODEL-CATALOG-REFRESH-002A suite 034: GPT-6.2 Sol.
--
-- Owns the one row 20261216221906 inserted: what it is, and that no client role
-- can point an account at it except through the setters. The older catalog
-- suites keep their own subjects — 012 still owns the catalog as a list, and
-- 028/029 still describe what the 001 refresh left.
--
-- ## Staged, then opened
--
-- 20261216221906 staged the row ENABLED, so a canary could route to it, and
-- refused it at every client entry point: the model setter, the reasoning
-- setter, and a direct write to either table. 20261220215316 (002D) then moved
-- every saved GPT-6.1 Sol preference onto it, retired GPT-6.1 Sol and opened this
-- row at 70. The staging gates in §3–§5 are therefore historical: this suite
-- asserts their inverted form, and suite 035 owns that cutover end to end. The
-- staged form itself, every gate included, is asserted by the unedited copy of
-- this file in `supabase/tests/catalog_checkpoints/20261216221906/`, which
-- `runCatalogStagingLane` runs on a populated database at exactly that
-- migration.
--
-- What a replay against an EMPTY database cannot show — that the cutover moved
-- each saved preference at its own level and left everything else alone — is
-- proved by the populated lane in `scripts/e2e-local.mjs`
-- (`runGpt62CutoverLane`), which runs the copy of this file frozen in
-- `supabase/tests/catalog_checkpoints/20261220215316/` on that populated
-- database. Nothing here may therefore assume an empty table.
--
-- ANTHROPIC-MODEL-UPGRADE-001B (20261223191923) later staged two more rows,
-- Claude Sonnet 5.6 and Claude Opus 5.6 (suite 036). They are set aside by
-- their exact ids where this suite counts the whole catalog.
-- ANTHROPIC-MODEL-UPGRADE-001D (20261224120807) then opened both at 50 and 60,
-- where Claude Sonnet 5.5 and Claude Opus 5.5 stood, and retired the two 5.5
-- rows in place at 150 and 160: §2 asserts them retired, and §3 lists the 5.6
-- pair where the 5.5 pair was. The copy frozen in
-- `supabase/tests/catalog_checkpoints/20261223191923/` asserts the catalog as
-- 001B left it, and `runClaude56StagingLane` runs it at exactly that migration.
-- GEMINI-MODEL-UPGRADE-001A then staged Gemini Helium and Gemini Hydrogen
-- (20261224230609). GEMINI-HYDROGEN-ONLY-001D replaced 001A's two-model
-- cutover, which never ran anywhere persistent, under the same version
-- 20261224231518. That Gemini cutover opens only Gemini Hydrogen, at 10, where
-- Gemini 3.5 Flash stood, and retires the four Flash rows in place at 110 to
-- 140 and Gemini Helium at 170 (suite 039). §2 asserts the Flash rows retired
-- and sets Helium and Hydrogen aside by their exact ids where it counts the
-- whole catalog, and §3 lists Hydrogen first, at 10.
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
-- 1. The row, exactly
-- ════════════════════════════════════════════════════════════════════════════

-- Identity and reasoning metadata are what 002A staged; the two flags and the
-- sort position are what 002D changed, and nothing else.
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = ('openai/gpt-6.2-sol','openai','gpt-6.2-sol','GPT-6.2 Sol',
           true,true,70,ARRAY['low','medium','high','xhigh','max'],'low','medium',true)),
  1, 'GPT-6.2 Sol is open exactly as approved: enabled, selectable, reasoning open, at 70');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE provider_model = 'gpt-6.2-sol' OR id ILIKE '%gpt-6.2%' OR display_name ILIKE '%GPT-6.2%'),
  1, 'it is the only row naming GPT-6.2 in any form');
-- The provider rejects `none`; the other two are not OpenAI levels for it.
SELECT ok((SELECT NOT reasoning_levels && ARRAY['none','off','minimal'] FROM public.ai_model_catalog
            WHERE id = 'openai/gpt-6.2-sol'),
  'it lists no level the provider rejects');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. Six of the seven retired rows, as whole rows
-- ════════════════════════════════════════════════════════════════════════════

-- The four Gemini Flash rows are the ones the Gemini cutover retired in place,
-- and the two Claude 5.5 rows the ones 001D retired in place, identity and
-- reasoning metadata kept. The seventh, Gemini Helium, which the Gemini cutover
-- retired in place at 170, is set aside below with Gemini Hydrogen.
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable) IN (
      ('google/gemini-3.5-flash','google','gemini-3.5-flash','Gemini 3.5 Flash',false,false,110,
       ARRAY['minimal','low','medium','high'],'minimal','medium',false),
      ('google/gemini-3.6-flash','google','gemini-3.6-flash','Gemini 3.6 Flash',false,false,120,
       ARRAY['minimal','low','medium','high'],'minimal','medium',false),
      ('google/gemini-3.7-flash','google','gemini-3.7-flash','Gemini 3.7 Flash',false,false,130,
       ARRAY['low','medium','high'],'low','medium',false),
      ('google/gemini-3.8-flash','google','gemini-3.8-flash','Gemini 3.8 Flash',false,false,140,
       ARRAY['low','medium','high'],'low','medium',false),
      ('anthropic/claude-sonnet-5-5','anthropic','claude-sonnet-5-5','Claude Sonnet 5.5',false,false,150,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',false),
      ('anthropic/claude-opus-5-5','anthropic','claude-opus-5-5','Claude Opus 5.5',false,false,160,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',false))),
  6, 'the four Gemini Flash rows are exactly as the Gemini cutover retired them, both Claude 5.5 rows as the Claude 5.6 cutover retired them');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id NOT IN ('anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6',
                             'google/gemini-helium','google/gemini-4-hydrogen')), 7,
  'and with GPT-6.2 Sol they are the whole catalog besides the two Claude 5.6 rows and the two new Gemini rows — GPT-6.1 Sol is gone');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. What a signed-in user is offered
-- ════════════════════════════════════════════════════════════════════════════

-- Read as `authenticated`, with the predicates the Settings controls filter on.
-- While staged, neither list contained the row; now it stands last in both,
-- where GPT-6.1 Sol stood, so the lists keep their length and order. 001D later
-- put the Claude 5.6 pair where the 5.5 pair stood, in the same way.
-- The Gemini cutover then put Gemini Hydrogen first, at 10, where Gemini 3.5
-- Flash stood, and retired the four Flash rows, so both lists are four long
-- now, GPT-6.2 Sol still last.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3400000-0000-0000-0000-000000000002'),
  $q$SELECT array_agg(id ORDER BY sort_order, id)::text
       FROM public.ai_model_catalog WHERE enabled AND selectable$q$),
  '{google/gemini-4-hydrogen,anthropic/claude-sonnet-5-6,anthropic/claude-opus-5-6,openai/gpt-6.2-sol}',
  'the models offered are the four, with GPT-6.2 Sol where GPT-6.1 Sol was, Claude 5.6 where Claude 5.5 was and Gemini Hydrogen at 10, where Gemini 3.5 Flash stood');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3400000-0000-0000-0000-000000000002'),
  $q$SELECT array_agg(id ORDER BY sort_order, id)::text
       FROM public.ai_model_catalog WHERE reasoning_selectable$q$),
  '{google/gemini-4-hydrogen,anthropic/claude-sonnet-5-6,anthropic/claude-opus-5-6,openai/gpt-6.2-sol}',
  'manual reasoning is open on exactly the same four');

-- ════════════════════════════════════════════════════════════════════════════
-- 4. Only the setters can point an account at it
-- ════════════════════════════════════════════════════════════════════════════

--
-- Four accounts: entitled, unentitled, entitled but inactive, and one whose
-- preference arrives the way the cutover writes it.

INSERT INTO auth.users (id, email) VALUES
  ('e3400000-0000-0000-0000-000000000001','suite034-entitled@paperlume.test'),
  ('e3400000-0000-0000-0000-000000000002','suite034-unentitled@paperlume.test'),
  ('e3400000-0000-0000-0000-000000000003','suite034-inactive@paperlume.test'),
  ('e3400000-0000-0000-0000-000000000004','suite034-moved@paperlume.test');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id IN ('e3400000-0000-0000-0000-000000000001', 'e3400000-0000-0000-0000-000000000004');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'past_due', ai_model_selection_enabled = true
 WHERE user_id = 'e3400000-0000-0000-0000-000000000003';

-- The staged form refused this model and kept GPT-6.1 Sol choosable. Inverted:
-- the model it replaced is gone, and this one is an ordinary choice.
SELECT is(pg_temp.set_model('e3400000-0000-0000-0000-000000000001','openai/gpt-6.1-sol'),
  'unknown_model', 'the model it replaced is refused as one that does not exist');
SELECT is(pg_temp.set_model('e3400000-0000-0000-0000-000000000001','openai/gpt-6.2-sol'),
  'ok', 'an entitled caller can now choose it');
SELECT is(pg_temp.set_level('e3400000-0000-0000-0000-000000000001','xhigh'),
  'ok', 'and a manual level on it');
-- The setter takes a catalog id, so the bare wire name is no way in either.
SELECT is(pg_temp.set_model('e3400000-0000-0000-0000-000000000001','gpt-6.2-sol'),
  'unknown_model', 'the bare provider model name is refused');
SELECT is(pg_temp.pair('e3400000-0000-0000-0000-000000000001'::uuid), 'openai/gpt-6.2-sol:xhigh',
  'the refusals left the saved pair exactly where the accepted calls put it');

SELECT is(pg_temp.set_model('e3400000-0000-0000-0000-000000000002','openai/gpt-6.2-sol'),
  'not_entitled', 'an unentitled caller is still refused at the entitlement gate');
SELECT is(pg_temp.set_model('e3400000-0000-0000-0000-000000000003','openai/gpt-6.2-sol'),
  'inactive_entitlement', 'an entitled caller whose plan is not active is still refused');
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
  '42501', 'an entitled caller still cannot write their own preference directly');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3400000-0000-0000-0000-000000000002'),
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
     VALUES ('e3400000-0000-0000-0000-000000000002','openai/gpt-6.2-sol')$q$),
  '42501', 'nor insert a preference naming it');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3400000-0000-0000-0000-000000000001'),
  $q$UPDATE public.ai_model_catalog SET selectable = false, reasoning_selectable = false
      WHERE id = 'openai/gpt-6.2-sol'$q$),
  '42501', 'nor close the row');
SELECT is(pg_temp.errcode_as('service_role', '',
  $q$UPDATE public.ai_model_catalog SET selectable = false WHERE id = 'openai/gpt-6.2-sol'$q$),
  '42501', 'the service role an Edge Function holds cannot close it either');
SELECT is(pg_temp.pair('e3400000-0000-0000-0000-000000000001'::uuid), 'openai/gpt-6.2-sol:xhigh',
  'the saved pair is still exactly what the entitled caller chose');

-- ════════════════════════════════════════════════════════════════════════════
-- 5. A preference the cutover moved routes to it, and keeps working
-- ════════════════════════════════════════════════════════════════════════════

--
-- The shape 002D leaves an Automatic GPT-6.1 Sol preference in, written here by
-- the table owner as the migration does. The join is the one the runtime
-- resolver performs, with its `enabled` requirement.

INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
VALUES ('e3400000-0000-0000-0000-000000000004','openai/gpt-6.2-sol');
SELECT is(
  (SELECT c.provider || '/' || c.provider_model || '@'
            || c.auto_analyze_reasoning_level || '/' || c.auto_suggest_reasoning_level
     FROM public.user_ai_preferences p
     JOIN public.ai_model_catalog c ON c.id = p.preferred_model_id
    WHERE p.user_id = 'e3400000-0000-0000-0000-000000000004' AND c.enabled),
  'openai/gpt-6.2-sol@low/medium',
  'a moved Automatic preference resolves to gpt-6.2-sol on Automatic low / medium');
-- Inverted from the staged form, which refused this as reasoning_not_selectable.
SELECT is(pg_temp.set_level('e3400000-0000-0000-0000-000000000004','high'),
  'ok', 'a manual level is now accepted on an account already on it');
SELECT is(pg_temp.pair('e3400000-0000-0000-0000-000000000004'::uuid), 'openai/gpt-6.2-sol:high',
  'and saved with the model kept');
-- Leaving is always possible: clearing removes the row, so the account returns to
-- the system default without an operator.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3400000-0000-0000-0000-000000000004'),
  $q$SELECT cleared::text FROM public.clear_current_user_ai_model()$q$),
  'true', 'the account can clear the preference itself');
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
-- 8. Telemetry attributes the model to itself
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
