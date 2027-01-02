import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { ASK_DISCLOSURE_TEXT, ASK_DISCLOSURE_VERSION, ASK_NOT_SENT, ASK_SENT, ASK_VERSION, readAskRequest } from "../contract.ts";

type Json = Record<string, unknown>;

/** One step of each kind. */
const STEPS: Json[] = [
  { kind: "edit", edit: { read: ["when the step is applied"] }, without_unsupported: false },
  { kind: "set_filter", limit: { read: "when the step is applied" } },
  { kind: "clear_filter", filter: "tags" },
  { kind: "restore", revision: 0 },
];
const ID = "0a0b0c0d-1111-4222-8333-444455556666";
const VALID = {
  options: { version: ASK_VERSION, action: "options", selection: { model: null, reasoning: null } },
  ask: {
    version: ASK_VERSION,
    action: "ask",
    request_id: ID,
    message: "Find papers about semaglutide.",
    base_revision: 4,
    steps: STEPS,
    selection: { model: "anthropic/claude-opus-5-6", reasoning: "high" },
    confirmation: "0123456789abcdef".repeat(4),
  },
  run: { version: ASK_VERSION, action: "run", base_revision: 4, steps: STEPS, page: { limit: 25, offset: 0 }, with_ids: false },
} satisfies Record<string, Json>;
type Action = keyof typeof VALID;
const ACTIONS = Object.keys(VALID) as Action[];

const at = (whole: Json, path: string) => path.split(".").filter(Boolean).reduce<Json>((value, key) => value[key] as Json, whole);
/** The valid request with one place changed. A path is written `steps.0.kind`; `undefined` removes the field. */
function changed(action: Action, path: string, value: unknown): Json {
  const whole = structuredClone<Json>(VALID[action]);
  const [last, ...outer] = path.split(".").reverse();
  const parent = at(whole, outer.reverse().join("."));
  if (value === undefined) delete parent[last];
  else parent[last] = value;
  return whole;
}
/** The same path as an issue writes it: `request.steps[0].kind`. */
const issuePath = (path: string) => ["request", ...path.split(".").filter(Boolean)].join(".").replace(/\.(\d+)/g, "[$1]");
const refused = (path: string, code: string) => ({ ok: false, issues: [{ path: issuePath(path), code }] });
/** The objects of a request whose fields are read here, the outer one first. */
const objects = (action: Action) => ["", "selection", "page", ...STEPS.map((_, index) => `steps.${index}`)].filter((path) => path.split(".")[0] in { "": true, ...VALID[action] });
const read = (action: Action, path: string, value: unknown) => readAskRequest(changed(action, path, value));

describe("a request that is read", () => {
  it.each(ACTIONS)("is returned as it was sent: %s", (action) => {
    expect(readAskRequest(VALID[action])).toEqual({ ok: true, request: VALID[action] });
  });

  it("loses the blanks around its message and the capitals of its id, and nothing else", () => {
    const sent = { ...VALID.ask, message: " \r\n\tER+ tumours,\n\tnot  ER- \n", request_id: ID.toUpperCase() };
    expect(readAskRequest(sent)).toEqual({ ok: true, request: { ...VALID.ask, message: "ER+ tumours,\n\tnot  ER-" } });
  });

  it.each<[Action, string, unknown[]]>([
    ["ask", "confirmation", [null]],
    ["ask", "base_revision", [0, 60]],
    ["ask", "selection", [{ model: null, reasoning: null }, { model: "a", reasoning: null }, { model: "A.b_c:d/e-9" + "x".repeat(117), reasoning: "x_-" + "x".repeat(29) }]],
    ["options", "selection", [{ model: "openai/gpt-6.2-sol", reasoning: "low" }]],
    ["run", "page", [{ limit: 1, offset: 0 }, { limit: 100, offset: 10_000 }]],
    ["run", "with_ids", [true]],
    ["run", "steps", [[], Array(60).fill(STEPS[3])]],
    ["run", "steps.0.without_unsupported", [true]],
    ["run", "steps.2.filter", ["projects", "tags", "keywords", "assigned_study_types", "selection"]],
    ["run", "steps.3.revision", [0, 60]],
  ])("may have other values: %s, %s", (action, path, values) => {
    for (const value of values) expect(read(action, path, value)).toEqual({ ok: true, request: changed(action, path, value) });
  });
});

describe("a request that is refused, with the place and the reason", () => {
  it("is no object", () => {
    for (const value of [null, undefined, "{}", 1, [], [VALID.run]]) expect([value, readAskRequest(value)]).toEqual([value, refused("", "not_an_object")]);
  });

  it.each(ACTIONS)("lacks a field, or has one too many: %s", (action) => {
    for (const place of objects(action)) {
      const inside = (field: string) => (place ? `${place}.${field}` : field);
      const own: Record<string, string> = { version: "unsupported_version", action: "invalid_value", kind: "invalid_value" };
      for (const field of Object.keys(at(VALID[action], place))) {
        expect([inside(field), read(action, inside(field), undefined)]).toEqual([inside(field), refused(inside(field), own[field] ?? "missing_field")]);
      }
      expect([place, read(action, inside("state"), { revision: 9 })]).toEqual([place, refused(place, "unknown_field")]);
    }
  });

  it.each<[path: string, code: string, values: unknown[]]>([
    ["version", "unsupported_version", [0, ASK_VERSION - 1, ASK_VERSION + 1, String(ASK_VERSION), null, [ASK_VERSION]]],
    ["action", "invalid_value", ["search", "Ask", "", null, 1, ["ask"], "toString"]],
    ["request_id", "invalid_value", ["", ID.slice(1), `${ID} `, `{${ID}}`, ID.replaceAll("-", ""), 7, null, [ID]]],
    ["message", "invalid_value", [null, 7, ["text"], {}]],
    ["base_revision", "invalid_value", [-1, 61, 1.5, "4", null, NaN, Infinity]],
    ["steps", "not_a_list", [null, "[]", {}, { length: 0 }]],
    ["steps", "too_many", [Array(61).fill(STEPS[3])]],
    ["steps.1", "not_an_object", [null, [], "restore", 1]],
    ["steps.3.kind", "invalid_value", ["reset", "Restore", "", null, ["restore"], "toString"]],
    ["steps.0.edit", "not_an_object", [null, [], "{}"]],
    ["steps.0.without_unsupported", "invalid_value", ["false", 0, null]],
    ["steps.1.limit", "not_an_object", [null, [], "projects"]],
    ["steps.2.filter", "invalid_value", ["years", "concept", "", null, ["tags"]]],
    ["steps.3.revision", "invalid_value", [-1, 61, 0.5, "0", null]],
    ["selection", "not_an_object", [null, [], "openai/gpt-6.2-sol"]],
    ["selection.model", "invalid_value", ["", " a", "a b", "-a", "a\n", "mod\u00e8le", "a".repeat(129), 1, ["a"]]],
    ["confirmation", "invalid_value", ["", "a".repeat(63), "a".repeat(65), "A".repeat(64), "g".repeat(64), `${"a".repeat(64)}\n`, 1, true, ["a".repeat(64)]]],
    ["page", "not_an_object", [null, [], 25]],
    ["page.limit", "invalid_value", [0, 101, 1.5, "25", null]],
    ["page.offset", "invalid_value", [-1, 10_001, 0.5, "0", null]],
    ["with_ids", "invalid_value", ["true", 0, null]],
  ])("has the wrong %s (%s)", (path, code, values) => {
    const actions = ACTIONS.filter((action) => path.split(".")[0] in VALID[action]);
    expect(actions).not.toEqual([]);
    for (const action of actions) for (const value of values) expect([action, value, read(action, path, value)]).toEqual([action, value, refused(path, code)]);
  });

  it("has a level that is none, or one without a model of its own", () => {
    for (const reasoning of ["", "High", "a b", "1", "-low", "low\n", "a".repeat(33), 3, ["low"]]) expect([reasoning, read("ask", "selection.reasoning", reasoning)]).toEqual([reasoning, refused("selection.reasoning", "invalid_value")]);
    // PaperLume's default model comes with its own level (C41).
    for (const action of ["options", "ask"] as const) expect(read(action, "selection", { model: null, reasoning: "low" })).toEqual(refused("selection.reasoning", "conflicting_edit"));
  });

  it("names the first step that is wrong", () => {
    expect(readAskRequest({ ...VALID.run, steps: [STEPS[3], STEPS[2], { kind: "restore" }, null] })).toEqual(refused("steps.2.revision", "missing_field"));
  });
});

describe("the message", () => {
  const message = (text: string) => read("ask", "message", text);

  it("says something", () => {
    for (const text of ["", " ", "\n\t \r\n", "\u00a0\u3000", "\u200b", "\ufeff\u2060", "?!", "+ -", "\u{1f600}"]) expect([text, message(text)]).toEqual([text, refused("message", "too_few")]);
  });

  it("has at most 1,000 characters, however many units each takes", () => {
    // The last one is a letter that takes two units.
    for (const character of ["a", "\u05d0", "\u{1d401}"]) {
      expect(message(character.repeat(1_000))).toMatchObject({ ok: true, request: { message: character.repeat(1_000) } });
      expect(message(character.repeat(1_001))).toEqual(refused("message", "too_long"));
      // The blanks around it are not sent.
      expect(message(` ${character.repeat(1_000)}\n`)).toMatchObject({ ok: true, request: { message: character.repeat(1_000) } });
    }
  });

  it("holds no control character but tabs and line breaks, and no half of a surrogate pair", () => {
    const accepted = Array.from({ length: 0xa1 }, (_, code) => code).filter((code) => message(`a${String.fromCharCode(code)}b`).ok);
    const printed = Array.from({ length: 0x7f - 0x20 }, (_, index) => index + 0x20);
    expect(accepted).toEqual([0x09, 0x0a, 0x0d, ...printed, 0xa0]);
    for (const half of ["\ud83d", "\ude00", "\ude00\ud83d", "\udfff"]) expect(message(`a${half}b`)).toEqual(refused("message", "invalid_value"));
    expect(message("a\ud83d\ude00b").ok).toBe(true);
  });
});

it("never repeats in an issue what a request holds", () => {
  const SECRET = "SECRET\u0007";
  const places = (value: unknown, path: string[] = []): string[] =>
    typeof value === "object" && value !== null ? Object.entries(value).flatMap(([key, child]) => [[...path, key].join("."), ...places(child, [...path, key])]) : [];
  for (const action of ACTIONS) {
    const names = [...places(VALID[action]), ...objects(action).map((place) => (place ? `${place}.${SECRET}` : SECRET))];
    const answers = names.flatMap((path) => [SECRET, [SECRET], { [SECRET]: SECRET }].map((value) => read(action, path, value)));
    const issues = answers.flatMap((answer) => (answer.ok ? [] : answer.issues));
    expect(issues.length).toBeGreaterThan(2 * objects(action).length);
    expect(issues.filter((issue) => /SECRET/.test(JSON.stringify(issue)) || Object.keys(issue).join() !== "path,code")).toEqual([]);
  }
});

describe("the disclosure", () => {
  it("has a text for everything a model receives and for everything it does not, and for nothing else", () => {
    expect(Object.keys(ASK_DISCLOSURE_TEXT).sort()).toEqual([...ASK_SENT, ...ASK_NOT_SENT].sort());
    expect(ASK_SENT.filter((entry) => (ASK_NOT_SENT as readonly string[]).includes(entry))).toEqual([]);
    const texts = Object.values(ASK_DISCLOSURE_TEXT);
    expect(texts.filter((text) => !/^[A-Z].{15,}\.$/.test(text))).toEqual([]);
    expect(new Set(texts).size).toBe(texts.length);
  });

  it("has a new version whenever anything it says changes", () => {
    // Raise ASK_DISCLOSURE_VERSION together with the words, and write down the new pair here. A page that was built with
    // the old words then knows that it must not ask for a confirmation with them.
    const words = createHash("sha256").update(JSON.stringify([ASK_SENT, ASK_NOT_SENT, ASK_DISCLOSURE_TEXT])).digest("hex");
    expect([ASK_DISCLOSURE_VERSION, words.slice(0, 16)]).toEqual([1, "2b2664f5ba410d4c"]);
  });

  it("cannot be changed while the function runs, because the user confirms it", () => {
    for (const part of [ASK_SENT, ASK_NOT_SENT, ASK_DISCLOSURE_TEXT]) expect(Object.isFrozen(part)).toBe(true);
  });
});
