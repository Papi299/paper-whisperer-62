// @vitest-environment node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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
 * second suite checks that each fixture build receives only the fixture's
 * own variables. The third checks the rest of the browser source for any use
 * of `import.meta.env` other than a static `.NAME` read.
 *
 * No failure message prints the compiled output, and from a child process's
 * stderr only the `Error:` lines: Node also prints the failing source line
 * there, which for a minified bundle is the whole bundle.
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
// Set outside the fixture, as a CI job's variable or a developer's .env.local would be.
const AMBIENT = { name: "VITE_BUNDLE_FIXTURE_AMBIENT", value: "bundle-fixture-sentinel-ambient" } as const;

const FIXTURE_NAMES = [...Object.keys(REQUIRED), ...Object.keys(UNREAD), ...Object.keys(SERVER_ONLY)];
const VITE_PREFIX = "VITE_"; // Vite's default envPrefix; the fixture sets no other

const ENTRY_ID = "\0client-env-bundle-fixture";
const CLIENT_ENV_ENTRY = [
  `import { requireClientEnv } from ${JSON.stringify(CLIENT_ENV)};`,
  `const supabaseUrl = requireClientEnv("VITE_SUPABASE_URL");`,
  `const supabasePublishableKey = requireClientEnv("VITE_SUPABASE_PUBLISHABLE_KEY");`,
  `console.log(JSON.stringify({ supabaseUrl, supabasePublishableKey }));`,
].join("\n");
// Reads the whole object, as requireClientEnv did before it read each name
// statically, so the build inlines every variable Vite received.
const WHOLE_ENV_PROBE_ENTRY = "console.log(JSON.stringify(import.meta.env));";

function fixtureEntry(source: string): Plugin {
  return {
    name: "client-env-bundle-fixture",
    resolveId: (id) => (id === ENTRY_ID ? id : null),
    load: (id) => (id === ENTRY_ID ? source : null),
  };
}

/**
 * Runs `operation` with every inherited VITE_ variable removed, NODE_ENV set
 * to production, and each name in `env` set to its value (undefined: unset).
 * Vite's loadEnv copies every VITE_ variable in process.env even with
 * envDir: false, and Vitest copies the VITE_ entries of the project's .env
 * files into process.env. Without this, a CI job's variables or a
 * developer's .env.local would reach the build. Afterwards process.env is put
 * back exactly as it was, whether `operation` resolves or throws. Tests in a
 * file run one at a time, so no other test sees the temporary state.
 */
async function withFixtureEnv<T>(env: Record<string, string | undefined>, operation: () => Promise<T>): Promise<T> {
  const original = new Map(Object.entries(process.env));
  try {
    for (const name of Object.keys(process.env)) {
      if (name.startsWith(VITE_PREFIX)) delete process.env[name];
    }
    process.env.NODE_ENV = "production";
    for (const [name, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    return await operation();
  } finally {
    for (const name of Object.keys(process.env)) {
      if (!original.has(name)) delete process.env[name];
    }
    for (const [name, value] of original) {
      if (value !== undefined && process.env[name] !== value) process.env[name] = value;
    }
  }
}

/** Production-mode Vite build of `source` with each fixture variable set as in `env` (absent means unset); returns all emitted text. */
async function buildWith(env: Record<string, string>, source = CLIENT_ENV_ENTRY): Promise<string> {
  const fixtureEnv = Object.fromEntries(FIXTURE_NAMES.map((name) => [name, env[name]]));
  return withFixtureEnv(fixtureEnv, async () => {
    const result = await build({
      configFile: false,
      root: ROOT,
      envDir: false, // no .env file is read; inherited VITE_ variables are removed by withFixtureEnv
      publicDir: false,
      mode: "production",
      logLevel: "silent",
      plugins: [fixtureEntry(source)],
      build: { write: false, modulePreload: false, rollupOptions: { input: ENTRY_ID } },
    });
    const outputs = (Array.isArray(result) ? result : [result]) as Rollup.RollupOutput[];
    return outputs
      .flatMap((o) => o.output)
      .map((file) => (file.type === "chunk" ? file.code : String(file.source)))
      .join("\n");
  });
}

/** Run the emitted module in a fresh Node process whose environment is empty. */
function run(code: string): { status: number | null; stdout: string; stderr: string } {
  const child = spawnSync(process.execPath, ["--input-type=module"], { input: code, env: {}, encoding: "utf8" });
  return { status: child.status, stdout: child.stdout, stderr: child.stderr };
}

/** The `Error:` lines of a child's stderr, for a failure message without the bundle line Node prints above them. */
function errorLines(stderr: string): string {
  return stderr
    .split("\n")
    .filter((line) => /^\w*Error\b/.test(line))
    .map((line) => line.slice(0, 300))
    .join(" | ");
}

/** Size and SHA-256 prefix: names a build output in a failure message without printing it. */
function digest(text: string): string {
  return `${Buffer.byteLength(text)} B, sha256 ${createHash("sha256").update(text).digest("hex").slice(0, 16)}`;
}

/** Names whose value in process.env differs from `before`; values are never reported. */
function changedNames(before: ReadonlyMap<string, string | undefined>): string[] {
  const names = new Set([...before.keys(), ...Object.keys(process.env)]);
  return [...names].filter((name) => before.get(name) !== process.env[name]).sort();
}

/** Assertions every build must pass, whatever its required values. */
function expectNoUnreadEnvironment(output: string): void {
  for (const [name, value] of Object.entries({ ...UNREAD, ...SERVER_ONLY })) {
    expect(output.includes(value), `compiled output contains the value of ${name}`).toBe(false);
    expect(output.includes(name), `compiled output contains the name ${name}`).toBe(false);
  }
  // Vite's whole-object form: a `const __vite_import_meta_env__ = {…}` object
  // literal with the built-in keys next to the VITE_ ones. (A bare "BASE_URL"
  // would also match inside "VITE_SUPABASE_URL", so match it as a key.)
  expect(output.includes("__vite_import_meta_env__"), "compiled output contains __vite_import_meta_env__").toBe(false);
  expect(
    /(?<![\w$])["']?(?:BASE_URL|MODE)["']?\s*:/.test(output),
    "compiled output has a BASE_URL or MODE object key",
  ).toBe(false);
}

describe("Vite production build of clientEnv.ts", () => {
  let output = "";

  beforeAll(async () => {
    output = await buildWith({ ...REQUIRED, ...UNREAD, ...SERVER_ONLY });
  }, 60_000);

  it("inlines the two required values and no other environment value or name", () => {
    for (const [name, value] of Object.entries(REQUIRED)) {
      expect(output.includes(value), `compiled output contains the value of ${name}`).toBe(true);
    }
    expectNoUnreadEnvironment(output);
  });

  it("resolves each required name to its own value when the compiled module runs", () => {
    const result = run(output);
    expect(result.stderr === "", `compiled module wrote to stderr: ${errorLines(result.stderr)}`).toBe(true);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      supabaseUrl: REQUIRED.VITE_SUPABASE_URL,
      supabasePublishableKey: REQUIRED.VITE_SUPABASE_PUBLISHABLE_KEY,
    });
  });

  it("emits byte-identical output when only unread variables change", async () => {
    const changed = Object.fromEntries(Object.entries(UNREAD).map(([name, value]) => [name, `${value}-changed`]));
    const again = await buildWith({ ...REQUIRED, ...changed, ...SERVER_ONLY });
    expect(again === output, `rebuilt output differs: ${digest(output)} before, ${digest(again)} after`).toBe(true);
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
      const expected =
        `Error: Missing required environment variable: ${missing}. ` +
        `Copy .env.example to .env.local and set ${missing}. ` +
        `See README.md → Local development.`;
      expect(result.stderr.includes(expected), `stderr error lines: ${errorLines(result.stderr)}`).toBe(true);
    },
    60_000,
  );
});

describe("the fixture build's environment", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("holds the fixture's VITE_ variables and no other, and is restored afterwards", async () => {
    vi.stubEnv(AMBIENT.name, AMBIENT.value);
    const before = new Map(Object.entries(process.env));
    const probe = await buildWith({ ...REQUIRED, ...UNREAD, ...SERVER_ONLY }, WHOLE_ENV_PROBE_ENTRY);
    const changed = changedNames(before);

    const result = run(probe);
    expect(result.status, `probe failed: ${errorLines(result.stderr)}`).toBe(0);
    const received = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(
      Object.keys(received).filter((name) => name.startsWith(VITE_PREFIX)).sort(),
      "VITE_ names the build received",
    ).toEqual([...Object.keys(REQUIRED), ...Object.keys(UNREAD)].sort());
    for (const [name, value] of Object.entries({ ...REQUIRED, ...UNREAD })) {
      expect(received[name] === value, `the build received the synthetic value of ${name}`).toBe(true);
    }
    expect(probe.includes(AMBIENT.value), `compiled probe contains the value of ${AMBIENT.name}`).toBe(false);
    expect(changed, "variables left changed after the build").toEqual([]);
  }, 60_000);

  it("is restored when an operation inside it throws", async () => {
    vi.stubEnv(AMBIENT.name, AMBIENT.value);
    const before = new Map(Object.entries(process.env));
    const failure = new Error("controlled fixture failure");
    let inside: string[] = [];
    await expect(
      withFixtureEnv({ VITE_SUPABASE_URL: REQUIRED.VITE_SUPABASE_URL }, async () => {
        inside = Object.keys(process.env).filter((name) => name.startsWith(VITE_PREFIX));
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(inside, "VITE_ names inside the fixture").toEqual(["VITE_SUPABASE_URL"]);
    expect(changedNames(before), "variables left changed after the failure").toEqual([]);
  });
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
