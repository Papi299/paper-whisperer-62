/**
 * The evaluation's data stays usable (PAPERLUME-AI-RESEARCH-ASSISTANT-001B).
 *
 * The evaluation itself needs a local database and is run by hand
 * (`scripts/library-search/evaluate.mjs`). What can silently break it is checked
 * here: a contract that no longer accepts a written plan, or a label that names
 * a record which does not exist.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applySearchEdit, createSearch, toSearchRequest } from "../../../supabase/functions/_shared/librarySearch/state.ts";

const read = (name) => JSON.parse(readFileSync(path.resolve("scripts/library-search/data", name), "utf-8"));
const [records, questions, plans, secondJudge] = ["records.json", "questions.json", "plans.json", "second-judge.json"].map(read);
const keys = new Set(records.map((record) => record.key));
const badLabels = (labels) => Object.entries(labels).filter(([key, grade]) => !keys.has(key) || ![1, 2, 3].includes(grade));

describe("library search evaluation data", () => {
  it("has one plan for each question, and no record or question twice", () => {
    expect(keys.size).toBe(records.length);
    expect(new Set(questions.map(({ id }) => id)).size).toBe(questions.length);
    expect(plans.map(({ id }) => id)).toEqual(questions.map(({ id }) => id));
  });

  it.each(plans)("$id: the contract accepts the plan as written", ({ edit }) => {
    expect(applySearchEdit(createSearch(), edit)).not.toHaveProperty("issues");
    if (edit.operations.length === 0) return;
    // The user answers the questions and agrees to search without the unsupported part.
    const agreed = applySearchEdit(createSearch(), { ...edit, questions: [] }, { acceptUnsupported: true });
    expect(agreed.status).toBe("applied");
    expect(toSearchRequest(agreed.state).status).toBe("ready");
  });

  it("has only labels that grade an existing record from 1 to 3", () => {
    expect(questions.filter(({ labels }) => badLabels(labels).length > 0)).toEqual([]);
    expect(Object.entries(secondJudge).filter(([id, labels]) => !questions.some((question) => question.id === id) || badLabels(labels).length > 0)).toEqual([]);
  });
});
