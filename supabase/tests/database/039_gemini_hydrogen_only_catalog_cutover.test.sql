-- GEMINI-HYDROGEN-ONLY-001D suite 039: Gemini Hydrogen, the only Google model
-- a user can choose, and the retired Gemini Helium and Gemini Flash rows.
--
-- Owns what 20261224230609 (staging) and 20261224231518 (cutover) left: the
-- eleven-row catalog with Gemini Hydrogen open at 10, the four Gemini Flash
-- rows retired in place at 110 to 140, Gemini Helium retired in place at 170,
-- and what the preference RPCs and the preference guard (C62) do with the new
-- and the retired Google models. The guard itself — its posture and binding —
-- stays suite 037's subject; this suite checks only that the cutover left it
-- as 20261224120807 created it. The older catalog suites keep their own
-- subjects, rewritten for this catalog: 012 the catalog as a list, 016 the
-- reasoning policy, 018 the paid-provider family, 019 manual reasoning,
-- 028/029/034/035/036/037 what each earlier refresh left.
--
-- GEMINI-MODEL-UPGRADE-001A shipped 20261224231518 as a two-model cutover that
-- opened Gemini Helium too. It never ran anywhere persistent; 001D replaced it
-- after the canaries found Helium's Suggest too slow and the owner abandoned
-- Helium. The first property below is therefore that a fresh replay never
-- ends with Helium enabled, selectable or open to manual reasoning.
--
-- ## Why there is no live staging suite
--
-- The staging and the cutover ship in one change, so the replay this directory
-- runs on always ends cut over. The staged form — both rows enabled but closed
-- to every client entry point, every gate included — is asserted by
-- `supabase/tests/catalog_checkpoints/20261224230609/038_gemini_helium_hydrogen_catalog_staging.test.sql`,
-- which `scripts/e2e-local.mjs` runs at exactly that migration, pinned by
-- SHA-256.
--
-- ## The properties this suite exists to defend
--
--   * Gemini Hydrogen is the only Google row that is enabled, and the only one
--     a user can choose. Gemini Helium is retired: no setter accepts it, the
--     guard refuses a write naming it on a user's behalf, and the resolver does
--     not route a preference an operator wrote on it.
--   * Hydrogen lists low, medium, high and xhigh. No path accepts minimal, max,
--     off or none for it. Switching to it from a model whose saved level it
--     does not list resets the level to Automatic and says so
--     (`reasoning_reset`); the level is never mapped to another one.
--   * No signed-in user can come to hold a preference on a retired Flash model
--     or on Helium: the setter refuses one as `model_disabled` before it
--     writes, and a write that validated earlier and lands later fails at the
--     guard with `check_violation`. An operator write, which carries no
--     end-user identity, is not checked — and the resolver still routes
--     nothing to a retired row.
--   * History stays readable: a retired model keeps its row, and usage events
--     keep naming it under its own price record.
--
-- What needs a populated database or two sessions — that no preference moved,
-- that a Flash or Helium preference makes the cutover refuse, that drift is
-- refused before any write, that a failure rolls back atomically, that
-- concurrent callers of every preference RPC end on an open model, and the
-- reviewed reversal — is proved by the Gemini lanes in `scripts/e2e-local.mjs`,
-- which run this same file on their populated database after the raced apply.
-- Nothing here may therefore assume an empty table: every fixture below uses
-- its own deterministic ids.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials; no provider request of any kind. pgTAP
-- is created inside the transaction and rolled back with it.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers (the shapes suite 037 uses) ─────────────────────────────────────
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

-- The model setter's whole verdict: saved, reason, and whether it reset the
-- saved level because the new model does not list it.
CREATE FUNCTION pg_temp.set_model_full(p_uid text, p_model text) RETURNS text
LANGUAGE sql AS $hlp$
  SELECT pg_temp.scalar_as('authenticated', pg_temp.claims(p_uid),
    format('SELECT saved::text || '':'' || reason || '':'' || reasoning_reset::text
              FROM public.set_current_user_ai_model(%L)', p_model));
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

SELECT plan(64);

-- ════════════════════════════════════════════════════════════════════════════
-- 1. The catalog the cutover left, exactly
-- ════════════════════════════════════════════════════════════════════════════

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
  11, 'all eleven rows are exactly as the cutover approved them, field by field');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog), 11,
  'and there is no twelfth row');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY['google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol',
        'google/gemini-3.5-flash','google/gemini-3.6-flash','google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5','google/gemini-helium'],
  'catalog order: Hydrogen, Sonnet 5.6, Opus 5.6, GPT-6.2 Sol, then the four retired Flash rows, the two retired Claude 5.5 rows and the retired Helium');
SELECT is(
  (SELECT array_agg(sort_order ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY[10, 50, 60, 70, 110, 120, 130, 140, 150, 160, 170],
  'positions: 10 for Hydrogen, 50 to 70 unchanged, 110 to 140 for the retired Flash rows, 150 and 160 unchanged, 170 for Helium');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE enabled AND selectable),
  ARRAY['google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol'],
  'the models offered are exactly the four: Hydrogen at 10, where Gemini 3.5 Flash stood, and the three paid models');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE reasoning_selectable),
  ARRAY['google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol'],
  'manual reasoning is open on exactly the same four');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE NOT enabled),
  ARRAY['google/gemini-3.5-flash','google/gemini-3.6-flash','google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5','google/gemini-helium'],
  'the rows not enabled are the four Flash rows, the two Claude 5.5 rows and Helium, so nothing routes to them');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog WHERE enabled AND NOT selectable),
  0, 'no row is staged: every enabled row is open to users');
SELECT is(
  (SELECT string_agg(id, ',' ORDER BY id) FROM public.ai_model_catalog WHERE provider = 'google' AND (enabled OR selectable OR reasoning_selectable)),
  'google/gemini-4-hydrogen',
  'Gemini Hydrogen is the only Google row enabled, offered or open to manual reasoning');
SELECT is(
  (SELECT enabled::text || '|' || selectable::text || '|' || reasoning_selectable::text
     FROM public.ai_model_catalog WHERE id = 'google/gemini-helium'),
  'false|false|false',
  'a fresh replay never ends with Gemini Helium enabled, selectable or open to manual reasoning (001D abandoned it)');
SELECT is(
  (SELECT string_agg(provider_model, ',' ORDER BY provider_model) FROM public.ai_model_catalog WHERE provider = 'google'),
  'gemini-3.5-flash,gemini-3.6-flash,gemini-3.7-flash,gemini-3.8-flash,gemini-4-hydrogen,gemini-helium',
  'exactly six Google rows: the four retired Flash models, the retired Helium and Hydrogen');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE id = 'google/gemini-4-helium' OR provider_model = 'gemini-4-helium'),
  0, 'there is no gemini-4-helium row under any id: Google publishes no such model');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE provider = 'google' AND reasoning_levels && ARRAY['max','off','none']),
  0, 'no Google row lists max, off or none');
SELECT is(
  (SELECT string_agg(version || ':' || name, ',' ORDER BY version) FROM supabase_migrations.schema_migrations
    WHERE version IN ('20261224230609', '20261224231518')),
  '20261224230609:stage_gemini_helium_hydrogen_catalog_models,20261224231518:cutover_gemini_hydrogen_only_catalog_models',
  'the staging and the Hydrogen-only cutover are both recorded in the migration ledger, under their own names');
-- Retiring a row in place leaves everything that names it by string alone:
-- telemetry and price records carry provider and model text, not a key.
SELECT is(
  (SELECT string_agg(conrelid::regclass::text || ':' || conname, ',' ORDER BY conname)
     FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.ai_model_catalog'::regclass),
  'user_ai_preferences:user_ai_preferences_preferred_model_id_fkey',
  'the preference key is still the only reference into the catalog');
-- Holds on a fresh replay and on the populated lane right after the cutover.
SELECT is(
  (SELECT count(*)::int FROM public.user_ai_preferences p
    WHERE NOT EXISTS (
      SELECT 1 FROM public.ai_model_catalog c
       WHERE c.id = p.preferred_model_id AND c.enabled AND c.selectable
         AND (p.preferred_reasoning_level IS NULL OR p.preferred_reasoning_level = ANY (c.reasoning_levels)))),
  0, 'every saved preference names an open model and a level that model lists');
SELECT is(
  (SELECT md5(p.prosrc) || '|' || t.tgenabled::text || '|' || t.tgtype
     FROM pg_proc p JOIN pg_trigger t ON t.tgfoid = p.oid
    WHERE p.oid = to_regprocedure('public.user_ai_preferences_require_selectable_model()')
      AND t.tgrelid = 'public.user_ai_preferences'::regclass AND NOT t.tgisinternal),
  'b3fc850b1c7d021ec844320ae4fdd668|O|23',
  'the preference guard the cutover relies on is the one 20261224120807 created, still bound and enabled');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. The setters with Gemini Hydrogen, and with the retired Helium
-- ════════════════════════════════════════════════════════════════════════════
--
-- Six accounts: three entitled callers, an entitled account whose preferences
-- an operator writes in §3, an entitled account with no preference, and an
-- unentitled one.

INSERT INTO auth.users (id, email) VALUES
  ('e3900000-0000-0000-0000-000000000001','suite039-hydrogen@paperlume.test'),
  ('e3900000-0000-0000-0000-000000000002','suite039-switch@paperlume.test'),
  ('e3900000-0000-0000-0000-000000000003','suite039-direct@paperlume.test'),
  ('e3900000-0000-0000-0000-000000000004','suite039-operator@paperlume.test'),
  ('e3900000-0000-0000-0000-000000000005','suite039-no-row@paperlume.test'),
  ('e3900000-0000-0000-0000-000000000006','suite039-unentitled@paperlume.test');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id IN ('e3900000-0000-0000-0000-000000000001','e3900000-0000-0000-0000-000000000002',
                   'e3900000-0000-0000-0000-000000000003','e3900000-0000-0000-0000-000000000004',
                   'e3900000-0000-0000-0000-000000000005');

SELECT is(pg_temp.set_model('e3900000-0000-0000-0000-000000000001','google/gemini-4-hydrogen'),
  'ok', 'an entitled caller can choose Gemini Hydrogen');
SELECT is(pg_temp.resolved_as('e3900000-0000-0000-0000-000000000001'),
  'true google/gemini-4-hydrogen@low/medium',
  'saved on Automatic, it resolves to gemini-4-hydrogen at Analyze low / Suggest medium');
SELECT is(
  pg_temp.set_level('e3900000-0000-0000-0000-000000000001','low') || ',' ||
  pg_temp.set_level('e3900000-0000-0000-0000-000000000001','medium') || ',' ||
  pg_temp.set_level('e3900000-0000-0000-0000-000000000001','high') || ',' ||
  pg_temp.set_level('e3900000-0000-0000-0000-000000000001','xhigh'),
  'ok,ok,ok,ok', 'Gemini Hydrogen accepts low, medium, high and xhigh');
SELECT is(
  pg_temp.set_level('e3900000-0000-0000-0000-000000000001','minimal') || ',' ||
  pg_temp.set_level('e3900000-0000-0000-0000-000000000001','max') || ',' ||
  pg_temp.set_level('e3900000-0000-0000-0000-000000000001','off') || ',' ||
  pg_temp.set_level('e3900000-0000-0000-0000-000000000001','none'),
  'reasoning_level_not_supported,reasoning_level_not_supported,reasoning_level_not_supported,reasoning_level_not_supported',
  'and refuses minimal, max, off and none as unsupported');
SELECT is(pg_temp.pair('e3900000-0000-0000-0000-000000000001'::uuid), 'google/gemini-4-hydrogen:xhigh',
  'the refusals, minimal included, kept xhigh');
SELECT is(pg_temp.clear_level('e3900000-0000-0000-0000-000000000001'), 'true:ok',
  'returning Gemini Hydrogen to Automatic is saved');
SELECT is(pg_temp.resolved_as('e3900000-0000-0000-0000-000000000001'),
  'true google/gemini-4-hydrogen@low/medium',
  'and resolves to gemini-4-hydrogen at Analyze low / Suggest medium again');
SELECT is(pg_temp.set_model('e3900000-0000-0000-0000-000000000001','google/gemini-helium'),
  'model_disabled', 'the setter refuses the retired Gemini Helium as model_disabled');
SELECT is(pg_temp.pair('e3900000-0000-0000-0000-000000000001'::uuid), 'google/gemini-4-hydrogen:AUTOMATIC',
  'and leaves the saved Gemini Hydrogen pair untouched');

-- A level the new model does not list is reset to Automatic, and the setter
-- says so; a level it lists is kept.
SELECT is(pg_temp.set_model('e3900000-0000-0000-0000-000000000002','anthropic/claude-sonnet-5-6'),
  'ok', 'a second caller saves Claude Sonnet 5.6');
SELECT is(pg_temp.set_level('e3900000-0000-0000-0000-000000000002','max'), 'ok', 'at max');
SELECT is(pg_temp.set_model_full('e3900000-0000-0000-0000-000000000002','google/gemini-4-hydrogen'),
  'true:ok:true', 'switching it to Gemini Hydrogen is saved and reports that the level was reset');
SELECT is(pg_temp.pair('e3900000-0000-0000-0000-000000000002'::uuid), 'google/gemini-4-hydrogen:AUTOMATIC',
  'the saved level is Automatic, not max and not any other level');
SELECT is(pg_temp.set_model('e3900000-0000-0000-0000-000000000002','anthropic/claude-opus-5-6')
            || ',' || pg_temp.set_level('e3900000-0000-0000-0000-000000000002','xhigh'),
  'ok,ok', 'it moves to Claude Opus 5.6 at xhigh');
SELECT is(pg_temp.set_model_full('e3900000-0000-0000-0000-000000000002','google/gemini-4-hydrogen'),
  'true:ok:false', 'and back to Gemini Hydrogen without a reset, because Hydrogen lists xhigh');
SELECT is(pg_temp.pair('e3900000-0000-0000-0000-000000000002'::uuid), 'google/gemini-4-hydrogen:xhigh',
  'keeping xhigh');

-- A retired Flash model is refused by the setter itself, as a result row and
-- before it writes — the guard below is for a call that validated before the
-- cutover.
SELECT is(
  pg_temp.set_model('e3900000-0000-0000-0000-000000000002','google/gemini-3.5-flash') || ',' ||
  pg_temp.set_model('e3900000-0000-0000-0000-000000000002','google/gemini-3.6-flash') || ',' ||
  pg_temp.set_model('e3900000-0000-0000-0000-000000000002','google/gemini-3.7-flash') || ',' ||
  pg_temp.set_model('e3900000-0000-0000-0000-000000000002','google/gemini-3.8-flash'),
  'model_disabled,model_disabled,model_disabled,model_disabled',
  'the setter refuses each of the four retired Flash models as model_disabled');
SELECT is(pg_temp.pair('e3900000-0000-0000-0000-000000000002'::uuid), 'google/gemini-4-hydrogen:xhigh',
  'all four refusals left the saved Gemini Hydrogen pair untouched');
SELECT is(
  pg_temp.set_model('e3900000-0000-0000-0000-000000000005','google/gemini-3.5-flash') || ',' ||
  pg_temp.set_model('e3900000-0000-0000-0000-000000000005','google/gemini-helium'),
  'model_disabled,model_disabled', 'an account with no preference is refused a retired Flash model and Helium too');
SELECT is(pg_temp.pair('e3900000-0000-0000-0000-000000000005'::uuid), 'NO_ROW',
  'and gains no row');
SELECT is(pg_temp.set_model('e3900000-0000-0000-0000-000000000006','google/gemini-4-hydrogen'),
  'not_entitled', 'an unentitled caller is still refused at the entitlement gate');
SELECT is(pg_temp.set_model('e3900000-0000-0000-0000-000000000005','google/gemini-4-helium'),
  'unknown_model', 'and gemini-4-helium is refused as an unknown model');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. The guard, at write time, for the retired Flash rows and Helium
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(pg_temp.set_model('e3900000-0000-0000-0000-000000000003','anthropic/claude-sonnet-5-6'),
  'ok', 'setup: the direct-write account holds Claude Sonnet 5.6');
SELECT is(
  pg_temp.write_as('e3900000-0000-0000-0000-000000000003',
    $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/gemini-3.5-flash'
        WHERE user_id = 'e3900000-0000-0000-0000-000000000003'$q$) || ' | ' ||
  pg_temp.write_as('e3900000-0000-0000-0000-000000000003',
    $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/gemini-3.6-flash'
        WHERE user_id = 'e3900000-0000-0000-0000-000000000003'$q$) || ' | ' ||
  pg_temp.write_as('e3900000-0000-0000-0000-000000000003',
    $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/gemini-3.7-flash'
        WHERE user_id = 'e3900000-0000-0000-0000-000000000003'$q$) || ' | ' ||
  pg_temp.write_as('e3900000-0000-0000-0000-000000000003',
    $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/gemini-3.8-flash'
        WHERE user_id = 'e3900000-0000-0000-0000-000000000003'$q$),
  '23514: AI model preference was not saved: that model is not open for selection | '
    || '23514: AI model preference was not saved: that model is not open for selection | '
    || '23514: AI model preference was not saved: that model is not open for selection | '
    || '23514: AI model preference was not saved: that model is not open for selection',
  'a write on a signed-in user''s behalf naming any retired Flash model fails with check_violation');
SELECT is(
  pg_temp.write_as('e3900000-0000-0000-0000-000000000003',
    $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/gemini-helium'
        WHERE user_id = 'e3900000-0000-0000-0000-000000000003'$q$),
  '23514: AI model preference was not saved: that model is not open for selection',
  'and so does one naming the retired Gemini Helium');
SELECT is(
  pg_temp.write_as('e3900000-0000-0000-0000-000000000005',
    $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level)
       VALUES ('e3900000-0000-0000-0000-000000000005','google/gemini-3.6-flash','minimal')$q$) || ' | ' ||
  pg_temp.write_as('e3900000-0000-0000-0000-000000000005',
    $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level)
       VALUES ('e3900000-0000-0000-0000-000000000005','google/gemini-helium','xhigh')$q$),
  '23514: AI model preference was not saved: that model is not open for selection | '
    || '23514: AI model preference was not saved: that model is not open for selection',
  'and so does an INSERT naming either, the path an account with no row takes');
SELECT is(
  pg_temp.pair('e3900000-0000-0000-0000-000000000003'::uuid) || ' ' || pg_temp.pair('e3900000-0000-0000-0000-000000000005'::uuid),
  'anthropic/claude-sonnet-5-6:AUTOMATIC NO_ROW',
  'every refused write left the row as it was, and created none');
SELECT is(pg_temp.write_as('e3900000-0000-0000-0000-000000000003',
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/gemini-4-hydrogen'
      WHERE user_id = 'e3900000-0000-0000-0000-000000000003'$q$),
  'ok', 'a write on a user''s behalf naming Gemini Hydrogen passes the guard');

-- An operator write carries no end-user identity and is not checked (C43).
SELECT is(pg_temp.write_as(NULL,
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level)
     VALUES ('e3900000-0000-0000-0000-000000000004','google/gemini-3.7-flash','low')$q$),
  'ok', 'an operator can still write a preference naming a retired Flash model');
SELECT is(pg_temp.resolved_as('e3900000-0000-0000-0000-000000000004'), 'true NONE',
  'it is not routed: the resolver requires enabled, so the account gets the system default');
SELECT is(pg_temp.set_level('e3900000-0000-0000-0000-000000000004','medium'), 'model_disabled',
  'the reasoning setter refuses a level for a preference on a retired Flash model');
SELECT is(pg_temp.pair('e3900000-0000-0000-0000-000000000004'::uuid), 'google/gemini-3.7-flash:low',
  'and leaves the row alone');
SELECT throws_ok(
  $q$DELETE FROM public.ai_model_catalog WHERE id = 'google/gemini-3.7-flash'$q$,
  '23503', NULL, 'a retired Flash row a preference still names cannot be deleted from under it');
SELECT is(pg_temp.set_model_full('e3900000-0000-0000-0000-000000000004','google/gemini-4-hydrogen'),
  'true:ok:false', 'the account can always move off a retired Flash model onto an open one');
SELECT is(pg_temp.pair('e3900000-0000-0000-0000-000000000004'::uuid), 'google/gemini-4-hydrogen:low',
  'keeping low, which Gemini Hydrogen lists');
SELECT is(pg_temp.write_as(NULL,
  $q$UPDATE public.user_ai_preferences
        SET preferred_model_id = 'google/gemini-3.5-flash', preferred_reasoning_level = 'minimal'
      WHERE user_id = 'e3900000-0000-0000-0000-000000000004'$q$),
  'ok', 'setup: an operator points it at the retired Gemini 3.5 Flash at minimal');
SELECT is(pg_temp.set_model_full('e3900000-0000-0000-0000-000000000004','google/gemini-4-hydrogen'),
  'true:ok:true', 'moving from Flash at minimal to Gemini Hydrogen resets the level, and says so');
SELECT is(pg_temp.pair('e3900000-0000-0000-0000-000000000004'::uuid), 'google/gemini-4-hydrogen:AUTOMATIC',
  'so Gemini Hydrogen is never saved with minimal');
-- Helium, written by an operator after the cutover, is routed nowhere either.
SELECT is(pg_temp.write_as(NULL,
  $q$UPDATE public.user_ai_preferences
        SET preferred_model_id = 'google/gemini-helium', preferred_reasoning_level = 'minimal'
      WHERE user_id = 'e3900000-0000-0000-0000-000000000004'$q$),
  'ok', 'setup: an operator points it at the retired Gemini Helium at minimal');
SELECT is(pg_temp.resolved_as('e3900000-0000-0000-0000-000000000004'), 'true NONE',
  'it is not routed: Helium is not enabled, so the account gets the system default');
SELECT is(pg_temp.set_level('e3900000-0000-0000-0000-000000000004','xhigh'), 'model_disabled',
  'the reasoning setter refuses a level for a preference on the retired Helium');
SELECT is(pg_temp.write_as(NULL,
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/gemini-3.8-flash', preferred_reasoning_level = NULL
      WHERE user_id = 'e3900000-0000-0000-0000-000000000004'$q$),
  'ok', 'setup: an operator points it at the retired Gemini 3.8 Flash');
SELECT is(pg_temp.clear_model('e3900000-0000-0000-0000-000000000004'), 'true:ok',
  'clearing a preference on a retired Flash model is never blocked');
SELECT is(pg_temp.pair('e3900000-0000-0000-0000-000000000004'::uuid), 'NO_ROW',
  'and removes the row');

-- ════════════════════════════════════════════════════════════════════════════
-- 4. History is left alone
-- ════════════════════════════════════════════════════════════════════════════
--
-- Usage events name their model and price record as text, so a retired Flash
-- model's history and the Helium canaries' history stay valid, Hydrogen is
-- priced under its own record, and the record-to-model rule keeps them apart.
-- Amounts are exact:
--   Gemini 3.5 Flash: 1000 x 1.50 + 200 x 9.00 = 3300 -> 0.0033
--   Gemini Helium / Gemini Hydrogen: 1000 x 1.50 + 200 x 7.50 = 3000 -> 0.0030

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
       ('2026-12-20T12:00:00Z','e3900000-0000-0000-0000-000000000002',1,'analyze','google','gemini-3.5-flash',
        'system_default','automatic','minimal','completed',NULL,1,'succeeded',
        'reported',1000,0,NULL,200,0,NULL,false,
        'estimated',0.003300000000000,'google/gemini-3.5-flash@2026-09-13',1.50,0.15,NULL,9.00),
       ('2026-12-25T12:00:00Z','e3900000-0000-0000-0000-000000000002',1,'analyze','google','gemini-helium',
        'user_preference','automatic','minimal','completed',NULL,1,'succeeded',
        'reported',1000,0,NULL,200,8,NULL,false,
        'estimated',0.003000000000000,'google/gemini-helium@2026-12-24',1.50,0.075,NULL,7.50),
       ('2026-12-26T12:05:00Z','e3900000-0000-0000-0000-000000000002',1,'suggest','google','gemini-4-hydrogen',
        'system_default','automatic','medium','completed',NULL,1,'succeeded',
        'reported',1000,0,NULL,200,150,NULL,false,
        'estimated',0.003000000000000,'google/gemini-4-hydrogen@2026-12-24',1.50,0.075,NULL,7.50)$q$,
  'events for the retired Gemini 3.5 Flash, the retired Gemini Helium and Gemini Hydrogen are each stored under their own record');
SELECT throws_ok(
  $q$UPDATE public.ai_provider_usage_events SET price_record_id = 'google/gemini-3.5-flash@2026-09-13'
      WHERE user_id = 'e3900000-0000-0000-0000-000000000002' AND provider_model = 'gemini-4-hydrogen'$q$,
  '23514', 'new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_record_matches_model"',
  'a Gemini Hydrogen event cannot carry a Flash record');
SELECT throws_ok(
  $q$UPDATE public.ai_provider_usage_events SET price_record_id = 'google/gemini-helium@2026-12-24'
      WHERE user_id = 'e3900000-0000-0000-0000-000000000002' AND provider_model = 'gemini-4-hydrogen'$q$,
  '23514', 'new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_record_matches_model"',
  'and a Gemini Hydrogen event cannot carry the Gemini Helium record, although their rates are equal');

SELECT * FROM finish();
ROLLBACK;
