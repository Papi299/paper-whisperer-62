// @vitest-environment node
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { build, type Plugin, type Rollup } from "vite";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * What Vite inlines into the browser bundle from the build environment.
 *
 * In a production build Vite replaces each static `import.meta.env.NAME`
 * with that one value. Any other use of `import.meta.env` (the whole
 * object, a computed `import.meta.env[name]`, destructuring, a spread)
 * makes Vite inline an object holding every `VITE_`-prefixed variable
 * present at build time. On Vercel that includes the `VITE_VERCEL_*`
 * deployment metadata (commit message, author, URLs), which no code reads.
 *
 * The first suite builds a small entry that calls the real
 * `src/lib/clientEnv.ts` the way `src/integrations/supabase/client.ts`
 * does, with Vite in production mode and synthetic values only, then runs
 * the output in a separate Node process with an empty environment. The
 * second suite checks the rest of the browser source for any use of
 * `import.meta.env` other than a static `.NAME` read.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const CLIENT_ENV = resolve(ROOT, "src/lib/clientEnv.ts");

// A: the two required, intentionally public values.
const REQUIRED = {
  VITE_SUPABASE_URL: "https://bundle-fixture-url.invalid",
  VITE_SUPABASE_PUBLISHABLE_KEY: "bundle-fixture-publishable-key",
} as const;
// B: VITE_-prefixed variables no code reads.
const UNREAD = {
  VITE_VERCEL_GIT_COMMIT_MESSAGE: "bundle-fixture-sentinel-vercel-metadata",
  VITE_SUPABASE_PROJECT_ID: "bundle-fixture-sentinel-unread-supabase",
  VITE_PAPERLUME_FUTURE_FLAG: "bundle-fixture-sentinel-future-variable",
} as const;
// C: an unprefixed variable, which Vite never exposes to client code.
const SERVER_ONLY = { PAPERLUME_SERVER_ONLY_FIXTURE: "bundle-fixture-sentinel-server-only" } as const;

const ENTRY_ID = "\0client-env-bundle-fixture";
const ENTRY_SOURCE = [
  `import { requireClientEnv } from ${JSON.stringify(CLIENT_ENV)};`,
  `const supabaseUrl = requireClientEnv("VITE_SUPABASE_URL");`,
  `const supabasePublishableKey = requireClientEnv("VITE_SUPABASE_PUBLISHABLE_KEY");`,
  `console.log(JSON.stringify({ supabaseUrl, supabasePublishableKey }));`,
].join("\n");

const fixtureEntry: Plugin = {
  name: "client-env-bundle-fixture",
  resolveId: (id) => (id === ENTRY_ID ? id : null),
  load: (id) => (id === ENTRY_ID ? ENTRY_SOURCE : null),
};

/** Production-mode Vite build of the fixture with each sentinel variable set as in `env` (absent means unset); returns all emitted text. */
async function buildWith(env: Record<string, string>): Promise<string> {
  vi.stubEnv("NODE_ENV", "production");
  for (const name of [...Object.keys(REQUIRED), ...Object.keys(UNREAD), ...Object.keys(SERVER_ONLY)]) {
    vi.stubEnv(name, env[name]);
  }
  try {
    const result = await build({
      configFile: false,
      root: ROOT,
      envDir: false, // no .env file is read: a developer's real .env.local stays out of the fixture
      publicDir: false,
      mode: "production",
      logLevel: "silent",
      plugins: [fixtureEntry],
      build: { write: false, modulePreload: false, rollupOptions: { input: ENTRY_ID } },
    });
    const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[];
    return outputs
      .flatMap((o) => o.output)
      .map((file) => (file.type === "chunk" ? file.code : String(file.source)))
      .join("\n");
  } finally {
    vi.unstubAllEnvs();
  }
}

/** Run the emitted module in a fresh Node process whose environment is empty. */
function run(code: string): { status: number | null; stdout: string; stderr: string } {
  const child = spawnSync(process.execPath, ["--input-type=module"], { input: code, env: {}, encoding: "utf8" });
  return { status: child.status, stdout: child.stdout, stderr: child.stderr };
}

/** Assertions every build must pass, whatever its required values. */
function expectNoUnreadEnvironment(output: string): void {
  for (const [name, value] of Object.entries({ ...UNREAD, ...SERVER_ONLY })) {
    expect(output, `value of ${name}`).not.toContain(value);
    expect(output, `name of ${name}`).not.toContain(name);
  }
  // Vite's whole-object form: a `const __vite_import_meta_env__ = {…}` object
  // literal with the built-in keys next to the VITE_ ones. (A bare "BASE_URL"
  // would also match inside "VITE_SUPABASE_URL", so match it as a key.)
  expect(output).not.toContain("__vite_import_meta_env__");
  expect(output).not.toMatch(/(?<![\w$])["']?(?:BASE_URL|MODE)["']?\s*:/);
}

describe("Vite production build of clientEnv.ts", () => {
  let output = "";

  beforeAll(async () => {
    output = await buildWith({ ...REQUIRED, ...UNREAD, ...SERVER_ONLY });
  }, 60_000);

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("inlines the two required values and no other environment value or name", () => {
    expect(output).toContain(REQUIRED.VITE_SUPABASE_URL);
    expect(output).toContain(REQUIRED.VITE_SUPABASE_PUBLISHABLE_KEY);
    expectNoUnreadEnvironment(output);
  });

  it("resolves each required name to its own value when the compiled module runs", () => {
    const result = run(output);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      supabaseUrl: REQUIRED.VITE_SUPABASE_URL,
      supabasePublishableKey: REQUIRED.VITE_SUPABASE_PUBLISHABLE_KEY,
    });
  });

  it("emits byte-identical output when only unread variables change", async () => {
    const changed = Object.fromEntries(Object.entries(UNREAD).map(([name, value]) => [name, `${value}-changed`]));
    const again = await buildWith({ ...REQUIRED, ...changed, ...SERVER_ONLY });
    expect(again).toBe(output);
  }, 60_000);

  it.each(Object.keys(REQUIRED) as (keyof typeof REQUIRED)[])(
    "without %s, still builds, inlines nothing unread, and throws the actionable error when the module initializes",
    async (missing) => {
      const env: Record<string, string> = { ...REQUIRED, ...UNREAD, ...SERVER_ONLY };
      delete env[missing];
      const partial = await buildWith(env);
      expectNoUnreadEnvironment(partial);

      const result = run(partial);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain(
        `Error: Missing required environment variable: ${missing}. ` +
          `Copy .env.example to .env.local and set ${missing}. ` +
          `See README.md → Local development.`,
      );
    },
    60_000,
  );
});

/**
 * Browser-executable source is the web app under `src/` and the extension
 * under `extension/src/`, tests excluded. Parsed with the TypeScript parser,
 * so comments and strings neither hide nor fake a use.
 */
describe("browser source reads import.meta.env only by static property name", () => {
  const BROWSER_ROOTS = ["src", "extension/src"];
  const isTestPath = (path: string) =>
    /(^|\/)(__tests__|test)\//.test(path) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);

  function listSources(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) return listSources(full);
      return /\.(ts|tsx|mts|cts)$/.test(entry) && !entry.endsWith(".d.ts") ? [full] : [];
    });
  }

  const isImportMetaEnv = (node: ts.Node): node is ts.PropertyAccessExpression =>
    ts.isPropertyAccessExpression(node) &&
    node.name.text === "env" &&
    ts.isMetaProperty(node.expression) &&
    node.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.expression.name.text === "meta";

  /** Every `import.meta.env` in the file that is not the object of a static `.NAME` read. */
  function wholeObjectUses(file: string): string[] {
    const source = readFileSync(file, "utf8");
    if (!source.includes("import.meta")) return [];
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const found: string[] = [];
    const visit = (node: ts.Node): void => {
      if (isImportMetaEnv(node)) {
        const parent = node.parent;
        const staticRead = ts.isPropertyAccessExpression(parent) && parent.expression === node;
        if (!staticRead) {
          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          found.push(`${relative(ROOT, file)}:${line} (${ts.SyntaxKind[parent.kind]})`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    return found;
  }

  it("has no whole-object, computed, destructured or aliased use", () => {
    const files = BROWSER_ROOTS.flatMap((dir) => listSources(resolve(ROOT, dir))).filter(
      (file) => !isTestPath(relative(ROOT, file)),
    );
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap(wholeObjectUses)).toEqual([]);
  });

  it("still finds clientEnv.ts's two static reads (the scan sees real code)", () => {
    const source = readFileSync(CLIENT_ENV, "utf8");
    const sf = ts.createSourceFile(CLIENT_ENV, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const names: string[] = [];
    const visit = (node: ts.Node): void => {
      if (isImportMetaEnv(node) && ts.isPropertyAccessExpression(node.parent)) names.push(node.parent.name.text);
      ts.forEachChild(node, visit);
    };
    visit(sf);
    expect(names).toEqual(["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"]);
  });
});
