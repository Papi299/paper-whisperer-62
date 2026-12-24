import { describe, it, expect } from "vitest";
import { resolveGeminiModel, DEFAULT_GEMINI_MODEL, usesGemini4Protocol } from "../geminiModel.ts";

describe("resolveGeminiModel", () => {
  it("falls back to the default alias when unset/empty/whitespace", () => {
    expect(resolveGeminiModel(undefined)).toBe(DEFAULT_GEMINI_MODEL);
    expect(resolveGeminiModel(null)).toBe(DEFAULT_GEMINI_MODEL);
    expect(resolveGeminiModel("")).toBe(DEFAULT_GEMINI_MODEL);
    expect(resolveGeminiModel("   ")).toBe(DEFAULT_GEMINI_MODEL);
  });

  it("falls back to Gemini Helium, an explicit stable model id — GEMINI-MODEL-UPGRADE-001A", () => {
    // Until 001A the fallback was the floating `gemini-flash-latest` alias,
    // which Google can repoint without notice and the price book cannot price.
    expect(DEFAULT_GEMINI_MODEL).toBe("gemini-helium");
    expect(DEFAULT_GEMINI_MODEL).not.toMatch(/latest/);
    // `gemini-4-helium` is in none of Google's pages.
    expect(DEFAULT_GEMINI_MODEL).not.toBe("gemini-4-helium");
  });

  it("gives the fallback the Gemini 4 protocol it was reviewed for", () => {
    expect(usesGemini4Protocol(DEFAULT_GEMINI_MODEL)).toBe(true);
    expect(usesGemini4Protocol(resolveGeminiModel(undefined))).toBe(true);
  });

  it("uses and trims a configured override", () => {
    expect(resolveGeminiModel("gemini-2.0-flash")).toBe("gemini-2.0-flash");
    expect(resolveGeminiModel("  gemini-x  ")).toBe("gemini-x");
  });
});
