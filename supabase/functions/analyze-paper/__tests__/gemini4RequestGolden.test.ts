// @vitest-environment node
//
// Node, not jsdom: this drives the real Gemini adapter, which uses the platform
// web APIs Deno provides (see the sibling Edge suites).
//
// GEMINI-MODEL-UPGRADE-001A — the golden analyze-paper request for Gemini
// Helium and Gemini Hydrogen.
//
// `geminiRequestGolden.test.ts` pins the request every Gemini Flash model is
// sent, and is unchanged by 001A. This suite pins what the two new models are
// sent instead, in two halves:
//
//   * the DIFFERENTIAL half: delete the two fields 001A adds —
//     `generationConfig.maxOutputTokens` and the top-level `cacheControl` — and
//     the bytes are the Flash golden bytes (and, on the fail-open path, the
//     original pre-001C bytes). Nothing else moved;
//   * the PIN half: the exact new bodies, so a later change to either model's
//     request fails here first.
//
// The policies come from the real `resolveAiOutputCeiling`, not literals, so
// the request pinned here is the one the shipped ceiling table produces.
import { describe, it, expect, vi } from "vitest";
import { createHash } from "node:crypto";
import { GOOGLE_AI_PROVIDER_ADAPTER, type GoogleReasoningLevel } from "../../_shared/googleAiProvider.ts";
import type { AiProviderCallDeps, AiCallPolicy } from "../../_shared/aiProvider.ts";
import { resolveAiOutputCeiling } from "../../_shared/aiReasoningPolicy.ts";
import { buildAnalyzeGenerationRequest } from "../prompt.ts";

const TITLE = "Protein timing and hypertrophy";
const ABSTRACT = "A randomized trial of protein timing in resistance-trained adults.";
const API_KEY = "SENTINEL-GEMINI-API-KEY";

// From `geminiRequestGolden.test.ts`: the Flash Analyze body at `minimal`, and
// the pre-001C body the provider-default path still sends a Flash model.
const FLASH_MINIMAL_BODY_SHA256 = "e26b9bca572e8e2fba3b177cbb35b9c0d822f58e62bae4aab5abf5b3bf132ea6";
const FLASH_MINIMAL_BODY_BYTES = 2018;
const PRE_001C_BODY_SHA256 = "3285186f0f12759b0f1b3c19e2d2866c0beafbfd12482cdc44da5670a04d1d31";
const PRE_001C_BODY_BYTES = 1973;

// The new contract. Not captured from anything historical: a change to either
// means the request PaperLume will send these models has moved.
const HELIUM_AUTOMATIC_BODY_SHA256 = "4119c3673fa5fc760ed782a7af8335438bfda2e2f7c50c335b4799c1b2c28710";
const HYDROGEN_AUTOMATIC_BODY_SHA256 = "a6940dc8e2de35998f830db74397179d70e76c294e65c66b53e77824acd6dfe5";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const CACHE_FIELD = ',"cacheControl":{"mode":"OFF"}';
// Leading comma: the field follows `responseMimeType`, and on the fail-open
// path nothing follows it.
const ceilingField = (n: number) => `,"maxOutputTokens":${n}`;

function policyFor(providerModel: string, level: GoogleReasoningLevel | null): AiCallPolicy<GoogleReasoningLevel> {
  const reasoning = level === null ? ({ kind: "provider_default" } as const) : ({ kind: "level", level } as const);
  return {
    reasoning,
    maxOutputTokens: resolveAiOutputCeiling("analyze", { provider: "google", providerModel }, reasoning),
  };
}

async function capture(providerModel: string, policy: AiCallPolicy<GoogleReasoningLevel>) {
  const fetchImpl = vi.fn(
    async () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "{}" }] }, finishReason: "STOP" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  );
  const deps: AiProviderCallDeps = {
    apiKey: API_KEY,
    label: "analyze-paper",
    fetchImpl: fetchImpl as unknown as AiProviderCallDeps["fetchImpl"],
    sleep: async () => {},
    createTimeoutSignal: () => new AbortController().signal,
  };
  const result = await GOOGLE_AI_PROVIDER_ADAPTER.generate(
    { provider: "google", providerModel },
    buildAnalyzeGenerationRequest(TITLE, ABSTRACT),
    policy,
    deps,
  );
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
  return { url, init, result, body: String(init.body) };
}

describe("the exact Analyze request Gemini Helium and Gemini Hydrogen receive", () => {
  it("sends Helium its Automatic `minimal` request: the Flash golden body plus the two fields", async () => {
    const policy = policyFor("gemini-helium", "minimal");
    expect(policy.maxOutputTokens).toBe(32768);
    const { url, body, result } = await capture("gemini-helium", policy);
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent");
    expect(result).toMatchObject({ ok: true, text: "{}" });
    const legacy = body.replace(ceilingField(32768), "").replace(CACHE_FIELD, "");
    expect(sha256(legacy)).toBe(FLASH_MINIMAL_BODY_SHA256);
    expect(legacy.length).toBe(FLASH_MINIMAL_BODY_BYTES);
    expect(sha256(body)).toBe(HELIUM_AUTOMATIC_BODY_SHA256);
  });

  it("sends Hydrogen its Automatic `low` request: the same body at `low`", async () => {
    const policy = policyFor("gemini-4-hydrogen", "low");
    expect(policy.maxOutputTokens).toBe(32768);
    const { url, body } = await capture("gemini-4-hydrogen", policy);
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent");
    expect(body).toContain('"thinkingConfig":{"thinkingLevel":"low"}');
    const legacy = body
      .replace(ceilingField(32768), "")
      .replace(CACHE_FIELD, "")
      .replace('"thinkingLevel":"low"', '"thinkingLevel":"minimal"');
    expect(sha256(legacy)).toBe(FLASH_MINIMAL_BODY_SHA256);
    expect(sha256(body)).toBe(HYDROGEN_AUTOMATIC_BODY_SHA256);
  });

  it.each([["gemini-helium"], ["gemini-4-hydrogen"]])(
    "sends %s the pre-001C body plus the two fields on the fail-open path",
    async (model) => {
      const policy = policyFor(model, null);
      expect(policy.maxOutputTokens).toBe(65536);
      const { body } = await capture(model, policy);
      expect(body).not.toContain("thinking");
      const legacy = body.replace(ceilingField(65536), "").replace(CACHE_FIELD, "");
      expect(sha256(legacy)).toBe(PRE_001C_BODY_SHA256);
      expect(legacy.length).toBe(PRE_001C_BODY_BYTES);
    },
  );

  it.each([["gemini-helium"], ["gemini-4-hydrogen"]])("sends %s `xhigh` with the 65,536 ceiling", async (model) => {
    const { body } = await capture(model, policyFor(model, "xhigh"));
    const parsed = JSON.parse(body);
    expect(parsed.generationConfig).toEqual({
      responseMimeType: "application/json",
      maxOutputTokens: 65536,
      thinkingConfig: { thinkingLevel: "xhigh" },
    });
    expect(parsed.cacheControl).toEqual({ mode: "OFF" });
    expect(Object.keys(parsed)).toEqual(["system_instruction", "contents", "generationConfig", "cacheControl"]);
  });
});
