-- ANTHROPIC-MODEL-UPGRADE-001D — the reviewed reversal of migration
-- 20261224120807 (the Claude 5.6 cutover). THIS IS NOT A MIGRATION.
--
-- It lives in supabase/rollbacks/, outside supabase/migrations/, so no
-- `supabase db push`, `db reset` or `migration up` can apply it, and outside
-- supabase/tests/database/, so no pgTAP run reads it. An operator runs it only
-- under its own authorization, after a decision to roll the cutover back, and
-- only from the state 20261224120807 left — together with whatever preferences
-- users have saved since.
--
-- In ONE transaction it:
--
--   1. re-opens both Claude 5.5 rows — enabled, selectable, open to manual
--      reasoning — at 50 and 60;
--   2. moves every preference naming a Claude 5.6 model onto the Claude 5.5
--      model of the same family, keeping its reasoning level exactly
--      (Automatic stays Automatic). That is every 5.6 preference: the ones the
--      cutover moved AND the ones saved after it, which cannot be told apart and
--      need not be — the reversal leaves no open 5.6 row, and the same family's
--      5.5 row is the one the account can use;
--   3. proves that no preference names a Claude 5.6 model any more;
--   4. returns both Claude 5.6 rows to staged — enabled, not selectable, not open
--      to manual reasoning — at 80 and 90, as 20261223191923 staged them.
--
-- The result is the nine rows exactly as 20261223191923 left them:
--
--     10  google/gemini-3.5-flash       Gemini 3.5 Flash
--     20  google/gemini-3.6-flash       Gemini 3.6 Flash
--     30  google/gemini-3.7-flash       Gemini 3.7 Flash
--     40  google/gemini-3.8-flash       Gemini 3.8 Flash
--     50  anthropic/claude-sonnet-5-5   Claude Sonnet 5.5
--     60  anthropic/claude-opus-5-5     Claude Opus 5.5
--     70  openai/gpt-6.2-sol            GPT-6.2 Sol
--     80  anthropic/claude-sonnet-5-6   Claude Sonnet 5.6   (staged)
--     90  anthropic/claude-opus-5-6     Claude Opus 5.6     (staged)
--
-- ## Levels
--
-- All four Claude rows list `low, medium, high, xhigh, max`, with Automatic
-- Analyze `low` and Suggest `medium`; the preconditions assert it. A 5.6
-- preference whose level its 5.5 counterpart does not list — which no setter
-- could have saved, but which an operator could have written — is refused
-- before anything is written. Nothing is normalized, reset or dropped.
--
-- ## What it keeps
--
--   * The preference guard (C62). The reversal needs it as much as the cutover
--     did: a model setter that validated a Claude 5.6 model before this commit
--     and is waiting for the lock would otherwise write that model onto a row
--     this file has just closed. With the guard, that write fails with
--     `check_violation` and the account keeps the 5.5 preference this file left.
--   * The ledger row of 20261224120807. The migration stays recorded, so a
--     later `supabase db push` does not re-apply it, and the migration file
--     itself refuses to run on the reversed catalog because the guard already
--     exists. Cutting over again therefore needs a NEW reviewed migration, made
--     for the reversed state; this file is never "undone" by replaying the old
--     one.
--   * Every row. Nothing is deleted: not a catalog row, not a preference, not a
--     price record, not a usage event.
--
-- It changes no table definition, constraint, trigger, function, grant or
-- policy, and writes no entitlement, usage counter, usage credit,
-- internal-access, telemetry, paper, project, tag, junction, auth, storage or
-- ledger row. A postcondition reads this transaction's own write counters to
-- prove it.
--
-- The Edge Functions need no deployment to follow it: they read the catalog for
-- every request, and the price book still carries the Claude 5.5 records. The
-- Analyze output ceiling for Claude 5.6 at `max` (D6) becomes reachable again
-- only through an operator-written canary preference, as before the cutover.
--
-- ## Concurrency
--
-- The same two locks as the cutover, in the same order — saved preferences,
-- then the catalog, both IN EXCLUSIVE MODE — for the same reasons (see
-- 20261224120807): no preference write can commit while references move, plain
-- reads are never blocked, and every preference RPC takes its conflicting locks
-- in the same order. What a concurrent caller sees:
--
--   * A model setter that validated a Claude 5.6 model before the commit and is
--     waiting resumes after it, and its write fails with `check_violation` from
--     the guard.
--   * After the commit the setter refuses a 5.6 model as `model_not_selectable`
--     and accepts its 5.5 counterpart. Until then a 5.5 model is refused as
--     `model_disabled`, because that check reads the catalog without waiting.
--   * The reasoning setter and both clear paths wait, then act on the row as
--     this transaction left it.
--
-- A request already generating may, at the instant of the commit, read a 5.6
-- preference just before it and the re-staged row just after it. The resolver
-- requires only `enabled` of a saved model, and a staged row is enabled, so
-- that one request is served by the Claude 5.6 model it read — the model the
-- account was using a moment earlier. The next request reads the 5.5
-- preference.
--
-- ## How to run it
--
-- As the database owner, the whole file at once, over a direct (session-mode)
-- connection: with psql, `-X -v ON_ERROR_STOP=1 -f` this file; in the SQL
-- editor, the whole file as one query. Not through the transaction-mode pooler:
-- the timeouts below would not reach the block's backend, and the block refuses
-- to run without them. Not with an end-user JWT in the session: the reversal is
-- an operator write.
--
-- `lock_timeout = 5s` and `statement_timeout = 15s` bound it exactly as they
-- bound the cutover. The locks, the preconditions, the three writes and the
-- postconditions are ONE `DO` statement, so a failed precondition, a timeout or
-- a failed postcondition rolls back everything. A failure is not retried
-- automatically: it means the state is not the one this file was reviewed
-- against, or the locks were not available within the bound.
--
-- Durable decisions: C33, C34, C41, C43, C59, C62.


SET lock_timeout = '5s';
SET statement_timeout = '15s';

-- ═════════════════════════════════════════════════════════════════════════════
-- The reversal — preconditions, three writes and their proof, atomically
-- ═════════════════════════════════════════════════════════════════════════════
DO $reverse$
DECLARE
  c_cutover CONSTANT TEXT := '20261224120807';
  c_levels  CONSTANT TEXT[] := ARRAY['low', 'medium', 'high', 'xhigh', 'max'];
  c_s55     CONSTANT TEXT := 'anthropic/claude-sonnet-5-5';
  c_o55     CONSTANT TEXT := 'anthropic/claude-opus-5-5';
  c_s56     CONSTANT TEXT := 'anthropic/claude-sonnet-5-6';
  c_o56     CONSTANT TEXT := 'anthropic/claude-opus-5-6';
  -- The guard's body as 20261224120807 created it (md5 of pg_proc.prosrc).
  c_guard_body_md5 CONSTANT TEXT := 'b3fc850b1c7d021ec844320ae4fdd668';
  -- What a user is offered before and after, in render order.
  c_before CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                    'google/gemini-3.7-flash', 'google/gemini-3.8-flash',
                                    'anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6',
                                    'openai/gpt-6.2-sol'];
  c_after  CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                    'google/gemini-3.7-flash', 'google/gemini-3.8-flash',
                                    'anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5',
                                    'openai/gpt-6.2-sol'];
  -- Every row afterwards, in catalog order.
  c_final  CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                    'google/gemini-3.7-flash', 'google/gemini-3.8-flash',
                                    'anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5',
                                    'openai/gpt-6.2-sol',
                                    'anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6'];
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
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the file''s timeouts are not in effect (lock_timeout %, statement_timeout %); run the whole file, not this block alone',
      current_setting('lock_timeout'), current_setting('statement_timeout');
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: transaction isolation is %; this reversal is reviewed under read committed',
      current_setting('transaction_isolation');
  END IF;
  IF current_setting('session_replication_role') IS DISTINCT FROM 'origin' THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: session_replication_role is %; the foreign key and triggers must fire',
      current_setting('session_replication_role');
  END IF;
  IF NOT current_setting('track_counts')::BOOLEAN THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: track_counts is off, so the no-other-write check could not observe anything';
  END IF;
  -- An operator write: the guard must see no end-user identity.
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: this session carries an end-user identity; run the reversal as an operator';
  END IF;
  PERFORM set_config('row_security', 'off', true);

  -- The no-other-write baseline: the ledger's schema is included, because the
  -- reversal must not write it either.
  SELECT COALESCE(jsonb_object_agg(c.oid::TEXT, jsonb_build_array(
           pg_stat_get_xact_tuples_inserted(c.oid),
           pg_stat_get_xact_tuples_updated(c.oid),
           pg_stat_get_xact_tuples_deleted(c.oid))), '{}'::JSONB)
    INTO v_writes_b
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname IN ('public', 'auth', 'storage', 'supabase_migrations') AND c.relkind IN ('r', 'p');

  -- ── Locks, before the first read that anything is decided on ─────────────
  LOCK TABLE public.user_ai_preferences IN EXCLUSIVE MODE;
  LOCK TABLE public.ai_model_catalog    IN EXCLUSIVE MODE;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 1. Fail-closed starting state: exactly what 20261224120807 left
  -- ═══════════════════════════════════════════════════════════════════════

  -- Already reversed: say so by name, before any row check does.
  IF (SELECT count(*) FROM public.ai_model_catalog WHERE id IN (c_s55, c_o55) AND enabled AND selectable) = 2
     AND NOT EXISTS (SELECT 1 FROM public.ai_model_catalog WHERE id IN (c_s56, c_o56) AND selectable) THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the catalog is already reversed (Claude 5.5 open, Claude 5.6 staged); refusing to run again';
  END IF;

  -- Only a cutover the migration workflow recorded is reversed here.
  SELECT count(*) INTO v_count FROM supabase_migrations.schema_migrations WHERE version = c_cutover;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: migration % is not recorded in the migration ledger (% row(s)); this file reverses only a recorded cutover',
      c_cutover, v_count;
  END IF;

  -- The four Claude rows: each present once — by id and by the wire model —
  -- and exactly as the cutover left them.
  FOR r IN
    SELECT * FROM (VALUES
      (c_s56, 'claude-sonnet-5-6', 'Claude Sonnet 5.6', true,  true,  50,  true,  'the open Claude Sonnet 5.6 row'),
      (c_o56, 'claude-opus-5-6',   'Claude Opus 5.6',   true,  true,  60,  true,  'the open Claude Opus 5.6 row'),
      (c_s55, 'claude-sonnet-5-5', 'Claude Sonnet 5.5', false, false, 150, false, 'the retired Claude Sonnet 5.5 row'),
      (c_o55, 'claude-opus-5-5',   'Claude Opus 5.5',   false, false, 160, false, 'the retired Claude Opus 5.5 row')
    ) AS e(id, provider_model, display_name, enabled, selectable, sort_order, reasoning_selectable, label)
  LOOP
    SELECT count(*) INTO v_count FROM public.ai_model_catalog
     WHERE id = r.id OR (provider, provider_model) = ('anthropic', r.provider_model);
    IF v_count = 0 THEN
      RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: % is missing', r.label;
    END IF;
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: % rows name %; expected exactly one', v_count, r.label;
    END IF;
    SELECT count(*) INTO v_count
    FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = (r.id, 'anthropic', r.provider_model, r.display_name,
           r.enabled, r.selectable, r.sort_order, c_levels, 'low', 'medium', r.reasoning_selectable);
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: % is not in the exact state the cutover left', r.label;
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
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the five other catalog rows are not in their exact reviewed state (% of 5)', v_count;
  END IF;

  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 9 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: catalog holds % row(s); expected exactly the 9 reviewed rows', v_count;
  END IF;

  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_before
     OR (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
          WHERE reasoning_selectable) IS DISTINCT FROM c_before THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the offered models are not the exact seven the cutover left';
  END IF;

  -- ── The table definitions this file's checks rely on ─────────────────────
  IF (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attname)
        FROM pg_attribute a
       WHERE a.attrelid = 'public.ai_model_catalog'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM
       'auto_analyze_reasoning_level:text,auto_suggest_reasoning_level:text,created_at:timestamp with time zone,'
       'display_name:text,enabled:boolean,id:text,provider:text,provider_model:text,reasoning_levels:text[],'
       'reasoning_selectable:boolean,selectable:boolean,sort_order:integer,updated_at:timestamp with time zone' THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: public.ai_model_catalog does not have exactly the reviewed columns';
  END IF;
  IF (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attname)
        FROM pg_attribute a
       WHERE a.attrelid = 'public.user_ai_preferences'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM
       'created_at:timestamp with time zone,preferred_model_id:text,preferred_reasoning_level:text,'
       'updated_at:timestamp with time zone,user_id:uuid' THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: public.user_ai_preferences does not have exactly the reviewed columns';
  END IF;

  SELECT count(*) INTO v_count FROM pg_constraint k
   WHERE k.conrelid = 'public.user_ai_preferences'::regclass AND k.contype = 'f'
     AND k.confrelid = 'public.ai_model_catalog'::regclass;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: % foreign key(s) run from user_ai_preferences to the catalog; expected exactly one', v_count;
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
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the preference foreign key is not the reviewed NO ACTION, immediate, validated key on preferred_model_id';
  END IF;

  -- Exactly three triggers: the two updated_at triggers and the guard.
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal
     AND t.tgrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: % trigger(s) on the two tables; expected the two updated_at triggers and the guard', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgtype = 19
     AND t.tgfoid = 'public.update_updated_at_column()'::regprocedure
     AND ((t.tgrelid = 'public.user_ai_preferences'::regclass AND t.tgname = 'update_user_ai_preferences_updated_at')
       OR (t.tgrelid = 'public.ai_model_catalog'::regclass AND t.tgname = 'update_ai_model_catalog_updated_at'));
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the updated_at triggers are not the two reviewed, enabled BEFORE UPDATE triggers';
  END IF;

  -- The guard, exactly as the cutover created it — body included. The reversal
  -- relies on it for the window described above.
  SELECT count(*) INTO v_count FROM pg_proc p
   WHERE p.oid = to_regprocedure('public.user_ai_preferences_require_selectable_model()')
     AND p.proowner = to_regrole('postgres')::oid
     AND NOT p.prosecdef
     AND p.provolatile = 'v'
     AND p.prolang = (SELECT l.oid FROM pg_language l WHERE l.lanname = 'plpgsql')
     AND p.prorettype = 'trigger'::regtype
     AND p.proconfig = ARRAY['search_path=public, pg_temp']
     AND p.proacl IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee <> p.proowner)
     AND md5(p.prosrc) = c_guard_body_md5;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the preference guard function is missing or is not the one 20261224120807 created';
  END IF;
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE t.tgrelid = 'public.user_ai_preferences'::regclass
     AND t.tgname = 'user_ai_preferences_require_selectable_model'
     AND NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgtype = 23 AND t.tgqual IS NULL
     AND t.tgfoid = 'public.user_ai_preferences_require_selectable_model()'::regprocedure
     AND t.tgattr::TEXT = (SELECT a.attnum::TEXT FROM pg_attribute a
                            WHERE a.attrelid = 'public.user_ai_preferences'::regclass
                              AND a.attname = 'preferred_model_id');
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the preference guard trigger is not the reviewed, enabled BEFORE INSERT OR UPDATE OF preferred_model_id row trigger';
  END IF;

  SELECT count(*) INTO v_count FROM pg_class c
   WHERE c.oid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass)
     AND c.relrowsecurity AND c.relforcerowsecurity;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: row-level security is not enabled and forced on both tables';
  END IF;
  SELECT string_agg(c.relname::text || ':' || p.polcmd::text || ':' || p.polroles::regrole[]::text, ',' ORDER BY c.relname, p.polname)
    INTO v_text
    FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
   WHERE p.polrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_text IS DISTINCT FROM 'ai_model_catalog:r:{authenticated},user_ai_preferences:r:{authenticated}' THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the policies on the two tables are not exactly one read policy each, for authenticated (%)',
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
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the API roles'' table privileges are not the reviewed SELECT-for-authenticated-only posture';
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 2. Refuse what cannot move unchanged BEFORE writing anything
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count
    FROM public.user_ai_preferences p
    JOIN (VALUES (c_s56, c_s55), (c_o56, c_o55)) AS m(src, dst) ON m.src = p.preferred_model_id
    JOIN public.ai_model_catalog t ON t.id = m.dst
   WHERE p.preferred_reasoning_level IS NOT NULL
     AND NOT (p.preferred_reasoning_level = ANY (t.reasoning_levels));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: % Claude 5.6 preference(s) carry a level the Claude 5.5 counterpart does not list; refusing to normalize, reset or drop it', v_count;
  END IF;

  SELECT count(*) INTO v_count
    FROM public.user_ai_preferences p
   WHERE NOT EXISTS (
     SELECT 1 FROM public.ai_model_catalog c
      WHERE c.id = p.preferred_model_id
        AND (p.preferred_reasoning_level IS NULL
             OR p.preferred_reasoning_level = ANY (c.reasoning_levels)));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: % preference(s) carry a level their model does not list; refusing to run against that state', v_count;
  END IF;

  -- ── Capture what may not move, and what may move only in one way ─────────
  SELECT md5(string_agg(t::TEXT, '|' ORDER BY t.id)) INTO v_others_b
    FROM public.ai_model_catalog t
   WHERE t.id NOT IN (c_s55, c_o55, c_s56, c_o56);
  SELECT md5(string_agg(t.id || '|' || t.created_at::TEXT, ';' ORDER BY t.id)) INTO v_claude_b
    FROM public.ai_model_catalog t WHERE t.id IN (c_s55, c_o55, c_s56, c_o56);
  SELECT COALESCE(array_agg(p.user_id ORDER BY p.user_id), ARRAY[]::UUID[]) INTO v_migrating
    FROM public.user_ai_preferences p WHERE p.preferred_model_id IN (c_s56, c_o56);
  SELECT md5(COALESCE(string_agg(p.user_id::TEXT || '|' || COALESCE(p.preferred_reasoning_level, '<automatic>')
                                   || '|' || p.created_at::TEXT || '|'
                                   || CASE p.preferred_model_id WHEN c_s56 THEN c_s55 WHEN c_o56 THEN c_o55 END,
                                 ';' ORDER BY p.user_id), ''))
    INTO v_moving_b
    FROM public.user_ai_preferences p WHERE p.user_id = ANY (v_migrating);
  SELECT md5(COALESCE(string_agg(p::TEXT, '|' ORDER BY p.user_id), '')) INTO v_untouched_b
    FROM public.user_ai_preferences p WHERE NOT (p.user_id = ANY (v_migrating));
  SELECT count(*) INTO v_prefs_b FROM public.user_ai_preferences;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 3. Re-open both Claude 5.5 rows at 50 and 60
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- First, so every preference moved below lands on a row that is already
  -- enabled and selectable. The three flags and sort_order only.
  UPDATE public.ai_model_catalog
     SET enabled = true,
         selectable = true,
         reasoning_selectable = true,
         sort_order = CASE id WHEN c_s55 THEN 50 WHEN c_o55 THEN 60 END
   WHERE id IN (c_s55, c_o55);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: re-opened % row(s); expected exactly 2', v_n;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 4. Move every Claude 5.6 preference onto its Claude 5.5 counterpart
  -- ═══════════════════════════════════════════════════════════════════════
  UPDATE public.user_ai_preferences
     SET preferred_model_id = CASE preferred_model_id WHEN c_s56 THEN c_s55 WHEN c_o56 THEN c_o55 END
   WHERE preferred_model_id IN (c_s56, c_o56);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> cardinality(v_migrating) THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: moved % preference(s); expected the % counted under the lock',
      v_n, cardinality(v_migrating);
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 5. Preference postconditions — the gate the re-staging stands behind
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM public.user_ai_preferences
   WHERE preferred_model_id IN (c_s56, c_o56);
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: % preference(s) still name a Claude 5.6 model; refusing to re-stage it', v_count;
  END IF;

  SELECT count(*) INTO v_count FROM public.user_ai_preferences;
  IF v_count <> v_prefs_b THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: preference row count moved % -> %', v_prefs_b, v_count;
  END IF;

  IF (SELECT md5(COALESCE(string_agg(p.user_id::TEXT || '|' || COALESCE(p.preferred_reasoning_level, '<automatic>')
                                       || '|' || p.created_at::TEXT || '|' || p.preferred_model_id,
                                     ';' ORDER BY p.user_id), ''))
        FROM public.user_ai_preferences p WHERE p.user_id = ANY (v_migrating))
     IS DISTINCT FROM v_moving_b THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: a moved preference changed its owner, reasoning level or created_at, or did not land on its own family''s Claude 5.5 model';
  END IF;
  SELECT count(*) INTO v_count FROM public.user_ai_preferences p
   WHERE p.user_id = ANY (v_migrating)
     AND p.preferred_model_id IN (c_s55, c_o55)
     AND p.updated_at = now();
  IF v_count <> cardinality(v_migrating) THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: % of % moved preference(s) name a Claude 5.5 model with a trigger-set updated_at',
      v_count, cardinality(v_migrating);
  END IF;

  IF (SELECT md5(COALESCE(string_agg(p::TEXT, '|' ORDER BY p.user_id), ''))
        FROM public.user_ai_preferences p WHERE NOT (p.user_id = ANY (v_migrating)))
     IS DISTINCT FROM v_untouched_b THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: a preference outside the moving set was written';
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 6. Return both Claude 5.6 rows to staged, at 80 and 90
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- Enabled, so an operator-written canary preference can still reach them
  -- (C43); neither selectable nor open to manual reasoning.
  UPDATE public.ai_model_catalog
     SET enabled = true,
         selectable = false,
         reasoning_selectable = false,
         sort_order = CASE id WHEN c_s56 THEN 80 WHEN c_o56 THEN 90 END
   WHERE id IN (c_s56, c_o56);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: re-staged % row(s); expected exactly 2', v_n;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 7. The final catalog, exactly as 20261223191923 left it
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 9 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: catalog holds % row(s) after the reversal; expected exactly 9', v_count;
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
     true, true, 70, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
    ('anthropic/claude-sonnet-5-6', 'anthropic', 'claude-sonnet-5-6', 'Claude Sonnet 5.6',
     true, false, 80, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false),
    ('anthropic/claude-opus-5-6', 'anthropic', 'claude-opus-5-6', 'Claude Opus 5.6',
     true, false, 90, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false)
  );
  IF v_count <> 9 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the final nine rows are not exactly the staged catalog (% of 9)', v_count;
  END IF;

  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog) IS DISTINCT FROM c_final
     OR (SELECT array_agg(sort_order ORDER BY sort_order, id) FROM public.ai_model_catalog)
          IS DISTINCT FROM ARRAY[10, 20, 30, 40, 50, 60, 70, 80, 90] THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the final order is not the staged nine at 10..90';
  END IF;
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_after
     OR (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
          WHERE reasoning_selectable) IS DISTINCT FROM c_after THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the offered models are not exactly the staged seven';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.user_ai_preferences p
  WHERE NOT EXISTS (
    SELECT 1 FROM public.ai_model_catalog c
     WHERE c.id = p.preferred_model_id
       AND c.enabled AND c.selectable
       AND (p.preferred_reasoning_level IS NULL
            OR p.preferred_reasoning_level = ANY (c.reasoning_levels)));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: % preference(s) name a model that is not open, or a level that model does not list', v_count;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 8. Nothing else moved — the guard included
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal
     AND t.tgrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: % trigger(s) on the two tables after the reversal; expected the same three', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM pg_proc p
   WHERE p.oid = to_regprocedure('public.user_ai_preferences_require_selectable_model()')
     AND md5(p.prosrc) = c_guard_body_md5;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: the preference guard changed during the reversal';
  END IF;

  IF (SELECT md5(string_agg(t::TEXT, '|' ORDER BY t.id)) FROM public.ai_model_catalog t
       WHERE t.id NOT IN (c_s55, c_o55, c_s56, c_o56)) IS DISTINCT FROM v_others_b THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: one of the five other catalog rows was written';
  END IF;
  IF (SELECT md5(string_agg(t.id || '|' || t.created_at::TEXT, ';' ORDER BY t.id))
        FROM public.ai_model_catalog t WHERE t.id IN (c_s55, c_o55, c_s56, c_o56))
     IS DISTINCT FROM v_claude_b THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: a Claude row lost its created_at';
  END IF;
  SELECT count(*) INTO v_count FROM public.ai_model_catalog t
   WHERE t.id IN (c_s55, c_o55, c_s56, c_o56) AND t.updated_at = now();
  IF v_count <> 4 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: % of the 4 Claude rows carry a trigger-set updated_at', v_count;
  END IF;

  -- This transaction's own writes: one UPDATE per moved preference and four
  -- catalog row updates — and none in public, auth, storage or the ledger.
  SELECT string_agg(format('%s.%s %s/%s/%s', n.nspname, c.relname, d.ins, d.upd, d.del), ', '
                    ORDER BY n.nspname, c.relname)
    INTO v_text
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL (SELECT
      pg_stat_get_xact_tuples_inserted(c.oid) - COALESCE((v_writes_b -> c.oid::TEXT ->> 0)::BIGINT, 0) AS ins,
      pg_stat_get_xact_tuples_updated(c.oid)  - COALESCE((v_writes_b -> c.oid::TEXT ->> 1)::BIGINT, 0) AS upd,
      pg_stat_get_xact_tuples_deleted(c.oid)  - COALESCE((v_writes_b -> c.oid::TEXT ->> 2)::BIGINT, 0) AS del) d
   WHERE n.nspname IN ('public', 'auth', 'storage', 'supabase_migrations') AND c.relkind IN ('r', 'p')
     AND (d.ins <> 0
          OR d.upd <> CASE WHEN c.oid = 'public.user_ai_preferences'::regclass THEN cardinality(v_migrating)
                           WHEN c.oid = 'public.ai_model_catalog'::regclass THEN 4
                           ELSE 0 END
          OR d.del <> 0);
  IF v_text IS NOT NULL THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001d_reverse: this transaction''s writes are not exactly the reversal''s (inserted/updated/deleted): %', v_text;
  END IF;

  RAISE NOTICE 'anthropic_model_upgrade_001d_reverse: reversal complete — Claude 5.5 open at 50 and 60, Claude 5.6 staged at 80 and 90, % preference(s) moved back',
    cardinality(v_migrating);
END
$reverse$;

RESET statement_timeout;
RESET lock_timeout;
