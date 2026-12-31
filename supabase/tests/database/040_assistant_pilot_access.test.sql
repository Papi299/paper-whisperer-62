-- PAPERLUME-AI-RESEARCH-ASSISTANT-001B suite 040 (C65): who may use the
-- assistant pilot, and that a search never crosses an account.
--
--   1. the membership table: RLS enabled and forced, one own-row SELECT policy,
--      `authenticated:SELECT` and nothing else, no row enrolled by the migration;
--      both functions STABLE, so PostgreSQL itself refuses a write inside them;
--   2. the access matrix: the owner by role, a tester by membership, and nobody
--      else, a manager included; every refusal has a fixed message and comes
--      before the request is read;
--   3. missing or inconsistent role evidence denies the owner, but never an
--      enrolled tester;
--   4. nobody can enroll themselves, change a membership or read the roster,
--      and RLS still refuses when a table grant is widened by mistake;
--   5. two testers with the same titles, terms, keywords and names of Projects
--      and Tags see their own numbers only, and removing one library changes
--      nothing in the other's answer;
--   6. an id that is unknown, deleted or someone else's gets one answer;
--   7. RLS and the table grants are live inside the functions;
--   8. enrolling changes no role, quota, plan or model right, and revoking, or
--      deleting the account, takes effect at the next call.
--
-- Suites 003 and 015 pin the grants and the reviewed bodies, 008 the deletion
-- cascade, and 041 what the search finds.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials. Everything is undone by the ROLLBACK.

BEGIN;
-- C61: the strongest lock this suite needs, before it changes either table's
-- catalog row (sections 4 and 7 add policies and change grants).
LOCK TABLE public.papers, public.assistant_pilot_members IN ACCESS EXCLUSIVE MODE;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- Run a statement that returns one value, as p_role with a token for p_user
-- (NULL: no token). An error is returned as 'SQLSTATE message (detail)'.
CREATE FUNCTION pg_temp.run_as(p_role text, p_user text, p_sql text) RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_result text; v_state text; v_message text; v_detail text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub', p_user, 'role', p_role)::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || quote_ident(p_role);
  BEGIN
    EXECUTE p_sql INTO v_result;
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    v_result := v_state || ' ' || v_message || CASE WHEN v_detail <> '' THEN ' (' || v_detail || ')' ELSE '' END;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v_result;
END $hlp$;

-- One required concept with one term, over the whole library, with everything
-- that can be counted. p_change replaces top-level keys.
CREATE FUNCTION pg_temp.ask(p_term text, p_change jsonb DEFAULT '{}') RETURNS text LANGUAGE sql AS $hlp$
  SELECT format('SELECT public.search_library_structured(%L::jsonb)::text', jsonb_build_object(
    'version', 1, 'scope', '{"kind": "library"}'::jsonb, 'limits', '{}'::jsonb,
    'concepts', jsonb_build_array(jsonb_build_object('ref', 'c1', 'role', 'require', 'alternatives',
      jsonb_build_array(jsonb_build_object('ref', 'a2', 'text', p_term, 'match', 'words', 'relation', 'literal')))),
    'page', '{"limit": 100, "offset": 0}'::jsonb, 'include', '{"facets": true, "ordered_ids": 500}'::jsonb) || p_change)
$hlp$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
SELECT plan(41);

-- Before anything is enrolled here.
SELECT is((SELECT count(*)::int FROM public.assistant_pilot_members), 0, 'the migration enrolled nobody');

CREATE TEMP TABLE people (n int, who text, id text);
INSERT INTO people VALUES
  (1, 'owner',             '40000000-0000-0000-0000-0000000000a1'),
  (2, 'tester A',          '40000000-0000-0000-0000-0000000000a2'),
  (3, 'tester B',          '40000000-0000-0000-0000-0000000000a3'),
  (4, 'enrolled manager',  '40000000-0000-0000-0000-0000000000a4'),
  (5, 'manager',           '40000000-0000-0000-0000-0000000000a5'),
  (6, 'ordinary user',     '40000000-0000-0000-0000-0000000000a6');
CREATE FUNCTION pg_temp.id(p_who text) RETURNS text LANGUAGE sql AS $$ SELECT id FROM people WHERE who = p_who $$;

INSERT INTO auth.users (id, email) SELECT id::uuid, 'pilot-' || n || '@paperlume.test' FROM people;
INSERT INTO public.internal_user_access (user_id, role, ai_quota_exempt) VALUES
  (pg_temp.id('owner')::uuid, 'owner', true), (pg_temp.id('enrolled manager')::uuid, 'manager', false), (pg_temp.id('manager')::uuid, 'manager', true);
INSERT INTO public.assistant_pilot_members (user_id)
SELECT id::uuid FROM people WHERE who IN ('tester A', 'tester B', 'enrolled manager');

-- Every account owns two papers on the same topic, one Project and one Tag of
-- the same name. Tester B owns two more, so the two testers' numbers differ.
INSERT INTO public.papers (id, user_id, title, abstract, keywords, mesh_terms, year)
SELECT ('40000000-0000-0000-000' || p.n || '-00000000000' || i)::uuid, p.id::uuid, 'Semaglutide and appetite ' || i, 'Weight loss with semaglutide.', '["Obesity"]', '["Humans", "Appetite"]', 2020 + i
  FROM people p CROSS JOIN generate_series(1, 4) i WHERE i <= 2 OR p.who = 'tester B';
INSERT INTO public.projects (id, user_id, name) SELECT ('40000000-0000-0000-000' || n || '-0000000000b1')::uuid, id::uuid, 'Appetite' FROM people;
INSERT INTO public.tags (id, user_id, name) SELECT ('40000000-0000-0000-000' || n || '-0000000000c1')::uuid, id::uuid, 'key paper' FROM people;
INSERT INTO public.paper_projects (paper_id, project_id) SELECT p.id, j.id FROM public.papers p JOIN public.projects j USING (user_id) WHERE p.user_id IN (SELECT id::uuid FROM people);
INSERT INTO public.paper_tags (paper_id, tag_id) SELECT p.id, t.id FROM public.papers p JOIN public.tags t USING (user_id) WHERE p.user_id IN (SELECT id::uuid FROM people);

-- ══ 1. What the migration created ═══════════════════════════════════════════
SELECT is(
  (SELECT concat_ws(' | ', pg_get_userbyid(c.relowner), 'rls ' || c.relrowsecurity, 'forced ' || c.relforcerowsecurity, c.relacl)
     FROM pg_class c WHERE c.oid = to_regclass('public.assistant_pilot_members')),
  'postgres | rls true | forced true | {postgres=arwdDxtm/postgres,authenticated=r/postgres}',
  'membership: RLS is enabled and forced, and a signed-in user may only SELECT');
SELECT is(
  (SELECT string_agg(concat_ws(' | ', policyname, permissive, roles, cmd, qual, coalesce(with_check, '<none>')), '; ')
     FROM pg_policies WHERE schemaname = 'public' AND tablename = 'assistant_pilot_members'),
  'Testers can view their own pilot membership | PERMISSIVE | {authenticated} | SELECT | (auth.uid() = user_id) | <none>',
  'membership: the only policy lets a signed-in user see their own row');
SELECT is(
  (SELECT string_agg(p.proname || ': ' || CASE p.provolatile WHEN 's' THEN 'stable' ELSE 'other' END || CASE WHEN p.prosecdef THEN ' definer' ELSE ' invoker' END, ', ' ORDER BY p.proname)
     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('can_use_assistant_pilot', 'search_library_structured')),
  'can_use_assistant_pilot: stable invoker, search_library_structured: stable invoker',
  'both functions are STABLE and SECURITY INVOKER: they cannot write, and they run with the caller''s own rights');

-- ══ 2. The access matrix ════════════════════════════════════════════════════
SELECT is(
  (SELECT string_agg(who || ': ' || pg_temp.run_as('authenticated', id, 'SELECT public.can_use_assistant_pilot()::text'), ', ' ORDER BY n) FROM people),
  'owner: true, tester A: true, tester B: true, enrolled manager: true, manager: false, ordinary user: false',
  'eligible are the owner by role and the enrolled by membership; a manager is not eligible by role');
SELECT is(
  (SELECT string_agg(who || ': ' || (pg_temp.run_as('authenticated', id, pg_temp.ask('semaglutide'))::jsonb ->> 'total'), ', ' ORDER BY n) FROM people WHERE n <= 4),
  'owner: 2, tester A: 2, tester B: 4, enrolled manager: 2',
  'each eligible account finds exactly its own papers, although every library holds the same titles');
SELECT is(pg_temp.run_as('authenticated', id, pg_temp.ask('semaglutide')), '42501 assistant_pilot_not_enabled', 'the search refuses: ' || who)
  FROM people WHERE n > 4 ORDER BY n;
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('ordinary user'), 'SELECT public.search_library_structured(''"x"'')::text'),
  '42501 assistant_pilot_not_enabled', 'an unauthorized caller learns nothing about the request format: the refusal comes first');
SELECT is(pg_temp.run_as('authenticated', NULL, 'SELECT public.can_use_assistant_pilot()::text'), 'false', 'a call without a token is not eligible');
SELECT is(pg_temp.run_as('authenticated', NULL, pg_temp.ask('semaglutide')), '42501 assistant_auth_required', 'the search refuses a call without a token');
SELECT is(pg_temp.run_as('authenticated', '40000000-0000-0000-0000-0000000000ff', pg_temp.ask('semaglutide')),
  '42501 assistant_pilot_not_enabled', 'the search refuses a token whose account does not exist');
SELECT is(pg_temp.run_as(r, pg_temp.id('tester A'), pg_temp.ask('semaglutide')), '42501 permission denied for function search_library_structured', r || ' cannot execute the search')
  FROM unnest(ARRAY['anon', 'service_role']) r;
SELECT is(pg_temp.run_as(r, pg_temp.id('tester A'), 'SELECT public.can_use_assistant_pilot()::text'), '42501 permission denied for function can_use_assistant_pilot', r || ' cannot ask for eligibility')
  FROM unnest(ARRAY['anon', 'service_role']) r;

-- ══ 3. Missing or inconsistent evidence ═════════════════════════════════════
-- Each case replaces the role projection inside a subtransaction, asks as one
-- person, and rolls the replacement back.
CREATE FUNCTION pg_temp.eligible_given(p_who text, p_rows text) RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v text;
BEGIN
  BEGIN
    EXECUTE format($sql$
      CREATE OR REPLACE FUNCTION public.get_current_user_access()
      RETURNS TABLE(role text, is_internal boolean, can_view_provider_quota boolean, ai_quota_exempt boolean, plan text, plan_status text,
                    premium_taxonomy_enabled boolean, labs_team_enabled boolean, can_select_ai_model boolean)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
      AS $f$ SELECT r.role, r.is_internal, true, true, 'max', 'active', true, true, true FROM (%s) AS r(role, is_internal) $f$ $sql$, p_rows);
    v := pg_temp.run_as('authenticated', pg_temp.id(p_who), 'SELECT public.can_use_assistant_pilot()::text');
    RAISE EXCEPTION USING ERRCODE = 'P0999';
  EXCEPTION WHEN SQLSTATE 'P0999' THEN
    RETURN v;
  END;
END $hlp$;
CREATE TEMP TABLE evidence (n int, label text, rows text);
INSERT INTO evidence VALUES
  (1, 'owner and internal',  $$SELECT 'owner'::text, true$$),
  (2, 'not internal',        $$SELECT 'owner'::text, false$$),
  (3, 'internal unknown',    $$SELECT 'owner'::text, NULL::boolean$$),
  (4, 'role unknown',        $$SELECT NULL::text, true$$),
  (5, 'manager',             $$SELECT 'manager'::text, true$$),
  (6, 'no row',              $$SELECT 'owner'::text, true WHERE false$$),
  (7, 'two rows',            $$VALUES ('owner'::text, true), ('owner', true)$$);
SELECT is(
  (SELECT string_agg(label || ': ' || pg_temp.eligible_given('owner', rows), ', ' ORDER BY n) FROM evidence),
  'owner and internal: true, not internal: false, internal unknown: false, role unknown: false, manager: false, no row: false, two rows: false',
  'the owner qualifies only on one complete and consistent role row');
SELECT is(
  (SELECT string_agg(label || ': ' || pg_temp.eligible_given('tester A', rows), ', ' ORDER BY n) FROM evidence),
  'owner and internal: true, not internal: true, internal unknown: true, role unknown: true, manager: true, no row: true, two rows: true',
  'an enrolled tester qualifies through the membership alone: no role evidence, however inconsistent, takes that away');
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('owner'), 'SELECT public.can_use_assistant_pilot()::text'), 'true',
  'control: every replacement was rolled back, and the owner is eligible again');

-- ══ 4. No self-enrollment and no roster ═════════════════════════════════════
SELECT is(pg_temp.run_as(c.role, pg_temp.id(c.who), c.sql), '42501 permission denied for table assistant_pilot_members', c.label)
  FROM (VALUES
    (1, 'authenticated', 'ordinary user', $$INSERT INTO public.assistant_pilot_members (user_id) VALUES (auth.uid()) RETURNING 'written'$$, 'an ordinary user cannot enroll themselves'),
    (2, 'authenticated', 'manager',       $$INSERT INTO public.assistant_pilot_members (user_id) VALUES (auth.uid()) RETURNING 'written'$$, 'a manager cannot enroll themselves'),
    (3, 'authenticated', 'owner',         $$INSERT INTO public.assistant_pilot_members (user_id) VALUES ('40000000-0000-0000-0000-0000000000a6') RETURNING 'written'$$, 'not even the owner enrolls someone through the API'),
    (4, 'authenticated', 'tester A',      $$UPDATE public.assistant_pilot_members SET created_at = now() RETURNING 'written'$$, 'a tester cannot change a membership'),
    (5, 'authenticated', 'tester A',      $$DELETE FROM public.assistant_pilot_members RETURNING 'written'$$, 'a tester cannot remove a membership'),
    (6, 'anon',          'tester A',      $$SELECT count(*)::text FROM public.assistant_pilot_members$$, 'anon cannot read memberships'),
    (7, 'service_role',  'tester A',      $$SELECT count(*)::text FROM public.assistant_pilot_members$$, 'service_role cannot read memberships')) AS c(n, role, who, sql, label)
 ORDER BY c.n;
SELECT is(
  (SELECT string_agg(who || ': ' || pg_temp.run_as('authenticated', id, $$SELECT count(*)::text || ' of ' || count(*) FILTER (WHERE user_id = auth.uid()) FROM public.assistant_pilot_members$$), ', ' ORDER BY n) FROM people),
  'owner: 0 of 0, tester A: 1 of 1, tester B: 1 of 1, enrolled manager: 1 of 1, manager: 0 of 0, ordinary user: 0 of 0',
  'everyone sees their own membership at most; there is no roster');

GRANT INSERT, UPDATE, DELETE ON public.assistant_pilot_members TO authenticated;
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('ordinary user'), $$INSERT INTO public.assistant_pilot_members (user_id) VALUES (auth.uid()) RETURNING 'written'$$),
  '42501 new row violates row-level security policy for table "assistant_pilot_members"', 'RLS alone still refuses self-enrollment if a write grant is ever added by mistake');
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('tester A'), $$WITH gone AS (DELETE FROM public.assistant_pilot_members RETURNING 1) SELECT count(*)::text FROM gone$$),
  '0', 'RLS alone still protects every membership, the own one included');
REVOKE INSERT, UPDATE, DELETE ON public.assistant_pilot_members FROM authenticated;

-- ══ 5. Two testers with the same terms ══════════════════════════════════════
CREATE TEMP TABLE seen AS
SELECT who, pg_temp.run_as('authenticated', id, pg_temp.ask('semaglutide'))::jsonb AS answer FROM people WHERE who LIKE 'tester%';
SELECT is(
  (SELECT string_agg(concat_ws(' ', who || ':', 'scope', answer #>> '{scope,papers}', 'total', answer ->> 'total', 'alone', answer #>> '{constraints,0,alone}', 'without', answer #>> '{constraints,0,without}',
                               'missing of', answer #>> '{missing,of}', 'project', answer #>> '{facets,projects,values,0,papers}', 'tag', answer #>> '{facets,tags,values,0,papers}',
                               'keyword', answer #>> '{facets,keywords,values,0,papers}'), '; ' ORDER BY who) FROM seen),
  'tester A: scope 2 total 2 alone 2 without 2 missing of 2 project 2 tag 2 keyword 2; tester B: scope 4 total 4 alone 4 without 4 missing of 4 project 4 tag 4 keyword 4',
  'every number of an answer counts the caller''s own papers, Projects, Tags and keywords');
SELECT is(
  (SELECT count(*)::int FROM seen s
    CROSS JOIN LATERAL (SELECT value ->> 'id' AS id FROM jsonb_array_elements(s.answer -> 'papers')
                        UNION ALL SELECT value FROM jsonb_array_elements_text(s.answer #> '{ordered_ids,ids}')
                        UNION ALL SELECT value ->> 'id' FROM jsonb_array_elements((s.answer #> '{facets,projects,values}') || (s.answer #> '{facets,tags,values}'))) i
     LEFT JOIN (SELECT id, user_id FROM public.papers UNION ALL SELECT id, user_id FROM public.projects UNION ALL SELECT id, user_id FROM public.tags) o ON o.id = i.id::uuid
    WHERE o.user_id IS DISTINCT FROM pg_temp.id(s.who)::uuid),
  0, 'every id in an answer, on the page, in the ordered list and in the facets, belongs to the caller');

DELETE FROM public.papers WHERE user_id = pg_temp.id('tester B')::uuid;
DELETE FROM public.projects WHERE user_id = pg_temp.id('tester B')::uuid;
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('tester A'), pg_temp.ask('semaglutide'))::jsonb, (SELECT answer FROM seen WHERE who = 'tester A'),
  'tester A''s whole answer is the same after tester B''s library is gone: no count depended on it');

-- ══ 6. Foreign, unknown and stale references ════════════════════════════════
-- The id of the ordinary user's object, one that never existed, and one of the
-- caller's own that was deleted.
INSERT INTO public.papers (id, user_id, title) VALUES ('40000000-0000-0000-0002-0000000000a9', pg_temp.id('tester A')::uuid, 'Semaglutide once');
INSERT INTO public.projects (id, user_id, name) VALUES ('40000000-0000-0000-0002-0000000000b9', pg_temp.id('tester A')::uuid, 'Old project');
INSERT INTO public.tags (id, user_id, name) VALUES ('40000000-0000-0000-0002-0000000000c9', pg_temp.id('tester A')::uuid, 'old tag');
CREATE TEMP TABLE deleted AS
WITH p AS (DELETE FROM public.papers WHERE id = '40000000-0000-0000-0002-0000000000a9' RETURNING id), j AS (DELETE FROM public.projects WHERE id = '40000000-0000-0000-0002-0000000000b9' RETURNING id),
     t AS (DELETE FROM public.tags WHERE id = '40000000-0000-0000-0002-0000000000c9' RETURNING id)
SELECT 'papers' AS kind, id FROM p UNION ALL SELECT 'projects', id FROM j UNION ALL SELECT 'tags', id FROM t;
CREATE TEMP TABLE referred AS
SELECT k.kind, k.role, i.state, i.id,
       pg_temp.run_as('authenticated', pg_temp.id('tester A'), pg_temp.ask('semaglutide', CASE k.kind
         WHEN 'papers' THEN jsonb_build_object('scope', jsonb_build_object('kind', 'selection', 'paper_ids', jsonb_build_array('40000000-0000-0000-0002-000000000001', i.id)))
         ELSE jsonb_build_object('limits', jsonb_build_object(k.kind, '{"include": [], "match": "any", "exclude": []}'::jsonb || jsonb_build_object(k.role, jsonb_build_array(i.id)))) END)) AS answer
  FROM (VALUES ('papers', 'include'), ('projects', 'include'), ('projects', 'exclude'), ('tags', 'include'), ('tags', 'exclude')) AS k(kind, role)
 CROSS JOIN LATERAL (VALUES
   ('foreign', CASE k.kind WHEN 'papers' THEN '40000000-0000-0000-0006-000000000001' WHEN 'projects' THEN '40000000-0000-0000-0006-0000000000b1' ELSE '40000000-0000-0000-0006-0000000000c1' END),
   ('unknown', '40000000-0000-0000-0009-0000000000d1'),
   ('deleted', (SELECT d.id::text FROM deleted d WHERE d.kind = k.kind))) AS i(state, id);
SELECT is(
  (SELECT string_agg(DISTINCT kind || ' ' || replace(answer, id, '<id>') COLLATE "C", ' ') FROM referred),
  'papers {"status": "unavailable_reference", "version": 1, "unavailable": {"papers": ["<id>"]}} '
  || 'projects {"status": "unavailable_reference", "version": 1, "unavailable": {"projects": ["<id>"]}} '
  || 'tags {"status": "unavailable_reference", "version": 1, "unavailable": {"tags": ["<id>"]}}',
  'a foreign, an unknown and a deleted id get the same answer: the id that was sent, and no search');
SELECT is((SELECT string_agg(state || ' ' || n, ', ' ORDER BY state) FROM (SELECT state, count(id) AS n FROM referred GROUP BY state) s), 'deleted 5, foreign 5, unknown 5', 'control: five references of each state were tried');

-- ══ 7. RLS and the grants are live inside the functions ═════════════════════
CREATE POLICY zz_040_probe_deny ON public.papers AS RESTRICTIVE FOR SELECT TO authenticated USING (false);
SELECT is(
  (SELECT (a ->> 'total') || ' of ' || (a #>> '{scope,papers}') || ', ' || jsonb_array_length(a -> 'papers') || ' cards, ' || (a #>> '{facets,projects,values}')
     FROM (SELECT pg_temp.run_as('authenticated', pg_temp.id('tester A'), pg_temp.ask('semaglutide'))::jsonb AS a) x),
  '0 of 0, 0 cards, []', 'a policy that hides every paper empties the whole answer: the search sees only what RLS lets the caller see');
DROP POLICY zz_040_probe_deny ON public.papers;

CREATE POLICY zz_040_probe_deny ON public.assistant_pilot_members AS RESTRICTIVE FOR SELECT TO authenticated USING (false);
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('tester A'), pg_temp.ask('semaglutide')), '42501 assistant_pilot_not_enabled',
  'a membership the caller cannot see does not count');
DROP POLICY zz_040_probe_deny ON public.assistant_pilot_members;

REVOKE SELECT ON public.papers FROM authenticated;
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('tester A'), pg_temp.ask('semaglutide')), '42501 permission denied for table papers',
  'the search needs the caller''s own SELECT on papers');
GRANT SELECT ON public.papers TO authenticated;

-- ══ 8. Enrolling and revoking ═══════════════════════════════════════════════
CREATE FUNCTION pg_temp.other_rights(p_who text) RETURNS text LANGUAGE sql AS $hlp$
  SELECT concat_ws(' / ', pg_temp.run_as('authenticated', pg_temp.id(p_who), 'SELECT a::text FROM public.get_current_user_access() a'),
                          pg_temp.run_as('authenticated', pg_temp.id(p_who), 'SELECT q::text FROM public.get_ai_quota_status(auth.uid()) q'),
                          (SELECT to_jsonb(e) - 'updated_at' FROM public.user_entitlements e WHERE e.user_id = pg_temp.id(p_who)::uuid))
$hlp$;
CREATE TEMP TABLE before_enrolling AS SELECT pg_temp.other_rights('ordinary user') AS rights;
INSERT INTO public.assistant_pilot_members (user_id) VALUES (pg_temp.id('ordinary user')::uuid);
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('ordinary user'), pg_temp.ask('semaglutide'))::jsonb ->> 'total', '2', 'an enrolled account can search at its next call');
SELECT is(pg_temp.other_rights('ordinary user'), (SELECT rights FROM before_enrolling WHERE rights LIKE '(user,f,f,f,%'),
  'enrolling changes no role, quota, exemption, plan or model right');
DELETE FROM public.assistant_pilot_members WHERE user_id = pg_temp.id('ordinary user')::uuid;
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('ordinary user'), pg_temp.ask('semaglutide')), '42501 assistant_pilot_not_enabled', 'a revoked tester is refused at the next call');
DELETE FROM auth.users WHERE id = pg_temp.id('tester B')::uuid;
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('tester B'), pg_temp.ask('semaglutide')), '42501 assistant_pilot_not_enabled', 'a token that outlives its account opens nothing');

SELECT * FROM finish();
ROLLBACK;
