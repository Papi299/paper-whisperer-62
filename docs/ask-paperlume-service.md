# Ask PaperLume: the conversation service

> **Status:** built by `PAPERLUME-AI-RESEARCH-ASSISTANT-001C`, corrected by `001C1` and `001C2` before the merge (C66), and by `001C5`, `001C5A` and `001C5B` after it: the model and the check now get the same year from the server, and years that one range cannot hold are shown first, in the wordings that the check knows (§6, §13). **Not deployed:** the Edge Function `ask-paperlume` is not in Production. Its migration `20261231193500_add_assistant_requests.sql` has been there since 2027-01-02 ([deployment.md](deployment.md) §6.29), and nothing that is deployed calls it. The service has only run against local databases, with written answers in place of a model. No real model has been asked anything, there is no panel, and no tester is enrolled.

The service takes a message such as "only randomized trials since 2020", asks one AI model how the current search should change, checks the proposal, searches the user's own library and answers with papers and exact numbers. The model proposes, PaperLume decides, and the database counts. No model ever sees a paper or a result.

This document is for whoever builds the panel (001D), runs the pilot or reviews either. The search underneath is described in [ask-paperlume-search.md](ask-paperlume-search.md). The code is the authority on detail:

| Where | What |
|---|---|
| `supabase/functions/_shared/askPaperLume/contract.ts` | Every request and every answer, their limits, and the reader that refuses what it does not know |
| `supabase/functions/_shared/askPaperLume/conversation.ts` | How a search follows from the steps of a conversation. Used on both sides |
| `supabase/functions/ask-paperlume/` | The Edge Function. `index.ts` lists its modules |
| `src/lib/askPaperLume/` | What the panel imports: the same contract, the reader of every answer, the conversation in the browser, and the preset comparison |
| `src/lib/askPaperLume/__fixtures__/examples.json` | 33 requests with their answers, from the service on a local database: every outcome and the errors a panel meets most. The model's answers and the timeout of the database in them are written by hand |

## 1. A conversation

| The user writes | What happens |
|---|---|
| "Find papers about semaglutide and appetite." | The model proposes two topics, the second with "hunger" as another name. 8 papers. |
| "Only randomized trials published since 2020." | Years and study design are added to the same search. 2 papers. The answer says how many papers were left out only because their record does not confirm the design or has no year. |
| "Exclude animal studies." | The search has no filter for species. Headings such as Animals or Humans exist only for some papers, and the search cannot ask for headings alone. The answer says that the wish cannot be applied, and the search stays as it was. The user can go on without it, and then it stays visible as not applied. |
| "Can I save this as a preset?" | No model is asked. The browser compares the search with what a preset can hold and names what would be lost, and which saved presets come close. Nothing is saved. |

These four are examples 2, 3, 5 and 6 in `examples.json`.

## 2. Nothing of a conversation is stored

The browser keeps the conversation as a list of **steps**: accepted proposals, filters picked in PaperLume, and undos. Every request carries the list, and the service works the search out again from an empty one. Each step passes the search's own rules again, so a browser cannot hand in a finished search, only steps. Whether a proposal fits the message (signs, direction, scope, missing parts, animal studies, §6) is checked once, when it is proposed, because earlier messages are not sent again. A changed browser could skip that one check, but only for its own user's search. The number of steps is the **revision**. A request names the revision the user was looking at, and a wrong one is refused.

The database keeps one short row for each paid message, without its words (§9).

## 3. The three requests

All are `POST` with the user's session token, and every body has `version: 2` and an `action`. Unknown fields, versions and values are refused.

| Action | What it does | Cost |
|---|---|---|
| `options` | Which models this account may use, and what the chosen one would be sent (the **disclosure**) with its `confirmation` | free |
| `ask` | One message. The only request that can reach a model, and at most once | one unit of the AI quota, if the user gets an answer |
| `run` | The search as the steps say: another page, an undo, a picked filter, a proposal the user agreed to | free |

An answer with a 2xx status has an `outcome`, and the conversation can go on from it. Any other answer has an `error` and a fixed `message`, and nothing changed.

**What happens with a message.** Everything that can be refused for nothing comes first:

1. The user is signed in (asked of the Auth server), and `can_use_assistant_pilot()` says yes with the user's own token. Both are asked on every request, also for a follow-up or a repeated one.
2. The request is well formed, and its steps lead to the revision it names.
3. Questions about presets, signs that are not clear (§6) and searches that would take too long are answered without a model.
4. The chosen model and reasoning level can be used, and the user has confirmed exactly this disclosure.
5. The filters picked in PaperLume still exist. The service then reads the year from its own clock, once for this message (§6). If the clock shows no usable year, the answer is `temporarily_unavailable`.
6. The database reserves the request for this one run of the function, for nothing. Model, level and disclosure are read again. If anything has changed, nothing is sent.
7. The database asks for the pilot access again and takes one unit, in one transaction (§9). This is the permission to call the model, and a request gets it once.
8. One provider call follows, without a retry and without another model in its place.
9. The answer is checked (§6). Only a complete, valid change that does what the message asks for, and no more, reaches the search.
10. The request is ended in the database, which also returns the unit if there was no answer.

## 4. What a provider receives

| Sent | Never sent, unless the user types it |
|---|---|
| Instructions, the same for everybody, with the current year (UTC) | Papers, titles, abstracts |
| The message, exactly as typed | Results and their numbers |
| The search so far: topics, years, study design, age, author and journal names, whether papers with or without a private note are wanted, and wishes that could not be applied | Private notes |
| Which **kinds** of PaperLume filters are on, for example Projects | Which Projects, Tags, keywords, study-type groups or papers were picked |
| | Saved presets |
| | Earlier messages |
| | Name, email address, account id, plan |
| | The date, the time, a time zone or a language setting |

The request to a provider is built from three arguments, the message, `modelContext(state)` and the year, so the right column cannot get in by accident. Tests put unique values into every kind of picked filter, every text of a found paper, the account id, the email address and the session token, and look for them in the real request bodies of all three provider adapters. Between two years, the same message makes request bodies that differ in the years the instructions name, and in nothing else. Notes, abstracts and presets never reach the function at all.

**The user confirms this first.** `options` names the provider, the model, the reasoning level and the two lists above, with the words to show (`ASK_DISCLOSURE_TEXT`), and gives a `confirmation`. A message without the current one is refused with the disclosure to show. The confirmation is a hash of the disclosure, its words and the model's technical name. It is no secret and no permission: it stops being valid when any of these change, so a new provider, model, level or wording needs a new confirmation. The words say that the instructions have the current year, and not which one it is. So a new year ends no confirmation.

**What a provider may do with a message differs, and the disclosure does not say it.** Whoever cannot choose a model always gets Google. PaperLume's Google key is on the unpaid tier: Google may use what is sent to improve its products, and human reviewers may read it ([privacy-data-flow-audit.md](privacy-data-flow-audit.md) §39.2). The disclosure therefore asks users not to type personal, confidential or unpublished information. What else is needed before the pilot is in §15.

## 5. Which model

- **Who may choose:** accounts with `can_select_ai_model`. Being a tester gives no such right. Everybody else gets PaperLume's default model, and `options` lists no other. The default is what `GEMINI_MODEL` names. If the catalog does not list that model as enabled, with a level for Suggest, or its key is missing, everybody who cannot choose is refused with `default_unavailable`. Analyze and Suggest do not check this, so a value that works for them can switch Ask PaperLume off.
- **What can be chosen:** models that the catalog marks enabled and selectable and whose provider has a key, and levels that the row lists, if it lets users choose one.
- **The choice comes with each request.** The preference for Analyze and Suggest is neither read nor changed.
- **Automatic** is the level that the catalog names for Suggest. The catalog has no column of its own for this task, which is alike: a short text becomes a small structured answer.
- **Nothing is replaced.** Analyze and Suggest fall back to the default when a saved model is gone. Here the user has confirmed one provider, so a choice that cannot be used is refused.

## 6. How a proposal is checked

The model is an untrusted proposer. Its answer is read as strict JSON with fixed fields, turned into a `SearchEdit` and applied by the search's own rules (`applySearchEdit`). It cannot name a paper, a Project or a Tag, write SQL, call a tool or produce a text that is shown as an answer. In addition:

**Signs behind a name.** ER+ and ER- are opposite groups of patients, and the search tells them apart only when the sign stands right behind the name.

- *Before anything is sent:* "ER + breast cancer" is not searched. The answer offers both readings, "ER+ breast cancer" and "ER and breast cancer", and the user picks one. The same holds for a plus that touches the next word, as in "CD8+T cells", and in an exclusion or a follow-up. Words with a hyphen and most ranges and doses are not affected, as in "anti-TNF", "5 - 10 mg" and "500 mg + sitagliptin" (exceptions in §13).
- *A hyphen in a list is asked about too,* if it can be either: "ER- and HER2-positive" may mean ER-negative or ER-positive. Often the words settle it, and then nobody is asked: "ER- and PR- tumours" has two signs, and in "BRCA1- and BRCA2-associated" the first hyphen waits for the end of the second word.
- *Afterwards:* the message is compared with the proposed search. If a sign the user typed is missing, turned round or given up in one of the terms, nothing is searched, the answer names it, and the unit goes back. The same happens if
  - the model adds a sign to a name that was typed without one, or says the opposite of the words beside a name, such as KRAS mutations for "KRAS wild type";
  - a term without a sign stands beside one with it and would let in again what the sign keeps out, and the user did not ask for either;
  - "only ER+ tumours" is answered by a term beside "breast cancer" instead of a narrower search, or "HER2- instead" by a term beside HER2+;
  - something new takes the place of a topic with a sign, although the message names that topic and does not say that it should go.
- *A term of the model can be unclear as well,* also when the message was clear: "ER + breast cancer" in answer to "studies about breast cancer". It is neither searched nor offered. The answer names it (`term_unclear`), and it has to be written again. Every `run` checks this too, whoever wrote the term.
- *Signs in words:* "positive" or "negative" right behind a name in the message is a sign as well, as in "HER2-positive", "HER2 (positive)" and "HER2-ve", also in German, Spanish, French and Hebrew. A term may say the sign in other words too: "HIV-infected", "people living with HIV", "EGFR mutation", "KRAS wild-type". It is no sign where the word belongs to the next one, as in "MRI negative predictive value". Neither is the charge of an ion, as in K+ or Ca2+, or a plus that means "or later" or "or worse", as in 3L+ and CIN2+.
- *One name written in two ways* is one name: "HLA B27" and "HLA-B27", "HER2/neu" and "HER2", "COVID" and "COVID-19", "cN+" and "node-positive".
- *Where none is needed:* if the user asks for either ("HER2-low or HER2+", "HIV+ patients or transplant recipients"), and in a second topic beside one that has the sign ("HIV stigma" beside "HIV+ adults"). "Not HER2+" may become an exclusion of HER2+ or a search for HER2-.
- *A dash behind an author's initial.* In "papers by Smith A -" it is no sign, and the only reading offered is the name without it. "Smith A -" alone has the form of "Hepatitis B -", so both readings are offered. If a proposal still contains a name that cannot be searched, the answer quotes it and says so.

**Asked for or left out.** A sign can be kept and the proposal still do the opposite: leave out ER+ for "Find ER+ breast cancer papers", or ask for it for "Exclude ER+ breast cancer". Nothing is searched (`direction_unclear`) if the proposal

- asks for a term that the message leaves out, or leaves one in the search that the message takes out;
- leaves out a term that the message asks for, also by an exclusion that was there before, or leaves anything out although the message does not;
- sets a limit the other way round: only trials for "no trials", Larsen's papers for "not by Larsen", papers with notes for "without my notes";
- brings in a term, and the message does not show on which side it belongs. "No benefit of vitamin D", "how to avoid surgery" and "D-dimer to exclude pulmonary embolism" can ask for their last words or leave them out. Neither is searched by itself.

The check looks where the message names a term, at the small words around it, such as "without", "minus", "but not" and "should be excluded", and at what each of them belongs to. "Exclude sleep apnea" leaves out no other paper on sleep, "with and without diabetes" leaves out nothing, and "exclude papers that do not mention diabetes" asks for it. "Papers on stroke, and leave children out" leaves out the children only. A plain "not" leaves something out behind a comma ("sleep, not insomnia"), in capitals ("asthma NOT COPD"), and where it says what papers should not be or do ("papers that are not reviews", "papers that do not involve CPAP"). In "statins that do not work" it leaves out nothing. "Do not exclude reviews", "reviews should not be excluded", "reviews are fine too" and "stroke papers can stay" only permit something: an exclusion of it has to go (with one gap, §13), but no paper has to be a review or about stroke. That holds if nothing more is said of it. "Semaglutide can be used in type 1 diabetes" permits nothing and asks for both, and "only reviews can be included" asks for the reviews. The check reads English, German, Spanish, French and Hebrew. It knows no topic and no marker, so it works the same for every term.

**No more than was asked.** "Only since 2020" changes the years and nothing else. Nothing is searched (`scope_unclear`) if the message says nothing of it, and the proposal

- takes out or replaces a topic or an exclusion, or adds further terms to a topic;
- takes out or changes a limit or a picked filter, or takes out a wish that was noted;
- picks out a group by a sign, as "ER+ breast cancer" does for "breast cancer";
- adds a topic although every word of the message speaks of something else, as children for "only randomized trials since 2020" or for "papers about sleep";
- leaves out something that the message does not name, as adults beside the reviews for "exclude reviews";
- sets years, a study design, an age, notes, an author or a journal that the message does not have. An end of the years is one of them: "since 2020" brings no last year.

A topic goes only if the message names it: each name that came from the user has to be named, and other names for it go along. An exclusion has to go if the message asks for the thing or permits it (with the same gap), and may go if the message names it otherwise. It stays if the message speaks only of the user's own work ("for my review, since 2018") or of papers that the user has ("I have enough reviews"). Starting again ("new search", "clear everything except semaglutide") takes out all but what is asked for in the same breath.

A limit goes only if the message says so, of this one or of all of them: "forget the years", "any study type is fine", "remove all filters". It stays if the message keeps it ("keep the years", "the same authors", "don't drop the upper limit"), whatever else changes. Then it stays as a whole: "the same authors" loses none of them, unless the message names one. A limit to two designs goes only if the message speaks of both, or of the limit: "no reviews" does not lift one to trials and systematic reviews. "Same filters, but any year" keeps all of them except the years. It also stays if the message only adds to it: "also reviews" and "reviews are fine" add the reviews to a limit to trials and do not lift it, and "also papers by Jones" keeps Smith.

What the message does ask for runs at once: "remove the exclusion of mice", "I meant ER-", "liraglutide instead", "papers before 2020 as well", "new search: papers about insomnia".

**No less than was asked.** "Semaglutide since 2020, no reviews or case reports" sets three conditions. If the search that a proposal leads to lacks one of them, nothing is searched (`direction_unclear`), and the answer names it in the user's words (`missing`, §7). A condition that the search has already need not be proposed again. Compared are:

- **Years, with both ends.** "Since 2020" begins in 2020, "after 2020" in 2021 and "nothing before 2018" in 2018. "Before 2018" ends in 2017, and "from 2020 to 2024" has both ends.
  - An end that the message does not speak of stays as it was: "since 2020" keeps a last year of 2022, and "start in 2010 instead" one of 2018. It goes if it no longer fits, as a last year of 2018 does beside "since 2020", or if the message replaces the years ("since 2020 instead").
  - One end can also go alone: "drop the upper limit", "no end date", "the start year doesn't matter".
  - "Also 2021" adds to the years that are there if one range can hold both (below), and "extend it to 2024" takes them further. A year alone ("make it 2015") replaces the only end there is.
  - Where the words allow two years, both are accepted: "from 2020" may be that year alone or everything since, "published by 2018" may include 2018 or not, and "until today" may end in the current year or nowhere. In 2027, "older than ten years" may end in 2017 or in 2016. "Last year" and "the last five years" have only one meaning (below).
  - Years can belong to what is left out. "Exclude reviews and anything before 2018" leaves out all old papers as well. "No reviews before 2018" leaves out only the old reviews, and a search can do that only if it has no other papers. In any other search, every proposal for it is shown first.
  - A search knows whole years only. "Since March 2020" is named as missing, unless the model has reported it as not applicable.
- **Study designs** of which the message asks for papers: "only randomized trials", "systematic reviews and meta-analyses". A topic with the same words will do. In the database, a limit to clinical trials finds the randomized ones too, and a limit to reviews the systematic ones. So "clinical trials" may come with or without `randomized_controlled_trial`, "reviews" needs the design `review`, and "reviews, but no systematic reviews" needs an exclusion as well. For "trials" one of the two trial designs is enough. Behind an "only" nothing else may stay, also nothing from before: in a search for trials and systematic reviews, "only randomized trials since 2020" needs both new years and a limit to the trials alone. "Randomized trials since 2020" says nothing of the reviews, so they may stay.
- **Each thing that is left out.** It can be done with an exclusion or a limit, by taking the topic away, or with the opposite sign. Of "reviews and case reports", both have to be gone. A limit to randomized trials leaves out case reports by itself. Taking a limit away leaves nothing out: it is enough for "forget the trials", and not for "no trials".
- **Ages, notes and names.** "In adults", "patients over 65", "with my notes", "by Dr Larsen" and "published in Gut", if nothing in the search stands for them. A name has to begin with a capital. "Only Smith" in a search for Smith and Jones needs Jones to go and Smith to stay.
- **Orders about the search itself:** "new search" while an old topic stays, "remove all exclusions", "without the year limit", "swap warfarin for apixaban" while warfarin stays.

**One search has one unbroken range of years.** *How years are added and left out is a proposal of `001C5A`. The owner has not decided it yet ([owner-decisions.md](owner-decisions.md) §2.5).* If the check recognizes that a message asks for more than one range can hold, nothing is searched by itself: not the range with the gap filled, and not one of two periods in place of both. The proposal is shown first, and `missing` names the words that it does not fulfil. The check knows the wordings in this table and others like them, not every one (§13). In a search of 2010 to 2020, and in the year 2027:

| The message says | What runs by itself |
|---|---|
| "also 2021 to 2027", "also 2019 to 2027", "also the last ten years", "add another period, 2021 to 2027" | 2010 to 2027. The years follow on those that are there, or overlap them |
| "also 2023 to 2027", "also the last five years", "also last year and this year", "add another period, 2023 to 2025" | Nothing. The range around both has years that nobody asked for, and either period alone is only a part |
| "also since 2021" | From 2010 on. After "also since 2023", nothing |
| "2010 to 2012 and 2015 to 2018", "2010-2020 plus 2023-2025", "2015 to 2018, 2020 too", also in a new search | Nothing. These are two periods |
| "only 2023 to 2027", "the last five years instead", "2023 to 2027" | 2023 to 2027. They take the place of the old years |
| "extend it to 2024" | 2010 to 2024. The words ask for all years up to there |
| "without 2015", "2012 to 2018, except 2015" | Nothing. There are wanted years on both sides of it |
| "without 2020", "2012 to 2018, except 2018" | 2010 to 2019, and 2012 to 2017. The year is at an end |
| "exclude the covid years" | Nothing. The check does not know which years these are |
| "exclude papers from the last five years" | The years stay as they are, because the search has none of these |

If a year is left out of years that are counted from now, every proposal is shown first, also when the year is at an end: "the last 5 years, excluding 2024", "the last five years, excluding the current year". The words may mean five other years. A year in a name or a story is not meant: "exclude the 2015 guidelines", "like Larsen 2015", "we changed the dose in 2015".

**Years counted from now.** *This rule is a proposal of `001C5`. The owner has not decided it yet ([owner-decisions.md](owner-decisions.md) §2.5).* They are whole calendar years in UTC with both ends, and the current one counts as one of them. In 2027:

| The message says | The years of the search |
|---|---|
| "this year", "the current year" | 2027 only |
| "last year" | 2026 only |
| "the last five years", "past 5 years" | 2023 to 2027 |
| "the previous five complete calendar years", "last five completed years" | 2022 to 2026 |
| "since last year", "last year or earlier", "before this year", "between 2015 and last year" | from 2026 on, up to 2026, up to 2026, 2015 to 2026 |
| "since 2020", "after 2020", "before 2018" | from 2020 on, from 2021 on, up to 2017 (as before) |

- **No other years run by themselves.** For "the last five years", neither 2022 to 2027 nor "from 2023 on" will do, and the last year of an earlier limit does not stay. The number can be one to ten in words, or up to 99 in digits. "The last ten years" are 2018 to 2027, and "the 2010s" are 2010 to 2019. In a search without years, "nothing from the last five years" leaves the years up to 2022.
- **One message has one year.** The service reads its clock once, before it reserves the request. The instructions tell the model that year and the first four rows of the table, and the answer is judged by the same year, even if the next one has begun in the meantime. The year is not in the request of the browser, the fingerprint, the confirmation or a step. So a message that is sent twice across New Year is still one request.
- **An accepted step keeps its years.** In January 2027, a search from December for "the last five years" still has 2022 to 2026. Paging, an undo and every other `run` read no clock. Asking again gives the new years.
- **What whole years cannot say exactly is shown first** (exceptions in §13), and the answer names it in `missing`, unless the model has reported it (`date_precision`) or asks about it (`dates`):
  - a time in months, weeks, days or hours, or up to a day: "the last 12 months", "the last day", "the last 24 hours", "the preceding 60 months ending today";
  - a part of a year: "since October last year", "the first half of this year", "until the start of 2020", "at the end of 2020". "Since the start of 2020" and "until the end of 2020" are whole years, and run;
  - words that can mean other years: "the last decade" (the 2010s, or the ten years up to now), "the past year", "the last year", "the previous five years", "the last five calendar years";
  - a number that is not read: "the last few years", "the last 2.5 years", "the last fifteen years";
  - another time that is made of one of these: "older than the last five years", "the year before last", "the last 2 years and 6 months", "the last five years, not counting this year".
- **How long something lasts is no year of publication:** "five-year follow-up", "children under five years", "the last two years of life".

*Small talk is no condition.* "Ok, no reviews", "no reviews, thank you very much" and "nothing before 2018 for my thesis" leave out the reviews or the old papers, and nothing else. These words are a closed list as well. Behind a comma, a part that begins with "I", "they", "there", "my", "that's", "though" or another word of a second list is a new thought, and leaves out nothing: "exclude reviews, my supervisor insists". Any other words there are taken for one more thing that is left out, and shown as missing: "exclude reviews, as per protocol" (§13).

What is left out with a common word such as "ohne", "excluir" or "sans", and a year behind one such as "seit" or "avant", are read in all five languages. The rest is read in English. A study design or an age in another language is therefore usually shown first. A few words that are like the English ones pass, as in "nur randomisierte Studien" and "chez les adolescents". If the proposal forgets the others, nobody notices (§13).

*No year is guessed.* A number that counts something ("2000 mg"), says when something else happened ("diagnosed after 2015"), belongs to a name ("NHANES 2005-2010", "the 2015 guidelines") or stands alone ("sleep in 2020") is not taken for a year of publication. A limit made of it is shown first. "Recent papers", "no older papers", "from the 90s" and "sleep in 2020" are shown first without a limit as well, because the message may ask for one.

*Topics are not compared.* A topic may have another name in the search, and telling a good one from a wrong one takes medical knowledge. So nobody notices that one is missing (§13).

**What is in doubt goes back to the user.** These checks compare forms and short lists of words. They know no medicine and not every phrase, so they also refuse changes that are right. The answer therefore brings the refused change along as `proposal`, unless something else stands in its way as well. Beside it stand `change`, which says what papers would have to have, what they must not have and what would leave the search, and `missing`, which says what the message asks for and the change does not do. The panel shows both first. Then the user can run the change as it is, for nothing and without another model call. The service does not fill in what is missing, because nobody would have agreed to that.

**Animal studies.** A wish to leave out animal studies is reported as not applicable, also if the model made an exclusion of it. If the proposal brings something else that nobody asked for, such as a limit to clinical trials, the answer is `scope_unclear` without a `proposal`, as for any such addition, and does not speak of the animals. In neither case is anything searched. An exclusion of the word "mice" would lose human studies that mention mice, and keep animal studies that do not. It is applied only if the user asks for the words themselves: "exclude papers that mention mice". For the same reason "humans only" and "in humans" are reported too, and do not become a topic "humans". The wish is recognized in English, and in any language if the model answers it with an exclusion of English animal words. An animal that is named in any other way ("since 2020, in mice") has to be in the search or in a question of the model, and is reported if it is in neither.

**Searches that would take too long.** A minus behind a name with a number, such as HER2-, is the one kind of term known to make a search of 10,000 papers exceed the 8 seconds a signed-in user's statement may take (§11). One search may hold at most **8** of them (`ASK_LIMITS.maxMinusNames`). The limit is checked in the message, in the proposal and before every search. Nothing is cut off: the answer is `too_many_minus_names` and lists all of them in `names`, so the user can drop some or search for them separately.

**Never the whole library by accident.** If a proposal would leave nothing to search for, it is refused. Small words in capitals, such as "AN" and "WHO", are compared with their capitals. A name with one capital, such as As, Mg or Met, cannot be compared that way, and as a word it would also find "as", "400 mg" and "was met". If a model calls it an acronym, it is left out beside another name for the same thing, and refused if it stands alone or is the user's own word. An `answered` message lists everything that its change added, removed or altered, and so does every answer with a `proposal` (`change` and `missing`, §7).

## 7. Outcomes and errors

| `outcome` | Meaning | What the panel does | Unit |
|---|---|---|---|
| `answered` | The search changed and ran. `answer.total` can be 0 | Append `step`, show `change`, `warnings`, `notes` and the papers | counted |
| `clarification` | The model asks something. `unsupported` can name wishes that cannot be applied as well | Show both, and `change` and `missing` if there is a `proposal`. "A question" below says how to go on | counted |
| `unsupported` | A part of the wish has no stored field | Name it, and show with `change` and `missing` what the rest would do and what not. If the user agrees to go on without it, `run` with `proposal`. Without a `proposal` nothing would be left to search for | counted |
| `sign_unclear` | A plus, a minus or a hyphen that may be a sign or punctuation | Offer the `readings`. The choice is a new message. If it has become longer than a message may be, let the user shorten it | none |
| `preset_question` | A question about presets | Answer it with `explainAsPreset` | none |
| `not_searched` | The change was not applied: `reason`, with `names` or `filters` | Say why ("Nothing was searched" below). The search stays. With a `proposal`, show `change` and `missing`, and ask. `run` it only if the user wants just that | none or returned |
| `ran`, `not_run` | The same for `run` | Show the page, or say why not | none |

**Nothing was searched.** What the `reason` of `not_searched` and `not_run` means, and what `names` has:

| `reason` | Meaning | `proposal` |
|---|---|---|
| `sign_changed` | A sign of the message is missing or turned round in the proposal, or a name has one there that was typed without. `names` has them with the sign | may come along |
| `direction_unclear` | The proposal asks for `names` although the message leaves them out, or the reverse, or the message does not show which of the two is meant. Without `names`: a limit goes the other way or has other years than the message, or the proposal does only a part of it. `change` and `missing` have it | may come along |
| `scope_unclear` | The proposal also puts in, takes out, replaces, widens or narrows `names`, of which the message does not speak. Without `names` it is a limit, a filter or a noted wish: `change` has it | may come along |
| `term_unclear` | The sign in `names` can be read in two ways. Ask the user to write the term with the sign right behind the name, or without a sign | never |
| `too_many_minus_names`, `too_large`, `cannot_be_searched`, `nothing_left`, `filter_unavailable`, `conversation_full` | The search would take too long or be too large, a term cannot be searched, nothing would be left to search for, a picked filter names something that was deleted, or the conversation has 60 steps | never |

With the first three the `proposal` may be the very opposite of what the user wants, or only a part of it. So ask, and do not recommend it.

**`proposal`** is a step that can be run and was not applied. Beside it, `change` says what it would do, in three lists: `added`, `removed` and `altered`. A concept has its terms and its `role`: `require` for a topic, `exclude` for what is left out. A limit or a filter has only its `kind`. Its new value is in `current.plan.limits` of `replaySteps([...session.steps, proposal])`. A proposal can also remove topics and picked filters, so show all three lists before the user agrees. It fits only the search it was made for. Put it first and any further step behind it in the same `run`, and withdraw the offer once another step was taken in.

**`missing`** stands beside every `proposal`, also that of a question or of `unsupported`. Only `search_failed` and `search_timed_out` bring a `proposal` without it, because that change had passed the checks. It has the parts of the message that the proposal does not do, in the user's own words, such as `["since 2020", "case reports"]`. `change` cannot show them: it lists only what would happen. Show them next to it, or the proposal looks like all that was asked for. What stands in `questions` or `unsupported` is not repeated. **An empty list is no promise that nothing is missing** (§6, §13). It is always empty without a `proposal`.

**A question.** The model will see neither its question nor the message again, so what it has understood has to be kept:

- Running the `proposal` sets the wishes in `unsupported` aside, so name them together with the question.
- If the answer is a PaperLume filter, let the user pick it, and `run` the `proposal` and the `set_filter` step together.
- If the answer is in words, `run` the `proposal` first and then send the answer as a message. If that says `nothing_left`, the message only cleared the search: go on with `createSession()`.
- If `proposal` is `null`, nothing of the message was applied. Set the filter if one was asked for, and put the user's words back into the input without the part that the filter has answered. If that was all, leave the input empty. What stands in `unsupported` is reported once more when they are sent.
- A `proposal` can also do no more than clear the search, as for "New search: recent papers about sleep" with the question "How recent?". Then `current` of `replaySteps([...session.steps, proposal])` has no topic, no limit and no filter. The rest of the message was not applied, so put the user's words back in this case too.

**Nothing left to search for.** Years, a filter or an exclusion alone are still a search. A `run` that would take away the last of everything is refused (`nothing_left`), and so is `restore` to revision 0. Use `createSession()` instead.

**After `filter_unavailable`,** send the steps of the refused `run` once more, with a `clear_filter` step behind them for every listed filter, all in one `run`. A single one is refused because of the others, and without the steps what the user just did is lost. If a message was refused, send only the `clear_filter` steps, and then the message again.

| `error` | Status | Send the same request again? |
|---|---|---|
| `invalid_request`, `method_not_allowed`, `too_large` | 400, 405, 413 | No |
| `unauthenticated` | 401 | Yes, after refreshing the session |
| `not_enabled` | 403 | No |
| `stale_revision` | 409 | No. The conversation has moved on |
| `selection_refused` | 403, 409, 503 | No. `problem` says why. For `choice_not_allowed` only the default is left, and `default_unavailable` can be solved only by the operator or by choosing another model |
| `confirmation_needed` | 409 | As a new message with the new `confirmation`, once the user has agreed to the new disclosure (§10, point 2) |
| `quota_exceeded` | 402 | No |
| `request_in_progress` | 409 | Yes, after `retry_after_seconds`. The answer goes to the first caller |
| `another_request_running` | 409 | Yes, when the other message is done |
| `request_ended` | 409 | No. `ended` and `ended_charge` say how it ended and what became of its unit. A new message needs a new `request_id` |
| `request_conflict` | 409 | No. The id belongs to another message. A new one needs a new `request_id` |
| `model_failed` | 503 | As a new message |
| `search_timed_out`, `search_failed` | 504, 502 | With a `proposal`, `run` it: no model is asked again. Without one, yes. After a timeout only fewer terms help; years and filters do not make a search faster |
| `temporarily_unavailable`, `internal_error` | 503, 500 | As a new message, or as the same one if its `charge` is `unknown` (below). A `run` or `options` can be sent again as it is |

**`charge: "unknown"`** can stand in any answer to a message that brought no result. The database could not be asked what became of the unit. Say so, and let the user send the very same request again, with its `request_id`. The model is not asked again. The answer is `request_in_progress` while it is not decided, for 3 minutes at most, and then `request_ended` with `ended_charge`.

**`charge: "none"` beside an error speaks of this delivery only.** If the same request was sent before and its answer got lost or was `unknown`, the first delivery may have used a unit, and the service cannot see that while the database is away. The browser can: `session.unsettled` has the ids of such messages, and `receive` turns that `none` into `unknown` until an answer says what became of the unit. So the panel does not offer a new message, which could cost a second one.

**"Yes" holds only while the search is still the one the request was written for.** If the user has picked a filter or gone back in the meantime, build a new request. `receive` does not take the answer to the old one, and a unit would be used for nothing. After `createSession()` forget a `run` that failed before: to an empty session its answer looks like a new one.

A `run` with more than 60 steps, or past another bound of the search, is an `invalid_request`. Check `ASK_LIMITS.maxSteps` and `replaySteps` before it.

A failed search is never shown as an empty one, and no failure changes the last search.

## 8. What a message costs

One unit is taken right before the provider call, by `consume_ai_quota()` in the transaction that permits the call (§9). It is given back by `refund_ai_quota()` when the user gets no answer. The owner's account is counted and never refused. Each answer says what became of the unit (`charge`).

| What happened | Unit | Rule |
|---|---|---|
| A search result, also one without a paper | counted | as for Analyze and Suggest |
| A question back, or the information that a wish cannot be applied | counted | the model's answer was usable, and the user has it |
| A model answer that cannot be used, a provider error or a timeout | returned | as for Analyze and Suggest |
| A proposal that is too large, too slow or not searchable | returned | the same: the user got no answer |
| Everything that is answered or refused before step 7 of §3, also a model or a disclosure that changed after the confirmation | none | no unit was taken |
| The database gives no answer to the reservation | none | a reservation is free, and one that arrives late is refused |
| It gives none to the start | returned or none | nothing was sent. The unit goes back if it was taken |
| The function cannot learn how the request ended | unknown | the same request, sent again, tells (§7) |
| **The proposal is handed back without a search:** the search failed or took too long, or the change is in doubt: a sign, the direction, the scope, or a condition that is missing | returned | **new case.** The user got no answer yet, and running the proposal is free |
| **The function died after the message was sent** | stays counted | **new only in that it is visible:** nobody knows whether the provider worked. It is the same today for Analyze and Suggest |

The two rows in bold are cautious defaults and need the owner's decision before the pilot starts. `001C1` and `001C2` changed neither. A term with an unclear sign counts as an answer that cannot be used.

A provider error or a timeout returns the unit while the function is still running, as for Analyze and Suggest, although the provider may have worked. The unit stays used only if the function itself is gone. That is the second row in bold.

A unit that goes back does not mean that the call was free for PaperLume. The provider can charge for it. The usage row holds an estimate if the provider reported its usage. After an error or a timeout it holds none.

## 9. The same message twice, and answers that get lost

Two clicks, two tabs or a resent request can reach two instances of the function at the same moment. They share no memory, so the database decides. Every run of the function is an **attempt** with a random id of its own, which no browser gets to see. It takes three steps, each in one transaction:

| Step | With | What it does |
|---|---|---|
| `claim_assistant_request()` | the user's token | Reserves the request for this attempt, for 30 seconds and for nothing. One account has at most one message under way |
| `start_assistant_request()` | the user's token | Takes the unit, if the reservation is still in force and belongs to this attempt. Only its clear yes permits the model call. A request gets it once, and then has 180 seconds |
| `settle_assistant_request()` | the server's key | Ends the request: `answered`, `unanswered`, or `cancelled` if it was never started. The unit of an unanswered one goes back, once |

The first two ask for the pilot access each time. Four things follow:

- **Only the attempt that holds a request can start it, end it or return its unit.** A second delivery that does not hear the answer to its claim cannot end the work of the first. It learns how that one stands.
- **A late claim costs nothing.** An attempt that hears no answer to its claim ends the request. If the claim arrives after that, it finds the request cancelled and is refused. The same holds for a late start.
- **Nothing is sent without a yes to the start.** If the answer to it is lost, the attempt ends the request, and a unit that was taken goes back.
- **Ending twice changes nothing.** The first ending counts.

**If the database cannot be heard at all,** ending is tried twice, and then the answer says what is known. An attempt that never started used no unit: `none`. The unit of an answer stays used: `counted`. Anything else is `unknown`, and the same request tells later what became of it (§7). `return_failed` means that the database did answer, and the unit did not go back.

**The request id** is the browser's: a random UUID, new for every message and the same when one is sent again. It belongs to the account, so the same id of another account is another request. It is remembered for 24 hours, and bound to the message, the revision, the steps, the selection and the confirmation by a keyed hash (`fingerprint`). The key is derived from the server's own key and is not in the database, so a row cannot confirm a guess of what somebody asked.

| The same id arrives again | Answer | Model called? |
|---|---|---|
| while the first is being worked on | `request_in_progress` | no |
| after it ended | `request_ended`, with `ended` for how and `ended_charge` for the unit | no |
| with other content | `request_conflict` | no |
| after the function died before it took a unit | `request_in_progress` for up to 30 seconds, then `request_ended` with `ended: "cancelled"` | no |
| after it died later | `request_in_progress` for up to 180 seconds, then `request_ended` with `ended: "interrupted"` | no |
| while the database cannot be heard | `temporarily_unavailable`. What became of the first is not known (§7) | no |

- **An answer is not kept.** If the connection breaks after the provider was called, the service still finishes and settles the request, but the answer is lost. Sending the same request again says so, and asking again costs another unit. Keeping answers for a while would avoid that, at the price of storing what people search for and find.
- **A function that dies** leaves its row open. Before the start nothing was used, and the account can send its next message after at most 30 seconds. After it nobody knows whether the provider worked. The account then waits for up to 180 seconds, which is longer than one request can take (§11). The row counts as `interrupted`, and its unit stays used.
- **A cancelled request is used up,** like every other that has ended. Send the message with a new id.

**What a row holds:** account, request id, attempt id, fingerprint, how it ended, whether the unit went back, and four times. No message, no proposal, no result and no model. No role of the app (`anon`, `authenticated`, `service_role`) has a grant on the table, so the service reaches it only through its three functions. The owner and the platform's own roles reach it as they reach every table ([deployment.md](deployment.md) §6.29). A row expires after 24 hours: the account's next message deletes its own expired rows, and every settlement deletes up to 100 expired rows of any account. An account that never writes again keeps its last rows until another tester does. Deleting an account deletes its rows.

## 10. For the panel (001D)

Import from `@/lib/askPaperLume`. The types of filters and operations (`LocalLimit`, `SearchEdit`) are in `@/lib/librarySearch`.

1. `createSession()` starts a conversation. It lives in memory, in one tab. Reloading the page ends it.
2. Send `options` with the selection, and read what comes with `readAskResponse(request, value)`. Show the disclosure, and keep `confirmation` once the user agrees. Do the same with the disclosure that comes with `confirmation_needed`.
3. `messageRequest(session, …)` builds a message, `begin(session, key, request)` remembers that it is under way, and `receive(session, key, value)` takes in what came. For a message, `key` is its `request_id`. **Pass on what came as it is:** the JSON of the body, whatever the status, or `null` if there was none. Look at nothing before `receive` has read it. If `taken` is true, show its `response`.
4. **If `taken` is false, show nothing of the answer.** The last search, its papers and its notes are as they were, and nothing is sent again by itself. `reason` says why:

   | `reason` | What happened | What the panel does |
   |---|---|---|
   | `unreadable` | No answer came, it came from the hosting platform, it is incomplete, or it does not fit this request. The waiting has ended | Say that something went wrong. For a message, add that its unit may be used, and offer to send the very same request again: `begin` it once more. If it never arrived, it is answered now. Otherwise the answer says how it ended (§9), and nothing is paid for twice. Withdraw the offer once another step was taken in (§7). A `run` is free |
   | `other_version` | The page and the service are of different versions. The waiting has ended | Ask the user to reload the page. If it still happens then, say that Ask PaperLume is not available at the moment |
   | `overtaken` | The request no longer counts: the user stopped waiting, or began another one, which goes on | Nothing |
   | `other_search` | The search has changed since the request was written. The waiting has ended | Nothing. It cannot happen while point 5 is kept and no old request is sent again after another step |

5. **While `session.pending` is set, begin nothing else.** Lock the input, the filters and the paging. A second request takes the place of the first, whose answer is then ignored although its unit is used. If the user does not want to wait, `cancel(session)`, and say that the unit may stay used. The next message is refused (`another_request_running`) until the cancelled one has ended on the server. If no answer comes at all, pass `null` to `receive`.
6. **A change in doubt is a question.** For `sign_changed`, `direction_unclear` and `scope_unclear`, show what papers would have to have, what they must not have and what would leave the search (`change`, §7), and then ask.
   - Show each limit with its values, such as "published from 2015 to 2018", and not only that there is one. `change` has just its `kind` (§7).
   - If `missing` has entries, say so beside the change: "Not part of this search: since 2020, case reports". The same holds for a `proposal` that comes with a question or with `unsupported`. Never show a proposal as what the user asked for.
   - The button must not look like the normal way on. Beside it, let the user change the message and send it again. That is a new message.
   - For `term_unclear` there is no button: the term has to be written again.
7. `runRequest(session, { add, limit, offset })` does everything else, without a model: paging, `{ kind: "set_filter", limit }`, `{ kind: "clear_filter", filter }`, `{ kind: "restore", revision }` and an agreed `proposal`. To change a topic, the years or anything else that was typed, the panel adds a step of its own with one or more operations: `editStep(session, [{ op: "remove_limit", kind: "years" }])`. Such a step is written for the search right before it, so if others go before it in the same `run`, such as a `proposal`, pass them as the third argument.
8. `session.state` is the current search with the picked filters. The service never repeats their values.
9. `explainAsPreset(session.state, groups, presets)` answers a preset question in the browser. It returns what a preset keeps, changes and loses, the caveats, and up to five related presets. "The same filters" is not "the same papers": show the caveats ([ask-paperlume-search.md](ask-paperlume-search.md) §9). It always compares with the current search. "Do I have a preset about semaglutide?" asked during a search about sleep finds presets about sleep, so say what was compared, and before the first search show the list of presets instead. Saving stays the user's own click in the existing dialog.
10. `notes` belong beside the numbers. A paper without an age heading is not a paper about adults, and an exclusion takes out papers that mention a word.
11. Draw everything as text. No answer contains HTML, and nothing in it was written by a model except terms, names of authors and journals, wishes and questions.
12. Send a request again only as §7 says, and with the same `request_id`. On a 401, refresh the session and send it once more.

**What the reader checks.** `readAskResponse` treats what comes as unknown, never throws, and `receive` uses it for every answer. It takes one only if

- it has the page's version, one known `outcome` or `error`, and every field of it in the right form. A field that the page does not know is no fault;
- it names this request and this revision. A few errors can come before the service has read the request, such as `unauthenticated`. They may leave out both;
- it can answer this action, and the page, the ids, the filters, the model and the level are those that were asked for;
- the papers and numbers fit together (`readSearchAnswer`);
- the search, the `change` and the notes are exactly those that the browser works out itself from the steps;
- `missing` is a list of words, and empty without a `proposal`. The browser has no second opinion about its content.

So a fault in the service cannot show a search that was not made. It also means that page and service have to agree on these rules (§15).

**Still open for 001D:** where the panel lives, its own model and reasoning controls, how a pilot account sees it at all, and the words around the disclosure, among them what Google may do with a message (§4, §15).

## 11. Limits

| What | Limit |
|---|---|
| One message | 1,000 characters |
| One conversation | 60 steps |
| One request | 256 KB |
| Sent to a provider | instructions of about 8,200 characters, the format of the answer, the message, and a search that its own bounds keep small ([ask-paperlume-search.md](ask-paperlume-search.md) §7) |
| Answer of a model | 8,192 tokens with its reasoning; for Gemini 4 models 32,768, or 65,536 from `high` upwards, as for Suggest |
| Provider calls per message | 1. No retry, no second model |
| Provider call | 60 seconds; Google 90 |
| A search | 10 seconds. PostgreSQL ends a signed-in user's statement after 8 and says so (`57014`) |
| Every other call to the database | 5 seconds; asking who the user is, 10 |
| A whole message | at most 145 seconds: 30 until the request is reserved, and 115 from the start to the end |
| Messages under way per account | 1 |
| A reservation, and a started request | 30 seconds, and 180 |
| Names such as HER2- in one search | 8 (`ASK_LIMITS.maxMinusNames`) |

Supabase ends a request that has no answer after 150 seconds, and a worker after 150 seconds on the Free plan and 400 on the others ([its documentation](https://supabase.com/docs/guides/functions/limits), read on 2026-12-31). The budget of a message stays below the first. The second counts from the start of the worker, which may have served other requests before and accepts new ones during the first half of its time ([source of the runtime](https://github.com/supabase/edge-runtime)). PaperLume is on the Free plan, so a message can be cut off after about 75 seconds. It then counts as a function that died: its unit stays used, and the account waits (§9). On the other plans at least 200 seconds remain. Neither was tried on the hosted platform.

**How long a search takes,** measured on 2026-12-31 on a local database (Apple M1 Pro) with the 8 seconds in force. The account has 10,000 papers that all carry the same long abstract, full of such names. That is a bad case on purpose.

| Terms in one search | 1 | 8 | 12 | 40 |
|---|---|---|---|---|
| with HER2- | 0.4 s | 2.5 s | 3.8 s | ended after 8.0 s |
| with HER2+ | 0.3 s | 1.3 s | 1.8 s | 5.8 s |
| with ER- | 0.3 s | 0.6 s | 0.8 s | 2.3 s |
| with HER2 and no sign | 0.2 s | 0.9 s | 1.2 s | 4.0 s |
| with a number in the name, 8 of them with a minus | | | | 5.8 s |

In a mixed library of 10,000 papers, where one abstract in twenty is that one, 8 such names took 0.4 s and 40 took 1.6 s. Several names in one term are counted one by one, because each takes its own time.

So 8 names keep even the bad library inside the 8 seconds. That is no guarantee for a larger one: 40 terms on 15,000 of these papers were ended, and the service answered `search_timed_out` after 8.05 seconds, without a charge and without a change to the search. When the caller hangs up first, PostgreSQL still works on the statement until its own limit: a search given up after 2 seconds was running after 5 and gone after 9.

**How long the checks of §6 take.** For an ordinary message about 0.3 seconds on the same computer, and 1.1 seconds in the worst message found: 1,000 characters full of signs, answered with 40 terms. That is the first message of a worker, which has to prepare the word patterns. Later ones take a few milliseconds, and up to 0.3 seconds if one word fills the whole message. Supabase gives a worker 2 seconds of computing time in all, without the time it waits.

These limits protect the service. An approved account can also call `search_library_structured` directly, and there only PostgreSQL's 8 seconds hold.

## 12. What is logged

- **Two or three lines per paid message** in the function's log: result, reason, charge, provider, model and number of attempts; whether the usage row was written; and the status of a provider that refused. All of it comes from closed lists. Errors are logged by their class.
- **One row of provider usage** (C42), as for Analyze and Suggest, with the operation `ask`: account, time, tokens, estimated cost, model, level and outcome.
- **Never:** a message, a proposal, a provider's text, a result, a number of papers, or an id of a paper or request. The function's own log holds no account id either.

What the hosting platform itself records about a request was not checked.

## 13. What is not known yet

- **How good real models are at this.** No provider was called. The instruction was written from the rules of the search, and its answers in all tests were written by hand.
- **How long a real message takes,** and what it costs. The instruction is about 8,600 characters long and is sent every time.
- **The hosted function:** start-up, time limits, and whether it always finishes a request after the browser has gone. In the local Edge runtime it did: a browser gave up during the provider call, and the message was still ended and counted.
- **How often the checks of §6 stand in the way of a real model.** Where they are too strict, the answer says what is in doubt, the unit goes back, and the user can look at the change and run it all the same:
  - a term says a sign in words that no list here knows: "JAK2 V617F" beside "JAK2+", "ROS1 fusion" beside "ROS1+", "PLWH" beside "HIV+", "pN1" beside "pN+", or only "HBsAg" for "Hep B positive";
  - the user writes a name in another language, as "RE+" for ER+. Only VIH is known;
  - the user gives up a topic with a sign for a new one, and says so in another language than English;
  - a choice is written as a list without an "or", and a term stands for one of the others: "HIV+, transplant and lymphoma patients", "HIV+/AIDS patients";
  - the word belongs to something further behind: "COVID-19 negative psychological impact";
  - something is left out or given up in words that no list here knows ("can we lose the yoga papers?", "sleep apnea beyond CPAP", "take reviews off the exclusion list"), with a word for "remove" in another language than English ("entferne", "quita", "supprime"), or in a language other than the five;
  - what is left out is a list with a semicolon ("exclude editorials; letters"), or has an abbreviation in brackets that the proposal has as well ("exclude obstructive sleep apnea (OSA)");
  - what is left out has only another name in the proposal: "myocardial infarction" for "no heart attacks", "vegan diet" for "a diet without animal products". Nobody here can tell a good name from a wrong one;
  - the model answers "no reviews" with a list of all other study designs;
  - years are written in another way ("since '17", "year > 2010", "at most 5 years old", "2016 at the earliest", "no need to stop at 2018", "2017 to 2025 sounds better", and "go back further, to 2008" if the search also has a last year), stand alone ("sleep in 2020") or have no number ("recent papers", "the last few years"). For "older papers can be included" and "also newer papers", a change that takes the years away runs, and one with another first or last year is shown first;
  - "since 2010" is meant to take away a last year that is there. It does not say so, and the last year stays (§6);
  - a study design has only its letters ("SRs and MAs"), or a design, an age, an order or a span has a word in another language that is not known here ("Metaanalysen", "bei Erwachsenen", "letzte fünf Jahre");
  - a word points back: "exercise is already covered, so please leave that out", "published after that year", "exclude the papers on surgery and those on cancer", "in 2022, that year only";
  - the message tells what the search does already: "Reviews are out already. Now only adults.";
  - a year or a study design is only mentioned on the way: "our ward guideline is from 2019, so show me papers on early mobilisation", "we are planning a trial for 2028";
  - something is said around the request that no list here knows, or a small word has a typing error: "exclude reviews, as per protocol", "leave out teh case reports";
  - a year is corrected without a word for what it is ("sorry, meant 2018 not 2008"), or a restriction is denied before there is one ("no restriction on the study type: everything about varenicline");
  - "liraglutide instead" while the search has two topics, "now papers about sleep" or "the same search for tirzepatide", if the model takes out the old topics;
  - something is asked for right behind what goes: "obesity without diabetes and semaglutide", "no stroke, papers by Smith", "stroke instead of obesity, all ages";
  - a limit is lifted or widened in words that no list here knows: "with or without my notes", "papers by anyone", "drop the study type bit", "also children" beside a limit to adults, "clear the filters but keep the years";
  - a "not" or a "no" that leaves nothing out: "no difference between ER+ and ER- tumours", "statins do not prevent strokes";
  - a name with a sign is only permitted, and the search does without it: "papers on lymphoma, CD30+ is fine too";
  - a sentence can be read in two ways. "Until 2012 and statins should be excluded" may leave out both, so a search that ends in 2012 and leaves out statins is shown first.

  The model is told the current year and how to count from it (§6). No real model has shown yet that it does. If one counts in another way, its years are shown first.

  Not every wording for a time is known. Some words that count from now are not read: "this month", "this week", "today", "yesterday", "the most recent five years", "five years ago", "the last quarter", "the last century", "last 5yrs", and all of them in another language than English. Nor is "in the first half of 2020". If the model makes years of them, those are shown first. If it forgets them, nobody notices.

  Some words beside a time change it a little, and that is not read: "most of last year", "the rest of this year" and "this time last year" count as the whole year, "about", "at least" and "more than the last five years" as those five, and "the five years before 2020" as all years before 2020.

  Years are added beside "also", "too", "as well", "plus", "add", "include", "in addition", "furthermore", "expand" and "extend", and behind an "and" at the beginning of the message. If a comma, a colon or a new line keeps such an order apart from the years, it counts only if it asks for more years in so many words: "add another period, 2023 to 2025", "include two more years: 2021 and 2022". Behind "add a date filter, 2018 to 2025" and "add apnea, 2023 to 2025" the years take the place of the old ones. Other words are taken for a change of the years as well, so the new period runs alone, as before `001C5A`: "bring in 2023 to 2027", "another period, 2023 to 2027" without a word such as "add", "2023 to 2027 as another period", "add this period: 2023 to 2027", "extend the period, 2023 to 2027", "keep the years plus 2023 to 2027". So it does behind something else that is added ("add apnea and the last five years"). The other way round, an "also" of the topic can be taken for one of the years: "papers from 2015 to 2018 also mentioning insomnia" keeps 2010 to 2020.

  Of two periods in one message, one can still be lost, and the other then runs alone. This happens beside a name in capitals or a topic if only a comma stands between the two ("COPD 2010-2020, 2023-2025", "2010-2020, 2023-2025 sleep papers"), behind such a name if the second one is no plain period ("COPD 2010-2020 and since 2023"), with other words between them ("2010-2020 compared with 2023-2025", "not only 2010-2020 but also 2023-2025" in a new search), and behind words that make them years of something else ("survey data 2010-2020 plus 2023-2025").

  A single period right behind a name in capitals, or right before a word that could be a topic, is taken for a part of a title, as in "NHANES 2005-2010": "COPD 2010-2020", "2010-2020 plus apnea", "2010-2020 sleep papers". A proposal with these years is shown first. If the model forgets them, nobody notices.

  Not every word for leaving out is known either. In "2015 to 2024 with a gap in 2020" and "since 2015, I don't trust 2020" the year stays in, and nobody notices.

  Some ranges are shown first although one would do: "2010 to 2014 and 2015 to 2018", "2010-2020 plus 2021-2025", "leave 2020 out" in a search that ends in 2020, "extend it to today", and "also before 2022" in a search of 2010 to 2020, because nothing shows whether 2010 is still to be the first year. So is "end it in 2022" in a search from 2010 on. There the check even lets 2022 through as the first year, if a model proposes that. This was so before `001C5A`. The years of a title or a name can look like a second period as well: "sleep 2018-2025 and 2015-2020 dietary guidelines" and "sleep in NHANES 2005-2010 plus papers since 2020" are shown first. With "the" in front of the title, the first one runs.

  A time in the life of patients can look like one of the papers: "falls in the last 12 months" and "adults who smoked in the previous year" are shown first. Directly before a word that could be a topic, as in "past month cannabis use", a time in months, weeks or days is taken for a part of the topic.

  A model may also join two names by a plus, as in "nivolumab + ipilimumab". Such a term can be read in two ways, so it is refused without an offer (`term_unclear`).

  Of a name with a blank, the answer names only the last part: "B27+" for "HLA B27 positive".

  A dash or a plus with blanks around it is sometimes asked about without need, as in "COVID - 19", "MS - ocrelizumab", "1990s - 2000s" or "5 mg/kg + placebo". That question is free.
- **Signs that are missed,** in names with Latin and Greek letters. In the first five cases the opposite sign is still refused if it stands right behind the name, as in "HER2-negative" for "+HER2". In one topic with the name alone, or written as "HER2/neg" or "gram positive", it can pass:
  - a sign before the name or apart from it, or in other words than "positive" and "negative": "+HER2", "positive ANA", "HER2/pos", "KRAS wild type" may be searched without one;
  - one sign for a whole list: in "ER/PR+", ER may be searched without one;
  - a plus that may join two names, as in "TDF+FTC" and "Ph+ALL": a search with the sign and one without it are both accepted;
  - a minus with a blank before it behind an ordinary word in small letters: "gram - bacteria" is not asked about, "gram + bacteria" is;
  - an ordinary word, or a name in small letters without a number, that is dropped together with its sign: "node-negative breast cancer" becomes "breast cancer", and "hiv-positive lymphoma" becomes "lymphoma". "node+" and "hiv+" are noticed;
  - a name whose last part is only a number, as in "IL 6+". Only HER, CD and PD-L are put together with theirs;
  - a word in small letters with "positive" or "negative" behind a blank: "C-peptide positive" may become "C-peptide";
  - a "positive" or "negative" that stands freely in the message allows that sign for every name in it: "HER2 breast cancer with negative margins" may be answered with HER2-negative;
  - once a second choice is offered, another name for what has the sign: "breast neoplasms" in "HER2+ breast cancer or gastric cancer";
  - other names of the model beside a sign in words: "nonlesional" beside "MRI-negative" is accepted, and so would be a wrong one. "HIV-related" passes beside HIV+, and not in its place.
- **Changes that are wrong and run at once.** Only `change` shows them:
  - a topic that is missing, another one in its place, or one too many, if the message has a word that it could stand for: hip fracture alone for "hip fracture rehabilitation since 2011", inflammatory bowel disease for "probiotics in IBS". In the tests this was the largest group;
  - the same for a term beside others: "adults" as another name inside the exclusion of reviews, for "exclude reviews";
  - half of a switch or of an order: for "replace ibuprofen with naproxen" only ibuprofen goes, for "insulin should be required, not excluded" only the exclusion, for "remove all filters" only one of two, and for "only reviews, the year is irrelevant" the years stay. For "reviews should not be excluded, since 2020" or "surgery should be included, since 2020" the years are set, and the exclusion stays;
  - something is left out in words that no list here knows: for "I already have enough on ER+", "can we lose the yoga papers?", "sleep apnea beyond CPAP" or "sleep apnea -CPAP", a search that asks for it runs. So it does for "entferne Insomnie": in the other four languages the common words for "without" and "exclude" are known, and those for "remove" are not;
  - an exclusion that the proposal drops, if the message has only a plain "not" without a comma for it ("sleep not insomnia"), says it of people ("who are not obese"), or has it behind a semicolon ("exclude editorials; letters"). And one that goes although the message only tells of it ("surgery is out, now only since 2018");
  - an exclusion that is wider than the message: sleep for "exclude sleep apnea". In "exclude insomnia patients" the second word says nothing more, and no list here can tell the two apart;
  - a study design that is dropped, if its name could also be a word on the way: "as an introduction to the gut-brain axis I'd like to read review articles". The same holds for a design or an age in another language ("nur Übersichtsarbeiten seit 2020", "bei Erwachsenen seit 2020"), and behind "nur" or "solo" a second design may stay. And the reverse, a limit to guidelines for "papers that apply the 2017 ACC/AHA guideline";
  - something in the search that the message still wants, but names right behind what goes: Smith is dropped for "no stroke, papers by Smith", or obesity for "liraglutide instead of semaglutide, leave obesity as it is";
  - something that the message only mentions, made a condition: the author Nadia for "Nadia from pharmacy here", papers since 2019 for "our ward guideline is from 2019", children for "our clinic sees everyone from toddlers to grandparents";
  - two things that both have to be there where either is enough: "it can be either of the two drugs";
  - an author who is dropped, in small letters behind "by" or named without it ("Jones instead of Smith"), who stays ("change the author from Lindqvist to Okafor") or who is searched as a topic ("anything by Moreau on home parenteral nutrition"), and a journal behind a plain "in" ("by Smith in Diabetes Care"), also one of two ("in JAMA or the BMJ");
  - a name that has a word for leaving out in it, taken apart: "migraine without aura" as migraine without the word aura.
- **Short names that a model calls words.** The instruction asks it to leave out "Mg" for magnesium, but if it writes the name as a word, every paper with a dose in mg is found. Only words that are too common to look for, such as "as", are refused by the database.
- **Only some words for animals are known:** animals, primates, mice, rats, rodents, hamsters, ferrets, pigs, sheep, dogs, rabbits, monkeys, macaques and zebrafish, and "murine", "porcine" and "canine". Any other animal, such as gerbils, baboons, swine, cats or cattle, can be left out by its name, with the loss of human studies that §6 describes. And "children growing up without dogs" is taken for a wish to leave out dogs.
- **Wishes about animals and presets, and words such as "only", are recognized in English.** In other languages the instruction covers them, the check of the model's own exclusions (§6), and the one of what is left out: for "keine Tierstudien, seit 2020" the years alone are shown first. "Nur am Menschen" or "bei Mäusen" can be forgotten unnoticed, and an exclusion of the German word "Tierstudien" runs. In any language, a forgotten animal goes unnoticed if another animal is in the search already.
- **A message of line breaks is slow to check.** One of 1,000 characters that are nearly all line breaks takes about 1.5 seconds (measured on a Mac). The cause is the pattern for list marks in `scope.ts`. This has been so since `001C` and is open. It has to be settled before the service is tried on a server.
- **A rotation of the server's key** makes a repeated request id a `request_conflict`. Nothing is sent or charged.
- **What an outage of the database can leave behind.** Each case needs two or three calls to the database to fail within one message:
  - a unit stays used although nothing was sent, if the start was carried out and neither its answer nor the two endings get through. The answer says `unknown`, and the same request tells later;
  - a unit stays used although the user got no answer, if neither ending gets through. It also says `unknown`;
  - an answered message whose ending does not get through holds the account for up to 180 seconds, and its row says `interrupted` instead of `answered`. The unit is counted in both cases.
- **A message that is under way at the turn of a month** (UTC) and then fails gets its unit back in the new month, as it is for Analyze and Suggest.
- **The model is checked a moment before the pilot access.** Both are read again before anything is sent, the model beside the reservation and the access in the start. A model that an operator switches off between the two still gets this one message. That is a matter of milliseconds, and of 10 seconds at most.

## 14. Tests, and how to repeat them

| What | How |
|---|---|
| Contract, replay, signs, direction, scope, years and missing parts, the current year and the turn of the year, sentences put together from parts with what each of them means, proposals, routing, handler, lost and late calls, provider payloads, and in the browser the reader and the conversation | `npx vitest run supabase/functions/ask-paperlume supabase/functions/_shared/askPaperLume src/lib/askPaperLume` |
| Their types | `npm run typecheck:suggest-tests` |
| The table and its three functions (suite 042), grants, account deletion, the upgrade of a database in use, and the service on a real database | `npm run test:db:local` |
| Only the service on a running local stack, in about 20 seconds | `node scripts/ask-paperlume/check-service.mjs` (`--write` renews `examples.json`) |

`check-service.mjs` runs the real handler against the local database, with a written answer in place of the provider and a lock on every address except this computer. It starts several processes at once for the duplicate and crash cases, holds single calls to the database back or drops their answers for the cases of §9, and reads every example with the reader of the browser.

## 15. Rollout and rollback

Order: the migration, which was applied on 2027-01-02 ([deployment.md](deployment.md) §6.29). Then deploy the function (§7j), check it as the owner, then the panel, and testers last. Each step needs its own authorization. Nothing in the app calls the function, so deploying it changes nothing for users.

**Before anybody uses it:**

- The owner decides the two charging rules of §8, and the rules for years counted from now and for years that one range cannot hold (§6).
- A message of line breaks no longer takes over a second to check (§13).
- **The owner decides about Google's unpaid tier** (§4). Either the pilot runs on a paid tier, or the panel tells every user, before the first message to Google, that Google may use messages to improve its products and that people may read them, and nobody in the EEA, Switzerland or the UK is enrolled.
- The Privacy Policy describes the assistant ([privacy-data-flow-audit.md](privacy-data-flow-audit.md) §41).
- `GEMINI_MODEL` names a model that the catalog lists as enabled (§5).
- A first real message shows that a model follows the instruction.

**Page and service go together.** The browser works out the search, the `change` and the notes itself and takes only an answer that says the same (§10). Whoever changes one of these rules, or a list in the contract, gives `ASK_VERSION` a new number. An open page then says that it has to be reloaded. Without a new number it can only say that something went wrong. Version 2 brought `missing`: a page of version 1 would not have shown what a proposal leaves undone. Version 1 was never deployed.

**The disclosure has a number of its own,** `ASK_DISCLOSURE_VERSION`. It goes up whenever its words or the list of what is sent change. `001C5` made it 2, because the instructions now have the current year in them. A page with the words of version 1 cannot show them for a disclosure of version 2: its reader says `other_version`, and the page has to be reloaded. A confirmation of version 1 sends nothing. The answer is `confirmation_needed` with the new disclosure, before anything is reserved or counted. No request or answer changed its form, so `ASK_VERSION` stays 2.

To withdraw: remove the panel if there is one, then delete the function. The table can stay: it empties itself only while messages are sent, so delete its rows, or drop it and its three functions with a new migration. That has to come before a withdrawal of the search ([deployment.md](deployment.md) §6.28), because `claim_assistant_request()` and `start_assistant_request()` ask `can_use_assistant_pilot()`.
