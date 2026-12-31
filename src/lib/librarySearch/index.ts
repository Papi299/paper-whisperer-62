/**
 * Structured library search for the browser.
 *
 * The contract, the edits and the answer types live once, in
 * `supabase/functions/_shared/librarySearch`, so the assistant's Edge Function
 * and this app cannot drift apart. That folder is dependency-free on purpose
 * and is scanned as browser source (`src/test/htmlSinkGuard.ts`). What only the
 * browser needs is added here.
 */
export * from "../../../supabase/functions/_shared/librarySearch/contract.ts";
export * from "../../../supabase/functions/_shared/librarySearch/state.ts";
export * from "../../../supabase/functions/_shared/librarySearch/answer.ts";
export * from "./presetProjection";
