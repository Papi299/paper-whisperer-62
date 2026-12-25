-- GEMINI-HYDROGEN-ONLY-001D — the reviewed reversal of migration
-- 20261224231518 (the Gemini Hydrogen-only cutover). THIS IS NOT A MIGRATION.
--
-- It lives in supabase/rollbacks/, outside supabase/migrations/, so no
-- `supabase db push`, `db reset` or `migration up` can apply it, and outside
-- supabase/tests/database/, so no pgTAP run reads it. An operator runs it only
-- under its own authorization, after a decision to roll the cutover back, and
-- only from the state 20261224231518 left — together with whatever preferences
-- users have saved since.
--
-- In ONE transaction it:
--
--   1. re-opens the four Flash rows — enabled, selectable, open to manual
--      reasoning — at 10, 20, 30 and 40;
--   2. moves every preference naming Gemini Hydrogen onto Gemini 3.8 Flash,
--      keeping its reasoning level exactly (Automatic stays Automatic);
--   3. proves that no preference names Hydrogen any more;
--   4. returns Gemini Hydrogen to staged — enabled, not selectable, not open to
--      manual reasoning — at 90, as 20261224230609 staged it.
--
-- It does NOT touch Gemini Helium. The owner abandoned Helium (001D), so the
-- reversal never re-enables it: Helium stays retired at 170 — not enabled, not
-- selectable, not open to manual reasoning — and is not the staged row
-- 20261224230609 created. That is the one deliberate difference from the
-- pre-cutover catalog. The result is eleven rows, the same seven offered:
--
--     10  google/gemini-3.5-flash       Gemini 3.5 Flash
--     20  google/gemini-3.6-flash       Gemini 3.6 Flash
--     30  google/gemini-3.7-flash       Gemini 3.7 Flash
--     40  google/gemini-3.8-flash       Gemini 3.8 Flash
--     50  anthropic/claude-sonnet-5-6   Claude Sonnet 5.6
--     60  anthropic/claude-opus-5-6     Claude Opus 5.6
--     70  openai/gpt-6.2-sol            GPT-6.2 Sol
--     90  google/gemini-4-hydrogen      Gemini Hydrogen     (staged)
--    150  anthropic/claude-sonnet-5-5   Claude Sonnet 5.5   (retired)
--    160  anthropic/claude-opus-5-5     Claude Opus 5.5     (retired)
--    170  google/gemini-helium          Gemini Helium       (retired, never offered)
--
-- ## Before running it: the Flash models must still answer
--
-- The cutover moved no preference, so every Hydrogen preference this file moves
-- was saved after the cutover, on a model the account chose, or written by an
-- operator for a canary. It sends those accounts to Gemini 3.8 Flash, and it
-- re-opens all four Flash rows — and Google may have shut a Flash model down,
-- or routed it elsewhere, since this file was written. Read on 2026-12-24
-- (https://ai.google.dev/gemini-api/docs/deprecations): Gemini 3.6 Flash and
-- Gemini 3.8 Flash had no announced shutdown; Gemini 3.5 Flash and Gemini 3.7
-- Flash were no longer served under their own names, and their endpoints
-- routed to 3.6 and 3.8. So the target is 3.8, and the runbook
-- (docs/deployment.md §19.6) requires a current reading of that page, and the
-- system default moved to a model that answers, BEFORE this file runs. Nothing
-- in SQL can check either.
--
-- ## Levels — the xhigh limitation
--
-- Gemini 3.8 Flash lists every level Gemini Hydrogen lists except `xhigh`:
-- Hydrogen lists `low, medium, high, xhigh` and 3.8 Flash `low, medium, high`.
-- No Flash row lists `xhigh`. A Hydrogen preference at `xhigh` — or at any
-- level 3.8 Flash does not list — is refused before anything is written, with
-- the count by model and level. That refusal is a decision for the owner, not
-- for this file: it never normalizes, resets, downgrades or drops a saved
-- level. The account can settle it itself through the reasoning setter, or the
-- owner decides; then the file is run again.
--
-- ## Gemini Helium preferences
--
-- Helium was never selectable, and the cutover refused to run while any
-- preference named it, so a Helium preference can exist here only if an
-- operator wrote one after the cutover. This file has no target for one — it
-- never re-opens Helium — so it refuses to run while any preference names
-- Helium, with the count by level, and moves nothing.
--
-- ## What it keeps
--
--   * The preference guard (C62). A model setter that validated Hydrogen before
--     this commit and is waiting for the lock would otherwise write it onto a
--     row this file has just closed. With the guard, that write fails with
--     `check_violation`.
--   * The ledger row of 20261224231518. The migration stays recorded, so a
--     later `supabase db push` does not re-apply it, and the migration file
--     itself refuses to run while the ledger records it. Cutting over again
--     therefore needs a NEW reviewed migration, made for the reversed state.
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
-- every request, and the price book still carries every Flash record. The
-- Gemini 4 request protocol stays in the code; after this file Hydrogen is
-- reachable only through an operator-written preference or the system default.
-- The code's fallback for an unset GEMINI_MODEL stays gemini-4-hydrogen, so the
-- operator sets GEMINI_MODEL explicitly (§19.6).
--
-- ## Concurrency
--
-- The same two locks as the cutover, in the same order — saved preferences,
-- then the catalog, both IN EXCLUSIVE MODE — for the same reasons: no
-- preference write can commit while references move, plain reads are never
-- blocked, and every preference RPC takes its conflicting locks in the same
-- order. What a concurrent caller sees:
--
--   * A model setter that validated Hydrogen before the commit and is waiting
--     resumes after it, and its write fails with `check_violation` from the
--     guard.
--   * After the commit the setter refuses Hydrogen as `model_not_selectable`
--     and Helium as `model_disabled`, and accepts the Flash rows. Until then a
--     Flash row is refused as `model_disabled`, because that check reads the
--     catalog without waiting.
--   * The reasoning setter and both clear paths wait, then act on the row as
--     this transaction left it.
--
-- A request already generating may, at the instant of the commit, read a
-- Hydrogen preference just before it and the re-staged row just after it. The
-- resolver requires only `enabled` of a saved model, and a staged row is
-- enabled, so that one request is served by the model it read. The next
-- request reads the Flash preference.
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
-- automatically.
--
-- Durable decisions: C33, C34, C41, C43, C59, C62, C63, C64.


SET lock_timeout = '5s';
SET statement_timeout = '15s';

-- ═════════════════════════════════════════════════════════════════════════════
-- The reversal — preconditions, three writes and their proof, atomically
-- ═════════════════════════════════════════════════════════════════════════════
DO $reverse$
DECLARE
  c_cutover  CONSTANT TEXT := '20261224231518';
  c_helium   CONSTANT TEXT := 'google/gemini-helium';
  c_hydrogen CONSTANT TEXT := 'google/gemini-4-hydrogen';
  c_f38      CONSTANT TEXT := 'google/gemini-3.8-flash';
  c_flash    CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                      'google/gemini-3.7-flash', 'google/gemini-3.8-flash'];
  -- The five rows this file writes. Gemini Helium is not one of them.
  c_moving   CONSTANT TEXT[] := ARRAY['google/gemini-4-hydrogen',
                                      'google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                      'google/gemini-3.7-flash', 'google/gemini-3.8-flash'];
  -- The guard's body as 20261224120807 created it (md5 of pg_proc.prosrc).
  c_guard_body_md5 CONSTANT TEXT := 'b3fc850b1c7d021ec844320ae4fdd668';
  -- What a user is offered before and after, in render order.
  c_before CONSTANT TEXT[] := ARRAY['google/gemini-4-hydrogen',
                                    'anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6',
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
                                    'google/gemini-4-hydrogen',
                                    'anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5',
                                    'google/gemini-helium'];
  r              RECORD;
  v_count        INTEGER;
  v_n            INTEGER;
  v_text         TEXT;
  v_writes_b     JSONB;
  v_others_b     TEXT;
  v_created_b    TEXT;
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
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the file''s timeouts are not in effect (lock_timeout %, statement_timeout %); run the whole file, not this block alone',
      current_setting('lock_timeout'), current_setting('statement_timeout');
  END IF;
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: transaction isolation is %; this reversal is reviewed under read committed',
      current_setting('transaction_isolation');
  END IF;
  IF current_setting('session_replication_role') IS DISTINCT FROM 'origin' THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: session_replication_role is %; the foreign key and triggers must fire',
      current_setting('session_replication_role');
  END IF;
  IF NOT current_setting('track_counts')::BOOLEAN THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: track_counts is off, so the no-other-write check could not observe anything';
  END IF;
  -- An operator write: the guard must see no end-user identity.
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: this session carries an end-user identity; run the reversal as an operator';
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
  -- 1. Fail-closed starting state: exactly what 20261224231518 left
  -- ═══════════════════════════════════════════════════════════════════════

  -- Only a cutover the migration workflow recorded is reversed here. This is
  -- checked first: a database that was staged but never cut over has the Flash
  -- rows open and Hydrogen staged, as a reversed one does, and there the true
  -- reason to refuse is that no cutover was recorded.
  SELECT count(*) INTO v_count FROM supabase_migrations.schema_migrations WHERE version = c_cutover;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: migration % is not recorded in the migration ledger (% row(s)); this file reverses only a recorded cutover',
      c_cutover, v_count;
  END IF;

  -- Already reversed: the reversal keeps the cutover's ledger row, so a second
  -- run gets here. Say so by name, before any row check does.
  IF (SELECT count(*) FROM public.ai_model_catalog WHERE id = ANY (c_flash) AND enabled AND selectable) = 4
     AND NOT EXISTS (SELECT 1 FROM public.ai_model_catalog WHERE id = c_hydrogen AND selectable) THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the catalog is already reversed (the Flash rows open, Gemini Hydrogen staged); refusing to run again';
  END IF;

  -- The six Gemini rows: each present once — by id and by the wire model —
  -- and exactly as the cutover left them. Helium is checked though it is not
  -- written: it must be the retired row the cutover left, and it stays that.
  FOR r IN
    SELECT * FROM (VALUES
      (c_hydrogen, 'gemini-4-hydrogen', 'Gemini Hydrogen', true, true, 10,
       ARRAY['low','medium','high','xhigh'], 'low', true, 'the open Gemini Hydrogen row'),
      ('google/gemini-3.5-flash', 'gemini-3.5-flash', 'Gemini 3.5 Flash', false, false, 110,
       ARRAY['minimal','low','medium','high'], 'minimal', false, 'the retired Gemini 3.5 Flash row'),
      ('google/gemini-3.6-flash', 'gemini-3.6-flash', 'Gemini 3.6 Flash', false, false, 120,
       ARRAY['minimal','low','medium','high'], 'minimal', false, 'the retired Gemini 3.6 Flash row'),
      ('google/gemini-3.7-flash', 'gemini-3.7-flash', 'Gemini 3.7 Flash', false, false, 130,
       ARRAY['low','medium','high'], 'low', false, 'the retired Gemini 3.7 Flash row'),
      ('google/gemini-3.8-flash', 'gemini-3.8-flash', 'Gemini 3.8 Flash', false, false, 140,
       ARRAY['low','medium','high'], 'low', false, 'the retired Gemini 3.8 Flash row'),
      (c_helium, 'gemini-helium', 'Gemini Helium', false, false, 170,
       ARRAY['minimal','low','medium','high','xhigh'], 'minimal', false, 'the retired Gemini Helium row')
    ) AS e(id, provider_model, display_name, enabled, selectable, sort_order, levels, auto_analyze,
           reasoning_selectable, label)
  LOOP
    SELECT count(*) INTO v_count FROM public.ai_model_catalog
     WHERE id = r.id OR (provider, provider_model) = ('google', r.provider_model);
    IF v_count = 0 THEN
      RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % is missing', r.label;
    END IF;
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % rows name %; expected exactly one', v_count, r.label;
    END IF;
    SELECT count(*) INTO v_count
    FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = (r.id, 'google', r.provider_model, r.display_name,
           r.enabled, r.selectable, r.sort_order, r.levels, r.auto_analyze, 'medium', r.reasoning_selectable);
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % is not in the exact state the cutover left', r.label;
    END IF;
  END LOOP;

  -- The five other rows, field by field. They must come out byte-identical.
  SELECT count(*) INTO v_count
  FROM public.ai_model_catalog
  WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
         reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
         reasoning_selectable) IN (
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
  IF v_count <> 5 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the five other catalog rows are not in their exact reviewed state (% of 5)', v_count;
  END IF;

  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 11 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: catalog holds % row(s); expected exactly the 11 reviewed rows', v_count;
  END IF;

  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_before
     OR (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
          WHERE reasoning_selectable) IS DISTINCT FROM c_before THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the offered models are not the exact four the cutover left';
  END IF;

  -- ── The table definitions this file's checks rely on ─────────────────────
  IF (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attname)
        FROM pg_attribute a
       WHERE a.attrelid = 'public.ai_model_catalog'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM
       'auto_analyze_reasoning_level:text,auto_suggest_reasoning_level:text,created_at:timestamp with time zone,'
       'display_name:text,enabled:boolean,id:text,provider:text,provider_model:text,reasoning_levels:text[],'
       'reasoning_selectable:boolean,selectable:boolean,sort_order:integer,updated_at:timestamp with time zone' THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: public.ai_model_catalog does not have exactly the reviewed columns';
  END IF;
  IF (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attname)
        FROM pg_attribute a
       WHERE a.attrelid = 'public.user_ai_preferences'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM
       'created_at:timestamp with time zone,preferred_model_id:text,preferred_reasoning_level:text,'
       'updated_at:timestamp with time zone,user_id:uuid' THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: public.user_ai_preferences does not have exactly the reviewed columns';
  END IF;

  SELECT count(*) INTO v_count FROM pg_constraint k
   WHERE k.conrelid = 'public.user_ai_preferences'::regclass AND k.contype = 'f'
     AND k.confrelid = 'public.ai_model_catalog'::regclass;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % foreign key(s) run from user_ai_preferences to the catalog; expected exactly one', v_count;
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
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the preference foreign key is not the reviewed NO ACTION, immediate, validated key on preferred_model_id';
  END IF;

  -- Exactly three triggers: the two updated_at triggers and the guard.
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal
     AND t.tgrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % trigger(s) on the two tables; expected the two updated_at triggers and the guard', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgtype = 19
     AND t.tgfoid = 'public.update_updated_at_column()'::regprocedure
     AND ((t.tgrelid = 'public.user_ai_preferences'::regclass AND t.tgname = 'update_user_ai_preferences_updated_at')
       OR (t.tgrelid = 'public.ai_model_catalog'::regclass AND t.tgname = 'update_ai_model_catalog_updated_at'));
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the updated_at triggers are not the two reviewed, enabled BEFORE UPDATE triggers';
  END IF;

  -- The guard, exactly as 20261224120807 created it — body included.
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
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the preference guard function is missing or is not the one 20261224120807 created';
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
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the preference guard trigger is not the reviewed, enabled BEFORE INSERT OR UPDATE OF preferred_model_id row trigger';
  END IF;

  SELECT count(*) INTO v_count FROM pg_class c
   WHERE c.oid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass)
     AND c.relrowsecurity AND c.relforcerowsecurity;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: row-level security is not enabled and forced on both tables';
  END IF;
  SELECT string_agg(c.relname::text || ':' || p.polcmd::text || ':' || p.polroles::regrole[]::text, ',' ORDER BY c.relname, p.polname)
    INTO v_text
    FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
   WHERE p.polrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_text IS DISTINCT FROM 'ai_model_catalog:r:{authenticated},user_ai_preferences:r:{authenticated}' THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the policies on the two tables are not exactly one read policy each, for authenticated (%)',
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
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the API roles'' table privileges are not the reviewed SELECT-for-authenticated-only posture';
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 2. Refuse what cannot move unchanged BEFORE writing anything
  -- ═══════════════════════════════════════════════════════════════════════

  -- A Helium preference has no target: this file never re-opens Helium.
  SELECT count(*) INTO v_count FROM public.user_ai_preferences WHERE preferred_model_id = c_helium;
  IF v_count <> 0 THEN
    SELECT string_agg(format('%s at %s: %s', m, l, n), ', ' ORDER BY m, l) INTO v_text
      FROM (SELECT preferred_model_id AS m, COALESCE(preferred_reasoning_level, 'Automatic') AS l, count(*) AS n
              FROM public.user_ai_preferences WHERE preferred_model_id = c_helium
             GROUP BY 1, 2) s;
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % saved preference(s) name the retired Gemini Helium (%); this reversal never re-opens Helium and moves none of them',
      v_count, v_text;
  END IF;

  -- A Hydrogen preference whose level Gemini 3.8 Flash does not list — read
  -- from the target row itself — would have to be reset or dropped.
  SELECT count(*) INTO v_count
    FROM public.user_ai_preferences p
    JOIN public.ai_model_catalog t ON t.id = c_f38
   WHERE p.preferred_model_id = c_hydrogen
     AND p.preferred_reasoning_level IS NOT NULL
     AND NOT (p.preferred_reasoning_level = ANY (t.reasoning_levels));
  IF v_count <> 0 THEN
    SELECT string_agg(format('%s at %s: %s', m, l, n), ', ' ORDER BY m, l) INTO v_text
      FROM (SELECT p.preferred_model_id AS m, p.preferred_reasoning_level AS l, count(*) AS n
              FROM public.user_ai_preferences p
              JOIN public.ai_model_catalog t ON t.id = c_f38
             WHERE p.preferred_model_id = c_hydrogen
               AND p.preferred_reasoning_level IS NOT NULL
               AND NOT (p.preferred_reasoning_level = ANY (t.reasoning_levels))
             GROUP BY 1, 2) s;
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % Gemini Hydrogen preference(s) carry a level Gemini 3.8 Flash does not list (%); refusing to normalize, reset or drop it',
      v_count, v_text;
  END IF;

  SELECT count(*) INTO v_count
    FROM public.user_ai_preferences p
   WHERE NOT EXISTS (
     SELECT 1 FROM public.ai_model_catalog c
      WHERE c.id = p.preferred_model_id
        AND (p.preferred_reasoning_level IS NULL
             OR p.preferred_reasoning_level = ANY (c.reasoning_levels)));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % preference(s) carry a level their model does not list; refusing to run against that state', v_count;
  END IF;

  -- ── Capture what may not move, and what may move only in one way ─────────
  SELECT md5(string_agg(t::TEXT, '|' ORDER BY t.id)) INTO v_others_b
    FROM public.ai_model_catalog t WHERE NOT (t.id = ANY (c_moving));
  SELECT md5(string_agg(t.id || '|' || t.created_at::TEXT, ';' ORDER BY t.id)) INTO v_created_b
    FROM public.ai_model_catalog t WHERE t.id = ANY (c_moving);
  SELECT COALESCE(array_agg(p.user_id ORDER BY p.user_id), ARRAY[]::UUID[]) INTO v_migrating
    FROM public.user_ai_preferences p WHERE p.preferred_model_id = c_hydrogen;
  SELECT md5(COALESCE(string_agg(p.user_id::TEXT || '|' || COALESCE(p.preferred_reasoning_level, '<automatic>')
                                   || '|' || p.created_at::TEXT || '|' || c_f38,
                                 ';' ORDER BY p.user_id), ''))
    INTO v_moving_b
    FROM public.user_ai_preferences p WHERE p.user_id = ANY (v_migrating);
  SELECT md5(COALESCE(string_agg(p::TEXT, '|' ORDER BY p.user_id), '')) INTO v_untouched_b
    FROM public.user_ai_preferences p WHERE NOT (p.user_id = ANY (v_migrating));
  SELECT count(*) INTO v_prefs_b FROM public.user_ai_preferences;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 3. Re-open the four Flash rows at 10, 20, 30 and 40
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- First, so every preference moved below lands on a row that is already
  -- enabled and selectable. The three flags and sort_order only.
  UPDATE public.ai_model_catalog
     SET enabled = true,
         selectable = true,
         reasoning_selectable = true,
         sort_order = CASE id WHEN 'google/gemini-3.5-flash' THEN 10 WHEN 'google/gemini-3.6-flash' THEN 20
                              WHEN 'google/gemini-3.7-flash' THEN 30 WHEN 'google/gemini-3.8-flash' THEN 40 END
   WHERE id = ANY (c_flash);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 4 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: re-opened % row(s); expected exactly 4', v_n;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 4. Move Hydrogen preferences to Gemini 3.8 Flash
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- Set-based, so correct for zero, one or many rows. Only the model id is in
  -- the SET list: the level, the owner and created_at cannot change, and the
  -- BEFORE UPDATE trigger moves updated_at.
  UPDATE public.user_ai_preferences
     SET preferred_model_id = c_f38
   WHERE preferred_model_id = c_hydrogen;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> cardinality(v_migrating) THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: moved % preference(s); expected the % counted under the lock',
      v_n, cardinality(v_migrating);
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 5. Preference postconditions — the gate the re-staging stands behind
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM public.user_ai_preferences
   WHERE preferred_model_id IN (c_hydrogen, c_helium);
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % preference(s) still name Gemini Hydrogen or Gemini Helium; refusing to re-stage Hydrogen', v_count;
  END IF;

  SELECT count(*) INTO v_count FROM public.user_ai_preferences;
  IF v_count <> v_prefs_b THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: preference row count moved % -> %', v_prefs_b, v_count;
  END IF;

  IF (SELECT md5(COALESCE(string_agg(p.user_id::TEXT || '|' || COALESCE(p.preferred_reasoning_level, '<automatic>')
                                       || '|' || p.created_at::TEXT || '|' || p.preferred_model_id,
                                     ';' ORDER BY p.user_id), ''))
        FROM public.user_ai_preferences p WHERE p.user_id = ANY (v_migrating))
     IS DISTINCT FROM v_moving_b THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: a moved preference changed its owner, reasoning level or created_at, or did not land on Gemini 3.8 Flash';
  END IF;
  SELECT count(*) INTO v_count FROM public.user_ai_preferences p
   WHERE p.user_id = ANY (v_migrating)
     AND p.preferred_model_id = c_f38
     AND p.updated_at = now();
  IF v_count <> cardinality(v_migrating) THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % of % moved preference(s) name Gemini 3.8 Flash with a trigger-set updated_at',
      v_count, cardinality(v_migrating);
  END IF;

  IF (SELECT md5(COALESCE(string_agg(p::TEXT, '|' ORDER BY p.user_id), ''))
        FROM public.user_ai_preferences p WHERE NOT (p.user_id = ANY (v_migrating)))
     IS DISTINCT FROM v_untouched_b THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: a preference outside the moving set was written';
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 6. Return Gemini Hydrogen to staged, at 90
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- Enabled, so an operator-written canary preference can still reach it
  -- (C43); neither selectable nor open to manual reasoning. Gemini Helium is
  -- not in the WHERE list: it stays retired.
  UPDATE public.ai_model_catalog
     SET enabled = true,
         selectable = false,
         reasoning_selectable = false,
         sort_order = 90
   WHERE id = c_hydrogen;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: re-staged % row(s); expected exactly 1', v_n;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 7. The final catalog: the pre-cutover offer, Helium still retired
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 11 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: catalog holds % row(s) after the reversal; expected exactly 11', v_count;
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
    ('google/gemini-4-hydrogen', 'google', 'gemini-4-hydrogen', 'Gemini Hydrogen',
     true, false, 90, ARRAY['low','medium','high','xhigh'], 'low', 'medium', false),
    ('anthropic/claude-sonnet-5-5', 'anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5',
     false, false, 150, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false),
    ('anthropic/claude-opus-5-5', 'anthropic', 'claude-opus-5-5', 'Claude Opus 5.5',
     false, false, 160, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false),
    ('google/gemini-helium', 'google', 'gemini-helium', 'Gemini Helium',
     false, false, 170, ARRAY['minimal','low','medium','high','xhigh'], 'minimal', 'medium', false)
  );
  IF v_count <> 11 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the final eleven rows are not exactly the reversed catalog (% of 11)', v_count;
  END IF;

  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog) IS DISTINCT FROM c_final
     OR (SELECT array_agg(sort_order ORDER BY sort_order, id) FROM public.ai_model_catalog)
          IS DISTINCT FROM ARRAY[10, 20, 30, 40, 50, 60, 70, 90, 150, 160, 170] THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the final order is not the reversed eleven at 10..70, 90, 150..170';
  END IF;
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_after
     OR (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
          WHERE reasoning_selectable) IS DISTINCT FROM c_after THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the offered models are not exactly the pre-cutover seven';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ai_model_catalog WHERE id = c_helium AND (enabled OR selectable OR reasoning_selectable)) THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: Gemini Helium is enabled or open; this reversal never re-opens it';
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
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % preference(s) name a model that is not open, or a level that model does not list', v_count;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 8. Nothing else moved — the guard and Gemini Helium included
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal
     AND t.tgrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % trigger(s) on the two tables after the reversal; expected the same three', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM pg_proc p
   WHERE p.oid = to_regprocedure('public.user_ai_preferences_require_selectable_model()')
     AND md5(p.prosrc) = c_guard_body_md5;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: the preference guard changed during the reversal';
  END IF;

  -- The rows this file does not write — the five other rows and Gemini Helium —
  -- whole, timestamps included.
  IF (SELECT md5(string_agg(t::TEXT, '|' ORDER BY t.id)) FROM public.ai_model_catalog t
       WHERE NOT (t.id = ANY (c_moving))) IS DISTINCT FROM v_others_b THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: Gemini Helium or one of the five other catalog rows was written';
  END IF;
  IF (SELECT md5(string_agg(t.id || '|' || t.created_at::TEXT, ';' ORDER BY t.id))
        FROM public.ai_model_catalog t WHERE t.id = ANY (c_moving))
     IS DISTINCT FROM v_created_b THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: a Gemini row lost its created_at';
  END IF;
  SELECT count(*) INTO v_count FROM public.ai_model_catalog t
   WHERE t.id = ANY (c_moving) AND t.updated_at = now();
  IF v_count <> 5 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: % of the 5 written Gemini rows carry a trigger-set updated_at', v_count;
  END IF;

  -- This transaction's own writes: one UPDATE per moved preference and five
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
                           WHEN c.oid = 'public.ai_model_catalog'::regclass THEN 5
                           ELSE 0 END
          OR d.del <> 0);
  IF v_text IS NOT NULL THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d_reverse: this transaction''s writes are not exactly the reversal''s (inserted/updated/deleted): %', v_text;
  END IF;

  RAISE NOTICE 'gemini_hydrogen_only_001d_reverse: reversal complete — the four Flash rows open at 10 to 40, Gemini Hydrogen staged at 90, Gemini Helium still retired at 170, % preference(s) moved to Gemini 3.8 Flash',
    cardinality(v_migrating);
END
$reverse$;

RESET statement_timeout;
RESET lock_timeout;
