-- AI-MANUAL-REASONING-001 suite 019: manual reasoning, activated for users.
--
-- Owns the database half of migration 20260919075655, which set
-- `reasoning_selectable = true` on exactly the six catalog rows that existed
-- then, and granted EXECUTE on `set_current_user_ai_reasoning(text)` to
-- `authenticated`. The OPEN SET has since moved — 001A staged three rows
-- closed, 001D's Phase-D cutover (20261001092335) retired two rows and opened
-- the three replacements, and the later cutovers section 1 narrates swapped in
-- GPT-6.2 Sol, Claude 5.6 and Gemini Hydrogen — so what this suite asserts is
-- the CURRENT open set of four, with the grant and the client path unchanged.
--
-- The latest: GEMINI-MODEL-UPGRADE-001A staged Gemini Helium and Gemini
-- Hydrogen (20261224230609), and GEMINI-HYDROGEN-ONLY-001D replaced 001A's
-- two-model cutover, which never ran anywhere persistent, under the same
-- version, 20261224231518. The cutover opens only Gemini Hydrogen, at 10, and
-- retires the four Gemini Flash rows in place at 110-140 and Gemini Helium at
-- 170. So wherever this suite used a Flash row as a live model it now uses
-- Gemini Hydrogen, section 3 shows each retired row refused at the pin,
-- section 5 shows on `max` the resets it used to show on `minimal`, and suite
-- 039 owns the cutover itself.
--
-- ## Where the boundary is
--
--   * 016 owns the MECHANISM that 001C built: the vocabulary constraints, the
--     setter's business rules, the model setter's reset-on-switch, the row
--     locks and write truthfulness, and the clear RPC.
--   * 018 owns what the two 001E paid rows WERE and that they are now retired.
--   * 019 — this suite — owns the ACTIVATION: which rows are open, who may call
--     the setter and nobody else, and that the real client path works end to end
--     for every level of every model and refuses everything else.
--
-- Every database suite runs against the FINAL migration state, so the staging
-- claims 016, 018 and 003 used to make ("granted to no role", "no row offers
-- manual reasoning") were inverted or moved here rather than deleted. The staged
-- history is not lost: 20260912120000, 20260917201856 and 20260918210017 each
-- carry a fail-closed verify block proving manual reasoning was still off when
-- they ran, and those blocks replay on every reset.
--
-- ## Why every setter call here runs as `authenticated`
--
-- Before activation, 016 had to exercise the setter as its OWNER because
-- `authenticated` could not call it. That proved the business logic but not the
-- path a browser takes. Here every call goes through `SET ROLE authenticated`
-- with the caller's JWT claims — the exact privilege context of a signed-in
-- supabase-js client — so an accepted level is proof the grant, the catalog flag
-- and the business rules all agree.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials; no provider request of any kind. pgTAP
-- is created inside the transaction and rolled back with it.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- Same shape as 011/012/016/018: run a statement as a given role with a given
-- JWT claim set, and report only the SQLSTATE or a single scalar.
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

-- The saved (model, level) pair for one user, as one comparable string.
CREATE FUNCTION pg_temp.pair(p_uid uuid) RETURNS text LANGUAGE sql STABLE AS $hlp$
  SELECT COALESCE(
    (SELECT preferred_model_id || ':' || COALESCE(preferred_reasoning_level, 'AUTOMATIC')
       FROM public.user_ai_preferences WHERE user_id = p_uid),
    'NO_ROW');
$hlp$;

-- The reasoning setter, as a signed-in client calls it.
CREATE FUNCTION pg_temp.set_level(p_uid text, p_level text) RETURNS text
LANGUAGE sql AS $hlp$
  SELECT pg_temp.scalar_as('authenticated', pg_temp.claims(p_uid),
    format('SELECT reason FROM public.set_current_user_ai_reasoning(%L)', p_level));
$hlp$;

-- The model setter, as a signed-in client calls it: `reason:reasoning_reset`.
CREATE FUNCTION pg_temp.set_model(p_uid text, p_model text) RETURNS text
LANGUAGE sql AS $hlp$
  SELECT pg_temp.scalar_as('authenticated', pg_temp.claims(p_uid),
    format('SELECT reason || '':'' || reasoning_reset::text FROM public.set_current_user_ai_model(%L)', p_model));
$hlp$;

-- A write and then the pair it left behind: `result>model:level`.
--
-- Two STATEMENTS, not one expression. `pair` is STABLE, so inside the same
-- query as the write it would read the snapshot from before the write and
-- report the previous pair — and relying on argument evaluation order would be
-- no better. A second statement takes a fresh snapshot that sees the write.
CREATE FUNCTION pg_temp.step_level(p_uid text, p_level text) RETURNS text
LANGUAGE plpgsql AS $hlp$
DECLARE v_result text;
BEGIN
  v_result := pg_temp.set_level(p_uid, p_level);
  RETURN v_result || '>' || pg_temp.pair(p_uid::uuid);
END;
$hlp$;

CREATE FUNCTION pg_temp.step_model(p_uid text, p_model text) RETURNS text
LANGUAGE plpgsql AS $hlp$
DECLARE v_result text;
BEGIN
  v_result := pg_temp.set_model(p_uid, p_model);
  RETURN v_result || '>' || pg_temp.pair(p_uid::uuid);
END;
$hlp$;

-- Call the reasoning setter once per level, in order, and report each call as
-- `level=reason>pair-after-the-call`. The expected strings below are written
-- out by hand from the provider vocabularies — never derived from the catalog,
-- which is the thing under test.
CREATE FUNCTION pg_temp.sweep(p_uid text, p_levels text[]) RETURNS text
LANGUAGE plpgsql AS $hlp$
DECLARE
  v_level text;
  v_out   text[] := ARRAY[]::text[];
BEGIN
  FOREACH v_level IN ARRAY p_levels LOOP
    v_out := v_out || (v_level || '=' || pg_temp.step_level(p_uid, v_level));
  END LOOP;
  RETURN array_to_string(v_out, ',');
END;
$hlp$;

-- What `sweep` must print when every level is ACCEPTED: each call answers ok
-- and leaves the model pinned with exactly that level.
CREATE FUNCTION pg_temp.all_ok(p_model text, p_levels text[]) RETURNS text
LANGUAGE sql IMMUTABLE AS $hlp$
  SELECT string_agg(l || '=ok>' || p_model || ':' || l, ',' ORDER BY o)
  FROM unnest(p_levels) WITH ORDINALITY AS t(l, o);
$hlp$;

-- What `sweep` must print when every level is REFUSED as unsupported: each call
-- is refused and the saved pair never moves from `p_model:p_kept`.
CREATE FUNCTION pg_temp.all_refused(p_model text, p_kept text, p_levels text[]) RETURNS text
LANGUAGE sql IMMUTABLE AS $hlp$
  SELECT string_agg(l || '=reasoning_level_not_supported>' || p_model || ':' || p_kept, ',' ORDER BY o)
  FROM unnest(p_levels) WITH ORDINALITY AS t(l, o);
$hlp$;

SELECT plan(85);

-- ════════════════════════════════════════════════════════════════════════════
-- 1. The activated catalog — asserted before any fixture exists
-- ════════════════════════════════════════════════════════════════════════════

-- Exactly the approved rows are open, and no other.
--
-- 20260919075655 opened six. AI-MODEL-CATALOG-REFRESH-001A then staged three
-- rows deliberately CLOSED, and 001D's Phase-D cutover (20261001092335) retired
-- the two 001E rows and opened the three replacements — so the open set was the
-- seven live models. 002A staged GPT-6.2 Sol closed; 002D's cutover
-- (20261220215316) then retired GPT-6.1 Sol and opened GPT-6.2 Sol in its place,
-- so the open set was seven rows again. ANTHROPIC-MODEL-UPGRADE-001B
-- (20261223191923) staged Claude Sonnet 5.6 and Claude Opus 5.6 closed, and
-- ANTHROPIC-MODEL-UPGRADE-001D (20261224120807) opened both and retired the two
-- Claude 5.5 rows in place — kept, but closed — so the open set was seven rows
-- once more and the 5.5 rows the only closed ones. GEMINI-MODEL-UPGRADE-001A
-- then staged Gemini Helium and Gemini Hydrogen closed (20261224230609), and
-- the cutover (20261224231518) opened Hydrogen alone and retired the four
-- Gemini Flash rows and Helium in place — kept, but closed — so the open set is
-- four rows and the closed set is the seven retired rows. Both halves are
-- asserted exactly rather than weakened to a count.
SELECT set_eq(
  $$SELECT id FROM public.ai_model_catalog WHERE reasoning_selectable$$,
  ARRAY['google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol'],
  'exactly the four approved models offer manual reasoning');
-- Nothing but the seven retired rows is closed: each retirement closed its rows
-- (Gemini Helium was staged closed and stayed so), and no live row has been
-- closed again.
SELECT is((SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
            WHERE NOT reasoning_selectable),
  ARRAY['google/gemini-3.5-flash','google/gemini-3.6-flash',
        'google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5',
        'google/gemini-helium'],
  'the only rows closed to manual reasoning are the four retired Gemini Flash rows, the retired Claude Sonnet 5.5 and Claude Opus 5.5, and the retired Gemini Helium');

-- Whole-row identity: `reasoning_selectable` is the only field activation moved,
-- and Phase D moved only it, `selectable` and `sort_order` on the three
-- replacements; 002D moved the same three on GPT-6.2 Sol, to 70, the Claude
-- 5.6 cutover on both 5.6 rows, to 50 and 60, and the Gemini cutover on Gemini
-- Hydrogen, to 10. Retiring the two 5.5 rows moved those three and `enabled`,
-- to 150 and 160, and retiring the four Gemini Flash rows moved the same four,
-- to 110, 120, 130 and 140. Retiring Gemini Helium, which was staged closed,
-- moved only `enabled` and `sort_order`, to 170. The vocabulary (order
-- included) and the Automatic matrix are exactly what 001C, 001A, 002A,
-- ANTHROPIC-MODEL-UPGRADE-001B and GEMINI-MODEL-UPGRADE-001A staged.
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable) IN (
      ('google/gemini-4-hydrogen','google','gemini-4-hydrogen','Gemini Hydrogen',true,true,10,
       ARRAY['low','medium','high','xhigh'],'low','medium',true),
      ('anthropic/claude-sonnet-5-6','anthropic','claude-sonnet-5-6','Claude Sonnet 5.6',true,true,50,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',true),
      ('anthropic/claude-opus-5-6','anthropic','claude-opus-5-6','Claude Opus 5.6',true,true,60,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',true),
      ('openai/gpt-6.2-sol','openai','gpt-6.2-sol','GPT-6.2 Sol',true,true,70,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',true),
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
       ARRAY['minimal','low','medium','high','xhigh'],'minimal','medium',false))),
  11, 'all eleven rows match their approved metadata as whole rows: four open to manual reasoning, the four retired Gemini Flash rows, the two retired Claude 5.5 rows and the retired Gemini Helium closed');

-- A FUTURE row still starts closed: activation opened rows, not the column.
SELECT col_default_is('public', 'ai_model_catalog', 'reasoning_selectable', 'false',
  'reasoning_selectable still defaults to false for any future model');

-- Activation chose nothing for anyone.
SELECT is((SELECT count(*)::int FROM public.user_ai_preferences), 0,
  'migration replay created no preference row');
SELECT is((SELECT count(*)::int FROM public.user_ai_preferences
            WHERE preferred_reasoning_level IS NOT NULL),
  0, 'migration replay backfilled no manual reasoning level');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. The grant: authenticated, and nobody else
-- ════════════════════════════════════════════════════════════════════════════

SELECT ok(has_function_privilege('authenticated',
    'public.set_current_user_ai_reasoning(text)', 'EXECUTE'),
  'authenticated holds EXECUTE on set_current_user_ai_reasoning');
SELECT ok(NOT has_function_privilege('anon',
    'public.set_current_user_ai_reasoning(text)', 'EXECUTE'),
  'anon cannot execute set_current_user_ai_reasoning');
SELECT ok(NOT has_function_privilege('service_role',
    'public.set_current_user_ai_reasoning(text)', 'EXECUTE'),
  'service_role cannot execute set_current_user_ai_reasoning');
SELECT ok(NOT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = 'public.set_current_user_ai_reasoning(text)'::regprocedure
       AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
  'set_current_user_ai_reasoning carries no PUBLIC EXECUTE');
-- The allowlist, judging EVERY grantee: the checks above are a deny-list and
-- would pass a function some unexpected role could still execute.
SELECT set_eq(
  $$SELECT a.grantee FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = 'public.set_current_user_ai_reasoning(text)'::regprocedure
       AND a.privilege_type = 'EXECUTE'$$,
  $$SELECT p.proowner FROM pg_proc p WHERE p.oid = 'public.set_current_user_ai_reasoning(text)'::regprocedure
    UNION ALL SELECT to_regrole('authenticated')::oid$$,
  'EXACTLY its owner and authenticated can execute set_current_user_ai_reasoning');
SELECT ok(NOT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.oid = 'public.set_current_user_ai_reasoning(text)'::regprocedure
       AND a.grantee = to_regrole('authenticated')::oid AND a.is_grantable),
  'authenticated cannot pass the privilege on (no GRANT OPTION)');
-- The way back out is unchanged, and so is the model-selection family.
SELECT is(
  (SELECT count(*)::int FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid IN ('public.clear_current_user_ai_reasoning()'::regprocedure,
                    'public.set_current_user_ai_model(text)'::regprocedure,
                    'public.clear_current_user_ai_model()'::regprocedure)
      AND a.privilege_type = 'EXECUTE'
      AND a.grantee NOT IN (p.proowner, to_regrole('authenticated')::oid)),
  0, 'the clear RPC and both model RPCs are still owner + authenticated only');
SELECT ok(has_function_privilege('authenticated',
    'public.clear_current_user_ai_reasoning()', 'EXECUTE'),
  'authenticated still holds EXECUTE on clear_current_user_ai_reasoning');

-- Granting did not replace the reviewed body, and identity still comes from the
-- session: a granted call without claims is refused before anything is read.
SELECT is((SELECT md5(p.prosrc) FROM pg_proc p
            WHERE p.oid = 'public.set_current_user_ai_reasoning(text)'::regprocedure),
  '2f3db6644683273bb8e3bcea2b3f3811',
  'the granted setter is byte-for-byte the reviewed 001C body');
SELECT is(pg_temp.errcode_as('authenticated', '',
  $q$SELECT * FROM public.set_current_user_ai_reasoning('high')$q$),
  'P0001', 'a granted call with no authenticated user is refused');

-- ── No second entitlement ────────────────────────────────────────────────────
-- Manual reasoning rides on the SAME capability as model selection. There is
-- nowhere to put a separate reasoning entitlement, and the setter reads the one
-- that exists.
SELECT is((SELECT count(*)::int FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'user_entitlements'
              AND column_name ~* 'reason'),
  0, 'user_entitlements has no reasoning-specific entitlement column');
SELECT ok((SELECT pg_get_functiondef(
             'public.set_current_user_ai_reasoning(text)'::regprocedure)
             ~ 'v_entitlement\.ai_model_selection_enabled'),
  'the setter gates on ai_model_selection_enabled, the model-selection capability');

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- handle_new_user seeds a Free entitlement (flag false) for each row.
INSERT INTO auth.users (id, email) VALUES
  ('e9000000-0000-0000-0000-000000000001','r019-entitled@paperlume.test'),
  ('e9000000-0000-0000-0000-000000000002','r019-free@paperlume.test'),
  ('e9000000-0000-0000-0000-000000000003','r019-default@paperlume.test'),
  ('e9000000-0000-0000-0000-000000000004','r019-downgraded@paperlume.test'),
  ('e9000000-0000-0000-0000-000000000005','r019-inactive@paperlume.test'),
  ('e9000000-0000-0000-0000-000000000006','r019-switcher@paperlume.test'),
  ('e9000000-0000-0000-0000-000000000007','r019-bystander@paperlume.test');

UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id IN ('e9000000-0000-0000-0000-000000000001',
                   'e9000000-0000-0000-0000-000000000003',
                   'e9000000-0000-0000-0000-000000000006',
                   'e9000000-0000-0000-0000-000000000007');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'canceled', ai_model_selection_enabled = true
 WHERE user_id = 'e9000000-0000-0000-0000-000000000005';

-- The downgraded account: it chose a model and a level while entitled, and has
-- since lost the capability. Written directly because that history predates
-- this suite; its row is DORMANT, not deleted, exactly as C33 requires.
-- Names a model that is still live: the FK has NO ON DELETE action, so after the
-- Phase-D retirement a fixture naming `anthropic/claude-sonnet-5` would be
-- refused with 23503 rather than testing dormancy, and the Claude 5.6 cutover
-- moved every saved Claude Sonnet 5.5 choice onto Claude Sonnet 5.6.
INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level)
VALUES ('e9000000-0000-0000-0000-000000000004', 'anthropic/claude-sonnet-5-6', 'high');

-- A bystander on a pinned model with Automatic reasoning, to prove nothing in
-- this suite — or in activation — writes anyone else's row. Pinned on Gemini
-- Hydrogen rather than Gemini 3.7 Flash, which the Gemini cutover retired: that
-- cutover refuses to run while any preference names a Flash model, and no
-- signed-in user can save one after it. Hydrogen, like 3.7 Flash, does not
-- list `minimal`.
INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
VALUES ('e9000000-0000-0000-0000-000000000007', 'google/gemini-4-hydrogen');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. An entitled, pinned caller: every supported level, per model
-- ════════════════════════════════════════════════════════════════════════════
--
-- For each open model: pin it, sweep EVERY level it supports (each must save
-- and leave the model pinned), then sweep every canonical level it does NOT
-- support (each must be refused and move nothing). Together the two sweeps
-- cover all eight canonical literals for all four open models: 32 setter calls
-- through the real client privilege context. Each of the seven retired rows is
-- refused at the pin, through the same path, and moves nothing.

-- The four Gemini Flash rows were swept here until the Gemini cutover
-- (20261224231518) retired them; Gemini Hydrogen, the one open Google row, is
-- swept in their place. It lists `xhigh`, which no Flash row did; like 3.7
-- and 3.8 Flash, it does not list `minimal`; and it does not list `max`, `off`
-- or `none`.

-- ── Gemini Hydrogen: low | medium | high | xhigh — and NOT minimal ──────────
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000001', 'google/gemini-4-hydrogen'),
  'ok:false', 'the entitled caller pins Gemini Hydrogen');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['low','medium','high','xhigh']),
  pg_temp.all_ok('google/gemini-4-hydrogen', ARRAY['low','medium','high','xhigh']),
  'Gemini Hydrogen accepts low, medium, high and xhigh');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['minimal','off','none','max']),
  pg_temp.all_refused('google/gemini-4-hydrogen', 'xhigh', ARRAY['minimal','off','none','max']),
  'Gemini Hydrogen REFUSES minimal (and off, none, max), and keeps xhigh');

-- ── The seven retired rows: refused at the pin ─────────────────────────────
-- The retired form of the four Flash sweeps, and of the two Claude 5.5 sweeps
-- this section ran until 20261224120807; Gemini Helium, retired in place at
-- 170, is refused here too. Each row is kept, closed on all three flags, and
-- the model setter reads `enabled` before `selectable`, so each is refused as
-- `model_disabled` without resetting anything: the caller keeps Gemini
-- Hydrogen at xhigh, and the client path cannot pin a retired row to choose a
-- level for.
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000001', 'google/gemini-3.5-flash'),
  'model_disabled:false>google/gemini-4-hydrogen:xhigh',
  'the retired Gemini 3.5 Flash cannot be pinned, and the saved pair does not move');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000001', 'google/gemini-3.6-flash'),
  'model_disabled:false>google/gemini-4-hydrogen:xhigh',
  'the retired Gemini 3.6 Flash cannot be pinned, and the saved pair does not move');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000001', 'google/gemini-3.7-flash'),
  'model_disabled:false>google/gemini-4-hydrogen:xhigh',
  'the retired Gemini 3.7 Flash cannot be pinned, and the saved pair does not move');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000001', 'google/gemini-3.8-flash'),
  'model_disabled:false>google/gemini-4-hydrogen:xhigh',
  'the retired Gemini 3.8 Flash cannot be pinned, and the saved pair does not move');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000001', 'anthropic/claude-sonnet-5-5'),
  'model_disabled:false>google/gemini-4-hydrogen:xhigh',
  'the retired Claude Sonnet 5.5 cannot be pinned, and the saved pair does not move');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000001', 'anthropic/claude-opus-5-5'),
  'model_disabled:false>google/gemini-4-hydrogen:xhigh',
  'the retired Claude Opus 5.5 cannot be pinned, and the saved pair does not move');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000001', 'google/gemini-helium'),
  'model_disabled:false>google/gemini-4-hydrogen:xhigh',
  'the retired Gemini Helium cannot be pinned, and the saved pair does not move');

-- The three paid rows this suite sweeps are the three live ones. Claude
-- Sonnet 5 and GPT-5.6 Terra were swept here until 20261001092335 retired them;
-- their `off` / `none` first elements went with them, so the three sweeps below
-- share one five-level vocabulary and all three reject the same three foreign
-- spellings. Switching between them keeps `max`, which every one of them lists.
-- Claude Sonnet 5.5 and Claude Opus 5.5 were swept here in turn until
-- 20261224120807 retired them — the block above refuses both at the pin — and
-- their 5.6 replacements list exactly their levels.

-- ── Claude Sonnet 5.6: low | medium | high | xhigh | max ────────────────────
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000001', 'anthropic/claude-sonnet-5-6'),
  'ok:false', 'switching Gemini Hydrogen -> Claude Sonnet 5.6 keeps xhigh, which both list');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['low','medium','high','xhigh','max']),
  pg_temp.all_ok('anthropic/claude-sonnet-5-6', ARRAY['low','medium','high','xhigh','max']),
  'Claude Sonnet 5.6 accepts low, medium, high, xhigh and max');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['off','none','minimal']),
  pg_temp.all_refused('anthropic/claude-sonnet-5-6', 'max', ARRAY['off','none','minimal']),
  'Claude Sonnet 5.6 refuses off, none and minimal, and keeps max');

-- ── Claude Opus 5.6: low | medium | high | xhigh | max ──────────────────────
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000001', 'anthropic/claude-opus-5-6'),
  'ok:false', 'switching Sonnet 5.6 -> Opus 5.6 keeps max, which both list');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['low','medium','high','xhigh','max']),
  pg_temp.all_ok('anthropic/claude-opus-5-6', ARRAY['low','medium','high','xhigh','max']),
  'Claude Opus 5.6 accepts low, medium, high, xhigh and max');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['off','none','minimal']),
  pg_temp.all_refused('anthropic/claude-opus-5-6', 'max', ARRAY['off','none','minimal']),
  'Claude Opus 5.6 refuses off, none and minimal, and keeps max');

-- ── GPT-6.2 Sol: low | medium | high | xhigh | max ──────────────────────────
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000001', 'openai/gpt-6.2-sol'),
  'ok:false', 'switching Opus 5.6 -> Sol keeps max, which both list');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['low','medium','high','xhigh','max']),
  pg_temp.all_ok('openai/gpt-6.2-sol', ARRAY['low','medium','high','xhigh','max']),
  'GPT-6.2 Sol accepts low, medium, high, xhigh and max');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['off','none','minimal']),
  pg_temp.all_refused('openai/gpt-6.2-sol', 'max', ARRAY['off','none','minimal']),
  'GPT-6.2 Sol refuses off, none and minimal, and keeps max');

-- ── The shape of a successful save ───────────────────────────────────────────
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e9000000-0000-0000-0000-000000000001'),
  $q$SELECT saved::text || ':' || reason || ':' || preferred_model_id || ':' || preferred_reasoning_level
       FROM public.set_current_user_ai_reasoning('low')$q$),
  'true:ok:openai/gpt-6.2-sol:low',
  'a save reports saved = true with the model it was validated against and the stored level');
-- Setting the level it already holds is an ordinary save: same answer, same pair.
SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000001', 'low'),
  'ok>openai/gpt-6.2-sol:low', 'saving the same level again is safe and changes nothing');
SELECT is(pg_temp.set_level('e9000000-0000-0000-0000-000000000001', 'automatic'),
  'invalid_reasoning_level', '"automatic" is still not a level — Automatic is the clear RPC');

-- ── Back to Automatic, keeping the model ─────────────────────────────────────
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e9000000-0000-0000-0000-000000000001'),
  $q$SELECT reason FROM public.clear_current_user_ai_reasoning()$q$),
  'ok', 'clear_current_user_ai_reasoning returns the caller to Automatic');
SELECT is(pg_temp.pair('e9000000-0000-0000-0000-000000000001'),
  'openai/gpt-6.2-sol:AUTOMATIC', 'Automatic is NULL, and the saved model survived the clear');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e9000000-0000-0000-0000-000000000001'),
  $q$SELECT reason FROM public.clear_current_user_ai_reasoning()$q$),
  'no_reasoning_preference', 'clearing again is an idempotent no-op');

-- ════════════════════════════════════════════════════════════════════════════
-- 4. Refusals — each one writes nothing
-- ════════════════════════════════════════════════════════════════════════════

-- Unentitled (Free), with no row: refused at the FIRST gate, before the missing
-- model could be mentioned, and no row is created to hold anything.
SELECT is(pg_temp.set_level('e9000000-0000-0000-0000-000000000002', 'high'),
  'not_entitled', 'an unentitled caller is refused');
SELECT is(pg_temp.pair('e9000000-0000-0000-0000-000000000002'), 'NO_ROW',
  'the refused unentitled caller still has no preference row');

-- Downgraded: holds a dormant pinned model and level, and cannot change the
-- level — but CAN still return to Automatic, because leaving a manual level
-- must never require the capability that entering one does.
SELECT is(pg_temp.set_level('e9000000-0000-0000-0000-000000000004', 'low'),
  'not_entitled', 'a downgraded caller cannot choose a new level for a dormant model');
SELECT is(pg_temp.pair('e9000000-0000-0000-0000-000000000004'),
  'anthropic/claude-sonnet-5-6:high', 'the refused call moved nothing');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e9000000-0000-0000-0000-000000000004'),
  $q$SELECT reason FROM public.clear_current_user_ai_reasoning()$q$),
  'ok', 'the downgraded caller can still clear the old manual level');
SELECT is(pg_temp.pair('e9000000-0000-0000-0000-000000000004'),
  'anthropic/claude-sonnet-5-6:AUTOMATIC', 'cleared to Automatic, dormant model kept');

-- Capability flag set, plan no longer active.
SELECT is(pg_temp.set_level('e9000000-0000-0000-0000-000000000005', 'high'),
  'inactive_entitlement', 'a canceled plan is refused even with the capability flag set');

-- PaperLume default: entitled, but no model pinned. Refused with the existing
-- model-required semantic, and no row is created merely to hold a level.
SELECT is(pg_temp.set_level('e9000000-0000-0000-0000-000000000003', 'medium'),
  'model_required', 'manual reasoning is refused on PaperLume default');
SELECT is(pg_temp.pair('e9000000-0000-0000-0000-000000000003'), 'NO_ROW',
  'no preference row was created for the default-model caller');

-- A retired saved model. Test setup: the owner disables one row for the
-- duration of one call, then restores it; the suite rolls back regardless.
-- The row is Gemini Hydrogen, in place of Gemini 3.6 Flash: the Gemini cutover
-- retired 3.6 Flash, so the setter refuses to pin it, and this setup needs a
-- model the caller can pin first. Hydrogen is the one open Google row, and it
-- lists `low`, the level both refusals below ask for.
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000003', 'google/gemini-4-hydrogen'),
  'ok:false', 'the default-model caller now pins Gemini Hydrogen');
UPDATE public.ai_model_catalog SET enabled = false WHERE id = 'google/gemini-4-hydrogen';
SELECT is(pg_temp.set_level('e9000000-0000-0000-0000-000000000003', 'low'),
  'model_disabled', 'a disabled saved model accepts no manual level');
UPDATE public.ai_model_catalog SET enabled = true WHERE id = 'google/gemini-4-hydrogen';

-- A MISSING saved model is structurally impossible rather than merely refused:
-- the preference row's foreign key forbids deleting a catalog row still in use,
-- so the setter's `model_missing` branch is defence in depth.
SELECT is(pg_temp.errcode_as('postgres', '',
  $q$DELETE FROM public.ai_model_catalog WHERE id = 'google/gemini-4-hydrogen'$q$),
  '23503', 'a catalog row a preference names cannot be deleted out from under it');

-- A model closed to NEW manual choices — the long-term meaning of the flag, and
-- the state every future row starts in. Test setup again, restored at once.
UPDATE public.ai_model_catalog SET reasoning_selectable = false WHERE id = 'google/gemini-4-hydrogen';
SELECT is(pg_temp.set_level('e9000000-0000-0000-0000-000000000003', 'low'),
  'reasoning_not_selectable', 'a model closed to new reasoning choices refuses one');
UPDATE public.ai_model_catalog SET reasoning_selectable = true WHERE id = 'google/gemini-4-hydrogen';
SELECT is(pg_temp.pair('e9000000-0000-0000-0000-000000000003'),
  'google/gemini-4-hydrogen:AUTOMATIC', 'none of those refusals wrote a level');

-- A future, unreviewed model: inserted with the column default and pinned. It
-- is enabled and selectable, and still refuses a manual level — activation
-- opened six rows, not every row that will ever exist.
INSERT INTO public.ai_model_catalog
  (id, provider, provider_model, display_name, enabled, selectable, sort_order,
   reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level)
VALUES ('google/suite-019-future', 'google', 'suite-019-future-model', 'Future fixture',
        true, true, 9019, ARRAY['low','medium','high'], 'low', 'medium');
SELECT is((SELECT reasoning_selectable::text FROM public.ai_model_catalog
            WHERE id = 'google/suite-019-future'),
  'false', 'a newly inserted model starts closed to manual reasoning');
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000003', 'google/suite-019-future'),
  'ok:false', 'the future model can be pinned (it is selectable)');
SELECT is(pg_temp.set_level('e9000000-0000-0000-0000-000000000003', 'high'),
  'reasoning_not_selectable', 'but it refuses a manual level until a reviewed migration opens it');
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000003', 'google/gemini-4-hydrogen'),
  'ok:false', 'the caller moves back off the fixture model');
DELETE FROM public.ai_model_catalog WHERE id = 'google/suite-019-future';

-- ════════════════════════════════════════════════════════════════════════════
-- 5. Model changes: a compatible level stays, an incompatible one resets
-- ════════════════════════════════════════════════════════════════════════════
--
-- The rule is 001C's and lives entirely in `set_current_user_ai_model`: under a
-- row lock, a saved level the NEW model lists is kept; one it does not list is
-- reset to NULL (Automatic) in the same statement, and `reasoning_reset`
-- reports it. Before activation it could only be exercised with owner-created
-- levels; here every level is chosen through the real client path.
--
-- This section used to open with switches between open Google rows: `minimal`
-- reset on a switch to a row that did not list it, and a level both rows
-- listed was kept. Gemini Hydrogen is now the one open Google row, and no open
-- row lists `minimal`, so neither can be set up through the client path. The
-- reset is shown instead on `max`, which every paid row lists and Hydrogen
-- does not — once from each paid row in this section — and the kept half on a
-- switch from Hydrogen to a paid row.

SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'openai/gpt-6.2-sol'),
  'ok:false>openai/gpt-6.2-sol:AUTOMATIC', 'setup: pin GPT-6.2 Sol');
SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000006', 'max'),
  'ok>openai/gpt-6.2-sol:max', 'setup: choose manual max on Sol');
-- In place of the `minimal` reset between two Google rows: Sol's `max` resets.
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'google/gemini-4-hydrogen'),
  'ok:true>google/gemini-4-hydrogen:AUTOMATIC',
  'Sol max -> Gemini Hydrogen: reset to Automatic in the same statement, and reported, because Hydrogen does not list max');
SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000006', 'high'),
  'ok>google/gemini-4-hydrogen:high', 'setup: choose manual high on Gemini Hydrogen');

-- The paid rows used to disagree at their FIRST level — Claude spelled it `off`,
-- Terra `none` — and this block exercised a reset in both directions across
-- that divergence. Phase D retired both rows, and the three replacements, like
-- every paid row opened since, share one five-level vocabulary, so a
-- paid-to-paid switch now always KEEPS the level. The reset property itself is
-- unchanged and is exercised across the one boundary where a real divergence
-- between open rows still exists: `max`, which no Gemini row lists. `xhigh`
-- used to be a paid level Gemini did not list, too, and `minimal` a Google
-- level no paid row lists; Gemini Hydrogen lists `xhigh`, and no open row lists
-- `minimal`, so neither divides two open rows any more.

-- In place of a level kept between two Google rows: kept on a paid row.
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'anthropic/claude-sonnet-5-6'),
  'ok:false>anthropic/claude-sonnet-5-6:high',
  'Gemini Hydrogen high -> Sonnet 5.6: high is kept, because both list high');
SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000006', 'max'),
  'ok>anthropic/claude-sonnet-5-6:max', 'setup: choose manual max on Sonnet 5.6');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'anthropic/claude-opus-5-6'),
  'ok:false>anthropic/claude-opus-5-6:max',
  'Sonnet 5.6 max -> Opus 5.6: kept, because both Claude 5.6 rows list max');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'openai/gpt-6.2-sol'),
  'ok:false>openai/gpt-6.2-sol:max',
  'Opus 5.6 max -> Sol: kept across providers, because all three live paid rows list max');

-- This switch used to RESET `xhigh` (Gemini 3.7 Flash did not list it). Gemini
-- Hydrogen lists it, so it is now kept; the paid-only reset moved to `max`.
SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000006', 'xhigh'),
  'ok>openai/gpt-6.2-sol:xhigh', 'setup: choose manual xhigh on Sol');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'google/gemini-4-hydrogen'),
  'ok:false>google/gemini-4-hydrogen:xhigh',
  'Sol xhigh -> Gemini Hydrogen: kept, because Hydrogen lists xhigh');

SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000006', 'low'),
  'ok>google/gemini-4-hydrogen:low', 'setup: choose manual low on Gemini Hydrogen');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'openai/gpt-6.2-sol'),
  'ok:false>openai/gpt-6.2-sol:low',
  'Gemini Hydrogen low -> Sol: kept across providers, because both list low');

-- The cross-family divergence in the other direction — Google's `minimal`,
-- which no paid row lists — has no open row left: Hydrogen does not list
-- `minimal`, and every level Hydrogen lists, every paid row lists too. So a
-- switch from Hydrogen to a paid row now always keeps the level, and the reset
-- this block showed is shown on Opus 5.6's `max` instead.
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'google/gemini-4-hydrogen'),
  'ok:false>google/gemini-4-hydrogen:low',
  'Sol low -> Gemini Hydrogen: kept, because Hydrogen lists low too');
-- In place of choosing `minimal` on a Google row: no open row lists it.
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'anthropic/claude-opus-5-6'),
  'ok:false>anthropic/claude-opus-5-6:low',
  'Gemini Hydrogen low -> Opus 5.6: kept, because every paid row lists every level Hydrogen lists');
SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000006', 'max'),
  'ok>anthropic/claude-opus-5-6:max', 'setup: choose manual max on Opus 5.6');
-- In place of a Google `minimal` reset on a paid row: Opus 5.6's `max` resets.
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'google/gemini-4-hydrogen'),
  'ok:true>google/gemini-4-hydrogen:AUTOMATIC',
  'Opus 5.6 max -> Gemini Hydrogen: reset to Automatic, and reported, because Hydrogen does not list max');

-- And the paid-only level from the third paid row: `max` is listed by no
-- Gemini row, so a paid-to-Google switch still resets it.
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'anthropic/claude-sonnet-5-6'),
  'ok:false>anthropic/claude-sonnet-5-6:AUTOMATIC', 'setup: pin Claude Sonnet 5.6 again');
SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000006', 'max'),
  'ok>anthropic/claude-sonnet-5-6:max', 'setup: choose manual max on Sonnet 5.6 again');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'google/gemini-4-hydrogen'),
  'ok:true>google/gemini-4-hydrogen:AUTOMATIC',
  'Sonnet 5.6 max -> Gemini Hydrogen: reset to Automatic, and reported, because no Gemini row lists max');

-- Returning to PaperLume default drops the model AND the level together.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e9000000-0000-0000-0000-000000000006'),
  $q$SELECT reason FROM public.clear_current_user_ai_model()$q$),
  'ok', 'choosing PaperLume default succeeds');
SELECT is(pg_temp.pair('e9000000-0000-0000-0000-000000000006'), 'NO_ROW',
  'the model and its manual level were cleared together, by deleting one row');

-- ════════════════════════════════════════════════════════════════════════════
-- 6. The only way in is the RPC, and nobody else's row moved
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e9000000-0000-0000-0000-000000000001'),
  $q$UPDATE public.user_ai_preferences SET preferred_reasoning_level = 'max'
      WHERE user_id = 'e9000000-0000-0000-0000-000000000001'$q$),
  '42501', 'an entitled client still cannot write its reasoning level directly');
-- Aimed at Gemini Hydrogen, an open row, rather than at Gemini 3.5 Flash: the
-- Gemini cutover retired 3.5 Flash, whose control is already closed, so a
-- refused attempt to close it would prove less.
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e9000000-0000-0000-0000-000000000001'),
  $q$UPDATE public.ai_model_catalog SET reasoning_selectable = false
      WHERE id = 'google/gemini-4-hydrogen'$q$),
  '42501', 'a client cannot open or close a model''s reasoning control itself');
SELECT is(pg_temp.pair('e9000000-0000-0000-0000-000000000007'),
  'google/gemini-4-hydrogen:AUTOMATIC',
  'the bystander''s pinned model and Automatic reasoning were never touched');

SELECT * FROM finish();
ROLLBACK;
