-- GEMINI-MODEL-UPGRADE-001A suite 038: Gemini Helium and Gemini Hydrogen,
-- staged.
--
-- Describes the catalog at exactly 20261224230609, the staging, and no later.
-- The staging and the cutover (20261224231518) ship in one change, so the full
-- replay in supabase/tests/database/ always ends cut over, and this file would
-- fail there; it lives only here, frozen at its checkpoint from the start and
-- pinned by SHA-256 in `scripts/e2e-local.mjs`. Suite 039 owns the cut-over
-- catalog.
--
-- Owns the two rows 20261224230609 inserted: what they are, that staging them
-- moved nothing a user can see or choose, and that no client role can reach
-- them.
--
-- ## The property this suite exists to defend
--
-- Both rows are ENABLED, because a canary has to route to them, and both are
-- refused at every client entry point: the model setter, the reasoning setter,
-- a direct write to either table, and — since 20261224120807 — the preference
-- guard (C62), which refuses a write made on a signed-in user's behalf that
-- names a row not open for selection. So only an operator can point an account
-- at one: the acceptance-account path in docs/deployment.md §19.
--
-- What a replay against an EMPTY database cannot show — that the migration
-- leaves real preferences, entitlements, counters, credits, internal access and
-- telemetry alone, and that it refuses a catalog it was not reviewed against —
-- is proved by the populated staging lane in `scripts/e2e-local.mjs`
-- (`runGeminiStagingLane`), which runs this file on that populated database at
-- exactly this migration. Nothing here may therefore assume an empty table.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials; no provider request of any kind. pgTAP
-- is created inside the transaction and rolled back with it.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers (the shapes suites 036 and 037 use) ─────────────────────────────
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

-- A write to the preference table made as the database owner — the role every
-- preference RPC writes as — with or without an end-user identity in the
-- session. Returns `ok`, or the SQLSTATE and message of what refused it; a
-- refused write is rolled back.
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

SELECT plan(66);

-- ════════════════════════════════════════════════════════════════════════════
-- 1. The two staged rows, exactly
-- ════════════════════════════════════════════════════════════════════════════

SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = ('google/gemini-helium','google','gemini-helium','Gemini Helium',
           true,false,80,ARRAY['minimal','low','medium','high','xhigh'],'minimal','medium',false)),
  1, 'Gemini Helium is staged exactly as reviewed: enabled, not selectable, reasoning closed, at 80');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = ('google/gemini-4-hydrogen','google','gemini-4-hydrogen','Gemini Hydrogen',
           true,false,90,ARRAY['low','medium','high','xhigh'],'low','medium',false)),
  1, 'Gemini Hydrogen is staged exactly as reviewed: enabled, not selectable, reasoning closed, at 90');
SELECT is((SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
            WHERE id ILIKE '%helium%' OR id ILIKE '%hydrogen%'
               OR provider_model ILIKE '%helium%' OR provider_model ILIKE '%hydrogen%'
               OR display_name ILIKE '%helium%' OR display_name ILIKE '%hydrogen%'),
  ARRAY['google/gemini-helium','google/gemini-4-hydrogen'],
  'they are the only rows naming either model in any form, so there is no gemini-4-helium');
-- Google's thinking page: Helium takes minimal through xhigh; Hydrogen rejects
-- minimal; neither has max, and off and none are other providers' words.
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id IN ('google/gemini-helium','google/gemini-4-hydrogen')
              AND reasoning_levels && ARRAY['max','off','none']),
  0, 'neither lists max, off or none');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id = 'google/gemini-4-hydrogen' AND 'minimal' = ANY (reasoning_levels)),
  0, 'Gemini Hydrogen does not list minimal, which Google rejects for it');
SELECT is(
  (SELECT string_agg(version, ',' ORDER BY version) FROM supabase_migrations.schema_migrations
    WHERE version IN ('20261224230609', '20261224231518')),
  '20261224230609',
  'the ledger records the staging and not the cutover');

-- ════════════════════════════════════════════════════════════════════════════
-- 2. The nine earlier rows are unchanged, as whole rows
-- ════════════════════════════════════════════════════════════════════════════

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
       ARRAY['low','medium','high','xhigh','max'],'low','medium',true))),
  7, 'the seven live rows are exactly as 20261224120807 left them, all four Flash rows open');
SELECT is(
  (SELECT count(*)::int FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable) IN (
      ('anthropic/claude-sonnet-5-5','anthropic','claude-sonnet-5-5','Claude Sonnet 5.5',false,false,150,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',false),
      ('anthropic/claude-opus-5-5','anthropic','claude-opus-5-5','Claude Opus 5.5',false,false,160,
       ARRAY['low','medium','high','xhigh','max'],'low','medium',false))),
  2, 'the two retired Claude 5.5 rows are still retired, at 150 and 160');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog), 11,
  'and with the two staged rows they are the whole catalog');
SELECT is(
  (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog),
  ARRAY['google/gemini-3.5-flash','google/gemini-3.6-flash','google/gemini-3.7-flash','google/gemini-3.8-flash',
        'anthropic/claude-sonnet-5-6','anthropic/claude-opus-5-6','openai/gpt-6.2-sol',
        'google/gemini-helium','google/gemini-4-hydrogen',
        'anthropic/claude-sonnet-5-5','anthropic/claude-opus-5-5'],
  'catalog order: the seven live rows, the two staged ones, then the two retired ones');
-- Staging moves no preference: nobody may be pointed at a staged row except by
-- the operator fixture in §5, which does not exist yet.
SELECT is((SELECT count(*)::int FROM public.user_ai_preferences
            WHERE preferred_model_id IN ('google/gemini-helium','google/gemini-4-hydrogen')),
  0, 'no saved preference names either staged model');

-- ════════════════════════════════════════════════════════════════════════════
-- 3. What a signed-in user is offered
-- ════════════════════════════════════════════════════════════════════════════

-- Read as `authenticated`, with the predicates the Settings controls filter on.
-- The staged rows' metadata is readable, as every catalog row's is; what matters
-- is that neither list contains them.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3800000-0000-0000-0000-000000000002'),
  $q$SELECT array_agg(id ORDER BY sort_order, id)::text
       FROM public.ai_model_catalog WHERE enabled AND selectable$q$),
  '{google/gemini-3.5-flash,google/gemini-3.6-flash,google/gemini-3.7-flash,google/gemini-3.8-flash,anthropic/claude-sonnet-5-6,anthropic/claude-opus-5-6,openai/gpt-6.2-sol}',
  'the models offered are exactly the seven live ones, in their existing order');
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3800000-0000-0000-0000-000000000002'),
  $q$SELECT array_agg(id ORDER BY sort_order, id)::text
       FROM public.ai_model_catalog WHERE reasoning_selectable$q$),
  '{google/gemini-3.5-flash,google/gemini-3.6-flash,google/gemini-3.7-flash,google/gemini-3.8-flash,anthropic/claude-sonnet-5-6,anthropic/claude-opus-5-6,openai/gpt-6.2-sol}',
  'manual reasoning is open on exactly the same seven');

-- ════════════════════════════════════════════════════════════════════════════
-- 4. No client role can reach either staged model
-- ════════════════════════════════════════════════════════════════════════════
--
-- Five accounts: entitled, unentitled, entitled but inactive, and two whose
-- preferences an operator writes in §5.

INSERT INTO auth.users (id, email) VALUES
  ('e3800000-0000-0000-0000-000000000001','suite038-entitled@paperlume.test'),
  ('e3800000-0000-0000-0000-000000000002','suite038-unentitled@paperlume.test'),
  ('e3800000-0000-0000-0000-000000000003','suite038-inactive@paperlume.test'),
  ('e3800000-0000-0000-0000-000000000004','suite038-operator-helium@paperlume.test'),
  ('e3800000-0000-0000-0000-000000000005','suite038-operator-hydrogen@paperlume.test');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'active', ai_model_selection_enabled = true
 WHERE user_id IN ('e3800000-0000-0000-0000-000000000001', 'e3800000-0000-0000-0000-000000000004',
                   'e3800000-0000-0000-0000-000000000005');
UPDATE public.user_entitlements
   SET plan = 'pro', plan_status = 'past_due', ai_model_selection_enabled = true
 WHERE user_id = 'e3800000-0000-0000-0000-000000000003';

-- A saved pair that every refusal below must leave alone: a model the new rows
-- are meant to replace, which stays selectable while they are only staged.
SELECT is(pg_temp.set_model('e3800000-0000-0000-0000-000000000001','google/gemini-3.6-flash'),
  'ok', 'Gemini 3.6 Flash is still selectable while its successors are staged');
SELECT is(pg_temp.set_level('e3800000-0000-0000-0000-000000000001','minimal'),
  'ok', 'and still accepts a manual level');
SELECT is(pg_temp.set_model('e3800000-0000-0000-0000-000000000001','google/gemini-helium'),
  'model_not_selectable', 'an entitled caller is refused the staged Gemini Helium');
SELECT is(pg_temp.set_model('e3800000-0000-0000-0000-000000000001','google/gemini-4-hydrogen'),
  'model_not_selectable', 'and the staged Gemini Hydrogen');
-- The setter takes a catalog id, so the bare wire name is no way around it.
SELECT is(pg_temp.set_model('e3800000-0000-0000-0000-000000000001','gemini-helium'),
  'unknown_model', 'the bare Helium provider model name is refused too');
SELECT is(pg_temp.set_model('e3800000-0000-0000-0000-000000000001','gemini-4-hydrogen'),
  'unknown_model', 'and the bare Hydrogen one');
SELECT is(pg_temp.set_model('e3800000-0000-0000-0000-000000000001','google/gemini-4-helium'),
  'unknown_model', 'and gemini-4-helium, which is no model at all');
SELECT is(pg_temp.pair('e3800000-0000-0000-0000-000000000001'::uuid), 'google/gemini-3.6-flash:minimal',
  'every refusal left the saved pair untouched');

SELECT is(pg_temp.set_model('e3800000-0000-0000-0000-000000000002','google/gemini-4-hydrogen'),
  'not_entitled', 'an unentitled caller is refused at the entitlement gate');
SELECT is(pg_temp.set_model('e3800000-0000-0000-0000-000000000003','google/gemini-helium'),
  'inactive_entitlement', 'an entitled caller whose plan is not active is refused');
SELECT is(pg_temp.pair('e3800000-0000-0000-0000-000000000002'::uuid) || ' ' || pg_temp.pair('e3800000-0000-0000-0000-000000000003'::uuid), 'NO_ROW NO_ROW',
  'neither refusal created a preference');
SELECT is(pg_temp.errcode_as('anon','',
  $q$SELECT * FROM public.set_current_user_ai_model('google/gemini-helium')$q$),
  '42501', 'anon cannot call the model setter');
SELECT is(pg_temp.errcode_as('anon','',
  $q$SELECT count(*) FROM public.ai_model_catalog WHERE id = 'google/gemini-4-hydrogen'$q$),
  '42501', 'anon cannot even read the rows');

-- A forged request that skips the RPC and writes a table directly. The entitled
-- account is the strongest caller a client can be, and it holds SELECT only.
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3800000-0000-0000-0000-000000000001'),
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/gemini-helium'
      WHERE user_id = 'e3800000-0000-0000-0000-000000000001'$q$),
  '42501', 'an entitled caller cannot point their own preference at one directly');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3800000-0000-0000-0000-000000000002'),
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
     VALUES ('e3800000-0000-0000-0000-000000000002','google/gemini-4-hydrogen')$q$),
  '42501', 'nor insert a preference naming one');
SELECT is(pg_temp.errcode_as('authenticated', pg_temp.claims('e3800000-0000-0000-0000-000000000001'),
  $q$UPDATE public.ai_model_catalog SET selectable = true, reasoning_selectable = true
      WHERE id IN ('google/gemini-helium','google/gemini-4-hydrogen')$q$),
  '42501', 'nor open the rows');
SELECT is(pg_temp.errcode_as('service_role', '',
  $q$UPDATE public.ai_model_catalog SET selectable = true
      WHERE id IN ('google/gemini-helium','google/gemini-4-hydrogen')$q$),
  '42501', 'the service role an Edge Function holds cannot open them either');
SELECT is(pg_temp.errcode_as('service_role', '',
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id)
     VALUES ('e3800000-0000-0000-0000-000000000002','google/gemini-helium')$q$),
  '42501', 'nor write a preference naming one');
-- The preference guard (C62): a write that carries a signed-in user's identity
-- — the shape of a setter that validated earlier and writes late — is refused
-- for a row that is not open, whoever performs it.
SELECT is(pg_temp.write_as('e3800000-0000-0000-0000-000000000001',
  $q$UPDATE public.user_ai_preferences SET preferred_model_id = 'google/gemini-helium'
      WHERE user_id = 'e3800000-0000-0000-0000-000000000001'$q$),
  '23514: AI model preference was not saved: that model is not open for selection',
  'a write on a signed-in user''s behalf naming staged Gemini Helium fails at the guard');
SELECT is(pg_temp.write_as('e3800000-0000-0000-0000-000000000002',
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id, preferred_reasoning_level)
     VALUES ('e3800000-0000-0000-0000-000000000002','google/gemini-4-hydrogen','xhigh')$q$),
  '23514: AI model preference was not saved: that model is not open for selection',
  'and so does an INSERT naming staged Gemini Hydrogen');
SELECT is(pg_temp.pair('e3800000-0000-0000-0000-000000000001'::uuid) || ' ' || pg_temp.pair('e3800000-0000-0000-0000-000000000002'::uuid),
  'google/gemini-3.6-flash:minimal NO_ROW',
  'the saved pair is still exactly what the entitled caller chose, and no row was created');
SELECT is((SELECT count(*)::int FROM public.ai_model_catalog
            WHERE id IN ('google/gemini-helium','google/gemini-4-hydrogen')
              AND (selectable OR reasoning_selectable)),
  0, 'and both rows are still closed');

-- ════════════════════════════════════════════════════════════════════════════
-- 5. The acceptance path: an operator-written preference routes to each
-- ════════════════════════════════════════════════════════════════════════════
--
-- The canary path an operator uses on the acceptance account: an active,
-- entitled account and a preference row written outside the setters, carrying
-- no end-user identity, so the guard does not apply. Read the way the resolver
-- reads it, as that caller, with its `enabled` requirement. The runtime half —
-- the request body and output ceiling each model gets — is pinned by
-- gemini4Analyze.test.ts and the Suggest handler suite.

SELECT is(pg_temp.resolved_as('e3800000-0000-0000-0000-000000000004'), 'true NONE',
  'before the operator writes anything, the entitled account resolves to no saved model');
SELECT is(pg_temp.write_as(NULL,
  $q$INSERT INTO public.user_ai_preferences (user_id, preferred_model_id) VALUES
       ('e3800000-0000-0000-0000-000000000004','google/gemini-helium'),
       ('e3800000-0000-0000-0000-000000000005','google/gemini-4-hydrogen')$q$),
  'ok', 'an operator can write a canary preference on each staged row');
SELECT is(pg_temp.resolved_as('e3800000-0000-0000-0000-000000000004'),
  'true google/gemini-helium@minimal/medium',
  'an operator-written preference resolves to gemini-helium on Automatic minimal / medium');
SELECT is(pg_temp.resolved_as('e3800000-0000-0000-0000-000000000005'),
  'true google/gemini-4-hydrogen@low/medium',
  'and to gemini-4-hydrogen on Automatic low / medium');
-- Row-level security still scopes the read: one canary account cannot see the
-- other's preference.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3800000-0000-0000-0000-000000000004'),
  $q$SELECT string_agg(preferred_model_id, ',') FROM public.user_ai_preferences$q$),
  'google/gemini-helium', 'each canary account reads only its own preference');
SELECT is(pg_temp.set_level('e3800000-0000-0000-0000-000000000004','xhigh'),
  'reasoning_not_selectable', 'a manual level is refused even on an account already pinned to Helium');
SELECT is(pg_temp.set_level('e3800000-0000-0000-0000-000000000005','high'),
  'reasoning_not_selectable', 'and on one pinned to Hydrogen');
SELECT is(pg_temp.pair('e3800000-0000-0000-0000-000000000004'::uuid) || ' ' || pg_temp.pair('e3800000-0000-0000-0000-000000000005'::uuid),
  'google/gemini-helium:AUTOMATIC google/gemini-4-hydrogen:AUTOMATIC',
  'and both refusals left those accounts on Automatic');
-- The xhigh canary: an operator writes the level itself. The resolver honours a
-- saved level the row lists, whatever reasoning_selectable says.
SELECT is(pg_temp.write_as(NULL,
  $q$UPDATE public.user_ai_preferences SET preferred_reasoning_level = 'xhigh'
      WHERE user_id = 'e3800000-0000-0000-0000-000000000004'$q$),
  'ok', 'an operator can set the canary account to xhigh, which Helium lists');
SELECT is(pg_temp.pair('e3800000-0000-0000-0000-000000000004'::uuid), 'google/gemini-helium:xhigh',
  'and the row holds it');
-- Re-choosing the staged model through the setter is still refused, even for an
-- account already pinned to it: the setter checks the row, not the history.
SELECT is(pg_temp.set_model('e3800000-0000-0000-0000-000000000005','google/gemini-4-hydrogen'),
  'model_not_selectable', 'the setter refuses the staged model even to the account pinned to it');
-- Leaving is always possible: clearing removes the row, so a canary account is
-- returned to the system default without an operator.
SELECT is(pg_temp.scalar_as('authenticated', pg_temp.claims('e3800000-0000-0000-0000-000000000004'),
  $q$SELECT cleared::text FROM public.clear_current_user_ai_model()$q$),
  'true', 'a pinned account can clear the preference itself');
SELECT is(pg_temp.pair('e3800000-0000-0000-0000-000000000004'::uuid), 'NO_ROW', 'which returns it to the system default');
-- A disabled row is not routed even with the preference in place: `enabled` is
-- the resolver's switch, and the one an operator would throw first.
UPDATE public.ai_model_catalog SET enabled = false WHERE id = 'google/gemini-4-hydrogen';
SELECT is(pg_temp.resolved_as('e3800000-0000-0000-0000-000000000005'), 'true NONE',
  'a disabled staged row is not routed, though the preference names it');
UPDATE public.ai_model_catalog SET enabled = true WHERE id = 'google/gemini-4-hydrogen';

-- ════════════════════════════════════════════════════════════════════════════
-- 6. The rows obey the catalog constraints
-- ════════════════════════════════════════════════════════════════════════════

SELECT throws_ok(
  $q$UPDATE public.ai_model_catalog SET reasoning_levels = ARRAY['ultra','low','medium']
      WHERE id = 'google/gemini-helium'$q$,
  '23514', NULL, 'an invented level cannot become one of its reasoning levels');
SELECT throws_ok(
  $q$UPDATE public.ai_model_catalog SET auto_analyze_reasoning_level = 'minimal'
      WHERE id = 'google/gemini-4-hydrogen'$q$,
  '23514', NULL, 'Hydrogen''s Automatic level cannot be minimal, a level its row does not list');
SELECT throws_ok(
  $q$INSERT INTO public.ai_model_catalog (id, provider, provider_model, display_name)
     VALUES ('google/gemini-helium-copy','google','gemini-helium','Gemini Helium copy')$q$,
  '23505', NULL, 'the same provider model cannot be listed twice under another id');
SELECT throws_ok(
  $q$DELETE FROM public.ai_model_catalog WHERE id = 'google/gemini-4-hydrogen'$q$,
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
SELECT is(
  (SELECT md5(p.prosrc) || '|' || t.tgenabled::text || '|' || t.tgtype
     FROM pg_proc p JOIN pg_trigger t ON t.tgfoid = p.oid
    WHERE p.oid = to_regprocedure('public.user_ai_preferences_require_selectable_model()')
      AND t.tgrelid = 'public.user_ai_preferences'::regclass AND NOT t.tgisinternal),
  'b3fc850b1c7d021ec844320ae4fdd668|O|23',
  'the preference guard is the one 20261224120807 created, still bound and enabled');

-- ════════════════════════════════════════════════════════════════════════════
-- 8. Telemetry attributes each staged model to itself
-- ════════════════════════════════════════════════════════════════════════════
--
-- The first two rows mirror what `buildAiProviderUsageEvent` produces for 1,000
-- input and 200 output tokens (thinking included in output, as Google bills it)
-- against the 2026-12-24 records: $1.50 / $7.50 per million for both models.
-- Google reports no cache-write count, so that column is NULL.

INSERT INTO public.ai_provider_usage_events
  (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
   model_selection_source, reasoning_source, resolved_reasoning_level,
   provider_outcome, provider_http_status, provider_attempts, operation_outcome,
   usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
   output_tokens, reasoning_output_tokens, provider_total_tokens, has_unmodeled_usage,
   cost_status, list_price_estimate_usd, price_record_id, input_usd_per_mtok,
   cached_input_usd_per_mtok, cache_write_input_usd_per_mtok, output_usd_per_mtok)
VALUES
  ('2026-12-24T12:00:00Z','e3800000-0000-0000-0000-000000000004',1,'analyze','google','gemini-helium',
   'user_preference','automatic','minimal','completed',NULL,1,'succeeded',
   'reported',1000,0,NULL,200,8,NULL,false,
   'estimated',0.003000000000000,'google/gemini-helium@2026-12-24',1.50,0.075,NULL,7.50),
  ('2026-12-24T12:00:00Z','e3800000-0000-0000-0000-000000000005',1,'suggest','google','gemini-4-hydrogen',
   'user_preference','automatic','medium','completed',NULL,1,'succeeded',
   'reported',1000,0,NULL,200,120,NULL,false,
   'estimated',0.003000000000000,'google/gemini-4-hydrogen@2026-12-24',1.50,0.075,NULL,7.50);
SELECT is(
  (SELECT string_agg(provider || '/' || provider_model || '=' || price_record_id, ',' ORDER BY provider_model DESC)
     FROM public.ai_provider_usage_events
    WHERE user_id IN ('e3800000-0000-0000-0000-000000000004','e3800000-0000-0000-0000-000000000005')),
  'google/gemini-helium=google/gemini-helium@2026-12-24,google/gemini-4-hydrogen=google/gemini-4-hydrogen@2026-12-24',
  'each event is stored with its exact provider model and its own price record');
SELECT throws_ok(
  $q$UPDATE public.ai_provider_usage_events SET price_record_id = 'google/gemini-4-hydrogen@2026-12-24'
      WHERE user_id = 'e3800000-0000-0000-0000-000000000004'$q$,
  '23514', 'new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_record_matches_model"',
  'a Helium event cannot carry the Hydrogen price record, although the rates are identical');
SELECT throws_ok(
  $q$UPDATE public.ai_provider_usage_events SET price_record_id = 'google/gemini-3.6-flash@2026-09-13'
      WHERE user_id = 'e3800000-0000-0000-0000-000000000005'$q$,
  '23514', 'new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_record_matches_model"',
  'nor a Hydrogen event a Flash record');
-- A billed failure: an answer cut at the output ceiling (MAX_TOKENS) ends as an
-- incomplete response whose usage is still recorded and priced:
-- 1000 x 1.50 + 32768 x 7.50 = 247260 -> 0.24726.
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, has_unmodeled_usage, cost_status, list_price_estimate_usd,
        price_record_id, input_usd_per_mtok, cached_input_usd_per_mtok, output_usd_per_mtok)
     VALUES ('2026-12-24T12:00:00Z','e3800000-0000-0000-0000-000000000005',1,'analyze','google','gemini-4-hydrogen',
        'user_preference','automatic','low','incomplete_response',1,'failed',
        'reported',1000,0,NULL,32768,false,'estimated',0.247260000000000,
        'google/gemini-4-hydrogen@2026-12-24',1.50,0.075,7.50)$q$),
  '00000', 'a billed incomplete response is storable as a failed, priced event');
-- A usage count the adapter does not model (a cache-write count, say, if Google
-- starts reporting one) makes the standard-rate amount a floor.
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, has_unmodeled_usage, cost_status, list_price_estimate_usd,
        price_record_id, input_usd_per_mtok, cached_input_usd_per_mtok, output_usd_per_mtok)
     VALUES ('2026-12-24T12:00:00Z','e3800000-0000-0000-0000-000000000004',1,'suggest','google','gemini-helium',
        'user_preference','automatic','medium','completed',1,'succeeded',
        'reported',1000,0,NULL,200,true,'estimated_lower_bound',0.003000000000000,
        'google/gemini-helium@2026-12-24',1.50,0.075,7.50)$q$),
  '00000', 'unmodeled usage is storable as a lower bound');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, has_unmodeled_usage, cost_status, list_price_estimate_usd,
        price_record_id, input_usd_per_mtok, cached_input_usd_per_mtok, output_usd_per_mtok)
     VALUES ('2026-12-24T12:00:00Z','e3800000-0000-0000-0000-000000000004',1,'suggest','google','gemini-helium',
        'user_preference','automatic','medium','completed',1,'succeeded',
        'reported',1000,0,NULL,200,true,'estimated',0.003000000000000,
        'google/gemini-helium@2026-12-24',1.50,0.075,7.50)$q$),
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
     VALUES ('2026-12-24T12:00:00Z','e3800000-0000-0000-0000-000000000005',1,'suggest','google','gemini-4-hydrogen',
        'user_preference','automatic','medium','completed',1,'succeeded',
        'reported',1000,0,100,200,false,'estimated',0.003000000000000,
        'google/gemini-4-hydrogen@2026-12-24',1.50,0.075,7.50)$q$),
  '23514', 'an event with cache-write tokens cannot be estimated without a cache-write rate');
SELECT is(pg_temp.errcode_as('postgres','',
  $q$INSERT INTO public.ai_provider_usage_events
       (occurred_at, user_id, telemetry_version, operation, provider, provider_model,
        model_selection_source, reasoning_source, resolved_reasoning_level,
        provider_outcome, provider_attempts, operation_outcome,
        usage_status, input_tokens, cached_input_tokens, cache_write_input_tokens,
        output_tokens, has_unmodeled_usage, cost_status)
     VALUES ('2026-12-24T12:00:00Z','e3800000-0000-0000-0000-000000000005',1,'suggest','google','gemini-4-hydrogen',
        'user_preference','automatic','medium','completed',1,'succeeded',
        'reported',1000,0,100,200,false,'unpriced')$q$),
  '00000', 'and is storable as unpriced');

SELECT * FROM finish();
ROLLBACK;
