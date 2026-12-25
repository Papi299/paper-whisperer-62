-- GEMINI-MODEL-UPGRADE-001A — stage Gemini Helium and Gemini Hydrogen in the
-- server-controlled catalog: enabled, but NOT user-selectable and NOT open to
-- manual reasoning.
--
-- This migration does ONE thing: it inserts two reviewed rows into
-- public.ai_model_catalog. It updates nothing, deletes nothing, and writes no
-- other table. The catalog IS the allowlist (20260917201856), and the `google`
-- provider is already registered, so no registry, credential or Settings
-- change accompanies it.
--
-- ## The target, and why this file is only its first step
--
-- The two models replace Gemini 3.5, 3.6, 3.7 and 3.8 Flash. The path is the
-- staged one of C43 and C59; each phase is authorized separately:
--
--   A. (this file) insert both replacements, staged;
--   B. apply THIS migration in Production — and not the cutover that ships in
--      the same change (docs/deployment.md §19 builds a push tree that stops
--      here) — and deploy analyze-paper, suggest-paper-organization and
--      get-gemini-provider-quota, which carry the Gemini 4 request protocol,
--      the two price records and the new GEMINI_MODEL fallback;
--   C. canary both models, Analyze and Suggest, through an operator-written
--      preference on the acceptance account;
--   D. set GEMINI_MODEL to gemini-helium and canary the system default;
--   E. 20261224231518, the cutover: open both rows and retire the four Flash
--      rows in place.
--
-- All four Flash models stay selectable and routable until E, and nothing
-- here moves anyone's saved preference.
--
-- ## What the three flags mean while the rows are staged
--
--   * `enabled = true` — the RESOLVER honours a saved preference naming the
--     model, so an operator-written one routes to it. Phase C needs that: a
--     canary that silently fell back to the system default would look healthy
--     while testing nothing.
--   * `selectable = false` — `set_current_user_ai_model` refuses the model with
--     `model_not_selectable`, Settings never lists it, and the preference guard
--     (C62) refuses a signed-in user's write naming it. No client role can write
--     `user_ai_preferences` directly and neither generation function reads a
--     model from its request, so no ordinary user can reach either row.
--   * `reasoning_selectable = false` — `set_current_user_ai_reasoning` refuses a
--     manual level with `reasoning_not_selectable`.
--
-- ## Provider acceptance (first-party documentation, read 2026-12-24)
--
--   * Model ids `gemini-helium` (released December 18, 2026) and
--     `gemini-4-hydrogen` (November 12, 2026), no shutdown date announced for
--     either. There is no `gemini-4-helium`.
--       https://ai.google.dev/gemini-api/docs/models/gemini-helium
--       https://ai.google.dev/gemini-api/docs/models/gemini-4-hydrogen
--       https://ai.google.dev/gemini-api/docs/deprecations
--   * Thinking levels: Gemini Helium accepts `minimal`, `low`, `medium`, `high`
--     and `xhigh`; Gemini Hydrogen accepts the same less `minimal`, which it
--     rejects with an error. Neither has `max`, `off` or `none`.
--       https://ai.google.dev/gemini-api/docs/thinking
--
-- So Helium lists `minimal, low, medium, high, xhigh` and Hydrogen lists
-- `low, medium, high, xhigh`. The Automatic policy is Helium Analyze
-- `minimal`, Hydrogen Analyze `low` (its lowest level) and Suggest `medium` on
-- both — the Flash rows' own policy, carried to each model's accepted levels.
-- `max`, `off` and `none` are not listed, so no path can send one; the
-- table's CHECKs require every Automatic level to be a listed one.
--
-- ## Sort order
--
-- 80 and 90 — after every live row and before the two retired Claude 5.5 rows
-- at 150 and 160, with no renumbering. Neither row is selectable, so their
-- positions cannot change the list any user sees.
--
-- Durable decisions: C33, C34 (the system default, unchanged by this file),
-- C39, C41, C43, C59, C62, C63.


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
  -- the same wire model under a different id is refused by name — and so is
  -- `gemini-4-helium`, a model id Google does not publish. First, so this is
  -- the message an operator sees rather than a row count.
  SELECT count(*) INTO v_count
  FROM public.ai_model_catalog
  WHERE id IN ('google/gemini-helium', 'google/gemini-4-hydrogen', 'google/gemini-4-helium')
     OR (provider, provider_model) IN (('google', 'gemini-helium'),
                                       ('google', 'gemini-4-hydrogen'),
                                       ('google', 'gemini-4-helium'));
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: % row(s) for Gemini Helium or Gemini Hydrogen already exist; refusing to overwrite an unreviewed row', v_count;
  END IF;

  -- ── The catalog is exactly the nine reviewed rows ─────────────────────────
  SELECT count(*) INTO v_count FROM public.ai_model_catalog;
  IF v_count <> 9 THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: catalog holds % row(s); expected exactly 9', v_count;
  END IF;

  -- Field by field, flags and reasoning metadata included — the state
  -- 20261224120807 left, verified read-only in Production on 2026-12-24.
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
    RAISE EXCEPTION 'gemini_model_upgrade_001a: the nine catalog rows are not in the exact reviewed pre-staging state';
  END IF;

  -- ── A new row still starts closed to manual reasoning by default ──────────
  -- The INSERT states `false` explicitly anyway; this proves the column default
  -- has not drifted, so nothing else relies on it.
  IF (SELECT pg_get_expr(d.adbin, d.adrelid)
        FROM pg_attribute a
        JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'public.ai_model_catalog'::regclass
         AND a.attname = 'reasoning_selectable') IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: reasoning_selectable no longer defaults to false';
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
      ('google/gemini-helium', 'google', 'gemini-helium', 'Gemini Helium',
       true, false, 80, ARRAY['minimal','low','medium','high','xhigh'], 'minimal', 'medium', false),
      ('google/gemini-4-hydrogen', 'google', 'gemini-4-hydrogen', 'Gemini Hydrogen',
       true, false, 90, ARRAY['low','medium','high','xhigh'], 'low', 'medium', false);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: staging inserted % row(s); expected exactly 2', v_count;
  END IF;

  -- ── Nothing else moved ────────────────────────────────────────────────────
  SELECT md5(string_agg(t::text, '|' ORDER BY t.id)) INTO v_digest
    FROM public.ai_model_catalog t
   WHERE t.id NOT IN ('google/gemini-helium', 'google/gemini-4-hydrogen');
  IF v_digest IS DISTINCT FROM v_catalog THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: a pre-existing catalog row was written';
  END IF;
  FOR i IN 1 .. array_length(c_tables, 1) LOOP
    EXECUTE format('SELECT md5(COALESCE(string_agg(t::text, ''|'' ORDER BY t::text), '''')) FROM public.%I t',
                   c_tables[i]) INTO v_digest;
    IF v_digest IS DISTINCT FROM v_before[i] THEN
      RAISE EXCEPTION 'gemini_model_upgrade_001a: public.% changed while staging the rows', c_tables[i];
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
                                   'anthropic/claude-sonnet-5-6', 'anthropic/claude-opus-5-6',
                                   'openai/gpt-6.2-sol'];
  v_count INTEGER;
BEGIN
  -- ── Eleven rows: the live seven, the two staged, the two retired ──────────
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog)
     IS DISTINCT FROM (c_live || ARRAY['google/gemini-helium', 'google/gemini-4-hydrogen',
                                       'anthropic/claude-sonnet-5-5', 'anthropic/claude-opus-5-5']::TEXT[]) THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: the catalog is not the seven live rows, the two staged ones, then the two retired ones';
  END IF;

  -- ── The staged rows are EXACTLY as specified, flags included ──────────────
  SELECT count(*) INTO v_count
  FROM public.ai_model_catalog
  WHERE (id, provider, provider_model, display_name, enabled, selectable, sort_order,
         reasoning_levels, auto_analyze_reasoning_level, auto_suggest_reasoning_level,
         reasoning_selectable) IN (
    ('google/gemini-helium', 'google', 'gemini-helium', 'Gemini Helium',
     true, false, 80, ARRAY['minimal','low','medium','high','xhigh'], 'minimal', 'medium', false),
    ('google/gemini-4-hydrogen', 'google', 'gemini-4-hydrogen', 'Gemini Hydrogen',
     true, false, 90, ARRAY['low','medium','high','xhigh'], 'low', 'medium', false)
  );
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: the staged rows are not exactly as specified';
  END IF;

  -- ── What a user can choose is exactly what it was ─────────────────────────
  -- Both lists in render order: Settings offers `enabled AND selectable`, and
  -- `reasoning_selectable` opens the manual-reasoning control.
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE enabled AND selectable) IS DISTINCT FROM c_live THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: the user-selectable models are not exactly the seven live ones in order';
  END IF;
  IF (SELECT array_agg(id ORDER BY sort_order, id) FROM public.ai_model_catalog
       WHERE reasoning_selectable) IS DISTINCT FROM c_live THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: manual reasoning is not open on exactly the seven live models';
  END IF;

  -- ── Nobody points at either staged model ──────────────────────────────────
  SELECT count(*) INTO v_count
  FROM public.user_ai_preferences
  WHERE preferred_model_id IN ('google/gemini-helium', 'google/gemini-4-hydrogen');
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: % preference row(s) point at a staged model', v_count;
  END IF;

  -- ── No client can write around the two gates ──────────────────────────────
  -- `selectable = false` protects nothing if a client could write the catalog
  -- or a preference row directly, so both tables are checked here.
  IF has_table_privilege('anon', 'public.ai_model_catalog',
                         'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: anon holds a privilege on the catalog';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.ai_model_catalog', 'SELECT') THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: authenticated cannot read the catalog';
  END IF;
  IF has_table_privilege('authenticated', 'public.ai_model_catalog', 'INSERT, UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: authenticated can write the catalog directly';
  END IF;
  IF has_table_privilege('anon', 'public.user_ai_preferences', 'INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('authenticated', 'public.user_ai_preferences', 'INSERT, UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'gemini_model_upgrade_001a: a client role can write saved preferences directly';
  END IF;
END
$verify$;
