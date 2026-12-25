-- AI-MODEL-SELECTION-001D suite 012: the expanded catalog, four models when it
-- shipped and eleven rows since GEMINI-MODEL-UPGRADE-001A.
--
-- Owns the database half of migration 20260903120000, which adds Gemini 3.7
-- Flash and Gemini 3.8 Flash to `public.ai_model_catalog` (decision C35).
--
-- Why this is a separate suite rather than more assertions in 011. Every
-- database suite runs against the FINAL migration state, so 011 could not both
-- keep claiming "the catalog is exhausted by the 001A pair" and stay true. The
-- split is deliberate and the boundary is meaningful:
--
--   * 011 owns the 001A foundation — the entitlement gate, the RLS/grant
--     posture, the setter's authorization matrix, cross-user isolation, and the
--     fact that ITS two rows are still present with the ids, provider models
--     and labels it approved (retired in place by the Gemini cutover,
--     20261224231518).
--     None of those claims was weakened; the exhaustive catalog-contents
--     assertions simply moved here rather than being softened there.
--   * 012 owns the catalog as a LIST: exactly four rows when 001D shipped and
--     eleven since GEMINI-MODEL-UPGRADE-001A, exactly these ids, provider
--     models, labels, flags and sort positions, in exactly this order.
--
-- What this suite is really testing is that adding a model needed **nothing but
-- a reviewed row**. So it asserts, in the same breath as the new contents, that
-- the security posture the catalog carried before is byte-for-byte the posture
-- it carries now: still read-only to clients, still unreachable by `anon`, still
-- revoked from `service_role`, still free of any column that could hold a
-- credential — and that no database function learned either new model's name.
--
-- The system default is NOT a database concept and is not asserted here: it
-- lives in the `GEMINI_MODEL` environment configuration (C34), and 001D does not
-- change it. A catalog row makes a model *selectable*, never *default*.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials; no provider request of any kind. pgTAP
-- is created inside the transaction and rolled back with it.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- Same shape as 011 and 003: run a statement as a given role with a given JWT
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

SELECT plan(56);

-- ════════════════════════════════════════════════════════════════════════════
-- 1. The catalog is exactly the eleven rows
-- ════════════════════════════════════════════════════════════════════════════
--
-- Asserted BEFORE any fixture row is inserted, so these counts describe the
-- migrated catalog and nothing this suite manufactured.

-- AI-MULTI-PROVIDER-001E appended two PAID-provider rows, staged enabled but
-- NOT selectable, and its Phase 8 migration (20260918210017) then made them
-- selectable once the Production canaries had passed. This suite still owns
-- "the catalog as a list", so the list it asserts is the whole list.
--
-- AI-MODEL-CATALOG-REFRESH-001A (20260930203613) appended three STAGED rows —
-- Claude Sonnet 5.5, Claude Opus 5.5, GPT-6.1 Sol — enabled but not selectable,
-- after every current row, taking the list to nine.
--
-- AI-MODEL-CATALOG-REFRESH-001D (20261001092335, Phase D) then completed that
-- refresh: it migrated every saved preference off Claude Sonnet 5 and GPT-5.6
-- Terra, DELETED those two rows, and opened the three replacements at 50 / 60 /
-- 70. The list is therefore SEVEN rows long, and for the first time since 001E
-- every row in it is both selectable and open to manual reasoning. What each
-- replacement row is remains owned by 028; the cutover itself — the two
-- retirements, the preference mapping and the setters' behaviour once only these
-- seven exist — is owned by suite 029.
--
-- AI-MODEL-CATALOG-REFRESH-002A (20261216221906) then appended ONE staged row,
-- GPT-6.2 Sol, and 002D's cutover (20261220215316) moved every saved GPT-6.1 Sol
-- preference onto it, DELETED GPT-6.1 Sol and opened GPT-6.2 Sol at 70. The list
-- is therefore SEVEN rows long again, and every row is offered. What the GPT-6.2
-- Sol row is remains owned by suite 034; the 002D cutover itself by suite 035.
--
-- ANTHROPIC-MODEL-UPGRADE-001B (20261223191923) then appended TWO staged rows,
-- Claude Sonnet 5.6 at 80 and Claude Opus 5.6 at 90, so the list was NINE rows
-- long while seven were offered. What those rows are is owned by suite 036.
--
-- ANTHROPIC-MODEL-UPGRADE-001D (20261224120807) then opened both at 50 and 60,
-- moved every saved Claude 5.5 preference onto the 5.6 model of the same
-- family, and retired both Claude 5.5 rows IN PLACE at 150 and 160: kept, but
-- neither enabled nor selectable. The list was therefore still NINE rows long,
-- and seven were offered.
--
-- GEMINI-MODEL-UPGRADE-001A (20261224230609) then appended TWO staged rows,
-- Gemini Helium at 80 and Gemini Hydrogen at 90, so the list was ELEVEN rows
-- long while seven were offered. GEMINI-HYDROGEN-ONLY-001D replaced its
-- two-model cutover, which never ran anywhere persistent, under the same
-- version (20261224231518). That cutover opens only Gemini Hydrogen, at 10, and
-- retires all four Gemini Flash rows IN PLACE at 110, 120, 130 and 140, and
-- Gemini Helium at 170: kept, but neither enabled nor selectable. It moves no
-- saved preference. The list is therefore still ELEVEN rows long, and four are
-- offered. What the two new rows are, and what the setters do with them and
-- with the retired rows, is owned by suite 039.
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog), 11,
  'the catalog holds exactly the four live models, the four retired Gemini Flash rows, the two retired Claude 5.5 rows and the retired Gemini Helium');

-- Ordered by the two keys the Settings control itself orders by (`sort_order`
-- then `id`), so this is the order a user actually sees in the dropdown.
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY['google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol',
        'google/gemini-3.5-flash','google/gemini-3.6-flash',
        'google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5',
        'google/gemini-helium'],
  'catalog ids are provider-qualified and ordered Hydrogen, Sonnet 5.6, Opus 5.6, 6.2 Sol, 3.5, 3.6, 3.7, 3.8, Sonnet 5.5, Opus 5.5, Helium');

SELECT is(
  (SELECT array_agg(provider_model ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY['gemini-4-hydrogen',
        'claude-sonnet-5-6','claude-opus-5-6','gpt-6.2-sol',
        'gemini-3.5-flash','gemini-3.6-flash','gemini-3.7-flash','gemini-3.8-flash',
        'claude-sonnet-5-5','claude-opus-5-5',
        'gemini-helium'],
  'provider model strings are exactly the four live and seven retired models');

SELECT is(
  (SELECT array_agg(display_name ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY['Gemini Hydrogen',
        'Claude Sonnet 5.6','Claude Opus 5.6','GPT-6.2 Sol',
        'Gemini 3.5 Flash','Gemini 3.6 Flash','Gemini 3.7 Flash','Gemini 3.8 Flash',
        'Claude Sonnet 5.5','Claude Opus 5.5',
        'Gemini Helium'],
  'display names are exactly the four live and seven retired labels');

SELECT is(
  (SELECT array_agg(provider ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY['google','anthropic','anthropic','openai',
        'google','google','google','google','anthropic','anthropic',
        'google'],
  'each model names one of the three registered provider adapters');

-- Sparse: 001D appended 30 and 40 rather than renumbering 3.5 or 3.6, and the
-- Phase-A staging appended 70 / 80 / 90 the same way, so nobody's saved
-- position moved while a replacement was merely staged.
--
-- Phase D is the one point where renumbering was correct: the rows that held 50
-- and 60 were deleted, and leaving the replacements at 70 / 80 / 90 would have
-- left a permanent gap recording two models no user can ever see again. The
-- four Google positions were still untouched. 002A appended 80 without moving one,
-- and 002D moved GPT-6.2 Sol to 70 — the position GPT-6.1 Sol held — when it
-- retired GPT-6.1 Sol, so the list had no gap. ANTHROPIC-MODEL-UPGRADE-001B
-- appended 80 and 90 the same way, without moving one, and
-- ANTHROPIC-MODEL-UPGRADE-001D moved those two rows to 50 and 60 — the
-- positions the Claude 5.5 rows held — and the retired 5.5 rows to 150 and
-- 160, after every live row, so the seven live rows had no gap.
-- GEMINI-MODEL-UPGRADE-001A's staging appended 80 and 90 the same way. The
-- cutover (20261224231518, as GEMINI-HYDROGEN-ONLY-001D replaced it) moves
-- Gemini Hydrogen to 10 — the position Gemini 3.5 Flash held — the four
-- retired Flash rows to 110, 120, 130 and 140, after every live row and before
-- the retired Claude 5.5 rows, and the retired Gemini Helium to 170, after
-- every other row. It touches none of the other five rows, so the three live
-- paid rows keep 50, 60 and 70: 20, 30 and 40 are left empty, and the four
-- live rows sit at 10, 50, 60 and 70.
SELECT is(
  (SELECT array_agg(sort_order ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY[10,50,60,70,110,120,130,140,150,160,170],
  'sort order is exactly 10 / 50 / 60 / 70 / 110 / 120 / 130 / 140 / 150 / 160 / 170');

SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE NOT enabled),
  ARRAY['google/gemini-3.5-flash','google/gemini-3.6-flash',
        'google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5',
        'google/gemini-helium'],
  'every model is enabled except the four retired Gemini Flash rows, the retired Claude Sonnet 5.5 and Claude Opus 5.5, and the retired Gemini Helium');
-- `enabled` and `selectable` part company whenever a model is staged — the 001E
-- paid rows, then the 001A replacements, then GPT-6.2 Sol until 002D opened it,
-- then the two Claude 5.6 rows until ANTHROPIC-MODEL-UPGRADE-001D opened them,
-- then Gemini Helium and Gemini Hydrogen from their staging (20261224230609)
-- until the Gemini cutover opened Hydrogen and retired Helium — and each time
-- the claim here is split into its two exact halves rather than weakened.
-- Nothing is staged now, but both halves are still exact lists: the
-- non-selectable half is the seven rows retired in place — the four Gemini
-- Flash rows and Gemini Helium, which the Gemini cutover retired, and the two
-- Claude 5.5 rows ANTHROPIC-MODEL-UPGRADE-001D retired — so a live row that
-- silently lost selectability, or a retired row that regained it, fails both.
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE selectable),
  ARRAY['google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol'],
  'exactly the four live models are selectable');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog WHERE NOT selectable),
  ARRAY['google/gemini-3.5-flash','google/gemini-3.6-flash',
        'google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5',
        'google/gemini-helium'],
  'the only non-selectable rows are the four retired Gemini Flash rows, the retired Claude Sonnet 5.5 and Claude Opus 5.5, and the retired Gemini Helium');
-- This said all four Google models were selectable while the four Flash rows
-- were the only Google rows. Since GEMINI-MODEL-UPGRADE-001A's staging there
-- are six, and exactly one is selectable: Gemini Hydrogen, the one the Gemini
-- cutover opens. An exact list, so a Flash row or Gemini Helium that became
-- selectable fails it.
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
    WHERE provider = 'google' AND selectable),
  ARRAY['google/gemini-4-hydrogen'],
  'exactly one Google model is selectable: Gemini Hydrogen');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE provider <> 'google' AND selectable),
  3, 'exactly three paid models are selectable after the Phase-D, 002D and Claude 5.6 cutovers');

-- Whole-row identity, so a column cannot drift onto the wrong model while every
-- individual array above still lines up. The four rows are asserted as the
-- Gemini cutover (20261224231518) leaves them: retired in place, the three
-- flags false and the position moved, every other field asserted here
-- unchanged, reasoning metadata included.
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
       ARRAY['low','medium','high'],'low','medium',false))),
  4, 'each of the four Gemini Flash rows matches its approved metadata as a whole row, retired in place');

-- The 001A pair specifically: 001D is additive, so neither pre-existing row may
-- have been rewritten on the way past. The Gemini cutover (20261224231518)
-- has since retired both in place: still present, but closed on all three
-- flags.
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE id IN ('google/gemini-3.5-flash','google/gemini-3.6-flash')
      AND NOT enabled AND NOT selectable AND NOT reasoning_selectable),
  2, 'the two 001A models are still present, retired in place: neither enabled, selectable nor open to manual reasoning');

-- Nothing was migrated ONTO a new model, and the Gemini cutover
-- (20261224231518) moves no preference either. A preference can only come
-- from a user choosing a model, which is what section 3 then exercises.
SELECT is((SELECT count(*)::int FROM public.user_ai_preferences), 0,
  'migration replay created no user preference row');

-- ── The catalog is still credential-free product metadata ──────────────────
SELECT set_eq(
  $$SELECT column_name::text FROM information_schema.columns
     WHERE table_schema='public' AND table_name='ai_model_catalog'$$,
  ARRAY['id','provider','provider_model','display_name','enabled','selectable',
        'sort_order','created_at','updated_at',
        -- The four AI-MULTI-PROVIDER-001C reasoning columns. They are not part
        -- of what 001D added — the claim this assertion makes is still that
        -- adding a MODEL added no column, and suite 016 owns the 001C set.
        'reasoning_levels','auto_analyze_reasoning_level',
        'auto_suggest_reasoning_level','reasoning_selectable'],
  'the catalog column set is unchanged — adding models added no column');

SELECT is(
  (SELECT count(*)::int FROM information_schema.columns
    WHERE table_schema='public' AND table_name='ai_model_catalog'
      AND column_name ~* '(key|secret|token|credential|password)'),
  0, 'no credential-bearing column was introduced');

-- All four were served by the same existing GEMINI_API_KEY, and the two Gemini
-- rows 20261224230609 added came with no credential change either, so no row
-- may name a secret in any of its text columns.
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id || provider || provider_model || display_name) ~* '(api[_-]?key|secret|token|credential|password)'),
  0, 'no catalog row names a secret or credential in its metadata');

-- ── The integrity constraints still bite on the new rows ───────────────────
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_model_catalog (id,provider,provider_model,display_name)
     VALUES ('google/dup-37','google','gemini-3.7-flash','Dup 3.7')$q$),
  '23505', 'a second row for provider model gemini-3.7-flash is rejected');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_model_catalog (id,provider,provider_model,display_name)
     VALUES ('google/gemini-3.8-flash','google','other-model','Dup id')$q$),
  '23505', 'a second row for the id google/gemini-3.8-flash is rejected');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_model_catalog (id,provider,provider_model,display_name)
     VALUES ('google/untrimmed','google',' gemini-3.8-flash ','Untrimmed')$q$),
  '23514', 'an untrimmed provider_model is still rejected');

-- ── No database object learned either model's name ─────────────────────────
-- 001D is data. If a function, policy or default ever hard-codes 3.7 or 3.8, a
-- second allowlist has appeared in the database to disagree with the catalog.
SELECT is(
  (SELECT count(*)::int FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND pg_get_functiondef(p.oid) ~* 'gemini-3\.[78]'),
  0, 'no database function hard-codes Gemini 3.7 or 3.8');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. The security posture is exactly what it was before the expansion
-- ════════════════════════════════════════════════════════════════════════════

SELECT ok(
  (SELECT relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname='public' AND c.relname='ai_model_catalog'),
  'RLS is still enabled on the catalog');
SELECT ok(
  (SELECT relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname='public' AND c.relname='ai_model_catalog'),
  'RLS is still FORCED on the catalog');

-- Exactly one policy, and it is a read policy. A write policy appearing
-- alongside the new rows would be the quiet way this table stopped being
-- server-controlled.
SELECT is(
  (SELECT array_agg(cmd::text ORDER BY policyname) FROM pg_policies
    WHERE schemaname='public' AND tablename='ai_model_catalog'),
  ARRAY['SELECT'],
  'the catalog still carries exactly one policy, and it is SELECT-only');

-- ── Fixtures for the authorization half ────────────────────────────────────
-- handle_new_user seeds a Free entitlement (flag false) for each row.
INSERT INTO auth.users (id, email) VALUES
  ('d2000000-0000-0000-0000-000000000001','aimd-entitled@paperlume.test'),
  ('d2000000-0000-0000-0000-000000000002','aimd-free@paperlume.test');

UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id = 'd2000000-0000-0000-0000-000000000001';

SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000002'),
  $q$SELECT count(*)::text FROM public.ai_model_catalog$q$),
  '11', 'an ordinary signed-in user can read all eleven catalog rows');

SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000001'),
  $q$SELECT string_agg(id, ',' ORDER BY sort_order, id) FROM public.ai_model_catalog$q$),
  'google/gemini-4-hydrogen,anthropic/claude-sonnet-5-6,anthropic/claude-opus-5-6,openai/gpt-6.2-sol,google/gemini-3.5-flash,google/gemini-3.6-flash,google/gemini-3.7-flash,google/gemini-3.8-flash,anthropic/claude-sonnet-5-5,anthropic/claude-opus-5-5,google/gemini-helium',
  'an entitled user reads the whole catalog in catalog order');

SELECT is(pg_temp.errcode_as('anon','',
  $q$SELECT count(*) FROM public.ai_model_catalog$q$),
  '42501', 'anon still cannot reach the expanded catalog at all');

SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000001'),
  $q$INSERT INTO public.ai_model_catalog (id,provider,provider_model,display_name)
     VALUES ('google/self-added','google','gemini-self-added','Self Added')$q$),
  '42501', 'an entitled user still cannot INSERT a catalog row');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000001'),
  $q$UPDATE public.ai_model_catalog SET provider_model = 'anything'
      WHERE id = 'google/gemini-3.8-flash'$q$),
  '42501', 'an entitled user still cannot UPDATE a catalog row');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000001'),
  $q$DELETE FROM public.ai_model_catalog WHERE id = 'google/gemini-3.7-flash'$q$),
  '42501', 'an entitled user still cannot DELETE a catalog row');

SELECT ok(NOT has_table_privilege('service_role','public.ai_model_catalog','SELECT, INSERT, UPDATE, DELETE'),
  'service_role still holds no privilege on the catalog');
SELECT ok(NOT has_table_privilege('service_role','public.user_ai_preferences','SELECT, INSERT, UPDATE, DELETE'),
  'service_role still holds no privilege on user_ai_preferences');
SELECT ok(has_table_privilege('authenticated','public.ai_model_catalog','SELECT'),
  'authenticated still holds SELECT on the catalog');
SELECT ok(NOT has_table_privilege('authenticated','public.ai_model_catalog','INSERT, UPDATE, DELETE'),
  'authenticated still holds no write privilege on the catalog');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. The setter accepts the new models, and everything else is unchanged
-- ════════════════════════════════════════════════════════════════════════════
--
-- The setter requires `enabled AND selectable` (011 covers both refusals), so
-- these cases prove the new rows really are offerable — not merely present.
-- The Gemini cutover (20261224231518) retired all four Flash rows in place and
-- opened only one Google model, Gemini Hydrogen. So where these cases saved
-- 3.7 and then switched to 3.8 Flash, they save Claude Sonnet 5.6 and then
-- switch to Gemini Hydrogen, two models a caller can choose; every Flash row
-- and the retired Gemini Helium are asserted refused.

SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000001'),
  $q$SELECT reason FROM public.set_current_user_ai_model('anthropic/claude-sonnet-5-6')$q$),
  'ok', 'an entitled caller can save Claude Sonnet 5.6');
SELECT is((SELECT preferred_model_id FROM public.user_ai_preferences
            WHERE user_id = 'd2000000-0000-0000-0000-000000000001'),
  'anthropic/claude-sonnet-5-6', 'the stored row holds the Sonnet 5.6 catalog id, not the provider model string');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000001'),
  $q$SELECT display_name FROM public.set_current_user_ai_model('anthropic/claude-sonnet-5-6')$q$),
  'Claude Sonnet 5.6', 'the setter confirms the Sonnet 5.6 display name');

SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000001'),
  $q$SELECT reason FROM public.set_current_user_ai_model('google/gemini-4-hydrogen')$q$),
  'ok', 'the same caller can switch to Gemini Hydrogen');
SELECT is((SELECT preferred_model_id FROM public.user_ai_preferences
            WHERE user_id = 'd2000000-0000-0000-0000-000000000001'),
  'google/gemini-4-hydrogen', 'the stored row holds the Hydrogen catalog id');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000001'),
  $q$SELECT display_name FROM public.set_current_user_ai_model('google/gemini-4-hydrogen')$q$),
  'Gemini Hydrogen', 'the setter confirms the Hydrogen display name');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000001'),
  $q$SELECT provider FROM public.set_current_user_ai_model('google/gemini-4-hydrogen')$q$),
  'google', 'the setter confirms Hydrogen belongs to the google adapter');

-- Several saves, still one row per user.
SELECT is((SELECT count(*)::int FROM public.user_ai_preferences
            WHERE user_id = 'd2000000-0000-0000-0000-000000000001'),
  1, 'switching between models still upserts a single row');

-- The 001A models kept behaving as they did until the Gemini cutover
-- (20261224231518) retired them; since then the setter refuses them as
-- disabled, the 3.7/3.8 pair AI-MODEL-SELECTION-001D added too, and Gemini
-- Helium, which that cutover retired in place at 170. The first two cases
-- asserted 3.5 and 3.6 Flash still selectable.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000001'),
    'SELECT reason FROM public.set_current_user_ai_model(' || quote_literal(model) || ')'),
    'model_disabled', descr)
FROM (VALUES
  ('google/gemini-3.5-flash', 'Gemini 3.5 Flash, retired in place, is refused as disabled'),
  ('google/gemini-3.6-flash', 'Gemini 3.6 Flash, retired in place, is refused as disabled'),
  ('google/gemini-3.7-flash', 'Gemini 3.7 Flash, retired in place, is refused as disabled'),
  ('google/gemini-3.8-flash', 'Gemini 3.8 Flash, retired in place, is refused as disabled'),
  ('google/gemini-helium',    'Gemini Helium, retired in place, is refused as disabled')
) v(model, descr);

-- 001D's invariant: an explicitly saved choice — a saved 3.6, the state
-- Production was in then — survives a catalog that has grown past it. No
-- caller can save a Flash model through the setter any more, so the same
-- property is shown on the open row this caller saved: none of the refused
-- calls above moved it onto another model.
SELECT is((SELECT preferred_model_id FROM public.user_ai_preferences
            WHERE user_id = 'd2000000-0000-0000-0000-000000000001'),
  'google/gemini-4-hydrogen', 'a saved Gemini Hydrogen preference is not moved onto another model');

-- ── Unknown models are still refused, however plausible ────────────────────
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000001'),
    'SELECT reason FROM public.set_current_user_ai_model(' || quote_literal(model) || ')'),
    'unknown_model', descr)
FROM (VALUES
  ('google/gemini-3.9-flash', 'a model nobody approved is still refused'),
  ('gemini-3.8-flash',        'the bare 3.8 provider model string is not an accepted id'),
  ('google/gemini-3.8-pro',   'a sibling model nobody approved is refused'),
  ('google/gemini-flash-latest', 'the floating -latest alias is not a selectable model')
) v(model, descr);

-- ── The gate is still the entitlement, not the catalog ─────────────────────
-- Gemini Hydrogen, newly added by GEMINI-MODEL-UPGRADE-001A, where this named
-- Gemini 3.8 Flash until the Gemini cutover (20261224231518) retired it: an
-- open model, so the entitlement is the only thing refused.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000002'),
  $q$SELECT reason FROM public.set_current_user_ai_model('google/gemini-4-hydrogen')$q$),
  'not_entitled', 'a Free user cannot select a newly added model either');
SELECT is((SELECT count(*)::int FROM public.user_ai_preferences
            WHERE user_id = 'd2000000-0000-0000-0000-000000000002'),
  0, 'the refused Free user wrote nothing');

-- ── Clearing still returns the account to the system default ───────────────
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('d2000000-0000-0000-0000-000000000001'),
  $q$SELECT reason FROM public.clear_current_user_ai_model()$q$),
  'ok', 'a caller can still clear back to Paperlume''s default');
SELECT is((SELECT count(*)::int FROM public.user_ai_preferences), 0,
  'no preference row survives the reset');

SELECT * FROM finish();
ROLLBACK;
