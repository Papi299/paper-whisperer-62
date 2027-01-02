/**
 * The Ask PaperLume service against the real local database
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C).
 *
 *   node scripts/ask-paperlume/check-service.mjs [--write]
 *
 * It runs the handler of `ask-paperlume` with a written answer in place of the model:
 *
 *  1. A conversation, and one example of every other kind of answer. They have to equal
 *     `src/lib/askPaperLume/__fixtures__/examples.json`; `--write` writes that file.
 *  2. Who may use the service, and that a refused account costs nothing.
 *  3. Several processes at once: one model call and one unit for one request.
 *  4. A process that dies after its message was sent, and calls to the database that arrive
 *     late or whose answer is lost (001C1). Their order is controlled, not left to chance.
 *  5. What the database keeps, and what it does not.
 *
 * Needs a running local Supabase stack with every migration, and Node 22.18 or later.
 * `node scripts/e2e-local.mjs db-tests` runs it, and so does CI. The accounts and papers
 * it makes are synthetic and are deleted at the end, or by the next run if this one is
 * interrupted. It prints no key and no token.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readAskResponse } from "../../src/lib/askPaperLume/response.ts";
import { ASK_VERSION } from "../../supabase/functions/_shared/askPaperLume/contract.ts";
import { begin, createSession, messageRequest, receive, runRequest } from "../../src/lib/askPaperLume/session.ts";
import { jsonLiteral, literal, localDatabase } from "../library-search/local-database.mjs";
import { envelope } from "../../supabase/functions/ask-paperlume/__tests__/support.ts";
import { answerLost, askInstance, cutOff, localFetch, onItsWay } from "./instance.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLES = path.resolve(HERE, "../../src/lib/askPaperLume/__fixtures__/examples.json");
const say = (line) => process.stdout.write(`[ask-paperlume] ${line}\n`);
const id = (kind, n) => `a5c00000-0000-4000-8000-00000000${kind}${String(n).padStart(2, "0")}`;

// ── The local stack ────────────────────────────────────────────────────────

/** From the caller, in memory, or from the CLI. */
function localStack() {
  const { ASK_LOCAL_API: api, ASK_LOCAL_PUBLISHABLE_KEY: publishableKey, ASK_LOCAL_SECRET_KEY: secretKey } = process.env;
  if (api && publishableKey && secretKey) return { api, publishableKey, secretKey };
  const { status, stdout } = spawnSync("supabase", ["status", "-o", "json"], { encoding: "utf-8" });
  assert.equal(status, 0, "the local Supabase stack is not running");
  const known = JSON.parse(stdout);
  return { api: known.API_URL, publishableKey: known.PUBLISHABLE_KEY ?? known.ANON_KEY, secretKey: known.SECRET_KEY ?? known.SERVICE_ROLE_KEY };
}
const local = localStack();
const { run: psql } = localDatabase();
const value = (sql) => psql(sql).lines[0];

const NAMES = ["owner", "tester", "second", "manager", "stranger"];
const emailOf = (name) => `ask-${name}@paperlume.test`;

async function signUp(name) {
  const password = crypto.randomUUID();
  const response = await localFetch(`${local.api}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: local.publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: emailOf(name), password }),
  });
  const { access_token: token, user } = await response.json();
  assert.ok(token && user, `no local session for ${name} (${response.status})`);
  return { userId: user.id, token };
}

// ── A small library ────────────────────────────────────────────────────────

const RCT = ["Randomized Controlled Trial"];
const PAPERS = [
  ["Semaglutide and appetite in adults with obesity", "Adults were randomly assigned to semaglutide or placebo. Appetite was rated each week.", 2021, "Appetite", ["Larsen I", "Okafor C"], ["Adult", "Appetite", "Humans"], RCT],
  ["Appetite after semaglutide: a crossover trial", "Hunger and appetite were measured after semaglutide and after placebo.", 2023, "Obesity", ["Meyer T"], ["Adult", "Humans"], RCT],
  ["Semaglutide lowers food intake in obese mice", "Appetite was estimated from food intake in mice given semaglutide.", 2022, "Synthetic Physiology", ["Ito K"], ["Animals", "Mice"], ["Journal Article"]],
  ["Oral semaglutide, appetite and energy intake", "A trial of oral semaglutide in 40 adults, with appetite as the outcome.", 2019, "Obesity", ["Larsen I"], ["Adult", "Humans"], RCT],
  ["Appetite and weight with semaglutide in routine care", "People treated with semaglutide reported their appetite over a year.", 2022, "Appetite", ["Novak P", "Silva R"], ["Adult", "Humans"], ["Observational Study"]],
  ["Semaglutide and appetite: what patients report", "Interviews about appetite during semaglutide treatment.", null, null, ["Adeyemi F"], null, null],
  ["Semaglutide for weight loss: a review of its effect on appetite", "This review sums up what is known about semaglutide and appetite.", 2021, "Synthetic Reviews", ["Novak P"], ["Humans"], ["Review"]],
  ["Two doses of semaglutide and appetite", "A randomized comparison of two doses of semaglutide. Appetite was a secondary outcome.", 2022, "Appetite", ["Berg A"], null, ["Journal Article"]],
  ["Letrozole in ER+ breast cancer", "Women with ER+ tumours received letrozole.", 2020, "Synthetic Oncology", ["Smith A"], ["Adult", "Female", "Humans"], RCT],
  ["Chemotherapy in ER- breast cancer", "Women with ER- tumours received chemotherapy.", 2021, "Synthetic Oncology", ["Smith A", "Berg A"], ["Adult", "Female", "Humans"], RCT],
];
const PROJECT = id("b0", 1);

function prepare({ owner, tester, second, manager }) {
  const rows = PAPERS.map(([title, abstract, year, journal, authors, mesh, types], n) =>
    `(${literal(id("a0", n + 1))}, ${literal(tester.userId)}, ${literal(title)}, ${literal(abstract)}, ${year ?? "NULL"}, ${journal ? literal(journal) : "NULL"}, ${jsonLiteral(authors)}, ${jsonLiteral(mesh)}, ${jsonLiteral(types)})`);
  psql(`BEGIN;
    INSERT INTO public.internal_user_access (user_id, role, ai_quota_exempt) VALUES (${literal(owner.userId)}, 'owner', true), (${literal(manager.userId)}, 'manager', true);
    INSERT INTO public.assistant_pilot_members (user_id) VALUES (${literal(tester.userId)}), (${literal(second.userId)});
    UPDATE public.user_entitlements SET ai_model_selection_enabled = true WHERE user_id IN (${literal(owner.userId)}, ${literal(manager.userId)});
    UPDATE public.user_entitlements SET ai_monthly_quota = 0, ai_lifetime_quota = 40 WHERE user_id IN (${literal(tester.userId)}, ${literal(second.userId)});
    INSERT INTO public.papers (id, user_id, title, abstract, year, journal, authors, mesh_terms, raw_publication_types) VALUES ${rows.join(",\n")};
    INSERT INTO public.projects (id, user_id, name) VALUES (${literal(PROJECT)}, ${literal(tester.userId)}, 'Obesity review');
    INSERT INTO public.paper_projects (paper_id, project_id) SELECT id, ${literal(PROJECT)} FROM public.papers WHERE user_id = ${literal(tester.userId)} AND title LIKE '%obes%';
    COMMIT;`);
}
const used = ({ userId }) => Number(value(`SELECT coalesce(sum(used), 0) FROM public.usage_counters WHERE user_id = ${literal(userId)};`));

// ── 1. The examples ────────────────────────────────────────────────────────

const term = (text, relation = "literal", match = "words") => ({ text, match, relation });
const topic = (...terms) => ({ role: "require", terms });
const [CLAIM, START, SETTLE] = ["claim_assistant_request", "start_assistant_request", "settle_assistant_request"];
const DEFAULT = { model: null, reasoning: null };

async function makeExamples({ owner, tester, second, manager }) {
  const examples = [];
  let next = 0;
  /** Send one request and keep it as an example. */
  const example = async (name, about, request, { by = "tester", reply = null, ...options } = {}) => {
    const { token } = { owner, tester, second, manager }[by];
    const { status, body, sent } = await askInstance(local, { token, request, reply, ...options });
    assert.equal(sent.length, reply === null ? 0 : 1, `${name}: ${sent.length} model calls`);
    assert.ok(readAskResponse(request, structuredClone(body)).ok, `${name}: the browser would not read this answer`);
    examples.push({ name, about, account: by, model_answer: reply, request, status, response: body });
    return body;
  };
  const options = (selection = DEFAULT) => ({ version: ASK_VERSION, action: "options", selection });
  const { confirmation } = await example("options-tester", "What an ordinary tester may use: the default model. The panel shows this disclosure before the first message.", options());
  const ask = (session, text, changes = {}) => ({ ...messageRequest(session, { requestId: id("c0", (next += 1)), text, selection: DEFAULT, confirmation }), ...changes });

  // The conversation, kept the way the browser keeps it.
  let session = createSession();
  const take = (name, key, request, body) => {
    const received = receive(begin(session, key, request), key, body);
    assert.ok(received.taken, `${name}: ${received.reason}`);
    session = received.session;
    return body;
  };
  const talk = async (name, about, text, reply) => {
    const request = ask(session, text);
    return take(name, request.request_id, request, await example(name, about, request, { reply }));
  };
  const again = async (name, about, change) => {
    const request = runRequest(session, change);
    return take(name, name, request, await example(name, about, request));
  };
  await talk("first-search", "A first message becomes a search.", "Find papers about semaglutide and appetite.", { add_concepts: [topic(term("semaglutide")), topic(term("appetite"), term("hunger", "synonym"))] });
  assert.equal(session.last.answer.total, 8);
  await talk("refinement", "A follow-up narrows the same search. The notes say what was left out and why.", "Only randomized trials published since 2020.", {
    set_years: [{ from: 2020, to: null }],
    set_study_design: [{ designs: ["randomized_controlled_trial"], include_unconfirmed: false }],
  });
  assert.equal(session.last.answer.total, 2);
  await talk("scope-unclear", "The message is about the years, and the model also took a topic out. Nothing was searched, and the unit went back. The panel shows what would go.", "Only since 2022.", { remove_concepts: ["c3"], set_years: [{ from: 2022, to: null }] });
  const { proposal } = await talk("unsupported", "The search has no filter for species. Nothing changed, and the proposal waits for the user's consent.", "Exclude animal studies.", { unsupported: [{ kind: "other", words: "Exclude animal studies" }] });
  assert.equal(session.steps.length, 2);
  await talk("preset-question", "A question about presets needs no model. The browser answers it with explainAsPreset.", "Can I save this as a preset?", null);
  await again("without-the-unsupported-part", "The user agrees to search without it. It stays visible as not applied. Free.", { add: [proposal] });
  await again("next-page", "Another page of the same search. Free.", { limit: 1, offset: 1 });
  await again("filter", "A Project picked in PaperLume. No model is told which one. Free.", { add: [{ kind: "set_filter", limit: { kind: "projects", include: [PROJECT], match: "any", exclude: [] } }] });
  await again("undo", "Back to the second search, as a new revision. Free.", { add: [{ kind: "restore", revision: 2 }] });
  await talk("zero", "A search that finds nothing is an answer. It counts.", "Only those by Okafor from 2022 on.", { set_years: [{ from: 2022, to: null }], set_authors: [{ names: ["Okafor"] }] });
  assert.equal(session.last.answer.total, 0);

  const fresh = createSession();
  await example("sign-unclear", "A sign with a blank before it could be punctuation. The user picks a reading, and that becomes the message. Free.", ask(fresh, "ER + breast cancer"));
  await example("sign-kept", "The reading with the sign finds ER+ and not ER-.", ask(fresh, "ER+ breast cancer"), { reply: { add_concepts: [topic(term("ER+")), topic(term("breast cancer"))] } });
  await example("dash-behind-a-name", "A dash behind an author's initial is no sign, so there is one reading.", ask(fresh, "papers by Smith A -"));
  const refused = await example("sign-lost", "The model dropped the sign. Nothing was searched, and the unit went back. The panel shows the change it proposed.", ask(fresh, "ER+ breast cancer"), { reply: { add_concepts: [topic(term("ER")), topic(term("breast cancer"))] } });
  await example("sign-lost-agreed", "The user saw that change and wants it all the same. Free.", runRequest(fresh, { add: [refused.proposal] }));
  await example("direction-unclear", "The model searches for what the message leaves out. Nothing was searched, and the unit went back. The panel shows which terms papers would have to have.", ask(fresh, "Exclude ER+ breast cancer"), { reply: { add_concepts: [topic(term("ER+")), topic(term("breast cancer"))] } });
  await example("term-unclear", "The model wrote a sign that can be read in two ways. Nothing was searched, the unit went back, and there is nothing to agree to: the term has to be written again.", ask(fresh, "Find studies about breast cancer"), { reply: { add_concepts: [topic(term("ER + breast cancer"))] } });
  const minus = ["HER2-", ...Array.from({ length: 8 }, (_, n) => `CD${n + 1}-`)];
  await example("too-many-minus-names", "More names with a number and a minus than one search may have. All of them are named, so that the user can drop some. Free.", ask(fresh, `Tumours that are ${minus.join(", ")}`));
  await example("clarification", "The model asks which Project is meant. The panel lets the user pick it, and then runs the proposal and the filter together.", ask(fresh, "Semaglutide papers in my obesity project"), {
    reply: { add_concepts: [topic(term("semaglutide"))], questions: [{ kind: "projects", words: "Which Project do you mean?" }] },
  });
  await example("confirmation-needed", "The user has not confirmed what is sent, or it has changed since. Nothing was sent.", ask(fresh, "Sleep and appetite", { confirmation: null }));
  await example("stale-revision", "The message was written against an older search.", { ...ask(fresh, "since 2020"), base_revision: 1 });
  await example("model-failed", "The model gave no usable answer. The unit went back.", ask(fresh, "Sleep and appetite"), { reply: "Here is your search." });
  const timedOut = (resource, init) => (String(resource).endsWith("/rpc/search_library_structured") ? Response.json({ code: "57014", message: "canceling statement due to statement timeout" }, { status: 500 }) : localFetch(resource, init));
  await example("search-timed-out", "The proposal was sound, but the search did not end in time. The unit went back, and the proposal can be run again without a model.", ask(fresh, "Sleep and appetite"), { reply: { add_concepts: [topic(term("sleep"))] }, databaseFetch: timedOut });
  const deleted = { kind: "set_filter", limit: { kind: "tags", include: [id("d0", 1)], match: "any", exclude: [] } };
  await example("filter-unavailable", "A Tag that was picked and has been deleted since. The search does not go on without it. Free.", runRequest(fresh, { add: [deleted] }));
  psql(`UPDATE public.usage_counters SET used = 40 WHERE user_id = ${literal(second.userId)};`);
  await example("quota-exceeded", "All units are used. No model is called.", ask(fresh, "Sleep and appetite"), { by: "second" });
  psql(`UPDATE public.usage_counters SET used = 0 WHERE user_id = ${literal(second.userId)};`);
  const repeated = examples.find(({ name }) => name === "first-search").request;
  await example("request-ended", "The same request again. Its answer was not kept, and no model is called.", repeated);
  const cut = ask(fresh, "Sleep and appetite");
  await example("charge-unknown", "The database could not be heard, neither when the unit was used nor afterwards. No model was called. The panel keeps the request and sends the very same one again later, which tells how it ended.", cut, { by: "second", databaseFetch: answerLost(START), settlementFetch: cutOff(SETTLE) });
  psql(`DELETE FROM public.assistant_requests WHERE request_id = ${literal(cut.request_id)}; UPDATE public.usage_counters SET used = 0 WHERE user_id = ${literal(second.userId)};`);
  await example("not-enabled", "An account that is not in the pilot, a manager for example.", options(), { by: "manager" });
  await example("options-owner", "An account that may choose a model.", options(), { by: "owner" });
  await example("options-chosen", "The disclosure for a chosen model and level.", options({ model: "anthropic/claude-opus-5-6", reasoning: "high" }), { by: "owner" });
  await example("choice-refused", "An account that may not choose a model asks for one. The panel falls back to the default and says so.", options({ model: "anthropic/claude-opus-5-6", reasoning: "high" }));
  await example("part-missing", "The model took other years and left out one of two things. Nothing was searched, and the unit went back. The panel shows the change, and beside it what the message asks for and the change does not do.", ask(fresh, "Semaglutide since 2020, no reviews or case reports"), {
    reply: { add_concepts: [topic(term("semaglutide")), { role: "exclude", terms: [term("reviews")] }], set_years: [{ from: 2015, to: 2018 }] },
  });
  return examples;
}

// ── 3. and 4. Several processes, and calls that fail ───────────────────────

/** One request in a process of its own. */
function inProcess(job) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(HERE, "instance.mjs")], { stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve(code === 0 ? JSON.parse(out) : { code }));
    child.stdin.end(JSON.stringify({ local, startAt: 0, reply: { add_concepts: [topic(term("semaglutide"))] }, ...job }));
  });
}
const outcomes = (answers) => answers.map(({ body }) => body.outcome ?? body.error).sort();

async function checkProcesses(tester, second, confirmation) {
  const message = (text) => messageRequest(createSession(), { requestId: crypto.randomUUID(), text, selection: DEFAULT, confirmation });
  const calls = (answers) => answers.reduce((sum, { sent }) => sum + sent, 0);
  const COUNT = 6;
  /** Everybody starts at one moment, late enough for the slowest process to be ready. */
  const together = (jobs) => {
    const startAt = Date.now() + 2_500;
    return Promise.all(jobs.map((job) => inProcess({ token: tester.token, startAt, ...job })));
  };

  const before = used(tester);
  const same = message("semaglutide");
  const first = await together([...Array.from({ length: COUNT }, () => ({ request: same })), { token: second.token, request: same }]);
  const others = first.slice(0, COUNT);
  assert.deepEqual([calls(others), others.filter(({ body }) => body.outcome === "answered").length, used(tester) - before], [1, 1, 1]);
  assert.ok(others.every(({ body }) => ["answered", "request_in_progress", "request_ended"].includes(body.outcome ?? body.error)), outcomes(others).join());
  assert.deepEqual([first[COUNT].body.outcome, used(second)], ["answered", 1]);
  say(`${COUNT} processes with one request: one model call and one unit. The same id of another account was a request of its own.`);

  const different = await together(Array.from({ length: COUNT }, (_, n) => ({ request: message(`semaglutide ${n}`) })));
  const answered = different.filter(({ body }) => body.outcome === "answered").length;
  // A process that starts late may find the first message done, and then it is next.
  assert.ok(answered >= 1 && different.every(({ body }) => ["answered", "another_request_running"].includes(body.outcome ?? body.error)), outcomes(different).join());
  assert.deepEqual([calls(different), used(tester) - before], [answered, 1 + answered]);
  say(`${COUNT} processes with a request each: ${answered} answered, ${COUNT - answered} told to wait, one unit for each answer.`);

  const lost = message("semaglutide and nausea");
  const dead = await inProcess({ token: tester.token, request: lost, dies: true });
  assert.equal(dead.code, 9);
  const blocked = await inProcess({ token: tester.token, request: message("semaglutide") });
  assert.equal(blocked.body.error, "another_request_running");
  assert.ok(blocked.body.retry_after_seconds > 0 && blocked.body.retry_after_seconds <= 180);
  psql(`UPDATE public.assistant_requests SET claimed_at = claimed_at - interval '5 minutes', lease_until = lease_until - interval '5 minutes' WHERE status = 'started' AND user_id = ${literal(tester.userId)};`);
  const after = await inProcess({ token: tester.token, request: message("semaglutide") });
  const repeated = await inProcess({ token: tester.token, request: lost });
  assert.deepEqual([after.body.outcome, repeated.body.error, repeated.body.ended, repeated.sent, used(tester) - before], ["answered", "request_ended", "interrupted", 0, 3 + answered]);
  say("a process that died after sending its message kept its unit, held the account for the lease and was not repeated.");

  psql(`UPDATE public.user_entitlements SET ai_lifetime_quota = ${used(second)} WHERE user_id = ${literal(second.userId)};`);
  const waiting = message("semaglutide");
  const empty = await inProcess({ token: second.token, request: waiting });
  assert.deepEqual([empty.status, empty.body.error, empty.body.details?.remaining, empty.sent, used(second)], [402, "quota_exceeded", 0, 0, 1]);
  // The refusal leaves nothing behind: the same request can be sent again once there is a unit.
  psql(`UPDATE public.user_entitlements SET ai_lifetime_quota = ai_lifetime_quota + 1 WHERE user_id = ${literal(second.userId)};`);
  const allowed = await inProcess({ token: second.token, request: waiting });
  assert.deepEqual([allowed.body.outcome, allowed.sent, used(second)], ["answered", 1, 2]);
  say("an account without units left was refused before a model was called, and its request could be sent again once it had one.");
}

/**
 * Calls that are lost or late. Each case says what the user is told, how many models were
 * called, what the request came to and what it cost in the end. After each of them the
 * account must be able to send its next message.
 */
async function checkLostCalls(tester, confirmation) {
  const reply = { add_concepts: [topic(term("semaglutide"))] };
  const owner = `user_id = ${literal(tester.userId)}`;
  psql(`UPDATE public.user_entitlements SET ai_lifetime_quota = 100 WHERE ${owner};`);
  const message = (text = "semaglutide", requestId = crypto.randomUUID()) => messageRequest(createSession(), { requestId, text, selection: DEFAULT, confirmation });
  const send = (request, options = {}) => askInstance(local, { token: tester.token, request, ...options });
  const told = ({ body, sent }) => [body.outcome ?? body.error, body.charge, sent.length];
  const stateOf = ({ request_id }) => value(`SELECT concat(status, CASE WHEN unit_returned THEN ', unit returned' END) FROM public.assistant_requests WHERE ${owner} AND request_id = ${literal(request_id)};`) ?? "none";
  const afterTheLease = () => psql(`UPDATE public.assistant_requests SET claimed_at = claimed_at - interval '5 minutes', lease_until = lease_until - interval '5 minutes' WHERE ${owner} AND status IN ('reserved', 'started');`);

  /** A message whose model answers when it is told to. */
  const slowly = (request) => {
    const [arrived, released] = [Promise.withResolvers(), Promise.withResolvers()];
    const fetchImpl = async (url) => {
      arrived.resolve();
      await released.promise;
      return envelope(url, JSON.stringify(reply));
    };
    let calls = 0;
    const counted = (...args) => ((calls += 1), fetchImpl(...args));
    const answer = send(request, { changes: { fetchImpl: counted } });
    // If it ends before it gets to its model, the case must fail and not wait for ever.
    return { atItsModel: Promise.race([arrived.promise, answer.then(() => Promise.reject(new Error("no model was called")))]), release: async () => (released.resolve(), { ...(await answer), sent: Array(calls) }) };
  };

  let count = 0;
  const check = async (name, { state, units }, work) => {
    const before = used(tester);
    const request = message();
    await work(request);
    const next = await send(message("semaglutide and sleep"), { reply });
    assert.deepEqual([name, ...told(next)], [name, "answered", "counted", 1]);
    assert.deepEqual([name, stateOf(request), used(tester) - before - 1], [name, state, units]);
    count += 1;
  };
  const expect = (answer, ...expected) => assert.deepEqual(told(answer), expected);

  // Another instance has the request, and the answer to the second one's claim is lost.
  for (const [what, second, error] of [
    ["the same request", (request) => request, "request_in_progress"],
    ["another message under the same id", ({ request_id }) => message("sleep", request_id), "request_conflict"],
  ]) {
    await check(`${what} beside one at its model`, { state: "answered", units: 1 }, async (request) => {
      const first = slowly(request);
      await first.atItsModel;
      expect(await send(second(request), { databaseFetch: answerLost(CLAIM) }), error, "none", 0);
      assert.equal(stateOf(request), "started");
      expect(await send(message()), "another_request_running", "none", 0);
      expect(await first.release(), "answered", "counted", 1);
    });
  }

  await check("a claim that arrives after it was given up", { state: "cancelled", units: 0 }, async (request) => {
    const late = onItsWay(CLAIM);
    expect(await send(request, { databaseFetch: late.fetch }), "temporarily_unavailable", "none", 0);
    assert.equal(stateOf(request), "cancelled");
    assert.deepEqual((await late.deliver()).map(([{ outcome }]) => outcome), ["cancelled"]);
  });
  await check("a claim whose answer is lost", { state: "cancelled", units: 0 }, async (request) => {
    expect(await send(request, { databaseFetch: answerLost(CLAIM) }), "temporarily_unavailable", "none", 0);
    assert.equal(stateOf(request), "cancelled");
    // It never went to a model, and its id is used up.
    const again = await send(request);
    assert.deepEqual([...told(again), again.body.ended, again.body.ended_charge], ["request_ended", "none", 0, "cancelled", "none"]);
  });
  await check("a claim whose answer is lost, when it cannot be taken back either", { state: "cancelled", units: 0 }, async (request) => {
    expect(await send(request, { databaseFetch: answerLost(CLAIM), settlementFetch: cutOff(SETTLE) }), "temporarily_unavailable", "none", 0);
    assert.equal(stateOf(request), "reserved");
    const held = await send(message());
    expect(held, "another_request_running", "none", 0);
    assert.ok(held.body.retry_after_seconds > 0 && held.body.retry_after_seconds <= 30);
    afterTheLease();
  });

  await check("a start that arrives after it was given up", { state: "cancelled", units: 0 }, async (request) => {
    const late = onItsWay(START);
    expect(await send(request, { databaseFetch: late.fetch }), "temporarily_unavailable", "none", 0);
    assert.deepEqual((await late.deliver()).map(([{ outcome }]) => outcome), ["not_reserved"]);
  });
  await check("a start whose answer is lost", { state: "unanswered, unit returned", units: 0 }, async (request) => {
    expect(await send(request, { databaseFetch: answerLost(START) }), "temporarily_unavailable", "returned", 0);
  });
  await check("a start whose answer is lost, when it cannot be taken back either", { state: "interrupted", units: 1 }, async (request) => {
    expect(await send(request, { databaseFetch: answerLost(START), settlementFetch: cutOff(SETTLE) }), "temporarily_unavailable", "unknown", 0);
    // The same request tells how it stands, and in the end how it ended.
    const soon = await send(request);
    expect(soon, "request_in_progress", "none", 0);
    assert.ok(soon.body.retry_after_seconds > 0 && soon.body.retry_after_seconds <= 180);
    expect(await send(message()), "another_request_running", "none", 0);
    afterTheLease();
    const later = await send(request);
    assert.deepEqual([...told(later), later.body.ended, later.body.ended_charge], ["request_ended", "none", 0, "interrupted", "counted"]);
  });

  // Behind the model call.
  await check("an end whose answer is lost is sent again and changes nothing twice", { state: "unanswered, unit returned", units: 0 }, async (request) => {
    expect(await send(request, { reply: "Here is your search.", settlementFetch: answerLost(SETTLE) }), "model_failed", "returned", 1);
  });
  await check("the same for an answer", { state: "answered", units: 1 }, async (request) => {
    expect(await send(request, { reply, settlementFetch: answerLost(SETTLE) }), "answered", "counted", 1);
  });
  await check("an answer that cannot be recorded", { state: "interrupted", units: 1 }, async (request) => {
    expect(await send(request, { reply, settlementFetch: cutOff(SETTLE) }), "answered", "counted", 1);
    afterTheLease();
  });
  await check("a failure of the model that cannot be recorded", { state: "interrupted", units: 1 }, async (request) => {
    expect(await send(request, { reply: "Here is your search.", settlementFetch: cutOff(SETTLE) }), "model_failed", "unknown", 1);
    afterTheLease();
    const later = await send(request);
    assert.deepEqual([later.body.error, later.body.ended, later.body.ended_charge, later.sent.length], ["request_ended", "interrupted", "counted", 0]);
  });
  await check("a lease that runs out while the model still works", { state: "answered", units: 2 }, async (request) => {
    const first = slowly(request);
    await first.atItsModel;
    afterTheLease();
    expect(await send(message(), { reply }), "answered", "counted", 1);
    assert.equal(stateOf(request), "interrupted");
    expect(await send(request), "request_ended", "none", 0);
    // It was not dead after all. Only its own attempt may say so, and nobody pays twice.
    expect(await first.release(), "answered", "counted", 1);
  });
  say(`${count} cases of lost and late calls: no second model call, no unit for a message that was not sent unless its end could not be recorded either, and the next message always got through.`);
}

// ── 2. and 5. Access, and what is kept ─────────────────────────────────────

async function checkAccess({ owner, tester, manager, stranger }, confirmation) {
  const request = () => messageRequest(createSession(), { requestId: crypto.randomUUID(), text: "semaglutide", selection: DEFAULT, confirmation });
  const refused = async (who, name) => {
    for (const body of [{ version: ASK_VERSION, action: "options", selection: DEFAULT }, request(), runRequest(createSession())]) {
      const answer = await askInstance(local, { token: who.token, request: body });
      assert.deepEqual([name, answer.status, answer.body.error, answer.sent.length], [name, 403, "not_enabled", 0]);
    }
    assert.equal(used(who), name === "a revoked tester" ? used(tester) : 0);
  };
  await refused(manager, "a manager");
  await refused(stranger, "another account");
  psql(`DELETE FROM public.assistant_pilot_members WHERE user_id = ${literal(tester.userId)};`);
  await refused(tester, "a revoked tester");
  psql(`INSERT INTO public.assistant_pilot_members (user_id) VALUES (${literal(tester.userId)});`);
  assert.equal((await askInstance(local, { token: `${tester.token}x`, request: request() })).status, 401);
  // The owner has no quota, and still leaves a trace of use.
  const own = await askInstance(local, { token: owner.token, request: request(), reply: { add_concepts: [topic(term("semaglutide"))] } });
  assert.deepEqual([own.body.outcome, own.body.answer.total, used(owner)], ["answered", 0, 1]);
  say("a manager, another account and a revoked tester were refused; the owner searched their own library and found none of the tester's papers.");
}

function checkRecords({ owner, tester, second }) {
  const accounts = [owner, tester, second].map(({ userId }) => literal(userId)).join(", ");
  const columns = value("SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'assistant_requests';");
  assert.equal(columns, "user_id,request_id,attempt_id,fingerprint,status,unit_returned,claimed_at,lease_until,settled_at,expires_at");
  const rows = psql(`SELECT to_jsonb(r)::text FROM public.assistant_requests r WHERE user_id IN (${accounts});`).lines;
  const events = psql(`SELECT to_jsonb(e)::text FROM public.ai_provider_usage_events e WHERE user_id IN (${accounts});`).lines;
  assert.ok(rows.length > 0 && events.length > 0);
  for (const line of [...rows, ...events]) assert.doesNotMatch(line, /semaglutide|appetite|breast|Okafor|Smith|Obesity/i);
  assert.ok(events.every((line) => JSON.parse(line).operation === "ask"));
  // Every unit belongs to a request that was answered or interrupted, and nothing is left open.
  const counted = Number(value(`SELECT count(*) FROM public.assistant_requests WHERE user_id = ${literal(tester.userId)} AND status IN ('answered', 'interrupted');`));
  const open = Number(value(`SELECT count(*) FROM public.assistant_requests WHERE user_id IN (${accounts}) AND status IN ('reserved', 'started');`));
  assert.deepEqual([counted, open], [used(tester), 0]);
  say(`${rows.length} request rows and ${events.length} usage rows hold no word of a message, a proposal or a paper, and the units match the requests.`);
}

// ── The run ────────────────────────────────────────────────────────────────

// Everything a run makes belongs to its accounts, and goes with them.
psql(`DELETE FROM auth.users WHERE email IN (${NAMES.map((name) => literal(emailOf(name))).join(", ")});`);
const accounts = {};
try {
  for (const name of NAMES) accounts[name] = await signUp(name);
  prepare(accounts);
  const examples = await makeExamples(accounts);
  const text = `${JSON.stringify({ about: "Synthetic. Written by scripts/ask-paperlume/check-service.mjs --write, which runs the service against a local database.", examples }, null, 2)}\n`;
  if (process.argv.includes("--write")) {
    mkdirSync(path.dirname(EXAMPLES), { recursive: true });
    writeFileSync(EXAMPLES, text);
    say(`${examples.length} examples written.`);
  } else {
    assert.deepEqual(JSON.parse(text), JSON.parse(readFileSync(EXAMPLES, "utf-8")), "the service no longer gives the answers in examples.json");
    say(`${examples.length} examples: the service and the database give exactly the answers in examples.json.`);
  }
  const { confirmation } = examples[0].response;
  await checkAccess(accounts, confirmation);
  await checkProcesses(accounts.tester, accounts.second, confirmation);
  await checkLostCalls(accounts.tester, confirmation);
  checkRecords(accounts);
  say("all checks passed.");
} finally {
  const ids = Object.values(accounts).map(({ userId }) => literal(userId));
  if (ids.length > 0) psql(`DELETE FROM auth.users WHERE id IN (${ids.join(", ")});`);
}
