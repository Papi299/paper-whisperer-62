-- PFA-C03B1 comprehensive database-security suite 003: RPC caller scope + grants.
--
-- Inventories the complete public SECURITY DEFINER surface and pins least-
-- privilege EXECUTE and caller-identity boundaries:
--   * exactly 42 SECURITY DEFINER functions (33 directly callable + 2 server-
--     only + 5 trigger-only + 2 internal-only); no unexpected privileged
--     function or overload; and the authenticated-executable definer set is
--     exactly the 33 directly-callable ones;
--   * internal-only helpers, SECURITY DEFINER or INVOKER, reachable by nobody
--     but their owner (the study-record gate, normalization, quote location,
--     the section J rule and the value digest included);
--   * directly-callable RPCs: {authenticated} EXECUTE only — no PUBLIC / anon /
--     service_role; owner retained;
--   * directly-callable INVOKER RPCs: the five caller-scoped read RPCs
--     (DB-INVOKER-EXECUTE-HARDENING-001A, C49), the two caller-owned bulk
--     metadata writes (DB-BULK-METADATA-WRITE-INVOKER-001, C52) and the
--     caller-owned bulk import (DB-SAFE-BULK-INSERT-INVOKER-001, C53) left the
--     definer inventory for a classification of their own, and the two
--     assistant functions (C65) were created in it. They are SECURITY
--     INVOKER, and their EXECUTE ACL is the same {authenticated}-only posture,
--     byte-for-byte;
--   * server-only RPCs (SEC-AI-QUOTA-REFUND-AUTHORITY-001, C47, and C66):
--     {service_role} EXECUTE only — no PUBLIC / anon / authenticated; owner
--     retained; and service_role executes NO other SECURITY DEFINER function in
--     public;
--   * trigger-only functions: not client-executable and not service_role-
--     executable; owner retained;
--   * caller identity: null-auth and mismatched caller rejected, valid caller
--     accepted, for the four read RPCs that take a user id (INVOKER since C49 —
--     the guards are unchanged and still asserted), safe_bulk_insert_papers
--     (INVOKER since C53 — its guard likewise unchanged and asserted), and the
--     two caller-scoped AI-quota RPCs; the refund refuses every browser caller
--     at the ACL — its own user included — and serves the server role;
--   * representative caller/ownership boundaries for the setter, bulk-update,
--     dedup, and access RPCs;
--   * search_papers bounded search_path; exactly one overload of each hardened
--     RPC (no bypass overload).
--
-- merge_exact_duplicates is exercised here ONLY for its authenticated posture,
-- null-auth rejection, caller/ownership rejection, and no-unauthorized-mutation,
-- which is this suite's remit. Its successful merge path — data preservation,
-- JSONB list union, attachment re-parenting and the full input-validation
-- contract — is owned by 005_merge_exact_duplicates_success.test.sql.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials. pgTAP is created inside the transaction
-- and rolled back with it.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers ─────────────────────────────────────────────────────────────────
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

-- The complete directly-callable SECURITY DEFINER RPC surface (31).
-- `refund_ai_quota` left this list for server_rpcs() below with C47, the five
-- caller-scoped read RPCs left it for invoker_rpcs() below with C49,
-- bulk_update_keywords / bulk_update_study_types followed them with C52, and
-- safe_bulk_insert_papers with C53.
CREATE FUNCTION pg_temp.client_rpcs() RETURNS SETOF text LANGUAGE sql AS $hlp$
  SELECT unnest(ARRAY[
    'public.bulk_set_paper_projects(uuid[],uuid[])',
    'public.bulk_set_paper_tags(uuid[],uuid[])',
    'public.consume_ai_quota(uuid)',
    'public.get_ai_quota_status(uuid)',
    'public.get_current_user_access()',
    'public.merge_exact_duplicates(uuid,uuid[])',
    'public.set_paper_projects(uuid,uuid[])',
    'public.set_paper_tags(uuid,uuid[])',
    -- AUTHOR-IDENTITY-RESOLUTION-001C. Every identity decision that must be
    -- validated against current paper state or the merge graph is an RPC, so all
    -- six belong in this matrix.
    'public.create_author_identity_from_mention(uuid,integer,text,text,boolean)',
    'public.link_author_mention_to_identity(uuid,integer,text,uuid,text,boolean)',
    'public.unlink_author_mention_identity(uuid,integer)',
    'public.merge_author_identities(uuid,uuid)',
    'public.unmerge_author_identity(uuid)',
    'public.delete_empty_author_identity(uuid)',
    -- AI-MODEL-SELECTION-001A. Both derive the caller from auth.uid() and take
    -- no user id at all, so they belong to the same least-privilege matrix.
    'public.set_current_user_ai_model(text)',
    'public.clear_current_user_ai_model()',
    -- CHROME-EXTENSION-IMPORT-001D. The additive counterparts to the two
    -- bulk_set_* setters, for papers that already exist. Same least-privilege
    -- posture as every other client RPC; their additive/idempotent/fail-closed
    -- behaviour is owned by 013_import_duplicate_resolution.test.sql.
    'public.bulk_add_paper_projects(uuid[],uuid[])',
    'public.bulk_add_paper_tags(uuid[],uuid[])',
    -- ATTACHMENT-ORPHAN-CLEANUP-HARDENING-001. All three derive the caller from
    -- auth.uid(), take no user id at all, and write the durable cleanup queue in
    -- the same transaction as the logical deletion — or, for
    -- finalize_attachment_upload, the rejected metadata insert — that made the
    -- object garbage. Their behaviour is owned by
    -- 014_attachment_cleanup_recovery.test.sql; what they owe this suite is the
    -- same least-privilege posture as every other client RPC.
    'public.delete_attachment_with_cleanup(uuid)',
    'public.delete_papers_with_attachment_cleanup(uuid[])',
    'public.finalize_attachment_upload(uuid,text,text,text,integer)',
    -- CORRECTION-02. Not a product API: it is the predicate the
    -- attachments_owner_delete Storage policy evaluates, and a policy is
    -- evaluated as the requesting role, so `authenticated` must be able to
    -- execute it. It belongs in this matrix for exactly that reason — it is an
    -- authenticated-executable SECURITY DEFINER function, and the rule that it
    -- derives its caller from auth.uid() and takes no user id applies to it like
    -- every other entry here.
    'public.attachment_object_has_live_metadata(text)',
    -- AI-MULTI-PROVIDER-001C (C41). Returns the caller's AI reasoning choice to
    -- Automatic while preserving the saved model. Granted to authenticated from
    -- the migration that creates it, because it can only REMOVE a manual choice
    -- — it creates no user data and increases no capability.
    'public.clear_current_user_ai_reasoning()',
    -- AI-MANUAL-REASONING-001. Created ungranted by AI-MULTI-PROVIDER-001C and
    -- held here in a fourth, "staged" classification of its own until
    -- migration 20260919075655 granted it to authenticated. From then on it is
    -- an ordinary client RPC and owes this suite the same least-privilege
    -- posture as every other entry: authenticated only, no PUBLIC / anon /
    -- service_role, owner retained. Its activated behaviour is owned by
    -- 019_manual_reasoning_activation.test.sql.
    'public.set_current_user_ai_reasoning(text)',
    -- EVIDENCE-RECORDS-001A2. The study-record lifecycle: each derives its
    -- caller from auth.uid() and takes no user id; the first three are also
    -- owner-gated inside their bodies, and delete deliberately is not. Their
    -- gate, ownership, idempotency and history contracts are owned by
    -- 031_evidence_records_lifecycle.test.sql.
    'public.evidence_create_study_from_paper(uuid,text,text,text,uuid)',
    'public.evidence_update_study(uuid,integer,text,text,text,uuid)',
    'public.evidence_set_link(uuid,uuid,text,integer,uuid)',
    'public.evidence_delete_study(uuid,integer,uuid)',
    -- EVIDENCE-RECORDS-001A3. Field operations, review and rebase: each derives
    -- its caller from auth.uid(), takes no user id and is owner-gated inside its
    -- body. Their contracts are owned by 033_evidence_field_review_rebase.test.sql.
    'public.evidence_save_changes(uuid,integer,jsonb,uuid)',
    'public.evidence_review_fields(uuid,integer,uuid,integer,text,text,uuid)',
    'public.evidence_rebase_source(uuid,uuid,integer,text,uuid)',
    -- PAPERLUME-AI-RESEARCH-ASSISTANT-001C (C66). The first reserves one paid
    -- request of the assistant, the second starts it for one unit of the caller's own
    -- AI quota. Both derive the caller from auth.uid(), take no user id, and ask
    -- can_use_assistant_pilot() first. Their behaviour is owned by
    -- 042_assistant_requests.test.sql.
    'public.claim_assistant_request(uuid,uuid,text)',
    'public.start_assistant_request(uuid,uuid)'
  ]);
$hlp$;

-- The five trigger-only SECURITY DEFINER functions.
-- Internal 001C helpers: called only from inside other SECURITY DEFINER
-- functions, which execute as the owner, so no role needs EXECUTE on them. Same
-- required posture as a trigger-only function, different reason for it.
-- EVIDENCE-RECORDS-001A2 added two more of the same kind, both SECURITY
-- INVOKER (so outside the definer counts below, and in 015's INVOKER
-- inventory): the owner-only pilot gate, which only the gated study-record RPCs
-- call, and match normalization v1, which only they call. Granting either to a
-- client would turn an internal decision into a browser API.
-- EVIDENCE-RECORDS-001A3 added three more INVOKER helpers of the same kind,
-- called only from inside its RPCs: quote location, the FK-PROOF-001 section J
-- rule, and the bounded history digest of a value.
CREATE FUNCTION pg_temp.internal_fns() RETURNS SETOF text LANGUAGE sql AS $hlp$
  SELECT * FROM (VALUES
    ('public.author_identity_effective_root(uuid,uuid)'),
    ('public.validate_author_mention_for_identity(uuid,uuid,integer,text)'),
    ('public.evidence_records_assert_writable()'),
    ('public.evidence_normalize_v1(text)'),
    ('public.evidence_locate_quote(text[],text)'),
    ('public.evidence_state_reference_problems(text,integer,integer,integer)'),
    ('public.evidence_value_digest(uuid,uuid)')
  ) v(sig)
$hlp$;

-- Server-only RPCs: SECURITY DEFINER functions only trusted server code may
-- call. SEC-AI-QUOTA-REFUND-AUTHORITY-001 (C47) created this class for
-- refund_ai_quota: while it was a client RPC, any signed-in browser could call it
-- for its own id and reset its own AI quota. The Edge Functions now call it with
-- the platform secret key (service_role) and a user id they authenticated, so
-- the required posture is the inverse of a client RPC's: service_role only, and
-- no browser role — not even authenticated.
-- PAPERLUME-AI-RESEARCH-ASSISTANT-001C (C66) added settle_assistant_request for
-- the same reason: it gives a unit back when a request brought no answer, and a
-- browser that could say so itself would never use up its quota.
CREATE FUNCTION pg_temp.server_rpcs() RETURNS SETOF text LANGUAGE sql AS $hlp$
  SELECT unnest(ARRAY[
    'public.refund_ai_quota(uuid)',
    'public.settle_assistant_request(uuid,uuid,uuid,text,text)'
  ]);
$hlp$;

-- Directly-callable SECURITY INVOKER RPCs: client RPCs that need no authority
-- beyond the caller's own. DB-INVOKER-EXECUTE-HARDENING-001A (C49) moved these
-- five caller-scoped reads out of client_rpcs(): each reads only the caller's
-- rows of `papers` (and `synonym_pool`), which `authenticated` may already read
-- through its table SELECT grant and the caller-owned RLS policies, so they run
-- as the caller and RLS is their primary database boundary. Their EXECUTE
-- posture is exactly a client RPC's — {authenticated} only — and is asserted
-- below alongside the one attribute that distinguishes them: NOT prosecdef.
-- Behaviour under the caller's RLS is owned by 020_read_rpc_security_invoker.
-- DB-BULK-METADATA-WRITE-INVOKER-001 (C52) then moved the two bulk metadata
-- writes here: each UPDATEs only the caller's own `papers` rows, which
-- `authenticated` may already update through its table SELECT/UPDATE grants
-- and the caller-owned RLS policies. Their behaviour under the caller's grants
-- and RLS is owned by 022_bulk_metadata_write_invoker.
-- DB-SAFE-BULK-INSERT-INVOKER-001 (C53) then moved the bulk import here: it
-- INSERTs only rows for its guarded caller and looks up only the caller's own
-- rows, which `authenticated` may already do through its table INSERT/SELECT
-- grants, sequence USAGE and the caller-owned RLS policies. Its identity guard
-- is still asserted in section 4; its behaviour under the caller's grants and
-- RLS is owned by 023_safe_bulk_insert_invoker.
-- PAPERLUME-AI-RESEARCH-ASSISTANT-001B (C65) created the pilot check and the
-- structured search here. Neither takes an account; 040 owns their behaviour.
CREATE FUNCTION pg_temp.invoker_rpcs() RETURNS SETOF text LANGUAGE sql AS $hlp$
  SELECT unnest(ARRAY[
    'public.bulk_update_keywords(jsonb)',
    'public.bulk_update_study_types(jsonb)',
    'public.can_use_assistant_pilot()',
    'public.filter_papers_by_keywords(uuid,text[])',
    'public.get_duplicate_papers()',
    'public.get_keyword_options(uuid,uuid[],integer,integer,text[])',
    'public.safe_bulk_insert_papers(uuid,jsonb)',
    'public.search_library_structured(jsonb)',
    'public.search_papers(uuid,text,integer,integer)',
    'public.search_papers_short(uuid,text)'
  ]);
$hlp$;

CREATE FUNCTION pg_temp.trigger_fns() RETURNS SETOF text LANGUAGE sql AS $hlp$
  SELECT unnest(ARRAY[
    'public.check_and_consume_storage_quota()',
    'public.handle_new_user()',
    'public.refund_storage_quota()',
    -- ATTACHMENT-ORPHAN-CLEANUP-HARDENING-001-CORRECTION-01 tombstone. SECURITY
    -- DEFINER so the cleanup queue is fully visible whichever role is inserting,
    -- which is exactly why no role may call it directly.
    'public.reject_attachment_over_cleanup_intent()',
    -- 001C stale-link invalidation. SECURITY DEFINER because clients hold no
    -- DELETE on author_identity_links, so no role may be able to call it as a
    -- general-purpose privileged delete.
    'public.clear_author_identity_links_on_authors_change()'
  ]);
$hlp$;

-- ── Fixtures ─────────────────────────────────────────────────────────────────
INSERT INTO auth.users (id, email) VALUES
  ('aa000000-0000-0000-0000-000000000001','rpc-A@paperlume.test'),
  ('bb000000-0000-0000-0000-000000000002','rpc-B@paperlume.test');
-- Papers for A (a1, a5) and B (b1). A1 and B1 deliberately share the SAME non-null
-- PMID ('PM_SHARED_C03B1'); this is valid because the unique pmid index is PER
-- USER, so it never collides across owners. A correct caller-scoped
-- get_duplicate_papers groups only within the caller's own papers, so this shared
-- cross-user PMID must NOT form a duplicate group for either caller — an isolation
-- detector: a globally-grouping implementation would surface the shared-PMID group
-- and one caller would receive the other's paper. Exactly one PMID-bearing paper
-- per user (a5 keeps pmid NULL).
INSERT INTO public.papers (id, user_id, title, pmid, keywords, study_type, insert_order) VALUES
  ('a0000000-0000-0000-0000-0000000000a1','aa000000-0000-0000-0000-000000000001','Paper A1','PM_SHARED_C03B1','[]'::jsonb,NULL,1),
  ('a0000000-0000-0000-0000-0000000000a5','aa000000-0000-0000-0000-000000000001','Paper A2',NULL,'[]'::jsonb,NULL,2),
  ('b0000000-0000-0000-0000-0000000000b1','bb000000-0000-0000-0000-000000000002','Paper B','PM_SHARED_C03B1',' ["original"]'::jsonb,'orig',3);
INSERT INTO public.projects (id, user_id, name) VALUES
  ('a0000000-0000-0000-0000-0000000000a2','aa000000-0000-0000-0000-000000000001','Project A'),
  ('b0000000-0000-0000-0000-0000000000b2','bb000000-0000-0000-0000-000000000002','Project B');
INSERT INTO public.tags (id, user_id, name) VALUES
  ('a0000000-0000-0000-0000-0000000000a3','aa000000-0000-0000-0000-000000000001','Tag A'),
  ('b0000000-0000-0000-0000-0000000000b3','bb000000-0000-0000-0000-000000000002','Tag B');

SELECT plan(401);

-- ══ 1. Inventory: exactly 42 SECURITY DEFINER functions, none unexpected ═════
-- 20 before AUTHOR-IDENTITY-RESOLUTION-001C, which added six client RPCs, two
-- internal helpers and one trigger function; 31 after AI-MODEL-SELECTION-001A
-- added set_current_user_ai_model and clear_current_user_ai_model; 33 after
-- CHROME-EXTENSION-IMPORT-001D added bulk_add_paper_projects and
-- bulk_add_paper_tags; 36 after ATTACHMENT-ORPHAN-CLEANUP-HARDENING-001 added
-- delete_attachment_with_cleanup, delete_papers_with_attachment_cleanup and one
-- upload RPC; 37 after its CORRECTION-01 added the
-- reject_attachment_over_cleanup_intent trigger function; 38 after CORRECTION-02
-- added attachment_object_has_live_metadata, the predicate the Storage delete
-- policy evaluates. The directly-callable count goes 30 -> 31 for that one; the
-- upload RPC itself was REPLACED, not added to — queue_untracked_attachment_cleanup
-- gave way to finalize_attachment_upload, whose atomic, serialized contract the
-- old one could not provide. That feature's remaining function,
-- attachment_cleanup_path_is_safe, is deliberately NOT here: it is SECURITY
-- INVOKER and reads nothing, so it is out of this inventory's remit by
-- definition — its posture is pinned by suites 007 and 014. 40 after
-- AI-MULTI-PROVIDER-001C added set_current_user_ai_reasoning (staged, granted to
-- nobody) and clear_current_user_ai_reasoning; the directly-callable count goes
-- 31 -> 32 for the second of those only. AI-MANUAL-REASONING-001 then granted
-- set_current_user_ai_reasoning to authenticated, moving it from the staged
-- classification into the directly-callable matrix: still 40 definer
-- functions, now 33 directly callable and none staged.
-- SEC-AI-QUOTA-REFUND-AUTHORITY-001 (C47) then moved refund_ai_quota OUT of the
-- directly-callable matrix into a server-only classification of its own: still
-- 40 definer functions, now 32 directly callable and 1 server-only.
-- DB-INVOKER-EXECUTE-HARDENING-001A (C49) then converted the five caller-scoped
-- read RPCs — search_papers, search_papers_short, filter_papers_by_keywords,
-- get_keyword_options, get_duplicate_papers — to SECURITY INVOKER: 35 definer
-- functions, 27 directly callable. They are deliberately NOT in the list below
-- any more, so one of them reverting to SECURITY DEFINER is an unclassified
-- definer function and fails here; their own classification is invoker_rpcs().
-- DB-BULK-METADATA-WRITE-INVOKER-001 (C52) then converted the two caller-owned
-- bulk metadata writes — bulk_update_keywords, bulk_update_study_types — the
-- same way: 33 definer functions, 25 directly callable.
-- DB-SAFE-BULK-INSERT-INVOKER-001 (C53) then converted the caller-owned bulk
-- import — safe_bulk_insert_papers — the same way: 32 definer functions, 24
-- directly callable.
-- EVIDENCE-RECORDS-001A2 then added the four study-record lifecycle RPCs: 36
-- definer functions, 28 directly callable. Its two helpers are SECURITY
-- INVOKER and are classified in internal_fns() above, not counted here.
-- EVIDENCE-RECORDS-001A3 then added save_changes, review_fields and
-- rebase_source: 39 definer functions, 31 directly callable. Its three helpers
-- are SECURITY INVOKER, classified in internal_fns(), not counted here.
-- PAPERLUME-AI-RESEARCH-ASSISTANT-001C (C66) then added claim_, start_ and
-- settle_assistant_request, because no role has a grant on the table they write:
-- 42 definer functions, 33 directly callable and 2 server-only.
-- The count is deliberately exact: a new definer function that nobody registered
-- here is the single easiest way to widen the privileged surface unnoticed.
SELECT is(
  (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.prosecdef),
  42, 'exactly 42 SECURITY DEFINER functions in public');
SELECT is(
  (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.prosecdef
     AND p.oid NOT IN (
       'public.bulk_set_paper_projects(uuid[],uuid[])'::regprocedure,
       'public.bulk_set_paper_tags(uuid[],uuid[])'::regprocedure,
       'public.consume_ai_quota(uuid)'::regprocedure,
       'public.get_ai_quota_status(uuid)'::regprocedure,
       'public.get_current_user_access()'::regprocedure,
       'public.merge_exact_duplicates(uuid,uuid[])'::regprocedure,
       'public.refund_ai_quota(uuid)'::regprocedure,
       'public.set_paper_projects(uuid,uuid[])'::regprocedure,
       'public.set_paper_tags(uuid,uuid[])'::regprocedure,
       'public.check_and_consume_storage_quota()'::regprocedure,
       'public.handle_new_user()'::regprocedure,
       'public.refund_storage_quota()'::regprocedure,
       'public.create_author_identity_from_mention(uuid,integer,text,text,boolean)'::regprocedure,
       'public.link_author_mention_to_identity(uuid,integer,text,uuid,text,boolean)'::regprocedure,
       'public.unlink_author_mention_identity(uuid,integer)'::regprocedure,
       'public.merge_author_identities(uuid,uuid)'::regprocedure,
       'public.unmerge_author_identity(uuid)'::regprocedure,
       'public.delete_empty_author_identity(uuid)'::regprocedure,
       'public.author_identity_effective_root(uuid,uuid)'::regprocedure,
       'public.validate_author_mention_for_identity(uuid,uuid,integer,text)'::regprocedure,
       'public.clear_author_identity_links_on_authors_change()'::regprocedure,
       'public.set_current_user_ai_model(text)'::regprocedure,
       'public.clear_current_user_ai_model()'::regprocedure,
       'public.bulk_add_paper_projects(uuid[],uuid[])'::regprocedure,
       'public.bulk_add_paper_tags(uuid[],uuid[])'::regprocedure,
       'public.delete_attachment_with_cleanup(uuid)'::regprocedure,
       'public.delete_papers_with_attachment_cleanup(uuid[])'::regprocedure,
       'public.finalize_attachment_upload(uuid,text,text,text,integer)'::regprocedure,
       'public.reject_attachment_over_cleanup_intent()'::regprocedure,
       'public.attachment_object_has_live_metadata(text)'::regprocedure,
       'public.set_current_user_ai_reasoning(text)'::regprocedure,
       'public.clear_current_user_ai_reasoning()'::regprocedure,
       'public.evidence_create_study_from_paper(uuid,text,text,text,uuid)'::regprocedure,
       'public.evidence_update_study(uuid,integer,text,text,text,uuid)'::regprocedure,
       'public.evidence_set_link(uuid,uuid,text,integer,uuid)'::regprocedure,
       'public.evidence_delete_study(uuid,integer,uuid)'::regprocedure,
       'public.evidence_save_changes(uuid,integer,jsonb,uuid)'::regprocedure,
       'public.evidence_review_fields(uuid,integer,uuid,integer,text,text,uuid)'::regprocedure,
       'public.evidence_rebase_source(uuid,uuid,integer,text,uuid)'::regprocedure,
       'public.claim_assistant_request(uuid,uuid,text)'::regprocedure,
       'public.start_assistant_request(uuid,uuid)'::regprocedure,
       'public.settle_assistant_request(uuid,uuid,uuid,text,text)'::regprocedure
     )),
  0, 'no unexpected/unclassified SECURITY DEFINER function or overload in public');
-- The classification, stated as a set rather than implied by the two counts:
-- the definer functions `authenticated` can execute are exactly client_rpcs().
-- This is the set the Security Advisor's
-- authenticated_security_definer_function_executable lint reports (27 after
-- C49; 25 once C52 is applied; 24 once C53 is applied; 28 once
-- EVIDENCE-RECORDS-001A2 is applied; 31 once EVIDENCE-RECORDS-001A3 is applied;
-- 33 once C66 is applied).
SELECT is(
  (SELECT coalesce(string_agg(p.oid::regprocedure::text, ',' ORDER BY p.oid::regprocedure::text), '')
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')),
  (SELECT string_agg(sig::regprocedure::text, ',' ORDER BY sig::regprocedure::text) FROM pg_temp.client_rpcs() sig),
  'the authenticated-executable SECURITY DEFINER functions are exactly the 33 directly-callable RPCs');

-- ══ 1b. The directly-callable SECURITY INVOKER RPCs (C49, C52, C53, C65) ════
-- Same EXECUTE matrix as a client RPC, pinned byte-for-byte on the ACL itself
-- (the conversion changed prosecdef and nothing else), plus the security mode.
SELECT ok(NOT (SELECT p.prosecdef FROM pg_proc p WHERE p.oid = sig::regprocedure),
  'directly-callable INVOKER RPC is SECURITY INVOKER: ' || sig) FROM pg_temp.invoker_rpcs() sig;
SELECT is((SELECT p.proacl::text FROM pg_proc p WHERE p.oid = sig::regprocedure),
  '{postgres=X/postgres,authenticated=X/postgres}',
  'directly-callable INVOKER RPC EXECUTE ACL unchanged (owner + authenticated): ' || sig) FROM pg_temp.invoker_rpcs() sig;
SELECT ok(NOT has_function_privilege('anon', sig::regprocedure, 'EXECUTE'),
  'anon cannot execute ' || sig) FROM pg_temp.invoker_rpcs() sig;
SELECT ok(NOT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = sig::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
  'PUBLIC cannot execute ' || sig) FROM pg_temp.invoker_rpcs() sig;
SELECT ok(NOT has_function_privilege('service_role', sig::regprocedure, 'EXECUTE'),
  'service_role cannot execute ' || sig) FROM pg_temp.invoker_rpcs() sig;
SELECT ok(has_function_privilege('authenticated', sig::regprocedure, 'EXECUTE'),
  'authenticated can execute ' || sig) FROM pg_temp.invoker_rpcs() sig;
SELECT ok(
  (SELECT p.proowner = 'postgres'::regrole AND has_function_privilege('postgres', p.oid, 'EXECUTE')
     FROM pg_proc p WHERE p.oid = sig::regprocedure),
  'directly-callable INVOKER RPC owner (postgres) retained with EXECUTE: ' || sig) FROM pg_temp.invoker_rpcs() sig;

-- ══ 2. EXECUTE matrix over the 33 directly-callable RPCs ═════════════════════
SELECT ok(NOT has_function_privilege('anon', sig::regprocedure, 'EXECUTE'),
  'anon cannot execute ' || sig) FROM pg_temp.client_rpcs() sig;
SELECT ok(NOT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = sig::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
  'PUBLIC cannot execute ' || sig) FROM pg_temp.client_rpcs() sig;
SELECT ok(NOT has_function_privilege('service_role', sig::regprocedure, 'EXECUTE'),
  'service_role cannot execute ' || sig) FROM pg_temp.client_rpcs() sig;
SELECT ok(has_function_privilege('authenticated', sig::regprocedure, 'EXECUTE'),
  'authenticated can execute ' || sig) FROM pg_temp.client_rpcs() sig;

-- ══ 3. Trigger-only functions: not client- or service_role-executable; owner kept ══
SELECT ok(
  NOT has_function_privilege('authenticated', sig::regprocedure, 'EXECUTE')
  AND NOT has_function_privilege('anon', sig::regprocedure, 'EXECUTE')
  AND NOT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = sig::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
  'trigger-only not client-executable (PUBLIC/anon/authenticated): ' || sig
) FROM pg_temp.trigger_fns() sig;
SELECT ok(NOT has_function_privilege('service_role', sig::regprocedure, 'EXECUTE'),
  'trigger-only not service_role-executable: ' || sig) FROM pg_temp.trigger_fns() sig;
SELECT ok(has_function_privilege(
    (SELECT p.proowner::regrole::text FROM pg_proc p WHERE p.oid = sig::regprocedure),
    sig::regprocedure, 'EXECUTE'),
  'trigger-only owner execution preserved: ' || sig) FROM pg_temp.trigger_fns() sig;

-- ══ 3c. Internal-only helpers: reachable by nobody but their owner ══════════
-- These exist so the write paths agree on one definition of "effective identity"
-- and one definition of "is this mention still what the user read". Neither is a
-- product API, and `validate_author_mention_for_identity` in particular takes a
-- caller-supplied user id — granting it would hand any client a way to probe
-- another account's papers.
SELECT ok(
  NOT has_function_privilege('authenticated', sig::regprocedure, 'EXECUTE')
  AND NOT has_function_privilege('anon', sig::regprocedure, 'EXECUTE')
  AND NOT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = sig::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
  'internal-only not client-executable (PUBLIC/anon/authenticated): ' || sig
) FROM pg_temp.internal_fns() sig;
SELECT ok(NOT has_function_privilege('service_role', sig::regprocedure, 'EXECUTE'),
  'internal-only not service_role-executable: ' || sig) FROM pg_temp.internal_fns() sig;
SELECT ok(has_function_privilege(
    (SELECT p.proowner::regrole::text FROM pg_proc p WHERE p.oid = sig::regprocedure),
    sig::regprocedure, 'EXECUTE'),
  'internal-only owner execution preserved: ' || sig) FROM pg_temp.internal_fns() sig;

-- ══ 3b. Directly-callable RPCs: owner execution preserved (all 33) ═══════════
-- Completes the EXECUTE matrix: for every direct RPC the defining owner retains
-- EXECUTE (owner true; authenticated true above; PUBLIC/anon/service_role false).
SELECT ok(
  has_function_privilege(
    (SELECT p.proowner::regrole::text FROM pg_proc p WHERE p.oid = sig::regprocedure),
    sig::regprocedure, 'EXECUTE'),
  'directly-callable owner execution preserved: ' || sig
) FROM pg_temp.client_rpcs() sig;

-- ══ 3d. Server-only RPCs: service_role only; no browser role; owner kept ═════
-- The inverse of the client matrix above. authenticated is judged by name
-- because it is the role that held the refund's grant until C47 — and the one a
-- well-meaning "make it callable again" re-grant would restore.
SELECT ok(NOT has_function_privilege('authenticated', sig::regprocedure, 'EXECUTE'),
  'server-only not authenticated-executable: ' || sig) FROM pg_temp.server_rpcs() sig;
SELECT ok(NOT has_function_privilege('anon', sig::regprocedure, 'EXECUTE'),
  'server-only not anon-executable: ' || sig) FROM pg_temp.server_rpcs() sig;
SELECT ok(NOT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = sig::regprocedure AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
  'server-only carries no PUBLIC EXECUTE: ' || sig) FROM pg_temp.server_rpcs() sig;
SELECT ok(has_function_privilege('service_role', sig::regprocedure, 'EXECUTE'),
  'server-only is service_role-executable: ' || sig) FROM pg_temp.server_rpcs() sig;
SELECT ok(NOT EXISTS (
    SELECT 1 FROM pg_proc p, aclexplode(p.proacl) a
    WHERE p.oid = sig::regprocedure AND a.grantee = 'service_role'::regrole AND a.is_grantable),
  'server-only grant carries no grant option: ' || sig) FROM pg_temp.server_rpcs() sig;
SELECT ok(has_function_privilege(
    (SELECT p.proowner::regrole::text FROM pg_proc p WHERE p.oid = sig::regprocedure),
    sig::regprocedure, 'EXECUTE'),
  'server-only owner execution preserved: ' || sig) FROM pg_temp.server_rpcs() sig;
-- An allowlist, every grantee judged: nobody but the owner and service_role.
SELECT is(
  (SELECT coalesce(string_agg(a.grantee::regrole::text, ',' ORDER BY a.grantee::regrole::text), '')
     FROM pg_proc p,
          aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = sig::regprocedure AND a.privilege_type = 'EXECUTE'
      AND a.grantee <> p.proowner),
  'service_role',
  'server-only is executable by the owner and service_role, and nobody else: ' || sig) FROM pg_temp.server_rpcs() sig;
-- The server role reaches exactly the server-only set among definer functions.
-- A service_role grant on any other one would re-open the pre-20260802025704
-- drift this suite exists to keep closed.
SELECT is(
  (SELECT coalesce(string_agg(p.oid::regprocedure::text, ',' ORDER BY p.oid::regprocedure::text), '')
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef
      AND has_function_privilege('service_role', p.oid, 'EXECUTE')),
  (SELECT string_agg(sig::regprocedure::text, ',' ORDER BY sig::regprocedure::text) FROM pg_temp.server_rpcs() sig),
  'service_role executes exactly the server-only SECURITY DEFINER functions, and no other');

-- ══ 4. Caller identity: read RPCs (null-auth / mismatch reject, valid ok) ════
-- null-auth
SELECT is(pg_temp.errcode_as('authenticated','', sql), 'P0001',
  'null-auth rejected: ' || nm) FROM (VALUES
   ($q$SELECT * FROM public.search_papers('aa000000-0000-0000-0000-000000000001'::uuid,'x',10,0)$q$,'search_papers'),
   ($q$SELECT * FROM public.search_papers_short('aa000000-0000-0000-0000-000000000001'::uuid,'x')$q$,'search_papers_short'),
   ($q$SELECT * FROM public.filter_papers_by_keywords('aa000000-0000-0000-0000-000000000001'::uuid, ARRAY['x'])$q$,'filter_papers_by_keywords'),
   ($q$SELECT * FROM public.get_keyword_options('aa000000-0000-0000-0000-000000000001'::uuid)$q$,'get_keyword_options')
  ) v(sql,nm);
-- mismatch (caller B, target A)
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"bb000000-0000-0000-0000-000000000002","role":"authenticated"}', sql), 'P0001',
  'mismatched caller rejected: ' || nm) FROM (VALUES
   ($q$SELECT * FROM public.search_papers('aa000000-0000-0000-0000-000000000001'::uuid,'x',10,0)$q$,'search_papers'),
   ($q$SELECT * FROM public.search_papers_short('aa000000-0000-0000-0000-000000000001'::uuid,'x')$q$,'search_papers_short'),
   ($q$SELECT * FROM public.filter_papers_by_keywords('aa000000-0000-0000-0000-000000000001'::uuid, ARRAY['x'])$q$,'filter_papers_by_keywords'),
   ($q$SELECT * FROM public.get_keyword_options('aa000000-0000-0000-0000-000000000001'::uuid)$q$,'get_keyword_options')
  ) v(sql,nm);
-- valid caller A
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}', sql), '00000',
  'valid caller accepted: ' || nm) FROM (VALUES
   ($q$SELECT * FROM public.search_papers('aa000000-0000-0000-0000-000000000001'::uuid,'x',10,0)$q$,'search_papers'),
   ($q$SELECT * FROM public.search_papers_short('aa000000-0000-0000-0000-000000000001'::uuid,'x')$q$,'search_papers_short'),
   ($q$SELECT * FROM public.filter_papers_by_keywords('aa000000-0000-0000-0000-000000000001'::uuid, ARRAY['x'])$q$,'filter_papers_by_keywords'),
   ($q$SELECT * FROM public.get_keyword_options('aa000000-0000-0000-0000-000000000001'::uuid)$q$,'get_keyword_options')
  ) v(sql,nm);

-- ── safe_bulk_insert_papers ───────────────────────────────────────────────
-- SECURITY INVOKER since C53; the guard is unchanged and still rejects before
-- any row is attempted. 023_safe_bulk_insert_invoker owns its RLS boundary.
SELECT is(pg_temp.errcode_as('authenticated','',
  $q$SELECT public.safe_bulk_insert_papers('aa000000-0000-0000-0000-000000000001'::uuid,'[{"title":"NULLAUTH"}]'::jsonb)$q$),
  'P0001', 'safe_bulk_insert_papers: null-auth rejected');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"bb000000-0000-0000-0000-000000000002","role":"authenticated"}',
  $q$SELECT public.safe_bulk_insert_papers('aa000000-0000-0000-0000-000000000001'::uuid,'[{"title":"MISMATCH"}]'::jsonb)$q$),
  'P0001', 'safe_bulk_insert_papers: mismatched caller rejected');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.safe_bulk_insert_papers('aa000000-0000-0000-0000-000000000001'::uuid,'[{"title":"VALID"}]'::jsonb)$q$),
  '00000', 'safe_bulk_insert_papers: valid caller accepted');

-- ── Caller-scoped AI-quota RPCs (S1 guard: null-auth / mismatch → P0001) ───
SELECT is(pg_temp.errcode_as('authenticated','', sql), 'P0001',
  'null-auth rejected: ' || nm) FROM (VALUES
   ($q$SELECT * FROM public.consume_ai_quota('aa000000-0000-0000-0000-000000000001'::uuid)$q$,'consume_ai_quota'),
   ($q$SELECT * FROM public.get_ai_quota_status('aa000000-0000-0000-0000-000000000001'::uuid)$q$,'get_ai_quota_status')
  ) v(sql,nm);
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"bb000000-0000-0000-0000-000000000002","role":"authenticated"}', sql), 'P0001',
  'mismatched caller rejected: ' || nm) FROM (VALUES
   ($q$SELECT * FROM public.consume_ai_quota('aa000000-0000-0000-0000-000000000001'::uuid)$q$,'consume_ai_quota'),
   ($q$SELECT * FROM public.get_ai_quota_status('aa000000-0000-0000-0000-000000000001'::uuid)$q$,'get_ai_quota_status')
  ) v(sql,nm);
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}', sql), '00000',
  'valid caller accepted: ' || nm) FROM (VALUES
   ($q$SELECT * FROM public.consume_ai_quota('aa000000-0000-0000-0000-000000000001'::uuid)$q$,'consume_ai_quota'),
   ($q$SELECT * FROM public.get_ai_quota_status('aa000000-0000-0000-0000-000000000001'::uuid)$q$,'get_ai_quota_status')
  ) v(sql,nm);
-- Consumption is the caller's, never the server's.
SELECT is(pg_temp.errcode_as('service_role','',
  $q$SELECT * FROM public.consume_ai_quota('aa000000-0000-0000-0000-000000000001'::uuid)$q$),
  '42501', 'service_role cannot execute consume_ai_quota (ACL)');

-- ── refund_ai_quota: server-only (C47) ─────────────────────────────────────
-- Every browser caller is refused by the object ACL, before the body runs —
-- INCLUDING the "valid caller" for their own id, which is exactly the call that
-- let a signed-in user reset their own quota before C47.
SELECT is(pg_temp.errcode_as(role, claims,
  $q$SELECT * FROM public.refund_ai_quota('aa000000-0000-0000-0000-000000000001'::uuid)$q$),
  '42501', 'refund_ai_quota refused at the ACL: ' || nm) FROM (VALUES
   ('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}','authenticated caller, own id'),
   ('authenticated','{"sub":"bb000000-0000-0000-0000-000000000002","role":"authenticated"}','authenticated caller, another user''s id'),
   ('authenticated','','authenticated caller, no claims'),
   ('anon','','anon')
  ) v(role, claims, nm);
-- The server path: no caller claims at all, a server-supplied id.
SELECT is(pg_temp.errcode_as('service_role','',
  $q$SELECT * FROM public.refund_ai_quota('aa000000-0000-0000-0000-000000000001'::uuid)$q$),
  '00000', 'refund_ai_quota: service_role with no caller claims is accepted');
SELECT is(pg_temp.errcode_as('service_role','',
  $q$SELECT * FROM public.refund_ai_quota(NULL::uuid)$q$),
  'P0001', 'refund_ai_quota: a NULL target is refused');

-- ══ 5. Setter RPCs (representative caller/ownership boundary) ════════════════
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.set_paper_tags('a0000000-0000-0000-0000-0000000000a1'::uuid, ARRAY['a0000000-0000-0000-0000-0000000000a3']::uuid[])$q$),
  '00000', 'set_paper_tags: own paper + own tag succeeds');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.set_paper_tags('a0000000-0000-0000-0000-0000000000a1'::uuid, ARRAY['b0000000-0000-0000-0000-0000000000b3']::uuid[])$q$),
  'P0001', 'set_paper_tags: foreign tag rejected');
SELECT is(pg_temp.errcode_as('authenticated','',
  $q$SELECT public.set_paper_tags('a0000000-0000-0000-0000-0000000000a1'::uuid, ARRAY['a0000000-0000-0000-0000-0000000000a3']::uuid[])$q$),
  'P0001', 'set_paper_tags: null-auth rejected');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.set_paper_projects('a0000000-0000-0000-0000-0000000000a1'::uuid, ARRAY['a0000000-0000-0000-0000-0000000000a2']::uuid[])$q$),
  '00000', 'set_paper_projects: own paper + own project succeeds');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.set_paper_projects('a0000000-0000-0000-0000-0000000000a1'::uuid, ARRAY['b0000000-0000-0000-0000-0000000000b2']::uuid[])$q$),
  'P0001', 'set_paper_projects: foreign project rejected');
SELECT is(pg_temp.errcode_as('authenticated','',
  $q$SELECT public.set_paper_projects('a0000000-0000-0000-0000-0000000000a1'::uuid, ARRAY['a0000000-0000-0000-0000-0000000000a2']::uuid[])$q$),
  'P0001', 'set_paper_projects: null-auth rejected');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.bulk_set_paper_tags(ARRAY['a0000000-0000-0000-0000-0000000000a1']::uuid[], ARRAY['a0000000-0000-0000-0000-0000000000a3']::uuid[])$q$),
  '00000', 'bulk_set_paper_tags: all-own succeeds');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.bulk_set_paper_tags(ARRAY['a0000000-0000-0000-0000-0000000000a1']::uuid[], ARRAY['b0000000-0000-0000-0000-0000000000b3']::uuid[])$q$),
  'P0001', 'bulk_set_paper_tags: foreign tag rejects whole call');
SELECT is(pg_temp.errcode_as('authenticated','',
  $q$SELECT public.bulk_set_paper_tags(ARRAY['a0000000-0000-0000-0000-0000000000a1']::uuid[], ARRAY['a0000000-0000-0000-0000-0000000000a3']::uuid[])$q$),
  'P0001', 'bulk_set_paper_tags: null-auth rejected');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.bulk_set_paper_projects(ARRAY['a0000000-0000-0000-0000-0000000000a1']::uuid[], ARRAY['a0000000-0000-0000-0000-0000000000a2']::uuid[])$q$),
  '00000', 'bulk_set_paper_projects: all-own succeeds');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.bulk_set_paper_projects(ARRAY['a0000000-0000-0000-0000-0000000000a1']::uuid[], ARRAY['b0000000-0000-0000-0000-0000000000b2']::uuid[])$q$),
  'P0001', 'bulk_set_paper_projects: foreign project rejects whole call');
SELECT is(pg_temp.errcode_as('authenticated','',
  $q$SELECT public.bulk_set_paper_projects(ARRAY['a0000000-0000-0000-0000-0000000000a1']::uuid[], ARRAY['a0000000-0000-0000-0000-0000000000a2']::uuid[])$q$),
  'P0001', 'bulk_set_paper_projects: null-auth rejected');

-- ══ 6. bulk_update_keywords / bulk_update_study_types (owner-scoped effect) ══
-- Neither raises: each UPDATEs papers WHERE user_id = auth.uid(), so a foreign
-- paper is simply never matched. The call returns void (00000) and the effect is
-- scoped to the caller; foreign rows are unchanged. Both are SECURITY INVOKER
-- since C52, so the caller's RLS skips the foreign row as well; that body
-- predicate is defense-in-depth, and 022_bulk_metadata_write_invoker proves RLS
-- alone still holds the boundary when it is removed.
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.bulk_update_keywords('[{"id":"a0000000-0000-0000-0000-0000000000a1","keywords":["k1"]}]'::jsonb)$q$),
  '00000', 'bulk_update_keywords: caller call on own paper returns void');
SELECT is(
  (SELECT keywords::text FROM public.papers WHERE id='a0000000-0000-0000-0000-0000000000a1'),
  '["k1"]', 'bulk_update_keywords: own paper keywords updated (effect)');
SELECT is(
  (SELECT keywords::text FROM public.papers WHERE id='b0000000-0000-0000-0000-0000000000b1'),
  '["original"]', 'bulk_update_keywords baseline: B''s paper starts as ["original"]');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.bulk_update_keywords('[{"id":"b0000000-0000-0000-0000-0000000000b1","keywords":["hacked"]}]'::jsonb)$q$),
  '00000', 'bulk_update_keywords: cross-user call returns void (no error)');
SELECT is(
  (SELECT keywords::text FROM public.papers WHERE id='b0000000-0000-0000-0000-0000000000b1'),
  '["original"]', 'bulk_update_keywords: A cannot change B''s paper keywords (unchanged)');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.bulk_update_study_types('[{"id":"a0000000-0000-0000-0000-0000000000a1","study_type":"RCT"}]'::jsonb)$q$),
  '00000', 'bulk_update_study_types: caller call on own paper returns void');
SELECT is(
  (SELECT study_type FROM public.papers WHERE id='a0000000-0000-0000-0000-0000000000a1'),
  'RCT', 'bulk_update_study_types: own paper study_type updated (effect)');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.bulk_update_study_types('[{"id":"b0000000-0000-0000-0000-0000000000b1","study_type":"hacked"}]'::jsonb)$q$),
  '00000', 'bulk_update_study_types: cross-user call returns void (no error)');
SELECT is(
  (SELECT study_type FROM public.papers WHERE id='b0000000-0000-0000-0000-0000000000b1'),
  'orig', 'bulk_update_study_types: A cannot change B''s paper study_type (unchanged)');

-- ══ 7. get_duplicate_papers (caller-scoped isolation under a shared PMID) ═════
-- A1 and B1 share PMID 'PM_SHARED_C03B1' (see fixtures). A correct caller-scoped
-- implementation groups only the caller's own papers, so each caller sees []; a
-- globally-grouping implementation would surface the shared-PMID group and one
-- caller would receive the other user's paper ID. The two exact-empty results are
-- therefore sufficient to detect cross-user grouping.
SELECT is(pg_temp.scalar_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.get_duplicate_papers()::text$q$),
  '[]', 'get_duplicate_papers: caller A sees no duplicate group despite the shared cross-user PMID');
SELECT is(pg_temp.scalar_as('authenticated','{"sub":"bb000000-0000-0000-0000-000000000002","role":"authenticated"}',
  $q$SELECT public.get_duplicate_papers()::text$q$),
  '[]', 'get_duplicate_papers: caller B sees no duplicate group despite the shared cross-user PMID');
SELECT is(pg_temp.scalar_as('authenticated','',
  $q$SELECT public.get_duplicate_papers()::text$q$),
  '[]', 'get_duplicate_papers: authenticated caller with missing claims receives no duplicate data');

-- ══ 8. get_current_user_access (valid vs null-auth) ═════════════════════════
SELECT is(pg_temp.scalar_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT role FROM public.get_current_user_access()$q$),
  'user', 'get_current_user_access: ordinary caller resolves to role user');
SELECT is(pg_temp.errcode_as('authenticated','',
  $q$SELECT * FROM public.get_current_user_access()$q$),
  'P0001', 'get_current_user_access: null-auth rejected');

-- ══ 9. merge_exact_duplicates (guards only; success path owned by suite 005) ═
SELECT is(pg_temp.errcode_as('authenticated','',
  $q$SELECT public.merge_exact_duplicates('a0000000-0000-0000-0000-0000000000a1'::uuid, ARRAY['a0000000-0000-0000-0000-0000000000a5']::uuid[])$q$),
  'P0001', 'merge_exact_duplicates: null-auth rejected');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.merge_exact_duplicates('b0000000-0000-0000-0000-0000000000b1'::uuid, ARRAY['a0000000-0000-0000-0000-0000000000a5']::uuid[])$q$),
  'P0001', 'merge_exact_duplicates: foreign keep paper rejected');
SELECT is(pg_temp.errcode_as('authenticated','{"sub":"aa000000-0000-0000-0000-000000000001","role":"authenticated"}',
  $q$SELECT public.merge_exact_duplicates('a0000000-0000-0000-0000-0000000000a1'::uuid, ARRAY['b0000000-0000-0000-0000-0000000000b1']::uuid[])$q$),
  'P0001', 'merge_exact_duplicates: foreign discard paper rejected');
SELECT is(
  (SELECT count(*)::int FROM public.papers WHERE id IN
     ('a0000000-0000-0000-0000-0000000000a1','a0000000-0000-0000-0000-0000000000a5','b0000000-0000-0000-0000-0000000000b1')),
  3, 'merge_exact_duplicates: rejected calls performed no unauthorized deletion');

-- ══ 10. search_path + overload uniqueness ═══════════════════════════════════
SELECT ok(
  (SELECT proconfig FROM pg_proc WHERE oid='public.search_papers(uuid,text,integer,integer)'::regprocedure)
    @> ARRAY['search_path=public'],
  'search_papers has bounded search_path=public');
SELECT is(
  (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname = nm),
  1, 'exactly one overload of ' || nm) FROM unnest(ARRAY[
   'search_papers','search_papers_short','filter_papers_by_keywords','get_keyword_options',
   'safe_bulk_insert_papers','set_paper_tags','set_paper_projects','bulk_set_paper_tags',
   'bulk_set_paper_projects','consume_ai_quota','refund_ai_quota','get_ai_quota_status','merge_exact_duplicates',
   'can_use_assistant_pilot','search_library_structured','claim_assistant_request','start_assistant_request',
   'settle_assistant_request'
  ]) nm;

-- ══ 11. Table-privilege inventory: the attachment lifecycle boundary ════════
--
-- This suite is where the client-reachable surface is pinned, and since
-- migration 20260904120000 that surface is no longer only about which functions
-- a browser may execute — it is also about which tables a browser may write.
-- `paper_attachments` is the one table in this repository whose write privileges
-- were deliberately narrowed AFTER 20260731162729 granted them, because the
-- operations moved into RPCs that do strictly more than a bare INSERT or DELETE
-- can: serialize on the path and the paper, consult the cleanup tombstone,
-- record Storage cleanup intent in the same transaction, and roll quota back on
-- rejection. An accidental re-grant would not break a single test elsewhere —
-- everything would simply work again, the old lossy way — so it is pinned here,
-- per privilege and per role, next to the RPCs that replaced it.
SELECT ok(has_table_privilege('authenticated','public.paper_attachments','SELECT'),
  'paper_attachments: authenticated keeps SELECT (the UI and the account export read it)');
SELECT ok(NOT has_table_privilege('authenticated', 'public.paper_attachments', priv),
  'paper_attachments: authenticated must not hold ' || priv)
  FROM unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE']) priv;
SELECT ok(NOT has_table_privilege('anon', 'public.paper_attachments', priv),
  'paper_attachments: anon must not hold ' || priv)
  FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) priv;
SELECT is(
  (SELECT count(*)::int FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'public.paper_attachments'::regclass AND a.grantee = 0),
  0, 'paper_attachments: nothing granted to PUBLIC');
-- The three entry points that hold that privilege on the client's behalf. Each
-- must be SECURITY DEFINER (or the revoke above would break it) and executable
-- by authenticated (or the feature would be unreachable).
SELECT ok(has_function_privilege('authenticated', sig::regprocedure, 'EXECUTE')
      AND (SELECT prosecdef FROM pg_proc WHERE oid = sig::regprocedure),
  'attachment lifecycle: ' || sig || ' is authenticated-executable and SECURITY DEFINER')
  FROM unnest(ARRAY[
    'public.finalize_attachment_upload(uuid,text,text,text,integer)',
    'public.delete_attachment_with_cleanup(uuid)',
    'public.delete_papers_with_attachment_cleanup(uuid[])'
  ]) sig;
-- The queue keeps the acknowledgement grant the drain needs, and still refuses
-- client-authored intent.
SELECT ok(has_table_privilege('authenticated','public.attachment_cleanup_queue','SELECT')
      AND has_table_privilege('authenticated','public.attachment_cleanup_queue','DELETE')
      AND NOT has_table_privilege('authenticated','public.attachment_cleanup_queue','INSERT')
      AND NOT has_table_privilege('authenticated','public.attachment_cleanup_queue','UPDATE'),
  'attachment_cleanup_queue: authenticated may read and acknowledge, never author or edit');
-- The PARENT half of the same boundary. `paper_attachments.paper_id` cascades
-- from `papers`, so a direct paper deletion removes attachment metadata without
-- any statement naming it — the same bypass through a different table. DELETE
-- and TRUNCATE are therefore closed here too, while the ordinary product
-- capabilities are explicitly required to survive: this migration narrows the
-- attachment lifecycle, it does not touch paper authoring.
SELECT ok(has_table_privilege('authenticated', 'public.papers', priv),
  'papers: authenticated keeps ' || priv || ' (ordinary paper authoring is untouched)')
  FROM unnest(ARRAY['SELECT','INSERT','UPDATE']) priv;
SELECT ok(NOT has_table_privilege('authenticated', 'public.papers', priv),
  'papers: authenticated must not hold ' || priv || ' — a paper deletion cascades attachment metadata away')
  FROM unnest(ARRAY['DELETE','TRUNCATE']) priv;
-- All five, on both tables. This assertion is older than the migration that
-- finally makes it true everywhere: it passed from the day it was written,
-- because the current Supabase platform default grants `anon` only `Dxtm`
-- (TRUNCATE, REFERENCES, TRIGGER, MAINTAIN) on a new public table and no
-- migration here grants `anon` any of the four DML privileges. Hosted Production
-- was provisioned under the OLD default, which granted `anon` all of `arwdDxtm`,
-- so the statement this pins was true on a replay and false there until
-- 20260904120000 began revoking `anon` BY ROLE rather than by privilege. The gap
-- is covered where it can actually be reproduced — `scripts/e2e-local.mjs` seeds
-- the legacy ACL and races the real cutover — and pinned here as the steady state.
SELECT ok(NOT has_table_privilege('anon', 'public.papers', priv),
  'papers: anon must not hold ' || priv)
  FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) priv;
-- Nothing at all, matching `paper_attachments` above and the migration's own
-- section 7. PUBLIC is every role at once, so a grant here would hand `anon` the
-- surface the line above just denied it, without ever naming `anon`.
SELECT is(
  (SELECT count(*)::int FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'public.papers'::regclass AND a.grantee = 0),
  0, 'papers: nothing granted to PUBLIC');
-- Exactly two functions in this schema delete papers, and both are trusted: the
-- lifecycle RPC, and the duplicate merge, which re-parents attachment rows onto
-- the kept paper BEFORE deleting the discards so nothing cascades. A third one
-- appearing is the single easiest way to reopen the bypass unnoticed.
SELECT is(
  (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind IN ('f','p')
      AND pg_get_functiondef(p.oid) ~* 'DELETE[[:space:]]+FROM[[:space:]]+(public\.)?papers'),
  2, 'exactly two public functions delete papers');
SELECT is(
  (SELECT string_agg(p.proname, ',' ORDER BY p.proname)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind IN ('f','p')
      AND pg_get_functiondef(p.oid) ~* 'DELETE[[:space:]]+FROM[[:space:]]+(public\.)?papers'),
  'delete_papers_with_attachment_cleanup,merge_exact_duplicates',
  'and they are exactly the two trusted ones');
SELECT ok(
  (SELECT bool_and(p.prosecdef) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind IN ('f','p')
      AND pg_get_functiondef(p.oid) ~* 'DELETE[[:space:]]+FROM[[:space:]]+(public\.)?papers'),
  'both paper-deleting functions are SECURITY DEFINER, so the revoke cannot break them');
-- Both write paper_attachments and papers, so both must take the papers lock
-- before the child — the global order the migration cutover depends on.
SELECT ok(
  position('LOCK TABLE public.papers IN ROW EXCLUSIVE MODE' IN
    pg_get_functiondef('public.delete_papers_with_attachment_cleanup(uuid[])'::regprocedure)) > 0
  AND position('LOCK TABLE public.papers IN ROW EXCLUSIVE MODE' IN
    pg_get_functiondef('public.delete_papers_with_attachment_cleanup(uuid[])'::regprocedure))
      < position('FROM public.paper_attachments' IN
    pg_get_functiondef('public.delete_papers_with_attachment_cleanup(uuid[])'::regprocedure)),
  'delete_papers_with_attachment_cleanup locks papers before it reads paper_attachments');
SELECT ok(
  position('LOCK TABLE public.papers IN ROW EXCLUSIVE MODE' IN
    pg_get_functiondef('public.merge_exact_duplicates(uuid,uuid[])'::regprocedure)) > 0
  AND position('LOCK TABLE public.papers IN ROW EXCLUSIVE MODE' IN
    pg_get_functiondef('public.merge_exact_duplicates(uuid,uuid[])'::regprocedure))
      < position('UPDATE paper_attachments' IN
    pg_get_functiondef('public.merge_exact_duplicates(uuid,uuid[])'::regprocedure)),
  'merge_exact_duplicates locks papers before it re-parents paper_attachments');

-- The tombstone is server-only in every direction.
SELECT ok(NOT has_table_privilege('authenticated', 'public.attachment_cleanup_tombstone', priv)
      AND NOT has_table_privilege('anon', 'public.attachment_cleanup_tombstone', priv),
  'attachment_cleanup_tombstone: no browser role holds ' || priv)
  FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) priv;

SELECT * FROM finish();
ROLLBACK;
