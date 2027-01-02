-- PAPERLUME-AI-RESEARCH-ASSISTANT-001C suite 042 (C66): one paid request of an
-- account at a time, and one unit of the AI quota for each.
--
--   1. what the migration created: a table with RLS forced, without a policy or
--      a grant, whose ten columns have no room for content; and three functions,
--      each for one role;
--   2. who may claim and start: the owner by role and the enrolled, nobody else; a
--      refusal comes before the request is read, and consumes and stores nothing;
--   3. an ordinary tester: reserving is free, starting takes one unit, once and only
--      for the attempt that reserved; one request at a time; the refusals of
--      consume_ai_quota() unchanged;
--   4. the owner's exemption: every start is counted and none is refused, exactly
--      as when consume_ai_quota() is called directly;
--   5. settlement: only the attempt that holds a request can end it, the first
--      settlement decides, and a unit goes back at most once;
--   6. what comes late: a claim after its settlement, a start after its reservation;
--   7. a request that is never settled: a reservation blocks its account for 30
--      seconds and costs nothing, a started request blocks it for 180 seconds and
--      keeps its unit, and a late settlement still decides;
--   8. after 24 hours a request is deleted: the account's own by its next claim,
--      and up to 100 of any account by a settlement;
--   9. nobody else reaches the table, and the table refuses what the three
--      functions would never write;
--  10. the usage log accepts the third operation and the third source, and still
--      nothing else;
--  11. deleting an account deletes its requests and nobody else's.
--
-- NOT here: calls that arrive at the same moment. They need several sessions,
-- and a suite is one transaction. They are tested through the Data API.
--
-- Suite 004 owns the quota functions, 003, 015 and 026 the grants, 008 the
-- deletion cascade of every table and 040 the rest of the pilot's gate.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials. Everything is undone by the ROLLBACK.

BEGIN;
-- C61: the strongest lock this suite needs, before section 9 changes the table's
-- catalog row (it adds a grant and takes it away again).
LOCK TABLE public.assistant_requests IN ACCESS EXCLUSIVE MODE;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- Section 8 counts expired requests of all accounts, so a row that local use left
-- behind would be counted too.
DELETE FROM public.assistant_requests;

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

CREATE TEMP TABLE people (n bigint, who text, id text);
INSERT INTO people
SELECT n, who, '42000000-0000-0000-0000-' || lpad(n::text, 12, '0')
  FROM unnest(ARRAY['owner', 'enrolled manager', 'tester', 'manager', 'ordinary user', 'revoked tester', 'unknown account',
                    'limited tester', 'second tester', 'third tester', 'slow tester', 'old tester', 'late tester']) WITH ORDINALITY AS p(who, n);
CREATE FUNCTION pg_temp.id(p_who text) RETURNS text LANGUAGE sql AS $$ SELECT id FROM people WHERE who = p_who $$;

-- Requests are numbered. Request 1 has the same id for every account, as if two
-- browsers had made the same one. Attempts have a letter, also the same for all.
CREATE FUNCTION pg_temp.request(p_n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('42000000-0000-0000-0001-' || lpad(p_n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.attempt(p_letter text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('42000000-0000-0000-0002-' || lpad(ascii(p_letter)::text, 12, '0'))::uuid $$;

-- What an account has used and stored: 'used 1 | 1 answered, 2 started'.
CREATE FUNCTION pg_temp.state(p_who text) RETURNS text LANGUAGE sql AS $hlp$
  SELECT 'used ' || (SELECT coalesce(sum(u.used), 0) FROM public.usage_counters u WHERE u.user_id = pg_temp.id(p_who)::uuid)
      || ' | ' || (SELECT coalesce(string_agg(right(r.request_id::text, 4)::int || ' ' || r.status || CASE WHEN r.unit_returned THEN ' (unit back)' ELSE '' END, ', ' ORDER BY r.request_id), 'nothing stored')
                     FROM public.assistant_requests r WHERE r.user_id = pg_temp.id(p_who)::uuid)
$hlp$;

-- A claim by p_who, then what the account has used and stored. The wait is rounded
-- to half a minute, because the suite takes time itself.
CREATE FUNCTION pg_temp.claim(p_who text, p_request int, p_attempt text DEFAULT 'A', p_fingerprint text DEFAULT 'a') RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_answer text;
BEGIN
  v_answer := pg_temp.run_as('authenticated', pg_temp.id(p_who), format(
    $sql$SELECT (SELECT concat_ws(' ', outcome, CASE WHEN unit_returned THEN '(unit back)' END, 'wait ' || round(retry_after_seconds / 30.0) * 30)
                   FROM public.claim_assistant_request(%L, %L, %L))$sql$, pg_temp.request(p_request), pg_temp.attempt(p_attempt), repeat(p_fingerprint, 64)));
  RETURN v_answer || ' | ' || pg_temp.state(p_who);
END $hlp$;

-- The start of a claimed request, then the same.
CREATE FUNCTION pg_temp.start(p_who text, p_request int, p_attempt text DEFAULT 'A') RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_answer text;
BEGIN
  v_answer := pg_temp.run_as('authenticated', pg_temp.id(p_who), format(
    $sql$SELECT (SELECT concat_ws(' ', outcome, reason, plan, period_type, used || ' of ' || quota || ',', remaining || ' left',
                                  'until ' || to_char(reset_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'))
                   FROM public.start_assistant_request(%L, %L))$sql$, pg_temp.request(p_request), pg_temp.attempt(p_attempt)));
  RETURN v_answer || ' | ' || pg_temp.state(p_who);
END $hlp$;

-- A settlement by the server, then the same. 'theirs: …' is the request of another attempt.
CREATE FUNCTION pg_temp.settle(p_who text, p_request int, p_outcome text, p_attempt text DEFAULT 'A', p_fingerprint text DEFAULT 'a') RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_answer text;
BEGIN
  v_answer := pg_temp.run_as('service_role', NULL, format(
    $sql$SELECT (SELECT CASE owned WHEN true THEN '' WHEN false THEN 'theirs: ' END || outcome || CASE unit_returned WHEN true THEN ' (unit back)' WHEN false THEN '' END
                   FROM public.settle_assistant_request(%L, %L, %L, %L, %L))$sql$, pg_temp.id(p_who), pg_temp.request(p_request), pg_temp.attempt(p_attempt), repeat(p_fingerprint, 64), p_outcome));
  RETURN v_answer || ' | ' || pg_temp.state(p_who);
END $hlp$;

-- A claim and its start, of which the start's answer is returned.
CREATE FUNCTION pg_temp.begin(p_who text, p_request int) RETURNS text LANGUAGE plpgsql AS $hlp$
BEGIN
  PERFORM pg_temp.claim(p_who, p_request);
  RETURN pg_temp.start(p_who, p_request);
END $hlp$;

-- A whole request, of which the start's answer is returned.
CREATE FUNCTION pg_temp.whole(p_who text, p_request int, p_outcome text) RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_answer text;
BEGIN
  v_answer := pg_temp.begin(p_who, p_request);
  PERFORM pg_temp.settle(p_who, p_request, p_outcome);
  RETURN v_answer;
END $hlp$;

-- The same settlements one after the other: all their answers, each named once.
CREATE FUNCTION pg_temp.settle_each(p_who text, p_request int, p_outcomes text[]) RETURNS text LANGUAGE sql AS $hlp$
  SELECT string_agg(DISTINCT answer, '; ') FROM (SELECT pg_temp.settle(p_who, p_request, o) AS answer FROM unnest(p_outcomes) o OFFSET 0) s
$hlp$;

-- Let time pass for one stored request.
CREATE FUNCTION pg_temp.wait(p_who text, p_request int, p_time interval) RETURNS void LANGUAGE sql AS $hlp$
  UPDATE public.assistant_requests
     SET claimed_at = claimed_at - p_time, lease_until = lease_until - p_time, settled_at = settled_at - p_time, expires_at = expires_at - p_time
   WHERE user_id = pg_temp.id(p_who)::uuid AND request_id = pg_temp.request(p_request)
$hlp$;

-- A stored request that was claimed p_age ago, as the three functions leave one.
CREATE FUNCTION pg_temp.plant(p_who text, p_request int, p_status text, p_age interval) RETURNS void LANGUAGE sql AS $hlp$
  INSERT INTO public.assistant_requests (user_id, request_id, attempt_id, fingerprint, status, claimed_at, lease_until, settled_at, expires_at)
  SELECT pg_temp.id(p_who)::uuid, pg_temp.request(p_request), pg_temp.attempt('A'), repeat('a', 64), p_status,
         t, t + CASE p_status WHEN 'reserved' THEN interval '30 seconds' ELSE interval '180 seconds' END,
         CASE WHEN p_status NOT IN ('reserved', 'started') THEN t + interval '20 seconds' END, t + interval '24 hours'
    FROM (SELECT now() - p_age) AS claimed(t)
$hlp$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
SELECT plan(181);

-- The signup trigger gives each account the Free plan: 15 units, once.
INSERT INTO auth.users (id, email) SELECT id::uuid, 'request-' || n || '@paperlume.test' FROM people WHERE who <> 'unknown account';
INSERT INTO public.internal_user_access (user_id, role, ai_quota_exempt) VALUES
  (pg_temp.id('owner')::uuid, 'owner', true), (pg_temp.id('enrolled manager')::uuid, 'manager', false), (pg_temp.id('manager')::uuid, 'manager', true);
INSERT INTO public.assistant_pilot_members (user_id)
SELECT id::uuid FROM people WHERE who LIKE '%tester' OR who = 'enrolled manager';
DELETE FROM public.assistant_pilot_members WHERE user_id = pg_temp.id('revoked tester')::uuid;
UPDATE public.user_entitlements SET ai_lifetime_quota = 3 WHERE user_id = pg_temp.id('tester')::uuid;
UPDATE public.user_entitlements SET ai_lifetime_quota = 2 WHERE user_id IN (pg_temp.id('owner')::uuid, pg_temp.id('manager')::uuid);

-- ══ 1. What the migration created ═══════════════════════════════════════════
SELECT is(
  (SELECT concat_ws(' | ', pg_get_userbyid(c.relowner), 'rls ' || c.relrowsecurity, 'forced ' || c.relforcerowsecurity, c.relacl,
                    (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) || ' policies', (SELECT count(a.attacl) FROM pg_attribute a WHERE a.attrelid = c.oid) || ' column grants',
                    (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid = c.oid AND NOT t.tgisinternal) || ' triggers')
     FROM pg_class c WHERE c.oid = to_regclass('public.assistant_requests')),
  'postgres | rls true | forced true | {postgres=arwdDxtm/postgres} | 0 policies | 0 column grants | 0 triggers',
  'the table has RLS enabled and forced, no policy, and no grant to anybody');
SELECT is(
  (SELECT string_agg(concat_ws(' ', a.attname, format_type(a.atttypid, a.atttypmod), CASE WHEN a.attnotnull THEN 'not null' END), ', ' ORDER BY a.attnum)
     FROM pg_attribute a WHERE a.attrelid = to_regclass('public.assistant_requests') AND a.attnum > 0 AND NOT a.attisdropped),
  'user_id uuid not null, request_id uuid not null, attempt_id uuid not null, fingerprint text not null, status text not null, unit_returned boolean not null, '
  || 'claimed_at timestamp with time zone not null, lease_until timestamp with time zone not null, settled_at timestamp with time zone, expires_at timestamp with time zone not null',
  'a row holds who, which id, which attempt, a keyed hash, how it ended and when: a new column has to be reviewed here, because none may hold a question or an answer');
SELECT is(
  (SELECT string_agg(i.indexrelid::regclass::text || CASE WHEN i.indisunique THEN ' unique' ELSE '' END || ' ' || regexp_replace(pg_get_indexdef(i.indexrelid), '^.* USING ', ''), '; ' ORDER BY i.indexrelid::regclass::text)
     FROM pg_index i WHERE i.indrelid = to_regclass('public.assistant_requests')),
  'assistant_requests_expires_at btree (expires_at); assistant_requests_one_pending unique btree (user_id) WHERE (status = ANY (ARRAY[''reserved''::text, ''started''::text])); assistant_requests_pkey unique btree (user_id, request_id)',
  'three indexes: the key, one reserved or started request for each account, and the expiry');
SELECT is(
  (SELECT string_agg(concat_ws(' | ', p.oid::regprocedure, pg_get_userbyid(p.proowner), CASE WHEN p.prosecdef THEN 'definer' END, array_to_string(p.proconfig, ','), p.proacl), '; ' ORDER BY p.proname)
     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE '%assistant_request%'),
  'claim_assistant_request(uuid,uuid,text) | postgres | definer | search_path=public, pg_temp | {postgres=X/postgres,authenticated=X/postgres}; '
  || 'settle_assistant_request(uuid,uuid,uuid,text,text) | postgres | definer | search_path=public, pg_temp | {postgres=X/postgres,service_role=X/postgres}; '
  || 'start_assistant_request(uuid,uuid) | postgres | definer | search_path=public, pg_temp | {postgres=X/postgres,authenticated=X/postgres}',
  'two functions are for signed-in users and one is for the server');

-- ══ 2. Who may claim and start ══════════════════════════════════════════════
SELECT is(pg_temp.claim(who, 1) || '; ' || pg_temp.start(who, 1), '42501 assistant_pilot_not_enabled | used 0 | nothing stored; 42501 assistant_pilot_not_enabled | used 0 | nothing stored',
  'refused, with nothing consumed or stored: ' || who)
  FROM people WHERE who IN ('manager', 'ordinary user', 'revoked tester', 'unknown account') ORDER BY n;
-- Ids that are missing show that the refusal comes before the request is read.
SELECT is(pg_temp.run_as('authenticated', c.id, format('SELECT outcome FROM public.%s', c.call)), c.refusal, c.label)
  FROM (VALUES
    (1, pg_temp.id('ordinary user'), 'claim_assistant_request(NULL, NULL, NULL)', '42501 assistant_pilot_not_enabled', 'an unauthorized caller learns nothing about the format of a claim: the refusal comes first'),
    (2, pg_temp.id('ordinary user'), 'start_assistant_request(NULL, NULL)',       '42501 assistant_pilot_not_enabled', 'nor about that of a start'),
    (3, NULL,                        'claim_assistant_request(NULL, NULL, NULL)', '42501 assistant_auth_required',     'nor does a caller without a session who claims'),
    (4, NULL,                        'start_assistant_request(NULL, NULL)',       '42501 assistant_auth_required',     'or starts')) AS c(n, id, call, refusal, label) ORDER BY c.n;
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('tester'), format('SELECT outcome FROM public.claim_assistant_request(%L, %L, %L)', c.request, c.attempt, c.fingerprint)),
  '22023 assistant_invalid_request', 'a claim is refused as malformed: ' || c.label)
  FROM (VALUES
    (1, NULL,               pg_temp.attempt('A'), repeat('a', 64),           'no request id'),
    (2, pg_temp.request(1), NULL,                 repeat('a', 64),           'no attempt'),
    (3, pg_temp.request(1), pg_temp.attempt('A'), NULL,                      'no fingerprint'),
    (4, pg_temp.request(1), pg_temp.attempt('A'), '',                        'an empty fingerprint'),
    (5, pg_temp.request(1), pg_temp.attempt('A'), repeat('a', 63),           'a fingerprint of 63 characters'),
    (6, pg_temp.request(1), pg_temp.attempt('A'), repeat('a', 65),           'a fingerprint of 65 characters'),
    (7, pg_temp.request(1), pg_temp.attempt('A'), repeat('A', 64),           'a fingerprint in capitals'),
    (8, pg_temp.request(1), pg_temp.attempt('A'), repeat('a', 63) || 'g',    'a fingerprint that is not hexadecimal'),
    (9, pg_temp.request(1), pg_temp.attempt('A'), repeat('a', 64) || E'\n', 'a fingerprint with a line break behind it')) AS c(n, request, attempt, fingerprint, label) ORDER BY c.n;
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('tester'), format('SELECT outcome FROM public.start_assistant_request(%L, %L)', c.request, c.attempt)),
  '22023 assistant_invalid_request', 'a start is refused as malformed: ' || c.label)
  FROM (VALUES (1, NULL, pg_temp.attempt('A'), 'no request id'), (2, pg_temp.request(1), NULL, 'no attempt')) AS c(n, request, attempt, label) ORDER BY c.n;
SELECT is(
  (SELECT count(*) || ' stored, ' || (SELECT sum(used) FROM public.usage_counters WHERE user_id IN (SELECT id::uuid FROM people)) || ' used' FROM public.assistant_requests),
  '0 stored, 0 used', 'control: no refusal so far stored or consumed anything for any account');
SELECT is(
  (SELECT string_agg(who || ': ' || pg_temp.claim(who, 1), '; ' ORDER BY n) FROM people WHERE who IN ('owner', 'enrolled manager', 'tester')),
  'owner: claimed | used 0 | 1 reserved; enrolled manager: claimed | used 0 | 1 reserved; tester: claimed | used 0 | 1 reserved',
  'the owner by role and the enrolled by membership reserve a request, which uses nothing, although all three sent the same id and attempt');
SELECT is(
  (SELECT string_agg(who || ': ' || pg_temp.start(who, 1), '; ' ORDER BY n) FROM people WHERE who IN ('owner', 'enrolled manager')),
  'owner: started quota_exempt free lifetime 1 of 2, 1 left | used 1 | 1 started; enrolled manager: started ok free lifetime 1 of 15, 14 left | used 1 | 1 started',
  'and start it, each for one unit of their own');
SELECT is(pg_temp.state('tester'), 'used 0 | 1 reserved', 'control: the tester, who has not started, is not affected');

-- ══ 3. An ordinary tester with three units ══════════════════════════════════
CREATE FUNCTION pg_temp.stored(p_who text) RETURNS text LANGUAGE sql AS $hlp$
  SELECT concat_ws(' | ', status, attempt_id = pg_temp.attempt('A'), fingerprint = repeat('a', 64), 'blocks ' || date_trunc('minute', lease_until - claimed_at) || ' and ' || (lease_until - claimed_at >= interval '30 seconds'),
                   'kept ' || (expires_at - claimed_at), claimed_at BETWEEN now() AND clock_timestamp(), settled_at)
    FROM public.assistant_requests WHERE user_id = pg_temp.id(p_who)::uuid
$hlp$;
SELECT is((SELECT (lease_until - claimed_at)::text FROM public.assistant_requests WHERE user_id = pg_temp.id('tester')::uuid), '00:00:30', 'a reservation is in force for 30 seconds');
SELECT is(pg_temp.stored('tester'), 'reserved | t | t | blocks 00:00:00 and true | kept 1 day | t', 'it holds the attempt and the hash, and is kept for 24 hours');
SELECT is(pg_temp.claim('tester', 1, 'B'), 'in_progress wait 30 | used 0 | 1 reserved', 'another attempt at the same request has to wait');
SELECT is(pg_temp.claim('tester', 1, 'B', 'b'), 'conflict | used 0 | 1 reserved', 'the same id with other content is a conflict');
SELECT is(pg_temp.claim('tester', 2, 'B'), 'busy wait 30 | used 0 | 1 reserved', 'another request has to wait: an account has one at a time');
SELECT is(pg_temp.start('tester', 1, 'B'), 'not_reserved | used 0 | 1 reserved', 'another attempt cannot start it, and uses nothing');
SELECT is(pg_temp.start('tester', 2, 'A'), 'not_reserved | used 0 | 1 reserved', 'nor can a request be started that was never claimed');
SELECT is(pg_temp.start('tester', 1), 'started ok free lifetime 1 of 3, 2 left | used 1 | 1 started', 'the attempt that reserved it starts it, for one unit');
SELECT is(pg_temp.stored('tester'), 'started | t | t | blocks 00:03:00 and true | kept 1 day | t', 'from then on it blocks for three minutes');
SELECT is(pg_temp.start('tester', 1), 'not_reserved | used 1 | 1 started', 'a second start of the same attempt gives no second permission and uses no second unit');
SELECT is(pg_temp.claim('tester', 1, 'B'), 'in_progress wait 180 | used 1 | 1 started', 'the same request again is in progress, and says how long that can last');
SELECT is(pg_temp.claim('tester', 1, 'B', 'b'), 'conflict | used 1 | 1 started', 'with other content it is still a conflict');
SELECT is(pg_temp.claim('tester', 2, 'B'), 'busy wait 180 | used 1 | 1 started', 'and another request still has to wait');
SELECT is(pg_temp.settle('tester', 1, 'answered'), 'answered | used 1 | 1 answered', 'an answered request keeps its unit');
SELECT is(pg_temp.claim('tester', 1, 'B'), 'answered | used 1 | 1 answered', 'its id says that it was answered, and is never claimed again');
SELECT is(pg_temp.claim('tester', 1, 'B', 'b'), 'conflict | used 1 | 1 answered', 'its id with other content is still a conflict');
SELECT is(pg_temp.start('tester', 1), 'not_reserved | used 1 | 1 answered', 'and it cannot be started again');
SELECT is(pg_temp.claim('tester', 2), 'claimed | used 1 | 1 answered, 2 reserved', 'the request that had to wait can now be claimed');
SELECT is(pg_temp.start('tester', 2), 'started ok free lifetime 2 of 3, 1 left | used 2 | 1 answered, 2 started', 'and started');
SELECT is(pg_temp.settle('tester', 2, 'unanswered'), 'unanswered (unit back) | used 1 | 1 answered, 2 unanswered (unit back)', 'a request without an answer gives its unit back');
SELECT is(pg_temp.claim('tester', 2), 'unanswered (unit back) | used 1 | 1 answered, 2 unanswered (unit back)', 'its id says so, and is never claimed again');
SELECT is(pg_temp.whole('tester', 3, 'answered'), 'started ok free lifetime 2 of 3, 1 left | used 2 | 1 answered, 2 unanswered (unit back), 3 started', 'the unit that went back pays for another request');
SELECT is(pg_temp.whole('tester', 4, 'answered'), 'started ok free lifetime 3 of 3, 0 left | used 3 | 1 answered, 2 unanswered (unit back), 3 answered, 4 started', 'the last unit can be used');
SELECT is(pg_temp.claim('tester', 5), 'claimed | used 3 | 1 answered, 2 unanswered (unit back), 3 answered, 4 answered, 5 reserved', 'when the quota is used up, a request can still be reserved, which is free');
SELECT is(pg_temp.start('tester', 5), 'quota_denied quota_exceeded free lifetime 3 of 3, 0 left | used 3 | 1 answered, 2 unanswered (unit back), 3 answered, 4 answered',
  'but not started: the refusal has the numbers of the quota, and the reservation is gone');
UPDATE public.user_entitlements SET ai_lifetime_quota = 4 WHERE user_id = pg_temp.id('tester')::uuid;
SELECT is(pg_temp.begin('tester', 5), 'started ok free lifetime 4 of 4, 0 left | used 4 | 1 answered, 2 unanswered (unit back), 3 answered, 4 answered, 5 started',
  'an id that was refused for the quota is not used up: it can be made again once there is a unit');

-- A claim and a start under another entitlement, undone afterwards.
CREATE FUNCTION pg_temp.begin_given(p_change text) RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v text;
BEGIN
  EXECUTE format(p_change, pg_temp.id('limited tester'));
  v := pg_temp.begin('limited tester', 1);
  RAISE EXCEPTION USING ERRCODE = 'P0999';
EXCEPTION WHEN SQLSTATE 'P0999' THEN
  RETURN v;
END $hlp$;
SELECT is(pg_temp.begin_given(format('UPDATE public.user_entitlements SET plan_status = %L WHERE user_id = ''%%s''', s)),
  'quota_denied inactive_entitlement free 0 of 0, 0 left | used 0 | nothing stored', 'an entitlement that is not active refuses, and says so: ' || s)
  FROM unnest(ARRAY['past_due', 'canceled', 'incomplete', 'paused']) WITH ORDINALITY AS t(s, n) ORDER BY n;
SELECT is(pg_temp.begin_given(c.change), replace(c.answer, '<reset>', to_char(date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month', 'YYYY-MM-DD HH24:MI')), c.label)
  FROM (VALUES
    (1, $$DELETE FROM public.user_entitlements WHERE user_id = '%s'$$,
        'quota_denied missing_entitlement 0 of 0, 0 left | used 0 | nothing stored', 'an account without an entitlement is refused, and is told so'),
    (2, $$UPDATE public.user_entitlements SET ai_lifetime_quota = 0 WHERE user_id = '%s'$$,
        'quota_denied quota_exceeded free 0 of 0, 0 left | used 0 | nothing stored', 'an entitlement without units is refused'),
    (3, $$UPDATE public.user_entitlements SET plan_status = 'trialing' WHERE user_id = '%s'$$,
        'started ok free lifetime 1 of 15, 14 left | used 1 | 1 started', 'control: a trial may start one'),
    (4, $$UPDATE public.user_entitlements SET plan = 'pro', ai_monthly_quota = 2 WHERE user_id = '%s'$$,
        'started ok pro monthly 1 of 2, 1 left until <reset> | used 1 | 1 started', 'a monthly quota says when it starts again'),
    (5, $$WITH e AS (UPDATE public.user_entitlements SET plan = 'pro', ai_monthly_quota = 2 WHERE user_id = '%s' RETURNING user_id)
          INSERT INTO public.usage_counters (user_id, feature, period_type, period_start, used)
          SELECT user_id, 'ai_analysis', 'monthly', date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC', 2 FROM e$$,
        'quota_denied quota_exceeded pro monthly 2 of 2, 0 left until <reset> | used 2 | nothing stored', 'a monthly quota that is used up says it too')) AS c(n, change, answer, label) ORDER BY c.n;

-- ══ 4. The owner's exemption ════════════════════════════════════════════════
-- The manager is exempt too and has the same two units. It cannot claim, but it
-- can call consume_ai_quota() itself, as every AI function of the app does.
SELECT is(pg_temp.settle('owner', 1, 'answered'), 'answered | used 1 | 1 answered', 'the owner''s first request ends like any other');
SELECT is(
  (SELECT string_agg(split_part(pg_temp.whole('owner', n, 'answered'), ' | ', 1), '; ' ORDER BY n) FROM generate_series(2, 4) n) || ' | ' || pg_temp.state('owner'),
  'started quota_exempt free lifetime 2 of 2, 0 left; started quota_exempt free lifetime 3 of 2, 0 left; started quota_exempt free lifetime 4 of 2, 0 left'
  || ' | used 4 | 1 answered, 2 answered, 3 answered, 4 answered',
  'an exempt account is never refused for its quota, and every start is counted');
SELECT is(
  (SELECT string_agg(pg_temp.run_as('authenticated', pg_temp.id('manager'),
            $$SELECT concat_ws(' ', allowed, reason, plan, period_type, used || ' of ' || quota || ',', remaining || ' left', reset_at) FROM public.consume_ai_quota(auth.uid())$$), '; ' ORDER BY n) FROM generate_series(1, 4) n),
  't quota_exempt free lifetime 1 of 2, 1 left; t quota_exempt free lifetime 2 of 2, 0 left; t quota_exempt free lifetime 3 of 2, 0 left; t quota_exempt free lifetime 4 of 2, 0 left',
  'consume_ai_quota() gives an exempt account the same numbers when it is called directly');
SELECT is(pg_temp.whole('owner', 5, 'unanswered') || ' -> ' || pg_temp.state('owner'),
  'started quota_exempt free lifetime 5 of 2, 0 left | used 5 | 1 answered, 2 answered, 3 answered, 4 answered, 5 started'
  || ' -> used 4 | 1 answered, 2 answered, 3 answered, 4 answered, 5 unanswered (unit back)',
  'an exempt account''s count goes down again when there was no answer');

-- ══ 5. Settlement ═══════════════════════════════════════════════════════════
-- What a settlement may change is left out of this copy of a row.
CREATE FUNCTION pg_temp.claimed_part(p_who text, p_request int) RETURNS jsonb LANGUAGE sql AS $hlp$
  SELECT to_jsonb(r) - 'status' - 'unit_returned' - 'settled_at' FROM public.assistant_requests r WHERE r.user_id = pg_temp.id(p_who)::uuid AND r.request_id = pg_temp.request(p_request)
$hlp$;
SELECT is(pg_temp.begin('second tester', 1), 'started ok free lifetime 1 of 15, 14 left | used 1 | 1 started', 'the second tester starts a request');
CREATE TEMP TABLE settled AS SELECT pg_temp.claimed_part('second tester', 1) AS claimed, NULL::timestamptz AS at;
SELECT is(pg_temp.settle('second tester', 1, 'answered'), 'answered | used 1 | 1 answered', 'answered: the unit stays used');
UPDATE settled SET at = (SELECT settled_at FROM public.assistant_requests WHERE user_id = pg_temp.id('second tester')::uuid);
SELECT is(pg_temp.settle_each('second tester', 1, ARRAY['answered', 'unanswered', 'answered', 'unanswered']), 'answered | used 1 | 1 answered',
  'answered, then anything: the first settlement stands, and no unit goes back');
SELECT is(
  (SELECT concat_ws(' ', settled_at = s.at, settled_at BETWEEN claimed_at AND clock_timestamp(), pg_temp.claimed_part('second tester', 1) = s.claimed) FROM settled s, public.assistant_requests WHERE user_id = pg_temp.id('second tester')::uuid),
  't t t', 'a settlement records its time once, and leaves the claimed part of the row as it was');
SELECT is(pg_temp.begin('second tester', 2), 'started ok free lifetime 2 of 15, 13 left | used 2 | 1 answered, 2 started', 'the second tester starts another one');
SELECT is(pg_temp.settle_each('second tester', 2, ARRAY['unanswered', 'unanswered', 'answered', 'unanswered', 'answered']), 'unanswered (unit back) | used 1 | 1 answered, 2 unanswered (unit back)',
  'unanswered, then anything: exactly one unit goes back, however often it is settled');

-- Another attempt, whose own claim was refused or got lost. 'theirs' is all it learns.
SELECT is(pg_temp.claim('second tester', 3), 'claimed | used 1 | 1 answered, 2 unanswered (unit back), 3 reserved', 'attempt A reserves a request');
SELECT is(pg_temp.settle('second tester', 3, o, 'B', f), 'theirs: ' || answer || ' | used 1 | 1 answered, 2 unanswered (unit back), 3 reserved', 'attempt B cannot end what A reserved: ' || label)
  FROM (VALUES (1, 'unanswered', 'a', 'in_progress', 'the same content'), (2, 'answered', 'a', 'in_progress', 'not as answered either'), (3, 'unanswered', 'b', 'conflict', 'other content under the same id')) AS c(n, o, f, answer, label) ORDER BY n;
SELECT is(pg_temp.start('second tester', 3), 'started ok free lifetime 2 of 15, 13 left | used 2 | 1 answered, 2 unanswered (unit back), 3 started', 'A starts it all the same');
SELECT is(pg_temp.settle('second tester', 3, o, 'B', f), 'theirs: ' || answer || ' | used 2 | 1 answered, 2 unanswered (unit back), 3 started', 'attempt B cannot end what A started, or give its unit back: ' || label)
  FROM (VALUES (1, 'unanswered', 'a', 'in_progress', 'the same content'), (2, 'answered', 'a', 'in_progress', 'not as answered either'), (3, 'unanswered', 'b', 'conflict', 'other content under the same id')) AS c(n, o, f, answer, label) ORDER BY n;
SELECT is(pg_temp.claim('second tester', 4, 'B'), 'busy wait 180 | used 2 | 1 answered, 2 unanswered (unit back), 3 started', 'and the account is still busy with it');
SELECT is(pg_temp.settle('second tester', 3, 'answered'), 'answered | used 2 | 1 answered, 2 unanswered (unit back), 3 answered', 'A ends it, and its unit stays used');
SELECT is(pg_temp.settle('second tester', 3, 'unanswered', 'B') || '; ' || pg_temp.settle('second tester', 2, 'unanswered', 'B') || '; ' || pg_temp.settle('second tester', 3, 'unanswered', 'B', 'b'),
  'theirs: answered | used 2 | 1 answered, 2 unanswered (unit back), 3 answered; theirs: unanswered (unit back) | used 2 | 1 answered, 2 unanswered (unit back), 3 answered; theirs: conflict | used 2 | 1 answered, 2 unanswered (unit back), 3 answered',
  'afterwards B learns how it ended, and gives nothing back');

SELECT is(pg_temp.begin(who, 5), answer, 'two accounts with the same id and the same attempt: the ' || who || ' starts it')
  FROM (VALUES (1, 'second tester', 'started ok free lifetime 3 of 15, 12 left | used 3 | 1 answered, 2 unanswered (unit back), 3 answered, 5 started'),
               (2, 'third tester', 'started ok free lifetime 1 of 15, 14 left | used 1 | 5 started')) AS c(n, who, answer) ORDER BY n;
SELECT is(pg_temp.settle('second tester', 5, 'unanswered') || '; ' || pg_temp.claim('third tester', 5),
  'unanswered (unit back) | used 2 | 1 answered, 2 unanswered (unit back), 3 answered, 5 unanswered (unit back); in_progress wait 180 | used 1 | 5 started',
  'one account''s settlement leaves the other''s request in progress and its unit used');
SELECT is(pg_temp.settle('third tester', 5, 'answered') || '; ' || pg_temp.claim('second tester', 5),
  'answered | used 1 | 5 answered; unanswered (unit back) | used 2 | 1 answered, 2 unanswered (unit back), 3 answered, 5 unanswered (unit back)', 'and the other way round');

SELECT is(pg_temp.begin('third tester', 6), 'started ok free lifetime 2 of 15, 13 left | used 2 | 5 answered, 6 started', 'the third tester starts a request');
DELETE FROM public.usage_counters WHERE user_id = pg_temp.id('third tester')::uuid;
SELECT is(pg_temp.settle('third tester', 6, 'unanswered'), 'unanswered | used 0 | 5 answered, 6 unanswered', 'a refund that finds no counter is not reported as a unit that went back');
INSERT INTO public.usage_counters (user_id, feature, period_type, period_start, used) VALUES (pg_temp.id('third tester')::uuid, 'ai_analysis', 'lifetime', 'epoch', 2);
SELECT is(pg_temp.settle('third tester', 6, 'unanswered'), 'unanswered | used 2 | 5 answered, 6 unanswered', 'and it is not tried again when there is a counter later');

SELECT is(pg_temp.begin('third tester', 7), 'started ok free lifetime 3 of 15, 12 left | used 3 | 5 answered, 6 unanswered, 7 started', 'the third tester starts another one');
SELECT is(pg_temp.run_as('service_role', NULL, format('SELECT outcome FROM public.settle_assistant_request(%L, %L, %L, %L, %L)', c.who, c.request, c.attempt, c.fingerprint, c.outcome)), '22023 assistant_invalid_request', 'a settlement is refused: ' || c.label)
  FROM (VALUES
    (1, NULL,                       pg_temp.request(7), pg_temp.attempt('A'), repeat('a', 64), 'unanswered',  'no account'),
    (2, pg_temp.id('third tester'), NULL,               pg_temp.attempt('A'), repeat('a', 64), 'unanswered',  'no request id'),
    (3, pg_temp.id('third tester'), pg_temp.request(7), NULL,                 repeat('a', 64), 'unanswered',  'no attempt'),
    (4, pg_temp.id('third tester'), pg_temp.request(7), pg_temp.attempt('A'), NULL,            'unanswered',  'no fingerprint'),
    (5, pg_temp.id('third tester'), pg_temp.request(7), pg_temp.attempt('A'), 'metformin',     'unanswered',  'words in place of a fingerprint'),
    (6, pg_temp.id('third tester'), pg_temp.request(7), pg_temp.attempt('A'), repeat('a', 64), NULL,          'no outcome'),
    (7, pg_temp.id('third tester'), pg_temp.request(7), pg_temp.attempt('A'), repeat('a', 64), 'reserved',    'back to reserved'),
    (8, pg_temp.id('third tester'), pg_temp.request(7), pg_temp.attempt('A'), repeat('a', 64), 'interrupted', 'interrupted, which only a claim decides'),
    (9, pg_temp.id('third tester'), pg_temp.request(7), pg_temp.attempt('A'), repeat('a', 64), 'Unanswered',  'an outcome in another spelling')) AS c(n, who, request, attempt, fingerprint, outcome, label) ORDER BY c.n;
SELECT is(pg_temp.state('third tester'), 'used 3 | 5 answered, 6 unanswered, 7 started', 'control: a refused settlement changed nothing');

-- ══ 6. What comes late ══════════════════════════════════════════════════════
SELECT is(pg_temp.claim('late tester', 1), 'claimed | used 0 | 1 reserved', 'the late tester reserves a request');
SELECT is(pg_temp.settle_each('late tester', 1, ARRAY['unanswered', 'answered', 'unanswered']), 'cancelled | used 0 | 1 cancelled', 'a reservation that is given up is cancelled, whatever follows: there is no unit to give back');
SELECT is(pg_temp.start('late tester', 1), 'not_reserved | used 0 | 1 cancelled', 'a start that arrives after that is refused, and uses nothing');
SELECT is(pg_temp.claim('late tester', 1, 'B'), 'cancelled | used 0 | 1 cancelled', 'another attempt at it is told that it was cancelled');
SELECT is(pg_temp.claim('late tester', 2), 'claimed | used 0 | 1 cancelled, 2 reserved', 'the account can go on at once');
SELECT is(pg_temp.settle('late tester', 2, 'answered'), 'cancelled | used 0 | 1 cancelled, 2 cancelled', 'what was never started cannot have been answered');
SELECT is(pg_temp.settle('late tester', 3, 'unanswered'), 'cancelled | used 0 | 1 cancelled, 2 cancelled, 3 cancelled', 'a request that is not there is recorded as cancelled: its claim may still be on its way');
SELECT is(pg_temp.claim('late tester', 3), 'cancelled | used 0 | 1 cancelled, 2 cancelled, 3 cancelled', 'a claim that arrives after its settlement is refused, and nothing stays behind');
SELECT is(pg_temp.start('late tester', 3), 'not_reserved | used 0 | 1 cancelled, 2 cancelled, 3 cancelled', 'so there is nothing to start');
SELECT is(pg_temp.claim('late tester', 3, 'B') || '; ' || pg_temp.claim('late tester', 3, 'B', 'b'),
  'cancelled | used 0 | 1 cancelled, 2 cancelled, 3 cancelled; conflict | used 0 | 1 cancelled, 2 cancelled, 3 cancelled', 'another attempt at it is refused too, and other content under its id is a conflict');
SELECT is(
  (SELECT concat_ws(' | ', attempt_id = pg_temp.attempt('A'), fingerprint = repeat('a', 64), settled_at = claimed_at, 'kept ' || (expires_at - claimed_at)) FROM public.assistant_requests WHERE user_id = pg_temp.id('late tester')::uuid AND request_id = pg_temp.request(3)),
  't | t | t | kept 1 day', 'such a row has the attempt and the hash of the settlement, and is kept for 24 hours like any other');
SELECT is(pg_temp.settle('late tester', 4, 'answered'), 'theirs: unknown | used 0 | 1 cancelled, 2 cancelled, 3 cancelled', 'an answer to a request that is not there records nothing');
SELECT is(pg_temp.settle('unknown account', 1, 'unanswered'), 'theirs: unknown | used 0 | nothing stored', 'nor is anything recorded for an account that does not exist');
SELECT is(pg_temp.begin('late tester', 5), 'started ok free lifetime 1 of 15, 14 left | used 1 | 1 cancelled, 2 cancelled, 3 cancelled, 5 started', 'control: the account still starts a request, for its first unit');

-- ══ 7. A request that is never settled ══════════════════════════════════════
SELECT is(pg_temp.claim('slow tester', 1), 'claimed | used 0 | 1 reserved', 'the slow tester reserves a request, and nothing more is heard of it');
SELECT pg_temp.wait('slow tester', 1, '31 seconds');
SELECT is(pg_temp.start('slow tester', 1), 'not_reserved | used 0 | 1 reserved', 'after its 30 seconds it can no longer be started');
SELECT is(pg_temp.claim('slow tester', 2), 'claimed | used 0 | 1 cancelled, 2 reserved', 'the next claim marks it cancelled and is claimed itself; nothing was used');
SELECT is(pg_temp.claim('slow tester', 1) || '; ' || pg_temp.settle('slow tester', 1, 'unanswered') || '; ' || pg_temp.start('slow tester', 1),
  'cancelled | used 0 | 1 cancelled, 2 reserved; cancelled | used 0 | 1 cancelled, 2 reserved; not_reserved | used 0 | 1 cancelled, 2 reserved', 'whatever arrives for it later changes nothing');
SELECT is(pg_temp.start('slow tester', 2), 'started ok free lifetime 1 of 15, 14 left | used 1 | 1 cancelled, 2 started', 'the slow tester starts the second one, and nothing more is heard of that either');
SELECT pg_temp.wait('slow tester', 2, '120 seconds');
SELECT is(pg_temp.claim('slow tester', 3), 'busy wait 60 | used 1 | 1 cancelled, 2 started', 'after two minutes it still blocks, for the minute that is left');
SELECT pg_temp.wait('slow tester', 2, '61 seconds');
SELECT is(pg_temp.begin('slow tester', 3), 'started ok free lifetime 2 of 15, 13 left | used 2 | 1 cancelled, 2 interrupted, 3 started',
  'after three minutes the next claim marks it interrupted and goes ahead; the unit of the lost request stays used, because nobody knows whether the model was called');
SELECT is(pg_temp.claim('slow tester', 2), 'interrupted | used 2 | 1 cancelled, 2 interrupted, 3 started', 'an interrupted id is never claimed again');
SELECT is(pg_temp.settle('slow tester', 2, 'unanswered', 'B'), 'theirs: interrupted | used 2 | 1 cancelled, 2 interrupted, 3 started', 'another attempt cannot give its unit back');
SELECT is(pg_temp.settle_each('slow tester', 2, ARRAY['unanswered', 'unanswered', 'answered']), 'unanswered (unit back) | used 1 | 1 cancelled, 2 unanswered (unit back), 3 started',
  'a late settlement of its own still decides: the unit goes back once, and the running request is not touched');
SELECT pg_temp.wait('slow tester', 3, '181 seconds');
SELECT is(pg_temp.claim('slow tester', 3), 'interrupted | used 1 | 1 cancelled, 2 unanswered (unit back), 3 interrupted', 'the same id sent again after its three minutes is interrupted, not claimed');
SELECT is(pg_temp.settle_each('slow tester', 3, ARRAY['answered', 'unanswered']), 'answered | used 1 | 1 cancelled, 2 unanswered (unit back), 3 answered', 'a late answer decides too, and the unit stays used');
SELECT is(pg_temp.begin('slow tester', 4), 'started ok free lifetime 2 of 15, 13 left | used 2 | 1 cancelled, 2 unanswered (unit back), 3 answered, 4 started', 'the slow tester starts once more');
SELECT pg_temp.wait('slow tester', 4, '181 seconds');
SELECT is(pg_temp.settle('slow tester', 4, 'unanswered'), 'unanswered (unit back) | used 1 | 1 cancelled, 2 unanswered (unit back), 3 answered, 4 unanswered (unit back)', 'a settlement after three minutes that no claim noticed decides as well');
SELECT pg_temp.wait('third tester', 7, '181 seconds');
SELECT is(split_part(pg_temp.whole('slow tester', 5, 'answered'), ' ', 1) || '; ' || pg_temp.state('third tester'), 'started; used 3 | 5 answered, 6 unanswered, 7 started',
  'a claim marks only its own account''s requests');

-- ══ 8. After 24 hours ═══════════════════════════════════════════════════════
SELECT pg_temp.plant('old tester', c.request, c.status, c.age::interval)
  FROM (VALUES (1, 'answered', '25 hours'), (2, 'unanswered', '30 hours'), (3, 'interrupted', '2 days'), (4, 'started', '24 hours 1 second'), (5, 'answered', '23 hours 55 minutes'), (6, 'cancelled', '24 hours 1 second')) AS c(request, status, age);
SELECT pg_temp.plant('second tester', 6, 'answered', '25 hours');
SELECT is(pg_temp.begin('old tester', 1), 'started ok free lifetime 1 of 15, 14 left | used 1 | 1 started, 5 answered',
  'a claim deletes the account''s own expired requests, whatever their status, and keeps a younger one; an expired id is new again');
SELECT is(pg_temp.state('second tester'), 'used 2 | 1 answered, 2 unanswered (unit back), 3 answered, 5 unanswered (unit back), 6 answered', 'a claim does not delete an expired request of another account');

-- 130 more expired requests of three accounts, one of which may not even claim.
-- A younger request of a fourth account has the same id as the oldest of them.
SELECT pg_temp.plant(CASE n % 3 WHEN 0 THEN 'old tester' WHEN 1 THEN 'tester' ELSE 'ordinary user' END, n, 'answered', interval '26 hours' + n * interval '1 minute') FROM generate_series(1001, 1130) n;
SELECT pg_temp.plant('third tester', 1130, 'answered', '1 hour');
SELECT is(pg_temp.begin('limited tester', 1), 'started ok free lifetime 1 of 15, 14 left | used 1 | 1 started', 'a fifth account starts a request');
CREATE TEMP TABLE before_sweep AS
SELECT user_id, request_id, expires_at <= now() AS expired, row_number() OVER (ORDER BY expires_at) AS place FROM public.assistant_requests;
-- What was deleted since then: how many, only expired ones, the oldest ones, of how many accounts.
CREATE FUNCTION pg_temp.swept() RETURNS text LANGUAGE sql AS $hlp$
  SELECT concat_ws(', ', count(*) || ' deleted', 'expired ' || bool_and(b.expired), 'the oldest ' || (max(b.place) = count(*)), count(DISTINCT b.user_id) || ' accounts',
                   (SELECT count(*) FROM public.assistant_requests r WHERE r.expires_at <= now()) || ' expired left')
    FROM before_sweep b WHERE NOT EXISTS (SELECT 1 FROM public.assistant_requests r WHERE r.user_id = b.user_id AND r.request_id = b.request_id)
$hlp$;
SELECT is(pg_temp.settle('limited tester', 1, 'answered'), 'answered | used 1 | 1 answered', 'its settlement answers for its own request, whatever else it deletes');
SELECT is(pg_temp.swept(), '100 deleted, expired true, the oldest true, 3 accounts, 31 expired left', 'it deletes the 100 oldest expired requests, of any account, and no other');
SELECT is(pg_temp.settle('limited tester', 1, 'answered') || ': ' || pg_temp.swept(), 'answered | used 1 | 1 answered: 131 deleted, expired true, the oldest true, 4 accounts, 0 expired left',
  'a repeated settlement deletes the rest, and still no request that has not expired');
-- The limit must hold whatever plan is chosen. Behind a table that was emptied and
-- analyzed the planner expects no expired request at all, and may then run a limited
-- subquery again for every row. The requests are stored oldest first, as time stores
-- them, so each run would find the next one to delete, and none would be left. ANALYZE
-- stores two counts that the ROLLBACK does not undo; the next ANALYZE of the table
-- corrects them.
CREATE FUNCTION pg_temp.left_behind_an_emptied_table() RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v text;
BEGIN
  DELETE FROM public.assistant_requests;
  ANALYZE public.assistant_requests;
  PERFORM pg_temp.plant('ordinary user', n, 'answered', interval '30 hours' - n * interval '1 minute') FROM generate_series(1, 250) n;
  PERFORM pg_temp.plant('limited tester', 2, 'started', '1 minute');
  PERFORM pg_temp.settle('limited tester', 2, 'answered');
  SELECT count(*) || ' of 250 left' INTO v FROM public.assistant_requests WHERE expires_at <= now();
  RAISE EXCEPTION USING ERRCODE = 'P0999';
EXCEPTION WHEN SQLSTATE 'P0999' THEN
  RETURN v;
END $hlp$;
SELECT is(pg_temp.left_behind_an_emptied_table(), '150 of 250 left', 'it deletes 100 and no more behind an emptied table too');

SELECT pg_temp.plant('slow tester', 8, 'started', '25 hours');
SELECT is(pg_temp.settle('slow tester', 8, 'unanswered'), 'unanswered (unit back) | used 1 | 1 cancelled, 2 unanswered (unit back), 3 answered, 4 unanswered (unit back), 5 answered',
  'a request that is settled after 24 hours gives its unit back and is deleted in the same call');
SELECT is(pg_temp.settle('slow tester', 8, 'unanswered'), 'cancelled | used 1 | 1 cancelled, 2 unanswered (unit back), 3 answered, 4 unanswered (unit back), 5 answered, 8 cancelled', 'and cannot give it back again');

-- ══ 9. Nobody else ══════════════════════════════════════════════════════════
SELECT is(
  (SELECT string_agg(DISTINCT pg_temp.run_as(r, pg_temp.id('tester'), s), '; ') || ' x ' || count(*)
     FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r
    CROSS JOIN unnest(ARRAY['SELECT count(*)::text FROM public.assistant_requests',
                            'WITH w AS (INSERT INTO public.assistant_requests SELECT * FROM public.assistant_requests WHERE false) SELECT ''written''',
                            'WITH w AS (INSERT INTO public.assistant_requests (user_id) VALUES (auth.uid())) SELECT ''written''',
                            'WITH w AS (UPDATE public.assistant_requests SET status = ''unanswered'') SELECT ''written''',
                            'WITH w AS (DELETE FROM public.assistant_requests) SELECT ''written''']) s),
  '42501 permission denied for table assistant_requests x 15', 'no role can read or write the table, the server included');
SELECT is(
  (SELECT string_agg(concat_ws(' ', r, p), ', ') FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) p
    WHERE has_table_privilege(r, 'public.assistant_requests', p)),
  NULL, 'no role has any other privilege on it, TRUNCATE included');
SELECT is(pg_temp.run_as(r, pg_temp.id('tester'), format('SELECT outcome FROM public.settle_assistant_request(%L, %L, %L, %L, ''unanswered'')', pg_temp.id('tester'), pg_temp.request(5), pg_temp.attempt('A'), repeat('a', 64))),
  '42501 permission denied for function settle_assistant_request', r || ' cannot settle, not even its own request')
  FROM unnest(ARRAY['anon', 'authenticated']) r;
SELECT is(pg_temp.run_as(r, pg_temp.id('tester'), format('SELECT outcome FROM public.claim_assistant_request(%L, %L, %L)', pg_temp.request(6), pg_temp.attempt('A'), repeat('a', 64)))
  || '; ' || pg_temp.run_as(r, pg_temp.id('tester'), format('SELECT outcome FROM public.start_assistant_request(%L, %L)', pg_temp.request(6), pg_temp.attempt('A'))),
  '42501 permission denied for function claim_assistant_request; 42501 permission denied for function start_assistant_request', r || ' can neither claim nor start')
  FROM unnest(ARRAY['anon', 'service_role']) r;
SELECT is(pg_temp.state('tester'), 'used 4 | 1 answered, 2 unanswered (unit back), 3 answered, 4 answered, 5 started', 'control: the tester''s requests and units are as they were');

GRANT SELECT, INSERT, UPDATE, DELETE ON public.assistant_requests TO authenticated;
SELECT is(
  (SELECT string_agg(pg_temp.run_as('authenticated', pg_temp.id('tester'), s), '; ' ORDER BY n) FROM unnest(ARRAY[
     'SELECT ''sees '' || count(*) FROM public.assistant_requests',
     'WITH w AS (UPDATE public.assistant_requests SET unit_returned = unit_returned RETURNING 1) SELECT ''changes '' || count(*) FROM w',
     'WITH w AS (DELETE FROM public.assistant_requests RETURNING 1) SELECT ''deletes '' || count(*) FROM w',
     format('WITH w AS (INSERT INTO public.assistant_requests VALUES (auth.uid(), %L, %L, %L, ''answered'', false, now(), now() + interval ''1 minute'', now(), now() + interval ''1 day'')) SELECT ''written''', pg_temp.request(6), pg_temp.attempt('A'), repeat('a', 64))
   ]) WITH ORDINALITY AS t(s, n)),
  'sees 0; changes 0; deletes 0; 42501 new row violates row-level security policy for table "assistant_requests"',
  'RLS alone still keeps a tester out if a grant is ever added by mistake, the own rows included');
REVOKE SELECT, INSERT, UPDATE, DELETE ON public.assistant_requests FROM authenticated;

-- A row that is stored directly and undone: 'stored', or what refused it. Each
-- change breaks one rule and no other.
CREATE FUNCTION pg_temp.store(p_change jsonb) RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_state text; v_constraint text;
BEGIN
  INSERT INTO public.assistant_requests
  SELECT * FROM jsonb_populate_record(NULL::public.assistant_requests, jsonb_build_object(
    'user_id', pg_temp.id('ordinary user'), 'request_id', pg_temp.request(1), 'attempt_id', pg_temp.attempt('A'), 'fingerprint', repeat('0a', 32), 'status', 'answered', 'unit_returned', false,
    'claimed_at', '2026-12-31T10:00:00Z', 'lease_until', '2026-12-31T10:03:00Z', 'settled_at', '2026-12-31T10:01:00Z', 'expires_at', '2027-01-01T10:00:00Z') || p_change);
  RAISE EXCEPTION USING ERRCODE = 'P0999';
EXCEPTION
  WHEN SQLSTATE 'P0999' THEN RETURN 'stored';
  WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_constraint = CONSTRAINT_NAME;
    RETURN v_state || ' ' || v_constraint;
END $hlp$;
SELECT is(pg_temp.store(c.change), c.answer, c.label)
  FROM (VALUES
    ( 1, '{}'::jsonb,                                        'stored',                                                   'control: an answered request can be stored'),
    ( 2, '{"status": "reserved", "settled_at": null}',       'stored',                                                   'control: so can a reserved one'),
    ( 3, '{"status": "started", "settled_at": null}',        'stored',                                                   'control: and a started one'),
    ( 4, '{"status": "cancelled"}',                          'stored',                                                   'control: and a cancelled one'),
    ( 5, '{"status": "interrupted"}',                        'stored',                                                   'control: and an interrupted one'),
    ( 6, '{"status": "unanswered", "unit_returned": true}',  'stored',                                                   'control: and an unanswered one whose unit went back'),
    ( 7, jsonb_build_object('user_id', pg_temp.id('tester'), 'request_id', pg_temp.request(6), 'status', 'reserved', 'settled_at', NULL),
                                                             '23505 assistant_requests_one_pending',                     'the index alone refuses a reservation beside a started request'),
    ( 8, jsonb_build_object('user_id', pg_temp.id('tester'), 'request_id', pg_temp.request(6), 'status', 'started', 'settled_at', NULL),
                                                             '23505 assistant_requests_one_pending',                     'and a second started one'),
    ( 9, jsonb_build_object('user_id', pg_temp.id('tester')), '23505 assistant_requests_pkey',                           'an account has an id once'),
    (10, jsonb_build_object('user_id', pg_temp.id('unknown account')), '23503 assistant_requests_user_id_fkey',          'a request belongs to an account that exists'),
    (11, '{"attempt_id": null}',                             '23502 ',                                                   'and to an attempt'),
    (12, jsonb_build_object('fingerprint', 'metformin and lactic acidosis'), '23514 assistant_requests_fingerprint',     'words are not a fingerprint'),
    (13, jsonb_build_object('fingerprint', repeat('0A', 32)), '23514 assistant_requests_fingerprint',                    'nor are capitals'),
    (14, jsonb_build_object('fingerprint', repeat('0a', 31)), '23514 assistant_requests_fingerprint',                    'nor is a shorter hash'),
    (15, jsonb_build_object('fingerprint', repeat('0a', 32) || E'\n'), '23514 assistant_requests_fingerprint',          'nor a hash with a line break behind it'),
    (16, '{"status": "pending"}',                            '23514 assistant_requests_status',                          'there are six statuses and no seventh'),
    (17, '{"unit_returned": true}',                          '23514 assistant_requests_returned_only_unanswered',        'the unit of an answered request does not go back'),
    (18, '{"unit_returned": true, "status": "interrupted"}', '23514 assistant_requests_returned_only_unanswered',        'nor that of an interrupted one'),
    (19, '{"unit_returned": true, "status": "cancelled"}',   '23514 assistant_requests_returned_only_unanswered',        'a cancelled one has none to give back'),
    (20, '{"unit_returned": true, "status": "started", "settled_at": null}', '23514 assistant_requests_returned_only_unanswered', 'a started one has not given it back'),
    (21, '{"status": "reserved"}',                           '23514 assistant_requests_settled',                         'a reserved request has no end'),
    (22, '{"status": "started"}',                            '23514 assistant_requests_settled',                         'nor has a started one'),
    (23, '{"settled_at": null}',                             '23514 assistant_requests_settled',                         'every other request has one'),
    (24, '{"lease_until": "2026-12-31T10:00:00Z"}',          '23514 assistant_requests_times',                           'a request blocks for some time'),
    (25, '{"expires_at": "2026-12-31T10:03:00Z"}',           '23514 assistant_requests_times',                           'and is kept for longer than it blocks')) AS c(n, change, answer, label) ORDER BY c.n;

-- ══ 10. The usage log ═══════════════════════════════════════════════════════
SELECT is(
  (SELECT string_agg(conname || ' ' || pg_get_constraintdef(oid), '; ' ORDER BY conname) FROM pg_constraint
    WHERE conrelid = 'public.ai_provider_usage_events'::regclass AND conname IN ('ai_provider_usage_events_operation', 'ai_provider_usage_events_selection_source')),
  'ai_provider_usage_events_operation CHECK ((operation = ANY (ARRAY[''analyze''::text, ''suggest''::text, ''ask''::text]))); '
  || 'ai_provider_usage_events_selection_source CHECK ((model_selection_source = ANY (ARRAY[''system_default''::text, ''user_preference''::text, ''request''::text])))',
  'the log knows three operations and three sources of the model');
-- An event as the server writes it: 'stored', or the error.
CREATE FUNCTION pg_temp.log(p_operation text, p_source text) RETURNS text LANGUAGE sql AS $hlp$
  SELECT split_part(pg_temp.run_as('service_role', NULL, format($sql$
    WITH w AS (INSERT INTO public.ai_provider_usage_events
      (occurred_at, user_id, telemetry_version, operation, provider, provider_model, model_selection_source, reasoning_source, provider_outcome, provider_attempts, operation_outcome,
       usage_status, input_tokens, cached_input_tokens, output_tokens, reasoning_output_tokens, provider_total_tokens, has_unmodeled_usage, cost_status)
      VALUES (now(), %L, 1, %L, 'google', 'gemini-flash-latest', %L, 'provider_default_fallback', 'completed', 1, 'succeeded', 'reported', 1200, 0, 190, 40, 1390, false, 'unpriced'))
    SELECT 'stored' $sql$, pg_temp.id('tester'), p_operation, p_source)), ' (Failing row', 1)
$hlp$;
SELECT is(
  (SELECT string_agg(DISTINCT pg_temp.log(o, s), '; ') || ' x ' || count(*) FROM unnest(ARRAY['analyze', 'suggest', 'ask']) o CROSS JOIN unnest(ARRAY['system_default', 'user_preference', 'request']) s),
  'stored x 9', 'each of them can be stored with each other, the old ones included');
SELECT is(
  (SELECT string_agg(DISTINCT pg_temp.log(o, 'request'), '; ') FROM unnest(ARRAY['Ask', 'ask ', 'chat', 'export', '']) o),
  '23514 new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_operation"', 'any other operation is refused');
SELECT is(
  (SELECT string_agg(DISTINCT pg_temp.log('ask', s), '; ') FROM unnest(ARRAY['Request', 'request ', 'server', 'default', '']) s),
  '23514 new row for relation "ai_provider_usage_events" violates check constraint "ai_provider_usage_events_selection_source"', 'any other source is refused');

-- ══ 11. Deleting an account ═════════════════════════════════════════════════
SELECT is(pg_temp.begin('second tester', 7), 'started ok free lifetime 3 of 15, 12 left | used 3 | 1 answered, 2 unanswered (unit back), 3 answered, 5 unanswered (unit back), 7 started', 'an account with ended and started requests');
CREATE TEMP TABLE other_requests AS SELECT * FROM public.assistant_requests WHERE user_id <> pg_temp.id('second tester')::uuid;
DELETE FROM auth.users WHERE id = pg_temp.id('second tester')::uuid;
SELECT is(pg_temp.state('second tester'), 'used 0 | nothing stored', 'deleting the account deletes its requests, the started one included');
SELECT results_eq('SELECT * FROM public.assistant_requests ORDER BY user_id, request_id', 'SELECT * FROM other_requests ORDER BY user_id, request_id', 'and nobody else''s');
SELECT is(pg_temp.claim('second tester', 8) || '; ' || pg_temp.start('second tester', 7), '42501 assistant_pilot_not_enabled | used 0 | nothing stored; 42501 assistant_pilot_not_enabled | used 0 | nothing stored', 'a token that outlives its account claims and starts nothing');
SELECT is(pg_temp.settle('second tester', 7, 'unanswered'), 'theirs: unknown | used 0 | nothing stored', 'and the late end of its last request finds nothing and records nothing');

SELECT * FROM finish();
ROLLBACK;
