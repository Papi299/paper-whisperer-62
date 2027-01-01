/** The recorded examples, taken in by the browser's side of the conversation. */
import { describe, expect, it, vi } from "vitest";
import type { PresetPayload } from "@/hooks/useFilterPresets";
import { begin, createSession, explainAsPreset, messageRequest, readAskRequest, receive, runRequest, type AskMessageRequest, type AskOutcome, type AskResponse, type AskRunRequest, type AskSession } from "@/lib/askPaperLume";
import { modelContext } from "@/lib/librarySearch";
import file from "../__fixtures__/examples.json";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

interface Example {
  readonly name: string;
  readonly request: AskMessageRequest | AskRunRequest;
  readonly status: number;
  readonly response: AskResponse;
}
const examples = file.examples as unknown as readonly Example[];
const named = (name: string) => examples.find((example) => example.name === name) as Example;

/** The conversation from its first message on, as the examples continue each other. */
const TALK = ["first-search", "refinement", "scope-unclear", "unsupported", "preset-question", "without-the-unsupported-part", "next-page", "filter", "undo", "zero"];
function talk(until: string): AskSession {
  return TALK.slice(0, TALK.indexOf(until) + 1).reduce((session, name) => {
    const { request, response } = named(name);
    const key = request.action === "ask" ? request.request_id : name;
    const { session: next, taken } = receive(begin(session, key, request), key, response);
    expect([name, taken]).toEqual([name, true]);
    return next;
  }, createSession());
}

describe("the recorded examples in the browser", () => {
  it("show every kind of outcome", () => {
    const seen = examples.flatMap(({ response }) => ("outcome" in response ? [response.outcome] : []));
    const all: Record<AskOutcome["outcome"], true> = { options: true, answered: true, clarification: true, unsupported: true, sign_unclear: true, preset_question: true, not_searched: true, ran: true, not_run: true };
    expect([...new Set(seen)].sort()).toEqual(Object.keys(all).sort());
  });

  it("are requests that the contract reads", () => {
    for (const { name, request } of examples) expect([name, readAskRequest(request)]).toEqual([name, { ok: true, request }]);
  });

  it.each(TALK)("continue the conversation: %s", (name) => {
    const { request, response } = named(name);
    const before = name === TALK[0] ? createSession() : talk(TALK[TALK.indexOf(name) - 1]);
    // The session writes the request that was recorded.
    if (request.action === "ask") expect(messageRequest(before, { requestId: request.request_id, text: request.message, selection: request.selection, confirmation: request.confirmation })).toEqual(request);
    else expect(runRequest(before, { add: request.steps.slice(before.steps.length), ...request.page })).toEqual(request);
    const after = talk(name);
    const changed = "outcome" in response && (response.outcome === "answered" || response.outcome === "ran");
    expect(after.last?.answer).toEqual(changed ? response.answer : before.last?.answer);
    if (changed) expect(modelContext(after.state)).toEqual(response.search);
    else expect(after).toEqual(before);
  });

  it("answer the question about presets without a change", () => {
    const session = talk("without-the-unsupported-part");
    const saved: PresetPayload = { version: 3, searchQuery: "semaglutide", yearFrom: "2020", yearTo: "", studyType: "all", notesPresence: "all", selectedKeywords: [], selectedProjectIds: [], selectedTagIds: [], projectMatchMode: "any", tagMatchMode: "any" };
    const { projection, relevant } = explainAsPreset(session.state, [{ name: "RCT", types: ["Randomized Controlled Trial"] }], [{ id: "one", name: "Semaglutide since 2020", payload: saved }]);
    expect(projection.payload).toMatchObject({ searchQuery: "semaglutide appetite", yearFrom: "2020", studyType: "RCT" });
    // "hunger" was an alternative, and nothing in a preset says "or". The wish about animals is not kept either.
    expect(projection.criteria.filter(({ fidelity }) => fidelity !== "exact").map(({ source }) => source)).toEqual(expect.arrayContaining(["c3", "study_design"]));
    expect([projection.savable, projection.equivalent]).toEqual([true, false]);
    expect(relevant).toEqual([{ id: "one", name: "Semaglutide since 2020", same_filters: false, shared: ["years"], overlapping: ["text"], different: ["study_type"] }]);
  });
});
