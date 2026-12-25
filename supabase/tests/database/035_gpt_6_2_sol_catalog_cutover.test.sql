-- AI-MODEL-CATALOG-REFRESH-002D suite 035: the GPT-6.2 Sol cutover.
--
-- Owns the database half of 20261220215316, which, holding EXCLUSIVE locks on
-- `user_ai_preferences` and then `ai_model_catalog`, in one transaction:
--
--   * moved every saved `openai/gpt-6.1-sol` preference onto
--     `openai/gpt-6.2-sol`, keeping its owner, its created_at and its saved
--     reasoning level — Automatic stays Automatic;
--   * DELETED the GPT-6.1 Sol row once no preference named it;
--   * opened GPT-6.2 Sol, selectable and open to manual reasoning, at 70: the
--     position GPT-6.1 Sol held.
--
-- ## Where the boundary with the older suites is
--
--   * 012 owns the catalog as a list, 016 the vocabulary, 019 manual reasoning;
--   * 028 and 029 own what the 001 refresh left — now naming GPT-6.2 Sol
--     wherever Phase D left GPT-6.1 Sol;
--   * 034 owns what the GPT-6.2 Sol row IS;
--   * 035 — this suite — owns the cutover: GPT-6.1 Sol's retirement, the shape
--     a moved preference is left in and what the setters do with it next, the
--     foreign key and triggers the cutover relied on, and that telemetry for
--     both models stays attributed to its own price record.
--
-- The PREFERENCE MIGRATION itself, the refusal controls and the concurrent
-- setters cannot be asserted here: by the time any suite runs, the cutover has
-- already replayed against an empty database. `runGpt62CutoverLane` in
-- `scripts/e2e-local.mjs` proves them on a populated database through the real
-- CLI and then runs the copy of this file frozen in
-- `supabase/tests/catalog_checkpoints/20261220215316/` on that database — so
-- nothing here may assume an empty table.
--
-- ANTHROPIC-MODEL-UPGRADE-001B (20261223191923) later staged Claude Sonnet 5.6
-- and Claude Opus 5.6 at 80 and 90, neither selectable nor open to manual
-- reasoning (suite 036). ANTHROPIC-MODEL-UPGRADE-001D (20261224120807) then
-- opened both at 50 and 60, retired the two Claude 5.5 rows in place at 150 and
-- 160, and added a preference guard trigger (§3). Where §1 counts the whole
-- catalog it sets the two 5.6 rows aside by their exact ids, so any OTHER extra
-- row still fails; its lists and positions name them where they now stand. The
-- copy frozen in `supabase/tests/catalog_checkpoints/20261223191923/` asserts
-- the catalog as 001B left it, and `runClaude56StagingLane` runs it at exactly
-- that migration.
--
-- GEMINI-MODEL-UPGRADE-001A then staged Gemini Helium and Gemini Hydrogen
-- (20261224230609). GEMINI-HYDROGEN-ONLY-001D replaced 001A's two-model
-- cutover, which never ran anywhere persistent, under the same version
-- 20261224231518. That Gemini cutover opens only Gemini Hydrogen, at 10, where
-- Gemini 3.5 Flash stood, and retires the four Flash rows in place at 110 to
-- 140 and Gemini Helium at 170 (suite 039). §1 sets Helium and Hydrogen aside
-- by their exact ids where it counts the whole catalog, asserts the Flash rows
-- retired, names Hydrogen first in its lists and ends its positions with
-- Helium's 170. §4's switch to a row that does not list max moved from the
-- retired Gemini 3.7 Flash to Gemini Hydrogen.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials; no provider request of any kind. pgTAP
-- is created inside the transaction and rolled back with it.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- Same shape as 011/012/016/018/019/028/029/034.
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

-- A write and then the pair it left behind, as two STATEMENTS: `pair` is STABLE,
-- so inside the same query as the write it would report the pre-write snapshot.
CREATE FUNCTION pg_temp.step_level(p_uid text, p_level text) RETURNS text
LANGUAGE plpgsql AS $hlp$
DECLARE v_result text;
BEGIN
  v_result := pg_temp.set_level(p_uid, p_level);
  RETURN v_result || '>' || pg_temp.pair(p_uid::uuid);
END;
$hlp$;

-- The model setter's answer as `reason:reasoning_reset`, then the pair.
CREATE FUNCTION pg_temp.step_model(p_uid text, p_model text) RETURNS text
LANGUAGE plpgsql AS $hlp$
DECLARE v_result text;
BEGIN
  v_result := pg_temp.scalar_as('authenticated', pg_temp.claims(p_uid),
    format('SELECT reason || '':'' || reasoning_reset::text FROM public.set_current_user_ai_model(%L)', p_model));
  RETURN v_result || '>' || pg_temp.pair(p_uid::uuid);
END;
$hlp$;

-- Call the reasoning setter once per level, in order: `level=reason>pair`.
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

-- The expected strings are written out from the provider vocabulary, never
-- derived from the catalog, which is the thing under test.
CREATE FUNCTION pg_temp.all_ok(p_model text, p_levels text[]) RETURNS text
LANGUAGE sql IMMUTABLE AS $hlp$
  SELECT string_agg(l || '=ok>' || p_model || ':' || l, ',' ORDER BY o)
  FROM unnest(p_levels) WITH ORDINALITY AS t(l, o);
$hlp$;

CREATE FUNCTION pg_temp.all_refused(p_model text, p_kept text, p_levels text[]) RETURNS text
LANGUAGE sql IMMUTABLE AS $hlp$
  SELECT string_agg(l || '=reasoning_level_not_supported>' || p_model || ':' || p_kept, ',' ORDER BY o)
  FROM unnest(p_levels) WITH ORDINALITY AS t(l, o);
$hlp$;

SELECT plan(45);

-- ════════════════════════════════════════════════════════════════════════════
-- 1. The catalog the cutover left — asserted before any fixture exists
-- ════════════════════════════════════════════════════════════════════════════

SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id NOT IN ('anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6',
                             'google/gemini-helium','google/gemini-4-hydrogen')), 7,
  'the catalog holds exactly seven rows besides the two Claude 5.6 rows and the two new Gemini rows');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = ('openai/gpt-6.2-sol','openai','gpt-6.2-sol','GPT-6.2 Sol',
           true,true,70,ARRAY['low','medium','high','xhigh','max'],'low','medium',true)),
  1, 'GPT-6.2 Sol is open at 70 with the identity and reasoning metadata 002A staged');
-- By id, by wire model and by label: a row carrying the retired wire model under
-- a new id would still route the retired model.
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id = 'openai/gpt-6.1-sol'
               OR (provider, provider_model) = ('openai','gpt-6.1-sol')
               OR display_name = 'GPT-6.1 Sol'),
  0, 'GPT-6.1 Sol is gone by id, by wire model and by label');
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
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE enabled AND selectable),
  ARRAY['google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol'],
  'the offered list is the four, GPT-6.2 Sol last where GPT-6.1 Sol was, Claude 5.6 where Claude 5.5 was and Gemini Hydrogen where Gemini 3.5 Flash was');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE reasoning_selectable),
  ARRAY['google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol'],
  'manual reasoning is open on the same four');
SELECT is(
  (SELECT array_agg(sort_order ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY[10,50,60,70,110,120,130,140,150,160,170],
  'positions are 10, then 50 through 70, then the retired Gemini Flash rows at 110 through 140, the retired Claude 5.5 pair at 150 and 160 and the retired Gemini Helium at 170');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. No saved choice names the retired model, and none can
-- ════════════════════════════════════════════════════════════════════════════
--
-- Both are stated over the WHOLE table, so on the populated lane they cover
-- every preference the cutover moved, not only this suite's fixtures.

SELECT is((SELECT count(*)::int FROM public.user_ai_preferences
            WHERE preferred_model_id = 'openai/gpt-6.1-sol'),
  0, 'no saved preference names GPT-6.1 Sol');
SELECT is(
  (SELECT count(*)::int FROM public.user_ai_preferences p
    WHERE NOT EXISTS (
      SELECT 1 FROM public.ai_model_catalog c
       WHERE c.id = p.preferred_model_id
         AND (p.preferred_reasoning_level IS NULL
              OR p.preferred_reasoning_level = ANY (c.reasoning_levels)))),
  0, 'every saved preference names a catalog row and a level that row lists');

-- Fixtures. 01 entitled, 02 unentitled, 03 entitled but inactive; 04–09 hold a
-- preference in each of the six shapes the cutover leaves a GPT-6.1 Sol
-- preference in.
INSERT INTO auth.users (id, email) VALUES
  ('e3500000-0000-0000-0000-000000000001','suite035-entitled@paperlume.test'),
  ('e3500000-0000-0000-0000-000000000002','suite035-unentitled@paperlume.test'),
  ('e3500000-0000-0000-0000-000000000003','suite035-inactive@paperlume.test'),
  ('e3500000-0000-0000-0000-000000000004','suite035-moved-automatic@paperlume.test'),
  ('e3500000-0000-0000-0000-000000000005','suite035-moved-low@paperlume.test'),
  ('e3500000-0000-0000-0000-000000000006','suite035-moved-medium@paperlume.test'),
  ('e3500000-0000-0000-0000-000000000007','suite035-moved-high@paperlume.test'),
  ('e3500000-0000-0000-0000-000000000008','suite035-moved-xhigh@paperlume.test'),
  ('e3500000-0000-0000-0000-000000000009','suite035-moved-max@paperlume.test');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id IN ('e3500000-0000-0000-0000-000000000001',
                   'e3500000-0000-0000-0000-000000000004','e3500000-0000-0000-0000-000000000005',
                   'e3500000-0000-0000-0000-000000000006','e3500000-0000-0000-0000-000000000007',
                   'e3500000-0000-0000-0000-000000000008','e3500000-0000-0000-0000-000000000009');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'past_due', ai_model_selection_enabled = true
 WHERE user_id = 'e3500000-0000-0000-0000-000000000003';

-- The foreign key, not a soft check, is what keeps the retired id out.
SELECT throws_ok(
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
     VALUES ('e3500000-0000-0000-0000-000000000002','openai/gpt-6.1-sol')$q$,
  '23503', NULL,
  'the foreign key refuses a preference naming GPT-6.1 Sol');
-- `unknown_model`, not `model_disabled` or `model_not_selectable`: the row is
-- gone, so the setter's catalog lookup finds nothing.
SELECT is(pg_temp.set_model('e3500000-0000-0000-0000-000000000001','openai/gpt-6.1-sol'),
  'unknown_model', 'the setter refuses GPT-6.1 Sol as a model that does not exist');
SELECT is(pg_temp.pair('e3500000-0000-0000-0000-000000000001'::uuid),
  'NO_ROW', 'and saved nothing for the caller');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3500000-0000-0000-0000-000000000001'),
  $q$INSERT INTO public.ai_model_catalog (id, provider, provider_model, display_name)
     VALUES ('openai/gpt-6.1-sol','openai','gpt-6.1-sol','GPT-6.1 Sol')$q$),
  '42501', 'a signed-in user cannot re-create the retired row');
SELECT is(pg_temp.errcode_as('service_role', '',
  $q$INSERT INTO public.ai_model_catalog (id, provider, provider_model, display_name)
     VALUES ('openai/gpt-6.1-sol','openai','gpt-6.1-sol','GPT-6.1 Sol')$q$),
  '42501', 'nor can the service role an Edge Function holds');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. The foreign key and triggers the cutover relied on are intact
-- ════════════════════════════════════════════════════════════════════════════
--
-- The cutover checked both before writing: NO ACTION is why its DELETE could not
-- discard a saved choice, and the updated_at triggers are the only thing allowed
-- to move a timestamp on a moved row. 001D added a third trigger, the preference
-- guard (C62): BEFORE INSERT OR UPDATE OF preferred_model_id, it writes nothing
-- and refuses a signed-in user's write naming a model that is not both enabled
-- and selectable.

SELECT is(
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint
    WHERE conrelid = 'public.user_ai_preferences'::regclass
      AND conname = 'user_ai_preferences_preferred_model_id_fkey'),
  'FOREIGN KEY (preferred_model_id) REFERENCES ai_model_catalog(id)',
  'the preference foreign key still has no ON DELETE or ON UPDATE action');
SELECT is(
  (SELECT condeferrable::text || '/' || convalidated::text FROM pg_constraint
    WHERE conrelid = 'public.user_ai_preferences'::regclass
      AND conname = 'user_ai_preferences_preferred_model_id_fkey'),
  'false/true', 'and is still checked immediately and validated');
SELECT is(
  (SELECT string_agg(c.relname || ':' || t.tgname || ':' || t.tgenabled::text || ':' || t.tgtype::text
                     || ':' || t.tgfoid::regprocedure::text, ',' ORDER BY c.relname, t.tgname)
     FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE NOT t.tgisinternal
      AND t.tgrelid IN ('public.ai_model_catalog'::regclass, 'public.user_ai_preferences'::regclass)),
  'ai_model_catalog:update_ai_model_catalog_updated_at:O:19:update_updated_at_column(),'
    'user_ai_preferences:update_user_ai_preferences_updated_at:O:19:update_updated_at_column(),'
    'user_ai_preferences:user_ai_preferences_require_selectable_model:O:23:user_ai_preferences_require_selectable_model()',
  'the two tables carry exactly their enabled BEFORE UPDATE updated_at triggers and the enabled 001D preference guard');

-- ════════════════════════════════════════════════════════════════════════════
-- 4. A moved preference, in each of its six shapes
-- ════════════════════════════════════════════════════════════════════════════
--
-- Written by the table owner, as the migration writes them: GPT-6.2 Sol with the
-- level the GPT-6.1 Sol preference held, NULL meaning Automatic.

INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level) VALUES
  ('e3500000-0000-0000-0000-000000000004','openai/gpt-6.2-sol',NULL),
  ('e3500000-0000-0000-0000-000000000005','openai/gpt-6.2-sol','low'),
  ('e3500000-0000-0000-0000-000000000006','openai/gpt-6.2-sol','medium'),
  ('e3500000-0000-0000-0000-000000000007','openai/gpt-6.2-sol','high'),
  ('e3500000-0000-0000-0000-000000000008','openai/gpt-6.2-sol','xhigh'),
  ('e3500000-0000-0000-0000-000000000009','openai/gpt-6.2-sol','max');

-- The join the runtime resolver performs, with its `enabled` requirement:
-- Automatic resolves to the row's own per-operation levels, a manual level to
-- itself.
SELECT is(
  (SELECT array_agg(c.provider || '/' || c.provider_model || '@'
                      || COALESCE(p.preferred_reasoning_level,
                                  'automatic(' || c.auto_analyze_reasoning_level || '/'
                                    || c.auto_suggest_reasoning_level || ')')
                    ORDER BY p.user_id)
     FROM public.user_ai_preferences p
     JOIN public.ai_model_catalog c ON c.id = p.preferred_model_id
    WHERE p.user_id IN ('e3500000-0000-0000-0000-000000000004','e3500000-0000-0000-0000-000000000005',
                        'e3500000-0000-0000-0000-000000000006','e3500000-0000-0000-0000-000000000007',
                        'e3500000-0000-0000-0000-000000000008','e3500000-0000-0000-0000-000000000009')
      AND c.enabled),
  ARRAY['openai/gpt-6.2-sol@automatic(low/medium)','openai/gpt-6.2-sol@low','openai/gpt-6.2-sol@medium',
        'openai/gpt-6.2-sol@high','openai/gpt-6.2-sol@xhigh','openai/gpt-6.2-sol@max'],
  'each of the six moved shapes resolves to gpt-6.2-sol at its own saved level');

-- What a user can then do with one, through the setters.
SELECT is(pg_temp.step_level('e3500000-0000-0000-0000-000000000004','xhigh'),
  'ok>openai/gpt-6.2-sol:xhigh',
  'a moved Automatic preference can take a manual level now that GPT-6.2 Sol is open');
SELECT is(pg_temp.sweep('e3500000-0000-0000-0000-000000000005', ARRAY['off','none','minimal']),
  pg_temp.all_refused('openai/gpt-6.2-sol', 'low', ARRAY['off','none','minimal']),
  'a moved preference refuses off, none and minimal and keeps its saved low');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3500000-0000-0000-0000-000000000006'),
  $q$SELECT reason FROM public.clear_current_user_ai_reasoning()$q$),
  'ok', 'a moved manual level can be returned to Automatic');
SELECT is(pg_temp.pair('e3500000-0000-0000-0000-000000000006'::uuid),
  'openai/gpt-6.2-sol:AUTOMATIC', 'keeping GPT-6.2 Sol as the saved model');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3500000-0000-0000-0000-000000000007'),
  $q$SELECT cleared::text FROM public.clear_current_user_ai_model()$q$),
  'true', 'a moved preference can be cleared entirely');
SELECT is(pg_temp.pair('e3500000-0000-0000-0000-000000000007'::uuid),
  'NO_ROW', 'which returns the account to the system default');
-- The reset rule is the setter's, unchanged: a switch keeps the level only when
-- the new row lists it.
SELECT is(pg_temp.step_model('e3500000-0000-0000-0000-000000000008','anthropic/claude-opus-5-6'),
  'ok:false>anthropic/claude-opus-5-6:xhigh',
  'a moved xhigh preference keeps xhigh on a switch to Opus 5.6, which lists it');
-- Moved from Gemini 3.7 Flash, retired in place, to Gemini Hydrogen: an open
-- Google row that, like it, does not list max.
SELECT is(pg_temp.step_model('e3500000-0000-0000-0000-000000000009','google/gemini-4-hydrogen'),
  'ok:true>google/gemini-4-hydrogen:AUTOMATIC',
  'a moved max preference is reset to Automatic on a switch to Gemini Hydrogen, which does not list max');

-- ════════════════════════════════════════════════════════════════════════════
-- 5. A fresh choice after the cutover
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(pg_temp.set_model('e3500000-0000-0000-0000-000000000001','openai/gpt-6.2-sol'),
  'ok', 'an entitled caller can choose GPT-6.2 Sol');
SELECT is(pg_temp.pair('e3500000-0000-0000-0000-000000000001'::uuid),
  'openai/gpt-6.2-sol:AUTOMATIC', 'and starts on Automatic');
SELECT is(pg_temp.sweep('e3500000-0000-0000-0000-000000000001', ARRAY['low','medium','high','xhigh','max']),
  pg_temp.all_ok('openai/gpt-6.2-sol', ARRAY['low','medium','high','xhigh','max']),
  'GPT-6.2 Sol accepts low, medium, high, xhigh and max');
SELECT is(pg_temp.sweep('e3500000-0000-0000-0000-000000000001', ARRAY['off','none','minimal']),
  pg_temp.all_refused('openai/gpt-6.2-sol', 'max', ARRAY['off','none','minimal']),
  'and refuses off, none and minimal as unsupported, keeping max');
SELECT is(pg_temp.set_model('e3500000-0000-0000-0000-000000000002','openai/gpt-6.2-sol'),
  'not_entitled', 'an unentitled caller is still refused at the entitlement gate');
SELECT is(pg_temp.set_model('e3500000-0000-0000-0000-000000000003','openai/gpt-6.2-sol'),
  'inactive_entitlement', 'an entitled caller whose plan is not active is still refused');
SELECT is(pg_temp.pair('e3500000-0000-0000-0000-000000000002'::uuid) || ' '
          || pg_temp.pair('e3500000-0000-0000-0000-000000000003'::uuid),
  'NO_ROW NO_ROW', 'neither refusal created a preference');

-- ════════════════════════════════════════════════════════════════════════════
-- 6. Telemetry for both models stays attributed to its own price record
-- ════════════════════════════════════════════════════════════════════════════
--
-- Telemetry has no foreign key to the catalog, by design: an event records which
-- model actually served a request, and that stays true after the model retires.
-- Both rows mirror what `buildAiProviderUsageEvent` produces for 1,000 input and
-- 200 output tokens against the shipped 2026-09-30 and 2026-12-16 records.

SELECT is((SELECT count(*)::int FROM pg_constraint
            WHERE conrelid = 'public.ai_provider_usage_events'::regclass
              AND contype = 'f'
              AND confrelid = 'public.ai_model_catalog'::regclass),
  0, 'telemetry has no foreign key to the catalog, so the retirement cannot erase history');

INSERT INTO public.ai_provider_usage_events
  (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
   model_selection_source, reasoning_source, resolved_reasoning_level,
   provider_outcome, provider_http_status, provider_attempts, operation_outcome,
   usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
   output_tokens, reasoning_output_tokens, provider_total_tokens, has_unmodeled_usage,
   cost_status, list_price_estimate_usd, price_record_id, input_usd_per_mtok,
   cached_input_usd_per_mtok, cache_write_input_usd_per_mtok, output_usd_per_mtok)
VALUES
  ('2026-12-19T12:00:00Z','e3500000-0000-0000-0000-000000000001',1,'analyze','openai','gpt-6.1-sol',
   'user_preference','manual','high','completed',NULL,1,'succeeded',
   'reported',1000,0,0,200,50,1200,false,
   'estimated',0.004000000000000,'openai/gpt-6.1-sol@2026-09-30',2.00,0.10,2.50,10.00),
  ('2026-12-21T12:00:00Z','e3500000-0000-0000-0000-000000000001',1,'suggest','openai','gpt-6.2-sol',
   'user_preference','automatic','medium','completed',NULL,1,'succeeded',
   'reported',1000,0,0,200,50,1200,false,
   'estimated',0.004000000000000,'openai/gpt-6.2-sol@2026-12-16',2.00,0.10,2.50,10.00);
SELECT is(
  (SELECT array_agg(provider || '/' || provider_model || '=' || price_record_id ORDER BY price_record_id)
     FROM public.ai_provider_usage_events WHERE user_id = 'e3500000-0000-0000-0000-000000000001'),
  ARRAY['openai/gpt-6.1-sol=openai/gpt-6.1-sol@2026-09-30',
        'openai/gpt-6.2-sol=openai/gpt-6.2-sol@2026-12-16'],
  'an event for the retired model and one for its successor each keep their own record');
SELECT throws_ok(
  $q$UPDATE public.ai_provider_usage_events SET price_record_id = 'openai/gpt-6.2-sol@2026-12-16'
      WHERE user_id = 'e3500000-0000-0000-0000-000000000001' AND provider_model = 'gpt-6.1-sol'$q$,
  '23514', 'new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_record_matches_model"',
  'a GPT-6.1 Sol event cannot be re-attributed to the GPT-6.2 Sol record, although the rates are identical');

-- ════════════════════════════════════════════════════════════════════════════
-- 7. The client posture opening the model relied on
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(pg_temp.errcode_as('anon','',
  $q$SELECT count(*) FROM public.ai_model_catalog$q$),
  '42501', 'anon still cannot reach the catalog at all');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3500000-0000-0000-0000-000000000001'),
  $q$UPDATE public.ai_model_catalog SET selectable = false WHERE id = 'openai/gpt-6.2-sol'$q$),
  '42501', 'a signed-in user cannot close GPT-6.2 Sol by writing the catalog');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3500000-0000-0000-0000-000000000001'),
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'openai/gpt-6.1-sol'
      WHERE user_id = 'e3500000-0000-0000-0000-000000000001'$q$),
  '42501', 'nor point their own preference back at GPT-6.1 Sol by writing the table');
SELECT is(
  (SELECT string_agg(relname || ':' || relrowsecurity || ':' || relforcerowsecurity, ',' ORDER BY relname)
     FROM pg_class WHERE relnamespace = 'public'::regnamespace
      AND relname IN ('ai_model_catalog','user_ai_preferences')),
  'ai_model_catalog:true:true,user_ai_preferences:true:true',
  'row-level security is still enabled and forced on both tables');
SELECT is(
  (SELECT string_agg(tablename || ':' || cmd || ':' || array_to_string(roles, '+') || ':' || qual, ' | ' ORDER BY tablename)
     FROM pg_policies WHERE schemaname = 'public'
      AND tablename IN ('ai_model_catalog','user_ai_preferences')),
  'ai_model_catalog:SELECT:authenticated:true | user_ai_preferences:SELECT:authenticated:(auth.uid() = user_id)',
  'each still has its one read policy and no other');
SELECT is(
  (SELECT string_agg(DISTINCT table_name || ':' || grantee || ':' || privilege_type, ',')
     FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name IN ('ai_model_catalog','user_ai_preferences')
      AND grantee IN ('PUBLIC','anon','authenticated','service_role')),
  'ai_model_catalog:authenticated:SELECT,user_ai_preferences:authenticated:SELECT',
  'API roles still hold SELECT for authenticated and nothing else');
SELECT is(
  (SELECT string_agg(p.proname || ':' || r.rolname, ',' ORDER BY p.proname, r.rolname)
     FROM pg_proc p CROSS JOIN pg_roles r
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('set_current_user_ai_model','clear_current_user_ai_model',
                        'set_current_user_ai_reasoning','clear_current_user_ai_reasoning')
      AND r.rolname IN ('anon','authenticated','service_role')
      AND has_function_privilege(r.oid, p.oid, 'EXECUTE')),
  'clear_current_user_ai_model:authenticated,clear_current_user_ai_reasoning:authenticated,set_current_user_ai_model:authenticated,set_current_user_ai_reasoning:authenticated',
  'the four preference RPCs are still executable by authenticated only');

-- ════════════════════════════════════════════════════════════════════════════
-- 8. No database object learned either model's name
-- ════════════════════════════════════════════════════════════════════════════
--
-- The cutover is data. A function hard-coding either id would be a second
-- allowlist that could disagree with the catalog.

SELECT is(
  (SELECT count(*)::int FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND pg_get_functiondef(p.oid) ~* 'gpt-6\.[12]'),
  0, 'no database function names GPT-6.1 Sol or GPT-6.2 Sol');
SELECT is(
  (SELECT count(*)::int FROM pg_policies
    WHERE schemaname = 'public' AND (qual ~* 'gpt-6\.[12]' OR with_check ~* 'gpt-6\.[12]')),
  0, 'no row-level security policy names either model');

SELECT * FROM finish();
ROLLBACK;
