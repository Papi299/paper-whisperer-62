# Ask PaperLume: the conversation service

> **Status:** built by `PAPERLUME-AI-RESEARCH-ASSISTANT-001C` (C66). **Prepared, not deployed:** the Edge Function `ask-paperlume` is not deployed, and the migration `20261231193500_add_assistant_requests.sql` is not applied. It has only run against a local database, with written answers in place of a model. No real model has been asked anything, there is no panel, and no tester is enrolled.

The service takes a message such as "only randomized trials since 2020", asks one AI model how the current search should change, checks the proposal, searches the user's own library and answers with papers and exact numbers. The model proposes, PaperLume decides, and the database counts. No model ever sees a paper or a result.

This document is for whoever builds the panel (001D), runs the pilot or reviews either. The search underneath is described in [ask-paperlume-search.md](ask-paperlume-search.md). The code is the authority on detail:

| Where | What |
|---|---|
| `supabase/functions/_shared/askPaperLume/contract.ts` | Every request and every answer, their limits, and the reader that refuses what it does not know |
| `supabase/functions/_shared/askPaperLume/conversation.ts` | How a search follows from the steps of a conversation. Used on both sides |
| `supabase/functions/ask-paperlume/` | The Edge Function. `index.ts` lists its modules |
| `src/lib/askPaperLume/` | What the panel imports: the same contract, the conversation in the browser, and the preset comparison |
| `src/lib/askPaperLume/__fixtures__/examples.json` | 28 requests with their answers, from the service on a local database: every outcome and the errors a panel meets most. The model's answers and the timeout of the database in them are written by hand |

## 1. A conversation

| The user writes | What happens |
|---|---|
| "Find papers about semaglutide and appetite." | The model proposes two topics with their other names. 8 papers. |
| "Only randomized trials published since 2020." | Years and study design are added to the same search. 2 papers. The answer says how many papers were left out only because their record does not confirm the design or has no year. |
| "Exclude animal studies." | The search has no filter for species. Headings such as Animals or Humans exist only for some papers, and the search cannot ask for headings alone. The answer says that the wish cannot be applied, and the search stays as it was. The user can go on without it, and then it stays visible as not applied. |
| "Can I save this as a preset?" | No model is asked. The browser compares the search with what a preset can hold and names what would be lost, and which saved presets come close. Nothing is saved. |

These four are examples 2 to 5 in `examples.json`.

## 2. Nothing of a conversation is stored

The browser keeps the conversation as a list of **steps**: accepted proposals, filters picked in PaperLume, and undos. Every request carries the list, and the service works the search out again from an empty one. Each step passes the search's own rules again, so a browser cannot hand in a finished search, only steps. Whether a proposal fits the message (signs, animal studies, §6) is checked once, when it is proposed, because earlier messages are not sent again. A changed browser could skip that one check, but only for its own user's search. The number of steps is the **revision**. A request names the revision the user was looking at, and a wrong one is refused.

The database keeps one short row for each paid message, without its words (§9).

## 3. The three requests

All are `POST` with the user's session token, and every body has `version: 1` and an `action`. Unknown fields, versions and values are refused.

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
5. The filters picked in PaperLume still exist.
6. The database gives this one request to this one instance, and takes one unit for it, in one transaction. It asks for the pilot access again.
7. Model, level and disclosure are read again. If anything has changed, nothing is sent and the unit goes back.
8. One provider call follows, without a retry and without another model in its place.
9. The answer is checked (§6), and only a complete, valid change reaches the search.
10. The request is ended in the database, which also returns the unit if there was no answer.

## 4. What a provider receives

| Sent | Never sent, unless the user types it |
|---|---|
| Fixed instructions | Papers, titles, abstracts |
| The message, exactly as typed | Results and their numbers |
| The search so far: topics, years, study design, age, author and journal names, whether papers with or without a private note are wanted, and wishes that could not be applied | Private notes |
| Which **kinds** of PaperLume filters are on, for example Projects | Which Projects, Tags, keywords, study-type groups or papers were picked |
| | Saved presets |
| | Earlier messages |
| | Name, email address, account id, plan |

The request to a provider is built from two arguments, the message and `modelContext(state)`, so the right column cannot get in by accident. Tests put unique values into every kind of picked filter, every text of a found paper, the account id, the email address and the session token, and look for them in the real request bodies of all three provider adapters. Notes, abstracts and presets never reach the function at all.

**The user confirms this first.** `options` names the provider, the model, the reasoning level and the two lists above, with the words to show (`ASK_DISCLOSURE_TEXT`), and gives a `confirmation`. A message without the current one is refused with the disclosure to show. The confirmation is a hash of the disclosure, its words and the model's technical name. It is no secret and no permission: it stops being valid when any of these change, so a new provider, model, level or wording needs a new confirmation.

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

- *Before anything is sent:* "ER + breast cancer" is not searched. The answer offers both readings, "ER+ breast cancer" and "ER and breast cancer", and the user picks one. The same holds for a plus that touches the next word, as in "CD8+T cells", and in an exclusion or a follow-up. Ranges, doses and hyphenated words are not affected.
- *A hyphen in a list is asked about too,* if it can be either: "ER- and HER2-positive" may mean ER-negative or ER-positive. Often the words settle it, and then nobody is asked: "ER- and PR- tumours" has two signs, and in "BRCA1- and BRCA2-associated" the first hyphen waits for the end of the second word.
- *Afterwards:* the message is compared with the proposed search. If a sign the user typed is missing, turned round or given up in one of the terms, nothing is searched, the answer names it, and the unit goes back. The same happens if
  - the model adds a sign that nobody typed, or says the opposite of the words beside a name, such as KRAS mutations for "KRAS wild type";
  - a term without a sign stands beside one with it and would let in again what the sign keeps out, and the user did not ask for either;
  - "only ER+ tumours" is answered by a term beside "breast cancer" instead of a narrower search, or "HER2- instead" by a term beside HER2+;
  - something new takes the place of a topic with a sign, although the message names that topic and does not say that it should go.
- *The user has the last word.* These checks compare forms and short lists of words and know no medicine, so they also refuse changes that are right. The answer therefore brings the refused change along as `proposal`, unless something else stands in its way as well. The panel shows what it would do, and the user can run it without another model call.
- *Signs in words:* "positive" or "negative" right behind a name in the message is a sign as well, as in "HER2-positive", "HER2 (positive)" and "HER2-ve", also in German, Spanish, French and Hebrew. A term may say the sign in other words too: "HIV-infected", "people living with HIV", "EGFR mutation", "KRAS wild-type". It is no sign where the word belongs to the next one, as in "MRI negative predictive value". Neither is the charge of an ion, as in K+ or Ca2+, or a plus that means "or later" or "or worse", as in 3L+ and CIN2+.
- *One name written in two ways* is one name: "HLA B27" and "HLA-B27", "HER2/neu" and "HER2", "COVID" and "COVID-19", "cN+" and "node-positive".
- *Where none is needed:* if the user asks for either ("HER2-low or HER2+", "HIV+ patients or transplant recipients"), and in a second topic beside one that has the sign ("HIV stigma" beside "HIV+ adults"). "Not HER2+" may become an exclusion of HER2+ or a search for HER2-.
- *A dash behind an author's initial.* In "papers by Smith A -" it is no sign, and the only reading offered is the name without it. "Smith A -" alone has the form of "Hepatitis B -", so both readings are offered. If a proposal still contains a name that cannot be searched, the answer quotes it and says so.

**Animal studies.** A wish to leave out animals is always reported as not applicable, whatever the model made of it. An exclusion of the word "mice" would lose human studies that mention mice, and keep animal studies that do not. It is applied only if the user asks for the words themselves: "exclude papers that mention mice". For the same reason "humans only" and "in humans" are reported too, and do not become a topic "humans". The wish is recognized in English, and in any language if the model answers it with an exclusion of English animal words. An animal that is named in any other way ("since 2020, in mice") has to be in the search or in a question of the model, and is reported if it is in neither.

**Searches that would take too long.** A minus behind a name with a number, such as HER2-, is the one kind of term known to make a search of 10,000 papers exceed the 8 seconds a signed-in user's statement may take (§11). One search may hold at most **8** of them (`ASK_LIMITS.maxMinusNames`). The limit is checked in the message, in the proposal and before every search. Nothing is cut off: the answer is `too_many_minus_names` and lists all of them in `names`, so the user can drop some or search for them separately.

**Never the whole library by accident.** If a proposal would leave nothing to search for, it is refused. Small words in capitals, such as "AN" and "WHO", are compared with their capitals. A name with one capital, such as As, Mg or Met, cannot be compared that way, and as a word it would also find "as", "400 mg" and "was met". If a model calls it an acronym, it is left out beside another name for the same thing, and refused if it stands alone or is the user's own word. An `answered` message lists everything that its change added, removed or altered. For a `proposal`, the panel works out that list before the user agrees (§7).

## 7. Outcomes and errors

| `outcome` | Meaning | What the panel does | Unit |
|---|---|---|---|
| `answered` | The search changed and ran. `answer.total` can be 0 | Append `step`, show `change`, `warnings`, `notes` and the papers | counted |
| `clarification` | The model asks something. `unsupported` can name wishes that cannot be applied as well | Show both. "A question" below says how to go on | counted |
| `unsupported` | A part of the wish has no stored field | Name it, and what the rest would change. If the user agrees to go on without it, `run` with `proposal`. Without a `proposal` nothing would be left to search for | counted |
| `sign_unclear` | A plus, a minus or a hyphen that may be a sign or punctuation | Offer the `readings`. The choice is a new message | none |
| `preset_question` | A question about presets | Answer it with `explainAsPreset` | none |
| `not_searched` | The change was not applied: `reason`, with `names` or `filters` | Say why. The search stays. With a `proposal` (only for `sign_changed`), show what it would do, and `run` it if the user wants just that | none or returned |
| `ran`, `not_run` | The same for `run` | Show the page, or say why not | none |

**`proposal`** is a step that passed every check, for `sign_changed` every check but the one of the signs, and was not applied. It can also remove topics and picked filters, so show what it does before the user agrees: `describeChange(session.state, next)`, where `next` is the `current` of `replaySteps([...session.steps, proposal])`. It fits only the search it was made for. Put it first and any further step behind it in the same `run`, and withdraw the offer once another step was taken in.

**A question.** The model will see neither its question nor the message again, so what it has understood has to be kept:

- Running the `proposal` sets the wishes in `unsupported` aside, so name them together with the question.
- If the answer is a PaperLume filter, let the user pick it, and `run` the `proposal` and the `set_filter` step together.
- If the answer is in words, `run` the `proposal` first and then send the answer as a message. If that says `nothing_left`, the message only cleared the search: go on with `createSession()`.
- If `proposal` is `null`, nothing of the message was applied. Set the filter if one was asked for, and put the user's words back into the input without the part that the filter has answered. If that was all, leave the input empty. What stands in `unsupported` is reported once more when they are sent.
- A `proposal` that adds nothing only clears the search, as for "New search: recent papers about sleep" with the question "How recent?". The rest of the message was not applied, so put the user's words back in this case too.

**Nothing left to search for.** Years, a filter or an exclusion alone are still a search. A `run` that would take away the last of everything is refused (`nothing_left`), and so is `restore` to revision 0. Use `createSession()` instead.

**After `filter_unavailable`,** send the steps of the refused `run` once more, with a `clear_filter` step behind them for every listed filter, all in one `run`. A single one is refused because of the others, and without the steps what the user just did is lost. If a message was refused, send only the `clear_filter` steps, and then the message again.

| `error` | Status | Send the same request again? |
|---|---|---|
| `invalid_request`, `method_not_allowed`, `too_large` | 400, 405, 413 | No |
| `unauthenticated` | 401 | Yes, after refreshing the session |
| `not_enabled` | 403 | No |
| `stale_revision` | 409 | No. The conversation has moved on |
| `selection_refused` | 403, 409, 503 | No. `problem` says why. For `choice_not_allowed` only the default is left, and `default_unavailable` can be solved only by the operator or by choosing another model |
| `confirmation_needed` | 409 | Yes, with the new `confirmation`, once the user has agreed to the new disclosure (§10, point 2). If a unit was used (`charge: "returned"`), as a new message |
| `quota_exceeded` | 402 | No |
| `request_in_progress` | 409 | Yes, after `retry_after_seconds`. The answer goes to the first caller |
| `another_request_running` | 409 | Yes, when the other message is done |
| `request_ended`, `request_conflict` | 409 | No. A new message needs a new `request_id` |
| `model_failed` | 503 | As a new message |
| `search_timed_out`, `search_failed` | 504, 502 | With a `proposal`, `run` it: no model is asked again. Without one, yes. After a timeout only fewer terms help; years and filters do not make a search faster |
| `temporarily_unavailable`, `internal_error` | 503, 500 | As a new message if `charge` is not `none`, otherwise yes |

**"Yes" holds only while the search is still the one the request was written for.** If the user has picked a filter or gone back in the meantime, build a new request. `receive` does not take the answer to the old one, and a unit would be used for nothing. After `createSession()` forget a `run` that failed before: to an empty session its answer looks like a new one.

A `run` with more than 60 steps, or past another bound of the search, is an `invalid_request`. Check `ASK_LIMITS.maxSteps` and `replaySteps` before it.

A failed search is never shown as an empty one, and no failure changes the last search.

## 8. What a message costs

One unit is taken before the provider call, by `consume_ai_quota()`, and given back by `refund_ai_quota()` when the user gets no answer. The owner's account is counted and never refused. Each answer says what became of the unit (`charge`).

| What happened | Unit | Rule |
|---|---|---|
| A search result, also one without a paper | counted | as for Analyze and Suggest |
| A question back, or the information that a wish cannot be applied | counted | the model's answer was usable, and the user has it |
| A model answer that cannot be used, a provider error or a timeout | returned | as for Analyze and Suggest |
| A proposal that is too large, too slow or not searchable | returned | the same: the user got no answer |
| Model or disclosure changed after the confirmation | returned | nothing was sent |
| **The proposal is handed back without a search:** the search failed or took too long, or a sign was lost | returned | **new case.** The user got no answer yet, and running the proposal is free |
| **The function died after the message was sent** | stays counted | **new only in that it is visible:** nobody knows whether the provider worked. It is the same today for Analyze and Suggest |
| Everything that is answered or refused before step 6 of §3 | none | |

The two rows in bold are cautious defaults and need the owner's decision before the pilot starts.

A unit that goes back does not mean that the call was free for PaperLume. The provider can charge for it. The usage row holds an estimate if the provider reported its usage. After an error or a timeout it holds none.

## 9. The same message twice

Two clicks, two tabs or a resent request can reach two instances of the function at the same moment. They share no memory, so the database decides: `claim_assistant_request()` gives a request to exactly one caller and takes the unit in the same transaction. One account has at most one message under way.

The request id is the browser's: a random UUID, new for every message and the same when one is sent again. It belongs to the account, so the same id of another account is another request. It is bound to the message, the revision, the steps, the selection and the confirmation by a keyed hash (`fingerprint`). The key is derived from the server's own key and is not in the database, so a row cannot confirm a guess of what somebody asked.

| The same id arrives again | Answer | Model called? |
|---|---|---|
| while the first is being worked on | `request_in_progress` | no |
| after it ended | `request_ended`, with `ended` for how | no |
| with other content | `request_conflict` | no |
| 180 seconds after a function died | `request_ended` with `ended: "interrupted"` | no |

- **An answer is not kept.** If the connection breaks after the provider was called, the service still finishes and settles the request, but the answer is lost. Sending the same request again says so, and asking again costs another unit. Keeping answers for a while would avoid that, at the price of storing what people search for and find.
- **A function that dies** leaves its row `pending`. The account can send its next message after 180 seconds, which is longer than one request can take (§11). The row then counts as `interrupted`, and its unit stays used.
- **A lost answer of the database.** If the claim gives no answer, the service settles the request as unanswered. If the settlement gives none, it is tried once more; settling twice returns a unit only once. If both fail, `charge` says `return_failed` for a message without an answer and `counted` for an answered one.

**What a row holds:** account, request id, fingerprint, how it ended, whether the unit went back, and four times. No message, no proposal, no result and no model. No role can read the table, not even the service. A row expires after 24 hours: the account's next message deletes its own expired rows, and every settlement deletes up to 100 expired rows of any account. An account that never writes again keeps its last rows until another tester does. Deleting an account deletes its rows.

## 10. For the panel (001D)

Import from `@/lib/askPaperLume`. The types of filters and operations (`LocalLimit`, `SearchEdit`) are in `@/lib/librarySearch`.

1. `createSession()` starts a conversation. It lives in memory, in one tab. Reloading the page ends it.
2. Send `options` with the selection. If `disclosure.version` is not the page's own `ASK_DISCLOSURE_VERSION`, the page is older or newer than the function and has other words: ask the user to reload it, and if the numbers still differ then, say that Ask PaperLume is not available at the moment. Otherwise show the disclosure, and keep `confirmation` once the user agrees. The same holds for the disclosure that comes with `confirmation_needed`.
3. `messageRequest(session, …)` builds a message, `begin(session, key, request)` remembers that it is under way, and `receive(session, key, response)` takes in the answer. For a message, `key` is its `request_id`. An answer that was cancelled or overtaken, that was asked for another search, or that does not fit the steps is not taken in: show nothing when `taken` is false.
4. **While `session.pending` is set, begin nothing else.** Lock the input, the filters and the paging. A second request takes the place of the first, whose answer is then ignored although its unit is used. If the user does not want to wait, `cancel(session)`, and say that the unit may stay used. The next message is refused (`another_request_running`) until the cancelled one has ended on the server. Do the same if no answer comes at all. An answer with neither an `outcome` nor an `error` comes from the hosting platform and not from the service: `receive` ends the waiting and does not take it, so say that something went wrong and that the unit may stay used.
5. `runRequest(session, { add, limit, offset })` does everything else, without a model: paging, `{ kind: "set_filter", limit }`, `{ kind: "clear_filter", filter }`, `{ kind: "restore", revision }` and an agreed `proposal`. To change a topic, the years or anything else that was typed, the panel adds a step of its own with one or more operations: `editStep(session, [{ op: "remove_limit", kind: "years" }])`. Such a step is written for the search right before it, so if others go before it in the same `run`, such as a `proposal`, pass them as the third argument.
6. `session.state` is the current search with the picked filters. The service never repeats their values.
7. `explainAsPreset(session.state, groups, presets)` answers a preset question in the browser. It returns what a preset keeps, changes and loses, the caveats, and up to five related presets. "The same filters" is not "the same papers": show the caveats ([ask-paperlume-search.md](ask-paperlume-search.md) §9). It always compares with the current search. "Do I have a preset about semaglutide?" asked during a search about sleep finds presets about sleep, so say what was compared, and before the first search show the list of presets instead. Saving stays the user's own click in the existing dialog.
8. `notes` belong beside the numbers. A paper without an age heading is not a paper about adults, and an exclusion takes out papers that mention a word.
9. Draw everything as text. No answer contains HTML, and nothing in it was written by a model except terms, wishes and questions.
10. Send a request again only as §7 says, and with the same `request_id`. On a 401, refresh the session and send it once more.

**Still open for 001D:** where the panel lives, its own model and reasoning controls, how a pilot account sees it at all, and the words around the disclosure, among them what Google may do with a message (§4, §15).

## 11. Limits

| What | Limit |
|---|---|
| One message | 1,000 characters |
| One conversation | 60 steps |
| One request | 256 KB |
| Sent to a provider | instructions of about 7,600 characters, the format of the answer, the message, and a search that its own bounds keep small ([ask-paperlume-search.md](ask-paperlume-search.md) §7) |
| Answer of a model | 8,192 tokens with its reasoning; for Gemini 4 models 32,768, or 65,536 from `high` upwards, as for Suggest |
| Provider calls per message | 1. No retry, no second model |
| Provider call | 60 seconds; Google 90 |
| A search | 10 seconds. PostgreSQL ends a signed-in user's statement after 8 and says so (`57014`) |
| Every other call to the database | 5 seconds; asking who the user is, 10 |
| A whole message | at most 145 seconds: 30 before the claim and 115 after it |
| Messages under way per account | 1 |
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

**How long the checks of §6 take.** For an ordinary message about 0.04 seconds on the same computer, and 0.6 in the worst message found: 1,000 characters full of signs, answered with 40 terms. Supabase gives a worker 2 seconds of computing time in all, without the time it waits.

These limits protect the service. An approved account can also call `search_library_structured` directly, and there only PostgreSQL's 8 seconds hold.

## 12. What is logged

- **Two or three lines per paid message** in the function's log: result, reason, charge, provider, model and number of attempts; whether the usage row was written; and the status of a provider that refused. All of it comes from closed lists. Errors are logged by their class.
- **One row of provider usage** (C42), as for Analyze and Suggest, with the operation `ask`: account, time, tokens, estimated cost, model, level and outcome.
- **Never:** a message, a proposal, a provider's text, a result, a number of papers, or an id of a paper or request. The function's own log holds no account id either.

What the hosting platform itself records about a request was not checked.

## 13. What is not known yet

- **How good real models are at this.** No provider was called. The instruction was written from the rules of the search, and its answers in all tests were written by hand.
- **How long a real message takes,** and what it costs. The instruction is about 7,600 characters long and is sent every time.
- **The hosted function:** start-up, time limits, and whether it always finishes a request after the browser has gone. In the local Edge runtime it did: a browser gave up during the provider call, and the message was still ended and counted.
- **How often the checks of §6 stand in the way of a real model.** Where they are too strict, the answer names the sign, the unit goes back, and the user can run the change all the same:
  - a term says a sign in words that no list here knows: "JAK2 V617F" beside "JAK2+", "ROS1 fusion" beside "ROS1+", "PLWH" beside "HIV+", "pN1" beside "pN+", or only "HBsAg" for "Hep B positive";
  - the user writes a name in another language, as "RE+" for ER+. Only VIH is known;
  - the user gives up a topic with a sign for a new one, and says so in another language than English;
  - a choice is written as a list without an "or", and a term stands for one of the others: "HIV+, transplant and lymphoma patients", "HIV+/AIDS patients";
  - the word belongs to something further behind: "COVID-19 negative psychological impact".

  Of a name with a blank, the answer names only the last part: "B27+" for "HLA B27 positive".

  A dash or a plus with blanks around it is sometimes asked about without need, as in "COVID - 19" or "MS - ocrelizumab". That question is free.
- **Signs that are missed,** in names with Latin and Greek letters. In the first five cases the opposite sign is still refused:
  - a sign before the name or apart from it, or in other words than "positive" and "negative": "+HER2", "positive ANA", "HER2/pos", "KRAS wild type" may be searched without one;
  - one sign for a whole list: in "ER/PR+", ER may be searched without one;
  - a plus that may join two names, as in "TDF+FTC" and "Ph+ALL": a search with the sign and one without it are both accepted;
  - a minus with a blank before it behind an ordinary word in small letters: "gram - bacteria" is not asked about, "gram + bacteria" is;
  - an ordinary word, or a name in small letters, that is dropped together with its sign: "node-negative breast cancer" becomes "breast cancer";
  - a name whose last part is only a number, as in "IL 6+". Only HER, CD and PD-L are put together with theirs;
  - a word in small letters with "positive" or "negative" behind a blank: "C-peptide positive" may become "C-peptide";
  - a "positive" or "negative" that stands freely in the message allows that sign for every name in it: "HER2 breast cancer with negative margins" may be answered with HER2-negative;
  - once a second choice is offered, another name for what has the sign: "breast neoplasms" in "HER2+ breast cancer or gastric cancer";
  - other names of the model beside a sign in words: "nonlesional" beside "MRI-negative" is accepted, and so would be a wrong one. "HIV-related" passes for HIV+;
  - whether a name with a sign is asked for or left out. An exclusion of ER+ in answer to "ER+ breast cancer" is not refused, and only `change` shows it.
- **Short names that a model calls words.** The instruction asks it to leave out "Mg" for magnesium, but if it writes the name as a word, every paper with a dose in mg is found. Only words that are too common to look for, such as "as", are refused by the database.
- **Only common animals are known:** mice, rats, other rodents, hamsters, ferrets, pigs, sheep, dogs, rabbits, monkeys and other primates, and zebrafish. Cats, horses or cattle can be left out by their names, with the loss of human studies that §6 describes. And "children growing up without dogs" is taken for a wish to leave out dogs.
- **Wishes about animals and presets, and words such as "only", are recognized in English.** In other languages only the instruction covers them, and the check of the model's own exclusions (§6). In any language, a forgotten animal goes unnoticed if another animal is in the search already.
- **A rotation of the server's key** makes a repeated request id a `request_conflict`. Nothing is sent or charged.
- **Two rare races.** If the database's answer to a claim is lost while the same request is being worked on elsewhere, the unit goes back although an answer arrives. If a claim reaches the database only after the service has given up on it, it takes a unit for nothing and holds the account for up to 180 seconds.

## 14. Tests, and how to repeat them

| What | How |
|---|---|
| Contract, replay, signs, proposals, routing, handler, provider payloads, browser module | `npx vitest run supabase/functions/ask-paperlume supabase/functions/_shared/askPaperLume src/lib/askPaperLume` |
| Their types | `npm run typecheck:suggest-tests` |
| The table and its two functions (suite 042), grants, account deletion, the upgrade of a database in use, and the service on a real database | `npm run test:db:local` |
| Only the service on a running local stack, in about 10 seconds | `node scripts/ask-paperlume/check-service.mjs` (`--write` renews `examples.json`) |

`check-service.mjs` runs the real handler against the local database, with a written answer in place of the provider and a lock on every address except this computer. It starts several processes at once for the duplicate and crash cases.

## 15. Rollout and rollback

Order: apply the migration ([deployment.md](deployment.md) §6.29), deploy the function (§7j), check it as the owner, then the panel, and testers last. Each step needs its own authorization. Nothing in the app calls the function, so neither step changes anything for users.

**Before anybody uses it:**

- The owner decides the two charging rules of §8.
- **The owner decides about Google's unpaid tier** (§4). Either the pilot runs on a paid tier, or the panel tells every user, before the first message to Google, that Google may use messages to improve its products and that people may read them, and nobody in the EEA, Switzerland or the UK is enrolled.
- The Privacy Policy describes the assistant ([privacy-data-flow-audit.md](privacy-data-flow-audit.md) §41).
- `GEMINI_MODEL` names a model that the catalog lists as enabled (§5).
- A first real message shows that a model follows the instruction.

To withdraw: remove the panel if there is one, then delete the function. The table can stay: it empties itself only while messages are sent, so delete its rows, or drop it and its two functions with a new migration. That has to come before a withdrawal of the search ([deployment.md](deployment.md) §6.28), because `claim_assistant_request()` asks `can_use_assistant_pilot()`.
