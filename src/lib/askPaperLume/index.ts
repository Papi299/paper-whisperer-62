/**
 * Ask PaperLume for the browser (PAPERLUME-AI-RESEARCH-ASSISTANT-001C). Nothing in the
 * app uses it yet: the panel is a later task (docs/ask-paperlume-service.md §10).
 *
 * The request and answer types and the replay of a conversation live once, in
 * `supabase/functions/_shared/askPaperLume`, so the Edge Function and this app cannot
 * drift apart. What only the browser needs is added here.
 */
export * from "../../../supabase/functions/_shared/askPaperLume/contract.ts";
export * from "../../../supabase/functions/_shared/askPaperLume/conversation.ts";
export * from "./response";
export * from "./session";
export * from "./presets";
