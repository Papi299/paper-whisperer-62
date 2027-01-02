# Ask PaperLume: structured library search

> **Status:** built by `PAPERLUME-AI-RESEARCH-ASSISTANT-001B` (C65). The migration `20261228162447_add_structured_library_search.sql` was **applied** to Production on 2026-12-31. The search passed its two checks there, one call each and by years alone (2020 to 2024): the owner's total equals the dashboard's count for those years, and an account that is neither owner nor tester is refused ([deployment.md](deployment.md) §6.28). No tester is enrolled, and nothing that is deployed calls the search yet. The conversation service that will do so is prepared (C66, [ask-paperlume-service.md](ask-paperlume-service.md)). Whether the pilot is ready stays open (§15).

Ask PaperLume will let people search their own library in conversation. This is its first part: one search that the conversation service and an editable interface both use. A model will only *propose* a change to a search. PaperLume checks the proposal, the database runs the search, and the answer says what its numbers rest on.

This document is for whoever builds on the search, runs the pilot or reviews either. The code is the authority on detail: `supabase/functions/_shared/librarySearch/`, the migration, and the pgTAP suites `040_assistant_pilot_access` and `041_structured_library_search`.

## 1. From a question to a result

1. A person, or later a model, writes a **`SearchEdit`**: a small JSON change such as "add this topic" or "only from 2020". It holds words, how the words relate to the question, and a few fixed options. It has no field for a database id, a Project or Tag name, a stored keyword or text from a paper.
2. `applySearchEdit` checks the edit against the current **`SearchState`** and returns a new state. A state is never changed in place.
3. What the user picks inside PaperLume (Projects, Tags, stored keywords, assigned study types, selected papers) enters the state separately, through `setLocalLimit`.
4. `toSearchRequest` joins both into the **`LibrarySearchRequest`** that `public.search_library_structured(jsonb)` executes. The database checks everything again and is the authority.
5. The **`LibrarySearchAnswer`** holds exact totals, one page of papers and the counts that explain them.

| Where | What |
|---|---|
| `supabase/functions/_shared/librarySearch/contract.ts` | The shapes, their bounds and their validation. It has no imports, so Deno and the browser use the same file |
| `supabase/functions/_shared/librarySearch/state.ts` | Edits, follow-ups, library filters, the request |
| `supabase/functions/_shared/librarySearch/answer.ts` | The shape of an answer, and the reader that checks one (§6) |
| `src/lib/librarySearch/` | The browser's entry point and the preset comparison (§9) |
| `scripts/library-search/` | The evaluation (§10) and the timing benchmark (§11) |

**Example.** "Semaglutide and appetite", asked of an empty search:

```json
{ "version": 1, "base_revision": 0, "unsupported": [], "questions": [], "operations": [
  { "op": "add_concept", "concept": { "role": "require", "alternatives": [
    { "text": "semaglutide", "match": "words", "relation": "literal" },
    { "text": "Ozempic", "match": "words", "relation": "synonym" } ] } },
  { "op": "add_concept", "concept": { "role": "require", "alternatives": [
    { "text": "appetite", "match": "words", "relation": "literal" },
    { "text": "hunger", "match": "words", "relation": "related" } ] } } ] }
```

Then "only randomized trials since 2020":

```json
{ "version": 1, "base_revision": 1, "unsupported": [], "questions": [], "operations": [
  { "op": "add_limit", "limit": { "kind": "study_design", "designs": ["randomized_controlled_trial"], "include_unconfirmed": false } },
  { "op": "add_limit", "limit": { "kind": "years", "from": 2020, "to": null } } ] }
```

`toSearchRequest` makes this request of the result. It is the function's only argument, `p_request`, and every top-level field must be there:

```json
{ "version": 1, "scope": { "kind": "library" },
  "concepts": [
    { "ref": "c1", "role": "require", "alternatives": [
      { "ref": "a2", "text": "semaglutide", "match": "words", "relation": "literal" },
      { "ref": "a3", "text": "Ozempic", "match": "words", "relation": "synonym" } ] },
    { "ref": "c4", "role": "require", "alternatives": [
      { "ref": "a5", "text": "appetite", "match": "words", "relation": "literal" },
      { "ref": "a6", "text": "hunger", "match": "words", "relation": "related" } ] } ],
  "limits": {
    "study_design": { "designs": ["randomized_controlled_trial"], "include_unconfirmed": false },
    "years": { "from": 2020, "to": null } },
  "page": { "limit": 25, "offset": 0 }, "include": { "facets": false, "ordered_ids": 0 } }
```

## 2. Edits and follow-ups

An edit names the revision it was written against. All its operations refer to that revision, so their order does not matter, except that `reset` comes first. Whatever an edit does not mention stays as it was, and one faulty operation refuses the whole edit.

| Outcome | When | What changes |
|---|---|---|
| `applied` | The edit is valid | A new revision. Two things come with a warning: a term that repeats another one of its concept is left out, and a filter the user had picked was removed by the edit |
| `clarification` | The proposer asks something first | Nothing. If the user answers by picking a filter, apply the same edit again without its `questions` and set the filter then. In the other order the edit is stale. An edit that only asked has nothing left to apply: just set the filter |
| `unsupported` | Part of the wish has no stored field (§8) | Nothing. Applied again with `acceptUnsupported`, the rest is searched and the unsupported part stays listed in the state |
| `rejected` | A stale revision, an unknown reference, two operations that decide the same thing, a topic that is both required and excluded, a new limit of a kind that is already set (`replace_limit` changes it), an unknown field, a value out of bounds, a term that cannot be searched for (§4) | Nothing. The answer names the place, in the edit or in the search it would have produced, and never quotes the value |

`restoreSearch` brings an earlier state back as a new revision, so an edit written in between stays stale.

**Nothing never means everything.** Without a topic or a limit, `toSearchRequest` answers `empty` and the database refuses the request. A concept that loses its last term is refused, because dropping it would widen the search.

**What a model may see.** A state keeps two containers. `plan` holds what was typed or proposed, and `local` holds what was picked from the library. An edit cannot set or read anything in `local`; it can only remove one of its filters, by kind or with `reset`. `modelContext(state)` returns the plan and only the *kinds* of library filters in force, such as "a Project filter is active". This does not depend on a label saying which values are private: there is no path from one container to the other.

## 3. Who may search

`can_use_assistant_pilot()` says yes for either of two reasons: the account has a row in `assistant_pilot_members`, or its role is `owner`, as `get_current_user_access()` resolves it. Everyone else gets no, managers included. The two do not depend on each other, and the membership is looked at first. Missing or contradictory role data therefore never makes an owner, but it does not shut out an enrolled tester either. The check runs on every call, so removing a row works from the next one.

A membership is permission to use the feature and nothing else. It gives no role, plan, model or quota exemption.

`assistant_pilot_members` holds a `user_id` and a `created_at`, and is created empty. Row-level security is enabled and forced: an account can read its own row, and no client role can write. The row is deleted with the account. The account export leaves it out, because it is authorization data and not something the user wrote. Enrolling and revoking a tester are operator steps ([deployment.md](deployment.md) §6.28).

The search is `SECURITY INVOKER`. The caller's own grants and row-level security apply to every table it reads, and a request has no field for an account. Every read of a table with an owner also names `auth.uid()`. The two link tables have no owner column; they are read only for Projects, Tags and papers already found to be the caller's.

## 4. What a term finds

**Where it looks:** title, abstract, keywords, MeSH headings and substances. It never looks in the journal name, the authors, the TL;DR or a private note. A paper in the journal *Obesity* is not about obesity for that reason alone.

**How it compares.** A term is split into runs of letters and runs of digits, which must follow each other in the text. The signs that the term itself has between them are always accepted, so a term copied from a paper finds that paper, unless another number stands right beside it (below), it was cut off at a hyphen that waits for its word (§12), or it holds one of the characters that §12 names.

| Rule | Example |
|---|---|
| Between two parts, the text may have any number of blanks, of the usual hyphens, dashes, slashes, apostrophes, primes, accents and quotation marks, and of marks that cannot be seen | "food intake" finds "food-intake" and "“food” intake" |
| It needs none of them where letters meet digits, or where the term itself has one other than a blank or a slash | "GLP-1", "GLP 1" and "GLP1" are one term. "meta-analysis" also finds "metaanalysis", and "meta analysis" does not |
| Where the term has other punctuation, any one to three signs will do, blanks included, or as many as the term has there, not counting brackets in front of them. Comparisons, and signs at a number or right behind a name, are different (below) | "Diabetes Mellitus, Type 2" also finds "Diabetes Mellitus Type 2" and "Diabetes Mellitus - Type 2" |
| In a term with letters and digits, brackets count as blanks: PubMed's older abstracts put lowered and raised parts in them | "5-HT2C receptor" and "5-HT(2C) receptor" find each other, and so do "VO2max" and "VO(2)max" |
| Where letters meet digits, a bracket behind a blank holds something else and does not count, unless the term has one there too, or its next two parts stand together. The s of a plural is no such part, nor is what a term writes without a blank behind a single letter | "phase 3" does not find "phase (3 months)", and "T2D" does not find "3 T (2D images)". But "25(OH)D" finds "25 (OH) D", "PNPLA3 I148M" finds "PNPLA3 (I148M)", and "neuropeptide Y 3-36" finds "neuropeptide Y (3-36)". A dose is safest with its bracket: "semaglutide (2 mg)" also finds "semaglutide 2 mg", but not the other way round |
| Only whole words count, and a hyphen ends a word | "GLP-1" does not find "GLP-1RA" or "GLP-10"; "diet" does not find "dietary". But "glucagon" finds "glucagon-like peptide", and excluding "alcoholic fatty liver" also removes "non-alcoholic fatty liver" |
| `words` ignores letter case and a regular plural of the last word | "diseases" finds "Disease", and "biopsy" finds "Biopsies". "mice" does not find "mouse" |
| `acronym` keeps letter case. It needs two capitals or digits, a capital among them | "AN" (anorexia nervosa) does not find the word "an". "Hb" and "p53" can only be `words` |
| In an `acronym`, after a number and after a last part of one or two Latin letters, only a small s is a plural | "RCT" and "RCTs" find each other, and so do "omega-3" and "omega-3s", and "SGLT2i" and "SGLT2is"; "ED" finds "EDs" but not "EDS" |
| An ending does not count where it makes a common word, or leaves one | "vitamin A" does not find "vitamin as", "SGLT2i" does not find "SGLT2 is", and "cans" does not find "can". Behind a hyphen it is no word of its own: "cut-offs" finds "cut-off" |
| Capitals in the term tell a plural from an abbreviation that ends in S | "SSRIs" and "EDs" find "SSRI" and "ED", but "AIDS" does not find "aid", and "MetS" does not find "met" |
| Without such capitals, a word of up to three letters that ends in s is left as it is, and so are "bias", "news", "iris", "lens" and "caries" | "gas" does not find "Ga". So "ads" does not find "ad", while "ad" finds "ads": the singular is the safe input |
| A raised or lowered digit counts as the digit, a triangle typed for a delta as the delta, and an x between two other parts, or between a digit and a capital, as the multiplication sign | "HbA₁c" and "HbA1c" find each other, and so do "4x4 min" and "4 × 4 min", "G×E" and "G x E", and "5XFAD" and "5×FAD". "Gen X" does not find "GenX". "∆BMI", typed with the triangle U+2206, finds "ΔBMI", but not "BMI" |
| `%`, `_`, `*` and similar signs are plain punctuation | "sema%" does not find "semaglutide" |

**An abbreviation should be an `acronym`.** As `words`, its letters count in any case, with a plural, and apart from its number: "GA" also finds "gas", "CRP" finds "CRPS", and "AT1" finds "at 1 year". A name whose letters spell a common word when they are written together, such as "SAM-e", can only be an acronym.

**Numbers and comparisons.** Between words most signs only separate. At a number they can make another number of it, and right behind a name a plus or a minus says something of it. So there, and for a comparison anywhere, the signs of the term have to be in the text.

| Rule | Example |
|---|---|
| A number is found only whole. A decimal, a range, a ratio, a fraction, a sum, a product and a longer number are other numbers, and so is a number behind another one and `±` | "5 mg" does not find "2.5 mg", "2–5 mg", "2:5 mg", "2/5 mg", "2...5 mg", "4 × 5 mg", "10 ± 5 mg" or "−5 mg", "500 kcal" does not find "1,500 kcal", "6 weeks" does not find "36+6 weeks", "35 kg" does not find "30–<35 kg", "-5 °C" does not find "−10 – −5 °C", "$500" does not find "$5,000 ± $500", and "1/2 dose" does not find "1 1/2 dose". But "BMI 30" finds "BMI 30 ± 4". Two values that each have their unit behind them are two numbers: "10%" and "15%" both find "10%–15%" |
| Between two numbers, the text needs the signs of the term, in the same order. A bracket right at a comma, or behind any sign but a point or a comma, does not count | "2.5 mg", "2–5 mg", "2:5 mg" and "2/5 mg" are four terms, and none finds another. "2-[18F]fluoro" finds the "2-[(18)F]fluoro" of older abstracts, and "4,[5],12:i:-" finds "4,5,12:i:-" |
| A comparison in the term has to be in the text: `<`, `>`, `=`, `≤`, `≥`, `~`, `±`. So do arrows, `∞`, `÷`, `♀`, `♂` and nearly every other mathematical sign. Beside a number, so do `+`, `%`, `‰`, `°`, `×` and currency signs, and a star right before it | "HbA1c > 7%" finds "HbA1c >7%", but not "HbA1c < 7%", "HbA1c ≥ 7%", "HbA1c 7%" or "HbA1c > 7.5%". "SpO2 <90%" finds "SpO(2) <90%". "CD4+ T cells" does not find "CD4 T cells", nor "UGT1A1 *28" a "UGT1A1 28 days later", nor "AUC(0-∞)" an "AUC(0-t)" |
| A minus right behind a name such as HER2 or CD45RA, where a number stands behind letters and at most further letters follow it directly, says something of that name, if no letter, digit, opening bracket or second hyphen comes next, nor the same long dash again. So does a plus behind such further letters. Both may stand in brackets or behind a caret. In a text, further names, each with its own sign, may follow without a blank | "HER2-" finds "HER2(-)" and "HER2^-", but not "HER2", "HER2+", "HER2-negative", "HER2--positive" or "HER2——a receptor". "CD3- CD19- CD56+" finds "CD3-CD19-CD56+", and "CD27- IgD+" finds "CD27-IgD+". A term needs the blank: "CD3-CD56+" also finds "CD3/CD56+". "CD45RA+ T cells" does not find "CD45RA T cells". `-/-` and `+/+` count behind any name: "Lep-/-" does not find "Lep+/+" |
| Right behind any other name, such as ER, HIV, 5-HT or Rh(D), a plus or a minus counts as well, also in brackets or behind a caret. A hyphen is no minus where it joins two words or waits for its word. A plus is none where it stands between two words or in a compound | "ER+" finds "ER(+)" and "ER+/PR-", but not "ER-", "ER" or "ER-positive". "ER-" finds "ER(-)" and "ER−", but not "ER+", "ER", "ER-negative" or "ER- and node-positive". "ER" finds all of these. "HBsAg-/anti-HBc+" is HBsAg- and anti-HBc+. "pre- and postoperative" also finds "pre and postoperative", "TDF+FTC" also "TDF/FTC", and "Na+/K+-ATPase" also "Na/K-ATPase" |
| A minus, or a point without a digit before it, belongs to the number. Right behind a word, a closing bracket or a percent or degree sign, a hyphen only joins the two. Before a currency sign, it does so only behind a word or a closing bracket. Right behind a slash, it belongs to the number. Right behind a word, a closing bracket or another point, a point is not part of the number | "a change of −5 kg" and "a change of 5 kg" are two terms, and so are "-$500" and "$500", or "4 × -5 mg" and "4 × 5 mg". "-308" is found in "-238/-308", and "308" is not. "GLP-1" and "GLP 1" are one, and "5-HT" is found in "[3H]-5-HT". "10 mg kg-1" also finds "10 mg kg(-1)", and "$500" finds "US-$500". "5 mg" is found in "a dose...5 mg" |
| Where a word stands before the minus in the term, the term also finds the number where a hyphen joins it to that word. In brackets right behind a word, the minus of a term counts if at least two digits follow | "TNF-α -308G/A" finds "TNF-α-308G/A" as well. "TNF-α-308G/A" finds "TNF-α 308G/A", but not "TNF-α -308G/A". "-308G/A" alone does not find "TNF-α-308G/A", so list that spelling too. "IL-10(-1082)" finds "IL-10 (-1082)", but not "IL-10(1082)" |
| With a blank on both sides, or between it and its number, a minus cannot be told from a dash. In a text it is then read as a dash, unless the term has a comparison before its number. A term is refused if it begins with a dash, a blank and a number, if it ends with a blank and a dash, or if a blank and a dash stand alone in brackets. So is one with a capital letter, a hyphen, a blank and a number, which can be a minus or a misprinted name | "5 mg" finds "semaglutide – 5 mg", and so also "− 5 mg". "T-score ≤ − 3" is "T-score ≤ −3". Write "-80 °C", "HER2-" and "ER-", not "- 80 °C", "HER2 -" or "ER -", and "HIV-1" or "ER(-) 5-year survival", not "HIV- 1" or "ER- 5-year survival" |
| Every form of a sign is that sign: all usual dashes; `≥`, `>=`, `>/=` and "> or ="; `±`, `∓`, `+/-` and `-/+`; `≠` and `!=`; `→`, `->` and `-->`; the point and the raised point; one double prime and two single ones; the look-alikes of `<`, `>`, `=`, `°` and `*`. One or two blanks do not matter, except at a point, a comma or a minus. Between two numbers, two hyphens in a text are one dash of the term, as in the "20--30" of the 1970s, unless the term has two there itself or a minus before the first number of that row. Right behind a name with a number, two hyphens in a term are one dash as well | "2-5 mg" finds "2 – 5 mg" and "2--5 mg", "CD4--CD8 ratio" finds "CD4-CD8 ratio", and "≥5 mg" finds ">= 5 mg". "677C→T" and "677C-->T" find each other, and neither finds "677C>T". "2, 5" does not find "2,5" |
| Right behind a word, with a hyphen or nothing between the two, a number is mostly part of a name, and what follows stands for itself. The same holds behind a letter and a point, or behind up to four capitals and a slash. A Hebrew letter there is a prefix and makes no name | "BRCA1" finds "BRCA1/2", "BA.4" finds "BA.4/5", "miR-21" finds "miR-21-5p", "COVID-19" finds "COVID-19 – 2 years later", and "5-HT2A" is found in "D2/5-HT2A". "GLP-1(7-36) amide" also finds "GLP-1 7-36 amide" and "GLP-1-(7-36)-amide". But a point, a comma or a colon before a digit, a power or a fraction makes another name, and behind a decimal so does a range without blanks: "PM2" does not find "PM2.5", nor "PM2.5" a "PM2.5–10". Behind a blank a number is a value: "BMI 30" finds neither "BMI 30–35" nor "BMI 30 – 2 groups". A slash may list a second value there, so "phase 2" finds "phase 2/3". Behind a name a blank separates, so write "BRCA1/2": "BRCA1 / 2" also finds "BRCA1-2" |
| A power is not the digits without it. In a term as in a text, 10(6), 10[6] and 10^(6) are read as 10⁶, and 36(+6) as 36⁺⁶ or 36+6 | "10⁶ cells" finds "10^6 cells" and the "10(6) cells" of older abstracts, but not "106 cells", and "dose of 10" finds none of these. Behind the 10 of a name, a bracket is only a bracket: "IL-10" finds "IL-10(-1082)". Behind a blank it could be a power, so "IL 10" does not |

- **Points and commas in a number are not interpreted.** Whether 1,500 is one and a half thousand or a decimal depends on where a paper was written. So "1,500", "1.500", "1 500", "1'500" and "1500" are five spellings, and each finds only itself. A term for each spelling covers them all. A comma right behind a hyphen, a plus, a percent sign or a quotation mark is taken for a separator: "12-week" is found in "6-,12-week".
- **What cannot be compared safely is refused.** These are fractions in one character, as in ½ or 1½, exponents with a minus in the form 5e-8, two or more points before a number, as in "5...10 mg" or "−10…−5 °C", and a minus with a blank beside it in the places that the table names, as in "- 80 °C", "HER2 -", "ER -", "ER ( - )" or "ER- 5-year survival". Unicode would make 11/2 of 1½, and the others would pass for a hyphen, a range or a dash. "HIV+ve" and "HIV -ve" are refused too: write "HIV+" or "HIV-positive", and "HIV-" or "HIV-negative". "CYP2E-1" looks like such an exponent: "CYP2E1" finds it. The contract refuses the edit and names the place; the database names the term (`unsearchable_terms`) and searches nothing. "1/2" and "5 × 10⁻⁸" can be searched.
- **All of this compares text.** Nothing is computed or converted: "0.05" does not find ".05". "HbA1c > 7%" finds papers that write this. It says nothing about the values or the participants of a study, and it is no screening for eligibility (§8).

A term needs at least two letters or digits. With fewer, with more than ten parts, with a number that cannot be compared or, as an `acronym`, with too few capitals, the contract refuses the edit. Which words are too common to look for, such as "of the" or the "same" in "SAM-e", only the database knows. It then searches nothing and names the term (`unsearchable_terms`), because leaving it out silently would change the question.

**How terms combine.** A paper must match every required concept through any one of its terms, and none of the excluded ones.

**How a term relates to the question.** Each term is marked `literal`, `synonym`, `narrower` or `related`. The proposer states this, and nothing checks it: PaperLume has no medical dictionary behind the search. `related` terms earn half the points in the ranking.

## 5. Limits

| Limit | What it reads | Good to know |
|---|---|---|
| `years` | Publication year, both ends included | A paper without a year is left out and counted |
| `study_design` | The publication types PubMed recorded | See below |
| `indexed_age` | MeSH age headings | See below |
| `notes` | Whether the paper has a private note | The text is never read out |
| `authors` | The parts of a stored name, side by side and in the stored order, whatever sign stands between them. Only a comma or a semicolon after initials counts, because it begins the next author: "J Smith" does not find "Doe J, Smith A". Initials are one to three capitals or one small letter, so "jh smith", or initials in Hebrew, can still join two authors of one list. Several names are an "or" | Look-ups in PubMed and Crossref store the given name first, while files such as .nbib, .ris and CSV usually hold the family name first. "Larsen" finds "Ingrid Larsen" and "Ingrid M. Larsen"; "Ingrid Larsen" misses the second, and "Larsen I" finds neither. The family name alone is the safe input |
| `journals` | The words of the stored name, compared in the same way. Several names are an "or" | "Obesity" also finds *International Journal of Obesity*, and "Nature Reviews Endocrinology" finds *Nature reviews. Endocrinology*. An abbreviation is found only if it is stored, and "and" does not find "&" |
| `projects`, `tags` | The user's own, with any, all or excluded | Set only inside PaperLume |
| `keywords` | Stored keywords, exactly as the dashboard's keyword filter reads them | Also any of several, or excluded. Set only inside PaperLume |
| `assigned_study_types` | The type PaperLume assigned, as the dashboard's filter compares it | Set only inside PaperLume |
| `selection` | Up to 500 chosen papers | An empty selection finds nothing. A partial one is refused. Set only inside PaperLume |

**Study design.** PubMed records a design as a publication type, and PaperLume assigns a type of its own. The search keeps the two apart. Each paper falls into exactly one class:

| Class | Meaning |
|---|---|
| `recorded_match` | The recorded types state the design |
| `recorded_other` | They state something else, which rules it out |
| `unconfirmed` | They leave it open, and the title, the abstract, the assigned type or the type text an import left mentions it. The card does not show that type text |
| `not_recorded` | They leave it open, and nothing mentions it |

Only `recorded_match` counts, unless the search asks for `include_unconfirmed`; each paper then still carries its class. A mention alone never makes a confirmed trial.

Several designs in one limit are an "or": the search finds what each of them finds alone. A paper is `recorded_other` only if its types rule out every one, and a mention counts only for a design they leave open.

- **What each type says** is listed in suite 041. By NLM's definitions a pragmatic trial is randomized, so it counts as one, while a phase III or an equivalence trial leaves it open.
- **A mention** is wording that belongs to the design: "randomised", "randomly assigned" or "RCT" for a randomized trial, and also "placebo" or "double-blind" for a clinical trial. For randomization, the opposite is none: "non-randomized", "not randomized", "no randomized trials", "without randomization", "Mendelian randomization". "Quasi-randomized" and longer negations, such as "not individually randomized", still count as one. So do negations of any other design, such as "not a systematic review".
- **Older imports** hold the types as one joined text. It counts as recorded only if it says "Journal Article" and the paper has a PMID. Crossref and citation files fill the same field with types of their own; there it can only be a mention.

**Age.** PubMed's indexers add headings for the ages studied. "Child" covers *Infant, Newborn*, *Infant*, *Child, Preschool*, *Child* and *Adolescent*; "adult" covers *Young Adult*, *Adult*, *Middle Aged*, *Aged* and *Aged, 80 and over*. Each paper is `child_only`, `child_and_adult`, `adult_only`, `no_age_heading` or `no_headings`.

| Rule | Leaves out |
|---|---|
| `exclude_child_only` | Papers indexed for children only. This is what "exclude pediatric studies" means unless the user says more |
| `exclude_any_child` | Also papers indexed for children and adults |
| `require_adult` | Papers without an adult heading |
| `require_adult_only` | Papers without an adult heading, or with a child heading |
| `require_child` | Papers without a child heading |

The two exclusions keep papers without age headings, because a missing heading says nothing about the participants. The three requirements leave them out. The answer counts these papers either way.

## 6. The answer

| `status` | Meaning |
|---|---|
| `ok` | The search ran. Zero papers is an ordinary result |
| `unsearchable_terms` | These terms have nothing to look for, or hold a number that cannot be compared (§4). Nothing was searched |
| `unavailable_reference` | These Project, Tag or paper ids name nothing in the caller's library. Nothing was searched. A deleted id, an invented one and one of another account get the same answer |

An answer with `ok` holds:

- **`total`** and **`scope`**: the exact number of papers found, and the number searched. Neither depends on the page or on a row limit.
- **`constraints`**: for each concept and limit, how many papers satisfy it `alone`, how many would be found `without` it, and how many of those lack the data it reads (`unrecorded`, always 0 for notes, Projects and Tags). When nothing is found, `without` shows the parts of which leaving out one is enough. If it is 0 everywhere, more than one part has to go. The search never relaxes anything itself. A selection has no entry here; it is in `scope`.
- **`study_design`** and **`indexed_age`**: when that limit is set, the classes above over the papers that satisfy everything else. The classes do not overlap and add up to `of`.
- **`missing`**: how many of the papers found (`of`) lack a year, an abstract, headings or a recorded type that says anything about the design. "Journal Article" alone says nothing.
- **`papers`**: one page of cards with the title, year, journal, first three authors, assigned type, recorded types (up to twenty), the two classes and, per concept, the fields that matched with up to three terms in each. No abstract, no note and no other metadata. Long values are cut without a sign: a title at 500 characters, a journal at 200, an author or the assigned type at 120, a recorded type at 300.
- **`ordered_ids`**, on request: up to 500 ids in ranking order, and how many are `omitted`. `selectionFrom` turns the list into a selection, and `setLocalLimit` accepts only a complete one, so a first page never stands in for the whole result.
- **`facets`**, on request: the ten most frequent Projects, Tags and keywords of all papers found, and how many more there are. Project and Tag names are cut at 200 characters. Keywords here include the headings and substances, as in the dashboard's keyword filter. General headings such as Humans or Adult are left out, even where a paper has one among its own keywords. So is a keyword that a request cannot name: a blank one, one with a control character, or one longer than 300 characters.

**Ranking.** A concept earns points for where it is found, not for how often or through how many terms: 6 for the title, 4 more for keywords, headings or substances, and 2 for the abstract alone. The weakest concept decides, then the sum over all of them. Ties go to the newer year, then to the paper added later, then to the id, so the order is always the same.

**Reading an answer.** `readSearchAnswer` returns an answer only if it is whole and its parts fit each other, and `null` for anything else. It checks the fields, types and bounds of all three kinds, and that no paper is listed twice. It also checks that the page, the list of ids, the classes of design and age and the counts fit the total. That does not prove a well-formed answer right: how many papers lack a year, for example, is only held against the total. `null` comes without a reason, because an answer can hold private text. A field that it does not know is no fault, so the function can gain one. A new value needs a reader that knows it: a status, a scope, a role, a kind of limit, a class, a place in `matches` or a kind in `unavailable`. `selectionFrom` takes any answer and returns `null` where there is no list of ids. The list is `complete` only if nothing was left out and it has as many ids as papers were found; no papers found is a complete list of none.

**Errors.** `42501 assistant_auth_required` and `42501 assistant_pilot_not_enabled` refuse the caller. `22023 assistant_invalid_request` refuses the request; its detail names a place, such as `limits.years`, and never quotes a value.

## 7. Bounds

TypeScript and the database enforce the same numbers, and `contract.sql.test.ts` fails when they differ. Suite 041 tries each of the database's bounds at its last accepted and first refused value. The database never sees an edit, so the bounds of an edit exist only in TypeScript.

| Bound | Value |
|---|---|
| Concepts; terms in a concept; terms in all | 6; 12; 40 |
| Characters in all terms and names together; different ones among them | 1,000; 100 |
| A term | 80 characters, 10 parts, at least 2 letters or digits |
| Limits, a selection included | 6 |
| Selected papers; ids returned | 500; 500 |
| Projects, Tags, keywords or types in one list; characters in a keyword | 100; 300 |
| Author or journal names | 6, each with the bounds of a term. A longer stored name has to be shortened: "National Academy of Sciences" finds that academy's *Proceedings* |
| Papers on a page; offset | 100; 10,000 |
| Years | 1000 to 2100 |
| A request | 65,536 bytes |
| An edit | 16,384 bytes, 12 operations, 6 `unsupported` entries, 3 `questions`, 200 characters for each quoted wording |

The 001A proposal had no bound on all terms together, which would have allowed 72 terms of 80 characters each. Three totals are added, because they limit the work of one search:

- **40 terms.** Every paper is compared with them. A part's `related` terms are looked for only where none of its other terms stands.
- **1,000 characters, 100 of them different.** PostgreSQL looks for a part's terms in one pass over a text, and for its `related` terms in a second. A pass takes longer the more characters its terms have, and somewhat longer the more different ones. On 10,000 papers, the slowest kinds of request found took 2.5 seconds with 500 Chinese characters, 5.2 with 1,000 and 6.4 with 2,000, and 5.9 with 1,000 of which 200 were different. With letters that have two cases, 1,000 took 6.1 seconds, and 2,000 took 6.2, 7.8 at worst. These are medians of six calls, with the bounds removed for the larger requests, and they are from before the rules for numbers were added. Those changed little for 1,000 characters (§11). The bounds are provisional.

A letter counts once for both its cases, and once more if an `acronym` has it, because the case matters there. English and Hebrew letters and digits together are 63, and 89 if acronyms hold every English letter. The evaluation's plans stay below all three totals: at most 36 terms, 423 characters and 47 different ones.

## 8. What it cannot answer

The stored records cannot answer these, so an edit lists them as `unsupported` instead of searching for something else: a condition of the participants, sample size, study duration, findings or effects, an evidence summary, a date more precise than a year, and anything found only in the full text.

A heading such as *Obesity* is a topic. It does not show that the participants had obesity, so "in people with obesity" stays listed as not applied, and no paper is dropped for it. The same holds for a value. "In people with an HbA1c above 7%" is a condition of the participants. The words "HbA1c > 7%" can be searched as a topic besides, and then find papers that write them (§4).

## 9. Saving a search as a preset

Presets keep their format (version 3), and nothing here writes one. `projectToPreset(state, groups)` returns the closest preset and answers two questions about it:

- **Does the dashboard apply the same rules?** Each part of the search is `exact`, `approximate` or `omitted`, with reasons (first table).
- **Is it sure to list every paper that fits them?** `coverage` is `complete` or `not_guaranteed`. It is complete only for a preset made of years, notes and assigned types with ordinary names, which are conditions of a query that the dashboard reads page by page. Search text, keywords, Projects and Tags each become a list of paper ids first, and such a list can be cut off or too long (second table).

`equivalent`, the promise of the same papers, needs both: every part exact and complete coverage. Both hold for the dashboard's default order, by date added. The later interface has to show the differences and save only when the user confirms.

| Part of the search | In a preset |
|---|---|
| Years, notes, included Projects and Tags, one keyword or all of several, an assigned type that equals a study-type group | Exact |
| A required concept | Approximate: one term goes into the search text, which has no "or". It looks for the beginnings of words in title, abstract, keywords, authors, journal and private notes, but not in MeSH headings or substances. Omitted if every term has fewer than three letters and digits or only common words, such as "AN" or "WHO" |
| Study design | Approximate at best: a preset filters by the assigned type, through one of the user's study-type groups that holds nothing else |
| Exclusions, age, authors, journals, selected papers, any of several keywords | Omitted |

| `caveats` | With | Why |
|---|---|---|
| `order_not_kept` | Every preset | The dashboard has its own order instead of relevance |
| `sorted_list_may_skip_papers` | Every preset | The dashboard reads its list in pages of 100. Sorted by a column, papers with the same value have no fixed order, so a page can skip some and repeat others. In a library of 1,500 synthetic papers sorted by year, 20 of 681 never appeared. The default order, by date added, has no such ties |
| `reads_at_most_1000_papers` | A search text or a keyword | The dashboard asks for the ids once and gets at most 1,000. For a text of three characters or more, `search_papers` returns no more. For keywords, and for a shorter text, the Data API ends the answer there without saying so. That happens before any other filter, so a small result proves nothing: of 1,203 papers with one keyword, 120 are from 2024, and only 100 of those are among the ids the dashboard gets (`presetCoverage.test.tsx`, where a stand-in for the API ends every answer at 1,000 rows). In SQL, the function behind the keyword filter returns all 1,203 |
| `long_id_list_may_fail` | A search text, a keyword, a Project or a Tag | Every id found goes into the address of one request. Supabase [reports errors](https://supabase.com/docs/guides/troubleshooting/fixing-520-errors-in-the-database-rest-api-Ur5-B2) from about 16 KB of address and headers on, which is some 380 ids. A list of 1,000 may therefore fail altogether. This was not tried on the hosted project |
| `type_names_may_fail` | An assigned type or a study design, if the names of the group's types are unusual | These names go into the address too. The dashboard does not escape a quotation mark or a backslash there, so such a name can stand for another one. And names that together take more than 8,000 characters there may be too long |

A preset for which nothing survives is marked as not savable, because it would list the whole library.

## 10. How well it finds papers

**What was tested.** 52 questions were put to a library of 70 synthetic records, each through one search plan written in advance. Language-model runs wrote the records, the questions with their relevance labels, the plans, and a second set of labels for 20 questions. None of them saw the search. The plan writer had a guide that also explains how a term is compared, and that other spellings, synonyms and translations are only found when a plan lists them (`scripts/library-search/data/PLAN-GUIDE.md`). No person has reviewed their work (`LABELS.md` in the same folder). No live model was called. The results therefore show what the search does with a careful plan, not how well a model will plan. Later code reviews led to more changes in the search, the last ones to the rules for numbers and for signs behind a name (§4). After each, the run was repeated on the same files, and every question returned the same papers in the same order.

| Measure | Result | Questions | Provisional target |
|---|---|---|---|
| Recall | 0.88 | 49 | 0.85 |
| Recall at 50 | 0.88 | 49 | 0.80 |
| nDCG at 10 | 0.90 | 49 | 0.75 |
| Precision at 10 | 0.95 | 4 | 0.70 |
| Precision at R | 0.86 | 49 | none |

- A paper counts as relevant from grade 2 of 3. Grade 1 is marginal and counts only in nDCG.
- Three questions have no relevant paper. All three got an empty answer, as they should, and are left out of the averages.
- Precision at 10 covers the four questions with ten relevant papers or more; with fewer, even a perfect answer stays below 1. Precision at R covers every question: the share of relevant papers among the first R, where R is their number.
- Recall at 50 says no more than recall here, because no search returned more than 16 papers.
- With the second judge's labels, the 20 questions they cover give nearly the same: recall 0.90 with either judge, nDCG at 10 of 0.92 instead of 0.91.

**Where the gain comes from.**

| The same 49 questions | Recall | Precision | nDCG at 10 |
|---|---|---|---|
| Structured search | 0.88 | 0.89 | 0.90 |
| Structured search, only the first term of each part | 0.48 | 0.66 | 0.56 |
| Today's search box, the same first terms | 0.48 | 0.64 | 0.55 |
| Today's search box, the question as asked | 0.13 | 0.16 | 0.14 |

Nearly all of it comes from the alternatives a plan lists. With one term for each part, the new search finds about what today's search box finds. What people get will depend on how well the later model proposes terms. The search box has no design or age limit, so its results were cut to each question's limits first, and its nDCG uses the ranks of `search_papers` (newest first among equals), which the dashboard does not show. Both favor it.

**Ranking alone.** Measured on the papers returned, whatever was missed, the order reaches 0.97 of the best possible, and a random order 0.88 (31 questions in which the order matters).

**Errors by category.**

| Category | Questions | Relevant papers | Missed | Shown, not relevant | Recall | nDCG at 10 |
|---|---|---|---|---|---|---|
| One topic | 6 | 37 | 5 | 2 | 0.85 | 0.89 |
| Two topics | 7 | 25 | 2 | 7 | 0.90 | 0.90 |
| Three topics or more | 3 | 6 | 1 | 2 | 0.83 | 0.87 |
| Acronym or spelling | 4 | 14 | 1 | 0 | 0.94 | 0.96 |
| Exact phrase | 3 | 5 | 1 | 0 | 0.83 | 0.93 |
| Hebrew or mixed | 4 | 19 | 9 | 1 | 0.57 | 0.71 |
| Study design | 4 | 11 | 1 | 2 | 0.95 | 0.98 |
| Years | 3 | 16 | 0 | 1 | 1.00 | 0.97 |
| Age group | 4 | 23 | 0 | 1 | 1.00 | 0.99 |
| Exclusion | 3 | 24 | 10 | 7 | 0.61 | 0.65 |
| Project, Tag, keyword | 3 | 14 | 1 | 3 | 0.96 | 0.99 |
| Missing metadata | 1 | 4 | 0 | 0 | 1.00 | 0.95 |
| Ambiguous | 1 | 8 | 0 | 1 | 1.00 | 1.00 |
| With an unsupported part | 3 | 18 | 0 | 4 | 1.00 | 0.98 |
| No relevant paper | 3 | 0 | 0 | 0 | – | – |
| **All** | 52 | 224 | 31 | 31 | 0.88 | 0.90 |

- **Missed:** for 30 of the 31 papers, the text holds none of the terms the plan lists for one part. The question whether too little sleep makes people eat more finds one of five papers, because the others write "sleep extension", "a poor night's sleep" or "binge eating", or are in Hebrew. The remaining paper fell to an exclusion: "not exercise papers" removes a review of appetite in old age that mentions exercise in one sentence.
- **Shown, not relevant:** 21 of the 31 are marginal: they mention both topics without relating them, or touch on the topic in passing. Four of the other ten are papers on GLP-1 drugs, found by a question about the body's own hormone GLP-1.
- **Limits:** no paper outside a question's years, design, age, Project, Tag or keyword limit was returned, compared with a separate reading of the records.

**What this cannot show.** These results are preliminary and do not qualify a model for planning searches. The library is small, has one author and deals mostly with eating, body weight, exercise and sleep. Of the 778 terms in the plans, 25 hold a digit, and all of those are names or headings, such as HbA1c or "Aged, 80 and over". No plan looks for a dose, a comparison or a sign behind a name, so the rules for these rest on the hand-written cases of suite 041. A category holds between one and seven questions, so its numbers are examples and not rates. Two more sets of records, on incretin drugs and on mixed subjects, were planned; a safety filter stopped the runs that were to write them. Long result lists and comparisons between such drugs are therefore untested.

## 11. How fast it is

**Setting.** A local PostgreSQL 17.6 in Docker, on an Apple M1 Pro with 10 cores and 16 GB of memory. The caller's library holds 10,000 synthetic papers, with abstracts of 1,729 characters on average and 2,530 at most. Two other accounts hold 13,000 more papers. There are about 20,000 Project links and 40,000 Tag links. Every call ran as the role `authenticated` with row-level security active, on one connection: three warm-up calls, then 40 measured ones (20 for the last four rows).

PostgreSQL plans a search by its statistics, which do not know an account's papers until some time after an import. Each search therefore also ran in that state, with Project and Tag tables that had just lost nearly all of 50,000 earlier links. "Right after an import" is the slowest of three such calls.

| Search | Papers found | Median | p95 | Slowest | Right after an import | Answer |
|---|---|---|---|---|---|---|
| No match | 0 | 176 ms | 178 ms | 189 ms | 223 ms | 0.4 KB |
| Selective: 2 parts, 7 terms, from 2020 | 296 | 276 ms | 286 ms | 293 ms | 318 ms | 13.1 KB |
| Broad: 1 part, with Project, Tag and keyword counts | 6,272 | 644 ms | 660 ms | 669 ms | 613 ms | 14.1 KB |
| Complex: 3 parts and an exclusion, 3 limits, counts, 500 ids | 384 | 610 ms | 620 ms | 652 ms | 651 ms | 34.3 KB |
| A stored keyword only | 5,576 | 212 ms | 219 ms | 225 ms | 236 ms | 9.7 KB |
| Largest: 40 terms (12 different frequent ones), 5 limits, 100 papers a page, counts, 500 ids | 3,596 | 1,908 ms | 2,021 ms | 2,040 ms | 2,032 ms | 130.1 KB |
| Largest: the same terms without a limit | 7,057 | 1,739 ms | 1,822 ms | 1,823 ms | 1,839 ms | 127.6 KB |
| Slowest found: 40 terms with 1,000 characters, 100 of them different, 6 limits with 200 stored keywords, 100 papers a page, counts, 500 ids | 5,028 | 5,011 ms | 5,146 ms | 5,204 ms | 5,066 ms | 63.9 KB |
| Slowest found with numbers: the same, with a 5 at the end of each term | 5,028 | 5,996 ms | 6,495 ms | 7,252 ms | 6,011 ms | 63.9 KB |

- **The target was 1.5 seconds at p95 for ordinary searches.** The first five rows stand for those, and all of them meet it. The four rows with forty terms take longer: at p95 they need 1.8 to 6.5 seconds.
- **The last two rows were built to be slow.** Their forty terms begin with words that most papers contain and are never found, and they name 200 stored keywords. They build on two language-model runs that were asked only to find a slower permitted request. That does not prove that none is slower.
- **In papers full of numbers, searches take a little longer.** With `--numbers`, every abstract also holds 15 to 30 values from a list of 22, such as "2–5 mg" and "p<0.05", so most papers hold each of them. A search for doses and comparisons (3 parts, 7 terms) then takes 660 ms at p95, and the ordinary searches of the table at most 687 ms. The slowest request found takes 5.2 seconds at p95. A second one, in which up to five terms of each part are numbers that most papers hold only inside other values, takes 6.5 seconds.
- **A minus behind a name costs most where every paper writes that name with a hyphen.** This was tried with one abstract in all 10,000 papers that holds "ER-positive", "HER2-negative" and the like 13 times (medians of five calls). Twelve terms such as "ER- tumours" took 1.2 seconds, and forty with ER or PR 2.9, against 0.4 for the same forty without the sign. Where the name ends in a number it takes longer: twelve terms such as "HER2- tumours" took 4.8 seconds, and forty with HER2 or Ki67 12.3. The conversation service therefore allows eight such names in one search ([ask-paperlume-service.md](ask-paperlume-service.md) §11). The function itself has no such limit.
- **The search sets no time limit.** What ends a long call is the role `authenticated`: its `statement_timeout` is 8 seconds in the local Supabase stack, and was 8 seconds in Production when that was last read, on 2026-12-31 ([deployment.md](deployment.md) §6.28). A call that reaches it ends with the error `57014`, never with part of an answer. No call of the table reached it, but the slowest one needed 7.25 seconds, and one in an earlier run 7.97. So a request like the last two rows can fail at that limit, above all on a busier computer or for a larger library. Forty terms such as "HER2- tumours" would fail there in a library like the one just described. The benchmark runs without the limit. Its times therefore show how long a search needs, and not that a hosted call would finish in time.
- **Totals.** No call failed. Each total was counted a second time without the search, and agrees.
- **Where the time goes.** In the recorded query plan of the selective search (333 ms), finding the 10,000 rows takes about 6 ms, preparing each paper's text 102 ms and comparing it 155 ms. In the plan of the broad search (791 ms), judging every paper takes about 216 ms, and counting the Projects, Tags and keywords of the 6,272 papers found about 530 ms.
- **Three planner settings are changed** inside the function:
  - `enable_memoize` is off. PostgreSQL would otherwise keep every paper's text as the key to a result it never needs again, and ordinary searches took 1.2 to 1.8 times as long.
  - `enable_seqscan` is off, so every table is read through an index. When many links had been deleted and an import followed, PostgreSQL otherwise read a whole link table for each paper it had found. Broad searches with counts then took more than 12 seconds.
  - `plan_cache_mode` is `force_custom_plan`, so every call is planned for its own request. From the sixth call on one connection, PostgreSQL could otherwise use one plan for all requests, and that one compares each stored keyword with each keyword asked for. A search that named 200, most of them long, took 5.8 seconds instead of 1.2.
- **No index was added.** The answer states how many papers match each part, which needs a verdict on every paper, so an index on the text would not spare the comparison, and the time grows with the library. A stored column with each paper's prepared text would shorten the preparation. It was left out because ordinary searches meet the target without it. It is the first thing to try if they no longer do.
- **Not measured:** the hosted database, several searches at the same time, and a cold cache.

## 12. Known limitations

- **Names are compared as they are written.** Accents count ("Sjögren" is not "Sjogren"), and so does a possessive ("Crohn's disease" is not "Crohn disease"). GLP-1 does not find GLP-1RA. The proposer has to list such variants.
- **Stored lists are read as text.** If a list of keywords, headings or authors holds an empty entry (a JSON `null`), the term "null" and the author "Null" find that paper. PaperLume writes none.
- **Stored text is read as it was stored.** A term does not find a text that holds a ligature ("ﬁbre"), full-width letters, digits or brackets, one sign for several ("½", "℃", "№", "Ⅱ"), a raised or lowered letter ("NOₓ", "⁹⁹ᵐTc"), a lowered digit right before an ordinary one ("log₁₀2"), a variant of a letter ("ϵ" for "ε", the signs for ångström and ohm), an accent stored as a character of its own, or an invisible mark inside a word. Beside a number, the same goes for the rarer signs that Unicode's normal form replaces, such as "‼".
- **Hebrew:** a prefix letter makes another word ("התיאבון" is not "תיאבון"), and vowel points split a word. The same happens in other scripts that write vowels as signs. In scripts without blanks between words, such as Chinese, a term is found only where it stands alone.
- **Phrases:** a comma inside a phrase breaks it, and so does a bracket, unless the term has letters and digits (§4). Where the term has a comma itself, the text may have at most three signs there, or as many as the term has.
- **Numbers are compared as they are written** (§4). A term says only what it says: "5 mg" also finds "≥5 mg", "±5 mg" and "5 mg/kg", "CD4" finds "CD4+", and "HER2 breast cancer" finds "HER2- breast cancer". Another sign is another spelling, even where people mean the same: "16:8" does not find "16/8", nor "2–5 mg" a "2 to 5 mg", nor "kg-1" a "/kg", nor "kg/m2" a "kg/m^2", nor "HR 0.80" a "HR = 0.80". Two dashes in a row before a number are a dash and a minus unless both are hyphens: "5 mg" does not find "a drug––5 mg", while "type 2" finds a "type-‐2" copied from a PDF. Two hyphens behind a word can be either, so "5 mg" and "-5 mg" both find "a drug--5 mg". `words` ignores letter case in units too, so "5 mM" finds "5 mm"; as an `acronym` it does not. Where a text leaves open whether two numbers belong together, they count as one: "BMI 30" does not find "BMI 30 – 2 groups", nor "100 nM" an "in group 2 100 nM", nor "15%" an "n = 10(15%)", because "10(" can begin a power, nor "$1,200" a "$500–$1,200". A product is another quantity: "10⁶ cells" does not find "5 × 10⁶ cells". A bracket that splits the letters of a name makes another spelling: "Nav1.7" does not find "Na(v)1.7", nor "99mTc" a "(99m)Tc". Where an import lost the markup of a power, the stored text says "106", and nothing can tell that it was 10⁶.
- **Beside a word, a single plus or minus counts only right behind it** (§4). With a blank before it, inside a phrase, it is punctuation: "ER + breast cancer" also finds "ER- breast cancer", and "ER - breast cancer" finds "ER breast cancer", so write "ER+ breast cancer" and "ER- breast cancer". In front of a word it is the same: "(+)-catechin" finds "(-)-catechin", and "US$500" finds "-US$500". Between two words a plus only separates them: "Ph+ALL" also finds "Ph- ALL", so write "Ph+ ALL". No sign is put into words: "ER+" does not find "ER-positive". "HIV+" does find "HIV+ve", but "HIV-" finds neither "HIV-ve" nor "HIV -ve"; only "HIV" does. And a sign in the term has to be in the text: "NAD+ levels" does not find "NAD levels". With a blank behind them, "Na+/K+ ATPase" and "D(-) lactate" are such terms too, and miss "Na/K-ATPase" and "D-lactate". A plan needs a term for each spelling.
- **A hyphen can look like a minus, and a minus like a hyphen.** Behind a name with a number, the hyphen counts even where it waits for its word: "HER2-" finds "HER2- and EGFR-targeted therapy". And because "CD27-IgD+" is CD27- IgD+, "CD19-" also finds "CD19-CAR+ T cells", and "FLT3-" finds "FLT3-ITD+". Behind other names it does not. It waits there if a slash or a word such as "and", "or" or "versus" follows, also behind further names in a list, and then a word with a hyphen before any other sign. So "ER-" misses "ER- and node-positive" and "ER-, PR- and node-positive", also where a minus was meant. And a term that was cut off there, such as "women with ER-", misses the text it came from. In a term, a name that ends in a small letter, or in a single one, waits there for any word without a sign of its own: "Hb- versus controls" also finds "Hb versus controls". Any other name waits only for a word with a hyphen. So "LDL- and HDL cholesterol" has a minus and misses "LDL and HDL cholesterol": write it without the hyphen. "ER-" also misses "ER- 5-year survival", "ER- positive", "ER-(n=30)" and "ER-PR-HER2-". And a stray blank makes a sign of a hyphen or a plus that joins two words: "HIV-" finds a misprinted "HIV- infected", and the terms "placebo- controlled" and "TDF+ FTC" miss "placebo-controlled" and "TDF/FTC".
- **A lone x:** where it begins or ends a term, or stands in a name, it also finds the multiplication sign. "factor X" finds "factor × time". A term that ends in "100×" also finds "100 x", but not "100x".
- **An exclusion removes words, not subjects.** It takes out every paper that mentions the term, even in passing. And a paper that stays can still be about the subject in other words: without "exercise", a study of "physical activity" remains. That a paper does not mention a term is no proof that it has nothing to do with it.
- **What a plan cannot say:** "as many of these topics as possible", or "by these two authors together". There is also no limit that reads the headings alone, except for age. "In animals only" or "in adolescents" can be asked as topics, because headings are searched too, but the words then also match running text.
- **Twelve terms can be few** for a topic with many names, above all in Hebrew, where every prefix needs a term of its own.
- **Design and age are only as good as PubMed's record.** New papers often have no headings yet.
- **Time grows with the library** (§11). There is no index behind the text comparison. On 10,000 papers, the slowest permitted requests in the table come close to the 8 seconds that the role allows, and forty terms with a minus behind names such as HER2 can take longer.

## 13. Tests, and how to repeat them

| What | How |
|---|---|
| Contract, edits, the reader of answers, preset comparison, evaluation data | `npx vitest run src/lib/librarySearch scripts/lib` |
| Access (suite 040), results (suite 041), grants, account deletion and the migration lanes | `npm run test:db:local` |
| Evaluation (§10) | `node scripts/library-search/evaluate.mjs` |
| Timing (§11) | `node scripts/library-search/benchmark.mjs --samples 40` |

The last two are not part of CI. They need Node 22.18 or later and a local Supabase database with every migration applied, and they talk only to this repository's local container. The evaluation undoes everything it inserts. The benchmark refuses a database that holds an account, and deletes its own accounts at the end.

**Migration lanes.** The two Gemini lanes of `scripts/e2e-local.mjs` replay a historical rollout, and used to rely on the Hydrogen-only cutover being the newest migration. Where they read the whole repository folder, they now read a tree that ends at that version, built by `scripts/build-migration-push-tree.mjs`. The dry run and the real push read the same tree, and the lane checks that it holds exactly the expected files, byte for byte. Every check of an exact list stayed exact. As a control, each lane also shows that a push from the full repository folder would have listed the later migration.

A third lane upgrades a populated database from the Hydrogen-only state to this migration. It checks that the dry run lists this one file, that only the expected objects appear, that the search works for the owner and an enrolled tester and for nobody else, and that the result equals a clean replay.

## 14. Rollout and rollback

Nothing here is rolled out by merging. The order is: merge, apply the migration, check it as the owner; then the service and the interface of the following pull requests, each checked by the owner; and testers last. The first three steps are done (2026-12-31), and the service is prepared. A row in the tester table admits its account to everything that asks `can_use_assistant_pilot()`, so nobody should be enrolled before the protections of §15 have been seen to work. Each step needs its own authorization ([deployment.md](deployment.md) §6.28).

To withdraw, go backwards: first whatever calls the search, then the tester rows, then a new migration that drops the two functions and the table. Before the migration of the service nothing else refers to them. After it, `claim_assistant_request()` and `start_assistant_request()` ask `can_use_assistant_pilot()`, so the three functions of the service and their table go first ([deployment.md](deployment.md) §6.29). No paper, preset or setting depends on any of them.

**Pilot and launch are separate decisions.** C65 covers the owner and named internal testers who search their own libraries. A public release needs its own decision on eligibility, price, quota, privacy text and support, and this pilot decides none of them.

## 15. What the service had to add

This section listed what was missing between a model and this search. The service of `PAPERLUME-AI-RESEARCH-ASSISTANT-001C` adds it. It is prepared and tested locally, and nothing of it has run with a real model or in Production. The sections below are those of [ask-paperlume-service.md](ask-paperlume-service.md).

| Before it calls a provider, the service must | Answered in |
|---|---|
| ask `can_use_assistant_pilot()` with the caller's own token, and check separately that the caller may use the chosen model | §3, §5 |
| tell the user up front which provider receives what | §4 |
| send only the user's message and `modelContext(state)` | §4 |
| treat the model's reply as untrusted, and pass it through `applySearchEdit` | §6 |
| rebuild the `SearchState` from edits it has checked | §2 |
| prevent a double send from costing twice, and cap the cost of one message | §9, §11 |
| count quota, and test consumption and refund on accounts that are not exempt | §8 |

Three points of the search itself count toward the readiness of the pilot as well:

- **A sign with a blank before it.** "ER + breast cancer" also finds "ER- breast cancer" (§12). The service asks what is meant before it searches, searches no term of a model that can be read in two ways, and checks that no sign was lost (§6 there).
- **A name that ends in a separate dash.** An author or a journal such as "Smith A -" is refused (`unsearchable_term`), as a topic would be (§4). The service offers the name without the dash, or quotes the name that cannot be searched (§6 there).
- **A search that is cut off.** `authenticated` is stopped at 8 seconds. The service declines the one kind of search known to need longer and names the terms that are too many. It shows a cancelled search as cancelled and keeps the search as it was (§6, §7 and §11 there).

These are protections of the service. Whoever calls `search_library_structured` directly has only the function's own rules and the 8 seconds.
