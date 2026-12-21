-- AI-MODEL-CATALOG-REFRESH-002D — the GPT-6.2 Sol cutover: open GPT-6.2 Sol,
-- move every saved GPT-6.1 Sol preference onto it, and retire GPT-6.1 Sol.
--
-- Phase D of the staged path that 20261216221906 laid out (C43, C59):
--
--   A. stage GPT-6.2 Sol — 20261216221906;
--   B. apply that migration in Production and deploy the Edge Functions that
--      carry the `openai/gpt-6.2-sol@2026-12-16` price record;
--   C. canary it through an operator-written preference;
--   D. (this file) in ONE transaction, in the order the foreign key requires:
--        1. move every preference naming `openai/gpt-6.1-sol` onto
--           `openai/gpt-6.2-sol`, keeping its reasoning level exactly;
--        2. prove that no preference names GPT-6.1 Sol any more;
--        3. delete the GPT-6.1 Sol row;
--        4. open GPT-6.2 Sol — enabled, selectable, reasoning_selectable — at
--           sort position 70, the place GPT-6.1 Sol held.
--
-- The result is seven rows, every one selectable and open to manual reasoning:
--
--     10  google/gemini-3.5-flash       Gemini 3.5 Flash
--     20  google/gemini-3.6-flash       Gemini 3.6 Flash
--     30  google/gemini-3.7-flash       Gemini 3.7 Flash
--     40  google/gemini-3.8-flash       Gemini 3.8 Flash
--     50  anthropic/claude-sonnet-5-5   Claude Sonnet 5.5
--     60  anthropic/claude-opus-5-5     Claude Opus 5.5
--     70  openai/gpt-6.2-sol            GPT-6.2 Sol
--
-- Phases B and C ran in Production (2026-12-17 and 2026-12-20). The canary made
-- three calls on one account — Analyze at Automatic (`low`), Suggest at
-- Automatic (`medium`) and Analyze at a manual `max` — each completed in one
-- provider attempt and was priced under the 2026-12-16 record. `high` and
-- `xhigh` were not exercised by a call.
--
-- ## Why a saved level is carried over unchanged
--
-- GPT-6.2 Sol was staged with exactly GPT-6.1 Sol's reasoning vocabulary —
-- `low, medium, high, xhigh, max` — and the same Automatic policy (Analyze
-- `low`, Suggest `medium`), from the provider facts 20261216221906 records. The
-- preconditions below assert both rows still say so. So every level the setters
-- could have stored on GPT-6.1 Sol is one GPT-6.2 Sol lists: NULL stays NULL
-- (Automatic) and each manual level is kept verbatim. The table's own CHECK
-- also admits `minimal`, `off` and `none`, which no setter could have stored on
-- this row; a preference carrying one — or anything else neither row lists — is
-- refused before anything is written. Nothing is normalized, reset, discarded
-- or downgraded.
--
-- ## What this migration deliberately does NOT do
--
--   * It changes no runtime source and needs no Edge deployment. The resolver,
--     the reasoning policy, both setters, Settings and the OpenAI adapter are
--     data-driven from this table; the catalog IS the allowlist.
--   * It touches none of the six other rows — ids, provider models, labels,
--     flags, reasoning metadata, sort order or timestamps. A postcondition
--     proves them byte-identical.
--   * It does not change the system default (C34). A catalog row makes a model
--     selectable, never default.
--   * It does not delete a price record or rewrite telemetry. The price book
--     keeps `openai/gpt-6.1-sol@2026-09-30` and `openai/gpt-6.2-sol@2026-12-16`.
--     There is no foreign key from `ai_provider_usage_events` to the catalog,
--     so historical GPT-6.1 Sol events keep naming `gpt-6.1-sol` and their own
--     record after its row is gone.
--   * It writes no entitlement, usage counter, usage credit, internal-access,
--     telemetry, paper, project, tag, junction or auth row. A postcondition
--     reads this transaction's own write counters to prove it.
--   * It changes no table definition, constraint, trigger, function, grant or
--     policy. The ones the cutover relies on are asserted before any write.
--
-- ## Concurrency — the locks, and the order they are taken in
--
-- Two tables move here that users' requests also write: saved preferences and
-- the catalog. They are locked first, in this order:
--
--     1. public.user_ai_preferences  IN EXCLUSIVE MODE
--     2. public.ai_model_catalog     IN EXCLUSIVE MODE
--
-- The rationale is 20261001092335's and still holds, because the four
-- preference RPCs are unchanged since then:
--
--   * `set_current_user_ai_model` reads the catalog with a plain SELECT, then
--     takes `SELECT … FOR UPDATE` on the caller's preference row (ROW SHARE)
--     and writes it with UPDATE, or with `INSERT … ON CONFLICT DO NOTHING`
--     when there is no row (ROW EXCLUSIVE);
--   * `set_current_user_ai_reasoning` takes `FOR UPDATE` on the caller's row
--     first, and only then reads the catalog row it names;
--   * `clear_current_user_ai_model` (DELETE) and
--     `clear_current_user_ai_reasoning` (UPDATE) take ROW EXCLUSIVE only.
--
-- EXCLUSIVE is the weakest mode that conflicts with both ROW SHARE and ROW
-- EXCLUSIVE, so no preference write can commit while this transaction moves
-- references and deletes the old row; that is what makes the zero-reference
-- check ahead of the DELETE mean anything. It does not conflict with ACCESS
-- SHARE, so plain reads — the resolver's included — are never blocked. Every
-- conflicting lock a setter takes is preferences-first, catalog-second (the
-- model setter's catalog read takes only ACCESS SHARE), the same order as here,
-- so neither side can hold one of the two while waiting for the other.
--
-- No other application table is locked. The proof that none was written does
-- not read them: it compares this transaction's own per-table write counters
-- (`pg_stat_get_xact_tuples_*`), which need no lock and are not moved by other
-- sessions' writes.
--
-- What a concurrent caller sees:
--
--   * A model setter that validated GPT-6.1 Sol before the commit and is
--     waiting for the lock resumes after it, and its write fails with
--     `foreign_key_violation`: the foreign key check reads the committed
--     catalog, where the row is gone. A stale selection cannot be saved.
--   * After the commit the setter refuses GPT-6.1 Sol as `unknown_model` and
--     accepts GPT-6.2 Sol. Until then GPT-6.2 Sol is refused as
--     `model_not_selectable`, because that check reads the catalog without
--     waiting and sees the row as it was.
--   * The reasoning setter and both clear paths wait, then act on the row as
--     this transaction left it.
--
-- ## What the locks do NOT promise: in-flight readers get no single snapshot
--
-- `resolveEffectiveAiModel` (`_shared/aiModelSelection.ts`) makes three
-- separate reads: the access RPC, the preference row, then the catalog row.
-- Under READ COMMITTED each sees the database as of its own start, and none is
-- blocked here. So a request can read a preference still naming GPT-6.1 Sol
-- just before the commit and the catalog just after it, when that id is gone.
-- The resolver treats that as `model_missing` and serves the request with the
-- system default on Automatic. The window is the instant of the commit: one
-- request served by the default model instead of the pinned one. It is not data
-- corruption, not reachability of a retired model, not an orphaned preference
-- and not a security bypass — the saved row already names GPT-6.2 Sol, and the
-- next request reads it. Closing the window would mean one snapshot across the
-- three reads, a change to the generation path that is out of scope here.
--
-- ## Bounded waits, one transaction, and what a failure leaves
--
-- The file sets `lock_timeout = 5s` and `statement_timeout = 15s` for itself,
-- the block refuses to run unless both are in effect, and the file resets them
-- at the end. Each of the two lock waits therefore gives up after 5 seconds,
-- and the whole block after 15. Every wait inside it is one of those two lock
-- acquisitions: the rest is bounded work over an eight-row table and a table
-- with at most one row per user.
--
-- The locks, the preconditions, all three writes and the postconditions are ONE
-- `DO` statement, so they share one transaction however the file is applied:
-- `supabase db reset` runs a file a statement at a time, and `supabase db push`
-- wraps it in one transaction. (`supabase migration up` was also observed, with
-- CLI 2.111.0 locally, to write the ledger row inside that same transaction.)
-- A failed precondition, a lock or statement timeout, a failed postcondition —
-- or any other error — rolls back every change, and the migration is not
-- recorded.
--
-- A failure is not retried automatically. It means the state is not the one
-- this file was reviewed against, or that the locks were not available within
-- the bound; a second attempt needs the state re-read and its own authorization.
--
-- Durable decisions: C33 (the catalog), C34 (the system default), C39, C41
-- (PaperLume's reasoning policy), C43 (stage → canary → activate), C59.


SET lock_timeout = '5s';
SET statement_timeout = '15s';

-- ═════════════════════════════════════════════════════════════════════════════
-- The cutover — preconditions, three writes and their proof, atomically
-- ═════════════════════════════════════════════════════════════════════════════
DO $cutover$
DECLARE
  -- The vocabulary both rows list, and the lists a user is offered before and
  -- after, in render order.
  c_levels CONSTANT TEXT[] := ARRAY['low', 'medium', 'high', 'xhigh', 'max'];
  c_before CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                    'google/gemini-3.7-flash', 'google/gemini-3.8-flash',
                                    'anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5',
                                    'openai/gpt-6.1-sol'];
  c_after  CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                    'google/gemini-3.7-flash', 'google/gemini-3.8-flash',
                                    'anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5',
                                    'openai/gpt-6.2-sol'];
  v_count        INTEGER;
  v_n            INTEGER;
  v_text         TEXT;
  v_writes_b     JSONB;
  v_others_b     TEXT;
  v_sol_created  TIMESTAMPTZ;
  v_migrating    UUID[];
  v_moving_b     TEXT;
  v_untouched_b  TEXT;
  v_prefs_b      INTEGER;
BEGIN
  -- ═══════════════════════════════════════════════════════════════════════
  -- 0. The session this runs in
  -- ═══════════════════════════════════════════════════════════════════════

  IF current_setting('lock_timeout') IS DISTINCT FROM '5s'
     OR current_setting('statement_timeout') IS DISTINCT FROM '15s' THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the file''s timeouts are not in effect (lock_timeout %, statement_timeout %); run the whole file, not this block alone',
      current_setting('lock_timeout'), current_setting('statement_timeout');
  END IF;
  -- Each statement below must see what committed before it: the reads after
  -- the locks then see every write the locks waited for.
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: transaction isolation is %; this cutover is reviewed under read committed',
      current_setting('transaction_isolation');
  END IF;
  -- In `replica` mode neither the foreign key nor the updated_at triggers fire.
  IF current_setting('session_replication_role') IS DISTINCT FROM 'origin' THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: session_replication_role is %; the foreign key and triggers must fire',
      current_setting('session_replication_role');
  END IF;
  IF NOT current_setting('track_counts')::BOOLEAN THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: track_counts is off, so the no-other-write check could not observe anything';
  END IF;
  -- Both tables force row-level security. With row_security off, a read that a
  -- policy would filter raises an error instead, so no count below can be
  -- silently short.
  PERFORM set_config('row_security', 'off', true);

  -- What this transaction has written so far, per table: the baseline for the
  -- no-other-write proof in section 8.
  SELECT COALESCE(jsonb_object_agg(c.oid::TEXT, jsonb_build_array(
           pg_stat_get_xact_tuples_inserted(c.oid),
           pg_stat_get_xact_tuples_updated(c.oid),
           pg_stat_get_xact_tuples_deleted(c.oid))), '{}'::JSONB)
    INTO v_writes_b
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname IN ('public', 'auth', 'storage') AND c.relkind IN ('r', 'p');

  -- ── Locks, before the first read that anything is decided on ─────────────
  LOCK TABLE public.user_ai_preferences IN EXCLUSIVE MODE;
  LOCK TABLE public.ai_model_catalog    IN EXCLUSIVE MODE;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 1. Fail-closed starting state: the exact reviewed eight-row catalog
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- Every check is a state this cutover was reviewed against. Drift aborts the
  -- migration rather than being normalized away. No timestamp is asserted, so
  -- the same checks hold on a fresh replay and in Production.

  -- Already cut over: say so by name, before any row count does.
  IF NOT EXISTS (SELECT 1 FROM public.ai_model_catalog WHERE id = 'openai/gpt-6.1-sol')
     AND EXISTS (SELECT 1 FROM public.ai_model_catalog WHERE id = 'openai/gpt-6.2-sol' AND selectable) THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the catalog is already cut over (GPT-6.1 Sol absent, GPT-6.2 Sol selectable); refusing to run again';
  END IF;

  -- The staged row: present once — by id and by the wire model — and exactly
  -- as 20261216221906 staged it, both closed flags included.
  SELECT count(*) INTO v_count FROM public.ai_model_catalog
   WHERE id = 'openai/gpt-6.2-sol' OR (provider, provider_model) = ('openai', 'gpt-6.2-sol');
  IF v_count = 0 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the staged GPT-6.2 Sol row is missing';
  END IF;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: % rows name GPT-6.2 Sol; expected exactly the staged one', v_count;
  END IF;
  SELECT count(*) INTO v_count
  FROM public.ai_model_catalog
  WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
         reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
         reasoning_selectable)
      = ('openai/gpt-6.2-sol', 'openai', 'gpt-6.2-sol', 'GPT-6.2 Sol',
         true, false, 80, c_levels, 'low', 'medium', false);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the GPT-6.2 Sol row is not in its exact staged state';
  END IF;

  -- The row to retire: present, and still fully live. Retiring a row something
  -- already closed would mean the state under review is not the state changed.
  SELECT count(*) INTO v_count FROM public.ai_model_catalog
   WHERE id = 'openai/gpt-6.1-sol' OR (provider, provider_model) = ('openai', 'gpt-6.1-sol');
  IF v_count = 0 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the GPT-6.1 Sol row to retire is missing';
  END IF;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: % rows name GPT-6.1 Sol; expected exactly one', v_count;
  END IF;
  SELECT count(*) INTO v_count
  FROM public.ai_model_catalog
  WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
         reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
         reasoning_selectable)
      = ('openai/gpt-6.1-sol', 'openai', 'gpt-6.1-sol', 'GPT-6.1 Sol',
         true, true, 70, c_levels, 'low', 'medium', true);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the GPT-6.1 Sol row is not in its exact reviewed live state';
  END IF;

  -- The six other rows, field by field. They must come out byte-identical.
  SELECT count(*) INTO v_count
  FROM public.ai_model_catalog
  WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
         reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
         reasoning_selectable) IN (
    ('google/gemini-3.5-flash', 'google', 'gemini-3.5-flash', 'Gemini 3.5 Flash',
     true, true, 10, ARRAY['minimal','low','medium','high'], 'minimal', 'medium', true),
    ('google/gemini-3.6-flash', 'google', 'gemini-3.6-flash', 'Gemini 3.6 Flash',
     true, true, 20, ARRAY['minimal','low','medium','high'], 'minimal', 'medium', true),
    ('google/gemini-3.7-flash', 'google', 'gemini-3.7-flash', 'Gemini 3.7 Flash',
     true, true, 30, ARRAY['low','medium','high'], 'low', 'medium', true),
    ('google/gemini-3.8-flash', 'google', 'gemini-3.8-flash', 'Gemini 3.8 Flash',
     true, true, 40, ARRAY['low','medium','high'], 'low', 'medium', true),
    ('anthropic/claude-sonnet-5-5', 'anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5',
     true, true, 50, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
    ('anthropic/claude-opus-5-5', 'anthropic', 'claude-opus-5-5', 'Claude Opus 5.5',
     true, true, 60, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true)
  );
  IF v_count <> 6 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the six other catalog rows are not in their exact reviewed state (% of 6)', v_count;
  END IF;

  -- …and nothing else: an unexpected additional row is refused.
  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 8 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: catalog holds % row(s); expected exactly the 8 reviewed rows', v_count;
  END IF;

  -- The user-visible invariant this migration changes, stated before it does.
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_before
     OR (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
          WHERE reasoning_selectable) IS DISTINCT FROM c_before THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the offered models are not the exact seven live rows';
  END IF;

  -- ── The table definitions this file's checks rely on ─────────────────────
  -- Exactly the reviewed columns, so no unreviewed column carries state the
  -- row checks above cannot see.
  IF (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attname)
        FROM pg_attribute a
       WHERE a.attrelid = 'public.ai_model_catalog'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM
       'auto_analyze_reasoning_level:text,auto_suggest_reasoning_level:text,created_at:timestamp with time zone,'
       'display_name:text,enabled:boolean,id:text,provider:text,provider_model:text,reasoning_levels:text[],'
       'reasoning_selectable:boolean,selectable:boolean,sort_order:integer,updated_at:timestamp with time zone' THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: public.ai_model_catalog does not have exactly the reviewed columns';
  END IF;
  IF (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attname)
        FROM pg_attribute a
       WHERE a.attrelid = 'public.user_ai_preferences'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM
       'created_at:timestamp with time zone,preferred_model_id:text,preferred_reasoning_level:text,'
       'updated_at:timestamp with time zone,user_id:uuid' THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: public.user_ai_preferences does not have exactly the reviewed columns';
  END IF;

  -- The foreign key is the backstop behind the zero-reference check: one key
  -- from the preference to the catalog id, NO ACTION on delete and on update,
  -- checked immediately, validated. CASCADE or SET NULL would turn the DELETE
  -- into a silent write to saved choices; DEFERRABLE would move the check away.
  SELECT count(*) INTO v_count FROM pg_constraint k
   WHERE k.conrelid = 'public.user_ai_preferences'::regclass AND k.contype = 'f'
     AND k.confrelid = 'public.ai_model_catalog'::regclass;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: % foreign key(s) run from user_ai_preferences to the catalog; expected exactly one', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM pg_constraint k
   WHERE k.conrelid = 'public.user_ai_preferences'::regclass AND k.contype = 'f'
     AND k.confrelid = 'public.ai_model_catalog'::regclass
     AND k.conkey = ARRAY[(SELECT a.attnum FROM pg_attribute a
                            WHERE a.attrelid = 'public.user_ai_preferences'::regclass
                              AND a.attname = 'preferred_model_id')]
     AND k.confkey = ARRAY[(SELECT a.attnum FROM pg_attribute a
                             WHERE a.attrelid = 'public.ai_model_catalog'::regclass
                               AND a.attname = 'id')]
     AND k.confdeltype = 'a' AND k.confupdtype = 'a'
     AND NOT k.condeferrable AND k.convalidated;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the preference foreign key is not the reviewed NO ACTION, immediate, validated key on preferred_model_id';
  END IF;

  -- Exactly the two updated_at triggers, enabled, BEFORE UPDATE FOR EACH ROW
  -- (tgtype 19). They are the only thing allowed to move a timestamp here, and
  -- any other trigger could write somewhere this file does not look.
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal
     AND t.tgrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: % trigger(s) on the two tables; expected exactly the two updated_at triggers', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgtype = 19
     AND t.tgfoid = 'public.update_updated_at_column()'::regprocedure
     AND ((t.tgrelid = 'public.user_ai_preferences'::regclass AND t.tgname = 'update_user_ai_preferences_updated_at')
       OR (t.tgrelid = 'public.ai_model_catalog'::regclass AND t.tgname = 'update_ai_model_catalog_updated_at'));
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the updated_at triggers are not the two reviewed, enabled BEFORE UPDATE triggers';
  END IF;

  -- The client posture opening a model relies on: row-level security forced,
  -- one read policy each, SELECT for authenticated and nothing for any other
  -- API role. Opening GPT-6.2 Sol is safe only while no client can write
  -- either table directly.
  SELECT count(*) INTO v_count FROM pg_class c
   WHERE c.oid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass)
     AND c.relrowsecurity AND c.relforcerowsecurity;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: row-level security is not enabled and forced on both tables';
  END IF;
  SELECT string_agg(c.relname::text || ':' || p.polcmd::text || ':' || p.polroles::regrole[]::text, ',' ORDER BY c.relname, p.polname)
    INTO v_text
    FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
   WHERE p.polrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_text IS DISTINCT FROM 'ai_model_catalog:r:{authenticated},user_ai_preferences:r:{authenticated}' THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the policies on the two tables are not exactly one read policy each, for authenticated (%)',
      coalesce(v_text, 'none');
  END IF;
  IF has_table_privilege('anon', 'public.ai_model_catalog', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
     OR has_table_privilege('anon', 'public.user_ai_preferences', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
     OR has_table_privilege('service_role', 'public.ai_model_catalog', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('service_role', 'public.user_ai_preferences', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('authenticated', 'public.ai_model_catalog', 'INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('authenticated', 'public.user_ai_preferences', 'INSERT, UPDATE, DELETE, TRUNCATE')
     OR NOT has_table_privilege('authenticated', 'public.ai_model_catalog', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.user_ai_preferences', 'SELECT') THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the API roles'' table privileges are not the reviewed SELECT-for-authenticated-only posture';
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 2. Refuse an unlisted reasoning level BEFORE writing anything
  -- ═══════════════════════════════════════════════════════════════════════
  SELECT count(*) INTO v_count FROM public.user_ai_preferences
   WHERE preferred_model_id = 'openai/gpt-6.1-sol'
     AND preferred_reasoning_level IS NOT NULL
     AND NOT (preferred_reasoning_level = ANY (c_levels));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: % GPT-6.1 Sol preference(s) carry a level neither row lists; refusing to normalize, reset or drop it', v_count;
  END IF;

  -- ── Capture what may not move, and what may move only in one way ─────────
  -- Whole rows, timestamps included. Read under the two locks, so no other
  -- session can change them before section 8 reads them again.
  SELECT md5(string_agg(t::TEXT, '|' ORDER BY t.id)) INTO v_others_b
    FROM public.ai_model_catalog t
   WHERE t.id NOT IN ('openai/gpt-6.1-sol', 'openai/gpt-6.2-sol');
  SELECT t.created_at INTO v_sol_created
    FROM public.ai_model_catalog t WHERE t.id = 'openai/gpt-6.2-sol';
  -- The rows this migration may rewrite, by USER, so a row that already named
  -- GPT-6.2 Sol (an operator-written canary preference) counts as untouched.
  SELECT COALESCE(array_agg(p.user_id ORDER BY p.user_id), ARRAY[]::UUID[]) INTO v_migrating
    FROM public.user_ai_preferences p WHERE p.preferred_model_id = 'openai/gpt-6.1-sol';
  -- What must survive the rewrite on those rows: owner, level, creation time.
  SELECT md5(COALESCE(string_agg(p.user_id::TEXT || '|' || COALESCE(p.preferred_reasoning_level, '<automatic>')
                                   || '|' || p.created_at::TEXT, ';' ORDER BY p.user_id), ''))
    INTO v_moving_b
    FROM public.user_ai_preferences p WHERE p.user_id = ANY (v_migrating);
  SELECT md5(COALESCE(string_agg(p::TEXT, '|' ORDER BY p.user_id), '')) INTO v_untouched_b
    FROM public.user_ai_preferences p WHERE NOT (p.user_id = ANY (v_migrating));
  SELECT count(*) INTO v_prefs_b FROM public.user_ai_preferences;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 3. Move every GPT-6.1 Sol preference onto GPT-6.2 Sol
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- Set-based, so correct for zero, one or many rows; no population is assumed.
  -- Only the model id is in the SET list: the level, the owner and created_at
  -- cannot change, and the BEFORE UPDATE trigger moves updated_at.
  UPDATE public.user_ai_preferences
     SET preferred_model_id = 'openai/gpt-6.2-sol'
   WHERE preferred_model_id = 'openai/gpt-6.1-sol';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> cardinality(v_migrating) THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: moved % preference(s); expected the % counted under the lock',
      v_n, cardinality(v_migrating);
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 4. Preference postconditions — the gate the DELETE stands behind
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM public.user_ai_preferences
   WHERE preferred_model_id = 'openai/gpt-6.1-sol';
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: % preference(s) still name GPT-6.1 Sol; refusing to delete it', v_count;
  END IF;

  -- A rewrite, never an insert or a delete.
  SELECT count(*) INTO v_count FROM public.user_ai_preferences;
  IF v_count <> v_prefs_b THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: preference row count moved % -> %', v_prefs_b, v_count;
  END IF;

  -- Each moved row: same owner, same level, same creation time; it names
  -- GPT-6.2 Sol, and its updated_at is this transaction's — set by the trigger.
  IF (SELECT md5(COALESCE(string_agg(p.user_id::TEXT || '|' || COALESCE(p.preferred_reasoning_level, '<automatic>')
                                       || '|' || p.created_at::TEXT, ';' ORDER BY p.user_id), ''))
        FROM public.user_ai_preferences p WHERE p.user_id = ANY (v_migrating))
     IS DISTINCT FROM v_moving_b THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: a moved preference changed its owner, reasoning level or created_at';
  END IF;
  SELECT count(*) INTO v_count FROM public.user_ai_preferences p
   WHERE p.user_id = ANY (v_migrating)
     AND p.preferred_model_id = 'openai/gpt-6.2-sol'
     AND p.updated_at = now();
  IF v_count <> cardinality(v_migrating) THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: % of % moved preference(s) name GPT-6.2 Sol with a trigger-set updated_at',
      v_count, cardinality(v_migrating);
  END IF;

  -- Every other preference is byte-identical, updated_at included.
  IF (SELECT md5(COALESCE(string_agg(p::TEXT, '|' ORDER BY p.user_id), ''))
        FROM public.user_ai_preferences p WHERE NOT (p.user_id = ANY (v_migrating)))
     IS DISTINCT FROM v_untouched_b THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: a preference outside the moving set was written';
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 5. Retire GPT-6.1 Sol
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- One row, by id. Were a preference still to name it, the NO ACTION foreign
  -- key would abort here — the backstop behind section 4, not a substitute.
  DELETE FROM public.ai_model_catalog WHERE id = 'openai/gpt-6.1-sol';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: deleted % catalog row(s); expected exactly 1', v_n;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 6. Open GPT-6.2 Sol at 70
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- The three flags and sort_order only — `enabled` was asserted true above,
  -- so stating it changes nothing. Provider, provider_model, display_name and
  -- the reasoning metadata are absent from the SET list, so this statement
  -- cannot alter what the canary exercised.
  UPDATE public.ai_model_catalog
     SET enabled = true,
         selectable = true,
         reasoning_selectable = true,
         sort_order = 70
   WHERE id = 'openai/gpt-6.2-sol';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: opened % row(s); expected exactly 1', v_n;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 7. The final catalog, exactly
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 7 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: catalog holds % row(s) after the cutover; expected exactly 7', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM public.ai_model_catalog
   WHERE id = 'openai/gpt-6.1-sol' OR (provider, provider_model) = ('openai', 'gpt-6.1-sol');
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: GPT-6.1 Sol survived the cutover in % row(s)', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.ai_model_catalog
  WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
         reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
         reasoning_selectable) IN (
    ('google/gemini-3.5-flash', 'google', 'gemini-3.5-flash', 'Gemini 3.5 Flash',
     true, true, 10, ARRAY['minimal','low','medium','high'], 'minimal', 'medium', true),
    ('google/gemini-3.6-flash', 'google', 'gemini-3.6-flash', 'Gemini 3.6 Flash',
     true, true, 20, ARRAY['minimal','low','medium','high'], 'minimal', 'medium', true),
    ('google/gemini-3.7-flash', 'google', 'gemini-3.7-flash', 'Gemini 3.7 Flash',
     true, true, 30, ARRAY['low','medium','high'], 'low', 'medium', true),
    ('google/gemini-3.8-flash', 'google', 'gemini-3.8-flash', 'Gemini 3.8 Flash',
     true, true, 40, ARRAY['low','medium','high'], 'low', 'medium', true),
    ('anthropic/claude-sonnet-5-5', 'anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5',
     true, true, 50, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
    ('anthropic/claude-opus-5-5', 'anthropic', 'claude-opus-5-5', 'Claude Opus 5.5',
     true, true, 60, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
    ('openai/gpt-6.2-sol', 'openai', 'gpt-6.2-sol', 'GPT-6.2 Sol',
     true, true, 70, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true)
  );
  IF v_count <> 7 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the final seven rows are not exactly as approved (% of 7)', v_count;
  END IF;

  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog) IS DISTINCT FROM c_after
     OR (SELECT array_agg(sort_order ORDER BY sort_order, id) FROM public.ai_model_catalog)
          IS DISTINCT FROM ARRAY[10, 20, 30, 40, 50, 60, 70] THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the final order is not the approved seven at 10..70';
  END IF;
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_after
     OR (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
          WHERE reasoning_selectable) IS DISTINCT FROM c_after THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the offered models are not exactly the final seven';
  END IF;

  -- Every preference names a row that exists and lists its level — the whole
  -- table, so a pre-existing GPT-6.2 Sol row is held to the same rule now that
  -- the model is open to manual reasoning.
  SELECT count(*) INTO v_count
  FROM public.user_ai_preferences p
  WHERE NOT EXISTS (
    SELECT 1 FROM public.ai_model_catalog c
     WHERE c.id = p.preferred_model_id
       AND (p.preferred_reasoning_level IS NULL
            OR p.preferred_reasoning_level = ANY (c.reasoning_levels)));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: % preference(s) name a missing model or a level that model does not list', v_count;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 8. Nothing else moved
  -- ═══════════════════════════════════════════════════════════════════════

  IF (SELECT md5(string_agg(t::TEXT, '|' ORDER BY t.id)) FROM public.ai_model_catalog t
       WHERE t.id <> 'openai/gpt-6.2-sol') IS DISTINCT FROM v_others_b THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: one of the six other catalog rows was written';
  END IF;
  SELECT count(*) INTO v_count FROM public.ai_model_catalog t
   WHERE t.id = 'openai/gpt-6.2-sol' AND t.created_at = v_sol_created AND t.updated_at = now();
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: the GPT-6.2 Sol row lost its created_at or its updated_at was not set by the trigger';
  END IF;

  -- This transaction's own writes, table by table: one UPDATE per moved
  -- preference, one catalog DELETE and one catalog UPDATE — and none at all
  -- anywhere else in public, auth or storage. Concurrent sessions' writes do
  -- not reach these counters, so this proves what THIS migration wrote; it
  -- says nothing about other traffic, which the locks above do not stop.
  SELECT string_agg(format('%s.%s %s/%s/%s', n.nspname, c.relname, d.ins, d.upd, d.del), ', '
                    ORDER BY n.nspname, c.relname)
    INTO v_text
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL (SELECT
      pg_stat_get_xact_tuples_inserted(c.oid) - COALESCE((v_writes_b -> c.oid::TEXT ->> 0)::BIGINT, 0) AS ins,
      pg_stat_get_xact_tuples_updated(c.oid)  - COALESCE((v_writes_b -> c.oid::TEXT ->> 1)::BIGINT, 0) AS upd,
      pg_stat_get_xact_tuples_deleted(c.oid)  - COALESCE((v_writes_b -> c.oid::TEXT ->> 2)::BIGINT, 0) AS del) d
   WHERE n.nspname IN ('public', 'auth', 'storage') AND c.relkind IN ('r', 'p')
     AND (d.ins <> 0
          OR d.upd <> CASE WHEN c.oid = 'public.user_ai_preferences'::regclass THEN cardinality(v_migrating)
                           WHEN c.oid = 'public.ai_model_catalog'::regclass THEN 1
                           ELSE 0 END
          OR d.del <> CASE WHEN c.oid = 'public.ai_model_catalog'::regclass THEN 1 ELSE 0 END);
  IF v_text IS NOT NULL THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002d: this transaction''s writes are not exactly the cutover''s (inserted/updated/deleted): %', v_text;
  END IF;

  RAISE NOTICE 'ai_catalog_refresh_002d: cutover complete — 7 rows, GPT-6.2 Sol open at 70, GPT-6.1 Sol retired';
END
$cutover$;

RESET statement_timeout;
RESET lock_timeout;
