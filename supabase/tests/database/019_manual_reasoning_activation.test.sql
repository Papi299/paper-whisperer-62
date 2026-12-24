-- AI-MANUAL-REASONING-001 suite 019: manual reasoning, activated for users.
--
-- Owns the database half of migration 20260919075655, which set
-- `reasoning_selectable = true` on exactly the six catalog rows that existed
-- then, and granted EXECUTE on `set_current_user_ai_reasoning(text)` to
-- `authenticated`. The OPEN SET has since moved — 001A staged three rows
-- closed, 001D's Phase-D cutover (20261001092335) retired two rows and opened
-- the three replacements, and the later cutovers section 1 narrates swapped in
-- GPT-6.2 Sol and Claude 5.6 — so what this suite asserts is the CURRENT open
-- set of seven, with the grant and the client path unchanged.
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

SELECT plan(83);

-- ════════════════════════════════════════════════════════════════════════════
-- 1. The activated catalog — asserted before any fixture exists
-- ════════════════════════════════════════════════════════════════════════════

-- Exactly the approved rows are open, and no other.
--
-- 20260919075655 opened six. AI-MODEL-CATALOG-REFRESH-001A then staged three
-- rows deliberately CLOSED, and 001D's Phase-D cutover (20261001092335) retired
-- the two 001E rows and opened the three replacements — so the open set is the
-- seven live models. 002A staged GPT-6.2 Sol closed; 002D's cutover
-- (20261220215316) then retired GPT-6.1 Sol and opened GPT-6.2 Sol in its place,
-- so the open set is seven rows again. ANTHROPIC-MODEL-UPGRADE-001B
-- (20261223191923) staged Claude Sonnet 5.6 and Claude Opus 5.6 closed, and
-- ANTHROPIC-MODEL-UPGRADE-001D (20261224120807) opened both and retired the two
-- Claude 5.5 rows in place — kept, but closed — so the open set is seven rows
-- once more and the 5.5 rows are the only closed ones. Both halves are asserted
-- exactly rather than weakened to a count.
SELECT set_eq(
  $$SELECT id FROM public.ai_model_catalog WHERE reasoning_selectable$$,
  ARRAY['google/gemini-3.5-flash','google/gemini-3.6-flash',
        'google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol'],
  'exactly the seven approved models offer manual reasoning');
-- Nothing but the two retired Claude 5.5 rows is closed: their retirement
-- closed them, and no live row has been closed again.
SELECT is((SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
            WHERE NOT reasoning_selectable),
  ARRAY['anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5'],
  'the only rows closed to manual reasoning are the retired Claude Sonnet 5.5 and Claude Opus 5.5');

-- Whole-row identity: `reasoning_selectable` is the only field activation moved,
-- and Phase D moved only it, `selectable` and `sort_order` on the three
-- replacements; 002D moved the same three on GPT-6.2 Sol, to 70, and the Claude
-- 5.6 cutover on both 5.6 rows, to 50 and 60. Retiring the two 5.5 rows moved
-- those three and `enabled`, to 150 and 160. The vocabulary (order included)
-- and the Automatic matrix are exactly what 001C, 001A, 002A and
-- ANTHROPIC-MODEL-UPGRADE-001B staged.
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
      ('anthropic/claude-sonnet-5-6','anthropic','claude-sonnet-5-6','Claude Sonnet 5.6',true,true,50,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',true),
      ('anthropic/claude-opus-5-6','anthropic','claude-opus-5-6','Claude Opus 5.6',true,true,60,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',true),
      ('openai/gpt-6.2-sol','openai','gpt-6.2-sol','GPT-6.2 Sol',true,true,70,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',true),
      ('anthropic/claude-sonnet-5-5','anthropic','claude-sonnet-5-5','Claude Sonnet 5.5',false,false,150,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',false),
      ('anthropic/claude-opus-5-5','anthropic','claude-opus-5-5','Claude Opus 5.5',false,false,160,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',false))),
  9, 'all nine rows match their approved metadata as whole rows: seven open to manual reasoning, the two retired Claude 5.5 rows closed');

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
-- this suite — or in activation — writes anyone else's row.
INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
VALUES ('e9000000-0000-0000-0000-000000000007', 'google/gemini-3.7-flash');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. An entitled, pinned caller: every supported level, per model
-- ════════════════════════════════════════════════════════════════════════════
--
-- For each model: pin it, sweep EVERY level it supports (each must save and
-- leave the model pinned), then sweep every canonical level it does NOT support
-- (each must be refused and move nothing). Together the two sweeps cover all
-- eight canonical literals for all seven models: 56 setter calls through the
-- real client privilege context.

-- ── Gemini 3.5 Flash: minimal | low | medium | high ─────────────────────────
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000001', 'google/gemini-3.5-flash'),
  'ok:false', 'the entitled caller pins Gemini 3.5 Flash');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['minimal','low','medium','high']),
  pg_temp.all_ok('google/gemini-3.5-flash', ARRAY['minimal','low','medium','high']),
  'Gemini 3.5 Flash accepts minimal, low, medium and high');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['off','none','xhigh','max']),
  pg_temp.all_refused('google/gemini-3.5-flash', 'high', ARRAY['off','none','xhigh','max']),
  'Gemini 3.5 Flash refuses off, none, xhigh and max, and keeps high');

-- ── Gemini 3.6 Flash: minimal | low | medium | high ─────────────────────────
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000001', 'google/gemini-3.6-flash'),
  'ok:false', 'switching 3.5 -> 3.6 keeps the shared level high (no reset)');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['minimal','low','medium','high']),
  pg_temp.all_ok('google/gemini-3.6-flash', ARRAY['minimal','low','medium','high']),
  'Gemini 3.6 Flash accepts minimal, low, medium and high');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['off','none','xhigh','max']),
  pg_temp.all_refused('google/gemini-3.6-flash', 'high', ARRAY['off','none','xhigh','max']),
  'Gemini 3.6 Flash refuses off, none, xhigh and max, and keeps high');

-- ── Gemini 3.7 Flash: low | medium | high — and NOT minimal ─────────────────
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000001', 'google/gemini-3.7-flash'),
  'ok:false', 'switching 3.6 -> 3.7 keeps high');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['low','medium','high']),
  pg_temp.all_ok('google/gemini-3.7-flash', ARRAY['low','medium','high']),
  'Gemini 3.7 Flash accepts low, medium and high');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['minimal','off','none','xhigh','max']),
  pg_temp.all_refused('google/gemini-3.7-flash', 'high', ARRAY['minimal','off','none','xhigh','max']),
  'Gemini 3.7 Flash REFUSES minimal (and off, none, xhigh, max), and keeps high');

-- ── Gemini 3.8 Flash: low | medium | high — and NOT minimal ─────────────────
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000001', 'google/gemini-3.8-flash'),
  'ok:false', 'switching 3.7 -> 3.8 keeps high');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['low','medium','high']),
  pg_temp.all_ok('google/gemini-3.8-flash', ARRAY['low','medium','high']),
  'Gemini 3.8 Flash accepts low, medium and high');
SELECT is(pg_temp.sweep('e9000000-0000-0000-0000-000000000001', ARRAY['minimal','off','none','xhigh','max']),
  pg_temp.all_refused('google/gemini-3.8-flash', 'high', ARRAY['minimal','off','none','xhigh','max']),
  'Gemini 3.8 Flash REFUSES minimal (and off, none, xhigh, max), and keeps high');

-- The three paid rows this suite sweeps are the three live ones. Claude
-- Sonnet 5 and GPT-5.6 Terra were swept here until 20261001092335 retired them;
-- their `off` / `none` first elements went with them, so the three sweeps below
-- share one five-level vocabulary and all three reject the same three foreign
-- spellings. Switching between them keeps `max`, which every one of them lists.
-- Claude Sonnet 5.5 and Claude Opus 5.5 were swept here in turn until
-- 20261224120807 retired them; their 5.6 replacements list exactly their levels.

-- ── Claude Sonnet 5.6: low | medium | high | xhigh | max ────────────────────
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000001', 'anthropic/claude-sonnet-5-6'),
  'ok:false', 'switching Gemini 3.8 -> Claude Sonnet 5.6 keeps high, which both list');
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
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000003', 'google/gemini-3.6-flash'),
  'ok:false', 'the default-model caller now pins Gemini 3.6 Flash');
UPDATE public.ai_model_catalog SET enabled = false WHERE id = 'google/gemini-3.6-flash';
SELECT is(pg_temp.set_level('e9000000-0000-0000-0000-000000000003', 'low'),
  'model_disabled', 'a disabled saved model accepts no manual level');
UPDATE public.ai_model_catalog SET enabled = true WHERE id = 'google/gemini-3.6-flash';

-- A MISSING saved model is structurally impossible rather than merely refused:
-- the preference row's foreign key forbids deleting a catalog row still in use,
-- so the setter's `model_missing` branch is defence in depth.
SELECT is(pg_temp.errcode_as('postgres', '',
  $q$DELETE FROM public.ai_model_catalog WHERE id = 'google/gemini-3.6-flash'$q$),
  '23503', 'a catalog row a preference names cannot be deleted out from under it');

-- A model closed to NEW manual choices — the long-term meaning of the flag, and
-- the state every future row starts in. Test setup again, restored at once.
UPDATE public.ai_model_catalog SET reasoning_selectable = false WHERE id = 'google/gemini-3.6-flash';
SELECT is(pg_temp.set_level('e9000000-0000-0000-0000-000000000003', 'low'),
  'reasoning_not_selectable', 'a model closed to new reasoning choices refuses one');
UPDATE public.ai_model_catalog SET reasoning_selectable = true WHERE id = 'google/gemini-3.6-flash';
SELECT is(pg_temp.pair('e9000000-0000-0000-0000-000000000003'),
  'google/gemini-3.6-flash:AUTOMATIC', 'none of those refusals wrote a level');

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
SELECT is(pg_temp.set_model('e9000000-0000-0000-0000-000000000003', 'google/gemini-3.6-flash'),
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

SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'google/gemini-3.5-flash'),
  'ok:false>google/gemini-3.5-flash:AUTOMATIC', 'setup: pin Gemini 3.5 Flash');
SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000006', 'minimal'),
  'ok>google/gemini-3.5-flash:minimal', 'setup: choose manual minimal on Gemini 3.5 Flash');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'google/gemini-3.6-flash'),
  'ok:false>google/gemini-3.6-flash:minimal',
  '3.5 minimal -> 3.6: minimal is kept, because 3.6 lists it');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'google/gemini-3.8-flash'),
  'ok:true>google/gemini-3.8-flash:AUTOMATIC',
  '3.6 minimal -> 3.8: reset to Automatic in the same statement, and reported');

-- The paid rows used to disagree at their FIRST level — Claude spelled it `off`,
-- Terra `none` — and this block exercised a reset in both directions across
-- that divergence. Phase D retired both rows, and the three replacements, like
-- every paid row opened since, share one five-level vocabulary, so a
-- paid-to-paid switch now always KEEPS the level. The reset property itself is
-- unchanged and is exercised below across the boundaries where a real
-- divergence still exists: paid levels Gemini does not list (`xhigh`, `max`),
-- and Google's `minimal`, which no paid row lists.

SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'anthropic/claude-sonnet-5-6'),
  'ok:false>anthropic/claude-sonnet-5-6:AUTOMATIC', 'setup: pin Claude Sonnet 5.6');
SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000006', 'max'),
  'ok>anthropic/claude-sonnet-5-6:max', 'setup: choose manual max on Sonnet 5.6');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'anthropic/claude-opus-5-6'),
  'ok:false>anthropic/claude-opus-5-6:max',
  'Sonnet 5.6 max -> Opus 5.6: kept, because both Claude 5.6 rows list max');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'openai/gpt-6.2-sol'),
  'ok:false>openai/gpt-6.2-sol:max',
  'Opus 5.6 max -> Sol: kept across providers, because all three live paid rows list max');

SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000006', 'xhigh'),
  'ok>openai/gpt-6.2-sol:xhigh', 'setup: choose manual xhigh on Sol');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'google/gemini-3.7-flash'),
  'ok:true>google/gemini-3.7-flash:AUTOMATIC',
  'Sol xhigh -> Gemini 3.7: reset, because no Gemini model lists xhigh');

SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000006', 'low'),
  'ok>google/gemini-3.7-flash:low', 'setup: choose manual low on Gemini 3.7');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'openai/gpt-6.2-sol'),
  'ok:false>openai/gpt-6.2-sol:low',
  'Gemini 3.7 low -> Sol: kept across providers, because both list low');

-- The surviving cross-family divergence, in the other direction: Google's
-- `minimal` is listed by no paid row at all.
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'google/gemini-3.5-flash'),
  'ok:false>google/gemini-3.5-flash:low',
  'Sol low -> Gemini 3.5: kept, because 3.5 lists low too');
SELECT is(pg_temp.step_level('e9000000-0000-0000-0000-000000000006', 'minimal'),
  'ok>google/gemini-3.5-flash:minimal', 'setup: choose manual minimal on Gemini 3.5 Flash');
SELECT is(pg_temp.step_model('e9000000-0000-0000-0000-000000000006', 'anthropic/claude-sonnet-5-6'),
  'ok:true>anthropic/claude-sonnet-5-6:AUTOMATIC',
  'Gemini 3.5 minimal -> Sonnet 5.6: reset, because no paid row lists minimal');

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
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e9000000-0000-0000-0000-000000000001'),
  $q$UPDATE public.ai_model_catalog SET reasoning_selectable = false
      WHERE id = 'google/gemini-3.5-flash'$q$),
  '42501', 'a client cannot open or close a model''s reasoning control itself');
SELECT is(pg_temp.pair('e9000000-0000-0000-0000-000000000007'),
  'google/gemini-3.7-flash:AUTOMATIC',
  'the bystander''s pinned model and Automatic reasoning were never touched');

SELECT * FROM finish();
ROLLBACK;
