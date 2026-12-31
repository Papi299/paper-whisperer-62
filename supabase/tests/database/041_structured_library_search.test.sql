-- PAPERLUME-AI-RESEARCH-ASSISTANT-001B suite 041 (C65): what
-- public.search_library_structured finds, counts and refuses.
--
--   1. terms: spelling variants, word boundaries, acronyms, punctuation that is
--      a wildcard elsewhere, Hebrew and mixed text; numbers and comparisons; the
--      same terms excluded; terms with nothing to look for;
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

SELECT plan(572);

-- ══ 1. Terms ════════════════════════════════════════════════════════════════
-- Each text is the title of one paper. A term must find exactly the texts in
-- `finds` among those in `finds` and `passes`.
CREATE TEMP TABLE terms (n int GENERATED ALWAYS AS IDENTITY, term text, finds text[], passes text[]);
INSERT INTO terms (term, finds, passes) VALUES
  ('GLP-1',    ARRAY['GLP-1 agonists', 'GLP 1 agonists', 'GLP1 agonists', 'glp-1 signalling', 'GLP–1 with an en dash', 'The hormone –GLP-1– in plasma', 'GLP' || chr(8209) || '1 with a non-breaking hyphen', 'the (GLP-1) axis', 'GLP-1s compared'],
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
  ('CD4+ T cells | CD4(+) T cells | K(+) channels', ARRAY['K[+] channels', 'CD4(+) T cells', 'CD4[+] T cells', 'CD4+ T cells', 'K(+) channels', 'K+ channels'], ARRAY['CD4 and T cells', 'CD4+ / T cells', 'K(+)-dependent channels']),
  -- A bracket behind a blank holds something else, a duration, a count or a remark, unless two parts that stand together follow.
  ('phase 3 | IL-1a', ARRAY['A phase 3 trial', 'Phase(3) data', 'IL-1(a) fell'], ARRAY['A phase (3 months)', 'IL-1 (a cytokine)']),
  ('vitamin D3 trials | phase 3 trials', ARRAY['Vitamin D3 trials', 'Vitamin D(3) trials', 'Phase 3 trials'], ARRAY['Vitamin D (3 trials)', 'Phase (3 trials)']),
  ('PNPLA3 I148M | 5-HT2C | 25-OH-D', ARRAY['PNPLA3 (I148M)', '5-HT (2C) receptors', 'Serum 25 (OH) D'], ARRAY['PNPLA3 (148M)', '5-HT, 2C', '5-HT (2A) receptors']),
  ('neuropeptide Y 3-36', ARRAY['Neuropeptide Y (3-36)', 'Neuropeptide Y 3-36', 'Neuropeptide Y3-36'], ARRAY['Neuropeptide Y (13-36)', 'Neuropeptide Y, 3-36']),
  -- What the term itself has there is always accepted, so a term copied from a paper finds it. Only a term that was cut off at a hyphen may not (ER-, below).
  ('glucagon-like peptide-1 (GLP-1)', ARRAY['Glucagon-like peptide-1 (GLP-1)', 'Glucagon-like peptide 1 [GLP-1]'], ARRAY['Glucagon-like peptide-1', 'Glucagon-like peptide-1, GLP-1']),
  ('25(OH)D',  ARRAY['Serum 25(OH)D', 'Serum 25 (OH) D', 'Serum 25-OH-D'], ARRAY['Vitamin D at 25', 'Serum 25, OH, D']),
  ('vitamin D(3) | =CYP3 [A]', ARRAY['Vitamin D (3)', 'Vitamin D3', 'CYP3 (A)', 'CYP3A'], ARRAY['Vitamin D, 3 times', 'CYP3 As a Target']),
  -- A comparison belongs to the term, so this one no longer finds a text without it.
  ('BMI (>= 30)', ARRAY['BMI (>= 30)', 'BMI >= 30', 'BMI ≥30'], ARRAY['BMI 30', 'BMI < 30', 'BMI -- <=> 30', 'BMI -- >= 30', 'BMI of 30']),
  ('receptor(****) gene', ARRAY['Receptor(****) gene'], ARRAY['Receptor(*****) gene']),
  ('SGLT(2)is | GLP-(1)s', ARRAY['SGLT(2)is', 'GLP-(1)s'], ARRAY['SGLT2i', 'GLP-1']),
  -- People type an x for the multiplication sign, which needs no blanks.
  ('G×E | gene x environment | sex X age', ARRAY['G×E', 'G × E', 'GxE', 'Gene×environment', 'Gene × environment', 'Sex×age'], ARRAY['Gene environment', 'Gene-environment', 'Se××age']),
  ('S × T | A×A | A×N', ARRAY['S × T interaction', 'SxT interaction', 'A x A mice', 'An A × N design'], ARRAY['S and T cells', 'S T interaction', 'An apple']),
  ('4x4 min',  ARRAY['4 × 4 min', '4×4 min', '4 x 4 min', '4X4 min'], ARRAY['4 by 4 min', '4 4 min']),
  ('4 × 4 min | 2×2×2×2×2×2 | 10 × (3-5)', ARRAY['4 × 4 min', '4×4 min', '4 x 4 min', '4X4 min', 'A 2 × 2 × 2 × 2 × 2 × 2 trial', 'Sets of 10×3-5'], ARRAY['4 by 4 min', '4 4 min', '10 3-5']),
  -- At either end of a term an x keeps its blank, and the sign counts beside a number only: 100× no longer finds "100-fold".
  ('Gen X | X chromosome | ×10⁶ cells | magnification 100×', ARRAY['Gen X adults', 'The X chromosome', '2×10⁶ cells', '2 x 10^6 cells', 'Magnification 100×', 'Magnification 100 x', 'Magnification 100 X'], ARRAY['Magnification 100 xylophones', 'Max 10⁶ cells', 'GenX in drinking water', 'An Xchromosome', '2×10⁵ cells', 'Magnification 100-fold']),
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
  ('patients … adult', ARRAY['Patients … adult', 'Patients ... adult', 'Patients, adult', 'Patients adult'], ARRAY['Patients and adult']),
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
  ('Ozempic™ pen | Wegovy℠ pen', ARRAY['Ozempic™ pen', 'Ozempic® pen', 'Ozempic pen', 'Wegovy pen'], ARRAY['OzempicTM pen', 'WegovySM pen']),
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
  -- Other punctuation stands for one to three signs, but not between two numbers. There it used to, and a range found the decimal.
  ('Diabetes Mellitus, Type 2', ARRAY['Diabetes Mellitus, Type 2', 'Diabetes Mellitus Type 2', 'Diabetes Mellitus - Type 2'], ARRAY['Diabetes Mellitus -- Type 2', 'Diabetes Mellitus or Type 2']),
  ('2-5',      ARRAY['Aged 2-5', 'Aged 2–5'], ARRAY['Aged 2.5', 'Aged 25', 'Aged 2 to 5', 'Aged 2 (-5 °C)']),
  ('=AN',      ARRAY['AN patients', 'Patients with (AN)'], ARRAY['An approach', 'an approach', 'ANOVA']),
  ('=RCT',     ARRAY['An RCT', 'Three RCTs'], ARRAY['rct in lower case', 'RCTX', 'RCTS']),
  ('=T2D | =T-2D', ARRAY['T2D and appetite', 'T2D-associated'], ARRAY['t2d in lower case', 'T2DM', '3 T (2D images)']),
  -- Signs that are wildcards or operators in LIKE, in regular expressions or in full-text queries.
  ('sema%',        ARRAY['sema'], ARRAY['semaglutide-treated mice', 'Oral SEMAGLUTIDE']),
  ('sema.*tide',   ARRAY['sema - tide'], ARRAY['semaglutide-treated mice']),
  ('p_value',      ARRAY['The p_value', 'A p-value', 'a p value'], ARRAY['pxvalue', 'pvalue']),
  ('(semaglutide', ARRAY['Oral SEMAGLUTIDE'], ARRAY['Liraglutide']),
  ('<GLP-1> | <GIP> or <PYY>', ARRAY['GLP-1 agonists', '<GIP> or <PYY>'], ARRAY['GLP-2 agonists', 'GIP or PYY', 'GIP> or <PYY']),
  ('a1 b2 c3 d4 e5', ARRAY['A1 B2 C3 D4 E5'], ARRAY['A1 B2 C3 D4']),   -- ten parts, the most a term may have
  ('obesity & hunger', ARRAY['Obesity & hunger'], ARRAY['Obesity', 'hunger & obesity']),
  ('\m[a-z]+\M', ARRAY['m [a-z]+ m'], ARRAY['m a-z m', 'Oral SEMAGLUTIDE', 'Obesity']),
  -- Hebrew and mixed text. A prefix letter makes another word.
  ('תיאבון',   ARRAY['ויסות תיאבון ושובע', 'תיאבון־יתר'], ARRAY['התיאבון', 'Appetite']),
  ('ד"ש לחולים', ARRAY['ד״ש לחולים', 'ד"ש לחולים'], ARRAY['ד ולחולים']),
  ('GLP-1 והשמנה', ARRAY['טיפול ב-GLP-1 והשמנה'], ARRAY['השמנה ו-GLP-1', 'GLP-1 agonists']);

-- Numbers and comparisons. A number is found whole and with the signs of the term, never as a part of another one:
-- a decimal, a range, a ratio, a fraction and a comparison are five things. Every spelling of one sign is that sign.
INSERT INTO terms (term, finds, passes) VALUES
  ('2.5 mg',   ARRAY['Semaglutide 2.5 mg', 'Semaglutide 2.5mg', 'Semaglutide 2·5 mg', 'Semaglutide (2.5-mg)'],
               ARRAY['Doses of 2–5 mg', 'Doses of 2-5 mg', 'Doses of 2,5 mg', 'A 2:5 mg mix', 'A 2/5 mg mix', 'Doses of 12.5 mg', 'Doses of 2.55 mg', 'Step 1.2.5 mg', 'In phase 2. 5 mg']),
  -- Each of the dashes.
  ('2–5 mg',   ARRAY(SELECT 'Doses of 2' || chr(d) || '5 mg' FROM unnest(ARRAY[45, 727, 1418, 1470, 5120, 6150, 8208, 8209, 8210, 8211, 8212, 8213, 8275, 8315, 8331, 8722, 11799, 11802, 11834, 11835, 11840, 11869, 12336, 12448, 65073, 65074, 65112, 65123, 65293]) d) || ARRAY['Doses of 2 – 5 mg', 'Doses of 2 –5 mg'],
               ARRAY['Semaglutide 2.5 mg', 'A 2:5 mg mix', 'A 2/5 mg mix', 'Doses of 2, 5 mg', 'Doses of 2 5 mg', 'Doses of 25 mg', 'Doses of 12–5 mg', 'Doses of 2–5.5 mg', 'Doses of 2.2–5 mg']),
  ('5 mg',     ARRAY['A 5 mg dose', 'A 5-mg dose', '5mg daily', '•5 mg daily', 'Semaglutide – 5 mg', 'Semaglutide (5 mg)', 'In 2019, 5 mg', '2 mg/5 mg', 'In week 12 5 mg daily', 'A drug--5 mg daily', 'A dose...5 mg daily', 'A dose ...5 mg daily', 'Within +/-5 mg', 'From 10％-5 mg', 'From 10‰-5 mg', 'Adults aged 65+ 5 mg daily', 'Doses of 2;5 mg', 'Doses of 2&5 mg', 'Dose :5 mg', 'Group 2=5 mg', 'Group 2>5 mg', 'Lidocaine 2%5 mg', 'Within ±5 mg', 'With 1,25(OH)2-5 mg daily'],
               ARRAY['Semaglutide 2.5 mg', 'Doses of 2,5 mg', 'Doses of 0·5 mg', 'Doses of .5 mg', 'Doses of 2–5 mg', 'Doses of 2 – 5 mg', 'A 2/5 mg mix', 'A 2:5 mg mix', 'A 2 : 5 mg mix', 'Doses of 15 mg', '10 ± 5 mg', '10 +/- 5 mg', '10 (±5 mg)', '65 + 5 mg', 'Doses of 2~5 mg', 'Doses of 2 ∼ 5 mg', 'Doses of 2…5 mg', 'Doses of 2...5 mg', 'With 10(3) ± 5 mg', 'With 10(3) +/- 5 mg', 'With 10^(3) (±5 mg)', 'Doses of 2•5 mg', 'Doses of 2‧5 mg', 'Doses of 2' || chr(8228) || '5 mg', 'Doses of 2÷5 mg', 'Doses of 2₊5 mg', '4 × 5 mg', '4 x 5 mg', '10 ⁺/⁻ 5 mg', 'A change of −5 mg', 'A change of (-5 mg)', 'A change of [-5 mg]', 'A change of ＋-5 mg', 'A change of ⁺-5 mg', 'A change,-5 mg', 'Change:[-5 mg]', 'From 10 mg-−5 mg', 'A drug-–5 mg', 'A drug–-5 mg', 'Doses <.5 mg', 'From 2 – +5 mg', 'From 2/-5 mg', 'From 2/±5 mg', '(-5 mg) a day', '-5 mg', '.5 mg', '·5 mg', '，5 mg', '+-5 mg']),
  ('drug--5 mg', ARRAY['A drug--5 mg daily', 'A drug-5 mg', 'A drug 5 mg', 'A drug-−5 mg', 'A drug––5 mg'], ARRAY['A drug: -5 mg', 'A drug -5 mg']),
  ('drug -- 5 mg', ARRAY['A drug -- 5 mg daily', 'A drug--5 mg', 'A drug – 5 mg', 'A drug 5 mg'], ARRAY['A drug-−5 mg', 'A drug––5 mg', 'A drug -5 mg']),
  ('−8.3 kg-−2.1 kg', ARRAY['CI −8.3 kg-−2.1 kg', 'CI −8.3 kg–−2.1 kg', 'CI -8.3 kg--2.1 kg'], ARRAY['CI 8.3 kg-−2.1 kg', 'CI −8.3 kg, −2.1 kg']),
  -- Abstracts of the 1970s write a range with two hyphens. Neither number of it stands alone, also where two hyphens stand before the range.
  ('30 days | 24 h | aged 40 | PM2.5 | 10^7 cells | 6 mg', ARRAY['A hospital stay--30 days', 'A stay--17 to 30 days', 'CK-MB--24 h later', 'Aged 40--a cohort', 'PM2.5--a pollutant', 'PM2.5- <10 cases', 'PM2.5... 10 cities', 'PM2.5-- 10 cities', 'With 10(7) cells', '5-/6-mg doses', 'From 5 mg--6 mg'],
               ARRAY['After 17--30 days', 'After 17 -- 30 days', 'After 17––30 days', 'A stay--17-30 days', 'A stay--17--30 days', 'A stay––17–30 days', 'CK-MB--18-24 h later', 'Aged 40--50', 'Aged 40 -- 50', 'Aged 40––50', 'PM2.5--10', 'PM2.5-−10', '10(6)--10(7) cells', '5--6 mg', 'From −10–−6 mg', 'From 10 mg–−6 mg', '5 ... 6 mg', 'PM2.5–<10', 'PM2.5–≤ 10', 'PM2.5-~10', 'PM2.5–.5']),
  -- One dash in the term finds such a range too, unless the first number has a minus: the second hyphen could be another one.
  ('17-30 days | -12-20 °C | 3--4 weeks | 25-<35 kg', ARRAY['After 17-30 days', 'After 17--30 days', 'After 17 -- 30 days', 'A stay--17--30 days', 'At -12-20 °C', 'At −12–20 °C', 'After 3--4 weeks', '25-<35 kg', '25--<35 kg'],
               ARRAY['From -17--30 days', 'After 17---30 days', 'After 3---4 weeks', 'After 17–−30 days', 'At -12--20 °C', 'After 3-4 weeks']),
  -- What counts there is the first number of a row, with all that belongs to it. The minus of a power is none of its own.
  ('-2.5-1.0 SD | -1,000-2,000 m | ≥-12-20 °C | -$300-$500 | -5-10-15 °C | -5 °C for 17-30 days', ARRAY['At -5 °C for 17-30 days', 'At -5 °C for 17--30 days', 'At -2.5-1.0 SD', 'At −2.5 – 1.0 SD', 'At -1,000-2,000 m', 'At ≥-12-20 °C', 'A cost of -$300-$500', 'At -5-10-15 °C'],
               ARRAY['At -2.5--1.0 SD', 'At -1,000--2,000 m', 'At ≥-12--20 °C', 'A cost of -$300--$500', 'At -5-10--15 °C', 'At -5--10-15 °C']),
  ('10(-9)-10(-5) M | 3-6-9 months | 0.5-1.0-2.0 mg | ≥17-30 days', ARRAY['With 10(-9)-10(-5) M', 'With 10(-9)--10(-5) M', 'With 10⁻⁹--10⁻⁵ M', 'After 3--6--9 months', 'After 3-6--9 months', 'After 3–6–9 months', 'Doses of 0.5--1.0--2.0 mg', 'After ≥17--30 days'],
               ARRAY['With 10(-9)--10(-6) M', 'With 10(9)--10(5) M', 'After 3--6--8 months', 'After 17--30 days']),
  -- Text copied from a PDF may hold two hyphens for one.
  ('IL-6 | type 2 diabetes | SARS-CoV-2 | 17-30 days | GLP‐1', ARRAY['The IL-' || chr(8208) || '6 level', 'In type-' || chr(8208) || '2 diabetes', 'With SARS-' || chr(8208) || 'CoV-' || chr(8209) || '2', 'After 17-' || chr(8208) || '30 days', 'After 17' || chr(8209) || chr(8209) || '30 days', 'GLP' || chr(8208) || '-1 agonists', 'GLP' || chr(8208) || chr(8208) || '1 agonists'],
               ARRAY['The IL-−6 level', 'In type-–2 diabetes', 'After -17-' || chr(8208) || '30 days', 'GLP–−1 agonists', 'GLP' || chr(8208) || '−1 agonists']),
  -- The ends of a range may have a sign or a point of their own. Neither is found alone then either.
  ('-20 °C | +15 kg | .34 M | ±12 mg | CI 0.77 | aged -12 | p .95 | ≤-18 °C', ARRAY['Stored at -20 °C', 'From -80 to -20 °C', 'In 2019. -20 °C was used', 'At 15 °C–-20 °C', 'A gain of +15 kg', 'With .34 M', 'With .12, .34 M', 'Of ±12 mg', 'CI 0.77, -0.22', 'Aged -12', 'P .95', 'At ≤-18 °C'],
               ARRAY['At 15--20 °C', 'From -80–-20 °C', 'From −80 – −20 °C', 'From -80 - -20 °C', 'From -5–+15 kg', 'From -5 – +15 kg', 'With .12-.34 M', 'With .12 – .34 M', 'With 0.12 – .34 M', 'With .12/.34 M', 'From 10 – ±12 mg', 'CI 0.77–-0.22', 'CI 0.77 – −0.22', 'A load of 10(-3) – +15 kg', 'From 10(-3) – -20 °C', 'Aged -12 – -10', 'Aged -12–+10', 'Aged -12...-10', 'Aged -12 ... +10', 'P .95-.97', 'P .95 – .97', 'From -30 – ≤-18 °C']),
  ('-12 °C | <.95 M | <,96 M | -$500 a day | +$600 a day', ARRAY['At -12 °C', 'With <.95 M', 'With <,96 M', 'A change of -$500 a day', 'A change of +$600 a day', 'From $100 to -$500 a day'],
               ARRAY(SELECT 'At -20' || form || '-12 °C' FROM unnest(ARRAY['-', '–', '~', '∼', '～', '〜', '˜', '…', '÷', ' – ', '..', '...', ' ... ']) form) || ARRAY['With .12–<.95 M', 'With ,12–<,96 M', 'From -$800–-$500 a day', 'From $100 – +$600 a day']),
  -- Where both ends of a range have their unit, each is a number of its own.
  ('15% loss', ARRAY['A 15% loss', 'A 10%-15% loss', 'A 10%–15% loss', 'A 10% – 15% loss', 'Of 20°-15% loss'], ARRAY['A 10-15% loss', 'A 10 – 15% loss', 'A -15% loss', 'A 10%-−15% loss', 'A change (-15% loss)']),
  ('loss of 10%', ARRAY['A loss of 10%', 'A loss of 10%-15%', 'A loss of 10% – 15%'], ARRAY['A loss of 10-15%', 'A loss of 10', 'A loss of -10%']),
  ('500 kcal', ARRAY['A 500 kcal deficit', 'A 500-kcal deficit', 'By week 12: 500 kcal', 'In 2019 500 kcal', 'With GLP–1 500 kcal less'],
               ARRAY['A 1,500 kcal diet', 'A 1.500 kcal diet', 'A 1 500 kcal diet', 'A 1' || chr(160) || '500 kcal diet', 'A 1' || chr(8239) || '500 kcal diet', 'A 1''500 kcal diet', 'A 1’500 kcal diet', 'A 1500 kcal diet', 'A 21 500 kcal diet', '1 500 kcal', 'Diets of 1 200–1 500 kcal']),
  -- Whether 1,500 and 1.500 are thousands or decimals depends on where a paper was written. The search does not guess: each finds its own spelling.
  ('1,500 kcal', ARRAY['A 1,500 kcal diet', 'A 1，500 kcal diet'], ARRAY['A 1.500 kcal diet', 'A 1 500 kcal diet', 'A 1500 kcal diet', 'A 1.5 kcal diet', 'A 500 kcal deficit', 'A 21,500 kcal diet', 'Diet 1, 500 kcal']),
  ('1.500 kcal | 1 500 kcal', ARRAY['A 1.500 kcal diet', 'A 1 500 kcal diet', 'A 1  500 kcal diet', 'A 1' || chr(160) || '500 kcal diet'], ARRAY['A 1,500 kcal diet', 'A 1500 kcal diet', 'A 1-500 kcal diet', 'A 500 kcal deficit']),
  ('1500 kcal', ARRAY['A 1500 kcal diet'], ARRAY['A 1,500 kcal diet', 'A 1.500 kcal diet', 'A 1 500 kcal diet', 'A 11500 kcal diet']),
  ('HbA1c > 7%', ARRAY['HbA1c > 7%', 'HbA1c >7%', 'HbA1c>7%', 'HbA1c (> 7 %)', 'HbA1c > [7%]', 'HbA (1c) > 7%', 'HbA1c: >7%', 'HbA1c＞7％', 'HbA1c >' || chr(8206) || '7%'], ARRAY['HbA1c < 7%', 'HbA1c＜7％', 'HbA1c ≥ 7%', 'HbA1c >= 7%', 'HbA1c = 7%', 'HbA1c 7%', 'HbA1c > 7.5%', 'HbA1c > 70%', 'HbA1c > 7 mmol']),
  ('HbA1c < 7%', ARRAY['HbA1c < 7%', 'HbA1c <7%', 'HbA1c＜7%'], ARRAY['HbA1c > 7%', 'HbA1c ≤ 7%', 'HbA1c <= 7%', 'HbA1c 7%']),
  ('HbA1c > 7', ARRAY['HbA1c > 7', 'HbA1c > 7%', 'HbA1c > 7.'], ARRAY['HbA1c > 7.5%', 'HbA1c > 7,5%', 'HbA1c > 7–8%', 'HbA1c > 7 - 8%', 'HbA1c > 7/8', 'HbA1c > 70%']),
  ('≥5 mg',    ARRAY['Doses ≥5 mg', 'Doses ≥ 5 mg', 'Doses >=5 mg', 'Doses >= 5 mg', 'Doses > or = 5 mg', 'Doses ⩾5 mg', 'Doses ≧5 mg'], ARRAY['Doses ≤5 mg', 'Doses <= 5 mg', 'Doses >5 mg', 'Doses =5 mg', 'Doses of 5 mg', 'Doses ≥ -5 mg', 'Doses ≥2.5 mg', 'Doses ≥5.5 mg', 'Doses ≥15 mg']),
  ('≤5 mg | </= 6 mg | > 8 mg', ARRAY['Doses ≤5 mg', 'Doses <= 5 mg', 'Doses < or = 5 mg', 'Doses ⩽5 mg', 'Doses ≦5 mg', 'Doses ≤6 mg', 'Doses >8 mg'], ARRAY['Doses => 8 mg', 'Doses ≥5 mg', 'Doses >= 5 mg', 'Doses <5 mg', 'Doses of 5 mg']),
  ('≈5 mg | ≫7 mg', ARRAY['Doses ~5 mg', 'Doses ≈ 5 mg', 'Doses ≫7 mg'], ARRAY['Doses of 5 mg', 'Doses ≥5 mg', 'Doses >7 mg', 'Doses ≪7 mg']),
  ('1:2 ratio', ARRAY['A 1:2 ratio', 'A 1 : 2 ratio', 'A 1∶2 ratio'], ARRAY['A 1.2 ratio', 'A 1/2 ratio', 'A 1-2 ratio', 'A 12 ratio', 'A 11:2 ratio', 'A 1:1:2 ratio', 'A 1:2:1 ratio', 'A 1(:2) ratio']),
  ('1/2 dose | 1 / 3 dose', ARRAY['A 1/3 dose', 'A 1/2 dose', 'A 1 / 2 dose', 'A 1⁄2 dose', 'A 1∕2 dose', 'With GLP-1 1/2 dose', 'In 2019 1/2 dose'], ARRAY['A 1.2 dose', 'A 1:2 dose', 'A 1-2 dose', 'A 11/2 dose', 'A 1/2/3 dose', 'A 2 dose', 'A 1 1/2 dose', 'A 1 1 / 3 dose', 'A 12 1 / 2 dose']),
  ('10/day | 5-10 mg', ARRAY['In week 2 10/day', 'In group 2 5-10 mg'], ARRAY['2.10/day', '2/10/day', '2.5-10 mg', '5-10.5 mg']),
  ('1.2 dose', ARRAY['A 1.2 dose', 'A 1·2 dose', 'A 1⋅2 dose', 'A 1∙2 dose', 'A 1．2 dose'], ARRAY['A 1/2 dose', 'A 1:2 dose', 'A 1–2 dose', 'A 1,2 dose', 'A 1. 2 dose', 'A 1.1.2 dose']),
  ('5–10%',    ARRAY['A 5–10% loss', 'A 5-10 % loss'], ARRAY['A 5.10% loss', 'A 5–10 kg loss', 'A 15–10% loss', 'A 5–10.5% loss', 'A 10% loss']),
  ('18.5–24.9 kg/m²', ARRAY['18.5–24.9 kg/m2', '18·5-24·9 kg/m²'], ARRAY['18.5–24.95 kg/m2', '8.5–24.9 kg/m2', '18.5 24.9 kg/m2', '18.5/24.9 kg/m2']),
  ('2, 5 and 10 mg | step 1. 2 trials', ARRAY['Doses of 2, 5 and 10 mg', 'Step 1. 2 trials'], ARRAY['Doses of 2.5 and 10 mg', 'Doses of 2,5 and 10 mg', 'Doses of 2-5 and 10 mg', 'Step 1.2 trials']),
  -- The upper end of a range may have a comparison of its own.
  ('30–<35 kg | <45 kg', ARRAY['30–<35 kg', '30 - < 35 kg', 'BMI <45 kg'], ARRAY['30–35 kg', '30 <35 kg', 'BMI 40–<45 kg', 'BMI 40 – <45 kg']),
  ('BMI 31 | 35 kg', ARRAY['BMI 31, not 35 kg'], ARRAY(SELECT 'BMI 31–' || form || '35 kg' FROM unnest(ARRAY['<', '=', '~', '＜', '＝', '～', '〜', '﹤', '﹦', '⁼', '₌', '≤', '⩽', '< or= ', '＜ or = ', '˜', chr(8206), '-', '−', '+', '⁺', '₊', '＋', '﹢', '˖', '±', '∓', '+/-', '-/+', '+/−', '＋／-', '.', '·', '⋅', '∙', '．', '-.']) form)),
  -- A comma right behind a hyphen, a sign or a quote only separates. Behind a blank or a word it may be a decimal sign.
  ('18-month | 30 min | 5-HT2C', ARRAY['6-,12-,18-month results', '20%,30 min later', 'CD4+,30 min', '“DA”,5-HT2C', '"DA",5-HT2C', '6–,12–,18-month data'], ARRAY['6,18-month results', ',30 min', 'Of ,30 min', '2,5-HT2C']),
  ('K+,15 mM | vol%,16 mM | "DA",15-HT | pre-,17 min | rest,18 min | CD45RA-,19 mM | Lep+/+,20 mM | CD45RA+,21 mM | Lep-/-,22 mM', ARRAY['CD45RA-, 19 mM', 'Lep+/+, 20 mM', 'CD45RA+, 21 mM', 'Lep-/-, 22 mM', 'K+, 15 mM', 'Vol%, 16 mM', '"DA", 15-HT', 'Pre-, 17 min', 'Rest, 18 min'], ARRAY['K,15 mM', 'Vol,16 mM']),
  -- A blank joins three digits to a number of up to three, and to no year.
  ('in 2019 | n = 12 | n = 345', ARRAY['In 2019 123 patients', 'In 2019 1/2 dose', 'With n = 12', 'With n = 345'], ARRAY['In 2019.5', 'In 2019–20', 'With n = 12 500', 'With n = 345 678']),
  ('5e8 CFU | CYP2E1 | 6E8 cells | 7 E-1 cells', ARRAY['5e8 CFU', '5E8 CFU', 'CYP2E1', 'CYP2E-1', '6e8 cells', '7E1 cells'], ARRAY['5e-8 CFU', '5E−8 CFU', '15e8 CFU', '6E-8 cells', '7E-1 cells']),
  -- Two primes are typed as one sign or as two.
  ('2″,6″-diol | 3'''',7''''-diol', ARRAY['2″,6″-diol', '2'''',6''''-diol', '2",6"-diol', '3″,7″-diol'], ARRAY['2,6-diol', '3,7-diol', '2″-6″-diol', '2″,16″-diol']),
  ('p < .05 | p > .01 | p = .02', ARRAY['P﹤.05', 'P﹥.01', 'P﹦.02'], ARRAY['P .05', 'P﹥.05', 'P﹤.01', 'P .02']),
  ('30% protein | 65+ years', ARRAY['A 30% protein diet', 'A 30 %-protein diet', 'Adults 65+ years'], ARRAY['30 protein bars', 'A 0.30% protein diet', 'A 20-30% protein diet', 'Adults 65 years']),
  ('$500 cost | £600 cost | ¥700 cost | ₪800 cost', ARRAY['A $500 cost', 'A $ 500 cost', 'A £600 cost', 'A ¥700 cost', 'A ₪800 cost', 'Of <$500 cost', 'Of >$500 cost', 'With =£600 cost', 'A drug-$500 cost', 'Within ±$500 cost', 'Within +/-$500 cost', 'Within −／⁺$500 cost'], ARRAY['A mean of $5,000 ± $500 cost', 'A mean of $5,000 +/-$500 cost', 'From $300--$500 cost', 'From $300 – $500 cost', 'From $300…$500 cost', 'Of 3 × $500 cost', 'Of $9/-$500 cost', 'From −$700–−$500 cost', 'From $300-−$500 cost', 'A −$500 cost', 'A €500 cost', 'A 500 cost', 'A 600 cost', 'A 700 cost', 'A 800 cost', 'A $1,500 cost', 'A $500.50 cost']),
  ('37 °C | 5‰ salt', ARRAY['At 37 °C', 'At 37°C', 'At 37ºC', 'At 37 ˚C', 'At 37 ∘C', 'At 37◦C', 'A 5‰ salt'], ARRAY['At 37 C', 'At 37.5 °C', 'A 5 salt', 'A 5% salt']),
  ('25 °C | 38 C', ARRAY['Stored at 20˚-25˚C', 'Stored at 20∘-25 °C', 'Stored at 20◦–25 °C', 'At 38 C'], ARRAY['At -25˚C', 'At 20-25˚C', 'At 38 ˚C', 'At 38 ∘C', 'At 38 ◦C']),
  ('-25 °C',   ARRAY['At -25˚C'], ARRAY['Stored at 20˚-25˚C', 'Stored at 20∘-25 °C', 'Stored at 20◦–25 °C']),
  ('UGT1A1 *28 | *04 allele', ARRAY['UGT1A1 *28 carriers', 'UGT1A1*28 carriers', 'UGT1A1(*)28 carriers', 'A *04 allele', 'HLA-DRB1*04 alleles'], ARRAY['UGT1A1 28 days later', 'UGT1A1 (28) and UGT2B7', 'The 04 allele']),
  ('38ºC | 39 ˚C | CYP2C19*2 | CYP2C9∗3 | CYP2D6⁎4 | CYP3A5(*)3', ARRAY['CYP2D6*4', 'At 38°C', 'At 38ºC', 'At 39 °C', 'CYP2C19*2', 'CYP2C19∗2', 'CYP2C19⁎2', 'CYP2C19＊2', 'CYP2C19(*)2', 'CYP2C9*3', 'CYP3A5*3'], ARRAY['At 38 C', 'CYP2C19-2', 'CYP2C192', 'CYP2C19*22', 'CYP2C9 3', 'CYP3A5 3']),
  ('Fahrenheit | angle 45 | temperature (ºC)', ARRAY['Temperature (ºC)', 'Temperature (°C)', 'At 98°Fahrenheit', 'At 98ºFahrenheit', 'An angle 45°', 'An angle 45º'], ARRAY['An angle 45.5°', 'An angle -45°']),
  ('10^6 cells | n = 4 | 7 mg', ARRAY['Some 10^6 cells', 'With n = 4', 'A 7 mg dose'],
               ARRAY(SELECT '5' || form || '10^6 cells' FROM unnest(ARRAY['*', '∗', '⁎', '＊', ' * ', ' ∗ ', ' ⁎ ', ' ＊ ']) form) || ARRAY['With n = 4⁎5', 'With n = 4＊5', 'With n = 4 ＊ 5', '2⁎7 mg', '2＊7 mg']),
  ('10(4·5) TCID50 | 10^5.5 PFU | dose of 10', ARRAY['Some 10(4·5) TCID50', 'Some 10(4.5) TCID50', 'Some 10^5·5 PFU', 'Some 10(5⋅5) PFU', 'Some 10(5∙5) PFU', 'Some 10(5．5) PFU', 'A dose of 10 mg'],
               ARRAY['A dose of 10(4·5) mg', 'A dose of 10(4⋅5) mg', 'A dose of 10(4∙5) mg', 'A dose of 10(4．5) mg', 'A dose of 10(4.5) mg', 'Some 10(4) TCID50']),
  -- A term that begins with = finds no >= or <=, and one that begins with > or < no => or =<. (The ~ keeps the = from the helper.)
  ('~= 5 mg | ~=24 | > 8 mg | < 9 mg', ARRAY['Doses = 5 mg', 'Doses ＝ 5 mg', 'BMI=24', 'BMI⁼24', 'Doses > 8 mg', 'Doses < 9 mg'],
               ARRAY(SELECT 'Doses ' || form || ' 5 mg' FROM unnest(ARRAY['> or =', '>/=', '< or =', '</=', '> =', '>=', '<=', '＞＝', '＜ or ＝', '==', '=＝', '≥', '!=', '!＝']) form)
               || ARRAY['BMI>=24', 'BMI＞＝24', 'BMI 24', 'Doses => 8 mg', 'Doses ＝> 8 mg', 'Doses ⁼> 8 mg', 'Doses >> 8 mg', 'Doses << 9 mg', 'Doses ＜＜ 9 mg']),
  -- Before any other comparison, = is a sign of its own.
  ('~~500 patients | ±50 mm | ≥30 kg | ≤40 kg | <20 mg', ARRAY['A cohort (N=~500 patients)', 'Error=±50 mm', 'BMI＝≥30 kg', 'BMI=≤40 kg', 'Of <20 mg'], ARRAY['Of =<20 mg', 'Of <~500 patients', 'Of 50 mm']),
  -- Comparisons that are typed in a second form, each found in the first.
  ('≧12 mg | ⩾13 mg | ≦14 mg | ⩽15 mg | ∼16 mg | ≈17 mg', ARRAY['≥12 mg', '≥13 mg', '≤14 mg', '≤15 mg', '~16 mg', '~17 mg'], ARRAY['12 mg', '>13 mg', '14 mg', '<15 mg', '16 mg', '17 mg']),
  -- A range may have blanks around its dash, or a tilde instead. What follows a comma, or a deviation, is another number.
  ('BMI 30 | dose of 1 | dose of 10', ARRAY['BMI 30 kg/m2', 'BMI 30, 35', 'A dose of 1, 2 or 3 mg', 'A dose of 10 mg', 'BMI 30(5)'],
               ARRAY['BMI 30–<35', 'BMI 30 - < 35', 'BMI 30–≤35', 'BMI 30…35', 'BMI 30...35', 'A dose of 10(6) cells', 'A dose of 10^-6 M', 'BMI 30–35', 'BMI 30 – 35', 'BMI (30 – 35)', 'BMI 30 - 35', 'BMI 30~35', 'BMI 30 ∼ 35', 'BMI 30:35', 'BMI 30.5', 'A dose of 1 500 kcal', 'A dose of 1 500', 'A dose of 1⅓ mg', 'A dose of 1 1/2 mg', 'A dose of 10^6 cells', 'A dose of 10 ^ 6 cells', 'A dose of 10 × 5 mg', 'A dose of 1''500 kcal', 'A dose of 1’500 kcal']),
  ('n = 10',   ARRAY['With n = 10', 'With n = 10 ± 5', 'With n = 10, 4', 'With n = 10 5000 steps later'], ARRAY['With n = 10½', 'With n = 10 ½', 'With n = 10 500']),
  ('1''500 kcal | 1’600 kcal', ARRAY['A 1''500 kcal diet', 'A 1’500 kcal diet', 'A 1''600 kcal diet'], ARRAY['A 1,500 kcal diet', 'A 1500 kcal diet', 'A 600 kcal deficit']),
  ('25 (10–50) years | 12 [30] 14 cases', ARRAY['25 (10–50) years', '25 [10–50] years', '12 (30) 14 cases', '12 [30] 14 cases'], ARRAY['25, 10–50 years', '25 10–50 years', '12, 30, 14 cases']),
  ('No.5 cohort | omega-3™ 1000 mg', ARRAY['No.5 cohort', 'No. 5 cohort', 'No 5 cohort', 'Omega-3™ 1000 mg', 'Omega-3℠ 1000 mg', 'Omega-3® 1000 mg', 'Omega-3 1000 mg'], ARRAY['Omega-31000 mg', 'No.15 cohort', 'No. 2.5 cohort']),
  -- Other punctuation in a term stands for no sign that counts. A sign may also belong to the word before it.
  ('aged, 65 | cost: 500 | 65, men', ARRAY['Aged, 65 or more', 'Aged: 65', 'Cost: 500', 'Of 65, men'], ARRAY['Aged > 65', 'Aged ~65', 'Aged +65', 'Aged ＋65', 'Aged ⁺65', 'Aged%, 65', 'Aged％, 65', 'Aged, -65', 'Cost $500', 'Cost: $500', 'Of 65+ men', 'Of 65% men']),
  ('K+, 5 mM | Na+ 6 mM | K+ - 8 mM', ARRAY['K+, 5 mM', 'Na+, 6 mM', 'K⁺: 5 mM', 'K+ (5 mM)', 'K+ [5 mM]', 'K(+) (5 mM)', 'K+ - 8 mM', 'K+ 8 mM'], ARRAY['K, 5 mM', 'K+, 2.5 mM', 'K+, -5 mM', 'K+ (-5 mM)', 'K+, .5 mM', 'K+ -8 mM']),
  ('Ca2+ ("free") levels | leptin ↑, 5 mg', ARRAY['Ca2+ ("free") levels', 'Leptin ↑, 5 mg'], ARRAY['Ca2 ("free") levels', 'Leptin ↓, 5 mg', 'Leptin, 5 mg', 'Leptin ↑, -5 mg']),
  -- A minus, or a point without a digit before it, belongs to the number. Behind a word the hyphen joins the two.
  ('-5 kg',    ARRAY['A change of -5 kg', 'A change of −5 kg', 'Mean: −5 kg', '(-5 kg)', '-5 kg', 'With GLP-1 – −5 kg'], ARRAY['A loss of 5 kg', '2-5 kg', '2+/-5 kg', '10%-5 kg', '10％-5 kg', '10‰-5 kg', '10°-5 kg', 'A change of +5 kg', 'A change of -15 kg', 'A change of -5.5 kg', 'Placebo-5 kg']),
  -- Right behind a slash it always does, also in IL-1/-6.
  ('-308 allele | +6230 variants | -592 haplotype | -2.4 mmHg | -819T | -592A | -3.5V | -.10 vs', ARRAY['IL10 -1082A/-819T/-592A', 'IL10 −1082A/−819T/−592A', 'TNF +488A/-819T', 'Steps of -1.5V/-2.5V/-3.5V', 'An IQR of -.28/-.10 vs', 'The -238/-308 allele', 'The -238 / -308 allele', 'The −238/−308 allele', 'The +49/+6230 variants', 'The +49 / +6230 variants', 'The -1082/-819/-592 haplotype', 'The −1082／−819⁄−592 haplotype', 'A fall of −5.6/−2.4 mmHg', 'IL10 -1082GG/-819T', 'The TNF/-308 allele', 'The TNF-α/-308 allele', 'The CD14/-308 allele', 'The TNF/+6230 variants', 'A fall of −5.6 mmHg/−2.4 mmHg', 'TNF (rare)/-308 allele', 'The IL-1/-308 allele', 'The TNF-238/-308 allele', 'The miR-21-5p/-308 allele'],
               ARRAY['The 238/308 allele', 'The 49/6230 variants', 'A fall of −5.6/−12.4 mmHg', 'IL10 -1082A-819T', 'An IQR of .28/.10 vs']),
  ('-9 M | +8 kg | -4 x', ARRAY['A log of -9 M', 'A gain of +8 kg', 'From -2/+8 kg', 'In -4 x groups'], ARRAY['At 10^-9 M', 'At 10^(-9) M', 'At 10 ^ -9 M', 'At 10(-9) M', 'At 1.4 x 10(-9) M', 'At 10⁻⁹ M', '10 ± -9 M', '10 +/- -9 M', '3 × -9 M', 'Within +/-8 kg', 'Within -/+8 kg', 'Within −／⁺8 kg', '10 ± +8 kg', '10 × +8 kg', '10(3) ± +8 kg']),
  ('309 allele | 591 haplotype | 6229 variants | 6 levels', ARRAY['The 309 allele', 'The +49/+6229 variants', 'IL-1/6 levels', 'The apoE-/-309 allele', 'The apoE−/−309 allele'], ARRAY['The -238/-309 allele', 'The -238 / -309 allele', 'The +49/−309 allele', 'The -1082/-819/-591 haplotype', 'The −1082/−819/−591 haplotype', 'The +1082/+819/−591 haplotype', 'The 49/6229 variants', 'IL-1/-6 levels', 'The TNF/-309 allele', 'The TNF-α/−309 allele', 'The CD14/-309 allele', 'TNF (rare)/-309 allele', 'IL10 -1082GG/-591 haplotype']),
  ('-15% change | -5 mmHg', ARRAY['A −10%/−15% change', 'A −10 mmHg/−5 mmHg fall'], ARRAY['A 10%/15% change', 'A 10 mmHg/5 mmHg fall']),
  ('15% change | 5 mmHg', ARRAY['A 10%/15% change', 'A 10 mmHg/5 mmHg fall'], ARRAY['A −10%/−15% change', 'A −10 mmHg/−5 mmHg fall']),
  ('change of 5 kg | change of .5 kg', ARRAY['A change of 5 kg', 'A change of 5-kg', 'A change of .5 kg'], ARRAY['A change of −5 kg', 'A change of -5 kg', 'A change of -.5 kg', 'A change of 0.5 kg']),
  ('placebo -5 kg | T-score < 5', ARRAY['Placebo −5 kg', 'Placebo-5 kg', 'Placebo: -5 kg', 'Placebo (-5 kg)', 'T-score < 5'], ARRAY['Placebo 5 kg', 'Placebo - 5 kg', 'T-score < -5', 'T-score < - 5', 'T-score < .5']),
  ('loss (-5 kg) | loss +-6 kg', ARRAY['A loss (-5 kg)', 'A loss -5 kg', 'A loss +-6 kg'], ARRAY['A loss (5 kg)', 'A loss +6 kg', 'A loss -6 kg']),
  ('.5 mg | -.5 kg | ,6 mg', ARRAY['.5 mg', 'Doses of .5 mg', 'Within ±.5 mg', 'Within +/-.5 mg', 'Within -/+.5 mg', 'Within +/-,6 mg', 'A change of -.5 kg', 'A change of −.5 kg', ',6 mg'], ARRAY['-.5 mg', '−.5 mg', '-,6 mg', '2,6 mg', 'A dose...5 mg', 'A dose ...5 mg', 'A mean of 2±.5 mg', 'A mean of 2 +/- .5 mg', 'A mean of 2 +/-.5 mg', 'With 10(3) ± .5 mg', 'Doses of 3 × .5 mg', 'Doses of 3 x ,6 mg', 'Doses of 2/-.5 mg', 'A mean of 2 ± -.5 kg', 'Doses of -.5 mg', 'Doses of 0.5 mg', 'As before (oral). 5 mg daily', 'Doses of 5 mg', 'A change of .5 kg', 'A change of -5 kg', 'A change of - .5 kg']),
  ('dose of .5 mg | dose of ,6 mg', ARRAY['A dose of .5 mg', 'A dose of ,6 mg'], ARRAY['A dose of.5 mg', 'A dose of,6 mg', 'A dose of 5 mg', 'A dose of 0.5 mg']),
  ('T-score ≤ -2.5 | T-score ≤ - 3', ARRAY['T-score ≤ -2.5', 'T-score ≤−2.5', 'T-score <= - 2.5', 'T-score ≤ -3'], ARRAY['T-score ≤ 2.5', 'T-score ≥ -2.5', 'T-score < -2.5', 'T-score of -2.5', 'T-score ≤ 3']),
  (E'T-score < (- 2.5) | T-score < (3.5) | T-score ≤\u200b-4.5', ARRAY['T-score < (- 2.5)', 'T-score < (-2.5)', 'T-score < -2.5', 'T-score < (3.5)', 'T-score < 3.5', 'T-score ≤ -4.5'], ARRAY['T-score < (2.5)', 'T-score < 2.5', 'T-score < - 3.5', 'T-score < (- 3.5)', 'T-score ≤ 4.5']),
  ('p < 0.05 | p > .1 | r < ,05', ARRAY['With r < ,05', 'With p < 0.05', 'With P<0.05', 'With p < 0·05', 'With p > .1'], ARRAY['With r < 05', 'With r < .05', 'With p > 0.05', 'With p < 0.005', 'With p < 0.050', 'With p < .05', 'With p > 0.1', 'With p > 1', 'With p > -.1']),
  -- A bracket or a plus right behind a word belongs to it, so the hyphen behind that is no minus. Older abstracts write min⁻¹ as min(-1).
  ('10 mg kg-1 | 35 ml·kg(-1)·min(-1) | Na+-K+-2Cl-', ARRAY['10 mg kg-1', '10 mg kg⁻¹', '10 mg kg(-1)', '10 mg kg[-1]', '35 ml·kg1·min1', '35 ml·kg⁻¹·min⁻¹', '35 ml.kg-1.min-1', '35 ml·kg(-1)·min(-1)', 'Na+-K+-2Cl-', 'Na⁺-K⁺-2Cl⁻', 'Na(+)-K(+)-2Cl(-)'],
               ARRAY['10 mg kg -1', '10 mg kg (-1)', '10 mg kg-2', '35 ml·kg(-1)', 'Na+-K+ -2Cl-']),
  -- 10⁶ is not 106. Older abstracts write a power in brackets.
  ('10⁶ cells', ARRAY['10⁶ cells', '10^6 cells', '10 ^ 6 cells', '10(6) cells', '10[6] cells'], ARRAY['106 cells', '10 6 cells', '10(6 cells)', '10⁵ cells', '10.6 cells', '10⁻⁶ cells', '2 × 10⁶ cells', '110⁶ cells']),
  ('6 cells | 10⁵ M', ARRAY['The 6 cells', 'With IL-10(6 cells)', 'Of 110(6 cells)', '10(5) M'], ARRAY['10^6 cells', '10 ^ 6 cells', '10^ (6) cells', '10⁶ cells', '10⁻⁶ cells', '2^6 cells', '10(6) cells', '10^(6) cells', '10(-6) cells', '5x10(6) cells', 'Of 10(4)-10(6) cells', '10[6] cells', '10(−6) cells', '5X10(6) cells', 'Of 10(4)–10(6) cells', 'Of 5-10(6) cells']),
  ('5 × 10⁻⁸ | 3 × 10^(-9) | 106 cells | 2.5e+6 cells', ARRAY['5 × 10⁻⁸', '5×10^-8', '5 x 10(-8)', '5 x 10^(-8)', '3 × 10⁻⁹', '106 cells', '2.5e+6 cells'], ARRAY['5 × 10⁸', '5 × 10⁻⁹', '5 × 10-8', '15 × 10⁻⁸', '2.5 × 10⁻⁸', '10⁶ cells', '10-6 cells']),
  ('2×-4× dose | 3x-5x dose | 6X-8X dose', ARRAY(SELECT v || '-' || w || ' dose' FROM (VALUES ('2×', '4×'), ('2x', '4X'), ('3×', '5×'), ('3x', '5x'), ('6×', '8×'), ('6X', '8X'), ('6 x', '8 x')) AS s(v, w)) || ARRAY['2×–4× dose'],
               ARRAY['2×-5× dose', '2x-14x dose', '2-4 dose']),
  -- A second factor with a minus of its own is another number. Right behind the x, a hyphen only joins the two.
  ('4 x 5 mg | 4 X 6 mg | 4 × 7 mg | 4 x (8 mg) | 4 x -9 mg', ARRAY['4 x 5 mg', '4x-5 mg', '4 x - 5 mg', '4 X 6 mg', '4 × 7 mg', '4 x (8 mg)', '4 x -9 mg', '4 × (−9) mg'],
               ARRAY['4 x -5 mg', '4 × −5 mg', '4 X -6 mg', '4 × -7 mg', '4 x (-8 mg)', '4 x [-8 mg]', '4 x 9 mg']),
  ('5 ± 2 kg | 5 +/- 3 kg | 100× objective', ARRAY['5 ± 2 kg', '5±2 kg', '5 +/- 2 kg', '5 ± 3 kg', 'A 100× objective', 'A 100x objective'], ARRAY['5 - 2 kg', '5 + 2 kg', '5.2 kg', 'A 100 objective']),
  ('4 min',    ARRAY['4 min walks', '4-min walks'], ARRAY['4 × 4 min', '4×4 min', '4 x 4 min', '4' || chr(160) || 'x 4 min', '2.4 min']),
  ('n = 1 | dose of 1', ARRAY['With n = 1', 'With n=1', '(n = 1)', 'With n＝1', 'With n = 1 2 weeks later', 'A dose of 1 mg'], ARRAY['With n = 1,500', 'With n = 1 500', 'With n = 1.5', 'With n = 1 – 3', 'With n = 1/2', 'With n 1', 'A dose of 1½ mg', 'A dose of 1 ½ mg']),
  -- A comparison counts beside a word as well.
  ('> median intake | BMI < cut-off | leptin ↑ | CD4+ > CD8+', ARRAY['With > median intake', 'With (>median intake)', 'BMI < cut-off', 'Leptin ↑', 'Leptin – ↑', 'CD4+ > CD8+', 'CD4⁺>CD8⁺'], ARRAY['CD4+ < CD8+', 'CD4+ CD8+', 'CD4 > CD8', 'With < median intake', 'With ≥ median intake', 'With median intake', 'BMI > cut-off', 'BMI cut-off', 'Leptin ↓', 'Leptin']),
  ('VO2 peak% ↑ | weight (%) ↓', ARRAY['VO2 peak% ↑', 'VO₂ peak ↑', 'Weight (%) ↓', 'Weight ↓'], ARRAY['VO2 peak% ↓', 'VO2 peak%', 'Weight (%) ↑', 'Weight (%) and ↓', 'Weight *(%)* ↓']),
  ('fat, protein', ARRAY['Fat, protein', 'Fat; protein'], ARRAY['Fat > protein', 'Fat < protein', 'Fat = protein', 'Fat ＞ protein', 'Fat ＜ protein', 'Fat ＝ protein', 'Fat ～ protein', 'Fat ⩾ protein', 'Fat ± protein', 'Fat ﹤ protein', 'Fat ﹥ protein', 'Fat ﹦ protein', 'Fat 〜 protein', 'Fat ∓ protein']),
  -- Right behind a word a number is a name. More may follow, a blank and a dash included, and what follows stands for itself. A lipid with its double bonds is another name.
  ('5-HT2A | 8-OH-DPAT | 5-LOX | 25 nM', ARRAY['D2/5-HT2A antagonists', 'D2–5-HT2A complexes', 'D2 – 5-HT2A complexes', 'The D2:5-HT2A ratio', 'COX-1/2/5-LOX inhibitors', '[3H]-8-OH-DPAT', '(+)-8-OH-DPAT', 'As before (oral).8-OH-DPAT', 'Aβ1-42/25 nM', 'K＋-25 nM'],
               ARRAY['2/5-HT2A', '2–5-HT2A', '1.2/5-HT2A', '-2/5-HT2A', 'Of 2:5-HT2A', 'Mix:2/5-LOX', '15-LOX', 'As before.2/25 nM', '1-2-3/25 nM', 'D2.25 nM', 'D2×25 nM']),
  -- So a blank or a bracket behind it separates as it does behind a word. A lone x is no word: 5x10(6) is a power.
  ('GLP-1(7-36) amide', ARRAY['GLP-1(7-36) amide', 'GLP-1 (7-36) amide', 'GLP-1(7–36)amide', 'GLP-1[7-36]amide', 'GLP-1-(7-36)-amide', 'GLP-1 7-36 amide'], ARRAY['GLP-1(9-36) amide', 'GLP-17-36 amide', 'GLP-1.7-36 amide', 'GLP-1(7.36) amide', 'GLP-1 (-7-36) amide']),
  ('IL-6 -174G/C | COX-2 100 nM | Aβ1-42 5 nM | (DA),5-HT ratio | IL-7 ~9 nM | GLP-1 at 5 - 10 nM', ARRAY['IL-6 -174G/C', 'IL-6-174G/C', 'IL-6 (−174 G/C)', 'COX-2 100 nM', 'COX-2 (100 nM)', 'Aβ1-42 (5 nM)', '(DA), 5-HT ratio', 'DA,5-HT ratio', 'IL-7 (~9 nM)', 'GLP-1 at 5–10 nM'],
               ARRAY['IL-6 174G/C', 'COX-2.100 nM', 'COX-2 (−100 nM)', 'COX-2 5100 nM', 'COX 2–100 nM', 'Aβ1-425 nM', 'Aβ1-42.5 nM', 'Aβ1-42 -5 nM', 'DA,15-HT ratio', 'IL 7~9 nM', 'GLP-1 at 5/10 nM', 'GLP-1 at 5 10 nM']),
  ('PM2.5 10 µg | C18:1 11 mg | BRCA1/2 12 cases | IL-1,6 13 ng | (GLP)-1 14 nM', ARRAY['PM2.5 (10 µg)', 'C18:1 (11 mg)', 'BRCA1/2 (12 cases)', 'IL-1,6 (13 ng)', '(GLP)-1 (14 nM)'], ARRAY['PM2.510 µg', 'C18:111 mg']),
  ('y = 0.85', ARRAY['The line y = 0.85 x + 12.3', 'The line Y = 0.85 x − 12.3', 'The line y = 0.85 x - 12.3', 'For y = 0.85, x = 2'], ARRAY['With y = 0.85 x 10', 'With y = 0.85 × 10', 'With y = 0.85 x -3', 'With y = 0.85 × ~3', 'With y = 0.857']),
  ('5x10(6) cells | 5X10(7) cells | n=12 (30) men', ARRAY['5x10(6) cells', '5 x 10(6) cells', '5 × 10⁶ cells', '5X10(7) cells', '5 × 10⁷ cells', 'n=12 (30) men'], ARRAY['5x10-6 cells', '5x10 6 cells', '5X10-7 cells', 'n=12 30 men']),
  -- Between two numbers a bracket behind another sign says nothing. Older abstracts write the mass of an atom in one.
  ('2-deoxy-2-[18F]fluoro-D-glucose | [6,6-2H2]glucose | [3-(3)H]water', ARRAY['2-deoxy-2-[18F]fluoro-D-glucose', '2-deoxy-2-[(18)F]fluoro-D-glucose', '[6,6-2H2]glucose', '[6,6-(2)H(2)]glucose', '[3-3H]water'],
               ARRAY['2-deoxy-2-[11F]fluoro-D-glucose', '[6.6-2H2]glucose', '[6,6(2)H(2)]glucose', '[3(3)H]water']),
  ('Nav1.7 | PM2.5 | PM2,5 | Aβ1-42 | C18:1 | (GLP)-1', ARRAY['PM2,5 levels', 'C18:1 100 µM', 'Nav1.7 100-fold', 'Nav1.7 – 2 blockers', 'PM2.5 400 m away', 'Aβ1-42 100 nM', 'Aβ1-42 – 2 forms', 'GLP-1', '(GLP)-1 receptors', '(GLP)-1 100 nM', '(GLP)-1...10 patients', '(GLP)-1…10 patients'], ARRAY['Nav1.7.1', 'Nav1.75', 'PM2.5–10', 'PM2.5-10', 'PM2.5~10', 'PM2.5∼10', 'PM2.5～10', 'PM2,5-10', 'PM 2.5 400 m away', 'Aβ1-42.5', 'GLP-1.5', 'PM2.5〜10', 'PM2.5…10', 'PM2.5...10', 'PM2.5˜10', 'PM2.5÷10']),
  ('COVID-19 | vitamin D3 | phase 2 | 100 nM', ARRAY['COVID-19 – 2 years later', 'COVID-19: 2 years later', 'Vitamin D3 800 IU', 'A phase 2/3 trial', 'GLP-1 100 nM', '5-HT₁/2 100 nM'], ARRAY['COVID-19.5', 'Vitamin D2 800 IU', 'A phase 2–3 trial', 'A 1 100 nM dose', 'A 1,100 nM dose']),
  -- What a name goes on with behind a hyphen is no range of it. Behind a decimal it is: PM2.5–10.
  ('miR-21 | IL-6 | HSP70 | C18', ARRAY['Plasma miR-21-5p', 'IL-6-174G/C carriers', 'IL-6-174 G/C carriers', 'The HSP70-2 gene', 'HSP70–2', 'C18 columns'], ARRAY['Plasma miR-210-3p', 'IL-6.5', 'C18:1 isomers', 'miR-2-21']),
  ('GLP-2 | IL-1 | BRCA1', ARRAY['GLP-2, 5 nM', 'GLP-2 100 nM', 'IL-1/IL-6 ratio', 'IL-1–driven', 'BRCA1/2 carriers', 'BRCA1, BRCA2'], ARRAY['GLP-1/2 agonists', 'GLP-2.5', 'IL-10', 'BRCA12']),
  ('10',       ARRAY['Of 10 rats', 'Of 10(5 ng) doses'], ARRAY['Of 10(6) rats', 'Of 10[-6] rats', 'Of 10.5 rats', 'Of 10–12 rats', 'Of 110 rats']),
  -- A 10 that ends a name begins no power.
  ('IL-10 | log10 | 5x10 | 7X10', ARRAY['A 7X10 grid', 'IL-10(5 ng/ml)', 'IL-10(-1082) carriers', 'IL10(6)', 'Log10(5)', 'A 5x10 grid'], ARRAY['5x10(6) cells', '7X10(6) cells', '5 x 10(-6) M', 'IL-10.5', 'Log10^5']),
  -- Nor does one behind another number, or with a digit right behind the bracket.
  ('110(6) cells | 10(6)5 cells | 36(+6)5 days', ARRAY['110(6) cells', '10(6)5 cells', '36(+6)5 days'], ARRAY['110⁶ cells', '110^6 cells', '10⁶⁵ cells', '10^65 cells', '36+65 days']),
  ('log10^(-5) CFU', ARRAY['Log10^(-5) CFU', 'Log10⁻⁵ CFU', 'Log10^-5 CFU'], ARRAY['Log10⁵ CFU', 'Log10 5 CFU', 'Log10-5 CFU']),
  ('2^(4.5)', ARRAY['2^(4.5)', '2^4.5'], ARRAY['2^(4.5)–6', '2^(4.5)–2^(5.5)', '2^(4)']),
  ('log10^(5) CFU', ARRAY['Log10^(5) CFU', 'Log10⁵ CFU', 'Log10(5) CFU'], ARRAY['Log10 5 CFU', 'Log105 CFU', 'Log10-5 CFU']),
  ('PM2 | PM10 | E11.9 | vitamin B12', ARRAY['PM2 receptors', 'PM10 exposure', 'Code E11.9', 'Vitamin B-12', 'Vitamin B₁₂'], ARRAY['PM2,5 exposure', 'PM2.5 exposure', 'PM₂.₅ exposure', 'PM100', 'Code E11.65', 'Code E11-9', 'Vitamin B1', 'Vitamin B12.5']),
  ('5-HT | 7-DHT', ARRAY['5-HT levels', 'DA/5-HT ratio', 'Anti-5-HT', '7-DHT levels'], ARRAY['15-HT', '2,5-HT', '1.5-HT', '5,7-DHT levels']),
  ('[3H]-5-HT | GLP' || chr(8203) || '-1 agonists', ARRAY['[3H]-5-HT uptake', '[3H]5-HT uptake', '[3H] 5-HT uptake', 'GLP-1 agonists', 'GLP 1 agonists', 'GLP1 agonists'], ARRAY['[3H]-15-HT uptake', '5-HT uptake', 'GLP -1 agonists', 'GLP agonists']),
  ('CD4%',     ARRAY['CD4% at week 24', 'CD4 (%) at week 24'], ARRAY['CD4+% at week 24', 'CD4 count at week 24']),
  ('CD4+ T cells | Ca2+ influx', ARRAY['CD4⁺ T cells', 'CD4+T cells', 'CD4₊ T cells', 'CD4˖ T cells', 'Ca²⁺ influx', 'Ca(2+) influx'], ARRAY['CD4- T cells', 'CD4− T cells', 'CD8+ T cells', 'Ca3+ influx']),
  -- Behind a name that holds a number, a minus says something of it, unless a letter, a digit, a bracket or a second hyphen follows. So does a plus behind the letters of such a name.
  ('HER2- | HER3(−) | HER4 (-) | 5-HT/NA-', ARRAY['5-HT/NA- cells', 'HER2- breast cancer', 'HER2− tumours', 'HER2⁻ cells', 'HER2(-) disease', 'HER2 (−) disease', 'HER2-/HR+ disease', 'HER3- tumours', 'HER4(-) tumours', 'HER2−—the most common type', 'HER2–—the most common type', 'HER2-–a receptor'],
               ARRAY['5-HT/NA ratio', 'HER2+ breast cancer', 'HER2(+) disease', 'HER2 testing', 'HER2-positive disease', 'HER2-negative disease', 'HER2 – a receptor', 'HER2--positive disease', 'HER2--a receptor', 'HER2——a receptor', 'HER2––a receptor', 'HER2――a receptor', 'HER2 -- a receptor', 'HER2-‐positive disease', 'HER2–- cells', 'HER2+/- cells', 'HER3 tumours', 'HER4+ tumours', 'HER2-(neu) disease', 'HER2-[89Zr] uptake', 'HER2 ' || chr(8206) || '- a receptor']),
  ('CD45RA- T cells | CD11b(+) cells | CD4+CD25-', ARRAY['CD45RA- T cells', 'CD45RA(-) T cells', 'CD11b+ cells', 'CD11b⁺ cells', 'CD4+CD25- cells', 'CD4(+)CD25(-) cells'],
               ARRAY['CD45RA+ T cells', 'CD45RA T cells', 'CD11b- cells', 'CD11b cells', 'CD4+CD25+ cells', 'CD4-CD25- cells', 'CD4+CD25-depleted cells']),
  ('CD5(-) cells | CD6 (-) cells | CD7a (+) cells | CD8ab+ cells | CD9a+CD10b+ cells', ARRAY['CD5- cells', 'CD6- cells', 'CD7a+ cells', 'CD8ab(+) cells', 'CD9a+ CD10b+ cells'], ARRAY['CD5 cells', 'CD5+ cells', 'CD6 cells', 'CD7a cells', 'CD8ab cells', 'CD9a+CD10b cells']),
  ('CD4--CD8 ratio | HER2--positive', ARRAY['The CD4-CD8 ratio', 'The CD4--CD8 ratio', 'The CD4/CD8 ratio', 'HER2-positive disease'], ARRAY['The CD4+CD8 ratio', 'The CD4 ratio', 'HER2- disease']),
  ('CD 5- | (CD 6-) | "CD 7- "', ARRAY['CD5- cells', 'CD 5- cells', 'CD6- cells', 'CD7- cells'], ARRAY['CD7 cells', 'CD5 cells', 'CD 5 cells', 'CD5+ cells', 'CD6 cells', 'CD6+ cells']),
  ('p53-/- | Lep+/+ mice', ARRAY['p53-/- mice', 'p53⁻/⁻ mice', 'p53(−/−) mice', 'Lep+/+ mice', 'Lep⁺/⁺ mice'], ARRAY['p53+/+ mice', 'p53+/- mice', 'p53 mice', 'p53- tumours', 'Lep-/- mice', 'Lep mice']),
  -- Another hyphen before a blank waits for its word.
  ('5- and 10-year survival', ARRAY['5- and 10-year survival', '5 and 10-year survival'], ARRAY['5.5- and 10-year survival', '5- and 110-year survival']),
  -- Older abstracts write an arrow with hyphens.
  ('677C→T | (1→3)-β-D-glucan | 5 --> 10 mg', ARRAY['MTHFR 677C→T', 'MTHFR 677C-->T', 'MTHFR 677C->T', 'MTHFR 677C⟶T', 'MTHFR 677C➔T', 'MTHFR 677C➜T', 'MTHFR 677C➝T', 'MTHFR 677C➞T', 'MTHFR 677C⮕T', 'MTHFR 677C-＞T', '(1→3)-β-D-glucan', '(1-->3)-β-D-glucan', '5 → 10 mg', '5–>10 mg'], ARRAY['MTHFR 677C>T', 'MTHFR 677C←T', 'MTHFR 677CT', '(1-3)-β-D-glucan', '5-10 mg']),
  ('Mc4r+/- mice | Lep⁺/⁻ mice', ARRAY['Mc4r⁺/⁻ mice', 'Mc4r+/− mice', 'Mc4r-/+ mice', 'Lep+/- mice'], ARRAY['Mc4r-/- mice', 'Lep⁻/⁻ mice']),
  ('Sod2-/+ mice | aged 50 -/+ 8', ARRAY['Sod2-/+ mice', 'Sod2⁻/⁺ mice', 'Sod2(-/+) mice', 'Sod2+/- mice', 'Aged 50 -/+ 8', 'Aged 50 ± 8'], ARRAY['Sod2-/- mice', 'Sod2+/+ mice', 'Sod2 mice', 'Sod2- mice', 'Aged 50 - 8']),
  ('leptin > insulin | leptin -> weight | dose = 5 | dose != 6', ARRAY['Leptin > insulin', 'Leptin → weight', 'Leptin --> weight', 'Leptin –> weight', 'A dose = 5', 'A dose ≠ 6', 'A dose != 6', 'A dose !＝ 6', 'A dose !₌ 6'],
               ARRAY['Leptin -> insulin', 'Leptin --> insulin', 'Leptin – insulin', 'Leptin > weight', 'A dose != 5', 'A dose = 6', 'Leptin –> insulin']),
  ('Aβ1-42 | 677C>T | 1298A > C | H₂¹⁸O', ARRAY['MTHFR 1298 (A>C)', 'Aβ1–42 plaques', 'Aβ(1-42) plaques', 'Aβ₁₋₄₂ plaques', 'MTHFR 677C > T', 'MTHFR 677 (C>T)', 'H218O'], ARRAY['Aβ1.42', 'Aβ1/42', 'Aβ11-42', 'Aβ1-40', 'MTHFR 677C<T', 'MTHFR 677CT', 'H2O']),
  ('Mix 70/30® 10 units', ARRAY['Mix 70/30® 10 units', 'Mix 70/30™ 10 units', 'Mix 70/30℠ 10 units'], ARRAY['Mix 70/30® 100 units', 'Mix 70/30© 10 units', 'Mix 70/30 10 units']),
  ('3.5-fold', ARRAY['A 3.5-fold rise', 'A 3·5 fold rise'], ARRAY['A 3–5-fold rise', 'A 3-5-fold rise', 'A 13.5-fold rise', 'A 5-fold rise']),
  -- Older abstracts write 10⁶ as 10(6). It is a power in a term as well, at either end of a range, behind a point and with a decimal.
  ('10(6) cells | 10(-6) M', ARRAY['10(6) cells', '10⁶ cells', '10^6 cells', '10(-6) M', '10⁻⁶ M', '10^-6 M', '10^(-6) M', '10[-6] M'], ARRAY['10 (6) cells', '106 cells', '10-6 M', '10(6) M', '10(-5) M', '10(-6.5) M']),
  ('10(5)-10(6) CFU | 5.10(-6) M | 10(4.5) TCID50', ARRAY['10(5)-10(6) CFU', '10⁵–10⁶ CFU', '10^5-10^6 CFU', '5.10(-6) M', '5.10⁻⁶ M', '5.10^-6 M', '10(4.5) TCID50', '10^4.5 TCID50'],
               ARRAY['10(5) CFU', '10(6) CFU', '105-106 CFU', '10(5)-10(7) CFU', '10(-6) M', '5.10-6 M', '10(4) TCID50', '104.5 TCID50']),
  ('dose of 10⁵ | dose of 7 | titre of 10(4.5)', ARRAY['A titre of 10(4.5) TCID50', 'A dose of 10⁵ CFU', 'A dose of 10(5) CFU', 'A dose of 10^5 CFU', 'A dose of 7 mg'], ARRAY['A dose of 10⁵-10⁶ CFU', 'A dose of 10(5)-10(6) CFU', 'A dose of 10^5–10^6 CFU', 'A dose of 10(5.5) CFU', 'A dose of 10^(5)-10^(6) CFU', 'A dose of 7(+3) mg', 'A dose of 7⁺³ mg', 'A titre of 10(4.5)-10(5.5) TCID50']),
  -- A sum or a product is none of its numbers. 36+6, 36⁺⁶ and 36(+6) are 36 weeks and 6 days.
  ('CTLA-4(+49) A/G | IL10(+7) G', ARRAY['CTLA-4(+49) A/G', 'CTLA-4 (+49) A/G', 'CTLA-4 +49 A/G', 'IL10 +7 G', 'CTLA-4( +49) A/G'], ARRAY['CTLA-4 49 A/G', 'CTLA-4(-49) A/G', 'IL10(7) G']),
  ('10^(5)-10^(6) CFU | 5 × 10^(-8) M | 10^(4.5) TCID50', ARRAY['10^(5)-10^(6) CFU', '10(5)-10(6) CFU', '10⁵–10⁶ CFU', '10^5 - 10^6 CFU', '5 × 10⁻⁸ M', '5 x 10(-8) M', '10^(4.5) TCID50', '10(4.5) TCID50'], ARRAY['10^(6) CFU', '10^(5)-10^(7) CFU', '5 × 10⁸ M', '10^4 TCID50']),
  ('10[6] cells | 10[5]-10[7] CFU | 10[4.5] TCID50', ARRAY['10[6] cells', '10(6) cells', '10[5]-10[7] CFU', '10⁵–10⁷ CFU', '10[4.5] TCID50'], ARRAY['10[7] CFU', '10[4] TCID50', '106 cells']),
  ('10(6) CFU | 10⁷ CFU', ARRAY['10(6) CFU', '10(5), 10(6) CFU', '10⁶ or 10⁷ CFU'], ARRAY['10^(5)-10^(6) CFU', '10^(5) – 10(6) CFU', '10(5):10(6) CFU', '10(5)-10(6) CFU', '10(5) - 10(6) CFU', '10(5)/10(6) CFU', '10(5)–<10(6) CFU', '10⁶–10⁷ CFU', '10(6) – 10⁷ CFU']),
  ('6 weeks | 10^6 cells', ARRAY['At 6 weeks', '10⁶ cells', '10(6) cells'], ARRAY['At 36+6 weeks', 'At 36 + 6 weeks', 'At 36⁺⁶ weeks', 'At 36(+6) weeks', 'At 36 (+6) weeks', 'At 36 +6 weeks', 'At 36 (+ 6) weeks', '5*10^6 cells', '5 * 10⁶ cells', '5∗10^6 cells', '5×10^6 cells', '5x10(6) cells', 'At 36 [+6] weeks', 'At 36 ( +6) weeks']),
  ('36+6 weeks | 37⁺⁵ weeks | 38(+4) weeks | 11(+0)-13(+6) weeks', ARRAY['At 36+6 weeks', 'At 36⁺⁶ weeks', 'At 36(+6) weeks', 'At 36 (+6) weeks', 'At 36 +6 weeks', 'At 36 (+ 6) weeks', 'At 37+5 weeks', 'At 37(+5) weeks', 'At 38+4 weeks', 'At 38⁺⁴ weeks', 'At 11(+0)-13(+6) weeks', 'At 11+0–13+6 weeks', 'At 11⁺⁰-13⁺⁶ weeks'],
               ARRAY['At 36 weeks', 'At 6 weeks', 'At 36-6 weeks', 'At 366 weeks', 'At 37 weeks', 'At 37+55 weeks', 'At 38(4) weeks']),
  ('born at 40 (+3)', ARRAY['Born at 40 (+3)', 'Born at 40+3', 'Born at 40⁺³'], ARRAY['Born at 40 3', 'Born at 40-3', 'Born at 40']),
  -- A bracket right at a comma says nothing. Behind a comma and a blank, or a point, it begins something else.
  ('Salmonella 4,[5],12:i:- | OR 2.5, (95% CI 1.2-3.4) | in 2019, (12 of 40)', ARRAY['Salmonella 4,[5],12:i:-', 'Salmonella 4,5,12:i:-', 'OR 2.5, (95% CI 1.2-3.4)', 'OR 2.5, [95% CI 1.2-3.4]', 'In 2019, (12 of 40)'],
               ARRAY['Salmonella 4.5.12:i:-', 'Salmonella 4,12:i:-', 'OR 2.5,95% CI 1.2-3.4', 'OR 2.5, 95% CI 1.2-3.4', 'In 2019,12 of 40']),
  ('2,5 mg',   ARRAY['Doses of 2,5 mg', 'Doses of 2，5 mg'], ARRAY['As in group 2, (5 mg daily)', 'As in group 2. (5 mg daily)', 'As in group 2, 5 mg daily']),
  -- Behind the number of a name a comparison separates as behind a word, also where that number stands in brackets.
  ('SpO2 <90% | I2=75% | PHQ-9≥10 | vitamin D(3) 1000 IU | 75 mg/m(2) 5-FU', ARRAY['SpO2 <90%', 'SpO(2) <90%', 'SpO₂ (<90%)', 'I2=75%', 'I² = 75%', 'PHQ-9≥10', 'PHQ-9 ≥ 10', 'PHQ-9 (≥10)', 'Vitamin D3 1000 IU', 'Vitamin D(3) (1000 IU)', '75 mg/m² 5-FU', '75 mg/m(2) 5-FU'],
               ARRAY['SpO2 >90%', 'SpO2 90%', 'SpO <290%', 'I2=7.5%', 'I2 75%', 'PHQ-9≤10', 'PHQ-9 10', 'PHQ-9 > 10', 'Vitamin D3.1000 IU', '75 mg/m² 15-FU']),
  -- With a caret, a sign says something of the name and a digit is a power.
  ('CD4 | CD25 | dose of 10', ARRAY['CD4^+ T cells', 'CD25^high T cells', 'A dose of 10 mg'], ARRAY['CD4^2', 'CD25^{2}', 'A dose of 10^6 cells', 'A dose of 10^-6 M', 'A dose of 10^(6) cells', 'A dose of 10(4.5) TCID50']),
  -- A minus before the next name with its own sign is no hyphen. And a blank may stand before the plus behind such letters.
  ('CD4^- T cells | CD45RA^(+) T cells | 2^(-ΔΔCt) method', ARRAY['CD4^- T cells', 'CD4- T cells', 'CD4(-) T cells', 'CD4⁻ T cells', 'CD45RA^+ T cells', 'CD45RA^(+) T cells', 'CD45RA+ T cells', '2^(-ΔΔCt) method'],
               ARRAY['CD4^+ T cells', 'CD4+ T cells', 'CD4 T cells', 'CD45RA^- T cells', 'CD45RA- T cells', 'CD45RA T cells']),
  -- A sign at the end of a name counts without a number in the name as well. The bare name finds both.
  ('ER+', ARRAY['ER+ tumours', 'ER⁺ tumours', 'ER(+) tumours', 'ER [+] tumours', 'ER + tumours', 'ER^+ tumours', 'ER+PR+ tumours', 'ER+/HER2- tumours', 'ER+ and ER- tumours'],
          ARRAY['ER- tumours', 'ER− tumours', 'ER(-) tumours', 'ER tumours', 'ER-positive tumours', 'ER-negative tumours', 'ER+/- tumours', 'ER/PR+ tumours', 'ER−PR+ tumours']),
  ('ER-', ARRAY['ER- tumours', 'ER− tumours', 'ER⁻ tumours', 'ER(-) tumours', 'ER (−) tumours', 'ER^- tumours', 'ER-, PR+ tumours', 'ER-/PR+ tumours', 'ER- and PR+ tumours', 'ER- and PD-L1+ tumours', 'ER+ and ER- tumours'],
          ARRAY['ER+ tumours', 'ER(+) tumours', 'ER tumours', 'ER-positive tumours', 'ER-negative tumours', 'ER-/- mice', 'ER+/- mice', 'ER - a receptor', 'ER–a receptor', 'ER--a receptor', 'ER/PR- tumours',
                'Estrogen receptor (ER)- and progesterone receptor (PR)-positive tumours', 'ER-/PR-/HER2-negative tumours', 'ER- positive tumours', 'ER- negative tumours', 'ER-(alpha) knockout']),
  ('ER', ARRAY['ER+ tumours', 'ER- tumours', 'ER(−) tumours', 'ER tumours', 'ER-positive tumours', 'ER+ and ER- tumours'], ARRAY['PR+ tumours']),
  ('ER+ breast cancer', ARRAY['ER+ breast cancer', 'ER(+) breast cancer', 'ER + breast cancer'], ARRAY['ER- breast cancer', 'ER breast cancer', 'ER-positive breast cancer', 'ER+ and ER- breast cancer']),
  ('ER− breast cancer', ARRAY['ER- breast cancer', 'ER (−) breast cancer', 'ER+ and ER- breast cancer'], ARRAY['ER+ breast cancer', 'ER breast cancer', 'ER-negative breast cancer']),
  ('HIV+ | 5-HT+ | Rh(D)+', ARRAY['HIV+ women', '5-HT+ neurons', 'Rh(D)+ blood', 'Rh(D) (+) blood'], ARRAY['HIV- women', 'HIV women', 'HIV-1 infection', '5-HT- neurons', '5-HT uptake', 'Rh(D)- blood', 'Rh(D) blood']),
  ('HIV- versus healthy women | ER+ or PR+ tumours | Cl^- and water', ARRAY['HIV- versus healthy women', 'HIV(−) versus healthy women', 'ER+ or PR+ tumours', 'Cl^- and water', 'Cl- and water'],
          ARRAY['HIV versus healthy women', 'HIV+ versus healthy women', 'ER or PR tumours', 'ER+ or PR- tumours', 'Cl and water']),
  -- In a text, a hyphen is no minus if a number or its word is still to come.
  ('HIV- | 5-HT- | Rh(D)-', ARRAY['HIV- women', 'HIV- and healthy women', '5-HT− neurons', 'Rh(D)- blood', 'Rh(D) (-) blood'],
          ARRAY['HIV+ women', 'HIV women', 'HIV-1 infection', 'HIV- 1 infection', 'HIV-infected women', 'HIV- and HCV-infected women', 'HIV-, HBV-, and HCV-infected women', 'HIV-/HCV-infected women', 'HIV- or HCV-infected women', 'HIV- but not HCV-infected women', 'HIV- rather than HCV-infected women', 'HIV- and COVID-19-related stigma', 'HIV- and HTLV-1-infected women', 'HIV- and hepatitis C virus-infected women', '5-HT+ neurons', '5-HT uptake', '5-HT-induced fever', 'Rh(D)+ blood', 'Rh(D)-negative blood']),
  -- But if the next name has a sign of its own, the first one keeps its sign.
  ('HBsAg- | Lin- | AQP4-IgG-', ARRAY['HBsAg-/anti-HBc+ donors', 'Lin-/c-Kit+ cells', 'AQP4-IgG-/MOG-IgG+ disease'], ARRAY['HBsAg+/anti-HBc+ donors', 'HBsAg-/anti-HBc-positive donors', 'Lin+/c-Kit+ cells', 'AQP4-IgG+/MOG-IgG+ disease']),
  ('HBsAg-/anti-HBc+ donors | HBeAg- and HBeAg+ patients | ER+PR- tumours', ARRAY['HBsAg-/anti-HBc+ donors', 'HBsAg(-)/anti-HBc(+) donors', 'HBeAg- and HBeAg+ patients', 'ER+PR- tumours', 'ER+/PR- tumours'],
          ARRAY['HBsAg+/anti-HBc+ donors', 'HBsAg/anti-HBc+ donors', 'HBeAg and HBeAg+ patients', 'HBeAg+ and HBeAg- patients', 'ER+PR+ tumours', 'ER-/PR- tumours', 'ER/PR- tumours']),
  ('HBsAg-/HBeAg- donors', ARRAY['HBsAg-/HBeAg- donors', 'HBsAg(−)/HBeAg(−) donors'], ARRAY['HBsAg+/HBeAg- donors', 'HBsAg/HBeAg- donors', 'HBsAg-/HBeAg+ donors']),
  -- A name in brackets may have the next sign.
  ('A+T-(N)-', ARRAY['A+T-(N)- participants', 'A+/T-/(N)- participants', 'A(+)T(−)(N)(−) participants'], ARRAY['A+T+(N)- participants', 'A-T-(N)- participants', 'A+T-(N)+ participants', 'A+T(N)- participants']),
  -- Inside a term, its own next words tell what a hyphen is. So such a term finds the text that it was copied from, whatever follows there.
  ('ER-/PR tumours | HIV- and HCV | LDL- and HDL cholesterol', ARRAY['ER-/PR tumours and HER2-positive disease', 'HIV- and HCV coinfection', 'HIV- and HCV-infected women', 'LDL- and HDL cholesterol in middle-aged men'],
          ARRAY['ER/PR tumours', 'ER+/PR tumours', 'HIV and HCV coinfection', 'HIV+ and HCV coinfection', 'LDL and HDL cholesterol']),
  -- In a term, a hyphen that waits for its word is no minus either. And a plus between two words or in a compound only separates them.
  ('short- and long-term outcomes | SHORT-, MID- AND LATE-TERM effects | T-/B-cell ratio | omega- 3', ARRAY['Short- and long-term outcomes', 'Short and long-term outcomes', 'Short-, mid- and late-term effects', 'T-/B-cell ratio', 'T/B-cell ratio', 'T/B cell ratio', 'Omega-3 index'],
          ARRAY['Short+ and long-term outcomes', 'Omega index']),
  ('pre- and postoperative care | peri-/postmenopausal women | T- and B lymphocytes | (R)- and (S)-ketamine | GIP- and GLP-1-based therapies | HIV- and hepatitis C virus-infected women | ER- positive tumours',
          ARRAY['Pre and postoperative care', 'Peri/postmenopausal women', 'T and B lymphocytes', 'R- and S-ketamine', 'GIP and GLP-1-based therapies', 'HIV and hepatitis C virus-infected women', 'ER-positive tumours'], ARRAY['ER+ positive tumours']),
  -- Before a number, a sign counts where a bracket or a comma shows that the hyphen does not join the two. Digits of other scripts are no such number, here as in TypeScript.
  ('ER(-) 5-year survival | HIV-,30 patients | HIV+, 40 patients | D(-)-3-hydroxybutyrate | ER- ٣ cells', ARRAY['ER(-) 5-year survival', 'ER- ٣ cells', 'HIV-,30 patients', 'HIV−, 30 patients', 'HIV+,40 patients', 'D(-)-3-hydroxybutyrate', 'D-3-hydroxybutyrate'],
          ARRAY['ER(+) 5-year survival', 'ER 5-year survival', 'ER+ ٣ cells', 'ER ٣ cells', 'HIV+, 30 patients', 'HIV, 30 patients', 'HIV-, 40 patients', 'HIV, 40 patients']),
  ('Na+/K+-ATPase | Na+K+-ATPase | Ca++-ATPase | NAD+-dependent enzymes | TDF+FTC | D(-)-lactate', ARRAY['Ca++-ATPase', 'Ca-ATPase', 'Na+/K+-ATPase', 'Na+K+-ATPase', 'Na(+),K(+)-ATPase', 'Na/K-ATPase', 'NAD+-dependent enzymes', 'NAD-dependent enzymes', 'TDF+FTC', 'TDF/FTC', 'D(-)-lactate', 'D-lactate'], ARRAY['Na-ATPase', 'NAD dependents', 'FTC']),
  ('CD3^-CD56^+ NK cells | CD11b^+Gr-1^+ MDSC', ARRAY['CD3^-CD56^+ NK cells', 'CD3-CD56+ NK cells', 'CD11b^+Gr-1^+ MDSC', 'CD11b+Gr-1+ MDSC'], ARRAY['CD3^+CD56^+ NK cells', 'CD3+CD56+ NK cells', 'CD11b^-Gr-1^+ MDSC', 'CD11b-Gr-1+ MDSC']),
  ('CD8^+ CD28^- T cells | HER2^- 14 patients', ARRAY['CD8^+ CD28^- T cells', 'CD8+ CD28- T cells', 'CD8⁺ CD28⁻ T cells', 'HER2^- 14 patients', 'HER2- 14 patients'], ARRAY['CD8+ CD28+ T cells', 'CD8- CD28- T cells', 'CD8 CD28 T cells', 'CD8+ CD28 T cells', 'HER2^+ 14 patients', 'HER2 14 patients']),
  ('HER2^-(n = 12) | Cl^- channels', ARRAY['HER2^-(n = 12)', 'HER2(n = 12)', 'Cl^- channels', 'Cl- channels'], ARRAY['HER2^+(n = 12)', 'Cl 2 channels']),
  ('CD3- CD56+ NK cells | CD45RA + T cells', ARRAY['CD3- CD56+ NK cells', 'CD3-CD56+ NK cells', 'CD3⁻CD56⁺ NK cells', 'CD3(-)CD56(+) NK cells', 'CD45RA+ T cells', 'CD45RA + T cells', 'CD45RA(+) T cells'], ARRAY['CD3+CD56+ NK cells', 'CD3 CD56+ NK cells', 'CD3-CD56 NK cells', 'CD45RA- T cells', 'CD45RA T cells', 'CD45RA(-) T cells']),
  ('CD3- PD-1+ | CD4- CD45RA+ | CD8- CD56(+) | CD19- CD14- | CD5- NK1.1+ | CD27- IgD+',
               ARRAY['CD3-PD-1+ T cells', 'CD3‐PD‐1+ T cells', 'CD4-CD45RA+ T cells', 'CD8-CD56(+) NK cells', 'CD19-CD14- cells', 'CD5-NK1.1+ cells', 'CD5-NK1·1+ cells', 'CD5-NK1⋅1+ cells', 'CD5-NK1∙1+ cells', 'CD5-NK1．1+ cells', 'CD27-IgD+ B cells'],
               ARRAY['CD3-PD-1 T cells', 'CD3+PD-1+ T cells', 'CD4-CD45RA T cells', 'CD8-CD56 NK cells', 'CD19-CD14-depleted cells', 'CD5-NK1.1 cells', 'CD27+IgD+ B cells']),
  ('Gr-1- F4/80+ cells', ARRAY['Gr-1- F4/80+ cells', 'Gr-1-F4/80+ cells', 'Gr-1⁻F4/80⁺ cells', 'Gr-1^-F4/80^+ cells'], ARRAY['Gr-1+F4/80+ cells', 'Gr-1-F4/80 cells', 'Gr-1 F4/80+ cells']),
  ('CD3- CD19- CD56+ cells | CD7-', ARRAY['CD3- CD19- CD56+ cells', 'CD3-CD19-CD56+ cells', 'CD3⁻CD19⁻CD56⁺ cells', 'CD3(-)CD19(-)CD56(+) cells', 'CD7-CD19-CD14-CD56+NK cells', 'CD7-IgD-PD-1^+ cells'],
               ARRAY['CD3+CD19-CD56+ cells', 'CD3-CD19+CD56+ cells', 'CD3-CD19-CD56- cells', 'CD3-CD19-CD56 cells', 'CD7-CD19-CD14-specific cells']),
  ('CD27- | HER3-', ARRAY['CD27-IgD+ B cells', 'CD27-IgM- B cells', 'CD27-sIgM+ B cells', 'CD27-Nestin+ cells', 'HER3-HER4+ tumours'], ARRAY['CD27-IgD B cells', 'CD27-bound- and free forms', 'CD27-FITC-stained cells', 'HER3-HER4-targeted drugs']),
  -- The number behind a letter and a point, or behind capitals and a slash, belongs to a name as well.
  ('BA.4 | B.1.1.7 | C57BL/6', ARRAY['Omicron BA.4', 'Omicron BA.4/5', 'Omicron BA.4-specific', 'Lineage B.1.1.7', 'Lineage B.1.1.7-S', 'C57BL/6 mice', 'C57BL/6 x 129 mice', 'C57BL/6-129 mice', 'Omicron BA,4'],
               ARRAY['Omicron BA.45', 'Omicron BA.4.1', 'Lineage B.1.1', 'Lineage B.1.1.70', 'Lineage B.1.1.7.1', 'C57BL/60 mice', 'C57BL/6.5 mice']),
  -- Two digits and more behind such a minus are a place in a gene, one is a power: IL-10(-1082), kg(-1).
  ('IL-10(-1082) | TNF-α(-308) | IL-6 (-174)', ARRAY['IL-10(-1082) G/A', 'IL-10 (-1082) G/A', 'IL-10 -1082 G/A', 'TNF-α(-308) G/A', 'TNF-α (-308) G/A', 'TNF-α-308 G/A', 'IL-6(-174) G/C'], ARRAY['IL-10(1082) G/A', 'IL-10 1082 G/A', 'TNF-α(308) G/A', 'TNF-α 308 G/A', 'IL-6(174) G/C']),
  ('IL 10',    ARRAY['IL-10 levels', 'IL 10 levels', 'IL10 levels'], ARRAY['IL-10(-1082) carriers', 'IL-100 levels']),   -- the 10 could begin a power, as in "dose of 10(6)"
  ('HER2- (n = 52) | [Ca2+]i', ARRAY['HER2- (n = 52)', 'HER2(-) (n = 52)', '[Ca2+]i', '[Ca²⁺]i', '[Ca(2+)](i)'], ARRAY['HER2+ (n = 52)', 'HER2 (n = 52)', 'HER2- (n = 520)', '[Ca2]i']),
  -- An x between a digit and a capital is the multiplication sign.
  ('5xFAD | 3×Tg-AD', ARRAY['5xFAD mice', '5×FAD mice', '5XFAD mice', '3xTg-AD mice', '3×Tg-AD mice'], ARRAY['5FAD mice', '5-FAD mice', '15xFAD mice', '3Tg-AD mice']),
  ('=46XY | =P2XR', ARRAY['A 46XY karyotype', 'A 46xY karyotype', 'The P2XR family', 'The P2XRs'], ARRAY['A 46Y karyotype', 'A 46xy karyotype', 'The P2R family']),
  ('=5XFAD | =3×TG', ARRAY['5XFAD mice', '5xFAD mice', '5×FAD mice', '3XTG mice', '3xTG mice', '3×TG mice'], ARRAY['5FAD mice', '5xFad mice', '3TG mice']),
  ('=X-ALD', ARRAY['X-ALD', 'XALD'], ARRAY['x-ALD']),
  ('5XFAD | 1,4xylanase', ARRAY['5×FAD mice', '5xFAD mice', '5XFAD mice', 'Endo-1,4-xylanase'], ARRAY['5FAD mice', '5-FAD mice', 'Endo-1,4×ylanase']),
  ('B.1.1.7 | kcal/kg/24 | mRNA/5', ARRAY['With mRNA/5 mg', 'B.1.1.7 variant', 'B.1.1.7 – 2 years later', '30 kcal/kg/24 h'], ARRAY['B.1.1.7.1 variant', 'B.1.1.75', 'B.1.1-7', '30 kcal/kg/24–48 h', 'With mRNA/5–10 mg']),
  ('10^- 6 M', ARRAY['10^- 6 M', '10^-6 M', '10⁻⁶ M', '10(-6) M'], ARRAY['10^6 M', '10-6 M', '10(6) M']),
  ('ב-10(6) תאים', ARRAY['ב-10(6) תאים', 'ב-10⁶ תאים', 'ב-10^6 תאים'], ARRAY['ב-106 תאים', 'ב-10 6 תאים', 'ב-10⁵ תאים']),
  ('30 kg/m2', ARRAY['A BMI of 30 kg/m2'], ARRAY['BMI 25-< or = 30 kg/m2', 'BMI 25 – </= 30 kg/m2', 'BMI 25-<30 kg/m2']),
  ('2% lidocaine | $1,200', ARRAY['A 2% lidocaine gel', 'A cost of $1,200'], ARRAY['A 2½% lidocaine gel', 'A 2.2% lidocaine gel', 'A cost of -$1,200', 'A cost of −$1,200', 'Costs of $500-$1,200', 'A cost of $1,200.50']),
  ('$50,000 | US-$600', ARRAY['Of US-$50,000 per QALY', 'It was cheap--$50,000 per QALY', 'It was cheap—$50,000 per QALY', 'Per QALY (A)-$50,000', 'Of US$600', 'Of US $600', 'Of US-$600', 'Per QALY [A]-$50,000'], ARRAY['A saving of -$50,000', 'A saving of (-$50,000)', '-$50,000 saved', 'Of $10,000-$50,000', 'Of 5%-$50,000', 'A saving of -$600']),
  -- Of two dashes in a term the second may be a minus. Such a term finds its own text, and none without a dash.
  ('−$8.3 million–−$2.1 million | cheap––$40,000', ARRAY['CI −$8.3 million–−$2.1 million', 'CI −$8.3 million--$2.1 million', 'Cheap––$40,000', 'Cheap—$40,000'], ARRAY['CI −$8.3 million $2.1 million', 'CI $8.3 million–−$2.1 million', 'Cheap $40,000']),
  ('effective--$70,000 | from US-$80 to US-$90 | (57)-$500', ARRAY['Effective--$70,000', 'From US-$80 to US-$90', 'From US $80 to US $90', 'Fig (57)-$500'], ARRAY['Effective $70,000', 'Effective €70,000', 'From US $80 to US -$90', 'Fig (57) $500']),
  ('cost of -$2,300', ARRAY['A cost of -$2,300', 'A cost of −$2,300'], ARRAY['A cost of $2,300', 'A cost of - $2,300']),
  -- Rarer signs that change what is asked for: infinity and a sum, the sexes, a division, other currencies, and the triangles
  -- typed for a delta. A term without its sign would find what it does not ask for. A mathematical bracket only separates.
  ('AUC(0-∞) | AUC∞ | ∑PFAS', ARRAY['AUC(0-∞) was 7', 'AUC (0–∞)', 'AUC∞ was 7', 'The ∑PFAS level'], ARRAY['AUC(0-t) was 7', 'AUC(0-24)', 'AUC(0)', 'The AUC', 'The PFAS level']),
  ('♀ mice | wild ♂ rats', ARRAY['Adult ♀ mice', 'Wild ♂ rats'], ARRAY['Adult ♂ mice', 'Adult mice', 'Wild ♀ rats', 'Wild rats', 'Wild, rats']),
  ('2÷7 mg | dose; 5 mg', ARRAY['2÷7 mg', '2 ÷ 7 mg', 'A dose: 5 mg', 'A dose ⟨5 mg⟩'], ARRAY['2-7 mg', '2.7 mg', '2 7 mg', '27 mg', '7 mg', 'A dose ±5 mg']),
  ('tax of 5¢ | 10 ฿ | ￥100 | ＄200 | £300 | ₩400', ARRAY['Of ＄200', 'Of ﹩200', 'Of £300', 'Of ￡300', 'Of ₩400', 'Of ￦400', 'A tax of 5¢', 'A tax of 5￠', 'Of 10 ฿', 'Of ¥100', 'Of ￥100', 'Of $200'], ARRAY['A tax of 5%', 'A tax of $5', 'A tax of 5 cents', 'Of 10 €', 'Of $100', 'Of 100', 'Of 200', 'Of €300', 'Of 300', 'Of ¥400', 'Of 400']),
  ('∆BMI | △Ct | Δ9-THC', ARRAY['The ΔBMI', 'The ∆BMI', 'The △BMI', 'The 2-ΔCt method', 'The 2−△△Ct method', 'Δ9-THC', '∆9-THC', '∆-9-THC', '△-9-THC'], ARRAY['The BMI', 'The Ct', '9-THC', 'The αBMI']),
  -- Marks that only look like a comparison are used as one.
  ('HbA1c ˃ 7% | p 〈 .05 | p ' || chr(9001) || ' .06 | p 〉 .07 | p ' || chr(9002) || ' .08', ARRAY['P > .07', 'P〉.07', 'P > .08', 'P' || chr(9002) || '.08', 'HbA1c > 7%', 'HbA1c ˃7%', 'P〈.05', 'P < .05', 'P' || chr(9001) || '.06', 'P < .06'], ARRAY['HbA1c ˂7%', 'HbA1c 7%', 'P〉.05', 'P > .05', 'P .05', 'P' || chr(9002) || '.06', 'P〈.07', 'P < .07', 'P .07', 'P' || chr(9001) || '.08']),
  -- A power behind a caret and a blank is one. Behind a word the number is none, so a range may follow its bracket.
  ('titre of 10^ 4.5 | height^2.7 | diluted to 10^-4.6 | cut to 10 ^4.7', ARRAY['Cut to 10(4.7)', 'Diluted to 10(-4.6)', 'Diluted to 10⁻⁴.⁶', 'A titre of 10^4.5 TCID50', 'A titre of 10(4.5) TCID50', 'Mass/height^2.7', 'Mass/height(2.7)', 'Mass/height(2.7)-3 groups'], ARRAY['A titre of 10(4.5)-10(5.5) TCID50', 'A titre of 10 4.5 TCID50', 'Mass/height 12.7', 'Diluted to 10(-4.6)-10(-5.6)', 'Diluted to 10^4.6', 'Cut to 10(4.7)-10(5.7)']),
  -- One half of +/-, -/- or +/+ is no sign of its own, and a bracket before ± says nothing.
  ('aged 65+ | GLP1R- mice | CD4+ | HLA-B27+', ARRAY['Adults aged 65+', 'GLP1R- mice', 'CD4+/CD8- cells', 'CD4+ cells', 'HLA-B27+ patients'], ARRAY['Adults aged 65 +/- 8', 'Adults aged 65+/-8', 'GLP1R+/- mice', 'GLP1R-/- mice', 'GLP1R-/-mice', 'GLP1R+ mice', 'CD4+/- cells', 'CD4+／- cells', 'CD4+∕− cells', 'CD4+/+ mice', 'HLA-B27+/- patients', 'CD4-/+ cells', 'CD4-∕+ cells']),
  ('CD4+ CD8+', ARRAY['Helper (CD4(+)), CD8(+) cells', 'CD4+, CD8+ cells', 'CD4+CD8+ cells'], ARRAY['CD4, CD8+ cells', 'CD4+ and CD8+ cells']),
  ('CD20- | CD45RA+', ARRAY['CD20- cells', 'CD45RA+ T cells'], ARRAY['CD20-/- mice', 'CD20-/-mice', 'CD20-/+ mice', 'CD45RA+/- T cells', 'CD45RA(+/-) T cells', 'CD45RA-/+ T cells', 'CD45RA+/+ T cells', 'CD45RA(+/+) T cells']),
  ('(±)-3,4-MDMA | (+/-)8-OH-DPAT', ARRAY['(±)-3,4-MDMA', '(±)3,4-MDMA', '(+/-)-3,4-MDMA', '(+/-)3,4-MDMA', '(±)-8-OH-DPAT', '(+/-)8-OH-DPAT'], ARRAY['(+)-3,4-MDMA', '3,4-MDMA', '8-OH-DPAT']),
  ('±.17 | ±$20 | ±.5 mm', ARRAY['A mean ±.17', 'A mean +/-.17', 'A mean +/- .17', 'A cost of ±$20', 'A cost of +/-$20', '2 +/-.5 mm'], ARRAY['A mean .17', 'A mean -.17', 'A mean ±17', 'A cost of -$20', 'A cost of $20', '2 -.5 mm']),
  ('5.2 ± 1.3 | 6.2 (±1.4)', ARRAY['5.2 ± 1.3', '5.2 (±1.3)', '5.2 (+/-1.3)', '5.2 [± 1.3]', '6.2 ± 1.4', '6.2 (+/- 1.4)'], ARRAY['5.2 (1.3)', '5.2 ± 1.35', '5.2 ± 11.3', '6.2 (1.4)', '6.2 + 1.4']),
  ('ratio of 1', ARRAY['A ratio of 1', 'A ratio of 1: see below'], ARRAY['A ratio of 1 : 2', 'A ratio of 1:2', 'A ratio of 1 ∶ 2']),
  -- A text may begin with a point or a slash before a range.
  ('60 mg',    ARRAY['60 mg daily', '/60 mg daily'], ARRAY['/50-60 mg daily', ':50-60 mg daily', ',50-60 mg daily', '.50-60 mg daily', '.60 mg daily', '-60 mg daily']),
  -- Hebrew text often has a mark for the writing direction next to a hyphen, and a prefix with a hyphen before a number.
  ('10 ק״ג', ARRAY['ירידה של 10 ק״ג', 'ירידה של כ-10 ק״ג'], ARRAY['ירידה של כ-5–10 ק״ג', 'ירידה של 5–10 ק״ג']),
  ('2' || chr(8207) || '-5 מ״ג', ARRAY['מינון 2-5 מ״ג', 'מינון 2' || chr(8207) || '-' || chr(8207) || '5 מ״ג'], ARRAY['מינון 2.5 מ״ג', 'מינון 5 מ״ג']),
  ('5 מ״ג | מעל 7%', ARRAY['מינון 5 מ״ג', 'מינון ב' || chr(8207) || '-5 מ״ג', 'מינון 5 מ"ג', 'סוכר מעל 7%'], ARRAY['מינון 2.5 מ״ג', 'מינון 2–5 מ״ג', 'מינון 15 מ״ג', 'סוכר מעל 7.5%', 'סוכר מעל 70%', 'סוכר מעל 7']),
  ('ב' || chr(8207) || '-5 מ״ג', ARRAY['מינון ב-5 מ״ג', 'מינון ב' || chr(8207) || '-5 מ״ג'], ARRAY['מינון 5 מ״ג']),
  -- So the number behind a prefix is no name, in a term either.
  ('ל-5 - 10 ימים | וב-1 500 חולים', ARRAY['טיפול ל-5 - 10 ימים', 'טיפול ל-5–10 ימים', 'בישראל וב-1 500 חולים'], ARRAY['טיפול ל-5.10 ימים', 'טיפול ל-5 10 ימים', 'בישראל וב-1,500 חולים', 'בישראל וב-500 חולים']);
-- Every sign that makes one number of two, in each of its forms, and whether it also does so with blanks around it.
CREATE TEMP TABLE joins AS
SELECT plain, form, apart, row_number() OVER () AS n, '2' || form || '7 mg' AS close, CASE WHEN apart THEN '2 ' || form || ' 7 mg' END AS wide
  FROM (VALUES ('.', '.·⋅∙．', false), (',', ',，', false), ('''', '''’‘´`′＇"″', false), ('^', '^', false), (':', ':∶：', true), ('/', '/⁄∕／', true), ('~', '~∼～〜˜', true), ('×', '×xX', true),
               ('-', '-‐‑‒–—―−⁻₋⸺⸻﹘﹣－־֊᐀᠆⁓⸗⸚⹀⹝〰゠︱︲˗', true)) AS s(plain, forms, apart) CROSS JOIN LATERAL regexp_split_to_table(forms, '') AS form;
INSERT INTO terms (term, finds, passes) VALUES
  -- Neither of the two is a number of its own, before or behind the sign,
  ('7 mg',     ARRAY['A 7 mg dose'], ARRAY(SELECT close FROM joins)),
  ('7-mg',     ARRAY['A 7 mg dose'], ARRAY(SELECT wide FROM joins WHERE apart) || ARRAY['2 ± 7 mg', '2 +/- 7 mg', '2 ＋/- 7 mg', '2 +／− 7 mg', '2 -/+ 7 mg', '2 −／⁺ 7 mg', '2 (-/+7 mg)', '2 ∓ 7 mg']),
  ('n = 7',    ARRAY['With n = 7'], ARRAY(SELECT 'With n = 7' || form || '2' FROM joins) || ARRAY['With n = 7÷2']),
  ('n =7',     ARRAY['With n = 7'], ARRAY(SELECT 'With n = 7 ' || form || ' 2' FROM joins WHERE apart)),
  -- nor is one with a minus or a point of its own. Of a name, only a point, a comma or a colon before a digit, a power or a fraction makes another one.
  ('8 mg',     ARRAY['A change of 8 mg'], ARRAY(SELECT 'A change of ' || form || '8 mg' FROM joins WHERE plain IN ('-', '.', ','))),
  ('Aβ7',      ARRAY(SELECT 'Aβ7' || form || '2' FROM joins WHERE plain IN ('/', '''', '-', '~') OR form = '×'), ARRAY(SELECT 'Aβ7' || form || '2' FROM joins WHERE plain NOT IN ('/', '''', '-', '~') AND form <> '×')),
  ('BMI 7',    ARRAY['BMI 7, 2'], ARRAY(SELECT 'BMI 7 ' || form || ' 2' FROM joins WHERE plain IN ('-', '~'))),
  -- The forms of a comparison in a text.
  ('≤7 mg',    ARRAY(SELECT 'Doses ' || form || '7 mg' FROM unnest(ARRAY['≤', '≦', '⩽', '<=', '＜=', '<＝', '< or =', '< OR = ', '</=', '< / = ', '<／=', '﹤=', '<﹦', '<⁼', '<₌']) form), ARRAY(SELECT 'Doses ' || form || '7 mg' FROM unnest(ARRAY['', '<', '=', '≥', '>=', '~', '±']) form)),
  ('≥7 mg',    ARRAY(SELECT 'Doses ' || form || '7 mg' FROM unnest(ARRAY['≥', '≧', '⩾', '>=', '＞=', '>＝', '> or =', '> OR = ', '>/=', '> / = ', '>／=', '﹥=', '>﹦', '>⁼', '>₌']) form), ARRAY(SELECT 'Doses ' || form || '7 mg' FROM unnest(ARRAY['', '>', '=', '≤', '<=', '~', '±']) form)),
  ('≈7 mg',    ARRAY['Doses ~7 mg', 'Doses ∼7 mg', 'Doses ≈7 mg', 'Doses ～7 mg', 'Doses ˜7 mg'], ARRAY['Doses 7 mg', 'Doses -7 mg', 'Doses =7 mg', 'Doses 2~7 mg', 'Doses 2 ~ 7 mg']),
  ('+7 mg | ±7 mg', ARRAY['Doses +7 mg', 'Doses ＋7 mg', 'Doses ﹢7 mg', 'Doses ⁺7 mg', '2 ± 7 mg'], ARRAY['Doses 7 mg', 'Doses -7 mg', 'Doses +-7 mg', 'Doses 2+7 mg', 'Placebo+7 mg']),
  ('7% fat',   ARRAY['A 7% fat diet', 'A 7％ fat diet', 'A 7 % fat diet', 'A 7﹪ fat diet'], ARRAY['A 7 fat diet', 'A 7‰ fat diet']),
  ('2 ∓ 8 mg | 2 +/- 9 and 3 +/- 9 mg', ARRAY['2 ± 8 mg', '2 ∓ 8 mg', '2 +/- 8 mg', '2 -/+ 8 mg', '2 ± 9 and 3 ± 9 mg', '2 +/- 9 and 3 +/- 9 mg'], ARRAY['2 8 mg', '2-8 mg', '2 ± 9 and 3 9 mg', '2 9 and 3 ± 9 mg']),
  ('2 ± 7 mg', ARRAY['2 ± 7 mg', '2±7 mg', '2 +/- 7 mg', '2 ＋/- 7 mg', '2 +／- 7 mg', '2 +/− 7 mg', '2 -/+ 7 mg', '2 −/＋ 7 mg', '2 ∓ 7 mg'], ARRAY['2 - 7 mg', '2/7 mg', '2 + 7 mg']);
-- Each sign that counts wherever it stands, alone or by both ends of its range. A term without it does not find a text that has it before a
-- number, and a term with it does not find a text without it. The signs right outside the ranges only separate. The last list counts beside a number only.
CREATE TEMP TABLE weighty AS SELECT chr(s) AS sign, 'word' || translate(n::text, '0123456789', 'abcdefghij') AS word, n FROM unnest(ARRAY[61, 65309, 65126, 8316, 8332, 126, 65374, 12316, 732, 177, 247, 9792, 9794, 60, 65308, 65124, 706, 12296, 62, 65310, 65125, 707, 12297, 9001, 9002, 8592, 8721, 8723, 8724, 8726, 8730, 8757, 8759, 8900, 8902, 8959, 10132, 10180, 10183, 10213, 10224, 10239, 10496, 10626, 10649, 11263]) WITH ORDINALITY AS c(s, n);
INSERT INTO terms (term, finds, passes) VALUES
  ('count; 9 mg', ARRAY(SELECT 'A count ' || chr(s) || '9 mg' FROM unnest(ARRAY[10131, 10181, 10182, 10214, 10223, 10627, 10648]) s), ARRAY(SELECT 'A count ' || sign || '9 mg' FROM weighty)
               || ARRAY(SELECT 'A count ' || chr(s) || '9 mg' FROM unnest(ARRAY[43, 8314, 8330, 65291, 65122, 726, 37, 65285, 65130, 8240, 8241, 176, 730, 8728, 9702, 215, 36, 162, 165, 1423, 1547, 2046, 2047, 2546, 2547, 2555, 2801, 3065, 3647, 6107, 8352, 8399, 43064, 65129, 65284, 65504, 65505, 65509, 65510]) s));
INSERT INTO terms (term, finds, passes)
SELECT string_agg(word || ' ' || sign || ' loss', ' | ' ORDER BY n), array_agg(word || ' ' || sign || ' loss'), array_agg(word || ' loss') FROM weighty GROUP BY (n - 1) / 12 ORDER BY min(n);
-- Two numbers with a sign between them are found with each form of that sign and with no other. A form in a term is the plain sign.
INSERT INTO terms (term, finds, passes)
SELECT '2' || plain || '7 mg', array_agg(close) || array_remove(array_agg(wide), NULL), ARRAY(SELECT o.close FROM joins o WHERE o.plain <> j.plain) || ARRAY['27 mg', '2 7 mg', '7 mg'] FROM joins j GROUP BY plain ORDER BY min(n);
INSERT INTO terms (term, finds, passes)
SELECT string_agg('2' || form || (30 + n) || ' mg', ' | ' ORDER BY n), array_agg('2' || plain || (30 + n) || ' mg'), '{}' FROM joins GROUP BY (n - 1) / 12 ORDER BY min(n);
INSERT INTO terms (term, finds, passes)
SELECT string_agg(n || form || ' loss', ' | ' ORDER BY n), array_agg(n || plain || ' loss'), array_agg(n || ' loss')
  FROM (SELECT plain, form, 40 + row_number() OVER () AS n FROM (VALUES ('≥', '≧⩾'), ('≤', '≦⩽'), ('~', '≈'), ('°', 'º˚∘◦'), ('±', '∓'), ('+', '˖'), ('→', '⟶➔➜➝➞⮕'), ('<', '˂〈' || chr(9001)), ('>', '˃〉' || chr(9002))) AS s(plain, forms),
               regexp_split_to_table(forms, '') AS form) f GROUP BY (n - 41) / 12 ORDER BY min(n);
INSERT INTO public.papers (user_id, title)
SELECT DISTINCT '41000000-0000-0000-0000-0000000000a1'::uuid, t FROM terms, unnest(finds || passes) AS t;

SELECT is(
  (SELECT coalesce(array_agg(p.v ->> 'title' ORDER BY p.v ->> 'title' COLLATE "C"), '{}')
     FROM jsonb_array_elements(pg_temp.ask(pg_temp.request(pg_temp.concepts(t.term), '{}', jsonb_build_object('scope', jsonb_build_object('kind', 'selection', 'paper_ids',
            (SELECT jsonb_agg(x.id) FROM public.papers x WHERE x.user_id = '41000000-0000-0000-0000-0000000000a1' AND x.title = ANY (t.finds || t.passes)))))) -> 'papers') AS p(v)),
  ARRAY(SELECT f FROM unnest(t.finds) f ORDER BY f COLLATE "C"),
  'term "' || t.term || '" finds exactly its own spellings')
FROM terms t ORDER BY t.n;
SELECT is(
  (SELECT string_agg('"' || t.term || '" leaves ' || x.titles::text, E'\n' ORDER BY t.n)
     FROM terms t
    CROSS JOIN LATERAL (
            SELECT coalesce(array_agg(p.v ->> 'title' ORDER BY p.v ->> 'title' COLLATE "C"), '{}') AS titles
              FROM jsonb_array_elements(pg_temp.ask(pg_temp.request(pg_temp.concepts('!' || t.term), '{}', jsonb_build_object('scope', jsonb_build_object('kind', 'selection', 'paper_ids',
                     (SELECT jsonb_agg(x.id) FROM public.papers x WHERE x.user_id = '41000000-0000-0000-0000-0000000000a1' AND x.title = ANY (t.finds || t.passes)))))) -> 'papers') AS p(v)) x
    WHERE x.titles <> ARRAY(SELECT f FROM unnest(t.passes) f ORDER BY f COLLATE "C")),
  NULL, 'excluded, each of these terms removes exactly the texts it finds and leaves the others');

-- Whatever signs a text has between two parts, a term copied from it finds it: 509 strings of signs, each between two numbers, a word and a
-- number, a name and a number, a number and a word, the two halves of a name, and a name and a word. Only "IL- 20" is refused, as "HIV- 1" is below.
CREATE TEMP TABLE copied AS
SELECT row_number() OVER () AS n, signs, ARRAY(SELECT a || signs || b FROM (VALUES ('dose 5', '15 mg'), ('intake', '16 mg'), ('HER2', '17 mg'), ('trial 18', 'patients'), ('CD19', 'cells'), ('IL', '20'), ('ER', 'cells')) AS v(a, b) WHERE a || signs || b <> 'IL- 20') AS texts
  FROM (SELECT DISTINCT a || b || c AS signs
          FROM unnest(ARRAY['', ')', '%', '+', '-']) a, unnest(ARRAY['', ' ', ', ', ',', '; ', ': ', '. ', ' = ', '>', ' ≥ ', ' – ', '/', ' ± ', '×', ' + ', ' → ', '*']) b, unnest(ARRAY['', '(', '[', '-', '~', '$']) c) s;
INSERT INTO public.papers (user_id, title) SELECT '41000000-0000-0000-0000-0000000000a1', t FROM copied, unnest(texts) t;
SELECT is(
  (SELECT string_agg(c.signs, ' | ' ORDER BY c.n)
     FROM copied c
    CROSS JOIN LATERAL pg_temp.ask(pg_temp.request(pg_temp.concepts(array_to_string(c.texts, ' | ')), '{}', jsonb_build_object('scope', jsonb_build_object('kind', 'selection', 'paper_ids',
              (SELECT jsonb_agg(p.id) FROM public.papers p WHERE p.user_id = '41000000-0000-0000-0000-0000000000a1' AND p.title = ANY (c.texts)))))) a
    WHERE (a ->> 'total')::int IS DISTINCT FROM cardinality(c.texts)),
  NULL, 'a term finds the text that it was copied from, with any of ' || (SELECT count(*) FROM copied) || ' strings of signs between its parts');

-- A term with nothing left to look for stops the search and is named. SAM-e would
-- find every "same". The last one is over-long: each of its signs stands for six
-- letters. Of ½ and 5e-8 Unicode and the search would make other numbers. Beside
-- a blank, as in "- 80", "HER2 -" and "ER -", a minus could be a dash, and in "HIV+ve"
-- the sign is half of a word. And points before a number can stand for a range or for words that were left out.
SELECT is(pg_temp.ask(pg_temp.request(pg_temp.concepts('semaglutide', 'obesity | ' || bad)))::text,
  '{"terms": ["a202"], "status": "unsearchable_terms", "version": 1}', 'nothing to look for in "' || bad || '": the term is named and nothing is searched')
FROM unnest(ARRAY['%%%', 'x', 'of the', 'at ×', 'SAM-e', '=an', '=Hb', '=25', 'a1 b2 c3 d4 e5 f', repeat('㌖', 14), '½ dose', '1½ dose', 'p < 5e-8', '3.0E−4 M', '- 80 °C', '(– .5 kg)', '- $500', 'HER2 -', '(HER2 -)', '"HER2 -"', 'ER -', '(HIV −)', '5-HT -', 'ER ( - ) tumours', 'ER- 5-year survival', 'HIV− 1', 'HIV+ve', 'HIV -ve women', 'ER (+ve)', '“- 80 °C”', 'BMI 30 –', '5…10 mg', '5 ... 10 mg', '−10…−5 °C', '5…<10 mg', '5…, 10 mg', 'From $5... ($10)']) WITH ORDINALITY AS b(bad, n) ORDER BY n;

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
  ('range',      '{"abstract": "/50-60 mg daily", "keywords": [".70-80 mg daily"]}'),
  ('signs',      '{"title": "Mc4r(+/-) mice"}'),
  ('minus',      '{"keywords": ["-5 kg", "diet"]}'),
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
-- With a comparison in it, the second term would miss the text for that reason alone.
SELECT is(pg_temp.found_set(pg_temp.request(pg_temp.concepts('Mc4r(+/-) mice | age: ("65 years")'))), 'signs', 'nor does a term that holds many signs in a row');
SELECT is(pg_temp.found_set(pg_temp.request(pg_temp.concepts('quoted word'))) || '+' || pg_temp.found_set(pg_temp.request(pg_temp.concepts('back\slash'))), 'escaped+escaped', 'quotation marks and backslashes inside a keyword are read as stored, not as JSON escapes');
SELECT is(
  (SELECT concat_ws(' ', pg_temp.ask(pg_temp.request(pg_temp.concepts('5 kg'))) ->> 'total', a ->> 'total', a #>> '{papers,0,matches}') FROM pg_temp.ask(pg_temp.request(pg_temp.concepts('-5 kg'))) a),
  '0 1 {"c1": {"keywords": ["a101"]}}', 'the first keyword of a list reads like a text of its own: its minus is no hyphen, and the card says so too');
SELECT is(
  (SELECT concat_ws(' ', pg_temp.found_set(pg_temp.request(pg_temp.concepts('60 mg | 80 mg'))) || 'none', pg_temp.found_set(pg_temp.request(pg_temp.concepts('daily', '!60 mg', '!80 mg'))), a #>> '{papers,0,matches}') FROM pg_temp.ask(pg_temp.request(pg_temp.concepts('daily', '!60 mg', '!80 mg'))) a),
  'none range {"c1": {"abstract": ["a101"], "keywords": ["a101"]}}', 'a range is one at the beginning of a field as well, and a card names no concept that was excluded');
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
SELECT is((SELECT string_agg(n || ' = ' || pg_temp.found_set(pg_temp.request('[]', jsonb_build_object('authors', jsonb_build_object('names', jsonb_build_array(n))))), '; ' ORDER BY i) FROM unnest(ARRAY['Larsen', 'Ingrid Larsen', 'M Larsen', 'O''Brien', 'Larsen I', 'Nordmann Ingrid', 'Smith A', 'J Smith', 'j. smith', 'K Miller', 'JAM Hill', 'Smith John', 'Ada Lee', 'Li Jun', 'Grant Jr T', 'Mac Donald', 'LI Jun', 'MA, L', 'Doe J, Smith A', 'Roe K; Miller B', 'ABC -- (Study Group)', 'Trial (Europe) -- (Study Group)', 'Kovalʹ, Olena', 'Angelo', 'Ma X', 'ma x', 'Ma X P', 'Larsen-']) WITH ORDINALITY AS v(n, i)),
  'Larsen = n1 n2; Ingrid Larsen = n1; M Larsen = n2; O''Brien = n2; Larsen I = ; Nordmann Ingrid = ; Smith A = n4; J Smith = ; j. smith = ; K Miller = ; JAM Hill = ; Smith John = n5; Ada Lee = n5; Li Jun = n5; Grant Jr T = n5; Mac Donald = ; LI Jun = n5; MA, L = n5; Doe J, Smith A = n4; Roe K; Miller B = n4; ABC -- (Study Group) = n4; Trial (Europe) -- (Study Group) = n4; Kovalʹ, Olena = n5; Angelo = n3; Ma X = n1; ma x = n1; Ma X P = ; Larsen- = n1 n2',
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

-- One whole answer of each kind. answer.test.ts takes these texts from here, so the app's
-- reader is tested on what this function returns. The first asks for the second page of an
-- answer: one card with everything on it, and one of a paper that has nothing but a title.
SELECT pg_temp.clear();
INSERT INTO public.papers (id, user_id, title, abstract, year, journal, authors, keywords, mesh_terms, study_type, raw_publication_types)
SELECT ('41000000-0000-0000-0002-00000000000' || n)::uuid, '41000000-0000-0000-0000-0000000000a1', title, abstract, year, journal, authors::jsonb, keywords::jsonb, mesh::jsonb, assigned, types::jsonb FROM (VALUES
  (1, 'Ghrelin in adults', NULL, 2019, 'Appetite', '["One A"]', '["Ghrelin"]', '["Adult", "Ghrelin"]', 'RCT', '["Randomized Controlled Trial"]'),
  (2, 'Ghrelin and hunger hormones', 'A randomized comparison.', 2021, 'Obesity', '["One A", null, "Two B", "Three C", "Four D"]', '["Hunger"]', '["Adult", "Child"]', 'Trial', '["Journal Article"]'),
  (3, 'Ghrelin, randomised', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
  (4, 'Ghrelin in children', NULL, 2020, NULL, NULL, NULL, '["Child"]', NULL, '["Randomized Controlled Trial"]'),
  (5, 'Ghrelin in mice', NULL, 2020, NULL, NULL, NULL, NULL, NULL, '["Randomized Controlled Trial"]')) AS p(n, title, abstract, year, journal, authors, keywords, mesh, assigned, types);
INSERT INTO public.paper_projects (paper_id, project_id) SELECT ('41000000-0000-0000-0002-00000000000' || n)::uuid, '41000000-0000-0000-0000-0000000000b1' FROM unnest(ARRAY[1, 2, 4]) n;
INSERT INTO public.paper_tags (paper_id, tag_id) VALUES ('41000000-0000-0000-0002-000000000001', '41000000-0000-0000-0000-0000000000c1');
SELECT is(
  pg_temp.ask(pg_temp.request(pg_temp.concepts('ghrelin | hunger hormone', '!mice'), '{"study_design": {"designs": ["randomized_controlled_trial"], "include_unconfirmed": true}, "indexed_age": {"rule": "exclude_child_only"}}',
                              '{"page": {"limit": 2, "offset": 1}, "include": {"facets": true, "ordered_ids": 2}}')),
  $answer_found${
    "version": 1, "status": "ok", "scope": {"kind": "library", "papers": 5}, "total": 3,
    "constraints": [
      {"kind": "concept", "ref": "c1", "role": "require", "alone": 5, "without": 3, "unrecorded": 2},
      {"kind": "concept", "ref": "c2", "role": "exclude", "alone": 4, "without": 4, "unrecorded": 3},
      {"kind": "study_design", "alone": 5, "without": 3, "unrecorded": 2},
      {"kind": "indexed_age", "alone": 4, "without": 4, "unrecorded": 1}],
    "study_design": {"of": 3, "recorded_match": 1, "recorded_other": 0, "unconfirmed": 2, "not_recorded": 0},
    "indexed_age": {"of": 4, "child_only": 1, "child_and_adult": 1, "adult_only": 1, "no_age_heading": 0, "no_headings": 1},
    "missing": {"of": 3, "year": 1, "abstract": 2, "headings": 1, "study_design": 2},
    "page": {"limit": 2, "offset": 1, "returned": 2},
    "papers": [
      {"id": "41000000-0000-0000-0002-000000000002", "title": "Ghrelin and hunger hormones", "year": 2021, "journal": "Obesity", "authors": {"names": ["One A", "Two B", "Three C"], "total": 4}, "assigned_study_type": "Trial",
       "recorded_types": ["Journal Article"], "study_design": "unconfirmed", "indexed_age": "child_and_adult", "matches": {"c1": {"title": ["a101", "a102"]}}},
      {"id": "41000000-0000-0000-0002-000000000003", "title": "Ghrelin, randomised", "year": null, "journal": null, "authors": {"names": [], "total": 0}, "assigned_study_type": null,
       "recorded_types": [], "study_design": "unconfirmed", "indexed_age": "no_headings", "matches": {"c1": {"title": ["a101"]}}}],
    "ordered_ids": {"ids": ["41000000-0000-0000-0002-000000000001", "41000000-0000-0000-0002-000000000002"], "omitted": 1},
    "facets": {
      "projects": {"values": [{"id": "41000000-0000-0000-0000-0000000000b1", "name": "Project 1", "papers": 2}], "omitted": 0},
      "tags": {"values": [{"id": "41000000-0000-0000-0000-0000000000c1", "name": "Tag 1", "papers": 1}], "omitted": 0},
      "keywords": {"values": [{"value": "Ghrelin", "papers": 1}, {"value": "Hunger", "papers": 1}], "omitted": 0}}
  }$answer_found$::jsonb, 'a whole answer: the second page, a list that leaves one paper out, and an author list that holds a JSON null');
SELECT is(
  pg_temp.ask(pg_temp.request(pg_temp.concepts('leptin'), '{}', '{"page": {"limit": 10, "offset": 0}, "include": {"facets": true, "ordered_ids": 500}}')),
  $answer_none${
    "version": 1, "status": "ok", "scope": {"kind": "library", "papers": 5}, "total": 0,
    "constraints": [{"kind": "concept", "ref": "c1", "role": "require", "alone": 0, "without": 5, "unrecorded": 4}],
    "study_design": null, "indexed_age": null, "missing": {"of": 0, "year": 0, "abstract": 0, "headings": 0, "study_design": 0},
    "page": {"limit": 10, "offset": 0, "returned": 0}, "papers": [], "ordered_ids": {"ids": [], "omitted": 0},
    "facets": {"projects": {"values": [], "omitted": 0}, "tags": {"values": [], "omitted": 0}, "keywords": {"values": [], "omitted": 0}}
  }$answer_none$::jsonb, 'a whole answer: nothing found');
SELECT is(
  pg_temp.ask(pg_temp.request(pg_temp.concepts('ghrelin | of the', '½ dose'))),
  $answer_terms${"version": 1, "status": "unsearchable_terms", "terms": ["a102", "a201"]}$answer_terms$::jsonb, 'a whole answer: terms that cannot be searched for, by reference');
SELECT is(
  pg_temp.ask(pg_temp.request('[]', '{"projects": {"include": ["41000000-0000-0000-0002-0000000000d1"], "match": "any", "exclude": ["41000000-0000-0000-0002-0000000000d2"]}, "tags": {"include": [], "match": "any", "exclude": ["41000000-0000-0000-0002-0000000000d3"]}}',
                              '{"scope": {"kind": "selection", "paper_ids": ["41000000-0000-0000-0002-000000000001", "41000000-0000-0000-0002-0000000000d4"]}}')),
  $answer_ids${"version": 1, "status": "unavailable_reference", "unavailable": {
    "projects": ["41000000-0000-0000-0002-0000000000d1", "41000000-0000-0000-0002-0000000000d2"], "tags": ["41000000-0000-0000-0002-0000000000d3"], "papers": ["41000000-0000-0000-0002-0000000000d4"]}}$answer_ids$::jsonb,
  'a whole answer: ids that name nothing here, by kind');

-- A sign behind a name, with the ids of the papers. Paper 4 has both signs. Each row is asked with the terms as words and as acronyms.
SELECT pg_temp.clear();
INSERT INTO public.papers (id, user_id, title, abstract)
SELECT ('41000000-0000-0000-0002-0000000000' || lpad(n::text, 2, '0'))::uuid, '41000000-0000-0000-0000-0000000000a1', title, 'A cohort.' FROM unnest(ARRAY[
  'ER+ breast cancer', 'ER− breast cancer', 'ER breast cancer', 'ER+ versus ER- breast cancer', 'Gastric cancer', 'HIV+ women', 'HIV- women', 'HIV in women', '5-HT+ neurons', '5-HT- neurons', '5-HT uptake']) WITH ORDINALITY AS t(title, n);
CREATE FUNCTION pg_temp.numbers(p_request jsonb) RETURNS text LANGUAGE sql AS $hlp$
  SELECT CASE WHEN a ->> 'status' = 'ok' THEN (SELECT string_agg(i.n::text, ' ' ORDER BY i.n) FROM jsonb_array_elements(a -> 'papers') AS p(v) CROSS JOIN LATERAL (SELECT right(p.v ->> 'id', 2)::int AS n) i) ELSE a::text END
    FROM pg_temp.ask(p_request) a
$hlp$;
SELECT is(concat_ws(' | ', pg_temp.numbers(pg_temp.request(pg_temp.concepts(VARIADIC q.concepts))),
                    pg_temp.numbers(pg_temp.request(pg_temp.concepts(VARIADIC ARRAY(SELECT regexp_replace(c, '(^!?|[|] )(?=[A-Z0-9])', '\1=', 'g') FROM unnest(q.concepts) WITH ORDINALITY AS u(c, i) ORDER BY i))))),
          concat_ws(' | ', q.papers, q.papers), 'signs: ' || array_to_string(q.concepts, ', ') || ' finds papers ' || q.papers)
FROM (VALUES
  (1, ARRAY['ER+'], '1 4'), (2, ARRAY['ER-'], '2 4'), (3, ARRAY['ER'], '1 2 3 4'), (4, ARRAY['ER(+)'], '1 4'), (5, ARRAY['ER (−)'], '2 4'),
  (6, ARRAY['HIV+'], '6'), (7, ARRAY['HIV−'], '7'), (8, ARRAY['HIV'], '6 7 8'), (9, ARRAY['5-HT+'], '9'), (10, ARRAY['5-HT-'], '10'), (11, ARRAY['5-HT'], '9 10 11'),
  (12, ARRAY['ER+ breast cancer'], '1'), (13, ARRAY['ER- breast cancer'], '2 4'), (14, ARRAY['ER breast cancer'], '2 3 4'),
  (15, ARRAY['ER+ | ER-'], '1 2 4'), (16, ARRAY['ER+', 'ER-'], '4'), (17, ARRAY['ER+', '!ER-'], '1'), (18, ARRAY['ER−', '!ER+'], '2'),
  (19, ARRAY['cohort', '!ER+'], '2 3 5 6 7 8 9 10 11'), (20, ARRAY['cohort', '!ER-'], '1 3 5 6 7 8 9 10 11'), (21, ARRAY['cohort', '!HIV+ | 5-HT-'], '1 2 3 4 5 7 8 9 11'),
  (22, ARRAY['cohort', '!ER- breast cancer'], '1 3 5 6 7 8 9 10 11')) AS q(n, concepts, papers) ORDER BY q.n;
SELECT is(
  pg_temp.ask(pg_temp.request(pg_temp.concepts('cohort', 'ER+ | HIV-', '!ER- breast cancer'))),
  $answer_signs${
    "version": 1, "status": "ok", "scope": {"kind": "library", "papers": 11}, "total": 2,
    "constraints": [
      {"kind": "concept", "ref": "c1", "role": "require", "alone": 11, "without": 2, "unrecorded": 0},
      {"kind": "concept", "ref": "c2", "role": "require", "alone": 3, "without": 9, "unrecorded": 0},
      {"kind": "concept", "ref": "c3", "role": "exclude", "alone": 9, "without": 3, "unrecorded": 0}],
    "study_design": null, "indexed_age": null, "missing": {"of": 2, "year": 2, "abstract": 0, "headings": 2, "study_design": 2},
    "page": {"limit": 100, "offset": 0, "returned": 2},
    "papers": [
      {"id": "41000000-0000-0000-0002-000000000007", "title": "HIV- women", "year": null, "journal": null, "authors": {"names": [], "total": 0}, "assigned_study_type": null,
       "recorded_types": [], "study_design": null, "indexed_age": null, "matches": {"c1": {"abstract": ["a101"]}, "c2": {"title": ["a202"]}}},
      {"id": "41000000-0000-0000-0002-000000000001", "title": "ER+ breast cancer", "year": null, "journal": null, "authors": {"names": [], "total": 0}, "assigned_study_type": null,
       "recorded_types": [], "study_design": null, "indexed_age": null, "matches": {"c1": {"abstract": ["a101"]}, "c2": {"title": ["a201"]}}}],
    "ordered_ids": null, "facets": null
  }$answer_signs$::jsonb, 'a whole answer: one sign required beside a broad topic, and the other one excluded');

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
-- One keyword on all of them. In SQL nothing is cut off, neither here nor in the function that the dashboard calls.
-- What the dashboard loses on the way, because the API ends each answer at 1,000 rows, is in presetCoverage.test.tsx.
UPDATE public.papers SET keywords = coalesce(keywords, '[]') || '["Exercise"]' WHERE user_id = '41000000-0000-0000-0000-0000000000a1';
SELECT is(
  concat_ws(' ', cardinality(string_to_array(pg_temp.dashboard_filter(ARRAY['exercise']), ' ')),
            pg_temp.ask(pg_temp.request('[]', '{"keywords": {"include": ["exercise"], "match": "any", "exclude": []}}')) ->> 'total',
            pg_temp.ask(pg_temp.request('[]', '{"keywords": {"include": ["exercise"], "match": "any", "exclude": []}, "years": {"from": 2004, "to": 2004}}')) ->> 'total'),
  '1203 1203 60', 'one keyword on 1,203 papers: filter_papers_by_keywords and the search both find every one, and the search the 60 of one year');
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
