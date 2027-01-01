-- PAPERLUME-AI-RESEARCH-ASSISTANT-001C suite 042 (C66): one paid request of an
-- account at a time, and one unit of the AI quota for each.
--
--   1. what the migration created: a table with RLS forced, without a policy or
--      a grant, whose nine columns have no room for content; and two functions,
--      each for one role;
--   2. who may claim: the owner by role and the enrolled, nobody else; a refusal
--      comes before the request is read, and consumes and stores nothing;
--   3. an ordinary tester: one unit for each request id, whatever is sent again,
--      one request at a time, and the refusals of consume_ai_quota() unchanged;
--   4. the owner's exemption: every claim is counted and none is refused, exactly
--      as when consume_ai_quota() is called directly;
--   5. settlement: the first one decides, and a unit goes back at most once;
--   6. a request that is never settled blocks its account for 180 seconds and
--      keeps its unit, and a late settlement still decides;
--   7. after 24 hours a request is deleted: the account's own by its next claim,
--      and up to 100 of any account by a settlement;
--   8. nobody else reaches the table, and the table refuses what the two
--      functions would never write;
--   9. the usage log accepts the third operation and the third source, and still
--      nothing else;
--  10. deleting an account deletes its requests and nobody else's.
--
-- NOT here: claims that arrive at the same moment. They need several sessions,
-- and a suite is one transaction. They are tested through the Data API.
--
-- Suite 004 owns the quota functions, 003, 015 and 026 the grants, 008 the
-- deletion cascade of every table and 040 the rest of the pilot's gate.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials. Everything is undone by the ROLLBACK.

BEGIN;
-- C61: the strongest lock this suite needs, before section 8 changes the table's
-- catalog row (it adds a grant and takes it away again).
LOCK TABLE public.assistant_requests IN ACCESS EXCLUSIVE MODE;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- Section 7 counts expired requests of all accounts, so a row that local use left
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
                    'limited tester', 'second tester', 'third tester', 'slow tester', 'old tester']) WITH ORDINALITY AS p(who, n);
CREATE FUNCTION pg_temp.id(p_who text) RETURNS text LANGUAGE sql AS $$ SELECT id FROM people WHERE who = p_who $$;

-- Requests are numbered. Request 1 has the same id for every account, as if two
-- browsers had made the same one.
CREATE FUNCTION pg_temp.request(p_n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('42000000-0000-0000-0001-' || lpad(p_n::text, 12, '0'))::uuid $$;

-- What an account has used and stored: 'used 1 | 1 answered, 2 pending'.
CREATE FUNCTION pg_temp.state(p_who text) RETURNS text LANGUAGE sql AS $hlp$
  SELECT 'used ' || (SELECT coalesce(sum(u.used), 0) FROM public.usage_counters u WHERE u.user_id = pg_temp.id(p_who)::uuid)
      || ' | ' || (SELECT coalesce(string_agg(right(r.request_id::text, 4)::int || ' ' || r.status || CASE WHEN r.unit_returned THEN ' (unit back)' ELSE '' END, ', ' ORDER BY r.request_id), 'nothing stored')
                     FROM public.assistant_requests r WHERE r.user_id = pg_temp.id(p_who)::uuid)
$hlp$;

-- A claim by p_who, then what the account has used and stored. The wait is rounded
-- to half a minute, because the suite takes time itself.
CREATE FUNCTION pg_temp.claim(p_who text, p_request int, p_fingerprint text DEFAULT 'a') RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_answer text;
BEGIN
  v_answer := pg_temp.run_as('authenticated', pg_temp.id(p_who), format(
    $sql$SELECT (SELECT concat_ws(' ', outcome, reason, plan, period_type, used || ' of ' || quota || ',', remaining || ' left',
                                  'until ' || to_char(reset_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'), 'wait ' || round(retry_after_seconds / 30.0) * 30)
                   FROM public.claim_assistant_request(%L, %L))$sql$, pg_temp.request(p_request), repeat(p_fingerprint, 64)));
  RETURN v_answer || ' | ' || pg_temp.state(p_who);
END $hlp$;

-- A settlement by the server, then what the account has used and stored.
CREATE FUNCTION pg_temp.settle(p_who text, p_request int, p_outcome text) RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_answer text;
BEGIN
  v_answer := pg_temp.run_as('service_role', NULL, format(
    $sql$SELECT (SELECT status || CASE unit_returned WHEN true THEN ' (unit back)' WHEN false THEN '' END
                   FROM public.settle_assistant_request(%L, %L, %L))$sql$, pg_temp.id(p_who), pg_temp.request(p_request), p_outcome));
  RETURN v_answer || ' | ' || pg_temp.state(p_who);
END $hlp$;

-- A whole request, of which the claim's answer is returned.
CREATE FUNCTION pg_temp.claim_and_settle(p_who text, p_request int, p_outcome text) RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v_answer text;
BEGIN
  v_answer := pg_temp.claim(p_who, p_request);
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

-- A stored request that was claimed p_age ago, as the two functions leave one.
CREATE FUNCTION pg_temp.plant(p_who text, p_request int, p_status text, p_age interval) RETURNS void LANGUAGE sql AS $hlp$
  INSERT INTO public.assistant_requests (user_id, request_id, fingerprint, status, claimed_at, lease_until, settled_at, expires_at)
  SELECT pg_temp.id(p_who)::uuid, pg_temp.request(p_request), repeat('a', 64), p_status,
         t, t + interval '180 seconds', CASE WHEN p_status <> 'pending' THEN t + interval '20 seconds' END, t + interval '24 hours'
    FROM (SELECT now() - p_age) AS claimed(t)
$hlp$;

-- ── Fixtures ────────────────────────────────────────────────────────────────
SELECT plan(127);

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
  'user_id uuid not null, request_id uuid not null, fingerprint text not null, status text not null, unit_returned boolean not null, '
  || 'claimed_at timestamp with time zone not null, lease_until timestamp with time zone not null, settled_at timestamp with time zone, expires_at timestamp with time zone not null',
  'a row holds who, which id, a keyed hash, how it ended and when: a new column has to be reviewed here, because none may hold a question or an answer');
SELECT is(
  (SELECT string_agg(i.indexrelid::regclass::text || CASE WHEN i.indisunique THEN ' unique' ELSE '' END || ' ' || regexp_replace(pg_get_indexdef(i.indexrelid), '^.* USING ', ''), '; ' ORDER BY i.indexrelid::regclass::text)
     FROM pg_index i WHERE i.indrelid = to_regclass('public.assistant_requests')),
  'assistant_requests_expires_at btree (expires_at); assistant_requests_one_pending unique btree (user_id) WHERE (status = ''pending''::text); assistant_requests_pkey unique btree (user_id, request_id)',
  'three indexes: the key, one pending request for each account, and the expiry');
SELECT is(
  (SELECT string_agg(concat_ws(' | ', p.oid::regprocedure, pg_get_userbyid(p.proowner), CASE WHEN p.prosecdef THEN 'definer' END, array_to_string(p.proconfig, ','), p.proacl), '; ' ORDER BY p.proname)
     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE '%assistant_request%'),
  'claim_assistant_request(uuid,text) | postgres | definer | search_path=public, pg_temp | {postgres=X/postgres,authenticated=X/postgres}; '
  || 'settle_assistant_request(uuid,uuid,text) | postgres | definer | search_path=public, pg_temp | {postgres=X/postgres,service_role=X/postgres}',
  'one function is for signed-in users and one for the server');

-- ══ 2. Who may claim ════════════════════════════════════════════════════════
SELECT is(pg_temp.claim(who, 1), '42501 assistant_pilot_not_enabled | used 0 | nothing stored', 'refused, with nothing consumed or stored: ' || who)
  FROM people WHERE who IN ('manager', 'ordinary user', 'revoked tester', 'unknown account') ORDER BY n;
SELECT is(pg_temp.run_as('authenticated', NULL, format('SELECT outcome FROM public.claim_assistant_request(%L, %L)', pg_temp.request(1), repeat('a', 64))),
  '42501 assistant_auth_required', 'refused: a call without a session');
SELECT is(pg_temp.run_as('authenticated', c.id, 'SELECT outcome FROM public.claim_assistant_request(NULL, NULL)'), c.refusal, c.label)
  FROM (VALUES (1, pg_temp.id('ordinary user'), '42501 assistant_pilot_not_enabled', 'an unauthorized caller learns nothing about the request format: the refusal comes first'),
               (2, NULL, '42501 assistant_auth_required', 'and so does a caller without a session')) AS c(n, id, refusal, label) ORDER BY c.n;
SELECT is(pg_temp.run_as('authenticated', pg_temp.id('tester'), format('SELECT outcome FROM public.claim_assistant_request(%L, %L)', c.request, c.fingerprint)),
  '22023 assistant_invalid_request', 'refused as malformed: ' || c.label)
  FROM (VALUES
    (1, NULL,               repeat('a', 64),           'no request id'),
    (2, pg_temp.request(1), NULL,                      'no fingerprint'),
    (3, pg_temp.request(1), '',                        'an empty fingerprint'),
    (4, pg_temp.request(1), repeat('a', 63),           'a fingerprint of 63 characters'),
    (5, pg_temp.request(1), repeat('a', 65),           'a fingerprint of 65 characters'),
    (6, pg_temp.request(1), repeat('A', 64),           'a fingerprint in capitals'),
    (7, pg_temp.request(1), repeat('a', 63) || 'g',    'a fingerprint that is not hexadecimal'),
    (8, pg_temp.request(1), repeat('a', 64) || E'\n',  'a fingerprint with a line break behind it')) AS c(n, request, fingerprint, label) ORDER BY c.n;
SELECT is(
  (SELECT count(*) || ' stored, ' || (SELECT sum(used) FROM public.usage_counters WHERE user_id IN (SELECT id::uuid FROM people)) || ' used' FROM public.assistant_requests),
  '0 stored, 0 used', 'control: no refusal so far stored or consumed anything for any account');
SELECT is(
  (SELECT string_agg(who || ': ' || pg_temp.claim(who, 1), '; ' ORDER BY n) FROM people WHERE who IN ('owner', 'enrolled manager', 'tester')),
  'owner: claimed quota_exempt free lifetime 1 of 2, 1 left | used 1 | 1 pending; '
  || 'enrolled manager: claimed ok free lifetime 1 of 15, 14 left | used 1 | 1 pending; '
  || 'tester: claimed ok free lifetime 1 of 3, 2 left | used 1 | 1 pending',
  'the owner by role and the enrolled by membership claim, each for one unit, although all three sent the same id');

-- ══ 3. An ordinary tester with three units ══════════════════════════════════
SELECT is(
  (SELECT concat_ws(' | ', status, fingerprint = repeat('a', 64), 'blocks ' || (lease_until - claimed_at), 'kept ' || (expires_at - claimed_at), claimed_at BETWEEN now() AND clock_timestamp(), settled_at)
     FROM public.assistant_requests WHERE user_id = pg_temp.id('tester')::uuid),
  'pending | t | blocks 00:03:00 | kept 1 day | t', 'a claimed request blocks for 180 seconds and is kept for 24 hours');
SELECT is(pg_temp.claim('tester', 1), 'in_progress wait 180 | used 1 | 1 pending', 'the same request again is in progress, and says how long that can last');
SELECT is(pg_temp.claim('tester', 1, 'b'), 'conflict | used 1 | 1 pending', 'the same id with other content is a conflict');
SELECT is(pg_temp.claim('tester', 2), 'busy wait 180 | used 1 | 1 pending', 'another request has to wait: an account has one at a time');
SELECT is(pg_temp.settle('tester', 1, 'answered'), 'answered | used 1 | 1 answered', 'an answered request keeps its unit');
SELECT is(pg_temp.claim('tester', 1), 'answered | used 1 | 1 answered', 'its id says that it was answered, and never claims again');
SELECT is(pg_temp.claim('tester', 1, 'b'), 'conflict | used 1 | 1 answered', 'its id with other content is still a conflict');
SELECT is(pg_temp.claim('tester', 2), 'claimed ok free lifetime 2 of 3, 1 left | used 2 | 1 answered, 2 pending', 'the request that had to wait can now be claimed');
SELECT is(pg_temp.settle('tester', 2, 'unanswered'), 'unanswered (unit back) | used 1 | 1 answered, 2 unanswered (unit back)', 'a request without an answer gives its unit back');
SELECT is(pg_temp.claim('tester', 2), 'unanswered | used 1 | 1 answered, 2 unanswered (unit back)', 'its id says that there was no answer, and never claims again');
SELECT is(pg_temp.claim_and_settle('tester', 3, 'answered'), 'claimed ok free lifetime 2 of 3, 1 left | used 2 | 1 answered, 2 unanswered (unit back), 3 pending', 'the unit that went back pays for another request');
SELECT is(pg_temp.claim_and_settle('tester', 4, 'answered'), 'claimed ok free lifetime 3 of 3, 0 left | used 3 | 1 answered, 2 unanswered (unit back), 3 answered, 4 pending', 'the last unit can be used');
SELECT is(pg_temp.claim('tester', 5), 'quota_denied quota_exceeded free lifetime 3 of 3, 0 left | used 3 | 1 answered, 2 unanswered (unit back), 3 answered, 4 answered',
  'when the quota is used up the claim is refused with the numbers of the quota, and nothing is stored');
UPDATE public.user_entitlements SET ai_lifetime_quota = 4 WHERE user_id = pg_temp.id('tester')::uuid;
SELECT is(pg_temp.claim('tester', 5), 'claimed ok free lifetime 4 of 4, 0 left | used 4 | 1 answered, 2 unanswered (unit back), 3 answered, 4 answered, 5 pending',
  'an id that was refused for the quota is not used up: it can be claimed once there is a unit');

-- A claim under another entitlement, undone afterwards.
CREATE FUNCTION pg_temp.claim_given(p_change text) RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v text;
BEGIN
  EXECUTE format(p_change, pg_temp.id('limited tester'));
  v := pg_temp.claim('limited tester', 1);
  RAISE EXCEPTION USING ERRCODE = 'P0999';
EXCEPTION WHEN SQLSTATE 'P0999' THEN
  RETURN v;
END $hlp$;
SELECT is(pg_temp.claim_given(format('UPDATE public.user_entitlements SET plan_status = %L WHERE user_id = ''%%s''', s)),
  'quota_denied inactive_entitlement free 0 of 0, 0 left | used 0 | nothing stored', 'an entitlement that is not active refuses, and says so: ' || s)
  FROM unnest(ARRAY['past_due', 'canceled', 'incomplete', 'paused']) WITH ORDINALITY AS t(s, n) ORDER BY n;
SELECT is(pg_temp.claim_given(c.change), replace(c.answer, '<reset>', to_char(date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month', 'YYYY-MM-DD HH24:MI')), c.label)
  FROM (VALUES
    (1, $$DELETE FROM public.user_entitlements WHERE user_id = '%s'$$,
        'quota_denied missing_entitlement 0 of 0, 0 left | used 0 | nothing stored', 'an account without an entitlement is refused, and is told so'),
    (2, $$UPDATE public.user_entitlements SET ai_lifetime_quota = 0 WHERE user_id = '%s'$$,
        'quota_denied quota_exceeded free 0 of 0, 0 left | used 0 | nothing stored', 'an entitlement without units is refused'),
    (3, $$UPDATE public.user_entitlements SET plan_status = 'trialing' WHERE user_id = '%s'$$,
        'claimed ok free lifetime 1 of 15, 14 left | used 1 | 1 pending', 'control: a trial may claim'),
    (4, $$UPDATE public.user_entitlements SET plan = 'pro', ai_monthly_quota = 2 WHERE user_id = '%s'$$,
        'claimed ok pro monthly 1 of 2, 1 left until <reset> | used 1 | 1 pending', 'a monthly quota says when it starts again'),
    (5, $$WITH e AS (UPDATE public.user_entitlements SET plan = 'pro', ai_monthly_quota = 2 WHERE user_id = '%s' RETURNING user_id)
          INSERT INTO public.usage_counters (user_id, feature, period_type, period_start, used)
          SELECT user_id, 'ai_analysis', 'monthly', date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC', 2 FROM e$$,
        'quota_denied quota_exceeded pro monthly 2 of 2, 0 left until <reset> | used 2 | nothing stored', 'a monthly quota that is used up says it too')) AS c(n, change, answer, label) ORDER BY c.n;

-- ══ 4. The owner's exemption ════════════════════════════════════════════════
-- The manager is exempt too and has the same two units. It cannot claim, but it
-- can call consume_ai_quota() itself, as every AI function of the app does.
SELECT is(pg_temp.settle('owner', 1, 'answered'), 'answered | used 1 | 1 answered', 'the owner''s first request ends like any other');
SELECT is(
  (SELECT string_agg(split_part(pg_temp.claim_and_settle('owner', n, 'answered'), ' | ', 1), '; ' ORDER BY n) FROM generate_series(2, 4) n) || ' | ' || pg_temp.state('owner'),
  'claimed quota_exempt free lifetime 2 of 2, 0 left; claimed quota_exempt free lifetime 3 of 2, 0 left; claimed quota_exempt free lifetime 4 of 2, 0 left'
  || ' | used 4 | 1 answered, 2 answered, 3 answered, 4 answered',
  'an exempt account is never refused for its quota, and every claim is counted');
SELECT is(
  (SELECT string_agg(pg_temp.run_as('authenticated', pg_temp.id('manager'),
            $$SELECT concat_ws(' ', allowed, reason, plan, period_type, used || ' of ' || quota || ',', remaining || ' left', reset_at) FROM public.consume_ai_quota(auth.uid())$$), '; ' ORDER BY n) FROM generate_series(1, 4) n),
  't quota_exempt free lifetime 1 of 2, 1 left; t quota_exempt free lifetime 2 of 2, 0 left; t quota_exempt free lifetime 3 of 2, 0 left; t quota_exempt free lifetime 4 of 2, 0 left',
  'consume_ai_quota() gives an exempt account the same numbers when it is called directly');
SELECT is(pg_temp.claim_and_settle('owner', 5, 'unanswered') || ' -> ' || pg_temp.state('owner'),
  'claimed quota_exempt free lifetime 5 of 2, 0 left | used 5 | 1 answered, 2 answered, 3 answered, 4 answered, 5 pending'
  || ' -> used 4 | 1 answered, 2 answered, 3 answered, 4 answered, 5 unanswered (unit back)',
  'an exempt account''s count goes down again when there was no answer');

-- ══ 5. Settlement ═══════════════════════════════════════════════════════════
-- What a settlement may change is left out of this copy of a row.
CREATE FUNCTION pg_temp.claimed_part(p_who text, p_request int) RETURNS jsonb LANGUAGE sql AS $hlp$
  SELECT to_jsonb(r) - 'status' - 'unit_returned' - 'settled_at' FROM public.assistant_requests r WHERE r.user_id = pg_temp.id(p_who)::uuid AND r.request_id = pg_temp.request(p_request)
$hlp$;
SELECT is(pg_temp.claim('second tester', 1), 'claimed ok free lifetime 1 of 15, 14 left | used 1 | 1 pending', 'the second tester claims');
CREATE TEMP TABLE settled AS SELECT pg_temp.claimed_part('second tester', 1) AS claimed, NULL::timestamptz AS at;
SELECT is(pg_temp.settle('second tester', 1, 'answered'), 'answered | used 1 | 1 answered', 'answered: the unit stays used');
UPDATE settled SET at = (SELECT settled_at FROM public.assistant_requests WHERE user_id = pg_temp.id('second tester')::uuid);
SELECT is(pg_temp.settle_each('second tester', 1, ARRAY['answered', 'unanswered', 'answered', 'unanswered']), 'answered | used 1 | 1 answered',
  'answered, then anything: the first settlement stands, and no unit goes back');
SELECT is(
  (SELECT concat_ws(' ', settled_at = s.at, settled_at BETWEEN claimed_at AND clock_timestamp(), pg_temp.claimed_part('second tester', 1) = s.claimed) FROM settled s, public.assistant_requests WHERE user_id = pg_temp.id('second tester')::uuid),
  't t t', 'a settlement records its time once, and leaves the claimed part of the row as it was');
SELECT is(pg_temp.claim('second tester', 2), 'claimed ok free lifetime 2 of 15, 13 left | used 2 | 1 answered, 2 pending', 'the second tester claims again');
SELECT is(pg_temp.settle_each('second tester', 2, ARRAY['unanswered', 'unanswered', 'answered', 'unanswered', 'answered']), 'unanswered (unit back) | used 1 | 1 answered, 2 unanswered (unit back)',
  'unanswered, then anything: exactly one unit goes back, however often it is settled');

SELECT is(pg_temp.settle('second tester', 9, 'unanswered'), 'unknown | used 1 | 1 answered, 2 unanswered (unit back)', 'an id that was never claimed gives nothing back');
SELECT is(pg_temp.settle('third tester', 2, 'unanswered'), 'unknown | used 0 | nothing stored', 'an id that only another account claimed gives nothing back');
SELECT is(pg_temp.settle('unknown account', 1, 'unanswered'), 'unknown | used 0 | nothing stored', 'an account that does not exist gives nothing back');

SELECT is(pg_temp.claim(who, 3), answer, 'two accounts with the same id: the ' || who || ' claims it')
  FROM (VALUES (1, 'second tester', 'claimed ok free lifetime 2 of 15, 13 left | used 2 | 1 answered, 2 unanswered (unit back), 3 pending'),
               (2, 'third tester', 'claimed ok free lifetime 1 of 15, 14 left | used 1 | 3 pending')) AS c(n, who, answer) ORDER BY n;
SELECT is(pg_temp.settle('second tester', 3, 'unanswered') || '; ' || pg_temp.claim('third tester', 3),
  'unanswered (unit back) | used 1 | 1 answered, 2 unanswered (unit back), 3 unanswered (unit back); in_progress wait 180 | used 1 | 3 pending',
  'one account''s settlement leaves the other''s request in progress and its unit used');
SELECT is(pg_temp.settle('third tester', 3, 'answered') || '; ' || pg_temp.claim('second tester', 3),
  'answered | used 1 | 3 answered; unanswered | used 1 | 1 answered, 2 unanswered (unit back), 3 unanswered (unit back)', 'and the other way round');

SELECT is(pg_temp.claim('third tester', 4), 'claimed ok free lifetime 2 of 15, 13 left | used 2 | 3 answered, 4 pending', 'the third tester claims');
DELETE FROM public.usage_counters WHERE user_id = pg_temp.id('third tester')::uuid;
SELECT is(pg_temp.settle('third tester', 4, 'unanswered'), 'unanswered | used 0 | 3 answered, 4 unanswered', 'a refund that finds no counter is not reported as a unit that went back');
INSERT INTO public.usage_counters (user_id, feature, period_type, period_start, used) VALUES (pg_temp.id('third tester')::uuid, 'ai_analysis', 'lifetime', 'epoch', 2);
SELECT is(pg_temp.settle('third tester', 4, 'unanswered'), 'unanswered | used 2 | 3 answered, 4 unanswered', 'and it is not tried again when there is a counter later');

SELECT is(pg_temp.claim('third tester', 5), 'claimed ok free lifetime 3 of 15, 12 left | used 3 | 3 answered, 4 unanswered, 5 pending', 'the third tester claims again');
SELECT is(pg_temp.run_as('service_role', NULL, format('SELECT status FROM public.settle_assistant_request(%L, %L, %L)', c.who, c.request, c.outcome)), '22023 assistant_invalid_request', 'a settlement is refused: ' || c.label)
  FROM (VALUES
    (1, NULL,                       pg_temp.request(5), 'unanswered',  'no account'),
    (2, pg_temp.id('third tester'), NULL,               'unanswered',  'no request id'),
    (3, pg_temp.id('third tester'), pg_temp.request(5), NULL,          'no outcome'),
    (4, pg_temp.id('third tester'), pg_temp.request(5), 'pending',     'back to pending'),
    (5, pg_temp.id('third tester'), pg_temp.request(5), 'interrupted', 'interrupted, which only a claim decides'),
    (6, pg_temp.id('third tester'), pg_temp.request(5), 'Unanswered',  'an outcome in another spelling')) AS c(n, who, request, outcome, label) ORDER BY c.n;
SELECT is(pg_temp.state('third tester'), 'used 3 | 3 answered, 4 unanswered, 5 pending', 'control: a refused settlement changed nothing');

-- ══ 6. A request that is never settled ══════════════════════════════════════
SELECT is(pg_temp.claim('slow tester', 1), 'claimed ok free lifetime 1 of 15, 14 left | used 1 | 1 pending', 'the slow tester claims, and nothing more is heard of the request');
SELECT pg_temp.wait('slow tester', 1, '120 seconds');
SELECT is(pg_temp.claim('slow tester', 2), 'busy wait 60 | used 1 | 1 pending', 'after two minutes it still blocks, for the minute that is left');
SELECT pg_temp.wait('slow tester', 1, '61 seconds');
SELECT is(pg_temp.claim('slow tester', 2), 'claimed ok free lifetime 2 of 15, 13 left | used 2 | 1 interrupted, 2 pending',
  'after three minutes the next claim marks it interrupted and is claimed itself; the unit of the lost request stays used');
SELECT is(pg_temp.claim('slow tester', 1), 'interrupted | used 2 | 1 interrupted, 2 pending', 'an interrupted id never claims again');
SELECT is(pg_temp.settle_each('slow tester', 1, ARRAY['unanswered', 'unanswered', 'answered']), 'unanswered (unit back) | used 1 | 1 unanswered (unit back), 2 pending',
  'a late settlement still decides: the unit goes back once, and the running request is not touched');
SELECT pg_temp.wait('slow tester', 2, '181 seconds');
SELECT is(pg_temp.claim('slow tester', 2), 'interrupted | used 1 | 1 unanswered (unit back), 2 interrupted', 'the same id sent again after its three minutes is interrupted, not claimed');
SELECT is(pg_temp.settle_each('slow tester', 2, ARRAY['answered', 'unanswered']), 'answered | used 1 | 1 unanswered (unit back), 2 answered', 'a late answer decides too, and the unit stays used');
SELECT is(pg_temp.claim('slow tester', 3), 'claimed ok free lifetime 2 of 15, 13 left | used 2 | 1 unanswered (unit back), 2 answered, 3 pending', 'the slow tester claims once more');
SELECT pg_temp.wait('slow tester', 3, '181 seconds');
SELECT is(pg_temp.settle('slow tester', 3, 'unanswered'), 'unanswered (unit back) | used 1 | 1 unanswered (unit back), 2 answered, 3 unanswered (unit back)', 'a settlement after three minutes that no claim noticed decides as well');
SELECT pg_temp.wait('third tester', 5, '181 seconds');
SELECT is(split_part(pg_temp.claim_and_settle('slow tester', 4, 'answered'), ' ', 1) || '; ' || pg_temp.state('third tester'), 'claimed; used 3 | 3 answered, 4 unanswered, 5 pending',
  'a claim marks only its own account''s requests as interrupted');

-- ══ 7. After 24 hours ═══════════════════════════════════════════════════════
SELECT pg_temp.plant('old tester', c.request, c.status, c.age::interval)
  FROM (VALUES (1, 'answered', '25 hours'), (2, 'unanswered', '30 hours'), (3, 'interrupted', '2 days'), (4, 'pending', '24 hours 1 second'), (5, 'answered', '23 hours 55 minutes')) AS c(request, status, age);
SELECT pg_temp.plant('second tester', 6, 'answered', '25 hours');
SELECT is(pg_temp.claim('old tester', 1), 'claimed ok free lifetime 1 of 15, 14 left | used 1 | 1 pending, 5 answered',
  'a claim deletes the account''s own expired requests, whatever their status, and keeps a younger one; an expired id is new again');
SELECT is(pg_temp.state('second tester'), 'used 1 | 1 answered, 2 unanswered (unit back), 3 unanswered (unit back), 6 answered', 'a claim does not delete an expired request of another account');

-- 130 more expired requests of three accounts, one of which may not even claim.
-- A younger request of a fourth account has the same id as the oldest of them.
SELECT pg_temp.plant(CASE n % 3 WHEN 0 THEN 'old tester' WHEN 1 THEN 'tester' ELSE 'ordinary user' END, n, 'answered', interval '26 hours' + n * interval '1 minute') FROM generate_series(1001, 1130) n;
SELECT pg_temp.plant('third tester', 1130, 'answered', '1 hour');
SELECT is(pg_temp.claim('limited tester', 1), 'claimed ok free lifetime 1 of 15, 14 left | used 1 | 1 pending', 'a fifth account claims');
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
  PERFORM pg_temp.plant('limited tester', 2, 'pending', '1 minute');
  PERFORM pg_temp.settle('limited tester', 2, 'answered');
  SELECT count(*) || ' of 250 left' INTO v FROM public.assistant_requests WHERE expires_at <= now();
  RAISE EXCEPTION USING ERRCODE = 'P0999';
EXCEPTION WHEN SQLSTATE 'P0999' THEN
  RETURN v;
END $hlp$;
SELECT is(pg_temp.left_behind_an_emptied_table(), '150 of 250 left', 'it deletes 100 and no more behind an emptied table too');

SELECT pg_temp.plant('slow tester', 7, 'pending', '25 hours');
SELECT is(pg_temp.settle('slow tester', 7, 'unanswered'), 'unanswered (unit back) | used 1 | 1 unanswered (unit back), 2 answered, 3 unanswered (unit back), 4 answered',
  'a request that is settled after 24 hours gives its unit back and is deleted in the same call');
SELECT is(pg_temp.settle('slow tester', 7, 'unanswered'), 'unknown | used 1 | 1 unanswered (unit back), 2 answered, 3 unanswered (unit back), 4 answered', 'and cannot give it back again');

-- ══ 8. Nobody else ══════════════════════════════════════════════════════════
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
SELECT is(pg_temp.run_as(r, pg_temp.id('tester'), format('SELECT status FROM public.settle_assistant_request(%L, %L, ''unanswered'')', pg_temp.id('tester'), pg_temp.request(5))),
  '42501 permission denied for function settle_assistant_request', r || ' cannot settle, not even its own request')
  FROM unnest(ARRAY['anon', 'authenticated']) r;
SELECT is(pg_temp.run_as(r, pg_temp.id('tester'), format('SELECT outcome FROM public.claim_assistant_request(%L, %L)', pg_temp.request(6), repeat('a', 64))),
  '42501 permission denied for function claim_assistant_request', r || ' cannot claim')
  FROM unnest(ARRAY['anon', 'service_role']) r;
SELECT is(pg_temp.state('tester'), 'used 4 | 1 answered, 2 unanswered (unit back), 3 answered, 4 answered, 5 pending', 'control: the tester''s requests and units are as they were');

GRANT SELECT, INSERT, UPDATE, DELETE ON public.assistant_requests TO authenticated;
SELECT is(
  (SELECT string_agg(pg_temp.run_as('authenticated', pg_temp.id('tester'), s), '; ' ORDER BY n) FROM unnest(ARRAY[
     'SELECT ''sees '' || count(*) FROM public.assistant_requests',
     'WITH w AS (UPDATE public.assistant_requests SET unit_returned = unit_returned RETURNING 1) SELECT ''changes '' || count(*) FROM w',
     'WITH w AS (DELETE FROM public.assistant_requests RETURNING 1) SELECT ''deletes '' || count(*) FROM w',
     format('WITH w AS (INSERT INTO public.assistant_requests VALUES (auth.uid(), %L, %L, ''answered'', false, now(), now() + interval ''1 minute'', now(), now() + interval ''1 day'')) SELECT ''written''', pg_temp.request(6), repeat('a', 64))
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
    'user_id', pg_temp.id('ordinary user'), 'request_id', pg_temp.request(1), 'fingerprint', repeat('0a', 32), 'status', 'answered', 'unit_returned', false,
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
    ( 2, '{"status": "pending", "settled_at": null}',        'stored',                                                   'control: so can a pending one'),
    ( 3, '{"status": "interrupted"}',                        'stored',                                                   'control: and an interrupted one'),
    ( 4, '{"status": "unanswered", "unit_returned": true}',  'stored',                                                   'control: and an unanswered one whose unit went back'),
    ( 5, jsonb_build_object('user_id', pg_temp.id('tester'), 'request_id', pg_temp.request(6), 'status', 'pending', 'settled_at', NULL),
                                                             '23505 assistant_requests_one_pending',                     'the index alone refuses a second pending request of an account'),
    ( 6, jsonb_build_object('user_id', pg_temp.id('tester')), '23505 assistant_requests_pkey',                           'an account has an id once'),
    ( 7, jsonb_build_object('user_id', pg_temp.id('unknown account')), '23503 assistant_requests_user_id_fkey',          'a request belongs to an account that exists'),
    ( 8, jsonb_build_object('fingerprint', 'metformin and lactic acidosis'), '23514 assistant_requests_fingerprint',     'words are not a fingerprint'),
    ( 9, jsonb_build_object('fingerprint', repeat('0A', 32)), '23514 assistant_requests_fingerprint',                    'nor are capitals'),
    (10, jsonb_build_object('fingerprint', repeat('0a', 31)), '23514 assistant_requests_fingerprint',                    'nor is a shorter hash'),
    (11, jsonb_build_object('fingerprint', repeat('0a', 32) || E'\n'), '23514 assistant_requests_fingerprint',           'nor a hash with a line break behind it'),
    (12, '{"status": "done"}',                               '23514 assistant_requests_status',                          'there are four statuses and no fifth'),
    (13, '{"unit_returned": true}',                          '23514 assistant_requests_returned_only_unanswered',        'the unit of an answered request does not go back'),
    (14, '{"unit_returned": true, "status": "interrupted"}', '23514 assistant_requests_returned_only_unanswered',        'nor that of an interrupted one'),
    (15, '{"unit_returned": true, "status": "pending", "settled_at": null}', '23514 assistant_requests_returned_only_unanswered', 'nor that of a pending one'),
    (16, '{"status": "pending"}',                            '23514 assistant_requests_settled',                         'a pending request has no end'),
    (17, '{"settled_at": null}',                             '23514 assistant_requests_settled',                         'every other request has one'),
    (18, '{"lease_until": "2026-12-31T10:00:00Z"}',          '23514 assistant_requests_times',                           'a request blocks for some time'),
    (19, '{"expires_at": "2026-12-31T10:03:00Z"}',           '23514 assistant_requests_times',                           'and is kept for longer than it blocks')) AS c(n, change, answer, label) ORDER BY c.n;

-- ══ 9. The usage log ════════════════════════════════════════════════════════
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

-- ══ 10. Deleting an account ═════════════════════════════════════════════════
SELECT is(pg_temp.claim('second tester', 7), 'claimed ok free lifetime 2 of 15, 13 left | used 2 | 1 answered, 2 unanswered (unit back), 3 unanswered (unit back), 7 pending', 'an account with ended and pending requests');
CREATE TEMP TABLE other_requests AS SELECT * FROM public.assistant_requests WHERE user_id <> pg_temp.id('second tester')::uuid;
DELETE FROM auth.users WHERE id = pg_temp.id('second tester')::uuid;
SELECT is(pg_temp.state('second tester'), 'used 0 | nothing stored', 'deleting the account deletes its requests, the pending one included');
SELECT results_eq('SELECT * FROM public.assistant_requests ORDER BY user_id, request_id', 'SELECT * FROM other_requests ORDER BY user_id, request_id', 'and nobody else''s');
SELECT is(pg_temp.claim('second tester', 8), '42501 assistant_pilot_not_enabled | used 0 | nothing stored', 'a token that outlives its account claims nothing');
SELECT is(pg_temp.settle('second tester', 7, 'unanswered'), 'unknown | used 0 | nothing stored', 'and the late end of its last request finds nothing');

SELECT * FROM finish();
ROLLBACK;
