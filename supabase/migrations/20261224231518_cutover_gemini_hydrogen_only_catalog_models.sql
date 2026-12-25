-- GEMINI-HYDROGEN-ONLY-001D — the Gemini cutover: open Gemini Hydrogen, and
-- retire Gemini Helium and Gemini 3.5, 3.6, 3.7 and 3.8 Flash in place.
--
-- ## Why this file replaced the one GEMINI-MODEL-UPGRADE-001A shipped
--
-- 001A shipped this version as a two-model cutover that opened Gemini Helium
-- AND Gemini Hydrogen. Before it ran anywhere, the canaries found Helium too
-- slow for Suggest: it hit the 90-second timeout at Automatic `medium` (001B)
-- and again at `low` (001C), while Hydrogen answered the same request quickly.
-- On 2026-12-25 the owner decided to roll out Gemini Hydrogen alone, as the
-- system default, and to abandon Helium. 001D replaced the unapplied file with
-- this one under the SAME version, so the ordinary push applies this file and
-- nothing can apply the two-model one. Before replacing it, 001D read that the
-- Production ledger did not record 20261224231518 and that the project had no
-- Supabase branches: the two-model file had run nowhere persistent. A local
-- database that applied the old file must be reset (`supabase db reset`).
--
-- Phase E of the staged path that 20261224230609 laid out (C43, C59, C63):
--
--   A. stage both rows — 20261224230609 (applied; it stays as it is);
--   B. deploy analyze-paper, suggest-paper-organization and
--      get-gemini-provider-quota with the Gemini Hydrogen fallback;
--   C. canary Gemini Hydrogen through an operator-written preference;
--   D. set GEMINI_MODEL to gemini-4-hydrogen and canary the system default;
--   E. (this file) in ONE transaction:
--        1. refuse to run if any saved preference names a model it retires —
--           a Flash model or Gemini Helium;
--        2. open Gemini Hydrogen — selectable, open to manual reasoning — at
--           sort position 10, which Gemini 3.5 Flash holds;
--        3. retire all four Flash rows in place — not enabled, not selectable,
--           not open to manual reasoning — at 110, 120, 130 and 140;
--        4. retire Gemini Helium in place the same way, at 170.
--
-- The result is eleven rows, four of them selectable and open to manual
-- reasoning, and Gemini Hydrogen the only Google model a user can choose:
--
--     10  google/gemini-4-hydrogen      Gemini Hydrogen
--     50  anthropic/claude-sonnet-5-6   Claude Sonnet 5.6
--     60  anthropic/claude-opus-5-6     Claude Opus 5.6
--     70  openai/gpt-6.2-sol            GPT-6.2 Sol
--    110  google/gemini-3.5-flash       Gemini 3.5 Flash    (retired)
--    120  google/gemini-3.6-flash       Gemini 3.6 Flash    (retired)
--    130  google/gemini-3.7-flash       Gemini 3.7 Flash    (retired)
--    140  google/gemini-3.8-flash       Gemini 3.8 Flash    (retired)
--    150  anthropic/claude-sonnet-5-5   Claude Sonnet 5.5   (retired)
--    160  anthropic/claude-opus-5-5     Claude Opus 5.5     (retired)
--    170  google/gemini-helium          Gemini Helium       (retired, never offered)
--
-- ## Run it only after phase D
--
-- The system default is the GEMINI_MODEL environment value, not a catalog row
-- (C34), and the database cannot read it. Retiring the Flash rows does not stop
-- a system default that still names a Flash model: the resolver does not check
-- the catalog for the default, and the reasoning policy reads a retired row's
-- metadata like any other. So the runbook (docs/deployment.md §19) runs this
-- file only after GEMINI_MODEL is gemini-4-hydrogen and the system-default
-- canary has passed; otherwise the Flash models would keep serving every
-- default request after the catalog said they were gone.
--
-- ## Why no preference is moved
--
-- On 2026-12-25 Production held one saved preference, on Claude Opus 5.6, and
-- none on any Google model. A Flash preference has no replacement that is
-- right without a decision: Hydrogen has no `minimal`, which Gemini 3.5 and 3.6
-- Flash list. A Helium preference can only be an operator's canary — Helium
-- was never selectable — and Helium is being retired. So this file moves
-- nothing and REFUSES to run while any preference names a Flash model or
-- Helium: an operator who meets that refusal stops, reports the count by model
-- and level, and asks for an owner decision (§19.5). It never maps, resets,
-- downgrades or drops a saved choice. A preference an operator wrote on the
-- staged Hydrogen row for a canary is left alone, and must already name a
-- level that row lists.
--
-- ## Why the retired rows stay
--
-- A retired model keeps its row, so its id, provider model and display name
-- stay readable: a client that still renders a saved choice, and every
-- historical record that names the model, keep resolving. The price book keeps
-- every Flash record and the Helium record, and no usage event changes.
-- Nothing references the rows except preferences, and section 2 proves none
-- does. Helium goes to 170, after every other row, rather than keep 80 among
-- the live ones.
--
-- ## The preference guard (C62), which this file relies on and does not change
--
-- `user_ai_preferences_require_selectable_model()` (20261224120807) rejects a
-- signed-in user's write that names a model which is not enabled AND
-- selectable at the moment of writing. It is what makes retiring in place safe
-- against a model setter that validated a Flash model before this commit and
-- was waiting for the lock: after the commit its write fails with
-- `check_violation` instead of saving a retired model. Helium was never
-- selectable, so no signed-in user can ever have saved it, before or after.
-- This file checks the guard is exactly the one 20261224120807 created — body
-- included — before writing anything, and that it is unchanged afterwards.
--
-- ## What this migration deliberately does NOT do
--
--   * It changes no runtime source. The resolver, the reasoning policy, both
--     setters, Settings and the Google adapter are data-driven from this table;
--     the catalog IS the allowlist. The Gemini 4 request protocol, output
--     ceilings, price records and the Gemini Hydrogen fallback are Edge code.
--   * It deletes no row and moves no preference.
--   * It never opens Gemini Helium: Helium ends not enabled, not selectable and
--     not open to manual reasoning, and a postcondition proves it.
--   * It touches none of the five other rows — ids, provider models, labels,
--     flags, reasoning metadata, sort order or timestamps. A postcondition
--     proves them byte-identical.
--   * It does not change the system default (C34).
--   * It writes no entitlement, usage counter, usage credit, internal-access,
--     telemetry, paper, project, tag, junction, auth, storage or ledger row. A
--     postcondition reads this transaction's own write counters to prove it.
--   * It changes no table definition, constraint, trigger, function, grant or
--     policy. The ones the cutover relies on are asserted before any write.
--
-- ## Concurrency — the locks, and the order they are taken in
--
-- The locks are 20261224120807's, in its order, for its reasons:
--
--     1. public.user_ai_preferences  IN EXCLUSIVE MODE
--     2. public.ai_model_catalog     IN EXCLUSIVE MODE
--
-- EXCLUSIVE is the weakest mode that conflicts with the ROW SHARE and ROW
-- EXCLUSIVE locks every preference RPC takes, so no preference write can
-- commit between the no-retiring-preference check and the retirement; that is
-- what makes the check mean anything. It does not conflict with ACCESS SHARE,
-- so plain reads — the resolver's included — are never blocked. Every
-- conflicting lock a setter takes is preferences-first, catalog-second, the
-- same order as here, so neither side can hold one while waiting for the other.
--
-- What a concurrent caller sees:
--
--   * A model setter that validated a Flash model before the commit and is
--     waiting resumes after it, and its write fails with `check_violation`
--     from the guard. Its preference keeps what it held.
--   * After the commit the setter refuses a Flash model and Helium as
--     `model_disabled` and accepts Hydrogen. Until then Hydrogen and Helium are
--     refused as `model_not_selectable`, because that check reads the catalog
--     without waiting.
--   * The reasoning setter and both clear paths wait, then act on the row as
--     this transaction left it.
--
-- A request generating at the instant of the commit reads its preference, then
-- the catalog, in separate statements; it is served by what it read, for that
-- one request. No saved preference names a Flash model or Helium (section 2),
-- so no later request can be routed to one by a preference.
--
-- ## Bounded waits, one transaction, and what a failure leaves
--
-- The file sets `lock_timeout = 5s` and `statement_timeout = 15s` for itself,
-- the block refuses to run unless both are in effect, and the file resets them
-- at the end. The locks, the preconditions, both writes and the postconditions
-- are ONE `DO` statement, so they share one transaction however the file is
-- applied (`db reset` runs a file statement by statement; `db push` and
-- `migration up` wrap it in one transaction and write the ledger row after it).
-- Any failure rolls back every change and the migration is not recorded. A
-- failure is not retried automatically: it means the state is not the one this
-- file was reviewed against, or the locks were not available within the bound.
--
-- The block also refuses to run when the ledger already records this version:
-- after the reviewed reversal the Flash rows are open and Hydrogen is staged
-- again, but cutting over a second time needs a NEW reviewed migration, so the
-- ledger keeps telling the truth about what ran.
--
-- ## Reversal
--
-- `supabase/rollbacks/20261224231518_reverse_gemini_hydrogen_only_catalog_cutover.sql`
-- is the reviewed way back. It lives outside `supabase/migrations/`, so no
-- migration command can apply it; an operator runs it, under its own
-- authorization, only from the state this file leaves — and only after
-- confirming that the Flash models still answer, because the reversal routes
-- users back to them. It re-opens the four Flash rows and returns Hydrogen to
-- staged; it leaves Gemini Helium retired.
--
-- Durable decisions: C33 (the catalog), C34 (the system default), C41 (the
-- reasoning policy), C43 (stage → canary → activate), C59, C62 (the preference
-- guard), C63 (this change), C64 (Hydrogen only).


SET lock_timeout = '5s';
SET statement_timeout = '15s';

-- ═════════════════════════════════════════════════════════════════════════════
-- The cutover — preconditions, two writes and their proof, atomically
-- ═════════════════════════════════════════════════════════════════════════════
DO $cutover$
DECLARE
  c_version  CONSTANT TEXT := '20261224231518';
  c_helium   CONSTANT TEXT := 'google/gemini-helium';
  c_hydrogen CONSTANT TEXT := 'google/gemini-4-hydrogen';
  c_flash    CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                      'google/gemini-3.7-flash', 'google/gemini-3.8-flash'];
  -- The five rows this file retires: the four Flash rows and Gemini Helium.
  c_retiring CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                      'google/gemini-3.7-flash', 'google/gemini-3.8-flash',
                                      'google/gemini-helium'];
  -- The six rows this file writes: the one it opens and the five it retires.
  c_moving   CONSTANT TEXT[] := ARRAY['google/gemini-4-hydrogen', 'google/gemini-helium',
                                      'google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                      'google/gemini-3.7-flash', 'google/gemini-3.8-flash'];
  -- The guard's body as 20261224120807 created it (md5 of pg_proc.prosrc).
  c_guard_body_md5 CONSTANT TEXT := 'b3fc850b1c7d021ec844320ae4fdd668';
  -- What a user is offered before and after, in render order.
  c_before CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                    'google/gemini-3.7-flash', 'google/gemini-3.8-flash',
                                    'anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6',
                                    'openai/gpt-6.2-sol'];
  c_after  CONSTANT TEXT[] := ARRAY['google/gemini-4-hydrogen',
                                    'anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6',
                                    'openai/gpt-6.2-sol'];
  -- Every row afterwards, in catalog order.
  c_final  CONSTANT TEXT[] := ARRAY['google/gemini-4-hydrogen',
                                    'anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6',
                                    'openai/gpt-6.2-sol',
                                    'google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                    'google/gemini-3.7-flash', 'google/gemini-3.8-flash',
                                    'anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5',
                                    'google/gemini-helium'];
  r              RECORD;
  v_count        INTEGER;
  v_n            INTEGER;
  v_text         TEXT;
  v_writes_b     JSONB;
  v_others_b     TEXT;
  v_created_b    TEXT;
  v_prefs_b      TEXT;
BEGIN
  -- ═══════════════════════════════════════════════════════════════════════
  -- 0. The session this runs in
  -- ═══════════════════════════════════════════════════════════════════════

  IF current_setting('lock_timeout') IS DISTINCT FROM '5s'
     OR current_setting('statement_timeout') IS DISTINCT FROM '15s' THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the file''s timeouts are not in effect (lock_timeout %, statement_timeout %); run the whole file, not this block alone',
      current_setting('lock_timeout'), current_setting('statement_timeout');
  END IF;
  -- Each statement below must see what committed before it: the reads after
  -- the locks then see every write the locks waited for.
  IF current_setting('transaction_isolation') IS DISTINCT FROM 'read committed' THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: transaction isolation is %; this cutover is reviewed under read committed',
      current_setting('transaction_isolation');
  END IF;
  -- In `replica` mode neither the foreign key nor any trigger — the guard
  -- included — fires.
  IF current_setting('session_replication_role') IS DISTINCT FROM 'origin' THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: session_replication_role is %; the foreign key and triggers must fire',
      current_setting('session_replication_role');
  END IF;
  IF NOT current_setting('track_counts')::BOOLEAN THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: track_counts is off, so the no-other-write check could not observe anything';
  END IF;
  -- Both tables force row-level security. With row_security off, a read that a
  -- policy would filter raises an error instead, so no count below can be
  -- silently short.
  PERFORM set_config('row_security', 'off', true);

  -- What this transaction has written so far, per table: the baseline for the
  -- no-other-write proof in section 7. The ledger's schema is included: the
  -- block itself must not write it (the CLI records the version after it).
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
  -- 1. Fail-closed starting state: the exact reviewed eleven-row catalog
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- Every check is a state this cutover was reviewed against. Drift aborts the
  -- migration rather than being normalized away. No timestamp is asserted, so
  -- the same checks hold on a fresh replay and in Production.

  -- Already cut over: say so by name, before any row count does.
  IF EXISTS (SELECT 1 FROM public.ai_model_catalog WHERE id = c_hydrogen AND selectable)
     AND NOT EXISTS (SELECT 1 FROM public.ai_model_catalog WHERE id = ANY (c_retiring) AND enabled) THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the catalog is already cut over (Gemini Hydrogen selectable, Gemini Helium and every Flash row retired); refusing to run again';
  END IF;

  -- Recorded already, on a catalog that is not cut over: the reviewed reversal
  -- ran. A second cutover is a new decision and a new migration, never a replay
  -- of this one.
  SELECT count(*) INTO v_count FROM supabase_migrations.schema_migrations WHERE version = c_version;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: migration % is already recorded in the migration ledger; cutting over again needs a new reviewed migration', c_version;
  END IF;

  -- The six rows this file writes: each present once — by id and by the wire
  -- model — and exactly as reviewed. The Flash rows are fully live; Helium and
  -- Hydrogen are as 20261224230609 staged them, both closed flags included, so
  -- a Helium row somebody opened to users is refused here by name.
  FOR r IN
    SELECT * FROM (VALUES
      ('google/gemini-3.5-flash', 'gemini-3.5-flash', 'Gemini 3.5 Flash', true, 10,
       ARRAY['minimal','low','medium','high'], 'minimal', true, 'the Gemini 3.5 Flash row to retire'),
      ('google/gemini-3.6-flash', 'gemini-3.6-flash', 'Gemini 3.6 Flash', true, 20,
       ARRAY['minimal','low','medium','high'], 'minimal', true, 'the Gemini 3.6 Flash row to retire'),
      ('google/gemini-3.7-flash', 'gemini-3.7-flash', 'Gemini 3.7 Flash', true, 30,
       ARRAY['low','medium','high'], 'low', true, 'the Gemini 3.7 Flash row to retire'),
      ('google/gemini-3.8-flash', 'gemini-3.8-flash', 'Gemini 3.8 Flash', true, 40,
       ARRAY['low','medium','high'], 'low', true, 'the Gemini 3.8 Flash row to retire'),
      (c_helium, 'gemini-helium', 'Gemini Helium', false, 80,
       ARRAY['minimal','low','medium','high','xhigh'], 'minimal', false, 'the staged Gemini Helium row'),
      (c_hydrogen, 'gemini-4-hydrogen', 'Gemini Hydrogen', false, 90,
       ARRAY['low','medium','high','xhigh'], 'low', false, 'the staged Gemini Hydrogen row')
    ) AS e(id, provider_model, display_name, selectable, sort_order, levels, auto_analyze,
           reasoning_selectable, label)
  LOOP
    SELECT count(*) INTO v_count FROM public.ai_model_catalog
     WHERE id = r.id OR (provider, provider_model) = ('google', r.provider_model);
    IF v_count = 0 THEN
      RAISE EXCEPTION 'gemini_hydrogen_only_001d: % is missing', r.label;
    END IF;
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'gemini_hydrogen_only_001d: % rows name %; expected exactly one', v_count, r.label;
    END IF;
    SELECT count(*) INTO v_count
    FROM public.ai_model_catalog
    WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
           reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
           reasoning_selectable)
        = (r.id, 'google', r.provider_model, r.display_name,
           true, r.selectable, r.sort_order, r.levels, r.auto_analyze, 'medium', r.reasoning_selectable);
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'gemini_hydrogen_only_001d: % is not in its exact reviewed state', r.label;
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
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the five other catalog rows are not in their exact reviewed state (% of 5)', v_count;
  END IF;

  -- …and nothing else: an unexpected additional row is refused.
  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 11 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: catalog holds % row(s); expected exactly the 11 reviewed rows', v_count;
  END IF;

  -- The user-visible invariant this migration changes, stated before it does.
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_before
     OR (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
          WHERE reasoning_selectable) IS DISTINCT FROM c_before THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the offered models are not the exact seven live rows';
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
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: public.ai_model_catalog does not have exactly the reviewed columns';
  END IF;
  IF (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attname)
        FROM pg_attribute a
       WHERE a.attrelid = 'public.user_ai_preferences'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
     IS DISTINCT FROM
       'created_at:timestamp with time zone,preferred_model_id:text,preferred_reasoning_level:text,'
       'updated_at:timestamp with time zone,user_id:uuid' THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: public.user_ai_preferences does not have exactly the reviewed columns';
  END IF;

  -- The foreign key: one key from the preference to the catalog id, NO ACTION
  -- on delete and on update, checked immediately, validated.
  SELECT count(*) INTO v_count FROM pg_constraint k
   WHERE k.conrelid = 'public.user_ai_preferences'::regclass AND k.contype = 'f'
     AND k.confrelid = 'public.ai_model_catalog'::regclass;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: % foreign key(s) run from user_ai_preferences to the catalog; expected exactly one', v_count;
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
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the preference foreign key is not the reviewed NO ACTION, immediate, validated key on preferred_model_id';
  END IF;

  -- Exactly three triggers on the two tables: the two updated_at triggers and
  -- the guard. Any other trigger could write somewhere this file does not look.
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal
     AND t.tgrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: % trigger(s) on the two tables; expected the two updated_at triggers and the preference guard', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgtype = 19
     AND t.tgfoid = 'public.update_updated_at_column()'::regprocedure
     AND ((t.tgrelid = 'public.user_ai_preferences'::regclass AND t.tgname = 'update_user_ai_preferences_updated_at')
       OR (t.tgrelid = 'public.ai_model_catalog'::regclass AND t.tgname = 'update_ai_model_catalog_updated_at'));
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the updated_at triggers are not the two reviewed, enabled BEFORE UPDATE triggers';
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
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the preference guard function is missing or is not the one 20261224120807 created';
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
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the preference guard trigger is not the reviewed, enabled BEFORE INSERT OR UPDATE OF preferred_model_id row trigger';
  END IF;

  -- The client posture opening a model relies on: row-level security forced,
  -- one read policy each, SELECT for authenticated and no write; none of the
  -- seven for anon; none of SELECT, INSERT, UPDATE, DELETE or TRUNCATE for
  -- service_role.
  SELECT count(*) INTO v_count FROM pg_class c
   WHERE c.oid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass)
     AND c.relrowsecurity AND c.relforcerowsecurity;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: row-level security is not enabled and forced on both tables';
  END IF;
  SELECT string_agg(c.relname::text || ':' || p.polcmd::text || ':' || p.polroles::regrole[]::text, ',' ORDER BY c.relname, p.polname)
    INTO v_text
    FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
   WHERE p.polrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_text IS DISTINCT FROM 'ai_model_catalog:r:{authenticated},user_ai_preferences:r:{authenticated}' THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the policies on the two tables are not exactly one read policy each, for authenticated (%)',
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
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the API roles'' table privileges are not the reviewed SELECT-for-authenticated-only posture';
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 2. Refuse what this file will not decide BEFORE writing anything
  -- ═══════════════════════════════════════════════════════════════════════

  -- A saved preference on a model this file retires — a Flash model, or an
  -- operator's canary preference on Helium — needs an owner decision (header).
  -- The count is the aggregate the operator reports; nothing about whose it is.
  SELECT count(*) INTO v_count FROM public.user_ai_preferences WHERE preferred_model_id = ANY (c_retiring);
  IF v_count <> 0 THEN
    SELECT string_agg(format('%s at %s: %s', m, l, n), ', ' ORDER BY m, l) INTO v_text
      FROM (SELECT preferred_model_id AS m, COALESCE(preferred_reasoning_level, 'Automatic') AS l, count(*) AS n
              FROM public.user_ai_preferences WHERE preferred_model_id = ANY (c_retiring)
             GROUP BY 1, 2) s;
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: % saved preference(s) name a model this cutover retires (%); this cutover moves no preference — a mapping needs an owner decision (docs/deployment.md §19.5)',
      v_count, v_text;
  END IF;

  -- Every preference already names a row that lists its level. The cutover
  -- leaves the whole table to the stricter rule of section 5, so a row that
  -- breaks this one now is a state this file was not reviewed against.
  SELECT count(*) INTO v_count
    FROM public.user_ai_preferences p
   WHERE NOT EXISTS (
     SELECT 1 FROM public.ai_model_catalog c
      WHERE c.id = p.preferred_model_id
        AND (p.preferred_reasoning_level IS NULL
             OR p.preferred_reasoning_level = ANY (c.reasoning_levels)));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: % preference(s) carry a level their model does not list; refusing to run against that state', v_count;
  END IF;

  -- ── Capture what may not move ─────────────────────────────────────────────
  -- Whole rows, timestamps included. Read under the two locks, so no other
  -- session can change them before section 7 reads them again.
  SELECT md5(string_agg(t::TEXT, '|' ORDER BY t.id)) INTO v_others_b
    FROM public.ai_model_catalog t WHERE NOT (t.id = ANY (c_moving));
  SELECT md5(string_agg(t.id || '|' || t.created_at::TEXT, ';' ORDER BY t.id)) INTO v_created_b
    FROM public.ai_model_catalog t WHERE t.id = ANY (c_moving);
  SELECT md5(COALESCE(string_agg(p::TEXT, '|' ORDER BY p.user_id), '')) INTO v_prefs_b
    FROM public.user_ai_preferences p;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 3. Open Gemini Hydrogen at 10
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- The two flags and sort_order only; `enabled` was asserted true above, so
  -- stating it changes nothing. Provider, provider_model, display_name and the
  -- reasoning metadata are absent from the SET list, so this statement cannot
  -- alter what the canary exercised. sort_order has no unique constraint, so
  -- sharing 10 with Gemini 3.5 Flash until section 4 is allowed.
  UPDATE public.ai_model_catalog
     SET enabled = true,
         selectable = true,
         reasoning_selectable = true,
         sort_order = 10
   WHERE id = c_hydrogen;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: opened % row(s); expected exactly 1', v_n;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 4. Retire the four Flash rows at 110 to 140, and Gemini Helium at 170
  -- ═══════════════════════════════════════════════════════════════════════
  --
  -- The three flags and sort_order only. Each row keeps its id, provider model,
  -- display name and reasoning metadata, so anything that names it still reads
  -- it. 110–140 keep the retired Flash rows after every live row, in their old
  -- relative order, ahead of the retired Claude 5.5 rows at 150 and 160; Helium
  -- goes after all of them, at 170.
  UPDATE public.ai_model_catalog
     SET enabled = false,
         selectable = false,
         reasoning_selectable = false,
         sort_order = CASE id WHEN 'google/gemini-3.5-flash' THEN 110 WHEN 'google/gemini-3.6-flash' THEN 120
                              WHEN 'google/gemini-3.7-flash' THEN 130 WHEN 'google/gemini-3.8-flash' THEN 140
                              WHEN 'google/gemini-helium' THEN 170 END
   WHERE id = ANY (c_retiring);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 5 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: retired % row(s); expected exactly 5', v_n;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 5. The final catalog, exactly
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 11 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: catalog holds % row(s) after the cutover; expected exactly 11', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.ai_model_catalog
  WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
         reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
         reasoning_selectable) IN (
    ('google/gemini-4-hydrogen', 'google', 'gemini-4-hydrogen', 'Gemini Hydrogen',
     true, true, 10, ARRAY['low','medium','high','xhigh'], 'low', 'medium', true),
    ('anthropic/claude-sonnet-5-6', 'anthropic', 'claude-sonnet-5-6', 'Claude Sonnet 5.6',
     true, true, 50, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
    ('anthropic/claude-opus-5-6', 'anthropic', 'claude-opus-5-6', 'Claude Opus 5.6',
     true, true, 60, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
    ('openai/gpt-6.2-sol', 'openai', 'gpt-6.2-sol', 'GPT-6.2 Sol',
     true, true, 70, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true),
    ('google/gemini-3.5-flash', 'google', 'gemini-3.5-flash', 'Gemini 3.5 Flash',
     false, false, 110, ARRAY['minimal','low','medium','high'], 'minimal', 'medium', false),
    ('google/gemini-3.6-flash', 'google', 'gemini-3.6-flash', 'Gemini 3.6 Flash',
     false, false, 120, ARRAY['minimal','low','medium','high'], 'minimal', 'medium', false),
    ('google/gemini-3.7-flash', 'google', 'gemini-3.7-flash', 'Gemini 3.7 Flash',
     false, false, 130, ARRAY['low','medium','high'], 'low', 'medium', false),
    ('google/gemini-3.8-flash', 'google', 'gemini-3.8-flash', 'Gemini 3.8 Flash',
     false, false, 140, ARRAY['low','medium','high'], 'low', 'medium', false),
    ('anthropic/claude-sonnet-5-5', 'anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5',
     false, false, 150, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false),
    ('anthropic/claude-opus-5-5', 'anthropic', 'claude-opus-5-5', 'Claude Opus 5.5',
     false, false, 160, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false),
    ('google/gemini-helium', 'google', 'gemini-helium', 'Gemini Helium',
     false, false, 170, ARRAY['minimal','low','medium','high','xhigh'], 'minimal', 'medium', false)
  );
  IF v_count <> 11 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the final eleven rows are not exactly as approved (% of 11)', v_count;
  END IF;

  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog) IS DISTINCT FROM c_final
     OR (SELECT array_agg(sort_order ORDER BY sort_order, id) FROM public.ai_model_catalog)
          IS DISTINCT FROM ARRAY[10, 50, 60, 70, 110, 120, 130, 140, 150, 160, 170] THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the final order is not the approved eleven at 10, 50..70, 110..170';
  END IF;
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_after
     OR (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
          WHERE reasoning_selectable) IS DISTINCT FROM c_after THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the offered models are not exactly the final four';
  END IF;
  -- Named on its own, because it is the decision this file exists for: no
  -- Google row but Gemini Hydrogen is enabled, so nothing routes to Helium or a
  -- Flash model through the catalog.
  IF (SELECT array_agg(id ORDER BY id) FROM public.ai_model_catalog WHERE provider = 'google' AND enabled)
       IS DISTINCT FROM ARRAY[c_hydrogen] THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: a Google row other than Gemini Hydrogen is still enabled';
  END IF;

  -- Every preference names a row that is enabled, selectable and lists its
  -- level — the whole table, so an operator-written canary preference on the
  -- staged Hydrogen row is held to the same rule now that the model is open.
  SELECT count(*) INTO v_count
  FROM public.user_ai_preferences p
  WHERE NOT EXISTS (
    SELECT 1 FROM public.ai_model_catalog c
     WHERE c.id = p.preferred_model_id
       AND c.enabled AND c.selectable
       AND (p.preferred_reasoning_level IS NULL
            OR p.preferred_reasoning_level = ANY (c.reasoning_levels)));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: % preference(s) name a model that is not open, or a level that model does not list', v_count;
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 6. The guard, unchanged
  -- ═══════════════════════════════════════════════════════════════════════

  SELECT count(*) INTO v_count FROM pg_trigger t
   WHERE NOT t.tgisinternal
     AND t.tgrelid IN ('public.user_ai_preferences'::regclass, 'public.ai_model_catalog'::regclass);
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: % trigger(s) on the two tables after the cutover; expected the same three', v_count;
  END IF;
  SELECT count(*) INTO v_count FROM pg_proc p
   WHERE p.oid = to_regprocedure('public.user_ai_preferences_require_selectable_model()')
     AND md5(p.prosrc) = c_guard_body_md5;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: the preference guard changed during the cutover';
  END IF;

  -- ═══════════════════════════════════════════════════════════════════════
  -- 7. Nothing else moved
  -- ═══════════════════════════════════════════════════════════════════════

  IF (SELECT md5(string_agg(t::TEXT, '|' ORDER BY t.id)) FROM public.ai_model_catalog t
       WHERE NOT (t.id = ANY (c_moving))) IS DISTINCT FROM v_others_b THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: one of the five other catalog rows was written';
  END IF;
  IF (SELECT md5(string_agg(t.id || '|' || t.created_at::TEXT, ';' ORDER BY t.id))
        FROM public.ai_model_catalog t WHERE t.id = ANY (c_moving))
     IS DISTINCT FROM v_created_b THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: a Gemini row lost its created_at';
  END IF;
  SELECT count(*) INTO v_count FROM public.ai_model_catalog t
   WHERE t.id = ANY (c_moving) AND t.updated_at = now();
  IF v_count <> 6 THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: % of the 6 Gemini rows carry a trigger-set updated_at', v_count;
  END IF;
  IF (SELECT md5(COALESCE(string_agg(p::TEXT, '|' ORDER BY p.user_id), '')) FROM public.user_ai_preferences p)
     IS DISTINCT FROM v_prefs_b THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: a saved preference was written';
  END IF;

  -- This transaction's own writes, table by table: six catalog row updates
  -- (one opened, five retired) — and none at all anywhere else in public,
  -- auth, storage or the ledger. Concurrent sessions' writes do not reach these
  -- counters, so this proves what THIS migration wrote.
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
          OR d.upd <> CASE WHEN c.oid = 'public.ai_model_catalog'::regclass THEN 6 ELSE 0 END
          OR d.del <> 0);
  IF v_text IS NOT NULL THEN
    RAISE EXCEPTION 'gemini_hydrogen_only_001d: this transaction''s writes are not exactly the cutover''s (inserted/updated/deleted): %', v_text;
  END IF;

  RAISE NOTICE 'gemini_hydrogen_only_001d: cutover complete — Gemini Hydrogen open at 10, the four Flash rows retired at 110 to 140 and Gemini Helium at 170, no preference moved';
END
$cutover$;

RESET statement_timeout;
RESET lock_timeout;
