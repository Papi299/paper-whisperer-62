// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  MAX_ABSTRACT_LENGTH,
  MAX_CURRENT_PROJECT_IDS,
  MAX_CURRENT_TAG_IDS,
  MAX_EXISTING_PROJECT_SUGGESTIONS,
  MAX_EXISTING_TAG_SUGGESTIONS,
  MAX_KEYWORD_LENGTH,
  MAX_KEYWORDS,
  MAX_NEW_PROJECT_DESCRIPTION_LENGTH,
  MAX_NEW_PROJECT_NAME_LENGTH,
  MAX_NEW_PROJECT_SUGGESTIONS,
  MAX_NEW_TAG_NAME_LENGTH,
  MAX_NEW_TAG_SUGGESTIONS,
  MAX_PROJECT_DESCRIPTION_LENGTH,
  MAX_PROJECT_NAME_LENGTH,
  MAX_PROJECTS,
  MAX_PROVIDER_ARRAY_ITEMS,
  MAX_PROVIDER_INPUT_CHARS,
  MAX_REASON_LENGTH,
  MAX_STUDY_TYPE_LENGTH,
  MAX_TAG_NAME_LENGTH,
  MAX_TAGS,
  MAX_TITLE_LENGTH,
  TAXONOMY_PAGE_SIZE,
  taxonomyPageBudget,
  type OwnedProject,
  type OwnedTag,
  type PaperDraft,
} from "../contract.ts";
import { buildProviderInput, formatCount } from "../prompt.ts";
import {
  ACADEMIC_DRAFT,
  academicLibrary,
  fixtureUuid,
} from "./fixtures/academicLibrary.ts";

/**
 * AI-ORGANIZATION-LIMITS-001A — the approved taxonomy capacity, at the pure
 * module boundary.
 *
 * The handler-level half (paged retrieval, quota and provider invariance) is in
 * `handler.test.ts`. This file pins the numbers themselves and proves, against
 * the real `buildProviderInput`, that each count boundary is decided by the
 * count rule alone: every count-boundary fixture is far inside the
 * serialized-input budget, so an accepted count cannot be an accident of size
 * and a refused one cannot be a size failure in disguise. (The representative
 * library and the budget-edge fixtures further down are deliberately large.)
 */

const tag = (n: number): OwnedTag => ({ id: fixtureUuid(0x7a6, n), name: `t${n}` });
const project = (n: number): OwnedProject => ({ id: fixtureUuid(0x9e0, n), name: `p${n}`, description: null });
const tags = (count: number) => Array.from({ length: count }, (_, i) => tag(i));
const projects = (count: number) => Array.from({ length: count }, (_, i) => project(i));

const SHORT_DRAFT: PaperDraft = {
  title: "Protein timing and hypertrophy",
  abstract: "A randomized trial of protein timing in resistance-trained adults.",
  keywords: ["protein"],
  studyType: "Randomized Controlled Trial",
};

function build(params: {
  projects?: OwnedProject[];
  tags?: OwnedTag[];
  draft?: PaperDraft;
  currentProjectIds?: string[];
  currentTagIds?: string[];
}) {
  return buildProviderInput({
    draft: params.draft ?? SHORT_DRAFT,
    projects: params.projects ?? projects(2),
    tags: params.tags ?? tags(2),
    currentProjectIds: params.currentProjectIds ?? [],
    currentTagIds: params.currentTagIds ?? [],
  });
}

const TAGS_TOO_MANY =
  "Suggestions support up to 2,000 Tags, and this account has more. " +
  "Suggestions are unavailable rather than being based on part of your library.";
const PROJECTS_TOO_MANY =
  "Suggestions support up to 500 Projects, and this account has more. " +
  "Suggestions are unavailable rather than being based on part of your library.";

describe("the approved capacity, pinned", () => {
  it("supports 500 Projects and 2,000 Tags, and selection arrays of the same size", () => {
    expect(MAX_PROJECTS).toBe(500);
    expect(MAX_TAGS).toBe(2_000);
    expect(MAX_CURRENT_PROJECT_IDS).toBe(MAX_PROJECTS);
    expect(MAX_CURRENT_TAG_IDS).toBe(MAX_TAGS);
  });

  it("raises the serialized-input budget to 300,000 and keeps it finite", () => {
    expect(MAX_PROVIDER_INPUT_CHARS).toBe(300_000);
    expect(Number.isFinite(MAX_PROVIDER_INPUT_CHARS)).toBe(true);
  });

  it("keeps every per-field bound, every output bound and every output cap exactly as it was", () => {
    expect({
      MAX_TITLE_LENGTH,
      MAX_ABSTRACT_LENGTH,
      MAX_KEYWORDS,
      MAX_KEYWORD_LENGTH,
      MAX_STUDY_TYPE_LENGTH,
      MAX_PROJECT_NAME_LENGTH,
      MAX_PROJECT_DESCRIPTION_LENGTH,
      MAX_TAG_NAME_LENGTH,
      MAX_EXISTING_PROJECT_SUGGESTIONS,
      MAX_EXISTING_TAG_SUGGESTIONS,
      MAX_NEW_PROJECT_SUGGESTIONS,
      MAX_NEW_TAG_SUGGESTIONS,
      MAX_REASON_LENGTH,
      MAX_NEW_PROJECT_NAME_LENGTH,
      MAX_NEW_PROJECT_DESCRIPTION_LENGTH,
      MAX_NEW_TAG_NAME_LENGTH,
      MAX_PROVIDER_ARRAY_ITEMS,
    }).toEqual({
      MAX_TITLE_LENGTH: 1_000,
      MAX_ABSTRACT_LENGTH: 20_000,
      MAX_KEYWORDS: 60,
      MAX_KEYWORD_LENGTH: 200,
      MAX_STUDY_TYPE_LENGTH: 200,
      MAX_PROJECT_NAME_LENGTH: 200,
      MAX_PROJECT_DESCRIPTION_LENGTH: 500,
      MAX_TAG_NAME_LENGTH: 200,
      MAX_EXISTING_PROJECT_SUGGESTIONS: 3,
      MAX_EXISTING_TAG_SUGGESTIONS: 5,
      MAX_NEW_PROJECT_SUGGESTIONS: 2,
      MAX_NEW_TAG_SUGGESTIONS: 3,
      MAX_REASON_LENGTH: 400,
      MAX_NEW_PROJECT_NAME_LENGTH: 100,
      MAX_NEW_PROJECT_DESCRIPTION_LENGTH: 300,
      MAX_NEW_TAG_NAME_LENGTH: 60,
      MAX_PROVIDER_ARRAY_ITEMS: 25,
    });
  });

  it("pages taxonomy reads at Supabase's default row ceiling, with a finite request budget", () => {
    expect(TAXONOMY_PAGE_SIZE).toBe(1_000);
    expect(taxonomyPageBudget(MAX_TAGS)).toBe(4);
    expect(taxonomyPageBudget(MAX_PROJECTS)).toBe(2);
  });

  it("formats counts the way the user reads them", () => {
    expect(formatCount(500)).toBe("500");
    expect(formatCount(2_000)).toBe("2,000");
    expect(formatCount(1_234_567)).toBe("1,234,567");
  });
});

describe("Tag count boundaries — decided by the count alone", () => {
  it.each([200, 201, 1_000, 1_001, 1_999, 2_000])("accepts %i Tags, every one of them", (count) => {
    const result = build({ tags: tags(count) });
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
    expect(result.input.existingTags).toHaveLength(count);
    expect(result.refMap.tags.size).toBe(count);
    expect(new Set(result.input.existingTags.map((t) => t.name)).size).toBe(count);
    // Far inside the size budget, so this boundary is the count rule's alone.
    expect(result.serialized.length).toBeLessThan(MAX_PROVIDER_INPUT_CHARS / 2);
  });

  it("refuses 2,001 Tags with the honest, formatted message", () => {
    const result = build({ tags: tags(2_001) });
    expect(result).toEqual({ ok: false, reason: "taxonomy_too_large", message: TAGS_TOO_MANY });
  });

  it("refuses 2,001 Tags on the count, though 2,000 of the same Tags fit the size budget easily", () => {
    const overLimit = build({ tags: tags(2_001) });
    expect(overLimit).toMatchObject({ ok: false, reason: "taxonomy_too_large" });
    const atLimit = build({ tags: tags(2_000) });
    if (!atLimit.ok) throw new Error("expected ok");
    // One more entry such as `{"ref":"T2001","name":"t2000","alreadySelected":false}`
    // (54 characters plus a comma) cannot be what refused 2,001: the size rule
    // would have accepted it, so the refusal above is the count rule's.
    expect(atLimit.serialized.length + 100).toBeLessThan(MAX_PROVIDER_INPUT_CHARS);
  });
});

describe("Project count boundaries — decided by the count alone", () => {
  it.each([100, 101, 499, 500])("accepts %i Projects, every one of them", (count) => {
    const result = build({ projects: projects(count) });
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
    expect(result.input.existingProjects).toHaveLength(count);
    expect(result.refMap.projects.size).toBe(count);
    expect(result.serialized.length).toBeLessThan(MAX_PROVIDER_INPUT_CHARS / 2);
  });

  it("refuses 501 Projects with the honest message", () => {
    const result = build({ projects: projects(501) });
    expect(result).toEqual({ ok: false, reason: "taxonomy_too_large", message: PROJECTS_TOO_MANY });
  });
});

describe("both maxima at once", () => {
  it("accepts 500 Projects and 2,000 Tags with every id already selected", () => {
    const allProjects = projects(500);
    const allTags = tags(2_000);
    const result = build({
      projects: allProjects,
      tags: allTags,
      currentProjectIds: allProjects.map((p) => p.id),
      currentTagIds: allTags.map((t) => t.id),
    });
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
    expect(result.input.existingProjects.every((p) => p.alreadySelected)).toBe(true);
    expect(result.input.existingTags.every((t) => t.alreadySelected)).toBe(true);
  });

  it("fits the representative 500-Project / 2,000-Tag academic library, with headroom", () => {
    const library = academicLibrary(2_000, 500);
    const result = build({ ...library, draft: ACADEMIC_DRAFT });
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
    expect(result.input.existingProjects).toHaveLength(500);
    expect(result.input.existingTags).toHaveLength(2_000);
    // Measured 244,200 when this was written. Pinned loosely so a reasonable
    // fixture edit does not fail it, tightly enough that the headroom claim in
    // `contract.ts` cannot silently stop being true.
    expect(result.serialized.length).toBeGreaterThan(200_000);
    expect(result.serialized.length).toBeLessThan(MAX_PROVIDER_INPUT_CHARS * 0.85);
  });

  it("fits the same library with every Project described", () => {
    const library = academicLibrary(2_000, 500, { describedShare: 1 });
    const result = build({ ...library, draft: ACADEMIC_DRAFT });
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
    expect(result.serialized.length).toBeLessThan(MAX_PROVIDER_INPUT_CHARS);
  });
});

describe("the serialized-input budget, at its edge", () => {
  /**
   * Build an input whose exact serialized length is `target`. The academic
   * Tags and Project names stay fixed; every Project gets a description of `d`s
   * long enough to land the library within ~10,000 characters of the target,
   * and the abstract (`a…a`) supplies the exact remainder. Both runs of
   * letters survive sanitizing and JSON encoding unchanged, so each added
   * character adds exactly one to the length.
   */
  function inputOfLength(target: number) {
    const library = academicLibrary(2_000, 500);
    const withDescriptions = (length: number) =>
      library.projects.map((p) => ({ ...p, description: "d".repeat(length) }));
    const measure = (length: number) => {
      const result = build({
        projects: withDescriptions(length),
        tags: library.tags,
        draft: { ...SHORT_DRAFT, abstract: "a" },
      });
      if (!result.ok) throw new Error(`base did not build: ${result.reason}`);
      return result.serialized.length;
    };
    const perCharacter = library.projects.length;
    const descriptionLength = 1 + Math.floor((target - 10_000 - measure(1)) / perCharacter);
    if (descriptionLength < 1 || descriptionLength > MAX_PROJECT_DESCRIPTION_LENGTH) {
      throw new Error(`fixture cannot reach ${target}`);
    }
    const extra = target - measure(descriptionLength);
    if (extra < 0 || extra + 1 > MAX_ABSTRACT_LENGTH) throw new Error(`fixture cannot reach ${target}`);
    return build({
      projects: withDescriptions(descriptionLength),
      tags: library.tags,
      draft: { ...SHORT_DRAFT, abstract: "a".repeat(1 + extra) },
    });
  }

  it("accepts an input exactly at the budget", () => {
    const result = inputOfLength(MAX_PROVIDER_INPUT_CHARS);
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
    expect(result.serialized.length).toBe(MAX_PROVIDER_INPUT_CHARS);
  });

  it("refuses an input one character over the budget", () => {
    const result = inputOfLength(MAX_PROVIDER_INPUT_CHARS + 1);
    expect(result).toEqual({
      ok: false,
      reason: "input_too_large",
      message: "There is too much text in this paper and your Project/Tag library to request suggestions.",
    });
  });

  it("refuses the representative library when every description is at its maximum", () => {
    const library = academicLibrary(2_000, 500);
    const long = library.projects.map((p) => ({
      ...p,
      description: "d".repeat(MAX_PROJECT_DESCRIPTION_LENGTH),
    }));
    expect(build({ projects: long, tags: library.tags, draft: ACADEMIC_DRAFT })).toMatchObject({
      ok: false,
      reason: "input_too_large",
    });
  });
});
