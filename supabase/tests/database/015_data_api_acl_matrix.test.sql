-- DATA-API-ACL-RECONCILIATION-001 suite 015: the Data API object-privilege matrix.
--
-- Owns the client-role half of `20260910212202_reconcile_data_api_acls.sql` (and
-- of `20260925134526_harden_junction_dml_grants.sql`, which narrowed the two
-- assignment junctions to SELECT — section I), and
-- it is deliberately an EXACT-MATCH suite rather than a "can the app still work"
-- suite. Under-grant and OVER-grant both fail here: a privilege nobody intended
-- is the defect this whole initiative exists to remove, and a subset test would
-- have passed against every state it was meant to catch.
--
-- Four properties make this suite different from the ACL assertions already in
-- 003 and 014, which pin four tables between them:
--
--   * it is CATALOG-DRIVEN. It enumerates `public` and requires every relation it
--     finds to be classified, so a future migration that adds a table, view,
--     materialized view, partitioned table or foreign table and forgets its ACLs
--     fails CI instead of inheriting whatever the platform default grants. The
--     exception allowlist is explicit, named, and EMPTY.
--   * it asserts DIRECT and EFFECTIVE privileges separately. They answer
--     different questions: the catalog says what was granted to this role, and
--     `has_*_privilege` additionally sees anything inherited through PUBLIC.
--     PUBLIC is `grantee = 0` in `aclexplode`; `pg_get_userbyid(0)` returns the
--     string 'unknown (OID=0)' rather than NULL, so a `coalesce(...,'PUBLIC')`
--     idiom matches nothing and quietly passes. This suite never uses it.
--   * it pins the FUTURE-OBJECT defaults, and proves them on real objects rather
--     than only reading `pg_default_acl`.
--   * it checks ALLOWLISTS, not only named roles. Besides pinning PUBLIC, anon,
--     authenticated and service_role by name, it requires that NO OTHER role
--     holds anything on a public relation or in `postgres`'s public default
--     entries (ACL-B6, ACL-G6, and the real-object probes in G4/G5b): a grantee
--     nobody named is exactly what a list of named roles cannot see.
--
-- What this suite asserts about `service_role`, and what it leaves to others:
--
--   * `service_role` is pinned to the posture SERVICE-ROLE-LEAST-PRIVILEGE-
--     HARDENING-001 (C57, `20260929084252_harden_service_role_least_privilege.sql`)
--     established: INSERT on `ai_provider_usage_events` and nothing else on any
--     relation or sequence (F1, E3), and no default privilege on future tables,
--     sequences or functions (G3, K9, and the owner-only allowlists G4, G5b,
--     G6, K7, K10). Until C57 this suite pinned the broad posture the data-API
--     reconciliation had deliberately preserved. Suite 026 owns the whole
--     service_role surface, including real attempts and the two server paths
--     that still need it.
--   * function EXECUTE privileges are not changed by THAT initiative. Section H
--     is an INVENTORY guard: a new SECURITY INVOKER routine must be classified
--     rather than inherit whatever the defaults grant. Section K owns the
--     function-EXECUTE posture that DB-DEFAULT-FUNCTION-EXECUTE-HARDENING-001A
--     (C56, `20260928133918_harden_default_function_execute.sql`) established:
--     no function in `public` is executable through PUBLIC, the two updated_at
--     trigger functions are owner-only, and a function `postgres` creates later
--     reaches no client role by default. Section J pins the five caller-scoped
--     read RPCs that became SECURITY INVOKER with
--     `20260926152414_harden_read_rpcs_security_invoker.sql` (C49), the two
--     caller-owned bulk metadata writes that followed with
--     `20260927071803_convert_bulk_metadata_writes_security_invoker.sql` (C52),
--     and the caller-owned bulk import that followed with
--     `20260927123856_convert_safe_bulk_insert_security_invoker.sql` (C53):
--     for them the relation matrix in section C is part of their security
--     boundary. Section L pins the six study-record functions
--     `20261016104232_add_evidence_records_lifecycle_rpcs.sql`
--     (EVIDENCE-RECORDS-001A2) added and the six
--     `20261017155445_add_evidence_records_field_review_rebase_rpcs.sql`
--     (EVIDENCE-RECORDS-001A3) added — the only write path to the evidence
--     tables, which section C keeps SELECT-only. Section J also pins the two
--     functions of the assistant pilot (C65); suite 040 owns their behaviour.
--     Section L also pins the three functions that take, start and end a paid request of
--     the assistant (C66), the only way to a table that section C keeps from
--     every role; suite 042 owns their behaviour.

BEGIN;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- A classified relation that does not exist is reported, never crashed on.
-- The per-table sections below resolve each `acl_expected` name with
-- `to_regclass`, which yields NULL for a missing relation; both helpers answer
-- that with a marker no privilege list can equal, so the row FAILS by name
-- (ACL-C1/C2/F1) instead of aborting the whole suite at a `::regclass` cast.
-- That matters on the hosted-parity lane, which runs this suite at an older
-- migration baseline where a table classified by a later migration does not
-- exist yet: an abort there looked like "failed for the wrong reason". The
-- inventory guard ACL-A1 still fails independently, so nothing passes vacuously.

-- Direct = what the object's own ACL grants this grantee (0 = PUBLIC).
CREATE FUNCTION pg_temp.direct_privs(p_rel regclass, p_grantee oid) RETURNS text LANGUAGE sql STABLE AS $fn$
  SELECT CASE WHEN p_rel IS NULL THEN '<missing relation>' ELSE (
    SELECT coalesce(string_agg(a.privilege_type, ',' ORDER BY a.privilege_type), '')
      FROM pg_class c,
           aclexplode(coalesce(c.relacl,
             acldefault(CASE WHEN c.relkind = 'S' THEN 's'::"char" ELSE 'r'::"char" END, c.relowner))) a
     WHERE c.oid = p_rel AND a.grantee = p_grantee) END;
$fn$;

-- Effective = what the role can actually do, PUBLIC-inherited privileges included.
CREATE FUNCTION pg_temp.eff_table_privs(p_rel regclass, p_role oid) RETURNS text LANGUAGE sql STABLE AS $fn$
  SELECT CASE WHEN p_rel IS NULL THEN '<missing relation>' ELSE (
    SELECT coalesce(string_agg(p, ',' ORDER BY p), '')
      FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p
     WHERE has_table_privilege(p_role, p_rel, p)) END;
$fn$;

CREATE FUNCTION pg_temp.eff_seq_privs(p_rel regclass, p_role oid) RETURNS text LANGUAGE sql STABLE AS $fn$
  SELECT coalesce(string_agg(p, ',' ORDER BY p), '')
    FROM unnest(ARRAY['SELECT','UPDATE','USAGE']) p
   WHERE has_sequence_privilege(p_role, p_rel, p);
$fn$;

-- Every direct entry whose grantee is NOT in p_allowed, as 'role:PRIVILEGE'.
-- The allowlist form of the question: it also sees a role nobody thought to name.
CREATE FUNCTION pg_temp.grants_outside(p_rel regclass, p_allowed oid[]) RETURNS text LANGUAGE sql STABLE AS $fn$
  SELECT coalesce(string_agg(CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END || ':' || a.privilege_type,
                             ',' ORDER BY a.grantee::text, a.privilege_type), '')
    FROM pg_class c,
         aclexplode(coalesce(c.relacl,
           acldefault(CASE WHEN c.relkind = 'S' THEN 's'::"char" ELSE 'r'::"char" END, c.relowner))) a
   WHERE c.oid = p_rel AND a.grantee <> ALL (p_allowed);
$fn$;

-- ── The intended matrix, as data ────────────────────────────────────────────
-- `auth_privs` / `svc_privs` are alphabetically ordered comma lists, matching
-- what the helpers above produce. `svc_privs` is the target C57 established:
-- service_role holds nothing on any table but the telemetry INSERT.
CREATE TEMP TABLE acl_expected (relname text PRIMARY KEY, auth_privs text NOT NULL, svc_privs text NOT NULL);
INSERT INTO acl_expected (relname, auth_privs, svc_privs) VALUES
  ('ai_model_catalog',            'SELECT',                            ''),
  -- PAPERLUME-AI-RESEARCH-ASSISTANT-001B (C65). Pilot membership: a tester may
  -- read their own row, and only an operator writes one.
  ('assistant_pilot_members',     'SELECT',                            ''),
  -- PAPERLUME-AI-RESEARCH-ASSISTANT-001C (C66). Paid requests of the assistant.
  -- No role holds anything, service_role included: only two SECURITY DEFINER
  -- functions read or write a row (section L).
  ('assistant_requests',          '',                                  ''),
  -- AI-MULTI-PROVIDER-001D. Server-written telemetry: no browser role holds
  -- anything, and service_role holds INSERT alone — it can append an event but
  -- never read one back, rewrite, delete or truncate the record.
  ('ai_provider_usage_events',    '',                                  'INSERT'),
  ('attachment_cleanup_queue',    'DELETE,SELECT',                     ''),
  ('attachment_cleanup_tombstone','',                                  ''),
  ('author_identities',           'SELECT',                            ''),
  ('author_identity_aliases',     'DELETE,INSERT,SELECT',              ''),
  ('author_identity_links',       'SELECT',                            ''),
  ('author_identity_merges',      'SELECT',                            ''),
  -- EVIDENCE-RECORDS-001A1. Study records are read-only to the browser: every
  -- write will go through reviewed SECURITY DEFINER RPCs (none exist yet), so
  -- no client role may insert, update or delete a row, and service_role holds
  -- nothing — account deletion clears them through the foreign-key cascade.
  ('evidence_arms',               'SELECT',                            ''),
  ('evidence_events',             'SELECT',                            ''),
  ('evidence_field_anchors',      'SELECT',                            ''),
  ('evidence_field_values',       'SELECT',                            ''),
  ('evidence_outcomes',           'SELECT',                            ''),
  ('evidence_source_snapshots',   'SELECT',                            ''),
  ('evidence_studies',            'SELECT',                            ''),
  ('evidence_study_reports',      'SELECT',                            ''),
  ('filter_presets',              'DELETE,INSERT,SELECT,UPDATE',       ''),
  ('internal_user_access',        '',                                  ''),
  ('keyword_exclusion_pool',      'DELETE,INSERT,SELECT',              ''),
  ('keyword_pool',                'DELETE,INSERT,SELECT',              ''),
  ('paper_attachments',           'SELECT',                            ''),
  -- DB-JUNCTION-DML-GRANT-HARDENING-001 (C48). Read-only to the browser: every
  -- assignment write goes through the SECURITY DEFINER assignment RPCs. The
  -- entity tables `projects` / `tags` below are deliberately NOT narrowed.
  ('paper_projects',              'SELECT',                            ''),
  ('paper_tags',                  'SELECT',                            ''),
  ('papers',                      'INSERT,SELECT,UPDATE',              ''),
  ('profiles',                    'INSERT,SELECT,UPDATE',              ''),
  ('projects',                    'DELETE,INSERT,SELECT,UPDATE',       ''),
  ('study_type_exclusion_pool',   'DELETE,INSERT,SELECT',              ''),
  ('study_type_pool',             'DELETE,INSERT,SELECT,UPDATE',       ''),
  ('subscription_events',         '',                                  ''),
  ('subscriptions',               '',                                  ''),
  ('synonym_pool',                'DELETE,INSERT,SELECT,UPDATE',       ''),
  ('tags',                        'DELETE,INSERT,SELECT,UPDATE',       ''),
  ('usage_counters',              '',                                  ''),
  ('usage_credits',               'SELECT',                            ''),
  ('user_ai_preferences',         'SELECT',                            ''),
  ('user_entitlements',           'SELECT',                            ''),
  ('user_storage_usage',          'SELECT',                            '');

-- The explicit, named exception allowlist for the future-relation guard.
-- It is EMPTY. A Data API relation that is not an ordinary table in
-- `acl_expected` must be classified deliberately, not accommodated here.
CREATE TEMP TABLE acl_relation_allowlist (relname text PRIMARY KEY, why text NOT NULL);

-- SECURITY INVOKER routines allowed to keep PUBLIC EXECUTE. It is EMPTY. It
-- held the two updated_at trigger functions until
-- DB-DEFAULT-FUNCTION-EXECUTE-HARDENING-001A (C56) made them owner-only (a
-- per-object REVOKE; the global default change only governs FUTURE functions),
-- and five routines before C55 retired the three immutable_english_tsvector_*
-- helpers. A routine that needs PUBLIC EXECUTE must be classified here
-- deliberately — section K fails on it until it is.
CREATE TEMP TABLE acl_invoker_public_exec_allowlist (sig text PRIMARY KEY, why text NOT NULL);

SELECT plan(156);

-- ══ A. Inventory and classification guards ══════════════════════════════════
SELECT is(
  (SELECT string_agg(c.relname, ',' ORDER BY c.relname)
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'),
  (SELECT string_agg(relname, ',' ORDER BY relname) FROM acl_expected),
  'ACL-A1 the ordinary public tables are exactly the classified set');

SELECT is(
  (SELECT coalesce(string_agg(c.relname || ' (' || c.relkind::text || ')', ', ' ORDER BY c.relname), '')
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('p','v','m','f')
      AND c.relname NOT IN (SELECT relname FROM acl_relation_allowlist)),
  '',
  'ACL-A2 no unclassified Data API relation (partitioned table, view, matview, foreign table) in public');

SELECT is(
  (SELECT coalesce(string_agg(c.relname, ',' ORDER BY c.relname), '')
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S'),
  'papers_insert_order_seq',
  'ACL-A3 exactly one public sequence, and it is the papers insert-order sequence');

SELECT is(
  (SELECT coalesce(string_agg(c.relname, ',' ORDER BY c.relname), '')
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f','S')
      AND c.relowner <> to_regrole('postgres')::oid),
  '',
  'ACL-A4 every public relation and sequence is owned by postgres');

-- ══ B. PUBLIC, anon — and any unreviewed role — reach nothing ═══════════════
SELECT is(
  (SELECT coalesce(string_agg(c.relname || '=' || pg_temp.direct_privs(c.oid, 0), ', ' ORDER BY c.relname), '')
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f','S')
      AND pg_temp.direct_privs(c.oid, 0) <> ''),
  '',
  'ACL-B1 PUBLIC (grantee 0) holds no direct privilege on any public relation or sequence');

SELECT is(
  (SELECT coalesce(string_agg(c.relname || '=' || pg_temp.direct_privs(c.oid, to_regrole('anon')::oid), ', ' ORDER BY c.relname), '')
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f','S')
      AND pg_temp.direct_privs(c.oid, to_regrole('anon')::oid) <> ''),
  '',
  'ACL-B2 anon holds no direct privilege on any public relation or sequence');

SELECT is(
  (SELECT coalesce(string_agg(c.relname || '=' || pg_temp.eff_table_privs(c.oid, to_regrole('anon')::oid), ', ' ORDER BY c.relname), '')
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f')
      AND pg_temp.eff_table_privs(c.oid, to_regrole('anon')::oid) <> ''),
  '',
  'ACL-B3 anon holds no EFFECTIVE privilege on any public relation (PUBLIC inheritance included)');

SELECT is(
  (SELECT coalesce(string_agg(c.relname || '=' || pg_temp.eff_seq_privs(c.oid, to_regrole('anon')::oid), ', ' ORDER BY c.relname), '')
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S'
      AND pg_temp.eff_seq_privs(c.oid, to_regrole('anon')::oid) <> ''),
  '',
  'ACL-B4 anon holds no EFFECTIVE privilege on any public sequence');

SELECT is(
  (SELECT coalesce(string_agg(c.relname || '.' || att.attname || ':' || a.privilege_type, ', '), '')
     FROM pg_attribute att
     JOIN pg_class c ON c.oid = att.attrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace,
          aclexplode(att.attacl) a
    WHERE n.nspname = 'public' AND att.attacl IS NOT NULL
      AND a.grantee IN (0, to_regrole('anon')::oid)),
  '',
  'ACL-B5 no column-level privilege is granted to PUBLIC or anon');

SELECT is(
  (SELECT coalesce(string_agg(c.relname || '=' || pg_temp.grants_outside(c.oid,
             ARRAY[to_regrole('postgres')::oid, to_regrole('authenticated')::oid, to_regrole('service_role')::oid]),
             '; ' ORDER BY c.relname), '')
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','f','S')
      AND pg_temp.grants_outside(c.oid,
            ARRAY[to_regrole('postgres')::oid, to_regrole('authenticated')::oid, to_regrole('service_role')::oid]) <> ''),
  '',
  'ACL-B6 no role outside the owner, authenticated and service_role holds a privilege on any public relation or sequence');

-- ══ C. authenticated holds exactly the intended matrix ══════════════════════
SELECT is(
  pg_temp.direct_privs(to_regclass('public.' || quote_ident(e.relname)), to_regrole('authenticated')::oid),
  e.auth_privs,
  'ACL-C1 authenticated DIRECT privileges on ' || e.relname
) FROM acl_expected e ORDER BY e.relname;

SELECT is(
  pg_temp.eff_table_privs(to_regclass('public.' || quote_ident(e.relname)), to_regrole('authenticated')::oid),
  e.auth_privs,
  'ACL-C2 authenticated EFFECTIVE privileges on ' || e.relname
) FROM acl_expected e ORDER BY e.relname;

-- ══ D. The single column-level grant ════════════════════════════════════════
SELECT is(
  (SELECT coalesce(string_agg(c.relname || '.' || att.attname || ':' || a.grantee::regrole::text || ':' || a.privilege_type, ', '
                              ORDER BY c.relname, att.attname, a.privilege_type), '')
     FROM pg_attribute att
     JOIN pg_class c ON c.oid = att.attrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace,
          aclexplode(att.attacl) a
    WHERE n.nspname = 'public' AND att.attacl IS NOT NULL),
  'author_identities.preferred_name:authenticated:UPDATE',
  'ACL-D1 the column-level ACL inventory is exactly the one intended grant');

SELECT ok(
  has_column_privilege(to_regrole('authenticated')::oid, 'public.author_identities'::regclass, 'preferred_name', 'UPDATE'),
  'ACL-D2 authenticated can still UPDATE author_identities.preferred_name (renaming an identity needs no RPC)');

SELECT is(
  (SELECT coalesce(string_agg(att.attname, ',' ORDER BY att.attname), '')
     FROM pg_attribute att
    WHERE att.attrelid = 'public.author_identities'::regclass AND att.attnum > 0 AND NOT att.attisdropped
      AND att.attname <> 'preferred_name'
      AND has_column_privilege(to_regrole('authenticated')::oid, att.attrelid, att.attname, 'UPDATE')),
  '',
  'ACL-D3 no other author_identities column is updatable by authenticated');

-- ══ E. The sequence ═════════════════════════════════════════════════════════
SELECT is(
  pg_temp.direct_privs('public.papers_insert_order_seq'::regclass, to_regrole('authenticated')::oid),
  'USAGE',
  'ACL-E1 authenticated holds USAGE and only USAGE on papers_insert_order_seq (nextval, never setval)');

SELECT is(
  pg_temp.eff_seq_privs('public.papers_insert_order_seq'::regclass, to_regrole('authenticated')::oid),
  'USAGE',
  'ACL-E2 authenticated EFFECTIVE sequence privileges are USAGE only');

-- service_role held `rwU` (hosted) or `wU` (clean replay) until C57; no server
-- path inserts into `papers`, so it now holds nothing, directly or effectively.
SELECT is(
  pg_temp.direct_privs('public.papers_insert_order_seq'::regclass, to_regrole('service_role')::oid) || ' / '
    || pg_temp.eff_seq_privs('public.papers_insert_order_seq'::regclass, to_regrole('service_role')::oid),
  ' / ',
  'ACL-E3 service_role holds no privilege on papers_insert_order_seq, direct or effective (C57)');

-- ══ F. service_role table privileges: the telemetry INSERT and nothing else ══
SELECT is(
  (SELECT coalesce(string_agg(e.relname || ' expected[' || e.svc_privs || '] actual['
                              || pg_temp.direct_privs(to_regclass('public.' || quote_ident(e.relname)), to_regrole('service_role')::oid) || ']',
                              '; ' ORDER BY e.relname), '')
     FROM acl_expected e
    WHERE pg_temp.direct_privs(to_regclass('public.' || quote_ident(e.relname)), to_regrole('service_role')::oid)
          IS DISTINCT FROM e.svc_privs),
  '',
  'ACL-F1 service_role table privileges are exactly the C57 target (telemetry INSERT only)');

-- ══ G. Future-object defaults (D1a) ═════════════════════════════════════════
SELECT is(
  (SELECT coalesce(string_agg(d.defaclobjtype::text || ':' || a.grantee::text || ':' || a.privilege_type, ', '
                              ORDER BY d.defaclobjtype::text, a.grantee::text, a.privilege_type), '')
     FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
    WHERE n.nspname = 'public' AND d.defaclrole = to_regrole('postgres')::oid
      AND d.defaclobjtype IN ('r','S')
      AND a.grantee IN (0, to_regrole('anon')::oid, to_regrole('authenticated')::oid)),
  '',
  'ACL-G1 postgres table/sequence defaults in public grant nothing to PUBLIC, anon or authenticated');

SELECT is(
  (SELECT count(*)::int FROM pg_default_acl d
    WHERE d.defaclnamespace = 0 AND d.defaclrole = to_regrole('postgres')::oid AND d.defaclobjtype IN ('r','S')),
  0,
  'ACL-G2 postgres holds no GLOBAL table/sequence default privileges (an IN SCHEMA revoke could not override one)');

-- Until C57 the platform's service_role entry was preserved here (broad on
-- hosted Production, `Dxtm`/`w` on a clean replay and after Supabase's own
-- revoke). C57 removed it: a new table or sequence grants service_role nothing.
SELECT is(
  (SELECT coalesce(string_agg(d.defaclobjtype::text || ':' || a.privilege_type, ',' ORDER BY d.defaclobjtype::text, a.privilege_type), '')
     FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
    WHERE n.nspname = 'public' AND d.defaclrole = to_regrole('postgres')::oid AND d.defaclobjtype IN ('r','S')
      AND a.grantee = to_regrole('service_role')::oid),
  '',
  'ACL-G3 postgres table/sequence defaults in public grant service_role nothing (C57)');

-- G1 names the client roles. G6 is the allowlist over the whole entry, and it is
-- the assertion that catches a default grantee nobody named (NC6c in the
-- hosted-parity lane proves G1 alone would not).
SELECT is(
  (SELECT coalesce(string_agg(d.defaclobjtype::text || ':' ||
                              CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END || ':' || a.privilege_type, ', '
                              ORDER BY d.defaclobjtype::text, a.grantee::text, a.privilege_type), '')
     FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
    WHERE n.nspname = 'public' AND d.defaclrole = to_regrole('postgres')::oid
      AND d.defaclobjtype IN ('r','S')
      AND a.grantee <> to_regrole('postgres')::oid),
  '',
  'ACL-G6 postgres table/sequence defaults in public name no grantee but the owner');

-- ══ H. SECURITY INVOKER routine inventory (guard only; no grant is changed) ══
-- Eleven since DB-INVOKER-EXECUTE-HARDENING-001A (C49): the original six, plus
-- the five caller-scoped read RPCs whose exact posture section J pins; thirteen
-- since DB-BULK-METADATA-WRITE-INVOKER-001 (C52) added the two bulk metadata
-- writes, and fourteen since DB-SAFE-BULK-INSERT-INVOKER-001 (C53) added the
-- bulk import, both pinned in section J as well. Eleven again since
-- DB-IMMUTABLE-TSVECTOR-WRAPPER-RETIREMENT-001 (C55) dropped the three
-- immutable_english_tsvector_* helpers, so a re-created one fails here.
-- Thirteen since EVIDENCE-RECORDS-001A2 added two owner-only helpers, the
-- study-record gate and match normalization v1, pinned in section L. Sixteen
-- since EVIDENCE-RECORDS-001A3 added three more owner-only helpers — quote
-- location, the FK-PROOF-001 section J rule and the value digest — also pinned
-- in section L. Seventeen since ANTHROPIC-MODEL-UPGRADE-001D added the
-- preference guard's trigger function (C62), owner-only and pinned in suite
-- 037. Nineteen since PAPERLUME-AI-RESEARCH-ASSISTANT-001B (C65) added the
-- pilot check and the structured search, pinned in section J. Ordered under the
-- "C" collation so the expected string does not depend on the database's
-- default collation (which sorts `search_papers_short` first).
SELECT is(
  (SELECT coalesce(string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text COLLATE "C"), '')
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND NOT p.prosecdef),
  'attachment_cleanup_path_is_safe(uuid,text,uuid), bulk_update_keywords(jsonb), '
  || 'bulk_update_study_types(jsonb), can_use_assistant_pilot(), evidence_locate_quote(text[],text), evidence_normalize_v1(text), '
  || 'evidence_records_assert_writable(), evidence_state_reference_problems(text,integer,integer,integer), '
  || 'evidence_value_digest(uuid,uuid), '
  || 'filter_papers_by_keywords(uuid,text[]), '
  || 'get_duplicate_papers(), get_keyword_options(uuid,uuid[],integer,integer,text[]), '
  || 'safe_bulk_insert_papers(uuid,jsonb), search_library_structured(jsonb), '
  || 'search_papers(uuid,text,integer,integer), search_papers_short(uuid,text), '
  || 'set_updated_at(), update_updated_at_column(), '
  || 'user_ai_preferences_require_selectable_model()',
  'ACL-H1 the SECURITY INVOKER routine inventory in public is exactly the classified nineteen');

SELECT is(
  (SELECT coalesce(string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text), '')
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND NOT p.prosecdef
      AND has_function_privilege(to_regrole('anon')::oid, p.oid, 'EXECUTE')
      AND p.oid::regprocedure::text NOT IN (SELECT sig FROM acl_invoker_public_exec_allowlist)),
  '',
  'ACL-H2 no unallowlisted SECURITY INVOKER routine is executable by anon');

SELECT is(
  (SELECT coalesce(string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text), '')
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND NOT p.prosecdef
      AND EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f'::"char", p.proowner))) a
                   WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
      AND p.oid::regprocedure::text NOT IN (SELECT sig FROM acl_invoker_public_exec_allowlist)),
  '',
  'ACL-H3 no unallowlisted SECURITY INVOKER routine carries PUBLIC EXECUTE');

SELECT is(
  (SELECT coalesce(string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text), '')
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef
      AND (has_function_privilege(to_regrole('anon')::oid, p.oid, 'EXECUTE')
           OR EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f'::"char", p.proowner))) a
                       WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'))),
  '',
  'ACL-H4 no SECURITY DEFINER routine in public is executable by anon or PUBLIC');

-- ══ I. Assignment junctions vs. the entities they join (C48) ═══════════════
-- DB-JUNCTION-DML-GRANT-HARDENING-001 split two things that are easy to
-- conflate. The JUNCTIONS (`paper_projects`, `paper_tags` — "paper X is in
-- Project/Tag Y") are read-only to the browser; the ENTITIES (`projects`,
-- `tags`) stay fully user-mutable, because creating a Project or Tag — including
-- the AI suggestion flow's "Create & select" — is a direct browser INSERT into
-- the entity table. Section C already covers all four through `acl_expected`;
-- these restate them as literals, so narrowing an entity table cannot pass by
-- editing a single matrix row, and they prove the SELECT-only junction is not a
-- dead end: the RPC surface that writes it is intact.
SELECT is(
  pg_temp.direct_privs(to_regclass('public.projects'), to_regrole('authenticated')::oid) || ' / '
    || pg_temp.eff_table_privs(to_regclass('public.projects'), to_regrole('authenticated')::oid),
  'DELETE,INSERT,SELECT,UPDATE / DELETE,INSERT,SELECT,UPDATE',
  'ACL-I1 projects stays user-mutable for authenticated, direct and effective (Projects UI and AI "Create & select" insert here)');

SELECT is(
  pg_temp.direct_privs(to_regclass('public.tags'), to_regrole('authenticated')::oid) || ' / '
    || pg_temp.eff_table_privs(to_regclass('public.tags'), to_regrole('authenticated')::oid),
  'DELETE,INSERT,SELECT,UPDATE / DELETE,INSERT,SELECT,UPDATE',
  'ACL-I2 tags stays user-mutable for authenticated, direct and effective (Tags UI and AI "Create & select" insert here)');

SELECT is(
  pg_temp.direct_privs(to_regclass('public.paper_projects'), to_regrole('authenticated')::oid) || ' / '
    || pg_temp.eff_table_privs(to_regclass('public.paper_projects'), to_regrole('authenticated')::oid),
  'SELECT / SELECT',
  'ACL-I3 paper_projects is read-only to authenticated, direct and effective (assignment writes go through the RPCs)');

SELECT is(
  pg_temp.direct_privs(to_regclass('public.paper_tags'), to_regrole('authenticated')::oid) || ' / '
    || pg_temp.eff_table_privs(to_regclass('public.paper_tags'), to_regrole('authenticated')::oid),
  'SELECT / SELECT',
  'ACL-I4 paper_tags is read-only to authenticated, direct and effective (assignment writes go through the RPCs)');

SELECT is(
  (SELECT coalesce(string_agg(att.attrelid::regclass::text || '.' || att.attname, ', ' ORDER BY att.attrelid::regclass::text, att.attname), '')
     FROM pg_attribute att, aclexplode(att.attacl) a
    WHERE att.attrelid IN (to_regclass('public.paper_projects'), to_regclass('public.paper_tags'))
      AND att.attacl IS NOT NULL
      AND a.grantee = to_regrole('authenticated')::oid),
  '',
  'ACL-I5 no column-level grant re-opens a junction write for authenticated (a table REVOKE would not remove one)');

-- The write authority that replaces the direct grant: seven SECURITY DEFINER
-- routines owned by postgres and executable by authenticated. A missing routine
-- is reported by name rather than passing vacuously (coalesce to false).
SELECT is(
  (SELECT coalesce(string_agg(s, ', ' ORDER BY s), '')
     FROM unnest(ARRAY[
       'public.set_paper_projects(uuid,uuid[])',
       'public.set_paper_tags(uuid,uuid[])',
       'public.bulk_set_paper_projects(uuid[],uuid[])',
       'public.bulk_set_paper_tags(uuid[],uuid[])',
       'public.bulk_add_paper_projects(uuid[],uuid[])',
       'public.bulk_add_paper_tags(uuid[],uuid[])',
       'public.merge_exact_duplicates(uuid,uuid[])']) s
    WHERE NOT coalesce(
            (SELECT p.prosecdef AND p.proowner = to_regrole('postgres')::oid
               FROM pg_proc p WHERE p.oid = to_regprocedure(s))
            AND has_function_privilege(to_regrole('authenticated')::oid, to_regprocedure(s), 'EXECUTE'),
            false)),
  '',
  'ACL-I6 every assignment RPC is SECURITY DEFINER, owned by postgres and executable by authenticated');

-- ...and the role those routines execute as can still write both junctions.
-- Checked one privilege at a time: a comma list means "any of".
SELECT ok(
  has_table_privilege(to_regrole('postgres')::oid, 'public.paper_projects'::regclass, 'INSERT')
  AND has_table_privilege(to_regrole('postgres')::oid, 'public.paper_projects'::regclass, 'DELETE')
  AND has_table_privilege(to_regrole('postgres')::oid, 'public.paper_tags'::regclass, 'INSERT')
  AND has_table_privilege(to_regrole('postgres')::oid, 'public.paper_tags'::regclass, 'DELETE'),
  'ACL-I7 the assignment RPCs'' definer (postgres) still holds INSERT and DELETE on both junctions');

-- ══ J. The authenticated SECURITY INVOKER RPCs (C49, C52, C53, C65) ═════════
-- DB-INVOKER-EXECUTE-HARDENING-001A converted five caller-scoped read RPCs to
-- SECURITY INVOKER, so for them the table matrix above is no longer a separate
-- concern: `authenticated`'s SELECT on `papers` / `synonym_pool` (section C) and
-- the caller-owned RLS policies ARE their boundary. DB-BULK-METADATA-WRITE-
-- INVOKER-001 did the same for the two bulk metadata writes, whose boundary is
-- `authenticated`'s SELECT and UPDATE on `papers` and the caller-owned SELECT
-- and UPDATE policies. DB-SAFE-BULK-INSERT-INVOKER-001 (C53) did the same for
-- the bulk import, whose boundary is `authenticated`'s INSERT and SELECT on
-- `papers`, its USAGE on `papers_insert_order_seq` (section C) and the
-- caller-owned INSERT and SELECT policies. Those three keep the
-- `public, pg_temp` path C50 gave them while they were SECURITY DEFINER; the
-- five read RPCs are at `public`. The two assistant functions (C65) were
-- created as SECURITY INVOKER at `public, pg_temp`; their boundary is
-- `authenticated`'s SELECT on the library tables and on its own pilot row. Each is
-- pinned exactly — owner, security mode, search_path, body digest, stored ACL,
-- and which of the four roles that matter can execute it — in one readable
-- line, so a failure names the attribute that moved. Relation ACL expectations
-- are unchanged.
SELECT is(
  (SELECT pg_get_userbyid(p.proowner)
          || ' | ' || CASE WHEN p.prosecdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END
          || ' | ' || coalesce(array_to_string(p.proconfig, ','), '<no config>')
          || ' | body ' || md5(p.prosrc)
          || ' | acl ' || coalesce(p.proacl::text, 'NULL')
          || ' | exec ' || (SELECT coalesce(string_agg(r, ',' ORDER BY r COLLATE "C"), '<nobody>')
                              FROM unnest(ARRAY['PUBLIC','anon','authenticated','service_role']) r
                             WHERE CASE WHEN r = 'PUBLIC'
                                        THEN EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f'::"char", p.proowner))) a
                                                      WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
                                        ELSE has_function_privilege(to_regrole(r)::oid, p.oid, 'EXECUTE') END)
     FROM pg_proc p WHERE p.oid = to_regprocedure(e.sig)),
  'postgres | SECURITY INVOKER | ' || e.path || ' | body ' || e.body_md5
    || ' | acl {postgres=X/postgres,authenticated=X/postgres} | exec authenticated',
  'ACL-J1 ' || e.sig || ': owner postgres, SECURITY INVOKER, ' || e.path || ', reviewed body, authenticated EXECUTE only')
-- search_papers' body is C58's contributing-field attribution body
-- (20260930161651); suite 027 owns that body's behaviour.
FROM (VALUES
  ('public.bulk_update_keywords(jsonb)',                               'search_path=public, pg_temp', 'c002702d05a14e7febd00feaf1e97786'),
  ('public.bulk_update_study_types(jsonb)',                            'search_path=public, pg_temp', '6086d69c0915c8a7c67089556b40041b'),
  ('public.can_use_assistant_pilot()',                                 'search_path=public, pg_temp', 'c3ac8ad57ff5291e8909ee1c94db9ff3'),
  ('public.filter_papers_by_keywords(uuid,text[])',                   'search_path=public',          'b2f5a8e58589a5a094a7074c5ed9bb2d'),
  ('public.get_duplicate_papers()',                                    'search_path=public',          '3c914811a9b8c75b9df834e1cf51e1e0'),
  ('public.get_keyword_options(uuid,uuid[],integer,integer,text[])',   'search_path=public',          '531010c10d84ee94c7c1e00d65a2e7f5'),
  ('public.safe_bulk_insert_papers(uuid,jsonb)',                       'search_path=public, pg_temp', '119925245a5c3c8529ada3d2e10fba96'),
  ('public.search_library_structured(jsonb)',                          'search_path=public, pg_temp,enable_memoize=off,enable_seqscan=off,plan_cache_mode=force_custom_plan', '41af6b399c9e66140266af1b081719c2'),
  ('public.search_papers(uuid,text,integer,integer)',                  'search_path=public',          '1a72d57a585779644c00636f0da3b253'),
  ('public.search_papers_short(uuid,text)',                            'search_path=public',          'ce353564edcb73a5466092e84d0b8d1b')
) AS e(sig, path, body_md5)
ORDER BY e.sig;

-- The class as a set: the SECURITY INVOKER routines `authenticated` can execute
-- and `anon` cannot are exactly these ten. (The two updated_at trigger
-- functions are owner-only since C56 — section K — so they are not in this
-- class.)
SELECT is(
  (SELECT coalesce(string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text COLLATE "C"), '')
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND NOT p.prosecdef
      AND has_function_privilege(to_regrole('authenticated')::oid, p.oid, 'EXECUTE')
      AND NOT has_function_privilege(to_regrole('anon')::oid, p.oid, 'EXECUTE')),
  'bulk_update_keywords(jsonb), bulk_update_study_types(jsonb), can_use_assistant_pilot(), '
  || 'filter_papers_by_keywords(uuid,text[]), get_duplicate_papers(), '
  || 'get_keyword_options(uuid,uuid[],integer,integer,text[]), '
  || 'safe_bulk_insert_papers(uuid,jsonb), search_library_structured(jsonb), '
  || 'search_papers(uuid,text,integer,integer), search_papers_short(uuid,text)',
  'ACL-J2 the authenticated-only SECURITY INVOKER RPCs are exactly the five caller-scoped read RPCs, the two bulk metadata writes, the bulk import, the pilot check and the structured search');

-- ══ K. Function EXECUTE: no PUBLIC, owner-only trigger functions, default deny ══
-- DB-DEFAULT-FUNCTION-EXECUTE-HARDENING-001A (C56). Direct (the stored ACL, PUBLIC
-- = grantee 0) and effective (has_function_privilege, which also sees PUBLIC)
-- are asserted separately, as in sections B and C.
SELECT is(
  (SELECT coalesce(string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text COLLATE "C"), '')
     FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f'::"char", p.proowner))) a
                   WHERE a.grantee = 0)
      AND p.oid::regprocedure::text NOT IN (SELECT sig FROM acl_invoker_public_exec_allowlist)),
  '',
  'ACL-K1 no function in public — SECURITY DEFINER or INVOKER — carries PUBLIC EXECUTE');

SELECT is(
  (SELECT coalesce(p.proacl::text, '<default>') FROM pg_proc p WHERE p.oid = to_regprocedure('public.set_updated_at()')),
  '{postgres=X/postgres}',
  'ACL-K2 set_updated_at() is exactly owner-only (its trigger fires without the caller''s EXECUTE)');

SELECT is(
  (SELECT coalesce(p.proacl::text, '<default>') FROM pg_proc p WHERE p.oid = to_regprocedure('public.update_updated_at_column()')),
  '{postgres=X/postgres}',
  'ACL-K3 update_updated_at_column() is exactly owner-only (its eleven triggers fire without the caller''s EXECUTE)');

SELECT is(
  (SELECT coalesce(string_agg(r || ' -> ' || f, ', ' ORDER BY r, f), '')
     FROM unnest(ARRAY['anon','authenticated','service_role']) r,
          unnest(ARRAY['public.set_updated_at()','public.update_updated_at_column()']) f
    WHERE coalesce(has_function_privilege(to_regrole(r)::oid, to_regprocedure(f), 'EXECUTE'), true)),
  '',
  'ACL-K4 anon, authenticated and service_role have no EFFECTIVE EXECUTE on either updated_at trigger function');

-- Future functions. PUBLIC comes from PostgreSQL's built-in GLOBAL default, which
-- a per-schema REVOKE cannot remove, so the hardening is one global entry for
-- postgres — and nothing else global.
SELECT is(
  (SELECT coalesce(string_agg(d.defaclobjtype::text || '=' || d.defaclacl::text, ', ' ORDER BY d.defaclobjtype::text), '')
     FROM pg_default_acl d
    WHERE d.defaclrole = to_regrole('postgres')::oid AND d.defaclnamespace = 0),
  'f={postgres=X/postgres}',
  'ACL-K5 postgres''s only GLOBAL default entry revokes function EXECUTE from PUBLIC: f={postgres=X/postgres}');

SELECT is(
  (SELECT coalesce(string_agg(CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END, ', '), '')
     FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
    WHERE n.nspname = 'public' AND d.defaclrole = to_regrole('postgres')::oid AND d.defaclobjtype = 'f'
      AND a.grantee IN (0, to_regrole('anon')::oid, to_regrole('authenticated')::oid)),
  '',
  'ACL-K6 postgres''s public FUNCTION defaults grant nothing to PUBLIC, anon or authenticated');

-- K6 names the client roles; K7 is the allowlist over the whole entry, which is
-- what catches a default grantee nobody named (the ACL-G6 pattern).
SELECT is(
  (SELECT coalesce(string_agg(CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END || ':' || a.privilege_type,
                              ', ' ORDER BY a.grantee::text), '')
     FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
    WHERE n.nspname = 'public' AND d.defaclrole = to_regrole('postgres')::oid AND d.defaclobjtype = 'f'
      AND a.grantee <> to_regrole('postgres')::oid),
  '',
  'ACL-K7 postgres''s public FUNCTION defaults name no grantee but the owner');

SELECT is(
  (SELECT coalesce(string_agg(a.privilege_type, ',' ORDER BY a.privilege_type), '<absent>')
     FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
    WHERE n.nspname = 'public' AND d.defaclrole = to_regrole('postgres')::oid AND d.defaclobjtype = 'f'
      AND a.grantee = to_regrole('postgres')::oid),
  'EXECUTE',
  'ACL-K8 postgres''s public FUNCTION default entry exists and keeps the owner''s own EXECUTE');

-- service_role's FUTURE-function default in public was preserved by C56
-- (present on hosted Production, absent on a clean replay); C57 removed it.
SELECT is(
  (SELECT coalesce(string_agg(a.privilege_type, ',' ORDER BY a.privilege_type), '')
     FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
    WHERE n.nspname = 'public' AND d.defaclrole = to_regrole('postgres')::oid AND d.defaclobjtype = 'f'
      AND a.grantee = to_regrole('service_role')::oid),
  '',
  'ACL-K9 postgres''s public FUNCTION defaults grant service_role nothing (C57)');

-- The defaults, proved on real objects: what the next migration's function
-- actually inherits, in public and in a schema nobody configured. Dropped
-- below, and by the suite's ROLLBACK in any case.
CREATE FUNCTION public.zz_acl_probe_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';
CREATE SCHEMA zz_acl_probe_schema;
CREATE FUNCTION zz_acl_probe_schema.zz_acl_probe_fn() RETURNS integer LANGUAGE sql AS 'SELECT 1';

SELECT is(
  (SELECT coalesce(string_agg(CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END || ':' || a.privilege_type, ', '), '')
     FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f'::"char", p.proowner))) a
    WHERE p.oid = 'public.zz_acl_probe_fn()'::regprocedure
      AND a.grantee <> to_regrole('postgres')::oid),
  '',
  'ACL-K10 a newly created public function grants nothing DIRECTLY to any role but its owner');

SELECT is(
  (SELECT coalesce(string_agg(r, ', ' ORDER BY r), '')
     FROM unnest(ARRAY['anon','authenticated']) r
    WHERE has_function_privilege(to_regrole(r)::oid, 'public.zz_acl_probe_fn()'::regprocedure, 'EXECUTE')),
  '',
  'ACL-K11 a newly created public function is not EFFECTIVELY executable by anon or authenticated');

SELECT is(
  has_function_privilege(to_regrole('service_role')::oid, 'public.zz_acl_probe_fn()'::regprocedure, 'EXECUTE'),
  false,
  'ACL-K12 service_role cannot execute a newly created public function (C57)');

SELECT is(
  (SELECT coalesce(p.proacl::text, '<default>') || ' / '
          || (SELECT coalesce(string_agg(r, ',' ORDER BY r), 'nobody')
                FROM unnest(ARRAY['anon','authenticated','service_role']) r
               WHERE has_function_privilege(to_regrole(r)::oid, p.oid, 'EXECUTE'))
     FROM pg_proc p WHERE p.oid = 'zz_acl_probe_schema.zz_acl_probe_fn()'::regprocedure),
  '{postgres=X/postgres} / nobody',
  'ACL-K13 a new function in a schema outside public is owner-only: the PUBLIC default is revoked globally');

DROP FUNCTION zz_acl_probe_schema.zz_acl_probe_fn();
DROP SCHEMA zz_acl_probe_schema;
DROP FUNCTION public.zz_acl_probe_fn();

-- ══ L. The study-record functions (001A2, 001A3) and the paid requests (C66) ═
-- The only write path to the eight evidence tables, whose SELECT-only matrix is
-- section C. Seven client RPCs, SECURITY DEFINER and executable by
-- authenticated alone, and five internal SECURITY INVOKER helpers executable by
-- their owner alone. Each is pinned in one line — owner, security mode,
-- search_path, stored ACL, and which of the four grantees that matter can
-- execute it — so a failure names the attribute that moved. Behaviour is owned
-- by 031 and 033; the definer inventory by 003 and 021.
-- The three functions of PAPERLUME-AI-RESEARCH-ASSISTANT-001C are pinned the same
-- way: a signed-in user takes a request, and only the server ends one, because
-- ending it can give a unit of the AI quota back.
SELECT is(
  (SELECT pg_get_userbyid(p.proowner)
          || ' | ' || CASE WHEN p.prosecdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END
          || ' | ' || coalesce(array_to_string(p.proconfig, ','), '<no config>')
          || ' | acl ' || coalesce(p.proacl::text, 'NULL')
          || ' | exec ' || (SELECT coalesce(string_agg(r, ',' ORDER BY r COLLATE "C"), '<nobody>')
                              FROM unnest(ARRAY['PUBLIC','anon','authenticated','service_role']) r
                             WHERE CASE WHEN r = 'PUBLIC'
                                        THEN EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f'::"char", p.proowner))) a
                                                      WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
                                        ELSE has_function_privilege(to_regrole(r)::oid, p.oid, 'EXECUTE') END)
     FROM pg_proc p WHERE p.oid = to_regprocedure(e.sig)),
  e.expected,
  'ACL-L1 ' || e.sig || ': ' || e.expected)
FROM (VALUES
  ('public.evidence_create_study_from_paper(uuid,text,text,text,uuid)',
   'postgres | SECURITY DEFINER | search_path=public, pg_temp | acl {postgres=X/postgres,authenticated=X/postgres} | exec authenticated'),
  ('public.evidence_update_study(uuid,integer,text,text,text,uuid)',
   'postgres | SECURITY DEFINER | search_path=public, pg_temp | acl {postgres=X/postgres,authenticated=X/postgres} | exec authenticated'),
  ('public.evidence_set_link(uuid,uuid,text,integer,uuid)',
   'postgres | SECURITY DEFINER | search_path=public, pg_temp | acl {postgres=X/postgres,authenticated=X/postgres} | exec authenticated'),
  ('public.evidence_delete_study(uuid,integer,uuid)',
   'postgres | SECURITY DEFINER | search_path=public, pg_temp | acl {postgres=X/postgres,authenticated=X/postgres} | exec authenticated'),
  ('public.evidence_records_assert_writable()',
   'postgres | SECURITY INVOKER | search_path=public, pg_temp | acl {postgres=X/postgres} | exec <nobody>'),
  ('public.evidence_normalize_v1(text)',
   'postgres | SECURITY INVOKER | search_path=pg_catalog, pg_temp | acl {postgres=X/postgres} | exec <nobody>'),
  ('public.evidence_save_changes(uuid,integer,jsonb,uuid)',
   'postgres | SECURITY DEFINER | search_path=public, pg_temp | acl {postgres=X/postgres,authenticated=X/postgres} | exec authenticated'),
  ('public.evidence_review_fields(uuid,integer,uuid,integer,text,text,uuid)',
   'postgres | SECURITY DEFINER | search_path=public, pg_temp | acl {postgres=X/postgres,authenticated=X/postgres} | exec authenticated'),
  ('public.evidence_rebase_source(uuid,uuid,integer,text,uuid)',
   'postgres | SECURITY DEFINER | search_path=public, pg_temp | acl {postgres=X/postgres,authenticated=X/postgres} | exec authenticated'),
  ('public.evidence_locate_quote(text[],text)',
   'postgres | SECURITY INVOKER | search_path=pg_catalog, pg_temp | acl {postgres=X/postgres} | exec <nobody>'),
  ('public.evidence_state_reference_problems(text,integer,integer,integer)',
   'postgres | SECURITY INVOKER | search_path=pg_catalog, pg_temp | acl {postgres=X/postgres} | exec <nobody>'),
  ('public.evidence_value_digest(uuid,uuid)',
   'postgres | SECURITY INVOKER | search_path=public, pg_temp | acl {postgres=X/postgres} | exec <nobody>'),
  ('public.claim_assistant_request(uuid,uuid,text)',
   'postgres | SECURITY DEFINER | search_path=public, pg_temp | acl {postgres=X/postgres,authenticated=X/postgres} | exec authenticated'),
  ('public.start_assistant_request(uuid,uuid)',
   'postgres | SECURITY DEFINER | search_path=public, pg_temp | acl {postgres=X/postgres,authenticated=X/postgres} | exec authenticated'),
  ('public.settle_assistant_request(uuid,uuid,uuid,text,text)',
   'postgres | SECURITY DEFINER | search_path=public, pg_temp | acl {postgres=X/postgres,service_role=X/postgres} | exec service_role')
) AS e(sig, expected)
ORDER BY e.sig;

-- ══ G4. The defaults, proved on real objects ════════════════════════════════
-- Reading `pg_default_acl` says what is stored. This says what a new object
-- actually inherits, which is the question a future migration author cares
-- about. Every relation class ALTER DEFAULT PRIVILEGES ... ON TABLES governs is
-- covered except foreign tables, which need an FDW server to create — the
-- catalog guard in ACL-A2 covers those instead. All probes are dropped by the
-- suite's ROLLBACK.
CREATE TABLE public.zz_acl_probe_tbl (id bigserial PRIMARY KEY, v text);
CREATE VIEW public.zz_acl_probe_view AS SELECT 1 AS one;
CREATE MATERIALIZED VIEW public.zz_acl_probe_matview AS SELECT 1 AS one;
CREATE TABLE public.zz_acl_probe_part (id int NOT NULL) PARTITION BY RANGE (id);

SELECT is(
  pg_temp.grants_outside(('public.' || probe)::regclass, ARRAY[to_regrole('postgres')::oid]),
  '',
  'ACL-G4 a newly created ' || probe || ' inherits nothing for any role but its owner'
) FROM unnest(ARRAY['zz_acl_probe_tbl','zz_acl_probe_view','zz_acl_probe_matview','zz_acl_probe_part','zz_acl_probe_tbl_id_seq']) probe;

-- ══ G5. Supabase's own documented revoke cannot undo D1a ════════════════════
-- First-party guidance for existing projects, and what Supabase states it will
-- apply to all existing projects on 2026-10-30. It is NARROWER than D1a: it
-- removes the four DML privileges from tables and USAGE/SELECT from sequences,
-- leaving TRUNCATE/REFERENCES/TRIGGER/MAINTAIN behind. Running it here proves
-- the interaction is safe in the only direction that matters: a REVOKE cannot
-- restore a privilege, so the platform's rollout cannot re-open what D1a closed.
-- (It also revokes from service_role, which holds no default here since C57, so
-- that half is a no-op; G5b proves the combined result still reaches no one.)
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE USAGE, SELECT ON SEQUENCES FROM anon, authenticated, service_role;

SELECT is(
  (SELECT coalesce(string_agg(d.defaclobjtype::text || ':' || a.grantee::text || ':' || a.privilege_type, ', '), '')
     FROM pg_default_acl d JOIN pg_namespace n ON n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
    WHERE n.nspname = 'public' AND d.defaclrole = to_regrole('postgres')::oid
      AND d.defaclobjtype IN ('r','S')
      AND a.grantee IN (0, to_regrole('anon')::oid, to_regrole('authenticated')::oid)),
  '',
  'ACL-G5a Supabase''s documented default-privilege revoke restores nothing for PUBLIC, anon or authenticated');

CREATE TABLE public.zz_acl_probe_after_platform (id bigserial PRIMARY KEY);
SELECT is(
  pg_temp.grants_outside('public.zz_acl_probe_after_platform'::regclass, ARRAY[to_regrole('postgres')::oid]),
  '',
  'ACL-G5b a table created after that platform revoke still reaches no role but its owner');

DROP TABLE public.zz_acl_probe_after_platform;
DROP TABLE public.zz_acl_probe_part;
DROP MATERIALIZED VIEW public.zz_acl_probe_matview;
DROP VIEW public.zz_acl_probe_view;
DROP TABLE public.zz_acl_probe_tbl;

SELECT * FROM finish();
ROLLBACK;
