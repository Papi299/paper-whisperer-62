/**
 * One instance of the ask-paperlume function in a process of its own, against the local
 * Supabase stack (PAPERLUME-AI-RESEARCH-ASSISTANT-001C).
 *
 * It is wired like `supabase/functions/ask-paperlume/index.ts`, with three differences: a
 * written answer takes the place of the provider, it is always the same day, and no request
 * can leave this computer. As a program it reads one job from standard input and prints what happened.
 * `check-service.mjs` starts several of them at once.
 */
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { createAiUsageEventInsertClient } from "../../supabase/functions/_shared/aiUsageTelemetry.ts";
import { envelope } from "../../supabase/functions/ask-paperlume/__tests__/support.ts";
import { clientOptions, createSettlementClient, DATABASE_TIMEOUT_MS, fingerprint } from "../../supabase/functions/ask-paperlume/database.ts";
import { handleAskRequest } from "../../supabase/functions/ask-paperlume/handler.ts";

/** Only this computer. */
export function localFetch(resource, init) {
  const { protocol, hostname } = new URL(resource instanceof Request ? resource.url : resource);
  if (protocol !== "http:" || !["127.0.0.1", "localhost"].includes(hostname)) throw new Error("this check never leaves the local stack");
  return fetch(resource, init);
}

// ── A connection that fails at one call, in an order that is the same every time ──

const isCallOf = (resource, name) => new URL(resource instanceof Request ? resource.url : resource).pathname.endsWith(`/rpc/${name}`);
/** What `fetch` throws when a connection breaks. Nobody can tell from it whether the database did the work. */
const broken = () => new TypeError("fetch failed");

/** The database does the work of the first such call, and its answer gets lost. */
export function answerLost(name) {
  let isNext = true;
  return async (resource, init) => {
    const response = await localFetch(resource, init);
    if (!isNext || !isCallOf(resource, name)) return response;
    isNext = false;
    // The whole answer is here, so the transaction has ended.
    await response.arrayBuffer();
    throw broken();
  };
}

/** Such a call is given up by its sender and arrives only when it is delivered. */
export function onItsWay(name) {
  const calls = [];
  return {
    fetch: async (resource, init) => {
      if (!isCallOf(resource, name)) return localFetch(resource, init);
      calls.push(() => localFetch(resource, { ...init, signal: undefined }));
      throw broken();
    },
    /** What the database answers to each of them in the end. */
    deliver: () => Promise.all(calls.splice(0).map(async (send) => (await send()).json())),
  };
}

/** No such call gets through. */
export const cutOff = (name) => async (resource, init) => {
  if (isCallOf(resource, name)) throw broken();
  return localFetch(resource, init);
};

/**
 * Send one request to a new instance. `reply` is the text the model answers with, or null
 * when no model may be called. `changes` replaces single dependencies. `databaseFetch` is
 * the connection of the caller's client, and `settlementFetch` that of the server's.
 */
export async function askInstance({ api, publishableKey, secretKey }, { token, request, reply = null, changes = {}, databaseFetch = localFetch, settlementFetch = localFetch }) {
  const sent = [];
  const logs = [];
  const env = (name) => ({ SUPABASE_SERVICE_ROLE_KEY: secretKey })[name];
  const deps = {
    createCallerClient: (authorization) => createClient(api, publishableKey, clientOptions(DATABASE_TIMEOUT_MS, authorization, databaseFetch)),
    createSettlementClient: () => createSettlementClient(env, (key, options) => createClient(api, key, { ...options, global: { ...options.global, fetch: settlementFetch } })),
    createUsageEventClient: () => createAiUsageEventInsertClient({ supabaseUrl: api, readEnv: env, createSupabaseClient: createClient, fetchImpl: localFetch }),
    fingerprint: (text) => fingerprint(env, text),
    getProviderCredential: () => "not-a-key",
    getSystemDefaultModel: () => ({ provider: "google", providerModel: "gemini-4-hydrogen" }),
    fetchImpl: async (url, init) => {
      sent.push({ url, body: String(init.body) });
      if (reply === null) throw new Error("this request must not reach a model");
      return envelope(url, typeof reply === "string" ? reply : JSON.stringify(reply));
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.UTC(2027, 0, 2),
    logger: { log: (line) => logs.push(line), warn: (line) => logs.push(line), error: (line) => logs.push(line) },
    ...changes,
  };
  const http = new Request("http://localhost/ask-paperlume", {
    method: "POST",
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  const response = await handleAskRequest(http, deps);
  return { status: response.status, body: await response.json(), sent, logs };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  const { local, token, request, reply, startAt, dies } = JSON.parse(input);
  const changes = dies ? { fetchImpl: async () => process.exit(9) } : {};
  await new Promise((resolve) => setTimeout(resolve, Math.max(startAt - Date.now(), 0)));
  const { status, body, sent } = await askInstance(local, { token, request, reply, changes });
  process.stdout.write(JSON.stringify({ status, body, sent: sent.length }));
}
