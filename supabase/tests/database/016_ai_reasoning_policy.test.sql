-- AI-MULTI-PROVIDER-001C suite 016: model-aware reasoning policy (C41).
--
-- Owns the database half of migration 20260912120000:
--
--   * the four reasoning capability columns on `ai_model_catalog`, their
--     integrity constraints, and the exact Automatic matrix seeded onto the four
--     Gemini rows — with `reasoning_selectable = false` on every one;
--   * `user_ai_preferences.preferred_reasoning_level`, where NULL is Automatic;
--   * `set_current_user_ai_model` resetting an incompatible manual level as
--     part of the model change, and reporting it;
--   * both setters deciding under a row lock on the caller's preference row,
--     and neither answering saved = true for a write that did not land. The
--     races themselves need two real sessions, so they are proven by the
--     preference-lock probe in `scripts/e2e-local.mjs db-tests`; section 10
--     proves what one connection can;
--   * `set_current_user_ai_reasoning` — its business rules, exercised through
--     the real client path (`authenticated` with the caller's JWT claims);
--   * `clear_current_user_ai_reasoning` — granted, entitlement-free, idempotent,
--     and model-preserving.
--
-- What moved out. Migration 20260912120000 created the reasoning setter with
-- NO grant and every catalog row at `reasoning_selectable = false`, and this
-- suite used to assert both staging locks — running the setter as its OWNER,
-- because `authenticated` could not call it. AI-MANUAL-REASONING-001
-- (20260919075655) opened both locks. Every suite runs against the final
-- migration state, so the staging assertions were not kept as final-state
-- claims: the flag, the grant and its allowlist are now owned by
-- 019_manual_reasoning_activation.test.sql, and the calls below run as
-- `authenticated`. The staged history is still proven on every replay by
-- 20260912120000's own verify block, which requires both locks at the moment it
-- runs.
--
-- GEMINI-MODEL-UPGRADE-001A staged Gemini Helium and Gemini Hydrogen
-- (20261224230609); GEMINI-HYDROGEN-ONLY-001D replaced its two-model cutover,
-- which never ran anywhere persistent, under the same version
-- (20261224231518). The cutover opens only Gemini Hydrogen, at 10, and retires
-- the four Gemini Flash rows IN PLACE at 110 to 140 and Gemini Helium at 170:
-- each Flash row keeps the vocabulary and Automatic matrix section 2 asserts,
-- but none is enabled, selectable or open to manual reasoning. Cases that
-- named a Flash model as one a caller may choose now name Gemini Hydrogen,
-- which lists low, medium, high and xhigh, or — where a case needs a second
-- model or a level Hydrogen does not list — a paid row, which lists low,
-- medium, high, xhigh and max. No open row lists minimal. The vocabulary,
-- matrix and catalog-CHECK cases keep their Flash rows, and so does the
-- Free-user case in section 5, which needs a model no caller may choose.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials; no provider request of any kind. pgTAP
-- is created inside the transaction and rolled back with it.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- Same shape as 011/012/003: run a statement as a given role with a given JWT
-- claim set, and report only the SQLSTATE or a single scalar.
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

SELECT plan(97);

-- ════════════════════════════════════════════════════════════════════════════
-- 1. Catalog reasoning metadata — shape
-- ════════════════════════════════════════════════════════════════════════════

SELECT has_column('public', 'ai_model_catalog', 'reasoning_levels',
  'ai_model_catalog.reasoning_levels exists');
SELECT has_column('public', 'ai_model_catalog', 'auto_analyze_reasoning_level',
  'ai_model_catalog.auto_analyze_reasoning_level exists');
SELECT has_column('public', 'ai_model_catalog', 'auto_suggest_reasoning_level',
  'ai_model_catalog.auto_suggest_reasoning_level exists');
SELECT has_column('public', 'ai_model_catalog', 'reasoning_selectable',
  'ai_model_catalog.reasoning_selectable exists');
SELECT col_type_is('public', 'ai_model_catalog', 'reasoning_levels', 'text[]',
  'reasoning_levels is text[]');
SELECT col_not_null('public', 'ai_model_catalog', 'reasoning_levels',
  'reasoning_levels is NOT NULL');
SELECT col_not_null('public', 'ai_model_catalog', 'reasoning_selectable',
  'reasoning_selectable is NOT NULL');
SELECT col_default_is('public', 'ai_model_catalog', 'reasoning_selectable', 'false',
  'reasoning_selectable defaults to false');
-- Nullable on purpose: NULL means "PaperLume states no Automatic policy for
-- this model", which the runtime answers with its bounded fail-open path.
SELECT col_is_null('public', 'ai_model_catalog', 'auto_analyze_reasoning_level',
  'auto_analyze_reasoning_level is nullable');
SELECT col_is_null('public', 'ai_model_catalog', 'auto_suggest_reasoning_level',
  'auto_suggest_reasoning_level is nullable');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. The approved Automatic matrix, as whole rows
-- ════════════════════════════════════════════════════════════════════════════

SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id = 'google/gemini-3.5-flash'
              AND reasoning_levels = ARRAY['minimal','low','medium','high']
              AND auto_analyze_reasoning_level = 'minimal'
              AND auto_suggest_reasoning_level = 'medium'),
  1, 'Gemini 3.5 Flash: minimal/low/medium/high, analyze=minimal, suggest=medium');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id = 'google/gemini-3.6-flash'
              AND reasoning_levels = ARRAY['minimal','low','medium','high']
              AND auto_analyze_reasoning_level = 'minimal'
              AND auto_suggest_reasoning_level = 'medium'),
  1, 'Gemini 3.6 Flash: minimal/low/medium/high, analyze=minimal, suggest=medium');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id = 'google/gemini-3.7-flash'
              AND reasoning_levels = ARRAY['low','medium','high']
              AND auto_analyze_reasoning_level = 'low'
              AND auto_suggest_reasoning_level = 'medium'),
  1, 'Gemini 3.7 Flash: low/medium/high, analyze=low, suggest=medium');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id = 'google/gemini-3.8-flash'
              AND reasoning_levels = ARRAY['low','medium','high']
              AND auto_analyze_reasoning_level = 'low'
              AND auto_suggest_reasoning_level = 'medium'),
  1, 'Gemini 3.8 Flash: low/medium/high, analyze=low, suggest=medium');

-- `reasoning_selectable` is deliberately not pinned above. It was false on
-- every row when 001C shipped and true on all six rows of the time from
-- AI-MANUAL-REASONING-001; the Gemini cutover (20261224231518) set it false
-- again on these four rows when it retired them in place. Suite
-- 019 owns that flag. What this suite owns is the vocabulary and the Automatic
-- matrix, which neither activation nor that retirement moved.

-- 001C seeded no non-Google model; AI-MULTI-PROVIDER-001E later added exactly
-- two, AI-MODEL-CATALOG-REFRESH-001A staged three more, and 001D's Phase-D
-- cutover retired the original two by deletion; both retired ids are dropped from
-- the exception list rather than left in it — an exception for a deleted row
-- would re-admit it unreviewed. 002A then staged GPT-6.2 Sol, and 002D's cutover
-- (20261220215316) opened it and retired GPT-6.1 Sol by deletion, so GPT-6.1 Sol
-- leaves the exception list for the same reason. Suites 028, 029, 034 and 035
-- own the three paid rows' full metadata. ANTHROPIC-MODEL-UPGRADE-001B then
-- staged Claude Sonnet 5.6 and Claude Opus 5.6; suite 036 owns both rows.
-- ANTHROPIC-MODEL-UPGRADE-001D (20261224120807) opened both and retired the two
-- Claude 5.5 rows in place, so both 5.5 ids stay listed: their rows still
-- exist. The Gemini staging (20261224230609) and cutover (20261224231518)
-- added and retired only Google rows.
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE provider <> 'google'
              AND id NOT IN ('anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5',
                             'openai/gpt-6.2-sol',
                             'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6')),
  0, 'the catalog holds no non-Google row beyond the three live paid ones and the two retired Claude 5.5 rows');

-- The per-model fact Google publishes: 3.7 and 3.8 reject `minimal`.
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id IN ('google/gemini-3.7-flash','google/gemini-3.8-flash')
              AND 'minimal' = ANY (reasoning_levels)),
  0, 'neither Gemini 3.7 nor 3.8 offers minimal');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. Catalog integrity constraints bite
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_model_catalog (id,provider,provider_model,display_name,reasoning_levels)
     VALUES ('google/c1','google','c1','C1',ARRAY['ultra'])$q$),
  '23514', 'a non-canonical reasoning level is rejected');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_model_catalog (id,provider,provider_model,display_name,reasoning_levels)
     VALUES ('google/c2','google','c2','C2',ARRAY['low',NULL])$q$),
  '23514', 'a NULL element in the level list is rejected');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_model_catalog (id,provider,provider_model,display_name,reasoning_levels)
     VALUES ('google/c3','google','c3','C3',ARRAY['low','low'])$q$),
  '23514', 'a duplicated level is rejected');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_model_catalog (id,provider,provider_model,display_name,reasoning_levels)
     VALUES ('google/c4','google','c4','C4',ARRAY['automatic'])$q$),
  '23514', '"automatic" is not a storable reasoning level');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$UPDATE public.ai_model_catalog SET auto_analyze_reasoning_level = 'ultra'
      WHERE id = 'google/gemini-3.5-flash'$q$),
  '23514', 'a non-canonical Automatic level is rejected');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$UPDATE public.ai_model_catalog SET auto_analyze_reasoning_level = 'minimal'
      WHERE id = 'google/gemini-3.8-flash'$q$),
  '23514', 'an Automatic level the model itself does not support is rejected');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$UPDATE public.ai_model_catalog SET reasoning_levels = ARRAY['high']
      WHERE id = 'google/gemini-3.5-flash'$q$),
  '23514', 'narrowing a model''s levels out from under its Automatic policy is rejected');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$UPDATE public.ai_model_catalog
        SET reasoning_selectable = true, auto_suggest_reasoning_level = NULL
      WHERE id = 'google/gemini-3.5-flash'$q$),
  '23514', 'a selectable reasoning control requires both Automatic levels');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_model_catalog
       (id,provider,provider_model,display_name,reasoning_selectable)
     VALUES ('google/c5','google','c5','C5',true)$q$),
  '23514', 'a selectable reasoning control requires a non-empty level list');
-- Positive control: the future Sonnet-shaped metadata IS representable. The
-- provider column stays open; only the reasoning vocabulary is closed.
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_model_catalog
       (id,provider,provider_model,display_name,reasoning_levels,
        auto_analyze_reasoning_level,auto_suggest_reasoning_level,reasoning_selectable)
     VALUES ('anthropic/suite-016-fixture','anthropic','suite-016-fixture-model','Fixture',
             ARRAY['off','low','medium','high','xhigh','max'],'off','medium',false)$q$),
  '00000', 'a well-formed future-provider row is accepted (fixture, deleted next)');
DELETE FROM public.ai_model_catalog WHERE id = 'anthropic/suite-016-fixture';
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog), 11,
  'the positive-control fixture left nothing behind');

-- ════════════════════════════════════════════════════════════════════════════
-- 4. The preference column
-- ════════════════════════════════════════════════════════════════════════════

SELECT has_column('public', 'user_ai_preferences', 'preferred_reasoning_level',
  'user_ai_preferences.preferred_reasoning_level exists');
SELECT col_is_null('public', 'user_ai_preferences', 'preferred_reasoning_level',
  'preferred_reasoning_level is nullable — NULL means Automatic');
SELECT is((SELECT count(*)::int FROM public.user_ai_preferences
            WHERE preferred_reasoning_level IS NOT NULL),
  0, 'migration replay gave no preference row a manual level');

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- handle_new_user seeds a Free entitlement (flag false) for each row.
INSERT INTO auth.users (id, email) VALUES
  ('e3000000-0000-0000-0000-000000000001','r016-a@paperlume.test'),
  ('e3000000-0000-0000-0000-000000000002','r016-free@paperlume.test'),
  ('e3000000-0000-0000-0000-000000000003','r016-c@paperlume.test'),
  ('e3000000-0000-0000-0000-000000000004','r016-inactive@paperlume.test'),
  ('e3000000-0000-0000-0000-000000000005','r016-noentitlement@paperlume.test'),
  ('e3000000-0000-0000-0000-000000000006','r016-nomodel@paperlume.test');

UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id IN ('e3000000-0000-0000-0000-000000000001',
                   'e3000000-0000-0000-0000-000000000003',
                   'e3000000-0000-0000-0000-000000000006');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'canceled', ai_model_selection_enabled = true
 WHERE user_id = 'e3000000-0000-0000-0000-000000000004';
DELETE FROM public.user_entitlements
 WHERE user_id = 'e3000000-0000-0000-0000-000000000005';

-- Gemini Hydrogen, an open model, where these named Gemini 3.5 Flash until the
-- Gemini cutover (20261224231518) retired it: the level is the only thing
-- wrong.
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level)
     VALUES ('e3000000-0000-0000-0000-000000000002','google/gemini-4-hydrogen','ultra')$q$),
  '23514', 'a non-canonical saved reasoning level is rejected');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level)
     VALUES ('e3000000-0000-0000-0000-000000000002','google/gemini-4-hydrogen','automatic')$q$),
  '23514', '"automatic" cannot be saved — Automatic is NULL');

-- ════════════════════════════════════════════════════════════════════════════
-- 5. set_current_user_ai_model — model and reasoning move together
-- ════════════════════════════════════════════════════════════════════════════

-- This sequence ran on Gemini 3.5, 3.6 and 3.8 Flash until the Gemini cutover
-- (20261224231518) retired them in place; it now runs on Gemini Hydrogen and
-- the paid rows. The compatible switch carries xhigh from Hydrogen to Claude
-- Sonnet 5.6, which both list; the incompatible one goes back to Hydrogen
-- carrying max, which Sonnet 5.6 lists and Hydrogen does not; and high, saved
-- on Hydrogen after the reset, survives the switch to GPT-6.2 Sol.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000001'),
  $q$SELECT reason || ':' || reasoning_reset::text FROM public.set_current_user_ai_model('google/gemini-4-hydrogen')$q$),
  'ok:false', 'a first model save reports no reasoning reset');

SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000001'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('xhigh')$q$),
  'ok', 'a supported manual level is saved');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000001'),
  $q$SELECT reason || ':' || reasoning_reset::text FROM public.set_current_user_ai_model('anthropic/claude-sonnet-5-6')$q$),
  'ok:false', 'switching to a model that supports the saved level resets nothing');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000001'),
  'anthropic/claude-sonnet-5-6:xhigh', 'the compatible level was preserved across the switch');
-- No open row lists minimal now, so the level Hydrogen rejects here is max.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000001'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('max')$q$),
  'ok', 'max is saved on Sonnet 5.6, which lists it');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000001'),
  $q$SELECT reason || ':' || reasoning_reset::text FROM public.set_current_user_ai_model('google/gemini-4-hydrogen')$q$),
  'ok:true', 'switching to a model that rejects the saved level reports a reset');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000001'),
  'google/gemini-4-hydrogen:AUTOMATIC',
  'the incompatible level was reset to NULL in the same transaction as the model change');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000001'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('high')$q$),
  'ok', 'high is saved on Hydrogen');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000001'),
  $q$SELECT reason || ':' || reasoning_reset::text FROM public.set_current_user_ai_model('openai/gpt-6.2-sol')$q$),
  'ok:false', 'high is supported by GPT-6.2 Sol, so the switch resets nothing');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000001'),
  'openai/gpt-6.2-sol:high', 'high survived the switch to GPT-6.2 Sol');

-- Every pre-existing rejection is intact, writes nothing, and reports no reset.
-- This one still names Gemini 3.5 Flash on purpose: retired in place by the
-- Gemini cutover, it would be refused as model_disabled if the catalog were
-- read first, so not_entitled proves the entitlement comes first.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000002'),
  $q$SELECT reason || ':' || reasoning_reset::text FROM public.set_current_user_ai_model('google/gemini-3.5-flash')$q$),
  'not_entitled:false', 'a Free user is still refused, before the catalog is consulted');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000002'), 'NO_ROW',
  'the refused Free user wrote nothing');
-- AI-MULTI-PROVIDER-001E seeded anthropic/claude-sonnet-5, which this
-- assertion previously used as its example of an absent id. The claim is
-- unchanged — an id the catalog does not hold is refused as `unknown_model` —
-- so only the example moved to one that really is absent. The setter's refusal
-- of the now-seeded, non-selectable Sonnet row is asserted in suite 018.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000001'),
  $q$SELECT reason || ':' || reasoning_reset::text FROM public.set_current_user_ai_model('anthropic/claude-not-a-real-model')$q$),
  'unknown_model:false', 'an unseeded future model is refused as unknown');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000001'),
  'openai/gpt-6.2-sol:high', 'a refused model switch left the saved pair untouched');
-- C saves Gemini Hydrogen, where this saved the retired Gemini 3.6 Flash.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$SELECT reason || ':' || reasoning_reset::text FROM public.set_current_user_ai_model('google/gemini-4-hydrogen')$q$),
  'ok:false', 'a user with no prior row gets no reset report');

-- ════════════════════════════════════════════════════════════════════════════
-- 6. set_current_user_ai_reasoning — business rules
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000001'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('ultra')$q$),
  'invalid_reasoning_level', 'a non-canonical level is refused first');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000001'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('automatic')$q$),
  'invalid_reasoning_level', '"automatic" is not a level — returning to it is the clear RPC');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000001'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning(NULL)$q$),
  'invalid_reasoning_level', 'a NULL level is refused');
-- Entitlement before model: the Free user has no saved model either, and still
-- hears about entitlement, so the shape of the failure discloses nothing else.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000002'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('high')$q$),
  'not_entitled', 'entitlement is checked before any model-specific rejection');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000004'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('high')$q$),
  'inactive_entitlement', 'a canceled plan is refused even with the capability flag set');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000005'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('high')$q$),
  'missing_entitlement', 'no entitlement row fails closed');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000006'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('high')$q$),
  'model_required', 'manual reasoning requires a saved named model');

-- C's saved model is Gemini Hydrogen (it was Gemini 3.6 Flash until the Gemini
-- cutover retired that row). Each toggle below closes or disables it for one
-- call and restores the value it holds, which is true.
UPDATE public.ai_model_catalog SET reasoning_selectable = false WHERE id = 'google/gemini-4-hydrogen';
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('high')$q$),
  'reasoning_not_selectable', 'a model closed to new reasoning choices refuses one');
UPDATE public.ai_model_catalog SET reasoning_selectable = true WHERE id = 'google/gemini-4-hydrogen';

-- Hydrogen lists xhigh, which this case named while it ran on 3.6 Flash, so
-- it now names minimal: a canonical level Hydrogen does not list, and one
-- Google documents Hydrogen rejects.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('minimal')$q$),
  'reasoning_level_not_supported', 'a canonical level the model does not list is refused');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('off')$q$),
  'reasoning_level_not_supported', 'another provider''s level is refused for a Gemini model');

UPDATE public.ai_model_catalog SET enabled = false WHERE id = 'google/gemini-4-hydrogen';
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$SELECT reason FROM public.set_current_user_ai_reasoning('low')$q$),
  'model_disabled', 'a retired saved model accepts no reasoning choice');
UPDATE public.ai_model_catalog SET enabled = true WHERE id = 'google/gemini-4-hydrogen';

SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$SELECT reason || ':' || preferred_model_id || ':' || preferred_reasoning_level
       FROM public.set_current_user_ai_reasoning('low')$q$),
  'ok:google/gemini-4-hydrogen:low', 'a valid level is saved and confirmed with its model');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000003'),
  'google/gemini-4-hydrogen:low', 'only the reasoning column moved — the saved model did not');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000001'),
  'openai/gpt-6.2-sol:high', 'another user''s row was untouched by that write');

-- ── Shape and privileges ─────────────────────────────────────────────────────
-- Who may EXECUTE the reasoning setter — authenticated and its owner, nobody
-- else — is owned by suite 019, which asserts it as an allowlist. The clear
-- RPC's allowlist stays here, with the rest of its contract.
SELECT is(
  (SELECT count(*)::int FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = 'public.clear_current_user_ai_reasoning()'::regprocedure
      AND a.privilege_type = 'EXECUTE'
      AND a.grantee NOT IN (p.proowner, to_regrole('authenticated')::oid)),
  0, 'clear_current_user_ai_reasoning is executable by its owner and authenticated only');
SELECT set_eq(
  $$SELECT unnest(p.proargnames) FROM pg_proc p
     WHERE p.oid = 'public.set_current_user_ai_reasoning(text)'::regprocedure$$,
  ARRAY['p_reasoning_level','saved','reason','preferred_model_id','preferred_reasoning_level','updated_at'],
  'the reasoning setter takes a level and no user id, and returns no secret');
-- C50: pg_temp explicitly last (owned by suite 021); pinned exactly.
SELECT ok((SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=public, pg_temp']
             FROM pg_proc p WHERE p.oid = 'public.set_current_user_ai_reasoning(text)'::regprocedure),
  'set_current_user_ai_reasoning is SECURITY DEFINER with a pinned search_path (public, pg_temp)');

-- ════════════════════════════════════════════════════════════════════════════
-- 7. clear_current_user_ai_reasoning — granted, entitlement-free, idempotent
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(pg_temp.errcode_as('authenticated', '',
  $q$SELECT * FROM public.clear_current_user_ai_reasoning()$q$),
  'P0001', 'clearing reasoning requires an authenticated caller');
SELECT ok(has_function_privilege('authenticated',
    'public.clear_current_user_ai_reasoning()', 'EXECUTE'),
  'authenticated holds EXECUTE on clear_current_user_ai_reasoning');
SELECT ok(NOT has_function_privilege('anon',
    'public.clear_current_user_ai_reasoning()', 'EXECUTE'),
  'anon cannot execute clear_current_user_ai_reasoning');
SELECT ok(NOT has_function_privilege('service_role',
    'public.clear_current_user_ai_reasoning()', 'EXECUTE'),
  'service_role is not widened onto clear_current_user_ai_reasoning');
SELECT is((SELECT p.pronargs::int FROM pg_proc p
            WHERE p.oid = 'public.clear_current_user_ai_reasoning()'::regprocedure),
  0, 'the clear RPC takes no argument at all — cross-user clearing is unexpressible');

SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$SELECT reason FROM public.clear_current_user_ai_reasoning()$q$),
  'ok', 'a caller with a manual level clears it');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000003'),
  'google/gemini-4-hydrogen:AUTOMATIC', 'the level is NULL and the saved model survives');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$SELECT reason FROM public.clear_current_user_ai_reasoning()$q$),
  'no_reasoning_preference', 'clearing again is an idempotent no-op');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000002'),
  $q$SELECT reason FROM public.clear_current_user_ai_reasoning()$q$),
  'no_reasoning_preference', 'a caller with no row at all gets the same idempotent answer');

-- A downgraded account holding a manual level must be able to leave it. The
-- level it holds is on Gemini Hydrogen, a model it could have chosen while
-- entitled, where this held Gemini 3.5 Flash until the Gemini cutover
-- (20261224231518) retired that row.
INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level)
VALUES ('e3000000-0000-0000-0000-000000000004', 'google/gemini-4-hydrogen', 'low');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000004'),
  $q$SELECT reason FROM public.clear_current_user_ai_reasoning()$q$),
  'ok', 'no entitlement is required to return to Automatic');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000004'),
  'google/gemini-4-hydrogen:AUTOMATIC', 'the downgraded account is now on Automatic, model kept');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000001'),
  'openai/gpt-6.2-sol:high', 'nobody else''s level was cleared');

-- ════════════════════════════════════════════════════════════════════════════
-- 8. Clearing the MODEL also returns reasoning to Automatic
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000001'),
  $q$SELECT reason FROM public.clear_current_user_ai_model()$q$),
  'ok', 'returning to PaperLume default succeeds');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000001'), 'NO_ROW',
  'the row that held the manual level is gone — default model AND Automatic reasoning');

-- ════════════════════════════════════════════════════════════════════════════
-- 9. The Data API posture is exactly what 001A left it
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$UPDATE public.user_ai_preferences SET preferred_reasoning_level = 'high'
      WHERE user_id = 'e3000000-0000-0000-0000-000000000003'$q$),
  '42501', 'a client cannot write its own reasoning level directly, bypassing the RPC');
-- Gemini Hydrogen, an open model, with a level it does not list — the pairing
-- this case had with Gemini 3.5 Flash before the Gemini cutover retired it.
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000006'),
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level)
     VALUES ('e3000000-0000-0000-0000-000000000006','google/gemini-4-hydrogen','max')$q$),
  '42501', 'a client cannot insert a preference row carrying a reasoning level');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$DELETE FROM public.user_ai_preferences
      WHERE user_id = 'e3000000-0000-0000-0000-000000000003'$q$),
  '42501', 'a client cannot delete its preference row directly');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$SELECT COALESCE(preferred_reasoning_level, 'AUTOMATIC') FROM public.user_ai_preferences
      WHERE user_id = 'e3000000-0000-0000-0000-000000000003'$q$),
  'AUTOMATIC', 'a caller can still read its own row, reasoning column included');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$SELECT count(*)::text FROM public.user_ai_preferences
      WHERE user_id = 'e3000000-0000-0000-0000-000000000004'$q$),
  '0', 'a caller cannot read another user''s reasoning preference');
SELECT is(pg_temp.errcode_as('anon', '',
  $q$SELECT preferred_reasoning_level FROM public.user_ai_preferences$q$),
  '42501', 'anon cannot read the preference table');
SELECT ok(NOT has_table_privilege('service_role', 'public.user_ai_preferences',
                                  'SELECT, INSERT, UPDATE, DELETE'),
  'service_role is not widened onto user_ai_preferences');
-- Gemini Hydrogen, where this read Gemini 3.7 Flash: the Gemini cutover
-- (20261224231518) closed 3.7's control when it retired the row. Hydrogen also
-- lists no minimal and runs Automatic at Analyze low / Suggest medium; it adds
-- xhigh, and its control is open.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000002'),
  $q$SELECT array_to_string(reasoning_levels, ',') || '|' || auto_analyze_reasoning_level
            || '|' || auto_suggest_reasoning_level || '|' || reasoning_selectable::text
       FROM public.ai_model_catalog WHERE id = 'google/gemini-4-hydrogen'$q$),
  'low,medium,high,xhigh|low|medium|true', 'any signed-in user can read a model''s reasoning metadata');
-- Gemini Hydrogen, whose control is open, so this write would close it; it
-- named Gemini 3.5 Flash, whose control the Gemini cutover has since closed.
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000003'),
  $q$UPDATE public.ai_model_catalog SET reasoning_selectable = false
      WHERE id = 'google/gemini-4-hydrogen'$q$),
  '42501', 'a client cannot open or close a model''s reasoning control itself');
SELECT is(pg_temp.errcode_as('anon', '',
  $q$SELECT reasoning_levels FROM public.ai_model_catalog$q$),
  '42501', 'anon cannot read the catalog');

-- ════════════════════════════════════════════════════════════════════════════
-- 10. Serialization and write truthfulness
-- ════════════════════════════════════════════════════════════════════════════
--
-- One connection cannot interleave two transactions, so the races the row
-- locks exist for are proven with real concurrent sessions by the
-- preference-lock probe in `scripts/e2e-local.mjs db-tests`. The two source
-- checks below complement that probe; they do not replace it. What a single
-- connection CAN prove is the fail-closed half: a final write that lands on no
-- row raises rather than answering saved = true, and the model setter's
-- first-row path is bounded.
--
-- Nothing but a BEFORE trigger can make a write miss a row the function has
-- just found and locked, so one is attached for a single fixture user and
-- dropped again. It rolls back with the suite.

SELECT ok((SELECT regexp_instr(d,
             'SELECT p\.preferred_reasoning_level INTO v_saved_reasoning\s+'
             'FROM public\.user_ai_preferences p\s+WHERE p\.user_id = v_uid\s+FOR UPDATE;')
           BETWEEN 1 AND regexp_instr(d, 'UPDATE public\.user_ai_preferences AS p') - 1
             FROM pg_get_functiondef('public.set_current_user_ai_model(text)'::regprocedure) AS d),
  'set_current_user_ai_model reads the saved level FOR UPDATE before it writes the row');
SELECT ok((SELECT regexp_instr(d,
             'SELECT \* INTO v_preference\s+FROM public\.user_ai_preferences\s+'
             'WHERE user_id = v_uid\s+FOR UPDATE;')
           BETWEEN 1 AND regexp_instr(d, 'SELECT \* INTO v_model\s+FROM public\.ai_model_catalog') - 1
             FROM pg_get_functiondef('public.set_current_user_ai_reasoning(text)'::regprocedure) AS d),
  'set_current_user_ai_reasoning locks the preference row BEFORE it reads the model that row names');

-- Each write below must pass every check to reach the row the trigger
-- suppresses, and since the Gemini cutover (20261224231518) retired the Flash
-- rows and Gemini Helium, only an open model does. Where these named Gemini
-- 3.5, 3.8 and 3.6 Flash, the fixture now holds Gemini Hydrogen, the
-- suppressed model write names Claude Sonnet 5.6 — so a write that landed
-- would show in the saved pair — and the first-row saves name Gemini Hydrogen.
INSERT INTO auth.users (id, email)
VALUES ('e3000000-0000-0000-0000-000000000007','r016-locked@paperlume.test');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id = 'e3000000-0000-0000-0000-000000000007';
INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level)
VALUES ('e3000000-0000-0000-0000-000000000007', 'google/gemini-4-hydrogen', 'low');

CREATE FUNCTION public._r016_suppress_row() RETURNS trigger
LANGUAGE plpgsql AS $trg$
BEGIN
  RETURN NULL;
END;
$trg$;

CREATE TRIGGER _r016_suppress_update
  BEFORE UPDATE ON public.user_ai_preferences
  FOR EACH ROW WHEN (OLD.user_id = 'e3000000-0000-0000-0000-000000000007'::uuid)
  EXECUTE FUNCTION public._r016_suppress_row();

SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000007'),
  $q$SELECT * FROM public.set_current_user_ai_reasoning('high')$q$),
  'XX000', 'a reasoning write that lands on no row raises instead of answering saved = true');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000007'),
  $q$SELECT * FROM public.set_current_user_ai_model('anthropic/claude-sonnet-5-6')$q$),
  'XX000', 'a model write that lands on no row raises instead of answering saved = true');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000007'), 'google/gemini-4-hydrogen:low',
  'neither refused write changed the saved pair');

DROP TRIGGER _r016_suppress_update ON public.user_ai_preferences;

-- The first-row path: a row that can never be created must end in a bounded,
-- retryable failure — not an endless loop, and not a success.
DELETE FROM public.user_ai_preferences WHERE user_id = 'e3000000-0000-0000-0000-000000000007';
CREATE TRIGGER _r016_suppress_insert
  BEFORE INSERT ON public.user_ai_preferences
  FOR EACH ROW WHEN (NEW.user_id = 'e3000000-0000-0000-0000-000000000007'::uuid)
  EXECUTE FUNCTION public._r016_suppress_row();

SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000007'),
  $q$SELECT * FROM public.set_current_user_ai_model('google/gemini-4-hydrogen')$q$),
  '40001', 'a first save whose row never appears fails closed after a bounded number of passes');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000007'), 'NO_ROW',
  'and it left no row behind');

DROP TRIGGER _r016_suppress_insert ON public.user_ai_preferences;

SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3000000-0000-0000-0000-000000000007'),
  $q$SELECT reason || ':' || reasoning_reset::text FROM public.set_current_user_ai_model('google/gemini-4-hydrogen')$q$),
  'ok:false', 'without the suppressing trigger the same first save succeeds');
SELECT is(pg_temp.pair('e3000000-0000-0000-0000-000000000007'), 'google/gemini-4-hydrogen:AUTOMATIC',
  'a first save creates the row on Automatic reasoning');

SELECT * FROM finish();
ROLLBACK;
