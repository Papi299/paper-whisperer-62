/**
 * Tiny fail-fast validator for required Vite-client environment variables.
 *
 * Used at the top of `src/integrations/supabase/client.ts` so a
 * missing / empty value crashes at module load with an **actionable**
 * project-specific error message instead of an opaque upstream error from
 * `@supabase/supabase-js` (`supabaseUrl is required.` etc.).
 *
 * Scope: client only. This module does NOT read `process.env` and is NOT
 * used by Edge Functions — those read secrets via `Deno.env.get` and have
 * their own validation pattern (see `supabase/functions/<name>/index.ts`).
 *
 * The error message intentionally names the variable, points at the
 * `.env.example` → `.env.local` copy step, and references the README so a
 * fresh contributor knows exactly what to do without reading source.
 *
 * Split into two exports: `requireClientEnvValue` holds the pure
 * value-checking logic, and `requireClientEnv` is the production entry
 * point, which reads one supported variable and routes it through the
 * checker.
 */

/**
 * The custom client environment variables browser code may read. Both are
 * public by design (the project URL and the publishable key) and are
 * inlined into the bundle at build time.
 *
 * A new name needs its own static read in `requireClientEnv`, a test in
 * `__tests__/clientEnv.test.ts`, and a row in `docs/deployment.md` §3.1.
 */
export type RequiredClientEnvName = "VITE_SUPABASE_URL" | "VITE_SUPABASE_PUBLISHABLE_KEY";

/**
 * Pure value-checker. Throws an actionable error if `value` is not a
 * non-empty string (after `.trim()`); otherwise returns `value` unchanged.
 */
export function requireClientEnvValue(name: string, value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(
      `Missing required environment variable: ${name}. ` +
        `Copy .env.example to .env.local and set ${name}. ` +
        `See README.md → Local development.`,
    );
  }
  return value;
}

/**
 * Production entry point. Reads the named variable with a static
 * `import.meta.env.<NAME>` property access and routes the value through
 * `requireClientEnvValue`. Call at module top-level (not lazily inside a
 * function) so the fail-fast happens as early as possible — ideally before
 * the React tree mounts.
 *
 * Why one static read per name: in a production build Vite replaces
 * `import.meta.env.VITE_SUPABASE_URL` with that single value. Any use of
 * the whole `import.meta.env` object, including a computed
 * `import.meta.env[name]`, makes Vite inline an object holding every
 * `VITE_`-prefixed variable present at build time instead: Vercel's
 * `VITE_VERCEL_*` deployment metadata and variables no code reads.
 * `__tests__/clientEnv.bundle.test.ts` builds this module with Vite and
 * fails if any unread variable reaches the output.
 *
 * A name outside `RequiredClientEnvName` is refused; it never reaches
 * `import.meta.env`.
 */
export function requireClientEnv(name: RequiredClientEnvName): string {
  switch (name) {
    case "VITE_SUPABASE_URL":
      return requireClientEnvValue(name, import.meta.env.VITE_SUPABASE_URL);
    case "VITE_SUPABASE_PUBLISHABLE_KEY":
      return requireClientEnvValue(name, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);
    default:
      return refuseUnsupportedClientEnv(name);
  }
}

/**
 * The `never` parameter makes the switch above exhaustive at compile time:
 * a name added to `RequiredClientEnvName` without its own case is a type
 * error. At run time it is the refusal for a name that bypassed the type.
 */
function refuseUnsupportedClientEnv(name: never): never {
  throw new Error(
    `Unsupported client environment variable: ${String(name)}. ` +
      `requireClientEnv reads only VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY; ` +
      `a new variable needs its own static read in src/lib/clientEnv.ts.`,
  );
}
