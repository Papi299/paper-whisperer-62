-- PAPERLUME-AI-RESEARCH-ASSISTANT-001B suite 041 (C65): what
-- public.search_library_structured finds, counts and refuses.
--
--   1. terms: spelling variants, word boundaries, acronyms, punctuation that is
--      a wildcard elsewhere, Hebrew and mixed text; terms with nothing to look for;
--   2. where a topic is looked for, and where never: journal, authors, notes;
--   3. and between concepts, or within one, exclusions;
--   4. limits: years, study design (each of PubMed's official types), indexed
--      age, notes, authors, journals, assigned types, Projects, Tags, and
--      keywords exactly as filter_papers_by_keywords reads them;
--   5. scope: a selection, an empty selection, narrowing a search;
--   6. the numbers: exact totals, counts with one part relaxed, partitions that
--      do not overlap, missing metadata, facets, and papers with many links
--      counted once;
--   7. the ranking and its tie-breakers;
--   8. paging and the ordered list over more than a thousand matches;
--   9. every bound at its last accepted and first refused value, malformed
--      requests, and errors that quote nothing.
--
-- Suite 040 owns access and isolation between accounts.
--
-- Deterministic UUIDs; explicit fixtures; no TODO/SKIP; no remote calls; no
-- Production data; no real credentials. Everything is undone by the ROLLBACK.

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path TO extensions, public, pg_temp;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- Concepts in short form: 'a | b' is one concept with two terms. A leading '!'
-- excludes the concept, '=' marks an acronym, '~' a related term.
CREATE FUNCTION pg_temp.concepts(VARIADIC p text[]) RETURNS jsonb LANGUAGE sql AS $hlp$
  SELECT coalesce(jsonb_agg(jsonb_build_object('ref', 'c' || c.n, 'role', CASE WHEN c.t LIKE '!%' THEN 'exclude' ELSE 'require' END, 'alternatives', (
           SELECT jsonb_agg(jsonb_build_object('ref', 'a' || (c.n * 100 + a.n), 'text', regexp_replace(btrim(a.t), '^[=~]', ''),
                            'match', CASE WHEN btrim(a.t) LIKE '=%' THEN 'acronym' ELSE 'words' END,
                            'relation', CASE WHEN btrim(a.t) LIKE '~%' THEN 'related' WHEN a.n = 1 THEN 'literal' ELSE 'synonym' END) ORDER BY a.n)
             FROM regexp_split_to_table(regexp_replace(c.t, '^!', ''), '\|') WITH ORDINALITY AS a(t, n))) ORDER BY c.n), '[]')
    FROM unnest(p) WITH ORDINALITY AS c(t, n)
$hlp$;
CREATE FUNCTION pg_temp.request(p_concepts jsonb DEFAULT '[]', p_limits jsonb DEFAULT '{}', p_change jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $hlp$
  SELECT jsonb_build_object('version', 1, 'scope', '{"kind": "library"}'::jsonb, 'concepts', p_concepts, 'limits', p_limits,
                            'page', '{"limit": 100, "offset": 0}'::jsonb, 'include', '{"facets": false, "ordered_ids": 0}'::jsonb) || p_change
$hlp$;
-- Ask as the tester. An error comes back as {"error": "SQLSTATE message (detail)"}.
CREATE FUNCTION pg_temp.ask(p_request jsonb) RETURNS jsonb LANGUAGE plpgsql AS $hlp$
DECLARE v jsonb; v_state text; v_message text; v_detail text;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"41000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  BEGIN
    v := public.search_library_structured(p_request);
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    v := jsonb_build_object('error', format('%s %s (%s)', v_state, v_message, v_detail));
  END;
  RESET ROLE;
  RETURN v;
END $hlp$;
CREATE TEMP TABLE keys (key text PRIMARY KEY, id uuid NOT NULL);
-- The keys of the papers found, in ranking order, or whatever came instead.
CREATE FUNCTION pg_temp.found(p_request jsonb) RETURNS text LANGUAGE sql AS $hlp$
  SELECT CASE WHEN a ->> 'status' = 'ok' THEN (SELECT coalesce(string_agg(k.key, ' ' ORDER BY p.n), '') FROM jsonb_array_elements(a -> 'papers') WITH ORDINALITY AS p(v, n) JOIN keys k ON k.id = (p.v ->> 'id')::uuid)
              ELSE a::text END
    FROM pg_temp.ask(p_request) AS a
$hlp$;
-- The same, sorted by key: for questions about the set, not about the order.
CREATE FUNCTION pg_temp.found_set(p_request jsonb) RETURNS text LANGUAGE sql AS $hlp$
  SELECT coalesce(string_agg(k, ' ' ORDER BY k COLLATE "C"), '') FROM regexp_split_to_table(pg_temp.found(p_request), ' ') AS k
$hlp$;

INSERT INTO auth.users (id, email) VALUES ('41000000-0000-0000-0000-0000000000a1', 'search-tester@paperlume.test');
INSERT INTO public.assistant_pilot_members (user_id) VALUES ('41000000-0000-0000-0000-0000000000a1');

SELECT plan(274);

-- ══ 1. Terms ════════════════════════════════════════════════════════════════
-- Each text is the title of one paper. A term must find exactly the texts in
-- `finds` among those in `finds` and `passes`.
CREATE TEMP TABLE terms (n int GENERATED ALWAYS AS IDENTITY, term text, finds text[], passes text[]);
INSERT INTO terms (term, finds, passes) VALUES
  ('GLP-1',    ARRAY['GLP-1 agonists', 'GLP 1 agonists', 'GLP1 agonists', 'glp-1 signalling', 'GLP–1 with an en dash', 'GLP' || chr(8209) || '1 with a non-breaking hyphen', 'the (GLP-1) axis', 'GLP-1s compared'],
               ARRAY['GLP-1RA therapy', 'GLP-10 analogue', 'XGLP-1 reporter', 'GLP-2 agonists', 'GLP and 1 more', 'GLP-1S subunit']),
  ('GLP 1',    ARRAY['GLP-1 agonists', 'GLP 1 agonists', 'GLP1 agonists'], ARRAY['GLP-1RA therapy']),
  ('GLP1',     ARRAY['GLP-1 agonists', 'GLP 1 agonists', 'GLP1 agonists'], ARRAY['GLP-1RA therapy']),
  ('GLP-1RA',  ARRAY['GLP-1RA therapy', 'GLP-1 RA therapy', 'GLP1RA therapy', 'GLP-1RAs compared'], ARRAY['GLP-1 agonists', 'GLP-1R agonism']),
  ('ＧＬＰ－１', ARRAY['GLP-1 agonists'], ARRAY['GLP-2 agonists']),
  ('semaglutide', ARRAY['Oral SEMAGLUTIDE', 'semaglutide-treated mice'], ARRAY['Liraglutide', 'semaglutidelike peptide']),
  ('food intake', ARRAY['Food intake in rats', 'food-intake control', 'FOOD   intakes', 'Food' || chr(160) || 'intake', 'Food' || chr(8201) || 'intake', 'Food' || chr(12288) || 'intake', 'ʼFood intakeʼ', 'ʹFood intakeʹ'], ARRAY['intake of food', 'seafood intake', 'food and intake', 'Foods intake']),
  ('5-HT2C',   ARRAY['5-HT2C receptors', '5HT2C receptors', '5-HT 2C receptors'], ARRAY['5-HT2A receptors', '15-HT2C']),
  -- Older abstracts in PubMed write a lowered or raised part in brackets.
  ('5-HT2C receptor', ARRAY['5-HT2C receptors', '5-HT(2C) receptors'], ARRAY['5-HT(2A) receptors', '5-HT2A receptors']),
  ('5-HT(2C) receptor', ARRAY['5-HT2C receptors', '5-HT(2C) receptors'], ARRAY['5-HT(2A) receptors', '5-HT2A receptors']),
  ('PYY3-36',  ARRAY['PYY3-36 infusion', 'PYY(3-36) infusion', 'PYY 3–36 infusion', 'PYY (3-36) infusion', 'PYY[3-36] infusion'], ARRAY['PYY(1-36) infusion', 'PYY infusion']),
  ('[18F]FDG', ARRAY['18F-FDG uptake', '[18F]FDG uptake', '(18)F-FDG uptake'], ARRAY['FDG uptake']),
  ('CD4+ T cells | CD4(+) T cells | K(+) channels', ARRAY['CD4(+) T cells', 'CD4[+] T cells', 'CD4+ T cells', 'K(+) channels', 'K+ channels'], ARRAY['CD4 and T cells', 'CD4+ / T cells', 'K(+)-dependent channels']),
  -- A bracket behind a blank holds something else, a duration, a count or a remark, unless two parts that stand together follow.
  ('phase 3 | IL-1a', ARRAY['A phase 3 trial', 'Phase(3) data', 'IL-1(a) fell'], ARRAY['A phase (3 months)', 'IL-1 (a cytokine)']),
  ('vitamin D3 trials | phase 3 trials', ARRAY['Vitamin D3 trials', 'Vitamin D(3) trials', 'Phase 3 trials'], ARRAY['Vitamin D (3 trials)', 'Phase (3 trials)']),
  ('PNPLA3 I148M | 5-HT2C | 25-OH-D', ARRAY['PNPLA3 (I148M)', '5-HT (2C) receptors', 'Serum 25 (OH) D'], ARRAY['PNPLA3 (148M)', '5-HT, 2C', '5-HT (2A) receptors']),
  ('neuropeptide Y 3-36', ARRAY['Neuropeptide Y (3-36)', 'Neuropeptide Y 3-36', 'Neuropeptide Y3-36'], ARRAY['Neuropeptide Y (13-36)', 'Neuropeptide Y, 3-36']),
  -- What the term itself has there is always accepted, so a term copied from a paper finds it.
  ('glucagon-like peptide-1 (GLP-1)', ARRAY['Glucagon-like peptide-1 (GLP-1)', 'Glucagon-like peptide 1 [GLP-1]'], ARRAY['Glucagon-like peptide-1', 'Glucagon-like peptide-1, GLP-1']),
  ('25(OH)D',  ARRAY['Serum 25(OH)D', 'Serum 25 (OH) D', 'Serum 25-OH-D'], ARRAY['Vitamin D at 25', 'Serum 25, OH, D']),
  ('vitamin D(3) | =CYP3 [A]', ARRAY['Vitamin D (3)', 'Vitamin D3', 'CYP3 (A)', 'CYP3A'], ARRAY['Vitamin D, 3 times', 'CYP3 As a Target']),
  ('BMI (>= 30)', ARRAY['BMI (>= 30)', 'BMI >= 30', 'BMI 30'], ARRAY['BMI -- <=> 30', 'BMI of 30']),
  ('SGLT(2)is | GLP-(1)s', ARRAY['SGLT(2)is', 'GLP-(1)s'], ARRAY['SGLT2i', 'GLP-1']),
  -- People type an x for the multiplication sign, which needs no blanks.
  ('G×E | gene x environment | sex X age', ARRAY['G×E', 'G × E', 'GxE', 'Gene×environment', 'Gene × environment', 'Sex×age'], ARRAY['Gene environment', 'Gene-environment', 'Se××age']),
  ('S × T | A×A | A×N', ARRAY['S × T interaction', 'SxT interaction', 'A x A mice', 'An A × N design'], ARRAY['S and T cells', 'S T interaction', 'An apple']),
  ('4x4 min',  ARRAY['4 × 4 min', '4×4 min', '4 x 4 min', '4X4 min'], ARRAY['4 by 4 min', '4 4 min']),
  ('4 × 4 min | 2×2×2×2×2×2 | 10 × (3-5)', ARRAY['4 × 4 min', '4×4 min', '4 x 4 min', '4X4 min', 'A 2 × 2 × 2 × 2 × 2 × 2 trial', 'Sets of 10×3-5'], ARRAY['4 by 4 min', '4 4 min', '10 3-5']),
  -- At either end of a term an x keeps its blank, and the sign says nothing.
  ('Gen X | X chromosome | ×10⁶ cells | magnification 100×', ARRAY['Gen X adults', 'The X chromosome', '2×10⁶ cells', 'Magnification 100-fold'], ARRAY['GenX in drinking water', 'An Xchromosome', '2×10⁵ cells']),
  ('omega-3',  ARRAY['omega-3 fatty acids', 'Omega 3 index', 'omega-3s and mood'], ARRAY['omega-6 fatty acids', 'omega-31', 'omega-6s and mood']),
  ('SGLT2',    ARRAY['An SGLT2 inhibitor', 'SGLT-2 inhibitors', 'SGLT2s in practice'], ARRAY['SGLT1', 'SGLT2i']),
  ('diet',     ARRAY['A diet', 'Two diets'], ARRAY['Dietary fibre', 'Diethyl ether']),
  ('biopsies', ARRAY['One biopsy', 'Liver biopsies', 'Two biopsys, misspelt'], ARRAY['Biopsychosocial']),
  ('biopsy',   ARRAY['One biopsy', 'Liver Biopsies'], ARRAY['Biopsied tissue']),
  -- Only a word that ends like these takes -es: a rat has nothing to do with rates.
  ('rat',      ARRAY['A rat model', 'Two rats'], ARRAY['Obesity rates', 'A rate']),
  ('reflex | waltz | match | rash | hero | Gefäß', ARRAY['Two reflexes', 'Two waltzes', 'Two matches', 'Two rashes', 'Two heroes', 'Two Gefäßes'], ARRAY['Heroin']),
  ('reflexes | waltzes | matches | rashes | heroes | Gefäßes', ARRAY['A reflex', 'A waltz', 'A match', 'A rash', 'A hero', 'A Gefäß'], ARRAY['Heroin']),
  ('stress',   ARRAY['Stress', 'Stresses at work'], ARRAY['Stressor']),
  ('diseases', ARRAY['Liver disease', 'Liver diseases'], ARRAY['A diseased liver']),
  ('disease',  ARRAY['Liver disease', 'Liver diseases'], ARRAY['A diseased liver']),
  ('calories', ARRAY['A calorie', 'Two calories'], ARRAY['Caloric restriction']),
  ('meta-analyses', ARRAY['A meta-analysis', 'Two meta-analyses'], ARRAY['Meta-analysts']),
  ('meta-analysis', ARRAY['A meta-analysis', 'Two meta-analyses'], ARRAY['Meta-analytic methods']),
  ('uses',     ARRAY['One use', 'Many uses'], ARRAY['Among us']),
  -- Nor do short words lose the e that is their own.
  ('cases | doses | aches', ARRAY['One case', 'One dose', 'One ache'], ARRAY['Cas proteins', 'A DOS attack', 'ACh release']),
  ('gases | buses', ARRAY['One gas', 'One bus'], ARRAY['GA at birth', 'BU per litre']),
  -- No ending makes a common word, and none is taken away to leave one. Capitals and a hyphen before it show that it is none.
  ('vitamin A | type I | HA | factor V | 400 m', ARRAY['Vitamin A in milk', 'Type I collagen', 'HA fillers', 'Factor V Leiden', 'A 400-m run'], ARRAY['Vitamin as a drug', 'The type is known', 'It has begun', 'One factor vs two', '400 ms later']),
  ('=SGLT2i',  ARRAY['SGLT2i in heart failure', 'SGLT2is in heart failure'], ARRAY['SGLT2 is a protein', 'SGLT2Is in heart failure']),
  ('SGLT2is',  ARRAY['SGLT2i in heart failure', 'SGLT2is in heart failure', 'SGLT2 i in heart failure', 'SGLT2Is in heart failure'], ARRAY['SGLT2 is a protein', 'SGLT2 in the kidney']),
  ('SGLT2 is', ARRAY['SGLT2 is a protein'], ARRAY['SGLT2i in heart failure']),
  ('=GLP-1A',  ARRAY['One GLP-1A', 'Two GLP-1As'], ARRAY['GLP-1 As a Signal']),
  ('=HLA-A',   ARRAY['HLA-A alleles'], ARRAY['HLA As a Marker']),
  ('=HA | =ORs', ARRAY['HA fillers', 'HAs compared', 'ORs above 2', 'An OR of 2'], ARRAY['It has begun', 'Diet or exercise']),
  ('cut-offs | push-ups', ARRAY['A cut-off', 'A push-up'], ARRAY['A cut', 'Pushing up']),
  ('cans | ORs | theses', ARRAY['Beverage cans', 'ORs above 2', 'Doctoral theses'], ARRAY['It can help', 'Diet or exercise', 'Diet and these outcomes']),
  ('thesis',   ARRAY['A thesis', 'Doctoral theses'], ARRAY['Diet and these outcomes']),
  -- An s that is no plural stays, and capitals tell AIDS from aids and SSRIs from ssris.
  ('AIDS',     ARRAY['AIDS and food', 'aids in lower case'], ARRAY['An aid to memory']),
  ('MetS',     ARRAY['MetS in adults'], ARRAY['Adults who met twice']),
  ('QALY',     ARRAY['One QALY', 'Two QALYs'], ARRAY['One quality']),
  ('=SGLT2 inhibitors | =ACEis', ARRAY['An SGLT2 inhibitor', 'SGLT2 inhibitors', 'One ACEi', 'Two ACEis'], ARRAY['SGLT2 inhibition', 'sglt2 inhibitors', 'ACE and more']),
  ('SES',      ARRAY['Low SES'], ARRAY['A SE of 2', 'SIS']),
  ('SSRIs',    ARRAY['One SSRI', 'Two SSRIs', 'SSRIS IN TEENAGERS'], ARRAY['SSRES']),
  ('=SSRIs',   ARRAY['One SSRI', 'Two SSRIs'], ARRAY['ssris in lower case', 'SSRIS']),
  ('CAs',      ARRAY['CA and CAs'], ARRAY['Two cases']),
  ('Ms',       ARRAY['MS and mood'], ARRAY['Protein M']),
  ('icus',     ARRAY['One ICU', 'Two ICUs'], ARRAY['ICUX']),
  -- A small s after a number or a last part of one or two letters, on either side.
  ('GLP-1s',   ARRAY['GLP-1 agonists', 'GLP1 agonists', 'GLP-1s compared', 'GLP-1S subunit'], ARRAY['GLP-2 agonists', 'GLP-1RA therapy', 'The GLP-1st dose', 'GLP (1 pmol/kg/min)']),
  ('=GLP-1s',  ARRAY['GLP-1 agonists', 'GLP-1s compared'], ARRAY['glp-1 signalling', 'GLP-1S subunit']),
  ('GLP-1S',   ARRAY['GLP-1S subunit', 'GLP-1s compared'], ARRAY['GLP-1 agonists']),
  ('GLP-1R',   ARRAY['GLP-1R agonism', 'Two GLP-1Rs'], ARRAY['GLP-1RA therapy', 'GLP-1RS']),
  ('30s',      ARRAY['Women in their 30s'], ARRAY['Aged 30']),
  ('10 x 30 s', ARRAY['Sprints of 10 x 30 s', 'Sprints of 10 x 30s'], ARRAY['Walks of 10 x 30 min']),
  ('early RA', ARRAY['Early RA', 'Early RAs'], ARRAY['Early RAS']),
  ('ED',       ARRAY['ED visits', 'EDs in teenagers', 'ed in lower case'], ARRAY['EDS in adults', 'Red meat']),
  ('purée',    ARRAY['A purée', 'Two purées'], ARRAY['Puree', 'A puréed meal']),
  ('utis',     ARRAY['One UTI', 'Two UTIs'], ARRAY['UTX']),
  ('gas',      ARRAY['Gas exchange', 'Two gases'], ARRAY['GA at birth']),
  ('bias',     ARRAY['Attentional bias', 'Many biases'], ARRAY['BIA compared']),
  ('news',     ARRAY['Food in the news'], ARRAY['A new diet']),
  ('iris | lens | caries', ARRAY['An iris', 'Two irises', 'Two lenses', 'Dental caries'], ARRAY['IRI in rats', 'LEN and food', 'Cary in winter']),
  ('mice',     ARRAY['Two mice'], ARRAY['A mouse']),
  -- Five signs for one apostrophe. The last, U+02BC, is a letter to Unicode.
  ('Alzheimer''s disease', ARRAY['Alzheimer''s disease', 'Alzheimer’s disease', 'Alzheimer´s disease', 'Alzheimer`s disease', 'Alzheimerʼs disease', 'Alzheimers disease'], ARRAY['Alzheimer disease']),
  ('Alzheimer´s disease',  ARRAY['Alzheimer''s disease', 'Alzheimer’s disease', 'Alzheimer´s disease', 'Alzheimer`s disease', 'Alzheimerʼs disease', 'Alzheimers disease'], ARRAY['Alzheimer disease']),
  ('Alzheimerʼs disease',  ARRAY['Alzheimer''s disease', 'Alzheimer’s disease', 'Alzheimer´s disease', 'Alzheimer`s disease', 'Alzheimerʼs disease', 'Alzheimers disease'], ARRAY['Alzheimer disease']),
  ('patients, adult', ARRAY['Patients, adult', 'Patientsʼ, adult', 'Patients (ʹadultʹ)'], ARRAY['Patients and adult', 'Patients ... adult']),
  ('patients', ARRAY['Patients'' views', 'Patientsʼ views', 'A patientʼs view', 'A PATIENTʼS VIEW'], ARRAY['Inpatientsʼ views', 'An outpatientʼs view']),
  ('Sjögren',  ARRAY['SJÖGREN syndrome'], ARRAY['Sjogren syndrome']),
  ('ΝΟΣΟΣ',    ARRAY['ΝΟΣΟΣ', 'νοσος'], ARRAY['νοσου']),
  ('Straße',   ARRAY['Straße', 'STRAẞE'], ARRAY['Strasse']),
  ('GEFÄẞ',    ARRAY['A Gefäß', 'A GEFÄẞ', 'Two Gefäßes'], ARRAY['Gefasst']),
  -- A raised or lowered digit is the digit, the micro sign is mu, and a trademark sign is no letter.
  ('VO₂max',   ARRAY['VO₂max in runners', 'VO2max in runners', 'VO2 max in runners'], ARRAY['VO max', 'VO₂', 'VO₃max']),
  ('VO[2]max', ARRAY['VO₂max in runners', 'VO2max in runners', 'VO(2)max in runners'], ARRAY['VO max', 'VO₃max']),
  ('HbA1c',    ARRAY['HbA1c fell', 'HbA₁c fell'], ARRAY['HbA fell', 'HbA₁₂c fell']),
  ('kg/m2',    ARRAY['28 kg/m2', '28 kg/m²', '28 kg⁄m²'], ARRAY['28 kg', '28 kg/m³']),
  ('kg-1',     ARRAY['5 mL kg-1', '5 mL kg−1', '5 mL kg⁻¹'], ARRAY['5 mL kg', '5 mL kg⁻²']),
  ('HbA',      ARRAY['HbA fell'], ARRAY['HbA₁c fell', 'HbA1c fell']),
  ('PM2.5',    ARRAY['PM2.5 exposure', 'PM₂.₅ exposure'], ARRAY['PM₂₅ exposure', 'PM10 exposure']),
  ('=CO₂ | =A×B', ARRAY['CO2 in a room', 'CO₂ in a room', 'An A×B design', 'An AxB design'], ARRAY['CO in a room', 'co2 in lower case', 'An AXB design']),
  (chr(181) || '-opioid receptor', ARRAY[chr(181) || '-opioid receptors', chr(956) || '-opioid receptor'], ARRAY['opioid receptor']),
  ('Ozempic™', ARRAY['Ozempic™ in practice', 'Ozempic in practice'], ARRAY['OzempicTM in practice']),
  ('Ozempic™ pen', ARRAY['Ozempic™ pen', 'Ozempic® pen', 'Ozempic pen'], ARRAY['OzempicTM pen']),
  -- A prime, a mark that cannot be seen, and any number of blanks.
  ('5' || chr(8242) || '-UTR', ARRAY['5' || chr(8242) || '-UTR', '5''-UTR', '5ʹ-UTR', '5-UTR'], ARRAY['5.UTR', '50-UTR']),
  ('5ʹ-UTR',   ARRAY['5' || chr(8242) || '-UTR', '5''-UTR', '5ʹ-UTR', '5-UTR'], ARRAY['5.UTR', '50-UTR']),
  ('=UTR | Alzheimer', ARRAY['The 3ʹUTR', 'La maladie dʼAlzheimer'], ARRAY['UTRX', 'Alzheimerlike']),
  ('insulin resistance', ARRAY['insulin' || chr(8207) || ' resistance', 'insulin' || chr(173) || '-resistance', 'insulin' || repeat(' ', 9) || 'resistance',
                                 'insulin' || chr(1564) || ' resistance', 'insulin' || chr(65112) || 'resistance', 'insulin' || chr(65123) || 'resistance', 'insulin' || chr(65293) || 'resistance'], ARRAY['insulin, resistance', 'insulinresistance']),
  ('food addiction', ARRAY['"Food" addiction', '“Food” addiction', '‘Food addiction’ scale', '«Food» addiction', '‹Food› addiction', '„Food‟ addiction', '‚Food‛ addiction', '`Food´ addiction', 'Food`addiction'],
                     ARRAY['food, addiction', 'food (addiction)']),
  -- Four slashes, two long dashes, a triple prime, wide quotation marks, and the letters for a prime and an apostrophe.
  ('sleep loss', ARRAY(SELECT 'sleep' || chr(s) || 'loss' FROM unnest(ARRAY[47, 8260, 8725, 65295, 11834, 11835, 8244, 65282, 65287, 697, 700]) s), ARRAY['sleep,loss', 'sleeploss']),
  -- A slash in the term does not let two words run together; a hyphen does.
  ('insulin/glucagon', ARRAY['Insulin/glucagon ratio', 'Insulin-glucagon ratio', 'Insulin glucagon ratio'], ARRAY['Insulinglucagon ratio']),
  ('insulin⁄glucagon ∕ ratio', ARRAY['Insulin/glucagon ratio', 'Insulin-glucagon ratio', 'Insulin glucagon ratio'], ARRAY['Insulinglucagon ratio', 'Insulin glucagonratio']),
  -- Other punctuation, or any sign between two numbers, stands for one to three signs.
  ('Diabetes Mellitus, Type 2', ARRAY['Diabetes Mellitus, Type 2', 'Diabetes Mellitus Type 2', 'Diabetes Mellitus - Type 2'], ARRAY['Diabetes Mellitus -- Type 2', 'Diabetes Mellitus or Type 2']),
  ('2-5',      ARRAY['Aged 2-5', 'Aged 2–5', 'Aged 2.5'], ARRAY['Aged 25', 'Aged 2 to 5']),
  ('=AN',      ARRAY['AN patients', 'Patients with (AN)'], ARRAY['An approach', 'an approach', 'ANOVA']),
  ('=RCT',     ARRAY['An RCT', 'Three RCTs'], ARRAY['rct in lower case', 'RCTX', 'RCTS']),
  ('=T2D | =T-2D', ARRAY['T2D and appetite', 'T2D-associated'], ARRAY['t2d in lower case', 'T2DM', '3 T (2D images)']),
  -- Signs that are wildcards or operators in LIKE, in regular expressions or in full-text queries.
  ('sema%',        ARRAY['sema'], ARRAY['semaglutide-treated mice', 'Oral SEMAGLUTIDE']),
  ('sema.*tide',   ARRAY['sema - tide'], ARRAY['semaglutide-treated mice']),
  ('p_value',      ARRAY['The p_value', 'A p-value', 'a p value'], ARRAY['pxvalue', 'pvalue']),
  ('(semaglutide', ARRAY['Oral SEMAGLUTIDE'], ARRAY['Liraglutide']),
  ('<GLP-1>',      ARRAY['GLP-1 agonists'], ARRAY['GLP-2 agonists']),
  ('a1 b2 c3 d4 e5', ARRAY['A1 B2 C3 D4 E5'], ARRAY['A1 B2 C3 D4']),   -- ten parts, the most a term may have
  ('obesity & hunger', ARRAY['Obesity & hunger'], ARRAY['Obesity', 'hunger & obesity']),
  ('\m[a-z]+\M', ARRAY['m a-z m'], ARRAY['Oral SEMAGLUTIDE', 'Obesity']),
  -- Hebrew and mixed text. A prefix letter makes another word.
  ('תיאבון',   ARRAY['ויסות תיאבון ושובע', 'תיאבון־יתר'], ARRAY['התיאבון', 'Appetite']),
  ('ד"ש לחולים', ARRAY['ד״ש לחולים', 'ד"ש לחולים'], ARRAY['ד ולחולים']),
  ('GLP-1 והשמנה', ARRAY['טיפול ב-GLP-1 והשמנה'], ARRAY['השמנה ו-GLP-1', 'GLP-1 agonists']);
INSERT INTO public.papers (user_id, title)
SELECT DISTINCT '41000000-0000-0000-0000-0000000000a1'::uuid, t FROM terms, unnest(finds || passes) AS t;

SELECT is(
  (SELECT coalesce(array_agg(p.v ->> 'title' ORDER BY p.v ->> 'title' COLLATE "C"), '{}')
     FROM jsonb_array_elements(pg_temp.ask(pg_temp.request(pg_temp.concepts(t.term), '{}', jsonb_build_object('scope', jsonb_build_object('kind', 'selection', 'paper_ids',
            (SELECT jsonb_agg(x.id) FROM public.papers x WHERE x.user_id = '41000000-0000-0000-0000-0000000000a1' AND x.title = ANY (t.finds || t.passes)))))) -> 'papers') AS p(v)),
  ARRAY(SELECT f FROM unnest(t.finds) f ORDER BY f COLLATE "C"),
  'term "' || t.term || '" finds exactly its own spellings')
FROM terms t ORDER BY t.n;

-- A term with nothing left to look for stops the search and is named. SAM-e would
-- find every "same". The last one is over-long: each of its signs stands for six
-- letters.
SELECT is(pg_temp.ask(pg_temp.request(pg_temp.concepts('semaglutide', 'obesity | ' || bad)))::text,
  '{"terms": ["a202"], "status": "unsearchable_terms", "version": 1}', 'nothing to look for in "' || bad || '": the term is named and nothing is searched')
FROM unnest(ARRAY['%%%', 'x', 'of the', 'at ×', 'SAM-e', '=an', '=Hb', '=25', 'a1 b2 c3 d4 e5 f', repeat('㌖', 14)]) WITH ORDINALITY AS b(bad, n) ORDER BY n;

DELETE FROM public.papers WHERE user_id = '41000000-0000-0000-0000-0000000000a1';

-- ══ 2. Where a topic is looked for ══════════════════════════════════════════
CREATE FUNCTION pg_temp.paper(p_key text, p_more jsonb DEFAULT '{}') RETURNS void LANGUAGE sql AS $hlp$
  WITH new AS (
    INSERT INTO public.papers (user_id, title, abstract, year, journal, authors, keywords, mesh_terms, substances, study_type, raw_study_type, raw_publication_types, pmid, notes, tldr)
    SELECT '41000000-0000-0000-0000-0000000000a1', coalesce(p_more ->> 'title', 'Untitled ' || p_key), p_more ->> 'abstract', (p_more ->> 'year')::int, p_more ->> 'journal',
           p_more -> 'authors', p_more -> 'keywords', p_more -> 'mesh', p_more -> 'substances', p_more ->> 'assigned', p_more ->> 'raw', p_more -> 'types', p_more ->> 'pmid', p_more ->> 'notes', p_more ->> 'tldr'
    RETURNING id)
  INSERT INTO keys SELECT p_key, id FROM new
$hlp$;
CREATE FUNCTION pg_temp.clear() RETURNS void LANGUAGE sql AS $hlp$
  DELETE FROM public.papers WHERE user_id = '41000000-0000-0000-0000-0000000000a1'; DELETE FROM keys
$hlp$;

SELECT pg_temp.paper(key, more::jsonb) FROM (VALUES
  ('title',      '{"title": "Obesity in adults"}'),
  ('abstract',   '{"abstract": "A study of obesity."}'),
  ('keywords',   '{"keywords": ["Weight", "obesity"]}'),
  ('mesh',       '{"mesh": ["Humans", "Obesity/metabolism"]}'),
  ('substances', '{"substances": ["Anti-Obesity Agents"]}'),
  ('journal',    '{"journal": "Obesity"}'),
  ('authors',    '{"authors": ["Obesity Study Group"]}'),
  ('notes',      '{"notes": "Obesity: read again"}'),
  ('tldr',       '{"tldr": "Obesity in one line."}'),
  ('assigned',   '{"assigned": "Obesity cohort", "raw": "Obesity registry", "types": ["Obesity"]}'),
  ('apart',      '{"title": "Food", "abstract": "intake", "keywords": ["food", "intake"], "mesh": ["Food"], "substances": ["intake"]}'),
  ('escaped',    '{"keywords": ["food\tintake", "a \"quoted\" word", "back\\slash"]}'),
  ('signs',      '{"title": "Mc4r(+/-) mice"}'),
  ('signs-apart','{"title": "Mice without Mc4r", "abstract": "Mice ran.", "keywords": ["Age", "65 years"]}'),
  ('odd',        '{"keywords": "obesity as a bare string", "mesh": {"k": "v"}, "substances": 7, "authors": "Someone"}'),
  ('odd-apart',  '{"keywords": "food", "mesh": "intake"}'),
  ('nothing',    '{"keywords": null, "mesh": null, "substances": null, "authors": null}')) AS p(key, more);

SELECT is(pg_temp.found_set(pg_temp.request(pg_temp.concepts('obesity'))), 'abstract keywords mesh substances title',
  'a topic is looked for in title, abstract, keywords, headings and substances; not in the journal, the authors, a note, the TL;DR or a type');
SELECT is(
  (SELECT string_agg(k.key || '=' || (p.v ->> 'matches'), ' ' ORDER BY k.key COLLATE "C") FROM jsonb_array_elements(pg_temp.ask(pg_temp.request(pg_temp.concepts('fatness | obesity'))) -> 'papers') AS p(v) JOIN keys k ON k.id = (p.v ->> 'id')::uuid),
  'abstract={"c1": {"abstract": ["a102"]}} keywords={"c1": {"keywords": ["a102"]}} mesh={"c1": {"mesh_terms": ["a102"]}} substances={"c1": {"substances": ["a102"]}} title={"c1": {"title": ["a102"]}}',
  'each card says in which field, and through which term, the concept was found');
-- The app writes lists. Anything else in these columns, JSON null included, counts as no list at all.
SELECT is(
  (SELECT concat_ws(' ', pg_temp.found_set(pg_temp.request(pg_temp.concepts('obesity | food | null'), '{}', s.v)), 'found; of', a #>> '{constraints,0,without}', 'papers', a #>> '{constraints,0,unrecorded}', 'without authors and',
                    pg_temp.ask(pg_temp.request('[]', '{"notes": {"present": false}}', s.v)) #>> '{missing,headings}', 'without headings')
     FROM (SELECT jsonb_build_object('scope', jsonb_build_object('kind', 'selection', 'paper_ids', (SELECT jsonb_agg(id) FROM keys WHERE key IN ('odd', 'odd-apart', 'nothing'))))) AS s(v)
    CROSS JOIN LATERAL pg_temp.ask(pg_temp.request('[]', '{"authors": {"names": ["someone", "null"]}}', s.v)) a),
  ' found; of 3 papers 3 without authors and 3 without headings', 'a value that is no list is not searched and counts as missing');
SELECT is(pg_temp.found_set(pg_temp.request(pg_temp.concepts('food intake'))), 'escaped', 'a phrase never spans two fields or two keywords, and a tab inside a keyword is a blank');
SELECT is(pg_temp.found_set(pg_temp.request(pg_temp.concepts('Mc4r(+/-) mice | age (≥ 65 years)'))), 'signs', 'nor does a term that holds many signs in a row');
SELECT is(pg_temp.found_set(pg_temp.request(pg_temp.concepts('quoted word'))) || '+' || pg_temp.found_set(pg_temp.request(pg_temp.concepts('back\slash'))), 'escaped+escaped', 'quotation marks and backslashes inside a keyword are read as stored, not as JSON escapes');
SELECT is(
  (SELECT string_agg(DISTINCT f, ',' ORDER BY f) FROM jsonb_array_elements(pg_temp.ask(pg_temp.request('[]', '{"notes": {"present": true}}')) -> 'papers') AS p(v), jsonb_object_keys(p.v) AS f),
  'assigned_study_type,authors,id,indexed_age,journal,matches,recorded_types,study_design,title,year', 'a card has exactly these fields: no abstract, no note, no other metadata');
SELECT is(
  (SELECT concat_ws(' ', a ->> 'total', 'found,', a #>> '{papers,0,title}', position('read again' IN a::text)) FROM pg_temp.ask(pg_temp.request('[]', '{"notes": {"present": true}}', '{"include": {"facets": true, "ordered_ids": 500}}')) a),
  '1 found, Untitled notes 0', 'the answer that holds the paper with a note holds nothing of the note''s text');

-- ══ 3. Concepts together ════════════════════════════════════════════════════
SELECT pg_temp.clear();
SELECT pg_temp.paper(key, jsonb_build_object('title', title)) FROM (VALUES
  ('sema-app', 'Semaglutide and appetite'), ('oze-hun', 'Ozempic and hunger'), ('sema', 'Semaglutide'), ('app', 'Appetite'), ('sema-app-mice', 'Semaglutide and appetite in mice')) AS p(key, title);
SELECT is(pg_temp.found_set(pg_temp.request(pg_temp.concepts('semaglutide | ozempic', 'appetite | hunger'))), 'oze-hun sema-app sema-app-mice', 'and between concepts, or within one');
SELECT is(pg_temp.found_set(pg_temp.request(pg_temp.concepts('semaglutide | ozempic', 'appetite | hunger', '!mouse | mice'))), 'oze-hun sema-app', 'an excluded concept removes the papers that hold it');
SELECT is(pg_temp.found_set(pg_temp.request(pg_temp.concepts('!semaglutide', '!hunger'))), 'app', 'exclusions alone leave everything else');

-- ══ 4. Limits ═══════════════════════════════════════════════════════════════
SELECT pg_temp.clear();
SELECT pg_temp.paper(key, more::jsonb) FROM (VALUES
  ('rct',     '{"year": 2020, "types": ["Journal Article", "Randomized Controlled Trial"], "mesh": ["Humans", "Adult", "Middle Aged"], "authors": ["Cohen D", "van Loon L"], "journal": "Obesity", "assigned": "RCT", "notes": "x"}'),
  ('oldrct',  '{"year": 2019, "pmid": "41000001", "raw": "Journal Article, Randomized Controlled Trial", "mesh": ["Child, Preschool"], "authors": ["Ben-Cohen A"], "journal": "Obesity Reviews", "assigned": "RCT", "notes": " \n "}'),
  ('copied',  '{"year": 2021, "raw": "Randomized Controlled Trial", "assigned": "Randomized Controlled Trial", "mesh": ["Child", "Adult"], "authors": ["Cohensen P"], "journal": "Appetite"}'),
  ('cohort',  '{"year": null, "types": ["Observational Study"], "abstract": "This was not a randomized trial.", "mesh": ["Humans", "Obesity"], "journal": "International journal of obesity"}'),
  ('mention', '{"year": 2022, "types": ["Journal Article"], "abstract": "Participants were randomly assigned.", "mesh": ["Child Development", "Adolescent/physiology"], "assigned": "rct"}'),
  ('phase',   '{"year": 2023, "types": ["Clinical Trial, Phase II"], "mesh": ["Aged, 80 and over"], "journal": "American journal of physiology. Endocrinology and metabolism"}'),
  ('phaserct','{"year": 2024, "types": ["Clinical Trial, Phase III"], "abstract": "A randomised comparison.", "mesh": []}'),
  ('bare',    '{"year": 2025, "types": ["Journal Article"], "notes": "", "journal": "Obes Rev", "authors": ["William \"Bill\" Smith", "Levi\tB"]}')) AS p(key, more);

CREATE TEMP TABLE limits (n int GENERATED ALWAYS AS IDENTITY, limits jsonb, finds text, label text);
INSERT INTO limits (limits, finds, label) VALUES
  ('{"years": {"from": 2020, "to": 2022}}', 'copied mention rct', 'years include both ends and leave out a paper without a year'),
  ('{"years": {"from": 2024, "to": null}}', 'bare phaserct', 'an open end'),
  ('{"years": {"from": null, "to": 2019}}', 'oldrct', 'an open start'),
  ('{"study_design": {"designs": ["randomized_controlled_trial"], "include_unconfirmed": false}}', 'oldrct rct', 'a randomized trial is one that PubMed''s types state: not a mention, not an assigned type, not a phase'),
  ('{"study_design": {"designs": ["randomized_controlled_trial"], "include_unconfirmed": true}}', 'copied mention oldrct phaserct rct', 'unconfirmed mentions join only on request; a recorded other design never does'),
  ('{"study_design": {"designs": ["clinical_trial"], "include_unconfirmed": false}}', 'oldrct phase phaserct rct', 'clinical trials include the phases and the randomized ones'),
  ('{"study_design": {"designs": ["observational_study", "randomized_controlled_trial"], "include_unconfirmed": false}}', 'cohort oldrct rct', 'several designs are alternatives'),
  ('{"study_design": {"designs": ["case_report"], "include_unconfirmed": true}}', '', 'nothing recorded or mentioned finds nothing'),
  ('{"indexed_age": {"rule": "exclude_child_only"}}', 'bare cohort copied phase phaserct rct', 'excluding child-only studies keeps mixed and unknown ages; Child Development is not an age'),
  ('{"indexed_age": {"rule": "exclude_any_child"}}', 'bare cohort phase phaserct rct', 'excluding every child heading keeps unknown ages'),
  ('{"indexed_age": {"rule": "require_adult"}}', 'copied phase rct', 'requiring adults needs an adult heading: missing headings are no proof'),
  ('{"indexed_age": {"rule": "require_adult_only"}}', 'phase rct', 'adults only'),
  ('{"indexed_age": {"rule": "require_child"}}', 'copied mention oldrct', 'children, with a qualifier after the heading too'),
  ('{"notes": {"present": true}}', 'rct', 'a blank note is no note'),
  ('{"notes": {"present": false}}', 'bare cohort copied mention oldrct phase phaserct', 'papers without a note'),
  ('{"authors": {"names": ["cohen"]}}', 'oldrct rct', 'an author by whole name part, in any letter case'),
  ('{"authors": {"names": ["Bill Smith"]}}', 'bare', 'a quotation mark inside a name'),
  ('{"authors": {"names": ["Levi B"]}}', 'bare', 'a tab inside a name'),
  ('{"authors": {"names": ["Cohen D", "Cohensen"]}}', 'copied rct', 'several authors are alternatives'),
  ('{"journals": {"names": ["Obesity"]}}', 'cohort oldrct rct', 'a journal by the words of its name'),
  ('{"journals": {"names": ["Appetite", "Obes Rev"]}}', 'bare copied', 'an abbreviation is found only as it is stored'),
  ('{"journals": {"names": ["American Journal of Physiology Endocrinology"]}}', 'phase', 'PubMed''s full stop inside a journal''s name does not matter'),
  ('{"journals": {"names": ["American Journal of Physiology-Endocrinology"]}}', 'phase', 'nor where the name is written with a hyphen'),
  ('{"assigned_study_types": {"values": ["RCT"]}}', 'oldrct rct', 'the assigned type is compared exactly, as the dashboard does'),
  ('{"years": {"from": 2020, "to": null}, "study_design": {"designs": ["randomized_controlled_trial"], "include_unconfirmed": false}, "indexed_age": {"rule": "exclude_child_only"}}', 'rct', 'limits narrow each other');
SELECT is(pg_temp.found_set(pg_temp.request('[]', l.limits)), l.finds, 'limit: ' || l.label) FROM limits l ORDER BY l.n;

-- Projects and Tags, any, all and excluded.
INSERT INTO public.projects (id, user_id, name) SELECT ('41000000-0000-0000-0000-0000000000b' || i)::uuid, '41000000-0000-0000-0000-0000000000a1', 'Project ' || i FROM generate_series(1, 3) i;
INSERT INTO public.tags (id, user_id, name) SELECT ('41000000-0000-0000-0000-0000000000c' || i)::uuid, '41000000-0000-0000-0000-0000000000a1', 'Tag ' || i FROM generate_series(1, 3) i;
INSERT INTO public.paper_projects (paper_id, project_id) SELECT k.id, ('41000000-0000-0000-0000-0000000000b' || i)::uuid FROM (VALUES ('rct', 1), ('rct', 2), ('oldrct', 1), ('cohort', 2), ('phase', 3)) AS l(key, i) JOIN keys k USING (key);
INSERT INTO public.paper_tags (paper_id, tag_id) SELECT k.id, ('41000000-0000-0000-0000-0000000000c' || i)::uuid FROM (VALUES ('rct', 1), ('rct', 2), ('oldrct', 1), ('cohort', 2), ('phase', 3)) AS l(key, i) JOIN keys k USING (key);
SELECT is(pg_temp.found_set(pg_temp.request('[]', jsonb_build_object(kind, jsonb_build_object('match', c.match,
           'include', (SELECT coalesce(jsonb_agg('41000000-0000-0000-0000-0000000000' || letter || i), '[]') FROM unnest(c.include) i),
           'exclude', (SELECT coalesce(jsonb_agg('41000000-0000-0000-0000-0000000000' || letter || i), '[]') FROM unnest(c.exclude) i))))), c.finds, kind || ': ' || c.label)
  FROM (VALUES ('projects', 'b'), ('tags', 'c')) AS k(kind, letter)
 CROSS JOIN (VALUES
   (1, 'any', '{1,2}'::int[], '{}'::int[], 'cohort oldrct rct', 'any of two'),
   (2, 'all', '{1,2}', '{}', 'rct', 'all of two'),
   (3, 'any', '{1}', '{2}', 'oldrct', 'one without another'),
   (4, 'any', '{}', '{1,3}', 'bare cohort copied mention phaserct', 'excluded only: papers without any link stay')) AS c(n, match, include, exclude, finds, label)
 ORDER BY kind, c.n;

-- Keywords: the same papers as the dashboard's own filter, for any wording.
INSERT INTO public.synonym_pool (user_id, canonical_term, synonyms) VALUES
  ('41000000-0000-0000-0000-0000000000a1', 'Semaglutide', ARRAY['Ozempic', 'NN9535']),
  ('41000000-0000-0000-0000-0000000000a1', 'Appetite', ARRAY['Hunger', 'Appetite Regulation']);
SELECT pg_temp.paper(key, more::jsonb) FROM (VALUES
  ('k1', '{"keywords": ["semaglutide", "SEMAGLUTIDE", "Obesity"]}'), ('k2', '{"mesh": ["Appetite Regulation", "Obesity"], "substances": ["ozempic"]}'),
  ('k3', '{"keywords": ["Ozempic"]}'), ('k4', '{"mesh": ["Hunger"], "keywords": ["appetite"]}')) AS p(key, more);
CREATE FUNCTION pg_temp.dashboard_filter(p_keywords text[]) RETURNS text LANGUAGE plpgsql AS $hlp$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"41000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  SELECT string_agg(f.paper_id::text, ' ' ORDER BY f.paper_id) INTO v FROM public.filter_papers_by_keywords('41000000-0000-0000-0000-0000000000a1', p_keywords) f;
  RESET ROLE;
  RETURN coalesce(v, '');
END $hlp$;
SELECT is(
  (SELECT coalesce(string_agg(p.v ->> 'id', ' ' ORDER BY (p.v ->> 'id')::uuid), '') FROM jsonb_array_elements(pg_temp.ask(pg_temp.request('[]', jsonb_build_object('keywords', jsonb_build_object('include', to_jsonb(w.words), 'match', 'all', 'exclude', '[]'::jsonb)))) -> 'papers') AS p(v)),
  pg_temp.dashboard_filter(w.words), 'keywords ' || w.words::text || ': the same papers as filter_papers_by_keywords')
FROM (VALUES (1, ARRAY['semaglutide']), (2, ARRAY['Semaglutide', 'APPETITE']), (3, ARRAY['Ozempic']), (4, ARRAY['Hunger']), (5, ARRAY['obesity', 'appetite']), (6, ARRAY['no such keyword'])) AS w(n, words) ORDER BY w.n;
SELECT is(pg_temp.found_set(pg_temp.request('[]', '{"keywords": {"include": ["Semaglutide"], "match": "any", "exclude": []}}')), 'k1 k2', 'control: the synonym of a heading or substance counts, the synonym of a keyword does not');
SELECT is(pg_temp.found_set(pg_temp.request('[]', '{"keywords": {"include": ["ozempic", "Appetite"], "match": "any", "exclude": ["obesity"]}}')), 'k3 k4', 'keywords can be alternatives, and can be excluded');
SELECT is(pg_temp.ask(pg_temp.request('[]', '{"keywords": {"include": ["Semaglutide"], "match": "any", "exclude": []}}')) #> '{constraints,0}', '{"kind": "keywords", "alone": 2, "without": 12, "unrecorded": 2}'::jsonb,
  'two of the twelve papers have no keyword, no heading and no substance, so the limit cannot judge them');
-- Imports store the given name first, with or without a middle initial.
SELECT pg_temp.paper(key, more::jsonb) FROM (VALUES ('n1', '{"authors": ["Ola Nordmann", "Ingrid Larsen", "Ma X", "Trial (Europe)", "Study Group"]}'), ('n2', '{"authors": ["Ingrid M. Larsen", "Kate OBrien"]}'), ('n3', '{"authors": ["Bo Larsens", "Max Planck", "Max P", "DʼAngelo M"]}'),
  -- PubMed's own files put the family name first, a CSV file of PubMed gives two authors as one, and a BibTeX file breaks lines.
  ('n4', '{"authors": ["Doe J, Smith A", "Roe K; Miller B", "Poe JAM, Hill C", "ABC -- (Study Group)", "Trial (Europe) -- (Study Group)"]}'),
  ('n5', '{"authors": ["Smith, John", "Ada\n            Lee", "Li, Jun", "MA, L.", "Grant Jr., T.", "Macdonald, K.", "Kovalʹ, Olena"]}')) AS p(key, more);
SELECT is((SELECT string_agg(n || ' = ' || pg_temp.found_set(pg_temp.request('[]', jsonb_build_object('authors', jsonb_build_object('names', jsonb_build_array(n))))), '; ' ORDER BY i) FROM unnest(ARRAY['Larsen', 'Ingrid Larsen', 'M Larsen', 'O''Brien', 'Larsen I', 'Nordmann Ingrid', 'Smith A', 'J Smith', 'j. smith', 'K Miller', 'JAM Hill', 'Smith John', 'Ada Lee', 'Li Jun', 'Grant Jr T', 'Mac Donald', 'LI Jun', 'MA, L', 'Doe J, Smith A', 'Roe K; Miller B', 'ABC -- (Study Group)', 'Trial (Europe) -- (Study Group)', 'Kovalʹ, Olena', 'Angelo', 'Ma X', 'Ma X P']) WITH ORDINALITY AS v(n, i)),
  'Larsen = n1 n2; Ingrid Larsen = n1; M Larsen = n2; O''Brien = n2; Larsen I = ; Nordmann Ingrid = ; Smith A = n4; J Smith = ; j. smith = ; K Miller = ; JAM Hill = ; Smith John = n5; Ada Lee = n5; Li Jun = n5; Grant Jr T = n5; Mac Donald = ; LI Jun = n5; MA, L = n5; Doe J, Smith A = n4; Roe K; Miller B = n4; ABC -- (Study Group) = n4; Trial (Europe) -- (Study Group) = n4; Kovalʹ, Olena = n5; Angelo = n3; Ma X = n1; Ma X P = ',
  'the parts of a name are looked for side by side as they are stored, whatever sign stands between them, and never across two authors unless the name has their comma');
CREATE TEMP TABLE journals (key text, name text);
INSERT INTO journals VALUES ('n6', 'Journal of applied physiology (Bethesda, Md. : 1985)'), ('n7', 'Journal of Clinical Endocrinology {&} Metabolism'), ('n8', 'Nutrition, metabolism, and cardiovascular diseases : NMCD'), ('n9', 'F1000Research');
SELECT pg_temp.paper(key, jsonb_build_object('journal', name)) FROM journals;
SELECT is((SELECT string_agg(key || ' = ' || pg_temp.found_set(pg_temp.request('[]', jsonb_build_object('journals', jsonb_build_object('names', jsonb_build_array(name))))), '; ' ORDER BY key) FROM journals),
  'n6 = n6; n7 = n7; n8 = n8; n9 = n9', 'a journal finds itself, however many signs its name has in a row');
DELETE FROM public.papers WHERE id IN (SELECT id FROM keys WHERE key LIKE 'n_'); DELETE FROM keys WHERE key LIKE 'n_';
-- The one difference: a stored value that is no list. The app writes lists only.
SELECT pg_temp.paper('k5', '{"keywords": "semaglutide"}');
SELECT is(pg_temp.found_set(pg_temp.request('[]', '{"keywords": {"include": ["Semaglutide"], "match": "any", "exclude": []}}')), 'k1 k2', 'a keywords value that is no list is skipped');
SELECT throws_ok($$SELECT pg_temp.dashboard_filter(ARRAY['semaglutide'])$$, '22023', NULL, 'control: filter_papers_by_keywords fails on it');
DELETE FROM public.papers WHERE id = (SELECT id FROM keys WHERE key = 'k5');

-- ══ 5. Scope ════════════════════════════════════════════════════════════════
CREATE FUNCTION pg_temp.selection(VARIADIC p_keys text[]) RETURNS jsonb LANGUAGE sql AS $hlp$
  SELECT jsonb_build_object('scope', jsonb_build_object('kind', 'selection', 'paper_ids', (SELECT coalesce(jsonb_agg(id), '[]') FROM keys WHERE key = ANY (p_keys))))
$hlp$;
SELECT is(pg_temp.found_set(pg_temp.request('[]', '{}', pg_temp.selection('rct', 'cohort'))), 'cohort rct', 'a selection alone returns the selected papers');
SELECT is(pg_temp.ask(pg_temp.request('[]', '{}', '{"scope": {"kind": "selection", "paper_ids": []}}')) - 'missing' - 'page',
  '{"version": 1, "status": "ok", "scope": {"kind": "selection", "papers": 0}, "total": 0, "constraints": [], "study_design": null, "indexed_age": null, "papers": [], "ordered_ids": null, "facets": null}'::jsonb,
  'an empty selection finds nothing: it never becomes the whole library');
SELECT is(pg_temp.found_set(pg_temp.request('[]', '{"years": {"from": 2020, "to": null}}', pg_temp.selection('rct', 'oldrct', 'cohort'))), 'rct', 'limits apply within a selection');
SELECT is(pg_temp.found_set(pg_temp.request('[]', (SELECT limits FROM limits WHERE label = 'limits narrow each other') - 'years')),
  pg_temp.found_set(pg_temp.request('[]', '{"study_design": {"designs": ["randomized_controlled_trial"], "include_unconfirmed": false}}', pg_temp.selection('bare', 'cohort', 'copied', 'phase', 'phaserct', 'rct', 'k1', 'k2', 'k3', 'k4'))),
  'adding a limit to a search equals searching within its result');

-- ══ 6. The numbers ══════════════════════════════════════════════════════════
DELETE FROM public.papers WHERE id IN (SELECT id FROM keys WHERE key LIKE 'k_'); DELETE FROM keys WHERE key LIKE 'k_';
CREATE TEMP TABLE counted AS SELECT pg_temp.ask(pg_temp.request(pg_temp.concepts('randomized | randomised | randomly'),
  '{"years": {"from": 2020, "to": null}, "study_design": {"designs": ["randomized_controlled_trial"], "include_unconfirmed": false}, "indexed_age": {"rule": "exclude_child_only"}}')) AS a;
SELECT is((SELECT a ->> 'total' FROM counted), '0', 'zero results: the three papers that mention it are no recorded trials');
SELECT is((SELECT a -> 'constraints' FROM counted), '[
  {"kind": "concept", "ref": "c1", "role": "require", "alone": 3, "without": 1, "unrecorded": 1},
  {"kind": "years", "alone": 6, "without": 0, "unrecorded": 0},
  {"kind": "study_design", "alone": 2, "without": 1, "unrecorded": 1},
  {"kind": "indexed_age", "alone": 6, "without": 0, "unrecorded": 0}]'::jsonb,
  'each part: papers that satisfy it alone, papers found without it, and how many of those lack the metadata it reads');
SELECT is(
  (SELECT string_agg((c.v ->> 'kind') || ' ' || (pg_temp.ask(pg_temp.request(CASE WHEN c.v ->> 'kind' = 'concept' THEN '[]' ELSE pg_temp.concepts('randomized | randomised | randomly') END,
            (SELECT coalesce(jsonb_object_agg(l.key, l.value), '{}') FROM jsonb_each('{"years": {"from": 2020, "to": null}, "study_design": {"designs": ["randomized_controlled_trial"], "include_unconfirmed": false}, "indexed_age": {"rule": "exclude_child_only"}}') l WHERE l.key <> c.v ->> 'kind'))) ->> 'total')
            , ', ' ORDER BY c.n) FROM counted, jsonb_array_elements(a -> 'constraints') WITH ORDINALITY AS c(v, n)),
  'concept 1, years 0, study_design 1, indexed_age 0', 'control: running the search without each part gives the same four numbers');
SELECT is(
  (SELECT a -> 'study_design' FROM pg_temp.ask(pg_temp.request('[]', '{"study_design": {"designs": ["randomized_controlled_trial"], "include_unconfirmed": false}}')) a),
  '{"of": 8, "recorded_match": 2, "recorded_other": 1, "unconfirmed": 3, "not_recorded": 2}'::jsonb, 'the four design classes do not overlap and add up to all papers in question; a phase says nothing about randomization');
SELECT is(
  (SELECT a -> 'indexed_age' FROM pg_temp.ask(pg_temp.request('[]', '{"indexed_age": {"rule": "require_adult_only"}}')) a),
  '{"of": 8, "child_only": 2, "child_and_adult": 1, "adult_only": 2, "no_age_heading": 1, "no_headings": 2}'::jsonb, 'the five age classes do not overlap and add up; missing headings are a class of their own');
SELECT is(
  (SELECT string_agg(k.key || ':' || (p.v ->> 'study_design') || ':' || (p.v ->> 'indexed_age'), ' ' ORDER BY k.key COLLATE "C")
     FROM jsonb_array_elements(pg_temp.ask(pg_temp.request('[]', '{"study_design": {"designs": ["randomized_controlled_trial"], "include_unconfirmed": true}, "indexed_age": {"rule": "exclude_child_only"}}')) -> 'papers') AS p(v) JOIN keys k ON k.id = (p.v ->> 'id')::uuid),
  'copied:unconfirmed:child_and_adult phaserct:unconfirmed:no_headings rct:recorded_match:adult_only', 'each card carries its own class, so an unconfirmed paper is never presented as a confirmed one');
SELECT is(
  (SELECT string_agg(k.key || ':' || (p.v ->> 'assigned_study_type') || ':' || (p.v ->> 'recorded_types'), ' ' ORDER BY k.key COLLATE "C")
     FROM jsonb_array_elements(pg_temp.ask(pg_temp.request('[]', '{"assigned_study_types": {"values": ["RCT", "Randomized Controlled Trial"]}}')) -> 'papers') AS p(v) JOIN keys k ON k.id = (p.v ->> 'id')::uuid),
  'copied:Randomized Controlled Trial:[] oldrct:RCT:["Journal Article, Randomized Controlled Trial"] rct:RCT:["Journal Article", "Randomized Controlled Trial"]', 'the assigned type and the recorded types stay apart; a string that may be a copy of the assigned type is not shown as recorded');
SELECT is(
  (SELECT a -> 'missing' FROM pg_temp.ask(pg_temp.request('[]', '{"notes": {"present": false}}')) a),
  '{"of": 7, "year": 1, "abstract": 4, "headings": 2, "study_design": 3}'::jsonb, 'missing metadata is counted over the papers found, with the denominator; Journal Article alone names no design');

-- One joined string, as older imports stored it, is PubMed's only on a paper with a PMID.
SELECT pg_temp.paper(key, more::jsonb) FROM (VALUES
  ('k1', '{"pmid": "41000002", "raw": "Journal Article, Randomized Controlled Trial"}'), ('k2', '{"raw": "Journal Article"}'), ('k3', '{"raw": "Journal Article, Randomized Controlled Trial"}'),
  ('k4', '{"pmid": "41000003", "raw": "Randomized Controlled Trial"}'),   -- may be a copy of the assigned type
  ('k5', '{"pmid": "41000004", "raw": "Journal Article, Clinical Trial, Phase II"}'), ('k6', '{"pmid": " ", "raw": "Journal Article, Randomized Controlled Trial"}')) AS p(key, more);
SELECT is(
  (SELECT string_agg(k.key || ' ' || (p.v ->> 'study_design') || ' ' || (p.v ->> 'recorded_types'), '; ' ORDER BY k.key)
     FROM jsonb_array_elements(pg_temp.ask(pg_temp.request('[]', '{"study_design": {"designs": ["clinical_trial", "review"], "include_unconfirmed": true}}', pg_temp.selection('k1', 'k2', 'k3', 'k4', 'k5', 'k6'))) -> 'papers') AS p(v) JOIN keys k ON k.id = (p.v ->> 'id')::uuid),
  'k1 recorded_match ["Journal Article, Randomized Controlled Trial"]; k3 unconfirmed []; k4 unconfirmed []; k5 recorded_match ["Journal Article, Clinical Trial, Phase II"]; k6 unconfirmed []', 'a type from Crossref, from a file or copied from the assigned one is not taken for PubMed''s');

-- What counts as a mention: any hyphen or blank, and not the opposite of the design.
CREATE TEMP TABLE mentions (design text, title text, class text);
INSERT INTO mentions SELECT m.design, t, m.class FROM (VALUES
  ('randomized_controlled_trial', 'unconfirmed',  ARRAY['A randomised comparison', 'Patients were randomly  allocated', 'A cluster-randomized study', 'Two RCTs', 'We will randomize patients', 'Randomized and non-randomized studies', 'A quasi-randomized trial', 'No difference in a randomized trial']),
  ('randomized_controlled_trial', 'not_recorded', ARRAY['A non-randomized study', 'A non' || chr(8208) || 'randomised study', 'A nonrandomized study', 'Patients were not randomized', 'Patients were not randomly assigned', 'Mendelian randomization', 'A random sample',
     'Zinc or placebo', 'A double blind comparison', 'A non-randomized study: patients were not randomized',
     'No randomized trials exist', 'An un-randomized study', 'Unrandomised groups', 'A study without randomization', 'Groups were never randomized', 'This is not an RCT', 'A non-RCT', 'Without a randomized group']),
  ('clinical_trial',              'unconfirmed',  ARRAY['A double blind comparison', 'Double' || chr(8208) || 'blind', 'An open' || chr(8211) || 'label extension', 'A non-randomized clinical trial', 'Zinc or placebo']),
  ('clinical_trial',              'not_recorded', ARRAY['A non-randomized study', 'Mendelian randomization']),
  ('observational_study',         'unconfirmed',  ARRAY['A cross' || chr(8208) || 'sectional survey', 'A cross sectional survey', 'A case' || chr(8211) || 'control comparison']),
  ('observational_study',         'not_recorded', ARRAY['A case under control']),
  ('systematic_review',           'unconfirmed',  ARRAY['A systematic' || chr(8209) || 'review', 'A systematic literature review', 'We systematically searched']),
  ('meta_analysis',               'unconfirmed',  ARRAY['A meta' || chr(8208) || 'analysis', 'A meta analysis', 'Metaanalytic methods']),
  ('meta_analysis',               'not_recorded', ARRAY['A metabolic analysis']),
  ('case_report',                 'unconfirmed',  ARRAY['A case-series', 'A case report'])) AS m(design, class, titles), unnest(m.titles) t;
SELECT pg_temp.paper('m' || row_number() OVER (), jsonb_build_object('title', title)) FROM (SELECT DISTINCT title FROM mentions) t;
CREATE TEMP TABLE classed AS
SELECT m.*, CASE WHEN (pg_temp.ask(pg_temp.request('[]', jsonb_build_object('study_design', jsonb_build_object('designs', jsonb_build_array(m.design), 'include_unconfirmed', true)),
                                    jsonb_build_object('scope', jsonb_build_object('kind', 'selection', 'paper_ids', jsonb_build_array(x.id)))))) #>> '{papers,0,study_design}' = 'unconfirmed' THEN 'unconfirmed' ELSE 'not_recorded' END AS got
  FROM mentions m JOIN public.papers x ON x.title = m.title AND x.user_id = '41000000-0000-0000-0000-0000000000a1';
SELECT is((SELECT count(*) || ' titles, wrong: ' || coalesce(string_agg(design || ' in "' || title || '"', ', ') FILTER (WHERE got <> class), 'none') FROM classed), '46 titles, wrong: none', 'a design is mentioned with any hyphen or blank, and not by its opposite');
DELETE FROM public.papers WHERE id IN (SELECT id FROM keys WHERE key ~ '^[km][0-9]'); DELETE FROM keys WHERE key ~ '^[km][0-9]';

-- Links and repeated keywords multiply rows in a join. A paper still counts once.
INSERT INTO public.paper_projects (paper_id, project_id) SELECT k.id, j.id FROM keys k, public.projects j WHERE k.key IN ('rct', 'oldrct', 'phase') AND j.user_id = '41000000-0000-0000-0000-0000000000a1' ON CONFLICT DO NOTHING;
INSERT INTO public.paper_tags (paper_id, tag_id) SELECT k.id, t.id FROM keys k, public.tags t WHERE k.key IN ('rct', 'oldrct', 'phase') AND t.user_id = '41000000-0000-0000-0000-0000000000a1' ON CONFLICT DO NOTHING;
UPDATE public.papers SET keywords = '["Appetite", "appetite", "Hunger"]', mesh_terms = '["Hunger", "Appetite Regulation", "Adult", "Humans"]' WHERE id IN (SELECT id FROM keys WHERE key IN ('rct', 'oldrct', 'phase'));
SELECT is(
  (SELECT jsonb_build_array(a -> 'total', jsonb_array_length(a -> 'papers'), a #> '{ordered_ids,omitted}', jsonb_array_length(a #> '{ordered_ids,ids}'), a -> 'facets')
     FROM pg_temp.ask(pg_temp.request('[]', '{"projects": {"include": ["41000000-0000-0000-0000-0000000000b1", "41000000-0000-0000-0000-0000000000b2", "41000000-0000-0000-0000-0000000000b3"], "match": "all", "exclude": []},
                                             "tags": {"include": ["41000000-0000-0000-0000-0000000000c1", "41000000-0000-0000-0000-0000000000c2"], "match": "any", "exclude": []},
                                             "keywords": {"include": ["Appetite"], "match": "any", "exclude": []}}', '{"include": {"facets": true, "ordered_ids": 500}}')) a),
  '[3, 3, 0, 3, {"projects": {"values": [{"id": "41000000-0000-0000-0000-0000000000b1", "name": "Project 1", "papers": 3}, {"id": "41000000-0000-0000-0000-0000000000b2", "name": "Project 2", "papers": 3}, {"id": "41000000-0000-0000-0000-0000000000b3", "name": "Project 3", "papers": 3}], "omitted": 0},
                  "tags": {"values": [{"id": "41000000-0000-0000-0000-0000000000c1", "name": "Tag 1", "papers": 3}, {"id": "41000000-0000-0000-0000-0000000000c2", "name": "Tag 2", "papers": 3}, {"id": "41000000-0000-0000-0000-0000000000c3", "name": "Tag 3", "papers": 3}], "omitted": 0},
                  "keywords": {"values": [{"value": "Appetite", "papers": 3}, {"value": "Hunger", "papers": 3}], "omitted": 0}}]'::jsonb,
  'three papers with nine Project links, nine Tag links and repeated keywords stay three, in the total, on the page, in the list and in every facet');

-- What a card and the counts hold, and where they stop.
SELECT pg_temp.clear();
SELECT pg_temp.paper('full', replace('{"title": "Ghrelin, leptin, insulin and amylin", "abstract": "Orexin.", "year": 2011, "journal": "Appetite", "authors": ["One A", "Two B", "Three C", "Four D", "Five E"],
  "types": ["Journal Article", "Review", "T03", "T04", "T05", "T06", "T07", "T08", "T09", "T10", "T11", "T12", "T13", "T14", "T15", "T16", "T17", "T18", "T19", "LONG", "T21"], "assigned": "Narrative review", "notes": "mine", "tldr": "Short.", "mesh": ["Humans", "Adult"],
  "keywords": ["K01", "K02", "K03", "K04", "K05", "K06", "K07", "K08", "K09", "K10", "K11", "K12", "K13", "  ", "two\tparts", "LONG"]}', 'LONG', repeat('T', 301))::jsonb);
INSERT INTO public.projects (user_id, name) SELECT '41000000-0000-0000-0000-0000000000a1', 'P' || lpad(i::text, 2, '0') FROM generate_series(1, 12) i;
INSERT INTO public.tags (user_id, name) SELECT '41000000-0000-0000-0000-0000000000a1', 'T' || lpad(i::text, 2, '0') FROM generate_series(1, 11) i;
INSERT INTO public.paper_projects (paper_id, project_id) SELECT k.id, j.id FROM keys k, public.projects j WHERE j.user_id = '41000000-0000-0000-0000-0000000000a1' AND j.name LIKE 'P__';
INSERT INTO public.paper_tags (paper_id, tag_id) SELECT k.id, t.id FROM keys k, public.tags t WHERE t.user_id = '41000000-0000-0000-0000-0000000000a1' AND t.name LIKE 'T__';
CREATE TEMP TABLE full_answer AS SELECT pg_temp.ask(pg_temp.request(pg_temp.concepts('ghrelin | leptin | insulin | amylin | orexin'), '{}', '{"include": {"facets": true, "ordered_ids": 0}}')) AS a;
SELECT is((SELECT (a #> '{papers,0}') - 'id' FROM full_answer), ('{"title": "Ghrelin, leptin, insulin and amylin", "year": 2011, "journal": "Appetite", "authors": {"names": ["One A", "Two B", "Three C"], "total": 5},
  "assigned_study_type": "Narrative review", "recorded_types": ["Journal Article", "Review", "T03", "T04", "T05", "T06", "T07", "T08", "T09", "T10", "T11", "T12", "T13", "T14", "T15", "T16", "T17", "T18", "T19", "' || repeat('T', 300) || '"], "study_design": null, "indexed_age": null,
  "matches": {"c1": {"title": ["a101", "a102", "a103"], "abstract": ["a105"]}}}')::jsonb, 'a whole card: the first three of five authors with their number, twenty recorded types, and at most three terms for each field');
SELECT is(
  (SELECT string_agg(concat_ws(' ', f.key, (SELECT string_agg(coalesce(v.v ->> 'name', v.v ->> 'value'), ',' ORDER BY v.n) FROM jsonb_array_elements(f.value -> 'values') WITH ORDINALITY AS v(v, n)), 'and', f.value ->> 'omitted'), '; ' ORDER BY f.key)
     FROM full_answer, jsonb_each(a -> 'facets') f),
  'keywords K01,K02,K03,K04,K05,K06,K07,K08,K09,K10 and 3; projects P01,P02,P03,P04,P05,P06,P07,P08,P09,P10 and 2; tags T01,T02,T03,T04,T05,T06,T07,T08,T09,T10 and 1',
  'ten values each and how many more; general headings, and keywords a request could not name, are not among them');

-- The counts cover every paper found, whatever the page holds, and go by frequency.
SELECT pg_temp.clear();
SELECT pg_temp.paper(key, more::jsonb) FROM (VALUES
  ('f1', '{"keywords": ["Zeta", "Humans"], "substances": ["Insulin"], "mesh": ["Obesity", "Humans", "Animals", "Male", "Female", "Infant, Newborn", "Infant", "Child, Preschool", "Child", "Adolescent", "Young Adult", "Adult", "Middle Aged", "Aged", "Aged, 80 and over"]}'), ('f2', '{"keywords": ["zeta"], "mesh": ["Obesity"]}'), ('f3', '{"keywords": ["Zeta", "Alpha"]}')) AS p(key, more);
INSERT INTO public.paper_projects (paper_id, project_id) SELECT k.id, j.id FROM (VALUES ('f1', 'P01'), ('f1', 'P02'), ('f2', 'P02')) AS l(key, name) JOIN keys k USING (key) JOIN public.projects j ON j.name = l.name AND j.user_id = '41000000-0000-0000-0000-0000000000a1';
INSERT INTO public.paper_tags (paper_id, tag_id) SELECT k.id, t.id FROM (VALUES ('f1', 'T01'), ('f1', 'T02'), ('f2', 'T02')) AS l(key, name) JOIN keys k USING (key) JOIN public.tags t ON t.name = l.name AND t.user_id = '41000000-0000-0000-0000-0000000000a1';
SELECT is(
  (SELECT string_agg(f.key || ' ' || (SELECT string_agg(coalesce(v.v ->> 'name', v.v ->> 'value') || '=' || (v.v ->> 'papers'), ',' ORDER BY v.n) FROM jsonb_array_elements(f.value -> 'values') WITH ORDINALITY AS v(v, n)), '; ' ORDER BY f.key)
     FROM jsonb_each(pg_temp.ask(pg_temp.request('[]', '{"notes": {"present": false}}', '{"page": {"limit": 1, "offset": 0}, "include": {"facets": true, "ordered_ids": 0}}')) -> 'facets') f),
  'keywords Zeta=3,Obesity=2,Alpha=1,Insulin=1; projects P02=2,P01=1; tags T02=2,T01=1',
  'with one paper on the page, all three are counted: the most frequent first, headings and substances too, and none of the general headings, not even as a keyword of the paper''s own');
-- Where a long value is cut.
SELECT pg_temp.clear();
SELECT pg_temp.paper('long', jsonb_build_object('title', repeat('t', 501), 'journal', repeat('j', 201), 'authors', jsonb_build_array(repeat('a', 121)), 'assigned', repeat('s', 121)));
WITH j AS (INSERT INTO public.projects (user_id, name) VALUES ('41000000-0000-0000-0000-0000000000a1', repeat('p', 201)) RETURNING id), l AS (INSERT INTO public.paper_projects (paper_id, project_id) SELECT k.id, j.id FROM keys k, j RETURNING 1),
     t AS (INSERT INTO public.tags (user_id, name) VALUES ('41000000-0000-0000-0000-0000000000a1', repeat('t', 201)) RETURNING id) INSERT INTO public.paper_tags (paper_id, tag_id) SELECT k.id, t.id FROM keys k, t;
SELECT is(
  (SELECT concat_ws(' ', length(a #>> '{papers,0,title}'), length(a #>> '{papers,0,journal}'), length(a #>> '{papers,0,authors,names,0}'), length(a #>> '{papers,0,assigned_study_type}'),
                    length(a #>> '{facets,projects,values,0,name}'), length(a #>> '{facets,tags,values,0,name}'))
     FROM pg_temp.ask(pg_temp.request('[]', '{"notes": {"present": false}}', '{"include": {"facets": true, "ordered_ids": 0}}')) a),
  '500 200 120 120 200 200', 'a title, a journal, an author, an assigned type, a Project and a Tag are cut at these lengths');

-- Every paper but the first lacks one thing, so each limit has one paper it cannot judge.
SELECT pg_temp.clear();
SELECT pg_temp.paper(key, '{"year": 2020, "abstract": " ", "types": ["Randomized Controlled Trial"], "mesh": ["Adult"], "authors": ["Cohen D"], "journal": "Obesity", "assigned": "RCT"}'::jsonb || more::jsonb) FROM (VALUES
  ('whole', '{}'), ('no-year', '{"year": null}'), ('no-design', '{"types": ["Journal Article"]}'), ('no-headings', '{"mesh": []}'), ('no-authors', '{"authors": []}'), ('no-journal', '{"journal": null}'), ('no-type', '{"assigned": null}')) AS p(key, more);
CREATE TEMP TABLE lacking AS SELECT pg_temp.ask(pg_temp.request('[]', '{"years": {"from": 2020, "to": null}, "study_design": {"designs": ["randomized_controlled_trial"], "include_unconfirmed": false}, "indexed_age": {"rule": "require_adult"},
  "authors": {"names": ["Cohen"]}, "journals": {"names": ["Obesity"]}, "assigned_study_types": {"values": ["RCT"]}}')) AS a;
SELECT is(
  (SELECT string_agg(concat_ws(' ', c.v ->> 'kind', c.v ->> 'alone', c.v ->> 'without', c.v ->> 'unrecorded'), ', ' ORDER BY c.n) FROM lacking, jsonb_array_elements(a -> 'constraints') WITH ORDINALITY AS c(v, n)),
  'years 6 2 1, study_design 6 2 1, indexed_age 6 2 1, authors 6 2 1, journals 6 2 1, assigned_study_types 6 2 1', 'each limit: six of the seven satisfy it, two would be found without it, and one of those lacks what it reads');
SELECT is(
  (SELECT jsonb_build_array(a -> 'study_design', a -> 'indexed_age', a -> 'missing') FROM lacking),
  '[{"of": 2, "recorded_match": 1, "recorded_other": 0, "unconfirmed": 1, "not_recorded": 0}, {"of": 2, "child_only": 0, "child_and_adult": 0, "adult_only": 1, "no_age_heading": 0, "no_headings": 1}, {"of": 1, "year": 0, "abstract": 1, "headings": 0, "study_design": 0}]'::jsonb,
  'the classes cover the papers that satisfy everything else, missing data only the papers found; an assigned type alone is a mention, a blank abstract is none');
-- The same for the parts that are left, each paper but the first outside one of them.
SELECT pg_temp.clear();
SELECT pg_temp.paper(key, '{"title": "Leptin", "notes": "x", "keywords": ["Sleep"]}'::jsonb || more::jsonb) FROM (VALUES
  ('whole', '{}'), ('topic', '{"title": "Other"}'), ('note', '{"notes": null}'), ('keyword', '{"keywords": []}'), ('project', '{}'), ('tag', '{}')) AS p(key, more);
INSERT INTO public.paper_projects (paper_id, project_id) SELECT id, '41000000-0000-0000-0000-0000000000b1' FROM keys WHERE key <> 'project';
INSERT INTO public.paper_tags (paper_id, tag_id) SELECT id, '41000000-0000-0000-0000-0000000000c1' FROM keys WHERE key <> 'tag';
SELECT is(
  (SELECT string_agg(concat_ws(' ', c.v ->> 'kind', c.v ->> 'alone', c.v ->> 'without', c.v ->> 'unrecorded'), ', ' ORDER BY c.n)
     FROM jsonb_array_elements(pg_temp.ask(pg_temp.request(pg_temp.concepts('leptin'), '{"notes": {"present": true}, "projects": {"include": ["41000000-0000-0000-0000-0000000000b1"], "match": "any", "exclude": []},
            "tags": {"include": ["41000000-0000-0000-0000-0000000000c1"], "match": "any", "exclude": []}, "keywords": {"include": ["sleep"], "match": "any", "exclude": []}}')) -> 'constraints') WITH ORDINALITY AS c(v, n)),
  'concept 5 2 2, notes 5 2 0, projects 5 2 0, tags 5 2 0, keywords 5 2 1', 'a topic, a note, a Project, a Tag and a keyword together: each is counted by itself, and only a topic and a keyword can lack what they read');
-- Each age heading by itself.
SELECT pg_temp.clear();
SELECT pg_temp.paper(h, jsonb_build_object('mesh', jsonb_build_array('Humans', h))) FROM unnest(ARRAY['Infant, Newborn', 'Infant', 'Child, Preschool', 'Child', 'Adolescent', 'Young Adult', 'Adult', 'Middle Aged', 'Aged', 'Aged, 80 and over']) h;
SELECT is(
  (SELECT string_agg(r.rule || ' ' || (SELECT string_agg(k.key, '; ' ORDER BY k.key COLLATE "C") FROM jsonb_array_elements(pg_temp.ask(pg_temp.request('[]', jsonb_build_object('indexed_age', jsonb_build_object('rule', r.rule)))) -> 'papers') AS p(v) JOIN keys k ON k.id = (p.v ->> 'id')::uuid), ' | ' ORDER BY r.n)
     FROM unnest(ARRAY['require_child', 'require_adult_only']) WITH ORDINALITY AS r(rule, n)),
  'require_child Adolescent; Child; Child, Preschool; Infant; Infant, Newborn | require_adult_only Adult; Aged; Aged, 80 and over; Middle Aged; Young Adult', 'five headings stand for children and five for adults');

-- PubMed's official types, one paper each, after NLM's list and definitions as of
-- 2026-12-28. Every text mentions every design, so a type that leaves a design
-- open gives `unconfirmed`, and one that names another design is not returned.
CREATE TEMP TABLE official (n int GENERATED ALWAYS AS IDENTITY, design text, states text[], leaves_open text[]);
INSERT INTO official (design, states, leaves_open) VALUES
  ('randomized_controlled_trial', ARRAY['Pragmatic Clinical Trial', 'Randomized Controlled Trial', 'Randomized Controlled Trial, Veterinary'],
     ARRAY['Adaptive Clinical Trial', 'Clinical Study', 'Clinical Trial', 'Clinical Trial, Phase I', 'Clinical Trial, Phase II', 'Clinical Trial, Phase III', 'Clinical Trial, Phase IV',
           'Clinical Trial, Veterinary', 'Controlled Clinical Trial', 'Equivalence Trial', 'Human Challenge Trials']),
  ('clinical_trial', ARRAY['Adaptive Clinical Trial', 'Clinical Trial', 'Clinical Trial, Phase I', 'Clinical Trial, Phase II', 'Clinical Trial, Phase III', 'Clinical Trial, Phase IV',
           'Clinical Trial, Veterinary', 'Controlled Clinical Trial', 'Equivalence Trial', 'Human Challenge Trials', 'Pragmatic Clinical Trial', 'Randomized Controlled Trial',
           'Randomized Controlled Trial, Veterinary'], ARRAY['Clinical Study']),
  ('observational_study', ARRAY['Observational Study', 'Observational Study, Veterinary'], ARRAY['Clinical Study']),
  ('systematic_review', ARRAY['Systematic Review'], ARRAY['Meta-Analysis', 'Network Meta-Analysis', 'Review']),
  ('meta_analysis', ARRAY['Meta-Analysis', 'Network Meta-Analysis'], ARRAY['Review', 'Systematic Review']),
  ('review', ARRAY['Review', 'Scoping Review', 'Systematic Review'], ARRAY['Meta-Analysis', 'Network Meta-Analysis']),
  ('case_report', ARRAY['Case Reports'], '{}'),
  ('practice_guideline', ARRAY['Guideline', 'Practice Guideline'], ARRAY['Consensus Development Conference', 'Consensus Development Conference, NIH', 'Consensus Statement']);
SELECT pg_temp.clear();
SELECT pg_temp.paper(t, jsonb_build_object('types', jsonb_build_array(t), 'abstract', 'A randomized trial, a cohort, a case report, a systematic review, a meta-analysis and a guideline.'))
  FROM (SELECT unnest(states || leaves_open) FROM official
        UNION SELECT unnest(ARRAY['Journal Article', 'Multicenter Study', 'Book Review'])   -- name no design
        UNION SELECT unnest(ARRAY['Clinical Trial Protocol', 'Editorial', 'Comment', 'News', 'Published Erratum', 'Biography', 'Interview', 'Lecture'])) AS o(t);
SELECT is(
  (SELECT jsonb_object_agg(class, names) FROM (
     SELECT p.v ->> 'study_design' AS class, jsonb_agg(k.key ORDER BY k.key COLLATE "C") AS names
       FROM jsonb_array_elements(pg_temp.ask(pg_temp.request('[]', jsonb_build_object('study_design', jsonb_build_object('designs', jsonb_build_array(o.design), 'include_unconfirmed', true)))) -> 'papers') AS p(v)
       JOIN keys k ON k.id = (p.v ->> 'id')::uuid GROUP BY 1) c),
  jsonb_build_object('recorded_match', to_jsonb(o.states),
                     'unconfirmed', (SELECT jsonb_agg(t ORDER BY t COLLATE "C") FROM unnest(o.leaves_open || ARRAY['Journal Article', 'Multicenter Study', 'Book Review']) t)),
  o.design || ': exactly these official types state it, and exactly these leave it open')
FROM official o ORDER BY o.n;

-- Several designs are an "or": the search finds what each of them finds alone.
SELECT pg_temp.clear();
SELECT pg_temp.paper(type || ' + ' || word, jsonb_build_object('types', jsonb_build_array('Journal Article', type), 'abstract', 'A text about a ' || word || '.'))
  FROM unnest(ARRAY['Letter', 'Review', 'Clinical Trial', 'Meta-Analysis', 'Editorial', 'Case Reports']) type, unnest(ARRAY['randomized trial', 'cohort', 'systematic review', 'meta-analysis']) word;
CREATE FUNCTION pg_temp.with_designs(p_designs text[], p_open boolean) RETURNS SETOF text LANGUAGE sql AS $hlp$
  SELECT k.key FROM jsonb_array_elements(pg_temp.ask(pg_temp.request('[]', jsonb_build_object('study_design', jsonb_build_object('designs', to_jsonb(p_designs), 'include_unconfirmed', p_open)))) -> 'papers') AS p(v) JOIN keys k ON k.id = (p.v ->> 'id')::uuid
$hlp$;
CREATE TEMP TABLE pairs AS
SELECT ARRAY[a.design, b.design] AS designs, open, ARRAY(SELECT pg_temp.with_designs(ARRAY[a.design, b.design], open) ORDER BY 1) AS together,
       ARRAY(SELECT pg_temp.with_designs(ARRAY[a.design], open) UNION SELECT pg_temp.with_designs(ARRAY[b.design], open) ORDER BY 1) AS alone
  FROM official a JOIN official b ON b.n > a.n CROSS JOIN unnest(ARRAY[false, true]) AS open;
SELECT is((SELECT concat_ws(' ', count(*), 'searches,', count(DISTINCT together) > 20, 'wrong:', coalesce(string_agg(designs::text || open, ', ') FILTER (WHERE together IS DISTINCT FROM alone), 'none')) FROM pairs), '56 searches, t wrong: none',
  'every pair of designs, with and without mentions, finds exactly what the two find alone');
SELECT is(
  (SELECT string_agg(c.key || ' = ' || (SELECT string_agg(e.key, ',') FROM jsonb_each_text(pg_temp.ask(pg_temp.request('[]', '{"study_design": {"designs": ["randomized_controlled_trial", "systematic_review"], "include_unconfirmed": true}}', pg_temp.selection(c.key))) -> 'study_design') e WHERE e.key <> 'of' AND e.value = '1'), '; ' ORDER BY c.n)
     FROM (VALUES (1, 'Review + randomized trial'), (2, 'Review + systematic review'), (3, 'Clinical Trial + systematic review'), (4, 'Editorial + randomized trial'), (5, 'Letter + cohort')) AS c(n, key)),
  'Review + randomized trial = not_recorded; Review + systematic review = unconfirmed; Clinical Trial + systematic review = not_recorded; Editorial + randomized trial = recorded_other; Letter + cohort = not_recorded',
  'a mention counts only for a design the recorded types leave open; something else is recorded only if they rule out both');

-- ══ 7. Ranking ══════════════════════════════════════════════════════════════
SELECT pg_temp.clear();
SELECT pg_temp.paper(key, more::jsonb) FROM (VALUES
  ('abstract-only', '{"title": "One", "abstract": "semaglutide semaglutide semaglutide semaglutide", "year": 2025}'),
  ('keyword',       '{"title": "Two", "keywords": ["semaglutide"], "year": 2001}'),
  ('title-only',    '{"title": "Semaglutide", "year": 2002}'),
  ('title-keyword', '{"title": "Semaglutide", "keywords": ["semaglutide"], "year": 2000}'),
  ('brand-title',   '{"title": "Ozempic", "year": 2003}'),
  ('class-title',   '{"title": "Incretin mimetics", "year": 2024}'),
  ('class-abstract', '{"title": "Three", "abstract": "Incretin effects.", "year": 2026}'),
  ('all-synonyms',  '{"title": "Semaglutide (Ozempic, Wegovy, Rybelsus)", "year": 1999}')) AS p(key, more);
SELECT is(pg_temp.found(pg_temp.request(pg_temp.concepts('semaglutide'))), 'title-keyword title-only all-synonyms keyword abstract-only',
  'title before keywords, keywords before a mere mention in the abstract, however often it is repeated; then the newer paper');
SELECT is(pg_temp.found(pg_temp.request(pg_temp.concepts('semaglutide | ozempic | wegovy | rybelsus | ~incretin'))), 'title-keyword brand-title title-only all-synonyms keyword class-title abstract-only class-abstract',
  'a title with four synonyms ranks no higher than one with a single term, and a related term counts half');
SELECT is(
  (SELECT string_agg(key, ' ' ORDER BY n) FROM regexp_split_to_table(pg_temp.found(pg_temp.request(pg_temp.concepts('semaglutide | nn9535 | zz1 | zz2 | zz3 | zz4 | zz5 | zz6'))), ' ') WITH ORDINALITY AS f(key, n)),
  pg_temp.found(pg_temp.request(pg_temp.concepts('semaglutide'))), 'more alternatives do not change the order of the papers that match the first');

SELECT pg_temp.clear();
SELECT pg_temp.paper(key, more::jsonb) FROM (VALUES
  ('uneven', '{"title": "Semaglutide", "keywords": ["semaglutide"], "abstract": "Appetite was a secondary outcome."}'),
  ('even',   '{"keywords": ["semaglutide", "appetite"]}'),
  ('both',   '{"title": "Semaglutide and appetite"}')) AS p(key, more);
SELECT is(concat_ws(' | ', pg_temp.found(pg_temp.request(pg_temp.concepts('semaglutide', 'appetite'))), pg_temp.found(pg_temp.request(pg_temp.concepts('semaglutide', 'appetite', '!sleep')))), 'both even uneven | both even uneven',
  'the weakest concept decides first: a paper about both comes before one that mentions the second in passing; an exclusion does not change the order');

SELECT pg_temp.clear();
SELECT pg_temp.paper(key, more::jsonb) FROM (VALUES
  ('more', '{"title": "Leptin", "keywords": ["leptin"], "abstract": "Sleep.", "year": 1990}'), ('less', '{"title": "Leptin", "abstract": "Sleep.", "year": 2020}'),
  ('title', '{"title": "Ghrelin", "year": 2020}'), ('title-abstract', '{"title": "Ghrelin", "abstract": "Ghrelin.", "year": 2010}'),
  ('core-title', '{"title": "Semaglutide", "year": 2001}'), ('related-both', '{"title": "Incretin", "keywords": ["incretin"], "year": 2025}'),
  ('core-abstract', '{"abstract": "Semaglutide.", "year": 2010}'), ('related-keyword', '{"keywords": ["incretin"], "year": 2000}'), ('related-abstract', '{"abstract": "Incretin.", "year": 2024}')) AS p(key, more);
SELECT is(concat_ws(' | ', pg_temp.found(pg_temp.request(pg_temp.concepts('leptin', 'sleep'))), pg_temp.found(pg_temp.request(pg_temp.concepts('ghrelin'))), pg_temp.found(pg_temp.request(pg_temp.concepts('semaglutide | ~incretin')))),
  'more less | title title-abstract | core-title related-both core-abstract related-keyword related-abstract',
  'equally weak concepts: the sum decides before the year; an abstract adds nothing to a title; 6 for a title, 3 and 2 for a related title and keyword, 2 and 1 in the abstract');

SELECT pg_temp.clear();
SELECT pg_temp.paper('t' || n, jsonb_build_object('title', 'Leptin', 'year', y)) FROM (VALUES (1, 2020), (2, NULL), (3, 2021), (4, 2020), (5, NULL), (6, 2020), (7, 2020), (8, 2020), (9, NULL)) AS v(n, y);
SELECT is(pg_temp.found(pg_temp.request(pg_temp.concepts('leptin'))), 't3 t8 t7 t6 t4 t1 t9 t5 t2', 'ties: the newer year, papers without a year last, then the one added later');
UPDATE public.papers SET insert_order = 7, year = 2020 WHERE id IN (SELECT id FROM keys);
SELECT is(pg_temp.found(pg_temp.request(pg_temp.concepts('leptin'))), (SELECT string_agg(key, ' ' ORDER BY id) FROM keys), 'full ties end with the id, so the order is always the same');

-- ══ 8. More than a thousand matches ═════════════════════════════════════════
SELECT pg_temp.clear();
INSERT INTO public.papers (id, user_id, title, year, keywords)
SELECT ('41000000-0000-0000-0001-' || lpad(i::text, 12, '0'))::uuid, '41000000-0000-0000-0000-0000000000a1', CASE WHEN i % 3 = 0 THEN 'Ghrelin ' ELSE 'Hormone ' END || i, 2000 + i % 20, CASE WHEN i % 3 <> 0 THEN '["ghrelin"]'::jsonb END
  FROM generate_series(1, 1203) i;
CREATE TEMP TABLE pages AS
SELECT o.n, pg_temp.ask(pg_temp.request(pg_temp.concepts('ghrelin'), '{}', jsonb_build_object('page', jsonb_build_object('limit', 100, 'offset', o.n * 100), 'include', '{"facets": false, "ordered_ids": 500}'::jsonb))) AS a
  FROM generate_series(0, 13) AS o(n);
SELECT is((SELECT string_agg(DISTINCT a ->> 'total', ',') FROM pages), '1203', 'the total is exact above PostgREST''s row limit, on every page');
SELECT is((SELECT string_agg(a #>> '{page,returned}', ' ' ORDER BY n) FROM pages), '100 100 100 100 100 100 100 100 100 100 100 100 3 0', 'twelve full pages, a last one of three, and an empty one after the end');
SELECT is((SELECT count(DISTINCT p.v ->> 'id')::int FROM pages, jsonb_array_elements(a -> 'papers') AS p(v)), 1203, 'the pages together hold every match exactly once');
SELECT is(
  (SELECT jsonb_agg(p.v -> 'id' ORDER BY n, p.i) FROM pages, jsonb_array_elements(a -> 'papers') WITH ORDINALITY AS p(v, i) WHERE n < 5),
  (SELECT a #> '{ordered_ids,ids}' FROM pages WHERE n = 0), 'the ordered list is the first five pages, in the same order');
SELECT is((SELECT string_agg(DISTINCT (a -> 'ordered_ids') ->> 'omitted', ',') FROM pages), '703', 'and says how many papers it leaves out');
SELECT is(
  (SELECT string_agg(concat_ws('/', c.matches, a ->> 'total', jsonb_array_length(a #> '{ordered_ids,ids}'), a #>> '{ordered_ids,omitted}'), ' ' ORDER BY c.matches)
     FROM unnest(ARRAY[0, 1, 499, 500]) AS c(matches)
    CROSS JOIN LATERAL pg_temp.ask(pg_temp.request(pg_temp.concepts(CASE c.matches WHEN 0 THEN 'leptin' WHEN 1 THEN 'ghrelin 3' ELSE 'ghrelin' END), '{}',
      '{"include": {"facets": false, "ordered_ids": 500}, "page": {"limit": 1, "offset": 0}}'::jsonb
      || CASE WHEN c.matches >= 499 THEN jsonb_build_object('scope', jsonb_build_object('kind', 'selection', 'paper_ids', (SELECT jsonb_agg(id) FROM (SELECT id FROM public.papers WHERE title LIKE 'Ghrelin %' OR keywords = '["ghrelin"]' ORDER BY id LIMIT c.matches) x))) ELSE '{}' END)) AS a),
  '0/0/0/0 1/1/1/0 499/499/499/0 500/500/500/0', 'the ordered list with no match, one, one below the cap and exactly the cap leaves nothing out');
SELECT is(
  (SELECT concat_ws('/', a ->> 'total', jsonb_array_length(a #> '{ordered_ids,ids}'), a #>> '{ordered_ids,omitted}')
     FROM pg_temp.ask(pg_temp.request(pg_temp.concepts('ghrelin', '!hormone 1' || ' | hormone 2'), '{"years": {"from": 2000, "to": null}}', '{"include": {"facets": false, "ordered_ids": 3}}')) a),
  '1201/3/1198', 'a shorter list says so too');
DELETE FROM public.papers WHERE user_id = '41000000-0000-0000-0000-0000000000a1' AND id > '41000000-0000-0000-0001-000000000501';
SELECT is(
  (SELECT concat_ws('/', a ->> 'total', jsonb_array_length(a #> '{ordered_ids,ids}'), a #>> '{ordered_ids,omitted}') FROM pg_temp.ask(pg_temp.request(pg_temp.concepts('ghrelin'), '{}', '{"include": {"facets": false, "ordered_ids": 500}}')) a),
  '501/500/1', 'one match above the cap is counted as left out');

-- ══ 9. Bounds and malformed requests ════════════════════════════════════════
CREATE FUNCTION pg_temp.status(p_request jsonb) RETURNS text LANGUAGE sql AS $hlp$
  SELECT coalesce(a ->> 'error', a ->> 'status') FROM pg_temp.ask(p_request) a
$hlp$;
CREATE FUNCTION pg_temp.many_terms(p_concepts int, p_terms int) RETURNS jsonb LANGUAGE sql AS $hlp$
  SELECT jsonb_agg(jsonb_build_object('ref', 'c' || c, 'role', 'require', 'alternatives', (SELECT jsonb_agg(jsonb_build_object('ref', 'a' || (c * 100 + t), 'text', 'word' || c || 'x' || t, 'match', 'words', 'relation', 'literal')) FROM generate_series(1, p_terms) t))) FROM generate_series(1, p_concepts) c
$hlp$;
CREATE FUNCTION pg_temp.one_term(p_text text, p_change jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $hlp$
  SELECT jsonb_build_array(jsonb_build_object('ref', 'c1', 'role', 'require', 'alternatives', jsonb_build_array(jsonb_build_object('ref', 'a1', 'text', p_text, 'match', 'words', 'relation', 'literal') || p_change)))
$hlp$;
CREATE FUNCTION pg_temp.uuids(p_count int) RETURNS jsonb LANGUAGE sql AS $hlp$ SELECT coalesce(jsonb_agg('41000000-0000-0000-0001-' || lpad(i::text, 12, '0')), '[]') FROM generate_series(1, p_count) i $hlp$;
CREATE FUNCTION pg_temp.strings(p_count int, p_length int) RETURNS jsonb LANGUAGE sql AS $hlp$ SELECT jsonb_agg(rpad(i::text || ' ', p_length, 'k')) FROM generate_series(1, p_count) i $hlp$;
-- A request with one list of p_count values: ids of no paper, or texts of p_length characters.
CREATE FUNCTION pg_temp.listed(p_kind text, p_field text, p_count int, p_length int) RETURNS jsonb LANGUAGE sql AS $hlp$
  SELECT pg_temp.request('[]', jsonb_build_object(p_kind, CASE WHEN p_field IN ('include', 'exclude') THEN '{"include": [], "match": "any", "exclude": []}'::jsonb ELSE '{}' END
                                                          || jsonb_build_object(p_field, CASE WHEN p_kind IN ('projects', 'tags') THEN pg_temp.uuids(p_count) ELSE pg_temp.strings(p_count, p_length) END)))
$hlp$;

-- A request whose JSON text has exactly p_bytes bytes, inside every other bound.
CREATE FUNCTION pg_temp.sized(p_bytes int) RETURNS jsonb LANGUAGE plpgsql AS $hlp$
DECLARE v jsonb := pg_temp.request('[]', jsonb_build_object('keywords', jsonb_build_object('include', pg_temp.strings(100, 300), 'match', 'any', 'exclude', pg_temp.strings(100, 290))));
        v_rest int;
BEGIN
  v_rest := p_bytes - octet_length(jsonb_set(v, '{limits,assigned_study_types}', jsonb_build_object('values', pg_temp.strings(30, 10)))::text);
  RETURN jsonb_set(v, '{limits,assigned_study_types}', jsonb_build_object('values', (SELECT jsonb_agg(rpad(i::text || ' ', 10 + v_rest / 30 + (i <= v_rest % 30)::int, 'k')) FROM generate_series(1, 30) i)));
END $hlp$;

-- Two concepts whose terms hold p_count different characters between them.
CREATE FUNCTION pg_temp.characters(p_count int) RETURNS jsonb LANGUAGE sql AS $hlp$
  SELECT jsonb_agg(jsonb_set(pg_temp.one_term(w.t) -> 0, '{ref}', to_jsonb('c' || w.n)) || jsonb_build_object('alternatives', jsonb_build_array(jsonb_build_object('ref', 'a' || w.n, 'text', w.t, 'match', 'words', 'relation', 'literal'))))
    FROM (SELECT i / 80 + 1 AS n, string_agg(chr(19968 + i), '' ORDER BY i) AS t FROM generate_series(0, p_count - 1) i GROUP BY i / 80) w
$hlp$;

-- A concept with letters in both cases, some of them in acronyms.
CREATE FUNCTION pg_temp.cased() RETURNS jsonb LANGUAGE sql AS $hlp$
  SELECT '[{"ref": "c3", "role": "require", "alternatives": [{"ref": "a3", "text": "bBcC", "match": "words", "relation": "literal"}, {"ref": "a4", "text": "B7", "match": "acronym", "relation": "literal"}, {"ref": "a5", "text": "BB", "match": "acronym", "relation": "literal"}]}]'::jsonb
$hlp$;

-- Thirteen terms with p_count characters in all.
CREATE FUNCTION pg_temp.long(p_count int) RETURNS jsonb LANGUAGE sql AS $hlp$
  SELECT jsonb_agg(jsonb_build_object('ref', 'c' || t.c, 'role', 'require', 'alternatives', t.v))
    FROM (SELECT (i + 11) / 12 AS c, jsonb_agg(jsonb_build_object('ref', 'a' || i, 'text', rpad('word' || i, CASE i WHEN 13 THEN p_count - 960 ELSE 80 END, 'xy'), 'match', 'words', 'relation', 'literal')) AS v
            FROM generate_series(1, 13) i GROUP BY 1) t
$hlp$;

CREATE TEMP TABLE bounds (n int GENERATED ALWAYS AS IDENTITY, label text, within jsonb, place text, beyond jsonb, gives text NOT NULL DEFAULT 'ok');
INSERT INTO bounds (label, within, place, beyond) VALUES
  ('6 concepts',              pg_temp.request(pg_temp.many_terms(6, 1)), 'concepts', pg_temp.request(pg_temp.many_terms(7, 1))),
  ('12 terms in a concept',   pg_temp.request(pg_temp.many_terms(1, 12)), 'concepts', pg_temp.request(pg_temp.many_terms(1, 13))),
  ('40 terms in all',         pg_temp.request(pg_temp.many_terms(5, 8)), 'concepts', pg_temp.request(pg_temp.many_terms(5, 8) || (pg_temp.many_terms(6, 1) -> 5))),
  ('1,000 characters in all terms', pg_temp.request(pg_temp.long(1000)), 'concepts', pg_temp.request(pg_temp.long(1001))),
  -- Names count among them, and as the database reads them: this one sign is six letters.
  ('1,000 characters with a name', pg_temp.request(pg_temp.long(994), '{"journals": {"names": ["㌖"]}}'), 'concepts', pg_temp.request(pg_temp.long(995), '{"journals": {"names": ["㌖"]}}')),
  ('100 different characters', pg_temp.request(pg_temp.characters(100)), 'concepts', pg_temp.request(pg_temp.characters(101))),
  ('100 different characters with a name', pg_temp.request(pg_temp.characters(94), '{"journals": {"names": ["㌖"]}}'), 'concepts', pg_temp.request(pg_temp.characters(95), '{"journals": {"names": ["㌖"]}}')),
  -- A letter counts once for both its cases, and once more in an acronym, where a digit does not: b, c, 7 and the B of the acronyms are four.
  ('100 different characters with an acronym', pg_temp.request(pg_temp.characters(96) || pg_temp.cased()), 'concepts', pg_temp.request(pg_temp.characters(97) || pg_temp.cased())),
  ('80 characters in a term', pg_temp.request(pg_temp.one_term(rpad('x', 80, 'y'))), 'concepts', pg_temp.request(pg_temp.one_term(rpad('x', 81, 'y')))),
  ('100 papers on a page',    pg_temp.request(pg_temp.one_term('ghrelin'), '{}', '{"page": {"limit": 100, "offset": 0}}'), 'page.limit', pg_temp.request(pg_temp.one_term('ghrelin'), '{}', '{"page": {"limit": 101, "offset": 0}}')),
  ('at least 1 on a page',    pg_temp.request(pg_temp.one_term('ghrelin'), '{}', '{"page": {"limit": 1, "offset": 0}}'), 'page.limit', pg_temp.request(pg_temp.one_term('ghrelin'), '{}', '{"page": {"limit": 0, "offset": 0}}')),
  ('offset 10,000',           pg_temp.request(pg_temp.one_term('ghrelin'), '{}', '{"page": {"limit": 1, "offset": 10000}}'), 'page.offset', pg_temp.request(pg_temp.one_term('ghrelin'), '{}', '{"page": {"limit": 1, "offset": 10001}}')),
  ('500 ordered ids',         pg_temp.request(pg_temp.one_term('ghrelin'), '{}', '{"include": {"facets": false, "ordered_ids": 500}}'), 'include.ordered_ids', pg_temp.request(pg_temp.one_term('ghrelin'), '{}', '{"include": {"facets": false, "ordered_ids": 501}}')),
  ('500 selected papers',     pg_temp.request('[]', '{}', jsonb_build_object('scope', jsonb_build_object('kind', 'selection', 'paper_ids', pg_temp.uuids(500)))), 'scope.paper_ids', pg_temp.request('[]', '{}', jsonb_build_object('scope', jsonb_build_object('kind', 'selection', 'paper_ids', pg_temp.uuids(501))))),
  ('years 1000 to 2100',      pg_temp.request('[]', '{"years": {"from": 1000, "to": 2100}}'), 'limits.years', pg_temp.request('[]', '{"years": {"from": 1000, "to": 2101}}')),
  ('no year before 1000',     pg_temp.request('[]', '{"years": {"from": null, "to": 1000}}'), 'limits.years', pg_temp.request('[]', '{"years": {"from": null, "to": 999}}')),
  ('6 limits',                pg_temp.request('[]', '{"years": {"from": 2000, "to": null}, "notes": {"present": false}, "authors": {"names": ["Ann"]}, "journals": {"names": ["Obesity"]}, "indexed_age": {"rule": "require_adult"}, "study_design": {"designs": ["review"], "include_unconfirmed": false}}'), 'limits',
                              pg_temp.request('[]', '{"years": {"from": 2000, "to": null}, "notes": {"present": false}, "authors": {"names": ["Ann"]}, "journals": {"names": ["Obesity"]}, "indexed_age": {"rule": "require_adult"}, "study_design": {"designs": ["review"], "include_unconfirmed": false}, "assigned_study_types": {"values": ["RCT"]}}')),
  ('a selection is a limit',  pg_temp.request('[]', '{"years": {"from": 2000, "to": null}, "notes": {"present": false}, "authors": {"names": ["Ann"]}, "journals": {"names": ["Obesity"]}, "indexed_age": {"rule": "require_adult"}}', '{"scope": {"kind": "selection", "paper_ids": []}}'), 'limits',
                              pg_temp.request('[]', '{"years": {"from": 2000, "to": null}, "notes": {"present": false}, "authors": {"names": ["Ann"]}, "journals": {"names": ["Obesity"]}, "indexed_age": {"rule": "require_adult"}, "study_design": {"designs": ["review"], "include_unconfirmed": false}}', '{"scope": {"kind": "selection", "paper_ids": []}}')),
  ('65,536 bytes',            pg_temp.sized(65536), 'request', pg_temp.sized(65537));
INSERT INTO bounds (label, within, place, beyond, gives)
SELECT format(x.label, l.kind, l.field), x.within, 'limits.' || l.kind || CASE WHEN l.field IN ('include', 'exclude') THEN '.' || l.field ELSE '' END, x.beyond,
       CASE WHEN l.kind IN ('projects', 'tags') THEN 'unavailable_reference' ELSE 'ok' END   -- accepted, and then found to name nothing
  FROM (VALUES ('projects', 'include', 100, 36), ('projects', 'exclude', 100, 36), ('tags', 'include', 100, 36), ('tags', 'exclude', 100, 36), ('keywords', 'include', 100, 300), ('keywords', 'exclude', 100, 300),
               ('assigned_study_types', 'values', 100, 300), ('authors', 'names', 6, 80), ('journals', 'names', 6, 80)) AS l(kind, field, most, longest)
 CROSS JOIN LATERAL (VALUES (l.most || ' values in %s %s', pg_temp.listed(l.kind, l.field, l.most, l.longest), pg_temp.listed(l.kind, l.field, l.most + 1, 9)),
                            (l.longest || ' characters in %s %s', pg_temp.listed(l.kind, l.field, 1, l.longest), pg_temp.listed(l.kind, l.field, 1, l.longest + 1))) AS x(label, within, beyond)
 WHERE l.kind NOT IN ('projects', 'tags') OR x.label NOT LIKE '%characters%';
SELECT is(pg_temp.status(b.within) || ' | ' || pg_temp.status(b.beyond), b.gives || ' | 22023 assistant_invalid_request (' || b.place || ')', 'bound: ' || b.label || ' is accepted, one more is refused')
  FROM bounds b ORDER BY b.n;

SELECT is((SELECT octet_length(within::text) || ' ' || octet_length(beyond::text) FROM bounds WHERE label = '65,536 bytes'), '65536 65537', 'control: the two largest requests are one byte apart');

CREATE TEMP TABLE malformed (n int GENERATED ALWAYS AS IDENTITY, place text, request jsonb);
INSERT INTO malformed (place, request)
SELECT 'request', v FROM unnest(ARRAY[NULL, 'null', '[]', '"semaglutide"', '{}']::jsonb[]) v
UNION ALL SELECT 'request', pg_temp.request(pg_temp.one_term('ghrelin')) || v FROM unnest(ARRAY['{"sql": "SELECT 1"}', '{"user_id": "41000000-0000-0000-0000-0000000000a1"}']::jsonb[]) v
UNION ALL SELECT 'version', pg_temp.request(pg_temp.one_term('ghrelin'), '{}', v) FROM unnest(ARRAY['{"version": 2}', '{"version": "1"}']::jsonb[]) v
UNION ALL SELECT 'scope', pg_temp.request(pg_temp.one_term('ghrelin'), '{}', jsonb_build_object('scope', v)) FROM unnest(ARRAY['null', '{}', '{"kind": "everything"}', '{"kind": "selection"}', '{"kind": "library", "paper_ids": []}']::jsonb[]) v
UNION ALL SELECT 'scope.paper_ids', pg_temp.request('[]', '{}', jsonb_build_object('scope', jsonb_build_object('kind', 'selection', 'paper_ids', v)))
            FROM unnest(ARRAY['null', '["x"]', '[null]', '["41000000-0000-0000-0001-000000000001", "41000000-0000-0000-0001-000000000001"]', '["41000000-0000-0000-0001-00000000000A"]']::jsonb[]) v
UNION ALL SELECT 'concepts', pg_temp.request(v) FROM unnest(ARRAY['[]', '{}', '[1]', '[{"ref": "c1", "role": "require", "alternatives": []}]', '[{"ref": "x1", "role": "require", "alternatives": [{"ref": "a1", "text": "ghrelin", "match": "words", "relation": "literal"}]}]',
            '[{"ref": "c1", "role": "maybe", "alternatives": [{"ref": "a1", "text": "ghrelin", "match": "words", "relation": "literal"}]}]']::jsonb[]) v
UNION ALL SELECT 'concepts', pg_temp.request(pg_temp.one_term('ghrelin', v)) FROM unnest(ARRAY['{"match": "regex"}', '{"relation": "same"}', '{"column": "notes"}', '{"text": 7}', '{"text": "  "}', '{"text": "a\u0007b"}', '{"ref": "a0"}']::jsonb[]) v
UNION ALL SELECT 'concepts', pg_temp.request(pg_temp.one_term('ghrelin') || pg_temp.one_term('leptin'))
UNION ALL SELECT p, pg_temp.request('[]', v) FROM (VALUES
  ('limits', '{"abstract": {"like": "%"}}'::jsonb), ('limits.years', '{"years": {"from": 2020}}'), ('limits.years', '{"years": {"from": null, "to": null}}'), ('limits.years', '{"years": {"from": "2020", "to": null}}'),
  ('limits.years', '{"years": {"from": 2020.5, "to": null}}'), ('limits.years', '{"years": {"from": 2021, "to": 2020}}'), ('limits.study_design.designs', '{"study_design": {"designs": ["cohort"], "include_unconfirmed": false}}'),
  ('limits.study_design', '{"study_design": {"designs": ["review"], "include_unconfirmed": "no"}}'), ('limits.indexed_age', '{"indexed_age": {"rule": null}}'), ('limits.notes', '{"notes": {"present": "yes"}}'), ('limits.notes', '{"notes": {"present": true, "text": "secret"}}'),
  ('limits', '{"projects": {"include": [], "match": "any", "exclude": []}}'), ('limits', '{"tags": {"include": ["41000000-0000-0000-0000-0000000000c1"], "match": "none", "exclude": []}}'), ('limits', '{"authors": {"names": ["--"]}}'),
  -- The same value required and excluded.
  ('limits', '{"projects": {"include": ["41000000-0000-0000-0000-0000000000b1"], "match": "any", "exclude": ["41000000-0000-0000-0000-0000000000b1"]}}'),
  ('limits', '{"tags": {"include": ["41000000-0000-0000-0000-0000000000c1"], "match": "all", "exclude": ["41000000-0000-0000-0000-0000000000c2", "41000000-0000-0000-0000-0000000000c1"]}}'),
  ('limits', '{"keywords": {"include": ["Appetite"], "match": "any", "exclude": ["appetite"]}}')) AS w(p, v)
UNION ALL SELECT 'page', pg_temp.request(pg_temp.one_term('ghrelin'), '{}', '{"page": {"limit": 5}}')
UNION ALL SELECT 'page.limit', pg_temp.request(pg_temp.one_term('ghrelin'), '{}', '{"page": {"limit": "5", "offset": 0}}')
UNION ALL SELECT 'page.offset', pg_temp.request(pg_temp.one_term('ghrelin'), '{}', '{"page": {"limit": 5, "offset": -1}}')
UNION ALL SELECT 'include.facets', pg_temp.request(pg_temp.one_term('ghrelin'), '{}', '{"include": {"facets": 1, "ordered_ids": 0}}');
SELECT is(
  (SELECT string_agg(m.n || ': ' || coalesce(pg_temp.status(m.request), 'NULL'), E'\n' ORDER BY m.n) FROM malformed m WHERE pg_temp.status(m.request) IS DISTINCT FROM '22023 assistant_invalid_request (' || m.place || ')'),
  NULL, 'every malformed request is refused with one fixed message and the place of the problem');
SELECT is((SELECT count(*)::int FROM malformed), 54, 'control: fifty-four malformed requests were tried');

SELECT * FROM finish();
ROLLBACK;
