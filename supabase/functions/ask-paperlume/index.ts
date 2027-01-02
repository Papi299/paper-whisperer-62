// ask-paperlume — PAPERLUME-AI-RESEARCH-ASSISTANT-001C (C66).
//
// Ask PaperLume: a message in the user's words becomes one checked change to a search
// of their own library, and the database answers it. A model only proposes the change.
// It never sees a paper, a result or the value of a filter (docs/ask-paperlume-service.md).
//
// This file is only the Deno shell. Every decision is in the pure modules beside it,
// which the tests run as they are:
//   handler.ts     the order of the checks, the single model call, the charge
//   attempt.ts     one attempt to answer a paid message: reserve, start, end
//   database.ts    the two clients and the time bound of every call
//   routing.ts     which model, which level, and the disclosure the user confirms
//   instruction.ts everything a provider is sent
//   proposal.ts    the format a provider answers in
//   judge.ts       what its answer is worth
//   signs.ts       a plus or minus of a name must survive
//   scope.ts       a change goes the way the message does, and no further
//   wishes.ts      questions about presets, and the wish to leave out animals
//
// verify_jwt = false at the gateway, like the other functions: the CORS preflight and a
// stale token are dealt with here, and auth.getUser() decides who the caller is.
//
// There is deliberately no `/// <reference types=".../edge-runtime.d.ts" />` here or in
// the modules this imports: see the note at the top of ../_shared/env.ts.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requireEdgeEnv } from "../_shared/env.ts";
import { resolveSystemDefaultAiModel } from "../_shared/aiProviderRegistry.ts";
import { createAiUsageEventInsertClient } from "../_shared/aiUsageTelemetry.ts";
import { clientOptions, createSettlementClient, DATABASE_TIMEOUT_MS, fingerprint, type CallerClient } from "./database.ts";
import { handleAskRequest, type AskDeps } from "./handler.ts";

const readEnv = (name: string) => Deno.env.get(name);

const deps: AskDeps = {
  createCallerClient: (authorization) =>
    createClient(requireEdgeEnv("SUPABASE_URL"), requireEdgeEnv("SUPABASE_ANON_KEY"), clientOptions(DATABASE_TIMEOUT_MS, authorization)) as unknown as CallerClient,
  createSettlementClient: () => createSettlementClient(readEnv, (key, options) => createClient(requireEdgeEnv("SUPABASE_URL"), key, options)),
  createUsageEventClient: () =>
    createAiUsageEventInsertClient({
      supabaseUrl: requireEdgeEnv("SUPABASE_URL"),
      readEnv,
      createSupabaseClient: (url, key, options) => createClient(url, key, options),
    }),
  fingerprint: (text) => fingerprint(readEnv, text),
  getProviderCredential: (envName) => Deno.env.get(envName) ?? null,
  getSystemDefaultModel: () => resolveSystemDefaultAiModel(Deno.env.get("GEMINI_MODEL")),
  fetchImpl: (url, init) => fetch(url, init),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

// A browser that goes away does not stop a message that is paid for: the runtime is asked
// to let the request finish, so that it is ended and charged as it turned out.
const runtime = (globalThis as { EdgeRuntime?: { waitUntil?(work: Promise<unknown>): void } }).EdgeRuntime;

Deno.serve((req) => {
  const response = handleAskRequest(req, deps);
  runtime?.waitUntil?.(response.catch(() => undefined));
  return response;
});
