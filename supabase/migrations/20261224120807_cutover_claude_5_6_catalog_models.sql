-- ANTHROPIC-MODEL-UPGRADE-001D — the Claude 5.6 cutover: open Claude Sonnet 5.6
-- and Claude Opus 5.6, move every saved Claude 5.5 preference onto its 5.6
-- replacement, and retire both 5.5 rows in place.
--
-- Phase D of the staged path that 20261223191923 laid out (C43, C59):
--
--   A. stage both 5.6 rows — 20261223191923;
--   B. apply that migration in Production and deploy the Edge Functions that
--      carry the `anthropic/claude-sonnet-5-6@2026-12-23` and
--      `anthropic/claude-opus-5-6@2026-12-23` price records;
--   C. canary both models through an operator-written preference;
--   D. (this file) in ONE transaction:
--        1. install the preference guard described below;
--        2. open both 5.6 rows — selectable, open to manual reasoning — at the
--           sort positions 50 and 60 that the 5.5 rows hold;
--        3. move every preference naming a 5.5 model onto the 5.6 model of the
--           same family, keeping its reasoning level exactly;
--        4. prove that no preference names a 5.5 model any more;
--        5. retire both 5.5 rows in place: not enabled, not selectable, not open
--           to manual reasoning, at 150 and 160.
--
-- The result is nine rows, seven of them selectable and open to manual
-- reasoning:
--
--     10  google/gemini-3.5-flash       Gemini 3.5 Flash
--     20  google/gemini-3.6-flash       Gemini 3.6 Flash
--     30  google/gemini-3.7-flash       Gemini 3.7 Flash
--     40  google/gemini-3.8-flash       Gemini 3.8 Flash
--     50  anthropic/claude-sonnet-5-6   Claude Sonnet 5.6
--     60  anthropic/claude-opus-5-6     Claude Opus 5.6
--     70  openai/gpt-6.2-sol            GPT-6.2 Sol
--    150  anthropic/claude-sonnet-5-5   Claude Sonnet 5.5   (retired)
--    160  anthropic/claude-opus-5-5     Claude Opus 5.5     (retired)
--
-- Phases B and C ran in Production on 2026-12-23 and 2026-12-24
-- (ANTHROPIC-MODEL-UPGRADE-001C): eleven calls on one account, each completed
-- in one provider attempt and priced under the 2026-12-23 records. The Privacy
-- Policy amendment that describes Claude Opus 5.6's retention as a Covered
-- Model took effect on December 24, 2026; it is the approval 20261223191923
-- named as a condition of opening that model to users.
--
-- ## Why the retired rows stay
--
-- A retired model keeps its row, so its id, provider model and display name
-- stay readable: a client that still renders a saved choice, and every
-- historical record that names the model, keep resolving. Nothing references
-- the rows except preferences, and section 7 proves none still does.
--
-- ## Why a saved level is carried over unchanged
--
-- Claude 5.6 was staged with exactly the 5.5 models' reasoning vocabulary —
-- `low, medium, high, xhigh, max` — and the same Automatic policy (Analyze
-- `low`, Suggest `medium`). The preconditions below assert all four rows still
-- say so, and section 2 checks every moving preference against the level list
-- of the row it moves TO. So NULL stays NULL (Automatic) and each manual level
-- is kept verbatim. The table's own CHECK also admits `minimal`, `off` and
-- `none`, which no setter could have stored on a 5.5 row; a preference carrying
-- one — or anything else the 5.6 row does not list — is refused before anything
-- is written. Nothing is normalized, reset, discarded or downgraded.
--
-- ## The preference guard, and why it is part of this cutover
--
-- 20261220215316 retired a row by DELETE, and its foreign key was the backstop
-- for a race: a model setter that had validated the retiring model before the
-- commit, and was waiting for the lock, resumed after it and failed with
-- `foreign_key_violation` because the row was gone. Retiring IN PLACE removes
-- that backstop. The row still exists, so the foreign key passes, and that same
-- waiting setter would write the retired model into the user's preference
-- after the cutover committed — a persistent preference on a model that is no
-- longer enabled, which the resolver would silently serve with the system
-- default.
--
-- The window is real, not theoretical: `set_current_user_ai_model` reads the
-- catalog with a plain SELECT, which the locks below do not block, and only
-- then waits for its row lock. The reverse artifact has the same window in the
-- other direction: a stale save of a 5.6 model would land on a re-staged row.
--
-- The setter cannot close it on its own. A call already inside the function
-- when this transaction commits keeps running the body it started with, so a
-- re-check added to the setter here would not protect the calls that are
-- waiting at that instant. A check made at WRITE time does: a trigger created in
-- this transaction is seen by every write that waited for these locks, because
-- a session that acquires a table lock processes the catalog invalidations
-- committed before it.
--
-- So this file installs `public.user_ai_preferences_require_selectable_model()`
-- as a BEFORE INSERT OR UPDATE OF preferred_model_id trigger. It states the
-- setter's own rule again at the moment of writing:
--
--   * A write made on behalf of a signed-in user — `auth.uid()` is set — must
--     name a catalog row that is enabled AND selectable when the write happens.
--     Otherwise it fails with `check_violation`, writes nothing, and the RPC
--     call that made it fails as a whole.
--   * A write with no end-user identity — this migration, the reverse artifact,
--     an operator-written canary preference (C43) — is not checked. Staged rows
--     must stay reachable by an operator; the foreign key still applies.
--
-- The function is VOLATILE on purpose. Under READ COMMITTED a VOLATILE
-- function's queries see what committed before each of them started, so the
-- catalog it reads is the one this cutover left, not the one the waiting setter
-- saw when it began. It is SECURITY INVOKER, so it reads the catalog with the
-- privileges of the writer — every legitimate writer is the owner, directly or
-- through a SECURITY DEFINER setter — and it is executable by its owner only:
-- a trigger fires without the caller's EXECUTE. It reads one row by primary key
-- and writes nothing.
--
-- `set_current_user_ai_reasoning`, `clear_current_user_ai_reasoning` and
-- `clear_current_user_ai_model` never set `preferred_model_id`, so the trigger
-- does not fire for them; the reasoning setter already reads the catalog after
-- its row lock.
--
-- ## What this migration deliberately does NOT do
--
--   * It changes no runtime source. The resolver, the reasoning policy, both
--     setters, Settings and the Anthropic adapter are data-driven from this
--     table; the catalog IS the allowlist. The Claude 5.6 Analyze ceiling at
--     `max` (D6) is Edge code in the same change, not data here.
--   * It deletes no row. Both 5.5 rows stay, retired.
--   * It touches none of the five other rows — ids, provider models, labels,
--     flags, reasoning metadata, sort order or timestamps. A postcondition
--     proves them byte-identical.
--   * It does not change the system default (C34). A catalog row makes a model
--     selectable, never default.
--   * It does not delete a price record or rewrite telemetry. The price book
--     keeps the 5.5 and 5.6 records. There is no foreign key from
--     `ai_provider_usage_events` to the catalog, so historical 5.5 events keep
--     naming their model and their own record.
--   * It writes no entitlement, usage counter, usage credit, internal-access,
--     telemetry, paper, project, tag, junction or auth row. A postcondition
--     reads this transaction's own write counters to prove it.
--   * Apart from the guard, it changes no table definition, constraint,
--     trigger, function, grant or policy. The ones the cutover relies on are
--     asserted before any write.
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
-- references and retires the old rows; that is what makes the zero-reference
-- check ahead of the retirement mean anything. It does not conflict with ACCESS
-- SHARE, so plain reads — the resolver's included — are never blocked. Every
-- conflicting lock a setter takes is preferences-first, catalog-second (the
-- model setter's catalog read takes only ACCESS SHARE), the same order as here,
-- so neither side can hold one of the two while waiting for the other. The
-- trigger is created after both locks, so the SHARE ROW EXCLUSIVE lock it needs
-- is already covered by the EXCLUSIVE lock this transaction holds.
--
-- No other application table is locked. The proof that none was written does
-- not read them: it compares this transaction's own per-table write counters
-- (`pg_stat_get_xact_tuples_*`), which need no lock and are not moved by other
-- sessions' writes.
--
-- What a concurrent caller sees:
--
--   * A model setter that validated a 5.5 model before the commit and is
--     waiting for the lock resumes after it, and its write fails with
--     `check_violation` from the guard: the guard reads the committed catalog,
--     where the row is retired. A stale selection cannot be saved, and the
--     preference keeps what this transaction left — on a 5.6 model if it was
--     moved.
--   * After the commit the setter refuses a 5.5 model as `model_disabled` and
--     accepts its 5.6 replacement. Until then a 5.6 model is refused as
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
-- blocked here. So a request can read a preference still naming a 5.5 model
-- just before the commit and its catalog row just after it, when the row is
-- retired. The resolver treats that as `model_disabled` and serves the request
-- with the system default on Automatic; a request whose catalog read came
-- before the commit is served by the 5.5 model it read. Either way the window
-- is the instant of the commit and one request. It is not data corruption, not
-- reachability of a retired model after the commit, not an orphaned preference
-- and not a security bypass — the saved row already names Claude 5.6, and the
-- next request reads it. Closing the window would mean one snapshot across the
-- three reads, a change to the generation path that is out of scope here.
--
-- ## Bounded waits, one transaction, and what a failure leaves
--
-- The file sets `lock_timeout = 5s` and `statement_timeout = 15s` for itself,
-- the block refuses to run unless both are in effect, and the file resets them
-- at the end. Each of the two lock waits therefore gives up after 5 seconds,
-- and the whole block after 15. Every wait inside it is one of those two lock
-- acquisitions: the rest is bounded work over a nine-row table and a table
-- with at most one row per user.
--
-- The locks, the preconditions, the guard, all three writes and the
-- postconditions are ONE `DO` statement, so they share one transaction however
-- the file is applied: `supabase db reset` runs a file a statement at a time,
-- and `supabase db push` wraps it in one transaction. (`supabase migration up`
-- was also observed, with CLI 2.111.0 locally, to write the ledger row inside
-- that same transaction.) A failed precondition, a lock or statement timeout,
-- a failed postcondition — or any other error — rolls back every change,
-- the guard included, and the migration is not recorded.
--
-- A failure is not retried automatically. It means the state is not the one
-- this file was reviewed against, or that the locks were not available within
-- the bound; a second attempt needs the state re-read and its own authorization.
--
-- ## Reversal
--
-- `supabase/rollbacks/20261224120807_reverse_claude_5_6_catalog_cutover.sql` is
-- the reviewed way back. It lives outside `supabase/migrations/`, so no
-- migration command can apply it; an operator runs it, under its own
-- authorization, only from the exact state this file leaves. It re-opens both
-- 5.5 rows, moves every 5.6 preference back (including ones saved after the
-- cutover) and returns both 5.6 rows to staged. It keeps the guard.
--
-- Durable decisions: C33 (the catalog), C34 (the system default), C39, C41
-- (PaperLume's reasoning policy), C43 (stage → canary → activate), C59, C62
-- (the preference guard).


SET lock_timeout = '5s';
SET statement_timeout = '15s';

-- ═════════════════════════════════════════════════════════════════════════════
-- The cutover — preconditions, the guard, three writes and their proof,
-- atomically
-- ═════════════════════════════════════════════════════════════════════════════
DO $cutover$
DECLARE
  -- The vocabulary all four Claude rows list.
  c_levels CONSTANT TEXT[] := ARRAY['low', 'medium', 'high', 'xhigh', 'max'];
  c_s55    CONSTANT TEXT := 'anthropic/claude-sonnet-5-5';
  c_o55    CONSTANT TEXT := 'anthropic/claude-opus-5-5';
  c_s56    CONSTANT TEXT := 'anthropic/claude-sonnet-5-6';
  c_o56    CONSTANT TEXT := 'anthropic/claude-opus-5-6';
  -- What a user is offered before and after, in render order.
  c_before CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                    'google/gemini-3.7-flash', 'google/gemini-3.8-flash',
                                    'anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5',
                                    'openai/gpt-6.2-sol'];
  c_after  CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                    'google/gemini-3.7-flash', 'google/gemini-3.8-flash',
                                    'anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6',
                                    'openai/gpt-6.2-sol'];
  -- Every row afterwards, in catalog order.
  c_final  CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                    'google/gemini-3.7-flash', 'google/gemini-3.8-flash',
                                    'anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6',
                                    'openai/gpt-6.2-sol',
                                    'anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5'];
  r              RECORD;
  v_count        INTEGER;
  v_n            INTEGER;
  v_text         TEXT;
  v_writes_b     JSONB;
  v_others_b     TEXT;
  v_claude_b     TEXT;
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
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the file''s timeouts are not in effect (lock_timeout %, statement_timeout %); run the whole file, not this block alone',
      current_setting('lock_timeout'), current_setting('statement_timeout');
  END IF;
  -- Each statement below must see what committed before it: the reads after
  -- the locks then see every write the locks waited for.
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: transaction isolation is %; this cutover is reviewed under read committed',
      current_setting('transaction_isolation');
  END IF;
  -- In `replica` mode neither the foreign key nor any trigger fires.
  IF current_setting('session_replication_role') IS DISTINCT FROM 'origin' THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: session_replication_role is %; the foreign key and triggers must fire',
      current_setting('session_replication_role');
  END IF;
  IF NOT current_setting('track_counts')::BOOLEAN THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: track_counts is off, so the no-other-write check could not observe anything';
  END IF;
  -- Both tables force row-level security. With row_security off, a read that a
  -- policy would filter raises an error instead, so no count below can be
  -- silently short.
  PERFORM set_config('row_security', 'off', true);

  -- What this transaction has written so far, per table: the baseline for the
  -- no-other-write proof in section 11.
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
  -- 1. Fail-closed starting state: the exact reviewed nine-row catalog
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- Every check is a state this cutover was reviewed against. Drift aborts the
  -- migration rather than being normalized away. No timestamp is asserted, so
  -- the same checks hold on a fresh replay and in Production.

  -- Already cut over: say so by name, before any row count does.
  IF EXISTS (SELECT 1 FROM public.ai_model_catalog WHERE id IN (c_s56, c_o56) AND selectable)
     AND NOT EXISTS (SELECT 1 FROM public.ai_model_catalog WHERE id IN (c_s55, c_o55) AND enabled) THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the catalog is already cut over (Claude 5.6 selectable, Claude 5.5 retired); refusing to run again';
  END IF;

  -- The four Claude rows: each present once — by id and by the wire model —
  -- and exactly as reviewed. The 5.5 rows are fully live; the 5.6 rows are as
  -- 20261223191923 staged them, both closed flags included.
  FOR r IN
    SELECT * FROM (VALUES
      (c_s55, 'claude-sonnet-5-5', 'Claude Sonnet 5.5', true,  50, true,  'the Claude Sonnet 5.5 row to retire'),
      (c_o55, 'claude-opus-5-5',   'Claude Opus 5.5',   true,  60, true,  'the Claude Opus 5.5 row to retire'),
      (c_s56, 'claude-sonnet-5-6', 'Claude Sonnet 5.6', false, 80, false, 'the staged Claude Sonnet 5.6 row'),
      (c_o56, 'claude-opus-5-6',   'Claude Opus 5.6',   false, 90, false, 'the staged Claude Opus 5.6 row')
    ) AS e(id, provider_model, display_name, selectable, sort_order, reasoning_selectable, label)
  LOOP
    SELECT count(*) INTO v_count FROM public.ai_model_catalog
     WHERE id = r.id OR (provider, provider_model) = ('anthropic', r.provider_model);
    IF v_count = 0 THEN
      RAISE EXCEPTION 'anthropic_model_upgrade_001d: % is missing', r.label;
    END IF;
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'anthropic_model_upgrade_001d: % rows name %; expected exactly one', v_count, r.label;
    END IF;
    SELECT count(*) INTO v_count
    FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = (r.id, 'anthropic', r.provider_model, r.display_name,
           true, r.selectable, r.sort_order, c_levels, 'low', 'medium', r.reasoning_selectable);
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'anthropic_model_upgrade_001d: % is not in its exact reviewed state', r.label;
    END IF;
  END LOOP;

  -- The five other rows, field by field. They must come out byte-identical.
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
    ('openai/gpt-6.2-sol', 'openai', 'gpt-6.2-sol', 'GPT-6.2 Sol',
     true, true, 70, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true)
  );
  IF v_count <> 5 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the five other catalog rows are not in their exact reviewed state (% of 5)', v_count;
  END IF;

  -- …and nothing else: an unexpected additional row is refused.
  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 9 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: catalog holds % row(s); expected exactly the 9 reviewed rows', v_count;
  END IF;

  -- The user-visible invariant this migration changes, stated before it does.
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_before
     OR (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
          WHERE reasoning_selectable) IS DISTINCT FROM c_before THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the offered models are not the exact seven live rows';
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
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: public.ai_model_catalog does not have exactly the reviewed columns';
  END IF;
  IF (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attname)
        FROM pg_attribute a
       WHERE a.attrelid = 'public.user_ai_preferences'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM
       'created_at:timestamp with time zone,preferred_model_id:text,preferred_reasoning_level:text,'
       'updated_at:timestamp with time zone,user_id:uuid' THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: public.user_ai_preferences does not have exactly the reviewed columns';
  END IF;

  -- The foreign key: one key from the preference to the catalog id, NO ACTION
  -- on delete and on update, checked immediately, validated. Nothing here
  -- deletes a row, but CASCADE or SET NULL on update, or a deferred check,
  -- would mean a key this file was not reviewed against.
  SELECT count(*) INTO v_count FROM pg_constraint k
   WHERE k.conrelid = 'public.user_ai_preferences'::regclass AND k.contype = 'f'
     AND k.confrelid = 'public.ai_model_catalog'::regclass;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: % foreign key(s) run from user_ai_preferences to the catalog; expected exactly one', v_count;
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
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the preference foreign key is not the reviewed NO ACTION, immediate, validated key on preferred_model_id';
  END IF;

  -- Exactly the two updated_at triggers, enabled, BEFORE UPDATE FOR EACH ROW
  -- (tgtype 19). They are the only thing allowed to move a timestamp here, and
  -- any other trigger could write somewhere this file does not look.
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal
     AND t.tgrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: % trigger(s) on the two tables; expected exactly the two updated_at triggers', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgtype = 19
     AND t.tgfoid = 'public.update_updated_at_column()'::regprocedure
     AND ((t.tgrelid = 'public.user_ai_preferences'::regclass AND t.tgname = 'update_user_ai_preferences_updated_at')
       OR (t.tgrelid = 'public.ai_model_catalog'::regclass AND t.tgname = 'update_ai_model_catalog_updated_at'));
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the updated_at triggers are not the two reviewed, enabled BEFORE UPDATE triggers';
  END IF;

  -- The guard does not exist yet. It is created below, never replaced.
  IF to_regprocedure('public.user_ai_preferences_require_selectable_model()') IS NOT NULL THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: public.user_ai_preferences_require_selectable_model() already exists; refusing to replace a guard nobody reviewed';
  END IF;

  -- The client posture opening two models relies on: row-level security
  -- forced, one read policy each, and these table privileges: SELECT for
  -- authenticated and no write; none of the seven for anon; none of SELECT,
  -- INSERT, UPDATE, DELETE or TRUNCATE for service_role. This reads table
  -- privileges only, as 20261220215316 did; column-level grants are pinned by
  -- suite 015 on every replay. Opening Claude 5.6 is safe only while no client
  -- can write either table directly.
  SELECT count(*) INTO v_count FROM pg_class c
   WHERE c.oid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass)
     AND c.relrowsecurity AND c.relforcerowsecurity;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: row-level security is not enabled and forced on both tables';
  END IF;
  SELECT string_agg(c.relname::text || ':' || p.polcmd::text || ':' || p.polroles::regrole[]::text, ',' ORDER BY c.relname, p.polname)
    INTO v_text
    FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
   WHERE p.polrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_text IS DISTINCT FROM 'ai_model_catalog:r:{authenticated},user_ai_preferences:r:{authenticated}' THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the policies on the two tables are not exactly one read policy each, for authenticated (%)',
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
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the API roles'' table privileges are not the reviewed SELECT-for-authenticated-only posture';
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 2. Refuse what cannot move unchanged BEFORE writing anything
  -- ═══════════════════════════════════════════════════════════════════════

  -- A moving preference whose level its 5.6 replacement does not list — read
  -- from the replacement row itself — would have to be reset or dropped.
  SELECT count(*) INTO v_count
    FROM public.user_ai_preferences p
    JOIN (VALUES (c_s55, c_s56), (c_o55, c_o56)) AS m(src, dst) ON m.src = p.preferred_model_id
    JOIN public.ai_model_catalog t ON t.id = m.dst
   WHERE p.preferred_reasoning_level IS NOT NULL
     AND NOT (p.preferred_reasoning_level = ANY (t.reasoning_levels));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: % Claude 5.5 preference(s) carry a level the Claude 5.6 replacement does not list; refusing to normalize, reset or drop it', v_count;
  END IF;

  -- Every preference already names a row that lists its level. The cutover
  -- leaves the whole table to that rule (section 9), so a row that breaks it
  -- now is a state this file was not reviewed against.
  SELECT count(*) INTO v_count
    FROM public.user_ai_preferences p
   WHERE NOT EXISTS (
     SELECT 1 FROM public.ai_model_catalog c
      WHERE c.id = p.preferred_model_id
        AND (p.preferred_reasoning_level IS NULL
             OR p.preferred_reasoning_level = ANY (c.reasoning_levels)));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: % preference(s) carry a level their model does not list; refusing to run against that state', v_count;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 3. Capture what may not move, and what may move only in one way
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- Whole rows, timestamps included. Read under the two locks, so no other
  -- session can change them before sections 7 and 11 read them again.
  SELECT md5(string_agg(t::TEXT, '|' ORDER BY t.id)) INTO v_others_b
    FROM public.ai_model_catalog t
   WHERE t.id NOT IN (c_s55, c_o55, c_s56, c_o56);
  SELECT md5(string_agg(t.id || '|' || t.created_at::TEXT, ';' ORDER BY t.id)) INTO v_claude_b
    FROM public.ai_model_catalog t WHERE t.id IN (c_s55, c_o55, c_s56, c_o56);
  -- The rows this migration may rewrite, by USER, so a row that already named
  -- a 5.6 model (an operator-written canary preference) counts as untouched.
  SELECT COALESCE(array_agg(p.user_id ORDER BY p.user_id), ARRAY[]::UUID[]) INTO v_migrating
    FROM public.user_ai_preferences p WHERE p.preferred_model_id IN (c_s55, c_o55);
  -- What must survive the rewrite on those rows: owner, level, creation time —
  -- and the model each must end on, which is its own family's replacement.
  SELECT md5(COALESCE(string_agg(p.user_id::TEXT || '|' || COALESCE(p.preferred_reasoning_level, '<automatic>')
                                   || '|' || p.created_at::TEXT || '|'
                                   || CASE p.preferred_model_id WHEN c_s55 THEN c_s56 WHEN c_o55 THEN c_o56 END,
                                 ';' ORDER BY p.user_id), ''))
    INTO v_moving_b
    FROM public.user_ai_preferences p WHERE p.user_id = ANY (v_migrating);
  SELECT md5(COALESCE(string_agg(p::TEXT, '|' ORDER BY p.user_id), '')) INTO v_untouched_b
    FROM public.user_ai_preferences p WHERE NOT (p.user_id = ANY (v_migrating));
  SELECT count(*) INTO v_prefs_b FROM public.user_ai_preferences;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 4. Install the preference guard
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- Created inside this block so it commits, or rolls back, with the cutover.
  -- Both tables are already locked EXCLUSIVE, which covers the SHARE ROW
  -- EXCLUSIVE lock CREATE TRIGGER takes.
  CREATE FUNCTION public.user_ai_preferences_require_selectable_model()
  RETURNS trigger
  LANGUAGE plpgsql
  VOLATILE
  SECURITY INVOKER
  SET search_path = public, pg_temp
  AS $fn$
BEGIN
  -- No end-user identity: this is a migration, a reviewed operator artifact or
  -- an operator-written canary preference (C43), which may name a staged row.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  -- On behalf of a signed-in user: the setter's own rule, read again now, from
  -- the catalog as committed when this statement runs.
  IF NOT EXISTS (
    SELECT 1
      FROM public.ai_model_catalog c
     WHERE c.id = NEW.preferred_model_id
       AND c.enabled
       AND c.selectable
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = 'check_violation',
      MESSAGE = 'AI model preference was not saved: that model is not open for selection';
  END IF;
  RETURN NEW;
END;
$fn$;

  REVOKE ALL ON FUNCTION public.user_ai_preferences_require_selectable_model() FROM PUBLIC, anon, authenticated, service_role;

  COMMENT ON FUNCTION public.user_ai_preferences_require_selectable_model() IS
    'Preference guard (ANTHROPIC-MODEL-UPGRADE-001D, C62). BEFORE INSERT OR UPDATE OF '
    'preferred_model_id on user_ai_preferences: a write made on behalf of a signed-in '
    'user (auth.uid() set) must name a catalog row that is enabled AND selectable at '
    'write time, or it fails with check_violation. Writes without an end-user identity '
    '(migrations, reviewed operator artifacts, operator canary preferences under C43) '
    'are not checked. Closes the window in which a model setter that validated a model '
    'before a retire-in-place cutover committed would save the retired model after it. '
    'VOLATILE so each read sees the committed catalog; SECURITY INVOKER; reads one row; '
    'writes nothing; EXECUTE for its owner only.';

  CREATE TRIGGER user_ai_preferences_require_selectable_model
    BEFORE INSERT OR UPDATE OF preferred_model_id ON public.user_ai_preferences
    FOR EACH ROW
    EXECUTE FUNCTION public.user_ai_preferences_require_selectable_model();

  COMMENT ON TRIGGER user_ai_preferences_require_selectable_model ON public.user_ai_preferences IS
    'A signed-in user''s preference write must name an enabled, selectable model at write '
    'time (C62). See public.user_ai_preferences_require_selectable_model().';

  -- ═══════════════════════════════════════════════════════════════════════
  -- 5. Open both 5.6 rows at 50 and 60
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- First, so every preference moved below lands on a row that is already
  -- enabled and selectable — the rule the guard states, whoever writes.
  -- The two flags and sort_order only; `enabled` was asserted true above, so
  -- stating it changes nothing. Provider, provider_model, display_name and the
  -- reasoning metadata are absent from the SET list, so this statement cannot
  -- alter what the canary exercised. sort_order has no unique constraint, so
  -- sharing 50 and 60 with the 5.5 rows until section 8 is allowed.
  UPDATE public.ai_model_catalog
     SET enabled = true,
         selectable = true,
         reasoning_selectable = true,
         sort_order = CASE id WHEN c_s56 THEN 50 WHEN c_o56 THEN 60 END
   WHERE id IN (c_s56, c_o56);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: opened % row(s); expected exactly 2', v_n;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 6. Move every Claude 5.5 preference onto its 5.6 replacement
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- Set-based, so correct for zero, one or many rows; no population is assumed.
  -- Only the model id is in the SET list: the level, the owner and created_at
  -- cannot change, and the BEFORE UPDATE trigger moves updated_at. Sonnet goes
  -- to Sonnet and Opus to Opus.
  UPDATE public.user_ai_preferences
     SET preferred_model_id = CASE preferred_model_id WHEN c_s55 THEN c_s56 WHEN c_o55 THEN c_o56 END
   WHERE preferred_model_id IN (c_s55, c_o55);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> cardinality(v_migrating) THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: moved % preference(s); expected the % counted under the lock',
      v_n, cardinality(v_migrating);
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 7. Preference postconditions — the gate the retirement stands behind
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM public.user_ai_preferences
   WHERE preferred_model_id IN (c_s55, c_o55);
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: % preference(s) still name a Claude 5.5 model; refusing to retire it', v_count;
  END IF;

  -- A rewrite, never an insert or a delete.
  SELECT count(*) INTO v_count FROM public.user_ai_preferences;
  IF v_count <> v_prefs_b THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: preference row count moved % -> %', v_prefs_b, v_count;
  END IF;

  -- Each moved row: same owner, same level, same creation time, on its own
  -- family's replacement; and its updated_at is this transaction's — set by
  -- the trigger.
  IF (SELECT md5(COALESCE(string_agg(p.user_id::TEXT || '|' || COALESCE(p.preferred_reasoning_level, '<automatic>')
                                       || '|' || p.created_at::TEXT || '|' || p.preferred_model_id,
                                     ';' ORDER BY p.user_id), ''))
        FROM public.user_ai_preferences p WHERE p.user_id = ANY (v_migrating))
     IS DISTINCT FROM v_moving_b THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: a moved preference changed its owner, reasoning level or created_at, or did not land on its own family''s Claude 5.6 model';
  END IF;
  SELECT count(*) INTO v_count FROM public.user_ai_preferences p
   WHERE p.user_id = ANY (v_migrating)
     AND p.preferred_model_id IN (c_s56, c_o56)
     AND p.updated_at = now();
  IF v_count <> cardinality(v_migrating) THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: % of % moved preference(s) name a Claude 5.6 model with a trigger-set updated_at',
      v_count, cardinality(v_migrating);
  END IF;

  -- Every other preference is byte-identical, updated_at included.
  IF (SELECT md5(COALESCE(string_agg(p::TEXT, '|' ORDER BY p.user_id), ''))
        FROM public.user_ai_preferences p WHERE NOT (p.user_id = ANY (v_migrating)))
     IS DISTINCT FROM v_untouched_b THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: a preference outside the moving set was written';
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 8. Retire both 5.5 rows in place, at 150 and 160
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- The three flags and sort_order only. The row keeps its id, provider model,
  -- display name and reasoning metadata, so anything that names it still reads
  -- it. 150 and 160 keep the retired pair after every live row, in the same
  -- relative order.
  UPDATE public.ai_model_catalog
     SET enabled = false,
         selectable = false,
         reasoning_selectable = false,
         sort_order = CASE id WHEN c_s55 THEN 150 WHEN c_o55 THEN 160 END
   WHERE id IN (c_s55, c_o55);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: retired % row(s); expected exactly 2', v_n;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 9. The final catalog, exactly
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 9 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: catalog holds % row(s) after the cutover; expected exactly 9', v_count;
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
    ('anthropic/claude-sonnet-5-6', 'anthropic', 'claude-sonnet-5-6', 'Claude Sonnet 5.6',
     true, true, 50, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
    ('anthropic/claude-opus-5-6', 'anthropic', 'claude-opus-5-6', 'Claude Opus 5.6',
     true, true, 60, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
    ('openai/gpt-6.2-sol', 'openai', 'gpt-6.2-sol', 'GPT-6.2 Sol',
     true, true, 70, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
    ('anthropic/claude-sonnet-5-5', 'anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5',
     false, false, 150, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false),
    ('anthropic/claude-opus-5-5', 'anthropic', 'claude-opus-5-5', 'Claude Opus 5.5',
     false, false, 160, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false)
  );
  IF v_count <> 9 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the final nine rows are not exactly as approved (% of 9)', v_count;
  END IF;

  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog) IS DISTINCT FROM c_final
     OR (SELECT array_agg(sort_order ORDER BY sort_order, id) FROM public.ai_model_catalog)
          IS DISTINCT FROM ARRAY[10, 20, 30, 40, 50, 60, 70, 150, 160] THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the final order is not the approved nine at 10..70, 150, 160';
  END IF;
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_after
     OR (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
          WHERE reasoning_selectable) IS DISTINCT FROM c_after THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the offered models are not exactly the final seven';
  END IF;

  -- Every preference names a row that is enabled, selectable and lists its
  -- level — the whole table, so a pre-existing 5.6 preference is held to the
  -- same rule now that the model is open to everyone entitled.
  SELECT count(*) INTO v_count
  FROM public.user_ai_preferences p
  WHERE NOT EXISTS (
    SELECT 1 FROM public.ai_model_catalog c
     WHERE c.id = p.preferred_model_id
       AND c.enabled AND c.selectable
       AND (p.preferred_reasoning_level IS NULL
            OR p.preferred_reasoning_level = ANY (c.reasoning_levels)));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: % preference(s) name a model that is not open, or a level that model does not list', v_count;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 10. The guard, exactly
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM pg_proc p
   WHERE p.oid = 'public.user_ai_preferences_require_selectable_model()'::regprocedure
     AND p.proowner = to_regrole('postgres')::oid
     AND NOT p.prosecdef
     AND p.provolatile = 'v'
     AND p.prolang = (SELECT l.oid FROM pg_language l WHERE l.lanname = 'plpgsql')
     AND p.prorettype = 'trigger'::regtype
     AND p.proconfig = ARRAY['search_path=public, pg_temp']
     AND p.proacl IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee <> p.proowner);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the preference guard function is not the reviewed owner-only, SECURITY INVOKER, VOLATILE plpgsql trigger function';
  END IF;
  -- BEFORE INSERT OR UPDATE (1 | 2 | 4 | 16 = 23), on preferred_model_id only,
  -- enabled, with no WHEN clause.
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE t.tgrelid = 'public.user_ai_preferences'::regclass
     AND t.tgname = 'user_ai_preferences_require_selectable_model'
     AND NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgtype = 23 AND t.tgqual IS NULL
     AND t.tgfoid = 'public.user_ai_preferences_require_selectable_model()'::regprocedure
     AND t.tgattr::TEXT = (SELECT a.attnum::TEXT FROM pg_attribute a
                            WHERE a.attrelid = 'public.user_ai_preferences'::regclass
                              AND a.attname = 'preferred_model_id');
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: the preference guard trigger is not the reviewed BEFORE INSERT OR UPDATE OF preferred_model_id row trigger';
  END IF;
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal
     AND t.tgrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: % trigger(s) on the two tables after the cutover; expected the two updated_at triggers and the guard', v_count;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 11. Nothing else moved
  -- ═══════════════════════════════════════════════════════════════════════

  IF (SELECT md5(string_agg(t::TEXT, '|' ORDER BY t.id)) FROM public.ai_model_catalog t
       WHERE t.id NOT IN (c_s55, c_o55, c_s56, c_o56)) IS DISTINCT FROM v_others_b THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: one of the five other catalog rows was written';
  END IF;
  IF (SELECT md5(string_agg(t.id || '|' || t.created_at::TEXT, ';' ORDER BY t.id))
        FROM public.ai_model_catalog t WHERE t.id IN (c_s55, c_o55, c_s56, c_o56))
     IS DISTINCT FROM v_claude_b THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: a Claude row lost its created_at';
  END IF;
  SELECT count(*) INTO v_count FROM public.ai_model_catalog t
   WHERE t.id IN (c_s55, c_o55, c_s56, c_o56) AND t.updated_at = now();
  IF v_count <> 4 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: % of the 4 Claude rows carry a trigger-set updated_at', v_count;
  END IF;

  -- This transaction's own writes, table by table: one UPDATE per moved
  -- preference and four catalog row updates (two opened, two retired) — and
  -- none at all anywhere else in public, auth or storage. Concurrent sessions'
  -- writes do not reach these counters, so this proves what THIS migration
  -- wrote; it says nothing about other traffic, which the locks above do not
  -- stop. The guard's own catalog rows live in pg_catalog, outside this check.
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
                           WHEN c.oid = 'public.ai_model_catalog'::regclass THEN 4
                           ELSE 0 END
          OR d.del <> 0);
  IF v_text IS NOT NULL THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d: this transaction''s writes are not exactly the cutover''s (inserted/updated/deleted): %', v_text;
  END IF;

  RAISE NOTICE 'anthropic_model_upgrade_001d: cutover complete — Claude 5.6 open at 50 and 60, Claude 5.5 retired at 150 and 160, % preference(s) moved',
    cardinality(v_migrating);
END
$cutover$;

RESET statement_timeout;
RESET lock_timeout;
