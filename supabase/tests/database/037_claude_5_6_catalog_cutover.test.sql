-- ANTHROPIC-MODEL-UPGRADE-001D suite 037: the Claude 5.6 cutover and the
-- preference guard.
--
-- Owns what 20261224120807 left: Claude Sonnet 5.6 and Claude Opus 5.6 open at
-- 50 and 60 and both Claude 5.5 rows retired in place at 150 and 160; the
-- preference guard it installed (C62) — its posture, its binding and what it
-- refuses; and what the four preference RPCs now do with the old and the new
-- models. The older catalog suites keep their own subjects, rewritten for this
-- catalog: 012 the catalog as a list, 018 the paid-provider family, 019 manual
-- reasoning, 028/029/034/035/036 what each earlier refresh left; 039 owns the
-- Gemini cutover that followed.
--
-- GEMINI-MODEL-UPGRADE-001A then staged Gemini Helium and Gemini Hydrogen
-- (20261224230609). GEMINI-HYDROGEN-ONLY-001D replaced 001A's two-model
-- cutover, which never ran anywhere persistent, under the same version
-- 20261224231518. That Gemini cutover opens only Gemini Hydrogen, at 10,
-- retires the four Gemini Flash rows in place at 110 to 140 and Gemini Helium
-- at 170, moves no preference, and leaves the guard as this cutover created
-- it. So §1 asserts the eleven-row catalog, with this cutover's Claude 5.6
-- facts in it unchanged. The nine-row catalog this cutover left, the four
-- Flash rows open at 10 to 40, is asserted by the copy of this file frozen in
-- `supabase/tests/catalog_checkpoints/20261224120807/`.
--
-- ## The property this suite exists to defend
--
-- After the cutover no signed-in user can come to hold a preference on a model
-- that is not open — not through the setter, which refuses a retired model as
-- `model_disabled` before it writes, and not through a write that validated
-- earlier and lands later, which the guard refuses at write time with
-- `check_violation`. An operator write, which carries no end-user identity, is
-- not checked: that is how a canary preference reaches a staged row (C43).
--
-- What needs a populated database or two sessions — that every 5.5 preference
-- moved with its level, that nothing else moved, that drift is refused before
-- any write, that a failure rolls back atomically, that concurrent callers of
-- every preference RPC end on an open model, and the reviewed reversal in both
-- directions — is proved by the populated lane in `scripts/e2e-local.mjs`
-- (`runClaude56CutoverLane`) on its populated database after the raced apply;
-- at that migration the suite describing the catalog is the frozen copy named
-- above. Nothing here may therefore assume an empty table: every fixture below
-- uses its own deterministic ids.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials; no provider request of any kind. pgTAP
-- is created inside the transaction and rolled back with it.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- The first seven have the shape 036 uses.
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

CREATE FUNCTION pg_temp.set_model(p_uid text, p_model text) RETURNS text
LANGUAGE sql AS $hlp$
  SELECT pg_temp.scalar_as('authenticated', pg_temp.claims(p_uid),
    format('SELECT reason FROM public.set_current_user_ai_model(%L)', p_model));
$hlp$;

CREATE FUNCTION pg_temp.set_level(p_uid text, p_level text) RETURNS text
LANGUAGE sql AS $hlp$
  SELECT pg_temp.scalar_as('authenticated', pg_temp.claims(p_uid),
    format('SELECT reason FROM public.set_current_user_ai_reasoning(%L)', p_level));
$hlp$;

CREATE FUNCTION pg_temp.clear_level(p_uid text) RETURNS text
LANGUAGE sql AS $hlp$
  SELECT pg_temp.scalar_as('authenticated', pg_temp.claims(p_uid),
    'SELECT cleared::text || '':'' || reason FROM public.clear_current_user_ai_reasoning()');
$hlp$;

CREATE FUNCTION pg_temp.clear_model(p_uid text) RETURNS text
LANGUAGE sql AS $hlp$
  SELECT pg_temp.scalar_as('authenticated', pg_temp.claims(p_uid),
    'SELECT cleared::text || '':'' || reason FROM public.clear_current_user_ai_model()');
$hlp$;

-- What the runtime resolver reads, read the way it reads it: as the caller,
-- through the caller's own JWT, routing only an `enabled` row.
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

-- A write to the preference table made as the database owner — the role every
-- preference RPC writes as — with or without an end-user identity in the
-- session: the shape of a SECURITY DEFINER setter writing on a user's behalf,
-- and of an operator writing a canary preference. Returns `ok`, or the
-- SQLSTATE and message of what refused it; a refused write is rolled back.
CREATE FUNCTION pg_temp.write_as(p_uid text, p_sql text) RETURNS text
LANGUAGE plpgsql AS $hlp$
DECLARE
  v_state text;
  v_msg   text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_uid IS NULL THEN '' ELSE pg_temp.claims(p_uid) END, true);
  BEGIN
    EXECUTE p_sql;
    v_state := 'ok';
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    v_state := v_state || ': ' || v_msg;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v_state;
END;
$hlp$;

SELECT plan(56);

-- ════════════════════════════════════════════════════════════════════════════
-- 1. The catalog the cutover left, exactly
-- ════════════════════════════════════════════════════════════════════════════
--
-- As the Gemini cutover has since left it (suite 039): Gemini Hydrogen open at
-- 10, the four Gemini Flash rows retired in place at 110 to 140 and Gemini
-- Helium retired in place at 170. This cutover's own rows are exactly as it
-- left them — the Claude 5.6 pair open at 50 and 60, the Claude 5.5 pair
-- retired at 150 and 160 — and so is GPT-6.2 Sol at 70: the Gemini cutover
-- touched none of the five.

SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable) IN (
      ('google/gemini-4-hydrogen', 'google', 'gemini-4-hydrogen', 'Gemini Hydrogen',
       true, true, 10, ARRAY['low','medium','high','xhigh'], 'low', 'medium', true),
      ('anthropic/claude-sonnet-5-6', 'anthropic', 'claude-sonnet-5-6', 'Claude Sonnet 5.6',
       true, true, 50, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
      ('anthropic/claude-opus-5-6', 'anthropic', 'claude-opus-5-6', 'Claude Opus 5.6',
       true, true, 60, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
      ('openai/gpt-6.2-sol', 'openai', 'gpt-6.2-sol', 'GPT-6.2 Sol',
       true, true, 70, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
      ('google/gemini-3.5-flash', 'google', 'gemini-3.5-flash', 'Gemini 3.5 Flash',
       false, false, 110, ARRAY['minimal','low','medium','high'], 'minimal', 'medium', false),
      ('google/gemini-3.6-flash', 'google', 'gemini-3.6-flash', 'Gemini 3.6 Flash',
       false, false, 120, ARRAY['minimal','low','medium','high'], 'minimal', 'medium', false),
      ('google/gemini-3.7-flash', 'google', 'gemini-3.7-flash', 'Gemini 3.7 Flash',
       false, false, 130, ARRAY['low','medium','high'], 'low', 'medium', false),
      ('google/gemini-3.8-flash', 'google', 'gemini-3.8-flash', 'Gemini 3.8 Flash',
       false, false, 140, ARRAY['low','medium','high'], 'low', 'medium', false),
      ('anthropic/claude-sonnet-5-5', 'anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5',
       false, false, 150, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false),
      ('anthropic/claude-opus-5-5', 'anthropic', 'claude-opus-5-5', 'Claude Opus 5.5',
       false, false, 160, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false),
      ('google/gemini-helium', 'google', 'gemini-helium', 'Gemini Helium',
       false, false, 170, ARRAY['minimal','low','medium','high','xhigh'], 'minimal', 'medium', false))),
  11, 'all eleven rows are exactly as this cutover and the Gemini cutover approved them, field by field');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog), 11,
  'and there is no twelfth row');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY['google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol',
        'google/gemini-3.5-flash','google/gemini-3.6-flash','google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5','google/gemini-helium'],
  'catalog order: Gemini Hydrogen, Sonnet 5.6, Opus 5.6, GPT-6.2 Sol, then the four retired Gemini Flash rows, the two retired Claude 5.5 rows and the retired Gemini Helium');
SELECT is(
  (SELECT array_agg(sort_order ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY[10, 50, 60, 70, 110, 120, 130, 140, 150, 160, 170],
  'positions are 10 and 50 through 70 for the live rows, 110 through 140 for the retired Flash rows, 150 and 160 for the retired Claude 5.5 pair, 170 for the retired Gemini Helium');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE enabled AND selectable),
  ARRAY['google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol'],
  'the models offered are exactly the four, Claude 5.6 where Claude 5.5 was');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE reasoning_selectable),
  ARRAY['google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol'],
  'manual reasoning is open on exactly the same four');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE NOT enabled),
  ARRAY['google/gemini-3.5-flash','google/gemini-3.6-flash','google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5','google/gemini-helium'],
  'the only rows not enabled are the four retired Gemini Flash rows, the two retired Claude 5.5 rows and the retired Gemini Helium, so nothing routes to them');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog WHERE enabled AND NOT selectable),
  0, 'no row is staged: every enabled row is open to users');
SELECT is(
  (SELECT string_agg(provider_model, ',' ORDER BY provider_model) FROM public.ai_model_catalog WHERE provider = 'anthropic'),
  'claude-opus-5-5,claude-opus-5-6,claude-sonnet-5-5,claude-sonnet-5-6',
  'exactly four Anthropic rows: the two retired 5.5 models and their two 5.6 replacements');
SELECT is(
  (SELECT count(*)::int FROM supabase_migrations.schema_migrations WHERE version = '20261224120807'),
  1, 'the cutover is recorded in the migration ledger');
-- Retiring a row in place leaves everything that names it by string alone:
-- telemetry and price records carry provider and model text, not a key.
SELECT is(
  (SELECT string_agg(conrelid::regclass::text || ':' || conname, ',' ORDER BY conname)
     FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.ai_model_catalog'::regclass),
  'user_ai_preferences:user_ai_preferences_preferred_model_id_fkey',
  'the preference key is the only reference into the catalog');
-- Holds on a fresh replay and on the populated lane right after the cutover.
SELECT is(
  (SELECT count(*)::int FROM public.user_ai_preferences p
    WHERE NOT EXISTS (
      SELECT 1 FROM public.ai_model_catalog c
       WHERE c.id = p.preferred_model_id AND c.enabled AND c.selectable
         AND (p.preferred_reasoning_level IS NULL OR p.preferred_reasoning_level = ANY (c.reasoning_levels)))),
  0, 'every saved preference names an open model and a level that model lists');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. The preference guard, exactly
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(
  (SELECT pg_get_userbyid(p.proowner) || '|' || CASE WHEN p.prosecdef THEN 'DEFINER' ELSE 'INVOKER' END
          || '|' || p.provolatile::text || '|' || l.lanname || '|' || p.prorettype::regtype::text
          || '|' || array_to_string(p.proconfig, ';') || '|' || COALESCE(p.proacl::text, '<default>')
     FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
    WHERE p.oid = to_regprocedure('public.user_ai_preferences_require_selectable_model()')),
  'postgres|INVOKER|v|plpgsql|trigger|search_path=public, pg_temp|{postgres=X/postgres}',
  'the guard function is owner-only, SECURITY INVOKER, VOLATILE plpgsql returning trigger, with a pinned search_path');
SELECT is(
  (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('public.user_ai_preferences_require_selectable_model()')),
  'b3fc850b1c7d021ec844320ae4fdd668',
  'its body is the reviewed one (the reverse artifact pins the same digest)');
SELECT is(
  (SELECT string_agg(r || '=' || has_function_privilege(r, 'public.user_ai_preferences_require_selectable_model()', 'EXECUTE')::text,
                     ',' ORDER BY r)
     FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r),
  'anon=false,authenticated=false,service_role=false',
  'no API role can execute it; a trigger fires without the caller''s EXECUTE');
SELECT is(
  (SELECT t.tgname || '|' || t.tgenabled::text || '|' || t.tgtype || '|' || (t.tgqual IS NULL)::text
          || '|' || t.tgfoid::regprocedure::text || '|' || t.tgattr::text
     FROM pg_trigger t
    WHERE t.tgrelid = 'public.user_ai_preferences'::regclass AND NOT t.tgisinternal
      AND t.tgfoid = to_regprocedure('public.user_ai_preferences_require_selectable_model()')),
  'user_ai_preferences_require_selectable_model|O|23|true|user_ai_preferences_require_selectable_model()|'
    || (SELECT attnum::text FROM pg_attribute
         WHERE attrelid = 'public.user_ai_preferences'::regclass AND attname = 'preferred_model_id'),
  'it is bound once: an enabled BEFORE INSERT OR UPDATE OF preferred_model_id row trigger with no WHEN clause');
SELECT is(
  (SELECT string_agg(c.relname || ':' || t.tgname || ':' || t.tgenabled::text || ':' || t.tgtype,
                     ',' ORDER BY c.relname, t.tgname)
     FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE NOT t.tgisinternal
      AND t.tgrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass)),
  'ai_model_catalog:update_ai_model_catalog_updated_at:O:19,'
    || 'user_ai_preferences:update_user_ai_preferences_updated_at:O:19,'
    || 'user_ai_preferences:user_ai_preferences_require_selectable_model:O:23',
  'the two tables carry exactly the two updated_at triggers and the guard');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. The setters after the cutover
-- ════════════════════════════════════════════════════════════════════════════
--
-- Six accounts: three entitled callers, an entitled account whose preferences
-- an operator writes in §4, an entitled account with no preference, and an
-- unentitled one.

INSERT INTO auth.users (id, email) VALUES
  ('e3700000-0000-0000-0000-000000000001','suite037-sonnet@paperlume.test'),
  ('e3700000-0000-0000-0000-000000000002','suite037-opus@paperlume.test'),
  ('e3700000-0000-0000-0000-000000000003','suite037-direct@paperlume.test'),
  ('e3700000-0000-0000-0000-000000000004','suite037-operator@paperlume.test'),
  ('e3700000-0000-0000-0000-000000000005','suite037-no-row@paperlume.test'),
  ('e3700000-0000-0000-0000-000000000006','suite037-unentitled@paperlume.test');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id IN ('e3700000-0000-0000-0000-000000000001','e3700000-0000-0000-0000-000000000002',
                   'e3700000-0000-0000-0000-000000000003','e3700000-0000-0000-0000-000000000004',
                   'e3700000-0000-0000-0000-000000000005');

SELECT is(pg_temp.set_model('e3700000-0000-0000-0000-000000000001','anthropic/claude-sonnet-5-6'),
  'ok', 'an entitled caller can choose Claude Sonnet 5.6');
SELECT is(pg_temp.resolved_as('e3700000-0000-0000-0000-000000000001'),
  'true anthropic/claude-sonnet-5-6@low/medium',
  'saved on Automatic, it resolves to claude-sonnet-5-6 at Analyze low / Suggest medium');
SELECT is(
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','low') || ',' ||
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','medium') || ',' ||
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','high') || ',' ||
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','xhigh') || ',' ||
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','max'),
  'ok,ok,ok,ok,ok', 'Claude Sonnet 5.6 accepts low, medium, high, xhigh and max');
SELECT is(
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','minimal') || ',' ||
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','off') || ',' ||
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','none'),
  'reasoning_level_not_supported,reasoning_level_not_supported,reasoning_level_not_supported',
  'and refuses minimal, off and none as unsupported');
SELECT is(pg_temp.pair('e3700000-0000-0000-0000-000000000001'::uuid), 'anthropic/claude-sonnet-5-6:max',
  'the refusals kept max');
SELECT is(pg_temp.set_model('e3700000-0000-0000-0000-000000000001','anthropic/claude-opus-5-6'),
  'ok', 'switching to Claude Opus 5.6 is saved');
SELECT is(pg_temp.pair('e3700000-0000-0000-0000-000000000001'::uuid), 'anthropic/claude-opus-5-6:max',
  'and keeps max, which both Claude 5.6 rows list');
SELECT is(
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','low') || ',' ||
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','medium') || ',' ||
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','high') || ',' ||
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','xhigh') || ',' ||
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','max') || ',' ||
  pg_temp.set_level('e3700000-0000-0000-0000-000000000001','minimal'),
  'ok,ok,ok,ok,ok,reasoning_level_not_supported',
  'Claude Opus 5.6 accepts the same five levels and refuses minimal');
SELECT is(pg_temp.clear_level('e3700000-0000-0000-0000-000000000001'), 'true:ok',
  'returning Claude Opus 5.6 to Automatic is saved');
SELECT is(pg_temp.resolved_as('e3700000-0000-0000-0000-000000000001'),
  'true anthropic/claude-opus-5-6@low/medium',
  'and resolves to claude-opus-5-6 at Analyze low / Suggest medium');

-- A retired model is refused by the setter itself, as a result row and before
-- it writes — the guard below is for a call that validated before the cutover.
SELECT is(pg_temp.set_model('e3700000-0000-0000-0000-000000000002','anthropic/claude-opus-5-6'),
  'ok', 'a second caller saves Claude Opus 5.6');
SELECT is(pg_temp.set_level('e3700000-0000-0000-0000-000000000002','xhigh'), 'ok', 'at xhigh');
SELECT is(pg_temp.set_model('e3700000-0000-0000-0000-000000000002','anthropic/claude-sonnet-5-5'),
  'model_disabled', 'the setter refuses the retired Claude Sonnet 5.5 as model_disabled');
SELECT is(pg_temp.set_model('e3700000-0000-0000-0000-000000000002','anthropic/claude-opus-5-5'),
  'model_disabled', 'and the retired Claude Opus 5.5');
SELECT is(pg_temp.pair('e3700000-0000-0000-0000-000000000002'::uuid), 'anthropic/claude-opus-5-6:xhigh',
  'both refusals left the saved Claude Opus 5.6 pair untouched');
SELECT is(pg_temp.set_model('e3700000-0000-0000-0000-000000000005','anthropic/claude-sonnet-5-5'),
  'model_disabled', 'an account with no preference is refused the retired model too');
SELECT is(pg_temp.pair('e3700000-0000-0000-0000-000000000005'::uuid), 'NO_ROW',
  'and gains no row');
SELECT is(pg_temp.set_model('e3700000-0000-0000-0000-000000000006','anthropic/claude-sonnet-5-6'),
  'not_entitled', 'an unentitled caller is still refused at the entitlement gate');

-- ════════════════════════════════════════════════════════════════════════════
-- 4. The guard, at write time
-- ════════════════════════════════════════════════════════════════════════════
--
-- A staged fixture row — enabled, not selectable — stands for the shape the
-- reverse artifact gives Claude 5.6. It is rolled back with the suite.
INSERT INTO public.ai_model_catalog
  (id, provider, provider_model, display_name, enabled, selectable, sort_order,
   reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level, reasoning_selectable)
VALUES ('google/paperlume-suite037-staged', 'google', 'paperlume-suite037-staged', 'Suite 037 staged row',
        true, false, 991, ARRAY['low','medium','high'], 'low', 'medium', false);

SELECT is(pg_temp.set_model('e3700000-0000-0000-0000-000000000003','anthropic/claude-sonnet-5-6'),
  'ok', 'setup: the direct-write account holds Claude Sonnet 5.6');
SELECT is(pg_temp.write_as('e3700000-0000-0000-0000-000000000003',
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'anthropic/claude-sonnet-5-5'
      WHERE user_id = 'e3700000-0000-0000-0000-000000000003'$q$),
  '23514: AI model preference was not saved: that model is not open for selection',
  'a write on a signed-in user''s behalf that names a retired model fails with check_violation');
SELECT is(pg_temp.write_as('e3700000-0000-0000-0000-000000000003',
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/paperlume-suite037-staged'
      WHERE user_id = 'e3700000-0000-0000-0000-000000000003'$q$),
  '23514: AI model preference was not saved: that model is not open for selection',
  'so does one naming an enabled row that is not selectable');
SELECT is(pg_temp.write_as('e3700000-0000-0000-0000-000000000005',
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level)
     VALUES ('e3700000-0000-0000-0000-000000000005','anthropic/claude-opus-5-5','high')$q$),
  '23514: AI model preference was not saved: that model is not open for selection',
  'and so does an INSERT naming a retired model, the path an account with no row takes');
SELECT is(
  pg_temp.pair('e3700000-0000-0000-0000-000000000003'::uuid) || ' ' || pg_temp.pair('e3700000-0000-0000-0000-000000000005'::uuid),
  'anthropic/claude-sonnet-5-6:AUTOMATIC NO_ROW',
  'every refused write left the row as it was, and created none');
SELECT is(pg_temp.write_as('e3700000-0000-0000-0000-000000000003',
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'anthropic/claude-opus-5-6'
      WHERE user_id = 'e3700000-0000-0000-0000-000000000003'$q$),
  'ok', 'a write on a user''s behalf naming an open model passes the guard');

-- An operator write carries no end-user identity and is not checked (C43).
SELECT is(pg_temp.write_as(NULL,
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level)
     VALUES ('e3700000-0000-0000-0000-000000000004','anthropic/claude-sonnet-5-5','high')$q$),
  'ok', 'an operator can still write a preference naming a retired model');
SELECT is(pg_temp.write_as(NULL,
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/paperlume-suite037-staged'
      WHERE user_id = 'e3700000-0000-0000-0000-000000000004'$q$),
  'ok', 'or one naming a staged row — the canary path');
SELECT is(pg_temp.write_as(NULL,
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'anthropic/claude-sonnet-5-5'
      WHERE user_id = 'e3700000-0000-0000-0000-000000000004'$q$),
  'ok', 'setup: the operator points the account back at the retired Claude Sonnet 5.5');
SELECT is(pg_temp.resolved_as('e3700000-0000-0000-0000-000000000004'), 'true NONE',
  'a preference on a retired row is not routed: the resolver requires enabled');
-- The trigger is bound to preferred_model_id only, so a level-only write on a
-- user's behalf is not checked: the reasoning setter and both clear paths never
-- name the model.
SELECT is(pg_temp.write_as('e3700000-0000-0000-0000-000000000004',
  $q$UPDATE public.user_ai_preferences SET preferred_reasoning_level = 'low'
      WHERE user_id = 'e3700000-0000-0000-0000-000000000004'$q$),
  'ok', 'a level-only write on a user''s behalf does not fire the guard');
SELECT is(pg_temp.set_level('e3700000-0000-0000-0000-000000000004','high'), 'model_disabled',
  'the reasoning setter refuses a level for a preference on a retired model');
SELECT is(pg_temp.pair('e3700000-0000-0000-0000-000000000004'::uuid), 'anthropic/claude-sonnet-5-5:low',
  'and leaves the row alone');
SELECT throws_ok(
  $q$DELETE FROM public.ai_model_catalog WHERE id = 'anthropic/claude-sonnet-5-5'$q$,
  '23503', NULL, 'a retired row a preference still names cannot be deleted from under it');
SELECT is(pg_temp.set_model('e3700000-0000-0000-0000-000000000004','anthropic/claude-sonnet-5-6'),
  'ok', 'the account can always move off a retired model onto an open one');
SELECT is(pg_temp.pair('e3700000-0000-0000-0000-000000000004'::uuid), 'anthropic/claude-sonnet-5-6:low',
  'keeping the level the new model lists');
SELECT is(pg_temp.write_as(NULL,
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'anthropic/claude-opus-5-5'
      WHERE user_id = 'e3700000-0000-0000-0000-000000000004'$q$),
  'ok', 'setup: an operator points it at the retired Claude Opus 5.5');
SELECT is(pg_temp.clear_model('e3700000-0000-0000-0000-000000000004'), 'true:ok',
  'clearing a preference on a retired model is never blocked');
SELECT is(pg_temp.pair('e3700000-0000-0000-0000-000000000004'::uuid), 'NO_ROW',
  'and removes the row');

-- ════════════════════════════════════════════════════════════════════════════
-- 5. History is left alone
-- ════════════════════════════════════════════════════════════════════════════
--
-- Usage events name their model and price record as text, so a retired model's
-- history stays valid, and the record-to-model rule still keeps the families
-- apart.

SELECT lives_ok(
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_http_status, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, reasoning_output_tokens, provider_total_tokens, has_unmodeled_usage,
        cost_status, list_price_estimate_usd, price_record_id, input_usd_per_mtok,
        cached_input_usd_per_mtok, cache_write_input_usd_per_mtok, output_usd_per_mtok)
     VALUES
       ('2026-12-20T12:00:00Z','e3700000-0000-0000-0000-000000000002',1,'analyze','anthropic','claude-opus-5-5',
        'user_preference','manual','xhigh','completed',NULL,1,'succeeded',
        'reported',1000,0,0,200,50,NULL,false,
        'estimated',0.008000000000000,'anthropic/claude-opus-5-5@2026-09-30',4.00,0.20,NULL,20.00),
       ('2026-12-25T12:00:00Z','e3700000-0000-0000-0000-000000000002',1,'analyze','anthropic','claude-opus-5-6',
        'user_preference','manual','xhigh','completed',NULL,1,'succeeded',
        'reported',1000,0,0,200,50,NULL,false,
        'estimated',0.008000000000000,'anthropic/claude-opus-5-6@2026-12-23',4.00,0.20,NULL,20.00)$q$,
  'an event for the retired Claude Opus 5.5 under its own record, and one for Claude Opus 5.6 under its own, are both stored');
SELECT throws_ok(
  $q$UPDATE public.ai_provider_usage_events SET price_record_id = 'anthropic/claude-opus-5-5@2026-09-30'
      WHERE user_id = 'e3700000-0000-0000-0000-000000000002' AND provider_model = 'claude-opus-5-6'$q$,
  '23514', 'new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_record_matches_model"',
  'and a Claude Opus 5.6 event still cannot carry the Claude Opus 5.5 record');

SELECT * FROM finish();
ROLLBACK;
