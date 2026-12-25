-- GEMINI-MODEL-UPGRADE-001A: the state the reviewed reversal leaves.
--
-- Not a suite of supabase/tests/database/: the full replay ends cut over, so
-- this file would fail there. The populated lane in `scripts/e2e-local.mjs`
-- (`runGeminiCutoverLane`) runs it once, right after it applies
-- supabase/rollbacks/20261224231518_reverse_gemini_helium_hydrogen_catalog_cutover.sql
-- to a populated, cut-over database. Nothing here may assume an empty table.
--
-- What it pins: the eleven rows exactly as 20261224230609 staged them, the
-- guard still in place exactly as 20261224120807 created it, the cutover still
-- in the ledger, and what the setters and the guard do on the reversed catalog —
-- including the operator canary path to the re-staged rows (C43).
--
-- Deterministic UUIDs; explicit fixtures; no remote calls; no Production data;
-- no real credentials. pgTAP is created inside the transaction and rolled back
-- with it.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers (the shapes the Claude 5.6 reversed-state suite uses) ───────────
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

SELECT plan(30);

-- ════════════════════════════════════════════════════════════════════════════
-- 1. The catalog, exactly as 20261224230609 staged it
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable) IN (
      ('google/gemini-3.5-flash', 'google', 'gemini-3.5-flash', 'Gemini 3.5 Flash',
       true, true, 10, ARRAY['minimal','low','medium','high'], 'minimal', 'medium', true),
      ('google/gemini-3.6-flash', 'google', 'gemini-3.6-flash', 'Gemini 3.6 Flash',
       true, true, 20, ARRAY['minimal','low','medium','high'], 'minimal', 'medium', true),
      ('google/gemini-3.7-flash', 'google', 'gemini-3.7-flash', 'Gemini 3.7 Flash',
       true, true, 30, ARRAY['low','medium','high'], 'low', 'medium', true),
      ('google/gemini-3.8-flash', 'google', 'gemini-3.8-flash', 'Gemini 3.8 Flash',
       true, true, 40, ARRAY['low','medium','high'], 'low', 'medium', true),
      ('anthropic/claude-sonnet-5-6', 'anthropic', 'claude-sonnet-5-6', 'Claude Sonnet 5.6',
       true, true, 50, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
      ('anthropic/claude-opus-5-6', 'anthropic', 'claude-opus-5-6', 'Claude Opus 5.6',
       true, true, 60, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
      ('openai/gpt-6.2-sol', 'openai', 'gpt-6.2-sol', 'GPT-6.2 Sol',
       true, true, 70, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
      ('google/gemini-helium', 'google', 'gemini-helium', 'Gemini Helium',
       true, false, 80, ARRAY['minimal','low','medium','high','xhigh'], 'minimal', 'medium', false),
      ('google/gemini-4-hydrogen', 'google', 'gemini-4-hydrogen', 'Gemini Hydrogen',
       true, false, 90, ARRAY['low','medium','high','xhigh'], 'low', 'medium', false),
      ('anthropic/claude-sonnet-5-5', 'anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5',
       false, false, 150, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false),
      ('anthropic/claude-opus-5-5', 'anthropic', 'claude-opus-5-5', 'Claude Opus 5.5',
       false, false, 160, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false))),
  11, 'all eleven rows are exactly the staged catalog, field by field');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog), 11, 'and there is no twelfth row');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY['google/gemini-3.5-flash','google/gemini-3.6-flash','google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol',
        'google/gemini-helium','google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5'],
  'catalog order is the staged one: the Flash rows first, Helium and Hydrogen after the paid rows');
SELECT is(
  (SELECT array_agg(sort_order ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY[10, 20, 30, 40, 50, 60, 70, 80, 90, 150, 160], 'positions run 10 through 90, then 150 and 160');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE enabled AND selectable),
  ARRAY['google/gemini-3.5-flash','google/gemini-3.6-flash','google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol'],
  'the models offered are the seven again, the four Flash rows back at 10 to 40');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE reasoning_selectable),
  ARRAY['google/gemini-3.5-flash','google/gemini-3.6-flash','google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol'],
  'manual reasoning is open on the same seven');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE NOT enabled),
  ARRAY['anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5'],
  'only the Claude 5.5 rows are disabled, so the re-staged rows stay reachable to an operator');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. What the reversal kept
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(
  (SELECT md5(prosrc) || '|' || pg_get_userbyid(proowner) || '|' || prosecdef::text || '|' || provolatile::text
          || '|' || COALESCE(proacl::text, '<default>')
     FROM pg_proc WHERE oid = to_regprocedure('public.user_ai_preferences_require_selectable_model()')),
  'b3fc850b1c7d021ec844320ae4fdd668|postgres|false|v|{postgres=X/postgres}',
  'the preference guard is still the reviewed owner-only SECURITY INVOKER function');
SELECT is(
  (SELECT string_agg(c.relname || ':' || t.tgname || ':' || t.tgenabled::text || ':' || t.tgtype,
                     ',' ORDER BY c.relname, t.tgname)
     FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE NOT t.tgisinternal
      AND t.tgrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass)),
  'ai_model_catalog:update_ai_model_catalog_updated_at:O:19,'
    || 'user_ai_preferences:update_user_ai_preferences_updated_at:O:19,'
    || 'user_ai_preferences:user_ai_preferences_require_selectable_model:O:23',
  'and still bound, beside the two updated_at triggers');
SELECT is(
  (SELECT count(*)::int FROM supabase_migrations.schema_migrations
    WHERE version IN ('20261224230609', '20261224231518')),
  2, 'the staging and the cutover stay recorded in the ledger, so no `db push` re-applies either');
SELECT is(
  (SELECT count(*)::int FROM public.user_ai_preferences
    WHERE preferred_model_id IN ('google/gemini-helium','google/gemini-4-hydrogen')),
  0, 'no saved preference names Gemini Helium or Gemini Hydrogen');
SELECT is(
  (SELECT count(*)::int FROM public.user_ai_preferences p
    WHERE NOT EXISTS (
      SELECT 1 FROM public.ai_model_catalog c
       WHERE c.id = p.preferred_model_id AND c.enabled AND c.selectable
         AND (p.preferred_reasoning_level IS NULL OR p.preferred_reasoning_level = ANY (c.reasoning_levels)))),
  0, 'every saved preference names an open model and a level that model lists');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. The setters and the guard on the reversed catalog
-- ════════════════════════════════════════════════════════════════════════════

INSERT INTO auth.users (id, email) VALUES
  ('e39a0000-0000-0000-0000-000000000001','rollback039-caller@paperlume.test'),
  ('e39a0000-0000-0000-0000-000000000002','rollback039-operator@paperlume.test');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id IN ('e39a0000-0000-0000-0000-000000000001','e39a0000-0000-0000-0000-000000000002');

SELECT is(pg_temp.set_model('e39a0000-0000-0000-0000-000000000001','google/gemini-3.6-flash'),
  'ok', 'Gemini 3.6 Flash can be chosen again');
SELECT is(
  pg_temp.set_level('e39a0000-0000-0000-0000-000000000001','minimal') || ',' ||
  pg_temp.set_level('e39a0000-0000-0000-0000-000000000001','low') || ',' ||
  pg_temp.set_level('e39a0000-0000-0000-0000-000000000001','medium') || ',' ||
  pg_temp.set_level('e39a0000-0000-0000-0000-000000000001','high'),
  'ok,ok,ok,ok', 'with every level it lists');
SELECT is(pg_temp.set_level('e39a0000-0000-0000-0000-000000000001','xhigh'),
  'reasoning_level_not_supported', 'and not xhigh, which only Helium and Hydrogen list');
SELECT is(pg_temp.set_model('e39a0000-0000-0000-0000-000000000001','google/gemini-3.8-flash'),
  'ok', 'and so can Gemini 3.8 Flash');
SELECT is(pg_temp.pair('e39a0000-0000-0000-0000-000000000001'::uuid), 'google/gemini-3.8-flash:high',
  'keeping high, which both list');
SELECT is(pg_temp.set_model('e39a0000-0000-0000-0000-000000000001','google/gemini-3.5-flash')
            || ',' || pg_temp.set_model('e39a0000-0000-0000-0000-000000000001','google/gemini-3.7-flash'),
  'ok,ok', 'Gemini 3.5 and 3.7 Flash are open again too');
SELECT is(pg_temp.set_model('e39a0000-0000-0000-0000-000000000001','google/gemini-helium'),
  'model_not_selectable', 'the re-staged Gemini Helium is refused as model_not_selectable');
SELECT is(pg_temp.set_model('e39a0000-0000-0000-0000-000000000001','google/gemini-4-hydrogen'),
  'model_not_selectable', 'and so is the re-staged Gemini Hydrogen');
SELECT is(pg_temp.set_model('e39a0000-0000-0000-0000-000000000001','anthropic/claude-sonnet-5-5'),
  'model_disabled', 'the retired Claude 5.5 rows stay retired');
SELECT is(pg_temp.write_as('e39a0000-0000-0000-0000-000000000001',
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/gemini-helium'
      WHERE user_id = 'e39a0000-0000-0000-0000-000000000001'$q$),
  '23514: AI model preference was not saved: that model is not open for selection',
  'a late write on a user''s behalf naming a re-staged row fails at the guard');
SELECT is(pg_temp.pair('e39a0000-0000-0000-0000-000000000001'::uuid), 'google/gemini-3.7-flash:high',
  'and leaves the saved Gemini 3.7 Flash pair alone');
SELECT is(pg_temp.write_as(NULL,
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
     VALUES ('e39a0000-0000-0000-0000-000000000002','google/gemini-helium')$q$),
  'ok', 'an operator can still write a canary preference on a re-staged row');
SELECT is(pg_temp.resolved_as('e39a0000-0000-0000-0000-000000000002'),
  'true google/gemini-helium@minimal/medium',
  'and it routes, on Automatic minimal / medium, because the row is still enabled');
SELECT is(pg_temp.set_level('e39a0000-0000-0000-0000-000000000002','xhigh'),
  'reasoning_not_selectable', 'but the account cannot pick a manual level on it');
SELECT is(pg_temp.set_model('e39a0000-0000-0000-0000-000000000002','google/gemini-helium'),
  'model_not_selectable', 'nor re-save the staged model through the setter');
SELECT is(pg_temp.pair('e39a0000-0000-0000-0000-000000000002'::uuid), 'google/gemini-helium:AUTOMATIC',
  'and both refusals left the canary preference as the operator wrote it');
SELECT is(pg_temp.write_as(NULL,
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/gemini-4-hydrogen'
      WHERE user_id = 'e39a0000-0000-0000-0000-000000000002'$q$),
  'ok', 'an operator can move the canary to the re-staged Gemini Hydrogen');
SELECT is(pg_temp.resolved_as('e39a0000-0000-0000-0000-000000000002'),
  'true google/gemini-4-hydrogen@low/medium',
  'which routes on Automatic low / medium — never minimal, which Hydrogen does not list');

SELECT * FROM finish();
ROLLBACK;
