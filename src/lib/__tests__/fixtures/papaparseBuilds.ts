import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { vi } from "vitest";

/**
 * The two builds of PapaParse that the installed package ships, loaded side by
 * side for the CSV import suites.
 *
 * The package names two entry files. `main` is `papaparse.js`: Vitest resolves
 * `import Papa from "papaparse"` to it, so it is the file the rest of the unit
 * suite runs. `browser` is `papaparse.min.js`: the web build's resolver prefers
 * that field, so it is the file the application bundle ships. A suite that
 * imports only the package name therefore never executes the shipped file. The
 * suites that use this module run their cases against both.
 *
 * Both files are found through the package's own `main` and `browser` fields,
 * not by a name written here, and are loaded with Node's `require`, which
 * shares its module cache with Vitest's import of the package. `ordinary` is
 * therefore the very object `importParsers.ts` calls;
 * `csvImport.contract.test.ts` checks that.
 */

type PapaModule = typeof import("papaparse");

const requireFromHere = createRequire(import.meta.url);
const manifestPath = requireFromHere.resolve("papaparse/package.json");
const manifest = requireFromHere(manifestPath) as { version: string; main: string; browser: string };
const load = (file: string) => requireFromHere(join(dirname(manifestPath), file)) as PapaModule;

/** The installed package's version and the two entry files it names. */
export const PAPAPARSE_PACKAGE = { version: manifest.version, main: manifest.main, browser: manifest.browser } as const;

/** `papaparse.js`, the build this unit suite imports. */
export const ordinary = load(manifest.main);
/** `papaparse.min.js`, the build the web bundle ships. */
export const minified = load(manifest.browser);

export const BUILDS = [
  { file: manifest.main, role: "the build this suite imports", build: ordinary },
  { file: manifest.browser, role: "the build the web bundle ships", build: minified },
] as const;

/** The options `parseCSV` passes to `Papa.parse`; `csvImport.contract.test.ts` checks that they still match. */
export const paperlumeCsvOptions = () => ({
  header: true as const,
  skipEmptyLines: true as const,
  transformHeader: (header: string) => header.trim(),
});

type LooseParse = (input: unknown, config?: unknown) => unknown;

/**
 * For the current test, makes the `Papa.parse` call inside `parseCSV` run on
 * `build`, and watches both builds.
 *
 * `parseCSV` calls `parse` on `ordinary`. For the minified build that call is
 * handed on, unchanged, to `minified.parse`, whose result goes back to
 * `parseCSV`; for the ordinary build nothing is replaced. `expectRouted` then
 * fails unless `parseCSV` reached the library and only `build` did the parsing.
 * Undo with `vi.restoreAllMocks()`.
 */
export function routeParseCsvTo(build: PapaModule) {
  const viaMain = vi.spyOn(ordinary, "parse");
  const viaBrowser = vi.spyOn(minified, "parse");
  if (build === minified) {
    viaMain.mockImplementation(((input: unknown, config?: unknown) =>
      (minified.parse as LooseParse)(input, config)) as unknown as PapaModule["parse"]);
  }
  return {
    /** How many times `parseCSV` has called the library since the route was set. */
    calls: () => viaMain.mock.calls.length,
    expectRouted: () => {
      const main = viaMain.mock.calls.length;
      const browser = viaBrowser.mock.calls.length;
      if (main === 0) throw new Error("parseCSV did not call the PapaParse build this suite watches");
      if (build === minified && browser !== main) throw new Error(`expected ${main} parse(s) on ${manifest.browser}, saw ${browser}`);
      if (build === ordinary && browser !== 0) throw new Error(`expected no parse on ${manifest.browser}, saw ${browser}`);
    },
  };
}
