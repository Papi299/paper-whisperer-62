-- ANTHROPIC-MODEL-UPGRADE-001B suite 036: Claude Sonnet 5.6 and Claude Opus 5.6.
--
-- Owns the two rows 20261223191923 inserted: what they are, and that no client
-- role can point an account at either except through the setters. The older
-- catalog suites keep their own subjects — 012 still owns the catalog as a
-- list, 018 the paid-provider family, 019 manual reasoning, and 028/029/034/035
-- what the 001 and 002 refreshes left.
--
-- ## Staged, then opened
--
-- 20261223191923 staged both rows ENABLED, so a canary could route to them, and
-- refused them at every client entry point: the model setter, the reasoning
-- setter, and a direct write to either table — so only an operator could point
-- an account at one, the acceptance-account path in docs/deployment.md §18.
-- ANTHROPIC-MODEL-UPGRADE-001D (20261224120807) then opened both at 50 and 60,
-- where Claude Sonnet 5.5 and Claude Opus 5.5 stood, moved every saved 5.5
-- preference onto the 5.6 model of its family at its own level, and retired
-- both 5.5 rows in place at 150 and 160. The staging gates in §3–§5 are
-- therefore historical: this suite asserts their inverted form. The staged form
-- itself, every gate included, is asserted by the unedited copy of this file in
-- `supabase/tests/catalog_checkpoints/20261223191923/`.
--
-- GEMINI-MODEL-UPGRADE-001A then staged Gemini Helium and Gemini Hydrogen
-- (20261224230609). GEMINI-HYDROGEN-ONLY-001D replaced 001A's two-model
-- cutover, which never ran anywhere persistent, under the same version
-- 20261224231518. That Gemini cutover opens only Gemini Hydrogen, at 10, where
-- Gemini 3.5 Flash stood, and retires the four Flash rows in place at 110 to
-- 140 and Gemini Helium at 170 (suite 039). So §2 asserts nine other rows,
-- Helium among the retired ones, and §3 lists Gemini Hydrogen ahead of the 5.6
-- pair.
--
-- What a replay against an EMPTY database cannot show — that the staging left
-- real preferences, entitlements, counters, credits, internal access and
-- telemetry alone, and that it refused a catalog it was not reviewed against —
-- is proved by the populated lane in `scripts/e2e-local.mjs`
-- (`runClaude56StagingLane`), which then runs that frozen copy on the populated
-- database at exactly that migration. Nothing here may therefore assume an
-- empty table.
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
-- 1. The two rows, exactly
-- ════════════════════════════════════════════════════════════════════════════

-- Identity and reasoning metadata are what 001B staged; the two flags and the
-- sort position are what 001D changed, and nothing else.
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = ('anthropic/claude-sonnet-5-6','anthropic','claude-sonnet-5-6','Claude Sonnet 5.6',
           true,true,50,ARRAY['low','medium','high','xhigh','max'],'low','medium',true)),
  1, 'Claude Sonnet 5.6 is open exactly as approved: enabled, selectable, reasoning open, at 50');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = ('anthropic/claude-opus-5-6','anthropic','claude-opus-5-6','Claude Opus 5.6',
           true,true,60,ARRAY['low','medium','high','xhigh','max'],'low','medium',true)),
  1, 'Claude Opus 5.6 is open exactly as approved: enabled, selectable, reasoning open, at 60');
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
-- 2. The nine other rows, as whole rows
-- ════════════════════════════════════════════════════════════════════════════

-- GPT-6.2 Sol is unchanged; the two Claude 5.5 rows are the ones 001D retired
-- in place, and the four Gemini Flash rows and Gemini Helium the ones the
-- Gemini cutover retired in place, identity and reasoning metadata kept;
-- Gemini Hydrogen is open at 10, where Gemini 3.5 Flash stood.
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable) IN (
      ('google/gemini-4-hydrogen','google','gemini-4-hydrogen','Gemini Hydrogen',true,true,10,
       ARRAY['low','medium','high','xhigh'],'low','medium',true),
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
       ARRAY['low','medium','high','xhigh','max'],'low','medium',false),
      ('google/gemini-helium','google','gemini-helium','Gemini Helium',false,false,170,
       ARRAY['minimal','low','medium','high','xhigh'],'minimal','medium',false),
      ('openai/gpt-6.2-sol','openai','gpt-6.2-sol','GPT-6.2 Sol',true,true,70,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',true))),
  9, 'GPT-6.2 Sol is exactly as the 002D cutover left it, Gemini Hydrogen as the Gemini cutover opened it, the four Gemini Flash rows, Gemini Helium and both Claude 5.5 rows retired in place');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog), 11,
  'and with the two Claude 5.6 rows they are the whole catalog');
-- Staging moved no preference. The cutover moved every Claude 5.5 preference
-- onto the 5.6 model of its family before it retired the 5.5 rows, so — stated
-- over the whole table — none is left on a retired row.
SELECT is((SELECT count(*)::int FROM public.user_ai_preferences
            WHERE preferred_model_id IN ('anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5')),
  0, 'no saved preference names either retired Claude 5.5 model');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. What a signed-in user is offered
-- ════════════════════════════════════════════════════════════════════════════

-- Read as `authenticated`, with the predicates the Settings controls filter on.
-- While staged, neither list contained the rows; 001D put them at 50 and 60 in
-- both, where the Claude 5.5 pair stood, keeping the lists' length and order.
-- The Gemini cutover has since put Gemini Hydrogen ahead of them, at 10, where
-- Gemini 3.5 Flash stood, and retired the four Flash rows in place, so both
-- lists are four long now.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3600000-0000-0000-0000-000000000002'),
  $q$SELECT array_agg(id ORDER BY sort_order, id)::text
       FROM public.ai_model_catalog WHERE enabled AND selectable$q$),
  '{google/gemini-4-hydrogen,anthropic/claude-sonnet-5-6,anthropic/claude-opus-5-6,openai/gpt-6.2-sol}',
  'the models offered are the four, with Claude Sonnet 5.6 and Opus 5.6 where the 5.5 pair was');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3600000-0000-0000-0000-000000000002'),
  $q$SELECT array_agg(id ORDER BY sort_order, id)::text
       FROM public.ai_model_catalog WHERE reasoning_selectable$q$),
  '{google/gemini-4-hydrogen,anthropic/claude-sonnet-5-6,anthropic/claude-opus-5-6,openai/gpt-6.2-sol}',
  'manual reasoning is open on exactly the same four');

-- ════════════════════════════════════════════════════════════════════════════
-- 4. Only the setters can point an account at either
-- ════════════════════════════════════════════════════════════════════════════

--
-- Five accounts: entitled, unentitled, entitled but inactive, and two whose
-- preferences arrive in §5 the way the cutover writes them.

INSERT INTO auth.users (id, email) VALUES
  ('e3600000-0000-0000-0000-000000000001','suite036-entitled@paperlume.test'),
  ('e3600000-0000-0000-0000-000000000002','suite036-unentitled@paperlume.test'),
  ('e3600000-0000-0000-0000-000000000003','suite036-inactive@paperlume.test'),
  ('e3600000-0000-0000-0000-000000000004','suite036-moved-sonnet@paperlume.test'),
  ('e3600000-0000-0000-0000-000000000005','suite036-moved-opus@paperlume.test');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id IN ('e3600000-0000-0000-0000-000000000001', 'e3600000-0000-0000-0000-000000000004',
                   'e3600000-0000-0000-0000-000000000005');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'past_due', ai_model_selection_enabled = true
 WHERE user_id = 'e3600000-0000-0000-0000-000000000003';

-- A saved pair that every refusal below must leave alone. In the staged form it
-- was saved on Claude Sonnet 5.5, and both 5.6 models were refused. Inverted:
-- Claude Sonnet 5.6 is an ordinary choice, and the retired 5.5 pair is refused
-- as `model_disabled` — the setter reads `enabled` before `selectable`.
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000001','anthropic/claude-sonnet-5-6'),
  'ok', 'an entitled caller can now choose Claude Sonnet 5.6');
SELECT is(pg_temp.set_level('e3600000-0000-0000-0000-000000000001','xhigh'),
  'ok', 'and a manual level on it');
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000001','anthropic/claude-sonnet-5-5'),
  'model_disabled', 'an entitled caller is refused the retired Claude Sonnet 5.5');
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000001','anthropic/claude-opus-5-5'),
  'model_disabled', 'and the retired Claude Opus 5.5');
-- The setter takes a catalog id, so the bare wire name is no way in either.
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000001','claude-sonnet-5-6'),
  'unknown_model', 'the bare Sonnet provider model name is refused too');
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000001','claude-opus-5-6'),
  'unknown_model', 'and the bare Opus one');
SELECT is(pg_temp.pair('e3600000-0000-0000-0000-000000000001'::uuid), 'anthropic/claude-sonnet-5-6:xhigh',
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
  $q$UPDATE public.ai_model_catalog SET selectable = false, reasoning_selectable = false
      WHERE id IN ('anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6')$q$),
  '42501', 'nor close the rows');
SELECT is(pg_temp.errcode_as('service_role', '',
  $q$UPDATE public.ai_model_catalog SET selectable = false
      WHERE id IN ('anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6')$q$),
  '42501', 'the service role an Edge Function holds cannot close them either');
SELECT is(pg_temp.errcode_as('service_role', '',
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
     VALUES ('e3600000-0000-0000-0000-000000000002','anthropic/claude-opus-5-6')$q$),
  '42501', 'nor write a preference naming one');
SELECT is(pg_temp.pair('e3600000-0000-0000-0000-000000000001'::uuid), 'anthropic/claude-sonnet-5-6:xhigh',
  'the saved pair is still exactly what the entitled caller chose');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id IN ('anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6')
              AND enabled AND selectable AND reasoning_selectable),
  2, 'and both rows are still open');

-- ════════════════════════════════════════════════════════════════════════════
-- 5. A preference the cutover moved routes to each, and keeps working
-- ════════════════════════════════════════════════════════════════════════════

--
-- An active, entitled account holding the shape 001D leaves an Automatic Claude
-- 5.5 preference in: the 5.6 model of its family on Automatic, written by the
-- table owner as the migration writes it — the path an operator's canary
-- preference took while the rows were staged. Read the way the resolver reads
-- it, as that caller, with its `enabled` requirement.

SELECT is(pg_temp.resolved_as('e3600000-0000-0000-0000-000000000004'), 'true NONE',
  'before its preference is written, the entitled account resolves to no saved model');
INSERT INTO public.user_ai_preferences (user_id, preferred_model_id) VALUES
  ('e3600000-0000-0000-0000-000000000004','anthropic/claude-sonnet-5-6'),
  ('e3600000-0000-0000-0000-000000000005','anthropic/claude-opus-5-6');
SELECT is(pg_temp.resolved_as('e3600000-0000-0000-0000-000000000004'),
  'true anthropic/claude-sonnet-5-6@low/medium',
  'a moved Automatic preference resolves to claude-sonnet-5-6 on Automatic low / medium');
SELECT is(pg_temp.resolved_as('e3600000-0000-0000-0000-000000000005'),
  'true anthropic/claude-opus-5-6@low/medium',
  'and to claude-opus-5-6 on Automatic low / medium');
-- Row-level security still scopes the read: one account cannot see the other's
-- preference.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3600000-0000-0000-0000-000000000004'),
  $q$SELECT string_agg(preferred_model_id, ',') FROM public.user_ai_preferences$q$),
  'anthropic/claude-sonnet-5-6', 'each account reads only its own preference');
-- Inverted from the staged form, which refused both as reasoning_not_selectable.
SELECT is(pg_temp.set_level('e3600000-0000-0000-0000-000000000004','high'),
  'ok', 'a manual level is now accepted on an account already on Sonnet 5.6');
SELECT is(pg_temp.set_level('e3600000-0000-0000-0000-000000000005','max'),
  'ok', 'and on one already on Opus 5.6');
SELECT is(pg_temp.pair('e3600000-0000-0000-0000-000000000004'::uuid) || ' ' || pg_temp.pair('e3600000-0000-0000-0000-000000000005'::uuid),
  'anthropic/claude-sonnet-5-6:high anthropic/claude-opus-5-6:max',
  'and both were saved with the model kept');
-- Re-choosing the model through the setter is accepted too, from an account
-- already on it: the setter checks the row, not the history.
SELECT is(pg_temp.set_model('e3600000-0000-0000-0000-000000000005','anthropic/claude-opus-5-6'),
  'ok', 'the setter accepts the model from the account already on it');
-- Leaving is always possible: clearing removes the row, so the account returns to
-- the system default without an operator.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3600000-0000-0000-0000-000000000004'),
  $q$SELECT cleared::text FROM public.clear_current_user_ai_model()$q$),
  'true', 'the account can clear the preference itself');
SELECT is(pg_temp.pair('e3600000-0000-0000-0000-000000000004'::uuid), 'NO_ROW', 'which returns it to the system default');
-- A disabled row is not routed even with the preference in place: `enabled` is
-- the resolver's switch, and the one an operator would throw first.
UPDATE public.ai_model_catalog SET enabled = false WHERE id = 'anthropic/claude-opus-5-6';
SELECT is(pg_temp.resolved_as('e3600000-0000-0000-0000-000000000005'), 'true NONE',
  'a disabled row is not routed, though the preference names it');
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
-- 8. Telemetry attributes each model to itself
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
