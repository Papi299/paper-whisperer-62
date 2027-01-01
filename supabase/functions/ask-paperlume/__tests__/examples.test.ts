/**
 * The examples of the panel, against the handler. `scripts/ask-paperlume/check-service.mjs`
 * wrote them with a real database. Here the database is a double that gives the recorded
 * papers again, so this suite needs no container: everything else in an answer has to
 * come out as it was recorded.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AskMessageRequest, AskModelOption, AskRequest } from "../../_shared/askPaperLume/contract.ts";
import { account, Backend, nothingFound, Provider, send, type Proposal, type Row } from "./support.ts";

interface Example {
  readonly name: string;
  readonly about: string;
  readonly account: "tester" | "owner" | "manager" | "second";
  readonly model_answer: Proposal | string | null;
  readonly request: AskRequest;
  readonly status: number;
  readonly response: Row;
}
const FILE = "src/lib/askPaperLume/__fixtures__/examples.json";
const { examples } = JSON.parse(readFileSync(FILE, "utf-8")) as { readonly examples: readonly Example[] };
const named = (name: string) => examples.find((example) => example.name === name) as Example;

/** The catalog the owner was offered, as rows. */
const catalog = () =>
  (named("options-owner").response.models as AskModelOption[]).map(({ id, name, provider, automatic, levels }) => ({
    id, provider, provider_model: id.slice(provider.length + 1), display_name: name, enabled: true, selectable: true, reasoning_levels: levels, reasoning_selectable: true, auto_suggest_reasoning_level: automatic,
  }));

describe("the recorded examples", () => {
  const backend = new Backend();
  backend.catalog = catalog();
  backend.add("tester", account(1, { quota: 100 }));
  const second = backend.add("second", account(2, { quota: 40, used: 40 }));
  backend.add("owner", account(3, { role: "owner", canChoose: true, exempt: true }));
  backend.add("manager", account(4, { role: "manager", pilot: false, canChoose: true }));

  // In order: the last one repeats the request of an earlier one.
  it.each(examples.map((example) => [example.name, example] as const))("%s", async (name, { account: who, request, status, response, model_answer: reply }) => {
    const provider = new Provider(...(reply === null ? [] : [reply]));
    backend.answer = (search) => {
      if (name === "filter-unavailable") return { version: 1, status: "unavailable_reference", unavailable: { tags: search.limits.tags?.include } };
      return response.answer ?? nothingFound(search);
    };
    if (name === "search-timed-out") backend.fail("search", { code: "57014" });
    if (name === "charge-unknown") {
      second.used = 0;
      backend.fail("start", "lost");
      backend.fail("settle", "unreachable", "unreachable");
    }
    expect(await send(backend.deps(provider), request, who)).toEqual({ status, body: response });
    expect(provider.sent).toHaveLength(reply === null ? 0 : 1);
  });

  it("were all confirmed by the disclosure they show", () => {
    const { confirmation } = named("options-tester").response;
    const sent = examples.map(({ request }) => request).filter((request): request is AskMessageRequest => request.action === "ask" && request.confirmation !== null);
    expect(sent.length).toBeGreaterThan(10);
    for (const request of sent) expect(request.confirmation).toBe(confirmation);
  });
});
