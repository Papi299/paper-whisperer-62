-- PAPERLUME-AI-RESEARCH-ASSISTANT-001C — one paid model call per request of the
-- Ask PaperLume service (C66). Revised in 001C1, before it was applied anywhere but in
-- local databases and in CI.
--
-- WHAT THIS MIGRATION IS
-- ─────────────────────────────────────────────────────────────────────────────
-- Additive, except for two CHECK constraints that each accept one more value.
--
--   assistant_requests                      one short-lived row per paid request.
--                                           It holds no words of the user, no
--                                           proposal, no result and no model.
--   claim_assistant_request(uuid, uuid, text)
--                                           the CALLER reserves a request for one
--                                           attempt, or learns why not. Free.
--   start_assistant_request(uuid, uuid)     the CALLER uses one unit of the AI quota and
--                                           gets the permission to call the model, once.
--   settle_assistant_request(uuid, uuid, uuid, text, text)
--                                           SERVER ONLY. Ends the request of this attempt
--                                           and, when the model was to be called and brought
--                                           no answer, gives the unit back once.
--   ai_provider_usage_events                `operation` also accepts 'ask', and
--                                           `model_selection_source` also accepts 'request'.
--
-- WHY A TABLE IS NEEDED
-- ─────────────────────────────────────────────────────────────────────────────
-- Two clicks, two tabs or a resent request can reach two instances of the Edge
-- Function at the same time. They share no memory, so only the database can let
-- exactly one of them call the model. Consuming the unit in the same transaction as
-- the permission means that there is never one without the other. And
-- refund_ai_quota() alone cannot tell a second refund from a first one; the row can.
--
-- WHY THREE STEPS, AND WHY EACH ATTEMPT HAS AN ID
-- ─────────────────────────────────────────────────────────────────────────────
-- An answer of the database can get lost on its way, and a call can arrive after its
-- caller has given up. Every run of the Edge Function therefore is an attempt with an
-- id of its own, which no browser gets to see:
--
--   * Only the attempt that holds a request can start it, end it or give its unit back.
--     Another one that did not hear the answer to its claim cannot end it.
--   * Reserving is free. A claim that comes too late costs nothing, whatever happens.
--   * Settling a request that is not there leaves a cancelled row. A claim that is still
--     on its way then finds it and is refused, so the end is the same in either order.
--   * A unit can only be used by a reservation that is still in force.
--
-- THE LIFE OF A ROW
-- ─────────────────────────────────────────────────────────────────────────────
--   reserved     taken by one attempt for 30 seconds. Nothing was used or sent.
--   started      the unit is used, and the model may be called. An account has at most
--                one row that is reserved or started.
--   answered     the user got an answer. The unit stays used.
--   unanswered   no answer. The unit went back, if refund_ai_quota() found it.
--   cancelled    ended before it was started. No unit was used, and no model was called.
--   interrupted  started, and then nothing was heard for 180 seconds, which is longer than
--                the function can run. Whether the model was called is not known. The unit
--                stays used, as it does today when a function dies. A late settlement of
--                the same attempt still decides.
-- A row expires 24 hours after its claim. The next claim of the same account deletes
-- its expired rows, and settling a request deletes up to 100 of any account. Deleting an
-- account deletes its rows. Whoever only claims adds one row in 30 seconds at most.
-- `fingerprint` is a keyed hash made by the Edge Function; its key is not in the
-- database, so the row cannot confirm a guess of what was asked.
--
-- BOUNDARIES
-- ─────────────────────────────────────────────────────────────────────────────
-- No role has a grant on the table and it has no policy: the three functions are the
-- only way to it. All are SECURITY DEFINER with a pinned search_path (C50).
-- claim_ and start_assistant_request() take no account: they act for auth.uid(), and
-- each makes the check of every other part of the pilot, can_use_assistant_pilot().
-- start_assistant_request() calls consume_ai_quota(), which stays the only place that
-- decides about the quota. settle_assistant_request() is executable by service_role
-- alone (C47, C57). It gives back at most the one unit that its own attempt used, in
-- the month in which the request ends, as refund_ai_quota() does for Analyze and
-- Suggest. anon, PUBLIC and authenticated get nothing more (C38, C56).
--
-- ERRORS — fixed messages that never echo input
-- ─────────────────────────────────────────────────────────────────────────────
--   42501  assistant_auth_required, assistant_pilot_not_enabled
--   22023  assistant_invalid_request
--
-- LOCKS
-- ─────────────────────────────────────────────────────────────────────────────
-- The foreign key takes a SHARE ROW EXCLUSIVE lock on auth.users and the two CHECK
-- constraints an ACCESS EXCLUSIVE lock on ai_provider_usage_events, which is read
-- once to validate them. The wait for a lock is shorter than PostgreSQL's deadlock
-- check (1 s), so in a tie this file gives way. It then fails with 55P03, changes
-- nothing and can be run again. No policy is created, so no auth or storage table is
-- locked for one.
--
-- At run time all three functions take one advisory lock per account first, then the
-- row, then what consume_ai_quota() or refund_ai_quota() lock. Deleting an account
-- locks its auth.users row first and these rows after it. If its owner sends a message
-- in the same moment, PostgreSQL may end one of the two (40P01). Nothing is charged
-- wrongly then, and a second try works.
--
-- ROLLBACK — forward only. A reversal is a new migration that drops the three functions
-- and the table. The two CHECK constraints can only be narrowed again once no row
-- holds 'ask' or 'request'. Do not edit this file after it has been applied.

BEGIN;

SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL lock_timeout = '500ms';

DO $pre$
DECLARE
  v_text text;
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'assistant_requests: must run as postgres (current_user is %)', current_user;
  END IF;
  IF current_setting('search_path') IS DISTINCT FROM 'pg_catalog, pg_temp' OR current_setting('lock_timeout') IS DISTINCT FROM '500ms' THEN
    RAISE EXCEPTION 'assistant_requests: the transaction-local settings are not in effect; this file must run as one transaction';
  END IF;
  IF to_regclass('public.assistant_requests') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                                          AND p.proname IN ('claim_assistant_request', 'start_assistant_request', 'settle_assistant_request')) THEN
    RAISE EXCEPTION 'assistant_requests: an object of this migration already exists';
  END IF;
  -- The three authorities this file builds on.
  SELECT string_agg(concat_ws('|', p.oid::regprocedure, p.prosecdef, pg_get_userbyid(p.proowner), p.proacl), E'\n' ORDER BY p.proname)
    INTO v_text FROM pg_proc p
   WHERE p.oid IN (to_regprocedure('public.can_use_assistant_pilot()'), to_regprocedure('public.consume_ai_quota(uuid)'), to_regprocedure('public.refund_ai_quota(uuid)'));
  IF v_text IS DISTINCT FROM
       'public.can_use_assistant_pilot()|f|postgres|{postgres=X/postgres,authenticated=X/postgres}' || E'\n'
    || 'public.consume_ai_quota(uuid)|t|postgres|{postgres=X/postgres,authenticated=X/postgres}' || E'\n'
    || 'public.refund_ai_quota(uuid)|t|postgres|{postgres=X/postgres,service_role=X/postgres}' THEN
    RAISE EXCEPTION E'assistant_requests: the pilot gate and the quota functions are not the reviewed ones:\n%', v_text;
  END IF;
  -- The two constraints this file replaces.
  SELECT string_agg(c.conname || ' ' || pg_get_constraintdef(c.oid), E'\n' ORDER BY c.conname) INTO v_text
    FROM pg_constraint c
   WHERE c.conrelid = 'public.ai_provider_usage_events'::regclass
     AND c.conname IN ('ai_provider_usage_events_operation', 'ai_provider_usage_events_selection_source');
  IF v_text IS DISTINCT FROM
       'ai_provider_usage_events_operation CHECK ((operation = ANY (ARRAY[''analyze''::text, ''suggest''::text])))' || E'\n'
    || 'ai_provider_usage_events_selection_source CHECK ((model_selection_source = ANY (ARRAY[''system_default''::text, ''user_preference''::text])))' THEN
    RAISE EXCEPTION E'assistant_requests: the usage-event constraints are not the reviewed ones:\n%', v_text;
  END IF;
END
$pre$;

-- ── 1. The requests ─────────────────────────────────────────────────────────

CREATE TABLE public.assistant_requests (
  user_id       uuid        NOT NULL,
  request_id    uuid        NOT NULL,
  attempt_id    uuid        NOT NULL,
  fingerprint   text        NOT NULL,
  status        text        NOT NULL DEFAULT 'reserved',
  unit_returned boolean     NOT NULL DEFAULT false,
  claimed_at    timestamptz NOT NULL,
  lease_until   timestamptz NOT NULL,
  settled_at    timestamptz,
  expires_at    timestamptz NOT NULL,

  CONSTRAINT assistant_requests_pkey PRIMARY KEY (user_id, request_id),
  CONSTRAINT assistant_requests_fingerprint CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT assistant_requests_status CHECK (status IN ('reserved', 'started', 'answered', 'unanswered', 'cancelled', 'interrupted')),
  CONSTRAINT assistant_requests_returned_only_unanswered CHECK (NOT unit_returned OR status = 'unanswered'),
  CONSTRAINT assistant_requests_settled CHECK ((status IN ('reserved', 'started')) = (settled_at IS NULL)),
  CONSTRAINT assistant_requests_times CHECK (claimed_at < lease_until AND lease_until < expires_at)
);

COMMENT ON TABLE public.assistant_requests IS
  'Paid requests of the Ask PaperLume service, for 24 hours: who, which request id, which attempt of the server holds it, a keyed hash of its content, how it ended and when. Never what was asked or answered. Written only by claim_assistant_request(), start_assistant_request() and settle_assistant_request().';

-- One paid request at a time, whatever instance or tab it comes from.
CREATE UNIQUE INDEX assistant_requests_one_pending ON public.assistant_requests (user_id) WHERE status IN ('reserved', 'started');
CREATE INDEX assistant_requests_expires_at ON public.assistant_requests (expires_at);

ALTER TABLE public.assistant_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assistant_requests FORCE ROW LEVEL SECURITY;

ALTER TABLE public.assistant_requests
  ADD CONSTRAINT assistant_requests_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES auth.users (id) ON DELETE CASCADE;

REVOKE ALL ON TABLE public.assistant_requests FROM PUBLIC, anon, authenticated, service_role;

-- ── 2. Taking a request, for nothing ────────────────────────────────────────

CREATE FUNCTION public.claim_assistant_request(p_request_id uuid, p_attempt_id uuid, p_fingerprint text)
RETURNS TABLE (
  outcome             text,
  retry_after_seconds integer,
  unit_returned       boolean
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
#variable_conflict use_column
DECLARE
  c_lease    constant interval := interval '30 seconds';
  c_lifetime constant interval := interval '24 hours';
  v_user  constant uuid := auth.uid();
  v_now   timestamptz;
  v_row   public.assistant_requests%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'assistant_auth_required' USING ERRCODE = '42501';
  END IF;
  IF public.can_use_assistant_pilot() IS NOT TRUE THEN
    RAISE EXCEPTION 'assistant_pilot_not_enabled' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_attempt_id IS NULL OR p_fingerprint IS NULL OR p_fingerprint !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'assistant_invalid_request' USING ERRCODE = '22023';
  END IF;

  -- One claim, start or settlement of an account at a time.
  PERFORM pg_advisory_xact_lock(hashtextextended('assistant_requests:' || v_user::text, 0));
  -- Read after the wait: now() is the moment this transaction began.
  v_now := clock_timestamp();

  DELETE FROM public.assistant_requests r WHERE r.user_id = v_user AND r.expires_at <= v_now;
  -- A reservation that ran out cannot be started any more, so nothing was used and nothing was sent.
  UPDATE public.assistant_requests r
     SET status = CASE r.status WHEN 'reserved' THEN 'cancelled' ELSE 'interrupted' END, settled_at = v_now
   WHERE r.user_id = v_user AND r.status IN ('reserved', 'started') AND r.lease_until <= v_now;

  SELECT * INTO v_row FROM public.assistant_requests r WHERE r.user_id = v_user AND r.request_id = p_request_id;
  IF FOUND THEN
    outcome := CASE
      WHEN v_row.fingerprint <> p_fingerprint THEN 'conflict'
      WHEN v_row.status IN ('reserved', 'started') THEN 'in_progress'
      ELSE v_row.status
    END;
    retry_after_seconds := CASE WHEN outcome = 'in_progress' THEN ceil(extract(epoch FROM v_row.lease_until - v_now))::integer END;
    unit_returned := v_row.unit_returned;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT * INTO v_row FROM public.assistant_requests r WHERE r.user_id = v_user AND r.status IN ('reserved', 'started');
  IF FOUND THEN
    outcome := 'busy';
    retry_after_seconds := ceil(extract(epoch FROM v_row.lease_until - v_now))::integer;
    RETURN NEXT;
    RETURN;
  END IF;

  INSERT INTO public.assistant_requests (user_id, request_id, attempt_id, fingerprint, claimed_at, lease_until, expires_at)
  VALUES (v_user, p_request_id, p_attempt_id, p_fingerprint, v_now, v_now + c_lease, v_now + c_lifetime);
  outcome := 'claimed';
  RETURN NEXT;
END
$function$;

COMMENT ON FUNCTION public.claim_assistant_request(uuid, uuid, text) IS
  'The caller reserves one paid request of the Ask PaperLume service for one attempt of the server, for 30 seconds. It checks the pilot gate and refuses a request id that is in use or used up. It uses no unit, and the outcome `claimed` does not permit a model call: start_assistant_request() does.';

REVOKE ALL ON FUNCTION public.claim_assistant_request(uuid, uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_assistant_request(uuid, uuid, text) TO authenticated;

-- ── 3. Starting it, for one unit ────────────────────────────────────────────

CREATE FUNCTION public.start_assistant_request(p_request_id uuid, p_attempt_id uuid)
RETURNS TABLE (
  outcome     text,
  reason      text,
  plan        text,
  period_type text,
  used        integer,
  quota       integer,
  remaining   integer,
  reset_at    timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
#variable_conflict use_column
DECLARE
  c_lease constant interval := interval '180 seconds';
  v_user  constant uuid := auth.uid();
  v_now   timestamptz;
  v_quota record;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'assistant_auth_required' USING ERRCODE = '42501';
  END IF;
  IF public.can_use_assistant_pilot() IS NOT TRUE THEN
    RAISE EXCEPTION 'assistant_pilot_not_enabled' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_attempt_id IS NULL THEN
    RAISE EXCEPTION 'assistant_invalid_request' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('assistant_requests:' || v_user::text, 0));
  v_now := clock_timestamp();

  -- Only a reservation in force, only by the attempt that holds it, and only once.
  UPDATE public.assistant_requests r SET status = 'started', lease_until = v_now + c_lease
   WHERE r.user_id = v_user AND r.request_id = p_request_id AND r.attempt_id = p_attempt_id
     AND r.status = 'reserved' AND r.lease_until > v_now;
  IF NOT FOUND THEN
    outcome := 'not_reserved';
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT * INTO STRICT v_quota FROM public.consume_ai_quota(v_user);
  reason := v_quota.reason;
  plan := v_quota.plan;
  period_type := v_quota.period_type;
  used := v_quota.used;
  quota := v_quota.quota;
  remaining := v_quota.remaining;
  reset_at := v_quota.reset_at;
  IF v_quota.allowed IS NOT TRUE THEN
    -- Nothing was used. The request can be made again once there is quota.
    DELETE FROM public.assistant_requests r WHERE r.user_id = v_user AND r.request_id = p_request_id;
    outcome := 'quota_denied';
    RETURN NEXT;
    RETURN;
  END IF;

  outcome := 'started';
  RETURN NEXT;
END
$function$;

COMMENT ON FUNCTION public.start_assistant_request(uuid, uuid) IS
  'The caller starts the request that this attempt reserved. In one transaction it checks the pilot gate again, makes sure that the reservation is still in force, and consumes one unit through consume_ai_quota(). Only the outcome `started` permits a model call, and a request gets it once.';

REVOKE ALL ON FUNCTION public.start_assistant_request(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.start_assistant_request(uuid, uuid) TO authenticated;

-- ── 4. Ending it ────────────────────────────────────────────────────────────

CREATE FUNCTION public.settle_assistant_request(p_user_id uuid, p_request_id uuid, p_attempt_id uuid, p_fingerprint text, p_outcome text)
RETURNS TABLE (owned boolean, outcome text, unit_returned boolean)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
#variable_conflict use_column
DECLARE
  c_lease    constant interval := interval '30 seconds';
  c_lifetime constant interval := interval '24 hours';
  c_swept    constant integer := 100;
  v_now    timestamptz;
  v_row    public.assistant_requests%ROWTYPE;
  v_refund boolean := false;
BEGIN
  -- SERVER ONLY. The EXECUTE grant is the authority, as for refund_ai_quota().
  IF p_user_id IS NULL OR p_request_id IS NULL OR p_attempt_id IS NULL OR p_fingerprint IS NULL OR p_fingerprint !~ '^[0-9a-f]{64}$'
     OR p_outcome IS NULL OR p_outcome NOT IN ('answered', 'unanswered') THEN
    RAISE EXCEPTION 'assistant_invalid_request' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('assistant_requests:' || p_user_id::text, 0));
  v_now := clock_timestamp();

  SELECT * INTO v_row FROM public.assistant_requests r WHERE r.user_id = p_user_id AND r.request_id = p_request_id;
  IF NOT FOUND AND p_outcome = 'unanswered' THEN
    -- The claim may still be on its way. This row refuses it then.
    BEGIN
      INSERT INTO public.assistant_requests (user_id, request_id, attempt_id, fingerprint, status, claimed_at, lease_until, settled_at, expires_at)
      VALUES (p_user_id, p_request_id, p_attempt_id, p_fingerprint, 'cancelled', v_now, v_now + c_lease, v_now, v_now + c_lifetime)
      RETURNING * INTO v_row;
    EXCEPTION WHEN foreign_key_violation THEN
      NULL; -- The account is gone, and with it everything that could be used.
    END;
  END IF;

  -- Another attempt holds this request, or held it. That is not for this one to end.
  owned := coalesce(v_row.attempt_id = p_attempt_id, false);

  -- The first settlement decides, and a repeated one changes nothing. `interrupted` was
  -- only an assumption about a function that had not been heard of.
  IF owned AND v_row.status IN ('reserved', 'started', 'interrupted') THEN
    IF v_row.status <> 'reserved' AND p_outcome = 'unanswered' THEN
      SELECT coalesce(bool_or(q.refunded), false) INTO v_refund FROM public.refund_ai_quota(p_user_id) q;
    END IF;
    UPDATE public.assistant_requests r
       SET status = CASE r.status WHEN 'reserved' THEN 'cancelled' ELSE p_outcome END, unit_returned = v_refund, settled_at = v_now
     WHERE r.user_id = p_user_id AND r.request_id = p_request_id
    RETURNING * INTO v_row;
  END IF;

  -- MATERIALIZED: the rows are chosen once. Inside `IN (...)` the planner may run the
  -- limited query again for every row it looks at, and then more than the limit go.
  WITH swept AS MATERIALIZED (
    SELECT e.user_id, e.request_id FROM public.assistant_requests e
     WHERE e.expires_at <= v_now ORDER BY e.expires_at LIMIT c_swept FOR UPDATE SKIP LOCKED)
  DELETE FROM public.assistant_requests r USING swept s
   WHERE r.user_id = s.user_id AND r.request_id = s.request_id;

  -- For a request of another attempt, the words of claim_assistant_request().
  outcome := CASE
    WHEN v_row.status IS NULL THEN 'unknown'
    WHEN NOT owned AND v_row.fingerprint <> p_fingerprint THEN 'conflict'
    WHEN v_row.status IN ('reserved', 'started') THEN 'in_progress'
    ELSE v_row.status
  END;
  unit_returned := coalesce(v_row.unit_returned, false);
  RETURN NEXT;
END
$function$;

COMMENT ON FUNCTION public.settle_assistant_request(uuid, uuid, uuid, text, text) IS
  'SERVER ONLY. Ends the request that this attempt holds. `unanswered` returns the unit of a started one through refund_ai_quota(), at most once however often it is called; a reserved one is cancelled. A request that is not there is recorded as cancelled, so that a late claim is refused. The request of another attempt is never changed. Also deletes up to 100 expired requests.';

REVOKE ALL ON FUNCTION public.settle_assistant_request(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.settle_assistant_request(uuid, uuid, uuid, text, text) TO service_role;

-- ── 5. The usage log knows the third operation ──────────────────────────────

ALTER TABLE public.ai_provider_usage_events
  DROP CONSTRAINT ai_provider_usage_events_operation,
  DROP CONSTRAINT ai_provider_usage_events_selection_source,
  ADD CONSTRAINT ai_provider_usage_events_operation CHECK (operation IN ('analyze', 'suggest', 'ask')),
  ADD CONSTRAINT ai_provider_usage_events_selection_source CHECK (model_selection_source IN ('system_default', 'user_preference', 'request'));

-- ── 6. Verification ─────────────────────────────────────────────────────────

DO $verify$
DECLARE
  v_table constant regclass := 'public.assistant_requests'::regclass;
  v_text text;
BEGIN
  SELECT concat_ws('|', c.relkind, pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity,
                   (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid),
                   (SELECT count(*) FROM aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a WHERE a.grantee <> c.relowner))
    INTO v_text FROM pg_class c WHERE c.oid = v_table;
  IF v_text IS DISTINCT FROM 'r|postgres|t|t|0|0' THEN
    RAISE EXCEPTION 'assistant_requests: the table is not RLS-forced, without a policy and without a grant (%)', v_text;
  END IF;

  SELECT string_agg(concat_ws('|', p.oid::regprocedure, p.prosecdef, p.provolatile, pg_get_userbyid(p.proowner), p.proconfig, p.proacl), E'\n' ORDER BY p.proname)
    INTO v_text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('claim_assistant_request', 'start_assistant_request', 'settle_assistant_request');
  IF v_text IS DISTINCT FROM
       'public.claim_assistant_request(uuid,uuid,text)|t|v|postgres|{"search_path=public, pg_temp"}|{postgres=X/postgres,authenticated=X/postgres}' || E'\n'
    || 'public.settle_assistant_request(uuid,uuid,uuid,text,text)|t|v|postgres|{"search_path=public, pg_temp"}|{postgres=X/postgres,service_role=X/postgres}' || E'\n'
    || 'public.start_assistant_request(uuid,uuid)|t|v|postgres|{"search_path=public, pg_temp"}|{postgres=X/postgres,authenticated=X/postgres}' THEN
    RAISE EXCEPTION E'assistant_requests: the functions are not the reviewed three:\n%', v_text;
  END IF;

  SELECT string_agg(c.conname || ' ' || c.convalidated || ' ' || pg_get_constraintdef(c.oid), E'\n' ORDER BY c.conname) INTO v_text
    FROM pg_constraint c
   WHERE c.conrelid = 'public.ai_provider_usage_events'::regclass
     AND c.conname IN ('ai_provider_usage_events_operation', 'ai_provider_usage_events_selection_source');
  IF v_text IS DISTINCT FROM
       'ai_provider_usage_events_operation true CHECK ((operation = ANY (ARRAY[''analyze''::text, ''suggest''::text, ''ask''::text])))' || E'\n'
    || 'ai_provider_usage_events_selection_source true CHECK ((model_selection_source = ANY (ARRAY[''system_default''::text, ''user_preference''::text, ''request''::text])))' THEN
    RAISE EXCEPTION E'assistant_requests: the usage-event constraints are not the reviewed ones:\n%', v_text;
  END IF;
END
$verify$;

COMMIT;
