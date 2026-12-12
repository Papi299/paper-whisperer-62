import { afterEach, describe, it, expect, vi } from "vitest";

import { requireClientEnv, requireClientEnvValue, type RequiredClientEnvName } from "../clientEnv";

/**
 * Tests for the client-env fail-fast helper: first the pure
 * value-checking core, `requireClientEnvValue`, then the production entry
 * point, `requireClientEnv`, which reads the environment.
 *
 * The error message contract is deliberately asserted piece-by-piece —
 * the message MUST mention the variable name, the `.env.example` →
 * `.env.local` copy step, and the README pointer so a fresh contributor
 * can act on it without reading source. If the message is reworded, the
 * pieces below must remain present.
 *
 * What these tests cannot show is what Vite inlines into a production
 * bundle; `clientEnv.bundle.test.ts` builds the module to check that.
 */
describe("requireClientEnvValue", () => {
  it("returns the value when a non-empty string is provided", () => {
    expect(requireClientEnvValue("VITE_SUPABASE_URL", "https://example.supabase.co")).toBe(
      "https://example.supabase.co",
    );
  });

  it("throws an actionable error when the value is undefined", () => {
    expect(() =>
      requireClientEnvValue("VITE_SUPABASE_URL", undefined),
    ).toThrowError(/VITE_SUPABASE_URL/);

    // The full message contract — all four pieces must be present.
    try {
      requireClientEnvValue("VITE_SUPABASE_URL", undefined);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      expect(message).toContain("VITE_SUPABASE_URL");
      expect(message).toContain(".env.example");
      expect(message).toContain(".env.local");
      expect(message).toContain("Local development");
    }
  });

  it("throws an actionable error when the value is an empty string", () => {
    expect(() => requireClientEnvValue("VITE_SUPABASE_PUBLISHABLE_KEY", "")).toThrowError(
      /VITE_SUPABASE_PUBLISHABLE_KEY/,
    );
  });

  it("throws when the value is whitespace-only (treated as empty)", () => {
    expect(() => requireClientEnvValue("VITE_SUPABASE_URL", "   ")).toThrowError(
      /VITE_SUPABASE_URL/,
    );
  });
});

/**
 * The production entry point, read through `vi.stubEnv`, which sets the
 * value `import.meta.env` returns under Vitest. Every value is synthetic.
 */
describe("requireClientEnv", () => {
  const NAMES: readonly RequiredClientEnvName[] = ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"];
  const URL_VALUE = "https://unit-fixture-url.invalid";
  const KEY_VALUE = "unit-fixture-publishable-key";

  /** The exact message `requireClientEnvValue` throws for `name`. */
  const missingMessage = (name: string) =>
    `Missing required environment variable: ${name}. ` +
    `Copy .env.example to .env.local and set ${name}. ` +
    `See README.md → Local development.`;

  function stubBoth(url: string | undefined = URL_VALUE, key: string | undefined = KEY_VALUE): void {
    vi.stubEnv("VITE_SUPABASE_URL", url);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", key);
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns each supported variable's own value", () => {
    stubBoth();
    expect(requireClientEnv("VITE_SUPABASE_URL")).toBe(URL_VALUE);
    expect(requireClientEnv("VITE_SUPABASE_PUBLISHABLE_KEY")).toBe(KEY_VALUE);
  });

  it("never answers one name with the other variable's value", () => {
    // The two values are exchanged: each name must still follow its own variable.
    stubBoth(KEY_VALUE, URL_VALUE);
    expect(requireClientEnv("VITE_SUPABASE_URL")).toBe(KEY_VALUE);
    expect(requireClientEnv("VITE_SUPABASE_PUBLISHABLE_KEY")).toBe(URL_VALUE);
  });

  it.each(NAMES)("throws the actionable error when %s is missing and the other is set", (name) => {
    stubBoth();
    vi.stubEnv(name, undefined);
    expect(() => requireClientEnv(name)).toThrowError(new Error(missingMessage(name)));
    const other = NAMES.find((n) => n !== name) as RequiredClientEnvName;
    expect(requireClientEnv(other)).toBe(other === "VITE_SUPABASE_URL" ? URL_VALUE : KEY_VALUE);
  });

  it.each(NAMES.flatMap((name) => ["", " ", "\t\n "].map((value) => [name, value] as const)))(
    "rejects %s set to the empty or whitespace-only value %j",
    (name, value) => {
      stubBoth();
      vi.stubEnv(name, value);
      expect(() => requireClientEnv(name)).toThrowError(new Error(missingMessage(name)));
    },
  );

  it.each(NAMES)("returns a valid %s exactly as set, without trimming it", (name) => {
    const padded = `  ${name === "VITE_SUPABASE_URL" ? URL_VALUE : KEY_VALUE} `;
    stubBoth();
    vi.stubEnv(name, padded);
    expect(requireClientEnv(name)).toBe(padded);
  });

  it("refuses a name outside the contract, without returning any environment value", () => {
    stubBoth();
    const unrelated = {
      VITE_SUPABASE_PROJECT_ID: "unit-fixture-unrelated-supabase-sentinel",
      VITE_VERCEL_GIT_COMMIT_MESSAGE: "unit-fixture-vercel-metadata-sentinel",
      VITE_PAPERLUME_FUTURE_FLAG: "unit-fixture-future-variable-sentinel",
    };
    for (const [name, value] of Object.entries(unrelated)) vi.stubEnv(name, value);

    const refused = [...Object.keys(unrelated), "MODE", "BASE_URL", "DEV", "toString", "constructor", "__proto__", ""];
    for (const name of refused) {
      let thrown: unknown;
      let returned: unknown;
      try {
        returned = requireClientEnv(name as RequiredClientEnvName);
      } catch (err) {
        thrown = err;
      }
      expect(returned, name).toBeUndefined();
      expect(thrown, name).toEqual(
        new Error(
          `Unsupported client environment variable: ${name}. ` +
            "requireClientEnv reads only VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY; " +
            "a new variable needs its own static read in src/lib/clientEnv.ts.",
        ),
      );
      for (const sentinel of [...Object.values(unrelated), URL_VALUE, KEY_VALUE]) {
        expect((thrown as Error).message, name).not.toContain(sentinel);
      }
    }
  });

  it("accepts only the two supported names at compile time", () => {
    // `npm run typecheck` (tsconfig.app.json includes src/) checks these
    // directives; Vitest's transpilation does not. Each line is an error
    // for one reason only: the argument is not a RequiredClientEnvName.
    stubBoth();
    // @ts-expect-error VITE_SUPABASE_PROJECT_ID is not a supported name
    expect(() => requireClientEnv("VITE_SUPABASE_PROJECT_ID")).toThrowError(/^Unsupported client environment variable/);
    const anyString: string = "VITE_SUPABASE_URL";
    // @ts-expect-error a plain string is not a supported name, even when its value is one
    expect(requireClientEnv(anyString)).toBe(URL_VALUE);
  });
});
