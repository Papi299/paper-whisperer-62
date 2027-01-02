/**
 * ask-paperlume — the format a model answers in, and how it becomes an edit
 * (PAPERLUME-AI-RESEARCH-ASSISTANT-001C). Pure.
 *
 * The search's own edit is a list of ten different operations. A strict output
 * schema would need a union for that, which not every provider supports, so the model
 * fills flat lists instead, one for each kind of change. {@link readProposal} turns
 * them into an edit, and `applySearchEdit` then judges it by the same rules as any
 * other. The model decides nothing about versions, revisions or operation order.
 */
import {
  AGE_RULES,
  CONCEPT_ROLES,
  LIBRARY_SEARCH_LIMITS as L,
  LIBRARY_SEARCH_VERSION,
  LOCAL_LIMIT_KINDS,
  OPEN_LIMIT_KINDS,
  QUESTION_KINDS,
  STUDY_DESIGNS,
  TERM_MATCHES,
  TERM_RELATIONS,
  UNSUPPORTED_KINDS,
  isSearchableTerm,
  type SearchEdit,
} from "../_shared/librarySearch/contract.ts";
import type { SearchState } from "../_shared/librarySearch/state.ts";
import type { AiJsonOutputSchema } from "../_shared/aiProvider.ts";
import { SMALL_WORDS } from "./signs.ts";

type Schema = Record<string, unknown>;
const text: Schema = { type: "string" };
const oneOf = (values: readonly string[]): Schema => ({ type: "string", enum: [...values] });
const list = (items: Schema): Schema => ({ type: "array", items });
const object = (properties: Record<string, Schema>): Schema => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

const TERM = object({ text, match: oneOf(TERM_MATCHES), relation: oneOf(TERM_RELATIONS) });
const WORDS_OF = (kinds: readonly string[]) => list(object({ kind: oneOf(kinds), words: text }));

/** Each `set_` list holds nothing or one entry. */
const PROPERTIES = {
  start_over: { type: "boolean" } as Schema,
  add_concepts: list(object({ role: oneOf(CONCEPT_ROLES), terms: list(TERM) })),
  replace_concepts: list(object({ ref: text, role: oneOf(CONCEPT_ROLES), terms: list(TERM) })),
  remove_concepts: list(text),
  add_terms: list(object({ ref: text, terms: list(TERM) })),
  remove_terms: list(object({ ref: text, terms: list(text) })),
  set_years: list(object({ from: { type: ["integer", "null"] }, to: { type: ["integer", "null"] } })),
  set_study_design: list(object({ designs: list(oneOf(STUDY_DESIGNS)), include_unconfirmed: { type: "boolean" } })),
  set_indexed_age: list(object({ rule: oneOf(AGE_RULES) })),
  set_notes: list(object({ present: { type: "boolean" } })),
  set_authors: list(object({ names: list(text) })),
  set_journals: list(object({ names: list(text) })),
  remove_limits: list(oneOf([...OPEN_LIMIT_KINDS, ...LOCAL_LIMIT_KINDS])),
  dismiss_not_applied: list(text),
  unsupported: WORDS_OF(UNSUPPORTED_KINDS),
  questions: WORDS_OF(QUESTION_KINDS),
};
type Field = keyof typeof PROPERTIES;
const FIELDS = Object.keys(PROPERTIES) as Field[];

/**
 * The format as a schema, for the providers that enforce one. It states shapes and
 * names only: neither OpenAI's nor Anthropic's strict dialect has bounds for lists and
 * texts that both accept, and Google gets no schema at all. The instruction describes
 * the same format in words, and the code below is what holds for every provider.
 */
export const PROPOSAL_SCHEMA: AiJsonOutputSchema = { name: "paperlume_search_change", schema: object(PROPERTIES) };

export type ReadProposal =
  | { readonly ok: true; readonly edit: SearchEdit }
  /** A code for the log. It never holds anything the model wrote. */
  | { readonly ok: false; readonly detail: string };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const hasExactly = (value: unknown, names: readonly string[]): value is Record<string, unknown> =>
  isObject(value) && Object.keys(value).length === names.length && names.every((name) => Object.prototype.hasOwnProperty.call(value, name));

class Unusable extends Error {}
const unusable = (detail: string): never => {
  throw new Unusable(detail);
};

/** Characters of a proposal. The largest edit the search accepts is far smaller. */
const MAX_PROPOSAL_CHARACTERS = 40_000;

/** The JSON object of an answer. A model without a schema may put it into a code block. */
function parseObject(answer: string): Record<string, unknown> {
  if (answer.length > MAX_PROPOSAL_CHARACTERS) return unusable("too_long");
  const written = answer.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "");
  let value: unknown;
  try {
    value = JSON.parse(written);
  } catch {
    return unusable("not_json");
  }
  return isObject(value) ? value : unusable("not_an_object");
}

/**
 * How a term is compared, where the model's choice cannot be meant. "Tregs", "p53" and
 * "c-Myc" have too few capitals to be searched as an acronym (§4 of the search document),
 * so a model that calls them one means the word. "AN" or "WHO" as a word would find
 * nearly every paper, so it is searched as an acronym.
 */
function readTerm(term: unknown): unknown {
  // A longer text is refused later, and the patterns of the search are not made for it.
  if (!isObject(term) || typeof term.text !== "string" || term.text.length > 2 * L.maxTermLength) return term;
  const isSmallWord = SMALL_WORDS.has(term.text.trim().toLowerCase());
  const canBeAcronym = isSearchableTerm(term.text, "acronym");
  if (term.match === "words" && isSmallWord && canBeAcronym) return { ...term, match: "acronym" };
  if (term.match === "acronym" && !isSmallWord && !canBeAcronym && !ONLY_A_CAPITAL.test(term.text) && isSearchableTerm(term.text, "words")) return { ...term, match: "words" };
  return term;
}

/** As words "Mg", "Met" and "Al" would also find "400 mg", "was met" and "et al", and as an acronym they cannot be searched. */
const ONLY_A_CAPITAL = /^\s*\p{Lu}\p{Ll}{1,2}\s*$/u;

/** So another name for "magnesium" that is as short as this is left out. Where the user wrote it, or nothing else is there, it stays and is refused. */
function readTerms(terms: unknown): unknown {
  if (!Array.isArray(terms)) return terms;
  const read = terms.map(readTerm);
  const clear = read.filter((term) => !(isObject(term) && term.match === "acronym" && term.relation !== "literal" && typeof term.text === "string" && ONLY_A_CAPITAL.test(term.text)));
  return clear.length > 0 ? clear : read;
}

/** Read an answer as the change it proposes to `state`. Shapes are checked here, and every value by `applySearchEdit`. */
export function readProposal(answer: string, state: SearchState): ReadProposal {
  try {
    const value = parseObject(answer);
    if (Object.keys(value).some((name) => !(FIELDS as string[]).includes(name))) return unusable("unknown_field");
    /** A list that is missing says the same as an empty one. */
    const entries = (field: Field, names?: readonly string[]): readonly Record<string, unknown>[] => {
      const found = value[field] ?? [];
      if (!Array.isArray(found)) return unusable(`${field}_not_a_list`);
      if (names && !found.every((entry) => hasExactly(entry, names))) return unusable(`${field}_entry`);
      return found;
    };
    const single = (field: Field, names: readonly string[]) => {
      const found = entries(field, names);
      return found.length > 1 ? unusable(`${field}_more_than_one`) : found;
    };
    const startOver = value.start_over ?? false;
    if (typeof startOver !== "boolean") return unusable("start_over_not_a_boolean");

    const operations: unknown[] = startOver ? [{ op: "reset" }] : [];
    for (const { role, terms } of entries("add_concepts", ["role", "terms"])) operations.push({ op: "add_concept", concept: { role, alternatives: readTerms(terms) } });
    for (const { ref, role, terms } of entries("replace_concepts", ["ref", "role", "terms"])) operations.push({ op: "replace_concept", ref, concept: { role, alternatives: readTerms(terms) } });
    for (const ref of entries("remove_concepts")) operations.push({ op: "remove_concept", ref });
    for (const { ref, terms } of entries("add_terms", ["ref", "terms"])) operations.push({ op: "add_alternatives", ref, alternatives: readTerms(terms) });
    for (const { ref, terms } of entries("remove_terms", ["ref", "terms"])) operations.push({ op: "remove_alternatives", ref, alternatives: terms });

    const setting = [
      ["set_years", "years", ["from", "to"]],
      ["set_study_design", "study_design", ["designs", "include_unconfirmed"]],
      ["set_indexed_age", "indexed_age", ["rule"]],
      ["set_notes", "notes", ["present"]],
      ["set_authors", "authors", ["names"]],
      ["set_journals", "journals", ["names"]],
    ] as const;
    for (const [field, kind, names] of setting) {
      for (const limit of single(field, names)) {
        const isSet = !startOver && state.plan.limits.some((existing) => existing.kind === kind);
        operations.push({ op: isSet ? "replace_limit" : "add_limit", limit: { kind, ...limit } });
      }
    }
    for (const kind of entries("remove_limits")) operations.push({ op: "remove_limit", kind });
    for (const ref of entries("dismiss_not_applied")) operations.push({ op: "dismiss_not_applied", ref });

    return {
      ok: true,
      // `applySearchEdit` reads this as unknown input: nothing inside has been checked yet.
      edit: {
        version: LIBRARY_SEARCH_VERSION,
        base_revision: state.revision,
        operations,
        unsupported: entries("unsupported", ["kind", "words"]),
        questions: entries("questions", ["kind", "words"]),
      } as unknown as SearchEdit,
    };
  } catch (error) {
    if (error instanceof Unusable) return { ok: false, detail: error.message };
    throw error;
  }
}

/** The bounds the instruction names. */
export const PROPOSAL_BOUNDS = Object.freeze({
  concepts: L.maxConcepts,
  terms: L.maxAlternatives,
  termsInAll: L.maxAlternativesTotal,
  termLength: L.maxTermLength,
  charactersInAll: L.maxCharactersTotal,
  termParts: L.maxTermParts,
  unsupported: L.maxNotApplied,
  questions: L.maxQuestions,
  words: L.maxWordsLength,
  names: L.maxNames,
});
