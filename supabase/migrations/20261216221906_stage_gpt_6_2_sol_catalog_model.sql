-- AI-MODEL-CATALOG-REFRESH-002A — stage GPT-6.2 Sol in the server-controlled
-- catalog: enabled, but NOT user-selectable and NOT open to manual reasoning.
--
-- This migration does ONE thing: it inserts one reviewed row into
-- public.ai_model_catalog. It updates nothing, deletes nothing, and writes no
-- other table. The catalog IS the allowlist (20260917201856), and the `openai`
-- provider is already registered, so no adapter, registry, credential or
-- Settings change accompanies it.
--
-- ## The target, and why this file is only its first step
--
-- GPT-6.2 Sol is meant to replace GPT-6.1 Sol. This follows the staged path of
-- 20260930203613 (C43, C59); each phase is authorized separately:
--
--   A. (this file) insert the replacement, staged;
--   B. apply this migration in Production and deploy the Edge Functions that
--      carry the new price record;
--   C. canary it, Analyze and Suggest, through an operator-written preference;
--   D. a SEPARATE forward migration that opens the replacement, moves saved
--      preferences off GPT-6.1 Sol, and retires that row.
--
-- GPT-6.1 Sol stays selectable and routable until D, and nothing here moves
-- anyone's saved preference. docs/deployment.md §17 carries the runbook.
--
-- ## What the three flags mean while the row is staged
--
--   * `enabled = true` — the RESOLVER honours a saved preference naming the
--     model, so an operator-written one routes to it. Phase C needs that: a
--     canary that silently fell back to Gemini would look healthy while testing
--     nothing.
--   * `selectable = false` — `set_current_user_ai_model` refuses the model with
--     `model_not_selectable`, and Settings never lists it. No client role can
--     write `user_ai_preferences` directly and neither generation function reads
--     a model from its request, so no ordinary user can reach the row.
--   * `reasoning_selectable = false` — `set_current_user_ai_reasoning` refuses a
--     manual level with `reasoning_not_selectable`.
--
-- ## Provider acceptance (first-party documentation, read 2026-12-16)
--
--   * Model id `gpt-6.2-sol`; 1,050,000 context, 922,000 max input, 128,000 max
--     output; Responses API and Structured Outputs supported.
--       https://developers.openai.com/api/docs/models/gpt-6.2-sol
--   * `reasoning.effort` is `low | medium | high | xhigh | max`. "The API rejects
--     requests that set reasoning effort to `none`", and OpenAI's migration
--     guide says to replace both `none` and `minimal` with `low`.
--       https://developers.openai.com/api/docs/guides/deployment-checklist
--       https://developers.openai.com/api/docs/guides/latest-model/gpt-6.2-astra
--
-- The levels and the Automatic policy are therefore GPT-6.1 Sol's, unchanged:
-- Analyze `low` (the lowest tier the model offers), Suggest `medium`. `none`,
-- `off` and `minimal` are not listed, so no path can send one.
--
-- ## Sort order
--
-- 80 — after every current row, with no renumbering. The row is not selectable,
-- so its position cannot change the list any user sees.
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
-- this model is a failure, never an UPDATE: overwriting a row nobody reviewed
-- would destroy exactly the evidence worth seeing.
--
-- It takes no table lock, so a user request that commits to a fingerprinted
-- table between the two digests also aborts it. That is the safe direction:
-- nothing is applied, and the push can simply be repeated.
DO $stage$
DECLARE
  c_tables   CONSTANT TEXT[] := ARRAY['user_ai_preferences', 'user_entitlements',
                                      'usage_counters', 'usage_credits',
                                      'ai_provider_usage_events'];
  v_count    INTEGER;
  v_catalog  TEXT;
  v_before   TEXT[] := ARRAY[]::TEXT[];
  v_digest   TEXT;
BEGIN
  -- ── The replacement does not exist in ANY form ────────────────────────────
  -- By id AND by the (provider, provider_model) pair the adapter would send, so
  -- the same wire model under a different id is refused by name. First, so this
  -- is the message an operator sees rather than a row count.
  SELECT count(*) INTO v_count
  FROM public.ai_model_catalog
  WHERE id = 'openai/gpt-6.2-sol'
     OR (provider, provider_model) = ('openai', 'gpt-6.2-sol');
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: % row(s) for GPT-6.2 Sol already exist; refusing to overwrite an unreviewed row', v_count;
  END IF;

  -- ── The catalog is exactly the seven reviewed rows ────────────────────────
  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 7 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: catalog holds % row(s); expected exactly 7', v_count;
  END IF;

  -- Field by field, flags and reasoning metadata included — the state
  -- 20261001092335 left, verified read-only in Production on 2026-12-16.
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
    ('openai/gpt-6.1-sol', 'openai', 'gpt-6.1-sol', 'GPT-6.1 Sol',
     true, true, 70, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', true)
  );
  IF v_count <> 7 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: the seven catalog rows are not in the exact reviewed pre-staging state';
  END IF;

  -- ── A new row still starts closed to manual reasoning by default ──────────
  -- The INSERT states `false` explicitly anyway; this proves the column default
  -- has not drifted, so nothing else relies on it.
  IF (SELECT pg_get_expr(d.adbin, d.adrelid)
        FROM pg_attribute a
        JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.ai_model_catalog'::regclass
         AND a.attname = 'reasoning_selectable') IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: reasoning_selectable no longer defaults to false';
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
      ('openai/gpt-6.2-sol', 'openai', 'gpt-6.2-sol', 'GPT-6.2 Sol',
       true, false, 80, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: staging inserted % row(s); expected exactly 1', v_count;
  END IF;

  -- ── Nothing else moved ────────────────────────────────────────────────────
  SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) INTO v_digest
    FROM public.ai_model_catalog t
   WHERE t.id <> 'openai/gpt-6.2-sol';
  IF v_digest IS DISTINCT FROM v_catalog THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: a pre-existing catalog row was written';
  END IF;
  FOR i IN 1 .. array_length(c_tables, 1) LOOP
    EXECUTE format('SELECT md5(COALESCE(string_agg(t::text, ''|'' ORDER BY t::text), '''')) FROM public.%I t',
                   c_tables[i]) INTO v_digest;
    IF v_digest IS DISTINCT FROM v_before[i] THEN
      RAISE EXCEPTION 'ai_catalog_refresh_002a: public.% changed while staging the row', c_tables[i];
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
                                   'openai/gpt-6.1-sol'];
  v_count INTEGER;
BEGIN
  -- ── Eight rows, the staged one last ───────────────────────────────────────
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog)
     IS DISTINCT FROM (c_live || 'openai/gpt-6.2-sol'::TEXT) THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: the catalog is not the seven live rows followed by the staged one';
  END IF;

  -- ── The staged row is EXACTLY as specified, flags included ────────────────
  SELECT count(*) INTO v_count
  FROM public.ai_model_catalog
  WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
         reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
         reasoning_selectable)
      = ('openai/gpt-6.2-sol', 'openai', 'gpt-6.2-sol', 'GPT-6.2 Sol',
         true, false, 80, ARRAY['low','medium','high','xhigh','max'], 'low', 'medium', false);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: the staged row is not exactly as specified';
  END IF;

  -- ── What a user can choose is exactly what it was ─────────────────────────
  -- Both lists in render order: Settings offers `enabled AND selectable`, and
  -- `reasoning_selectable` opens the manual-reasoning control.
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_live THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: the user-selectable models are not exactly the seven live ones in order';
  END IF;
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE reasoning_selectable) IS DISTINCT FROM c_live THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: manual reasoning is not open on exactly the seven live models';
  END IF;

  -- ── Nobody points at the staged model ─────────────────────────────────────
  SELECT count(*) INTO v_count
  FROM public.user_ai_preferences
  WHERE preferred_model_id = 'openai/gpt-6.2-sol';
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: % preference row(s) point at the staged model', v_count;
  END IF;

  -- ── No client can write around the two gates ──────────────────────────────
  -- `selectable = false` protects nothing if a client could write the catalog
  -- or a preference row directly, so both tables are checked here.
  IF has_table_privilege('anon', 'public.ai_model_catalog',
                         'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: anon holds a privilege on the catalog';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.ai_model_catalog', 'SELECT') THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: authenticated cannot read the catalog';
  END IF;
  IF has_table_privilege('authenticated', 'public.ai_model_catalog', 'INSERT, UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: authenticated can write the catalog directly';
  END IF;
  IF has_table_privilege('anon', 'public.user_ai_preferences', 'INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('authenticated', 'public.user_ai_preferences', 'INSERT, UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'ai_catalog_refresh_002a: a client role can write saved preferences directly';
  END IF;
END
$verify$;
