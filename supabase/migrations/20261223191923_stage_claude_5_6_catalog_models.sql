-- ANTHROPIC-MODEL-UPGRADE-001B — stage Claude Sonnet 5.6 and Claude Opus 5.6 in
-- the server-controlled catalog: enabled, but NOT user-selectable and NOT open
-- to manual reasoning.
--
-- This migration does ONE thing: it inserts two reviewed rows into
-- public.ai_model_catalog. It updates nothing, deletes nothing, and writes no
-- other table. The catalog IS the allowlist (20260917201856), and the
-- `anthropic` provider is already registered, so no registry, credential or
-- Settings change accompanies it.
--
-- ## The target, and why this file is only its first step
--
-- The two 5.6 models are meant to replace Claude Sonnet 5.5 and Claude Opus
-- 5.5. This follows the staged path of 20261216221906 (C43, C59); each phase is
-- authorized separately:
--
--   A. (this file) insert both replacements, staged;
--   B. apply this migration in Production and deploy the two generation
--      functions, which carry the new price records and the Anthropic adapter's
--      5.6 response handling;
--   C. canary both models, Analyze and Suggest, through an operator-written
--      preference on the acceptance account;
--   D. a SEPARATE forward migration that opens both replacements, moves saved
--      preferences off the 5.5 models, and retires the 5.5 rows by disabling
--      them in place.
--
-- Both 5.5 models stay selectable and routable until D, and nothing here moves
-- anyone's saved preference. docs/deployment.md §18 carries the runbook.
--
-- Claude Opus 5.6 is a Covered Model: Anthropic keeps its prompts and
-- completions for at least 30 days, with automated safety review. Staging it
-- makes it reachable to an operator-written preference only. Opening it to
-- users (phase D) also needs the owner's approval of the Privacy Policy
-- amendment that describes that retention.
--
-- ## What the three flags mean while the rows are staged
--
--   * `enabled = true` — the RESOLVER honours a saved preference naming the
--     model, so an operator-written one routes to it. Phase C needs that: a
--     canary that silently fell back to Gemini would look healthy while testing
--     nothing.
--   * `selectable = false` — `set_current_user_ai_model` refuses the model with
--     `model_not_selectable`, and Settings never lists it. No client role can
--     write `user_ai_preferences` directly and neither generation function reads
--     a model from its request, so no ordinary user can reach either row.
--   * `reasoning_selectable = false` — `set_current_user_ai_reasoning` refuses a
--     manual level with `reasoning_not_selectable`.
--
-- ## Provider acceptance (first-party documentation, read 2026-12-23)
--
--   * Model ids `claude-sonnet-5-6` and `claude-opus-5-6`, no date suffix; both
--     1M context and 128K max output; structured outputs supported.
--       https://platform.claude.com/docs/en/models/overview
--   * Thinking is adaptive only, and effort is `low | medium | high | xhigh |
--     max` on both (default `medium`). Sonnet 5.6 rejects `thinking: {type:
--     "disabled"}` and `between_tools`; neither model has `minimal` or `none`.
--       https://platform.claude.com/docs/en/models/sonnet-5-6/migration-guide
--       https://platform.claude.com/docs/en/models/opus-5-6/migration-guide
--       https://platform.claude.com/docs/en/build-with-claude/effort
--
-- The levels and the Automatic policy are therefore the 5.5 models', unchanged:
-- Analyze `low`, Suggest `medium`. `off`, `minimal` and `none` are not listed,
-- so no path can send one.
--
-- ## Sort order
--
-- 80 and 90 — after every current row, with no renumbering. Neither row is
-- selectable, so their positions cannot change the list any user sees.
--
-- Durable decisions: C33, C34 (the system default, unchanged), C39, C41, C43, C59.


-- ═════════════════════════════════════════════════════════════════════════════
-- 1. Preconditions, the INSERT and its in-statement proof — one atomic statement
-- ═════════════════════════════════════════════════════════════════════════════
--
-- Deliberately ONE DO block. `supabase db push` wraps the file in a transaction,
-- but `supabase db reset` runs it statement-at-a-time, so only a single
-- statement keeps the preconditions, the write and the "nothing else moved"
-- fingerprints atomic under both.
--
-- Every precondition is a state this staging was reviewed against. If one is
-- false the migration aborts before anything changes. A pre-existing row for
-- either model is a failure, never an UPDATE: overwriting a row nobody reviewed
-- would destroy exactly the evidence worth seeing.
--
-- It takes no table lock, so a user request that commits to a fingerprinted
-- table between the two digests also aborts it. That is the safe direction:
-- nothing is applied, and the push can simply be repeated.
DO $stage$
DECLARE
  c_tables   CONSTANT TEXT[] := ARRAY['user_ai_preferences', 'user_entitlements',
                                      'usage_counters', 'usage_credits',
                                      'internal_user_access', 'ai_provider_usage_events'];
  v_count    INTEGER;
  v_catalog  TEXT;
  v_before   TEXT[] := ARRAY[]::TEXT[];
  v_digest   TEXT;
BEGIN
  -- ── Neither replacement exists in ANY form ────────────────────────────────
  -- By id AND by the (provider, provider_model) pair the adapter would send, so
  -- the same wire model under a different id is refused by name. First, so this
  -- is the message an operator sees rather than a row count.
  SELECT count(*) INTO v_count
  FROM public.ai_model_catalog
  WHERE id IN ('anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6')
     OR (provider, provider_model) IN (('anthropic', 'claude-sonnet-5-6'),
                                       ('anthropic', 'claude-opus-5-6'));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: % row(s) for Claude Sonnet 5.6 or Claude Opus 5.6 already exist; refusing to overwrite an unreviewed row', v_count;
  END IF;

  -- ── The catalog is exactly the seven reviewed rows ────────────────────────
  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 7 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: catalog holds % row(s); expected exactly 7', v_count;
  END IF;

  -- Field by field, flags and reasoning metadata included — the state
  -- 20261220215316 left, verified read-only in Production on 2026-12-23.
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
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: the seven catalog rows are not in the exact reviewed pre-staging state';
  END IF;

  -- ── A new row still starts closed to manual reasoning by default ──────────
  -- The INSERT states `false` explicitly anyway; this proves the column default
  -- has not drifted, so nothing else relies on it.
  IF (SELECT pg_get_expr(d.adbin, d.adrelid)
        FROM pg_attribute a
        JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.ai_model_catalog'::regclass
         AND a.attname = 'reasoning_selectable') IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: reasoning_selectable no longer defaults to false';
  END IF;

  -- ── Fingerprint everything this migration must NOT write ──────────────────
  -- Whole-row digests, timestamps included, so any insert, delete or change to
  -- any column moves them. A row count alone would miss an UPDATE.
  SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) INTO v_catalog
    FROM public.ai_model_catalog t;
  FOR i IN 1 .. array_length(c_tables, 1) LOOP
    EXECUTE format('SELECT md5(COALESCE(string_agg(t::text, ''|'' ORDER BY t::text), '''')) FROM public.%I t',
                   c_tables[i]) INTO v_digest;
    v_before := v_before || v_digest;
  END LOOP;

  -- ── The write ─────────────────────────────────────────────────────────────
  -- A plain INSERT with NO `ON CONFLICT`: a row that somehow slipped past the
  -- checks above fails on the primary key or the (provider, provider_model)
  -- UNIQUE constraint instead of being reconciled in silence.
  INSERT INTO public.ai_model_catalog
      (id, provider, provider_model, display_name, enabled, selectable, sort_order,
       reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
       reasoning_selectable)
  VALUES
      ('anthropic/claude-sonnet-5-6', 'anthropic', 'claude-sonnet-5-6', 'Claude Sonnet 5.6',
       true, false, 80, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false),
      ('anthropic/claude-opus-5-6', 'anthropic', 'claude-opus-5-6', 'Claude Opus 5.6',
       true, false, 90, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: staging inserted % row(s); expected exactly 2', v_count;
  END IF;

  -- ── Nothing else moved ────────────────────────────────────────────────────
  SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) INTO v_digest
    FROM public.ai_model_catalog t
   WHERE t.id NOT IN ('anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6');
  IF v_digest IS DISTINCT FROM v_catalog THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: a pre-existing catalog row was written';
  END IF;
  FOR i IN 1 .. array_length(c_tables, 1) LOOP
    EXECUTE format('SELECT md5(COALESCE(string_agg(t::text, ''|'' ORDER BY t::text), '''')) FROM public.%I t',
                   c_tables[i]) INTO v_digest;
    IF v_digest IS DISTINCT FROM v_before[i] THEN
      RAISE EXCEPTION 'anthropic_model_upgrade_001b: public.% changed while staging the rows', c_tables[i];
    END IF;
  END LOOP;
END
$stage$;


-- ═════════════════════════════════════════════════════════════════════════════
-- 2. Fail-closed self-check
-- ═════════════════════════════════════════════════════════════════════════════
--
-- Asserts the resulting catalog as absolute state. Under `db push` this block
-- shares the file's transaction, so a failure here rolls the INSERT back too.
DO $verify$
DECLARE
  -- The seven models users can choose today, in render order. Staging must
  -- leave both user-visible sets exactly here.
  c_live  CONSTANT TEXT[] := ARRAY['google/gemini-3.5-flash', 'google/gemini-3.6-flash',
                                   'google/gemini-3.7-flash', 'google/gemini-3.8-flash',
                                   'anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5',
                                   'openai/gpt-6.2-sol'];
  v_count INTEGER;
BEGIN
  -- ── Nine rows, the two staged ones last ───────────────────────────────────
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog)
     IS DISTINCT FROM (c_live || ARRAY['anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6']::TEXT[]) THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: the catalog is not the seven live rows followed by the two staged ones';
  END IF;

  -- ── The staged rows are EXACTLY as specified, flags included ──────────────
  SELECT count(*) INTO v_count
  FROM public.ai_model_catalog
  WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
         reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
         reasoning_selectable) IN (
    ('anthropic/claude-sonnet-5-6', 'anthropic', 'claude-sonnet-5-6', 'Claude Sonnet 5.6',
     true, false, 80, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false),
    ('anthropic/claude-opus-5-6', 'anthropic', 'claude-opus-5-6', 'Claude Opus 5.6',
     true, false, 90, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false)
  );
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: the staged rows are not exactly as specified';
  END IF;

  -- ── What a user can choose is exactly what it was ─────────────────────────
  -- Both lists in render order: Settings offers `enabled AND selectable`, and
  -- `reasoning_selectable` opens the manual-reasoning control.
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_live THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: the user-selectable models are not exactly the seven live ones in order';
  END IF;
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE reasoning_selectable) IS DISTINCT FROM c_live THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: manual reasoning is not open on exactly the seven live models';
  END IF;

  -- ── Nobody points at either staged model ──────────────────────────────────
  SELECT count(*) INTO v_count
  FROM public.user_ai_preferences
  WHERE preferred_model_id IN ('anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6');
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: % preference row(s) point at a staged model', v_count;
  END IF;

  -- ── No client can write around the two gates ──────────────────────────────
  -- `selectable = false` protects nothing if a client could write the catalog
  -- or a preference row directly, so both tables are checked here.
  IF has_table_privilege('anon', 'public.ai_model_catalog',
                         'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: anon holds a privilege on the catalog';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.ai_model_catalog', 'SELECT') THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: authenticated cannot read the catalog';
  END IF;
  IF has_table_privilege('authenticated', 'public.ai_model_catalog', 'INSERT, UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: authenticated can write the catalog directly';
  END IF;
  IF has_table_privilege('anon', 'public.user_ai_preferences', 'INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('authenticated', 'public.user_ai_preferences', 'INSERT, UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'anthropic_model_upgrade_001b: a client role can write saved preferences directly';
  END IF;
END
$verify$;
