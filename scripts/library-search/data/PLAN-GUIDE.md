> The author of `plans.json` was given this text and the questions, and nothing else. It is kept word for word, so that a reader can judge what the author knew. The rules as they are now are in [ask-paperlume-search.md](../../../docs/ask-paperlume-search.md), §4 and §5. The checking tool named at the end is not kept.

# How to write a search plan

A plan turns one question a researcher typed into a structured search of their own library of papers. You do not see the library, and you cannot test a plan against it. You only see the question.

## What is searched

A term is looked for in a paper's title, abstract, keywords, MeSH headings and substances. The journal's name, the authors and the user's private notes are never searched for a topic.

## Concepts and terms

A concept is one part of the question. Every required concept must be met by a paper (AND). A concept lists alternative terms, and one of them is enough (OR).

```json
{"op": "add_concept", "concept": {"role": "require", "alternatives": [
  {"text": "semaglutide", "match": "words", "relation": "literal"},
  {"text": "Ozempic", "match": "words", "relation": "synonym"}
]}}
```

`role` is `require` or `exclude`. An excluded concept removes every paper in which one of its terms appears anywhere in the searched fields, even in passing. Keep its terms narrow.

`match` says how a term is compared:

- `words`: the words in this order, next to each other. It ignores capital letters, the hyphen, slash, quotation mark or blank between parts, and a final English plural. "GLP-1", "GLP 1" and "GLP1" are one term, and "diet" also finds "diets". A term only matches whole words: "GLP-1" does not find "GLP-1RA", and "sleep" does not find "sleepiness".
- `acronym`: like `words`, but capital letters must be the same. Use it for short abbreviations, so that "AN" never finds the word "an".

Nothing else is assumed. Word forms ("obese", "obesity"), British and American spelling, other word orders, synonyms, brand names and translations are only found when you list them. Stored text is mostly English. Some titles and abstracts may be in Hebrew.

`relation` says how a term relates to what the user asked for:

- `literal`: the user's own words, or a direct translation of them
- `synonym`: another name for the same thing
- `narrower`: a specific case of it
- `related`: a broader or merely associated term. It ranks lower. Use it rarely.

## Limits

At most one of each kind.

| Limit | Meaning |
|---|---|
| `{"kind": "years", "from": 2020, "to": null}` | Both ends are inclusive. Papers without a year are left out. |
| `{"kind": "study_design", "designs": ["randomized_controlled_trial"], "include_unconfirmed": false}` | Papers whose record states the design. With `true`, also papers whose text suggests it without the record stating it. Designs: `randomized_controlled_trial`, `clinical_trial`, `observational_study`, `systematic_review`, `meta_analysis`, `review`, `case_report`, `practice_guideline`. |
| `{"kind": "indexed_age", "rule": "exclude_child_only"}` | Uses the official age headings only. `exclude_child_only` removes papers indexed for children and not for adults. `exclude_any_child` removes every paper indexed for children. `require_adult`, `require_adult_only` and `require_child` keep only papers with such headings, and drop papers with no age heading. |
| `{"kind": "notes", "present": true}` | Whether the user wrote a private note. |
| `{"kind": "authors", "names": ["..."]}` and `{"kind": "journals", "names": ["..."]}` | Names the user typed. |

A limit is added with `{"op": "add_limit", "limit": {...}}`.

Projects, tags, keywords from the user's list and the library's own study types are private, so a plan cannot contain them. Ask for them instead, and PaperLume lets the user pick: `{"kind": "projects", "words": "the user's own words for it"}` in `questions`. The kinds are `projects`, `tags`, `keywords`, `assigned_study_types` and `selection`. Still write the rest of the plan.

## What a library record cannot answer

List it in `unsupported`, in the user's own words, and still write the rest of the plan. Never replace it with a search term that seems close. Kinds: `participant_condition` (who the participants were, for example "in people with diabetes" as a condition of the participants), `sample_size`, `study_duration`, `finding_or_effect` (what a study found), `evidence_summary`, `date_precision` (a month or a day), `full_text`, `other`.

A disease or a group of people can also be a plain topic: "papers about diabetes and sleep" is two concepts. Decide which one the user means.

## When the question can be read in two ways

Add `{"kind": "meaning", "words": "..."}` to `questions`, and write the plan for the reading you think more likely.

## Bounds

- at most 6 concepts, 12 terms in one concept and 40 terms in the whole plan
- at most 80 characters and 10 parts in one term
- at most 12 operations, 6 `unsupported` and 3 `questions`

## The file

A JSON array with one entry per question:

```json
[{"id": "Q01", "edit": {
  "version": 1,
  "base_revision": 0,
  "operations": [{"op": "add_concept", "concept": {"role": "require", "alternatives": [{"text": "...", "match": "words", "relation": "literal"}]}}],
  "unsupported": [],
  "questions": []
}}]
```

`node check-plans.mjs plans.json questions-only.json` checks the file. It reports the place and the kind of every error. It says nothing about what a plan would find.
