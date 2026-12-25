import { describe, it, expect } from "vitest";
import {
  resolveGeminiModel,
  DEFAULT_GEMINI_MODEL,
  usesGemini4Protocol,
  geminiModelAcceptsLevel,
} from "../geminiModel.ts";

// Every way GEMINI_MODEL can be "not set": the resolver must fall back for each.
const UNSET_VALUES: ReadonlyArray<string | undefined | null> = [undefined, null, "", "   ", "\t", "\n", " \t\n "];

describe("resolveGeminiModel", () => {
  it("falls back to the default when unset/empty/whitespace", () => {
    for (const value of UNSET_VALUES) {
      expect(resolveGeminiModel(value)).toBe(DEFAULT_GEMINI_MODEL);
    }
  });

  it("falls back to Gemini Hydrogen, an explicit stable model id — GEMINI-HYDROGEN-ONLY-001D", () => {
    // Until 001A the fallback was the floating `gemini-flash-latest` alias,
    // which Google can repoint without notice and the price book cannot price.
    // 001A made it `gemini-helium`; 001D abandoned Helium for Hydrogen.
    expect(DEFAULT_GEMINI_MODEL).toBe("gemini-4-hydrogen");
    expect(DEFAULT_GEMINI_MODEL).not.toMatch(/latest/);
    for (const value of UNSET_VALUES) {
      expect(resolveGeminiModel(value)).toBe("gemini-4-hydrogen");
    }
  });

  it("never resolves to Gemini Helium unless an operator names it explicitly", () => {
    // The owner abandoned Helium (001D): no fallback or implicit path reaches it.
    expect(DEFAULT_GEMINI_MODEL).not.toMatch(/helium/i);
    for (const value of UNSET_VALUES) {
      expect(resolveGeminiModel(value)).not.toMatch(/helium/i);
    }
    expect(resolveGeminiModel("gemini-4-hydrogen")).not.toMatch(/helium/i);
    expect(resolveGeminiModel("gemini-3.5-flash")).not.toMatch(/helium/i);
  });

  it("gives the fallback the Gemini 4 protocol it was reviewed for", () => {
    expect(usesGemini4Protocol(DEFAULT_GEMINI_MODEL)).toBe(true);
    expect(usesGemini4Protocol(resolveGeminiModel(undefined))).toBe(true);
  });

  it("uses an explicit Gemini Hydrogen value as written", () => {
    expect(resolveGeminiModel("gemini-4-hydrogen")).toBe("gemini-4-hydrogen");
    expect(resolveGeminiModel("  gemini-4-hydrogen\n")).toBe("gemini-4-hydrogen");
  });

  it("keeps an explicit Gemini Flash value working until the operator switches GEMINI_MODEL", () => {
    // Production sets gemini-3.5-flash until the Hydrogen canaries pass; the
    // new fallback must not override a value that is set.
    expect(resolveGeminiModel("gemini-3.5-flash")).toBe("gemini-3.5-flash");
    expect(resolveGeminiModel(" gemini-3.5-flash ")).toBe("gemini-3.5-flash");
    expect(usesGemini4Protocol(resolveGeminiModel("gemini-3.5-flash"))).toBe(false);
  });

  it("uses and trims a configured override", () => {
    expect(resolveGeminiModel("gemini-2.0-flash")).toBe("gemini-2.0-flash");
    expect(resolveGeminiModel("  gemini-x  ")).toBe("gemini-x");
  });
});

describe("Gemini Hydrogen thinking levels on the wire", () => {
  it("sends exactly low, medium, high and xhigh to the fallback", () => {
    for (const level of ["low", "medium", "high", "xhigh"]) {
      expect(geminiModelAcceptsLevel(DEFAULT_GEMINI_MODEL, level)).toBe(true);
    }
  });

  it("never sends minimal, max, off or none to it", () => {
    for (const level of ["minimal", "max", "off", "none", ""]) {
      expect(geminiModelAcceptsLevel(DEFAULT_GEMINI_MODEL, level)).toBe(false);
    }
  });
});
