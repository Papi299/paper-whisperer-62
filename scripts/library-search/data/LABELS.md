# The evaluation data, and who made it

Four language-model runs made these files. No person has reviewed any of it. The runs were kept apart:

| File | Written by a run that saw |
|---|---|
| `records.json`, the library | a description of a researcher's library. It did not see the search |
| `questions.json`, the questions and labels | the records, and what each limit means: years, recorded design, age headings, Projects, Tags, keywords. It did not see the search, or how it finds and ranks a topic |
| `plans.json`, one search plan for each question | the questions alone and [PLAN-GUIDE.md](PLAN-GUIDE.md). It saw no record, need or label |
| `second-judge.json`, a second set of labels for 20 questions | the records, those questions with their needs and limits, and the grading rules. It did not see the first labels |

The search was built before the questions were written. A code review that ran while the questions and plans were being written led to more fixes in it, such as plurals, hyphens and what counts as a mention of a design. They answer the reviewers' findings, not a question or a label, and were made before the first evaluation. Later reviews changed the search after that evaluation: when an ending counts as a plural, which signs and brackets may stand between the parts of a term or a name, how study designs are judged, and which signs at a number have to be in the text. No question, label or plan was changed, and the evaluation then returned the same papers in the same order for every question.

The records hold no PMID. The evaluation gives each a made-up one, because the search reads the joined publication types of an older import only on a paper that has one.

## What this library is, and what it cannot test

- The library is 70 synthetic records (B001 to B070) from one author, a language model.
- Two more sets were planned and not written: incretin drugs and appetite (70 records) and mixed subjects (60 records). The runs that were to write them were stopped by a safety filter and were not retried.
- Because of that, this library cannot test:
  - questions that compare incretin or other weight-loss drugs, or that have a long list of relevant drug papers. Four papers study a GLP-1 receptor agonist (three semaglutide, one liraglutide). No paper covers tirzepatide, exenatide, orlistat, naltrexone-bupropion or bariatric surgery; metformin and statins are only mentioned. No paper is recorded as a phase II or III trial or as a network meta-analysis.
  - whether the tool keeps unrelated fields apart. Nearly every paper is about eating, body weight, exercise or sleep. Cancer, COVID-19, multiple sclerosis, heart failure, hypertension, polycystic ovary syndrome, machine learning and Mendelian randomization are a main subject of one paper each.
  - long result lists, or behaviour in a library of thousands of papers.
  - differences between authors in wording and style, or languages other than English and Hebrew.

## How the labels were made

- Treat the labels as one careful reading, not as the truth.
- A script, not kept here, computed each label from topic grades that came with the records and from the limits. The affected records were then read again, which changed 25 labels in 9 questions. 5 questions (Q05, Q06, Q21, Q23, Q45) are about something without a topic key and were labelled by reading all 70 records.
- A paper that covers both parts of a question about a link, but does not relate them, has grade 1.
- The journal name and the private note were never used.
- The same run wrote the needs and the labels. The second judge agreed on 83 of 84 relevant papers in 20 questions. That shows the needs are clear, not that the labels are true.

## Counts

- 52 questions: single_topic 6, two_topics 7, three_or_more_topics 3, acronym_or_spelling 4, phrase 3, multilingual 4, study_design 4, year 3, age_group 4, exclusion 3, project_tag_keyword 3, missing_metadata 1, ambiguous 1, zero_result 3, unsupported 3. No category had to be cut short.
- 266 labels: 169 of grade 3, 55 of grade 2, 42 of grade 1.
- 48 questions have fewer than ten relevant papers (grade 2 or 3), 3 of them none (Q47, Q48, Q49). The others: Q03 (17), Q34 (12), Q35 (12), Q40 (16).

## Every change to a grade the rule gave

- Q07: B026 3 to 2: using exercise to silence hunger is one theme among several. B006 3 to 1, B047 3 to 1: protein, not exercise, changed fullness or appetite. B049 2 to 1, B054 2 to 1: surveys that report activity and eating side by side. B039 removed (rule gave 1): neither exercise nor appetite is studied.
- Q09: B031 3 to 2: the drug is tested; the therapy came before it.
- Q12: B049 2 to 1: activity and depressive symptoms are reported side by side. B018 removed (rule gave 1): a review of poor appetite that mentions both in passing, unrelated.
- Q16: B060 added at 1: a letter on lean mass lost with time-restricted eating without exercise; weight is not named.
- Q17: B010 3 to 2: pools eating windows with other fasting patterns. B042 3 to 1: Ramadan daytime fasting. B062 3 to 1: general review of fasting that names no daily eating window. B044 removed (rule gave 3): two fasting days a week, no daily window.
- Q25: B006 3 to 2: postmenopausal women, only partly older adults.
- Q26: B049 3 to 1: sleep and weight gain are reported side by side.
- Q27: B008 3 to 2, B042 3 to 2, B044 3 to 2: weight is a side result of a study with another aim. B050 3 to 2: less weight gain in mice, not weight loss.
- Q39: B052 3 to 2: a poor night's sleep is a secondary predictor of craving. B009 2 to 1, B049 3 to 1, B054 3 to 1: sleep and eating are both covered but not related to each other. B067 added at 2: tests whether insomnia leads to binge eating.

## Questions labelled by hand

- Q05: No topic key for cravings: labelled by reading all 70 records. Main subject in B052; a measured outcome in B007, B020, B064 (wanting) and B051 (work for sucrose, rats); touched on in B031 (food noise) and B046 (not recorded).
- Q06: No topic key for breakfast: labelled by reading all 70 records. Main subject in B058; one side of the comparison or a reported result in B006, B008, B054 and B068; only a test meal in B063.
- Q21: No topic key for gestational diabetes: labelled by reading all 70 records. Every participant in B008 had had it; a secondary outcome in B046.
- Q23: No topic key for rating scales: labelled by reading all 70 records. B063 evaluates the scale; B007 uses it to rate hunger, fullness and craving.
- Q45: No topic key for working people: labelled by reading all 70 records. Nurses on nights in B009, a workplace canteen in B011, call-centre staff in B020 (a record without journal, keywords, headings or publication types); in B001 desk workers take part but work is not studied.
