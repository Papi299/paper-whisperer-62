/**
 * PaperLume's one dependency patch: `@radix-ui/react-dismissable-layer` 1.1.10.
 *
 * ## The defect
 *
 * DismissableLayer is the layer stack under every Radix Dialog, AlertDialog,
 * Sheet, Popover, DropdownMenu, Select and Tooltip in the app. On Escape, each
 * layer asks "am I the top layer?" with `index === context.layers.size - 1`,
 * where `index` was computed during that layer's last render. Every change to
 * the stack (a layer registering, or a lower layer leaving) makes those indices
 * stale until a re-render that Radix requests with `force({})` from a passive
 * effect. Under React 18 that re-render runs in a later Scheduler task. An
 * Escape that arrives in between is ignored by every layer (the overlay stays
 * open), or, when a layer below two others leaves, taken by the wrong layer.
 * Reported upstream as radix-ui/primitives#4253 (the ignore) and #4143 (in
 * 1.1.19, an Escape during registration closes the layer underneath instead).
 * None of the releases checked on 2026-12-11 (1.1.11, 1.1.20, 1.2.3 and 1.2.4,
 * npm's latest) decides at event time.
 *
 * ## The change
 *
 * One line in each distribution file (ESM `dist/index.mjs`, CommonJS
 * `dist/index.js`): decide "top layer" from the live layer set at event time.
 *
 *     - const isHighestLayer = index === context.layers.size - 1;
 *     + const isHighestLayer = node !== null && Array.from(context.layers).pop() === node; // …
 *
 * The replacement keeps the line count, so the package's source maps stay
 * aligned for every other line. Nothing else in the package changes: listener
 * registration and phase, `onEscapeKeyDown`, the `defaultPrevented` check,
 * `onDismiss`, pointer-down-outside, focus-outside and branch handling are as
 * shipped.
 *
 * ## Why exact hashes
 *
 * The patch is applied to bytes that were reviewed, never to whatever happens to
 * be installed. Each target file must be byte-identical to the reviewed 1.1.10
 * original (then it is patched) or to the reviewed patched file (then nothing is
 * written). Any other version, file layout, file content or number of installed
 * copies is refused before a single file is written, with a non-zero exit. The
 * installed bytes are therefore NOT the registry tarball's bytes; the lockfile
 * integrity still describes the tarball as downloaded.
 *
 * ## The filesystem boundary
 *
 * The script writes only the two distribution files of the one installed copy,
 * and only in an ordinary npm layout. It checks all of the following before
 * the first write:
 *
 * - The repository root is resolved to its real path, so a link above it (such
 *   as macOS's `/var` or `/tmp`) is fine. Below it, `node_modules`,
 *   `@radix-ui`, the package folder and `dist` must be real folders, and
 *   `package.json` and both targets regular files. A symbolic link on that path
 *   is refused, never followed.
 * - Discovery fails closed. A package without a nested `node_modules` is the
 *   normal case. A folder that cannot be read, something other than a folder
 *   where a nested `node_modules` belongs, or a symbolic link anywhere in
 *   `node_modules` outside dot-folders such as `.bin` is refused, because it
 *   could hide a copy. npm creates such links only for workspaces, `file:`
 *   folder dependencies and `npm link`, none of which this repository uses.
 *   pnpm and Yarn layouts are not supported.
 * - Each file is replaced through a new temporary file beside it, with a random
 *   name, created exclusively (`O_CREAT | O_EXCL`). If anything, a link
 *   included, already has that name, the write fails; nothing is followed or
 *   truncated. The temporary file gets the target's permission bits and is then
 *   renamed over the target. That is atomic on one file system and replaces the
 *   regular file itself. If a step fails, only that temporary file is removed.
 *
 * This guards against an unexpected local installation layout. It does not
 * guard against another process changing these folders while the script runs.
 *
 * ## Who calls this
 *
 * - `scripts/patch-radix-dismissable-layer.mjs`, run by npm as `postinstall`.
 * - `vite.config.ts`, which refuses to serve or build unless the installed state
 *   is "patched", and keys Vite's dependency pre-bundle cache to the installed
 *   bytes.
 * - `scripts/lib/__tests__/radix-dismissable-layer-patch.test.mjs`.
 *
 * Retire the patch (delete this file, the CLI, the `postinstall` entry and the
 * Vite guard) only when an upstream release passes
 * `src/components/ui/__tests__/dismissableLayerEscape.test.tsx` and the overlay
 * E2E specs unpatched; see docs/dependency-security.md, "Patched dependency".
 *
 * Node built-ins only: no network access, no timestamps, no environment input.
 * Temporary file names are random.
 */

import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  fchmodSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export const PACKAGE_NAME = "@radix-ui/react-dismissable-layer";
export const PACKAGE_VERSION = "1.1.10";
/** Where the one reviewed copy lives, relative to the repository root. */
export const PACKAGE_PATH = path.join("node_modules", "@radix-ui", "react-dismissable-layer");

/** The exact line replaced in both distribution files (indentation and newline included). */
export const REPLACEMENT = Object.freeze({
  original: "      const isHighestLayer = index === context.layers.size - 1;\n",
  patched:
    "      const isHighestLayer = node !== null && Array.from(context.layers).pop() === node; // PaperLume patch: scripts/lib/radix-dismissable-layer-patch.mjs\n",
});

/** Both distribution entry points named by the package's `exports` map. */
export const TARGETS = Object.freeze([
  Object.freeze({
    file: "dist/index.mjs",
    format: "ESM (exports.import)",
    originalSha256: "d2d3dd4b6aa52fa4c72e8ba1eecc01f098e312faf3590ad4660d6a5909e1e92d",
    patchedSha256: "7a92d427ae5cb97db0a36ec31f73c31159071f1085990d8cfc0734d77a1c1635",
  }),
  Object.freeze({
    file: "dist/index.js",
    format: "CommonJS (exports.require)",
    originalSha256: "013b2b2519cd9d46a00a494a25e5d3bd7589708623a8fa563dd30e8bec7cf91d",
    patchedSha256: "a50cceac5ff249757f77353c058ee8985e5cade0be3cacb69f18e6000e1fe6e8",
  }),
]);

const TEMP_SUFFIX = ".paperlume-patch.tmp";
const REINSTALL = "Reinstall the dependencies: rm -rf node_modules && npm ci";

/**
 * The reviewed copy's path below the repository root, and what each entry on it
 * must be: a real folder or a regular file, as `lstat` sees it.
 */
const LAYOUT = Object.freeze([
  { path: "node_modules", kind: "folder" },
  { path: path.dirname(PACKAGE_PATH), kind: "folder" },
  { path: PACKAGE_PATH, kind: "folder" },
  { path: path.join(PACKAGE_PATH, "package.json"), kind: "file" },
  { path: path.join(PACKAGE_PATH, "dist"), kind: "folder" },
  ...TARGETS.map((target) => ({ path: path.join(PACKAGE_PATH, target.file), kind: "file" })),
]);

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * What is at `file`, without following a symbolic link there: "folder", "file",
 * "symbolic link", "special file", "missing", or "error CODE" when it cannot be
 * inspected.
 */
function kindOf(file) {
  try {
    const stats = lstatSync(file);
    if (stats.isSymbolicLink()) return "symbolic link";
    if (stats.isDirectory()) return "folder";
    if (stats.isFile()) return "file";
    return "special file";
  } catch (error) {
    return error.code === "ENOENT" ? "missing" : `error ${error.code ?? error.name}`;
  }
}

function linkProblem(relative) {
  return (
    `${relative} is a symbolic link. This script follows no links: an ordinary npm install creates none outside ` +
    `dot-folders such as .bin (npm links only workspaces, file: dependencies and npm link, which this repository ` +
    `does not use), and a linked entry could hide a copy of ${PACKAGE_NAME} from this check or lead its writes ` +
    `outside the package. ${REINSTALL}`
  );
}

/** "X is missing", "X is a file, not a folder" and so on; links have `linkProblem`. */
function mismatch(relative, kind, expected) {
  if (kind === "missing") return `${relative} is missing`;
  if (kind.startsWith("error ")) return `cannot inspect ${relative} (${kind.slice("error ".length)})`;
  return `${relative} is a ${kind}, not ${expected === "folder" ? "a folder" : "a regular file"}`;
}

/**
 * The entries of one folder of the walk. Only a nested `node_modules` may be
 * absent. Anything else that is not a readable, real folder is a problem, never
 * an empty folder.
 */
function listFolder(root, relative, problems, mayBeAbsent) {
  const kind = kindOf(path.join(root, relative));
  if (kind === "missing" && mayBeAbsent) return [];
  if (kind !== "folder") {
    problems.push(
      kind === "symbolic link"
        ? linkProblem(relative)
        : `${mismatch(relative, kind, "folder")}, so a copy of ${PACKAGE_NAME} in it cannot be ruled out.`,
    );
    return [];
  }
  try {
    return readdirSync(path.join(root, relative), { withFileTypes: true });
  } catch (error) {
    problems.push(
      `cannot read ${relative} (${error.code ?? error.name}), so a copy of ${PACKAGE_NAME} in it cannot be ruled out.`,
    );
    return [];
  }
}

/**
 * Every installed copy of the package, as paths relative to the repository root.
 *
 * Walks `node_modules` the way npm lays it out: package folders, scope folders
 * (`@scope/name`) and the `node_modules` nested in any package. Entries whose
 * names start with a dot, such as `.bin` and Vite's `.vite`, are skipped. A
 * second copy would be a revision this script never reviewed, left unpatched;
 * reporting it is what makes partial coverage visible.
 *
 * Fails closed: instead of returning a list that might be incomplete, it throws
 * an Error whose `problems` names every folder it could not read and every
 * symbolic link it met (see "The filesystem boundary" above).
 */
export function findInstances(root) {
  const canonicalRoot = realpathSync(root);
  const found = [];
  const problems = [];
  const pending = ["node_modules"];
  while (pending.length > 0) {
    const nodeModules = pending.pop();
    for (const entry of listFolder(canonicalRoot, nodeModules, problems, true)) {
      if (entry.name.startsWith(".")) continue;
      const entryPath = path.join(nodeModules, entry.name);
      if (entry.isSymbolicLink()) {
        problems.push(linkProblem(entryPath));
        continue;
      }
      if (!entry.isDirectory()) continue;
      if (!entry.name.startsWith("@")) {
        pending.push(path.join(entryPath, "node_modules"));
        continue;
      }
      for (const scoped of listFolder(canonicalRoot, entryPath, problems, false)) {
        if (scoped.name.startsWith(".")) continue;
        const packageDir = path.join(entryPath, scoped.name);
        if (scoped.isSymbolicLink()) {
          problems.push(linkProblem(packageDir));
          continue;
        }
        if (!scoped.isDirectory()) continue;
        if (`${entry.name}/${scoped.name}` === PACKAGE_NAME) found.push(packageDir);
        pending.push(path.join(packageDir, "node_modules"));
      }
    }
  }
  if (problems.length > 0) throw Object.assign(new Error(problems.join("\n")), { problems });
  return found.sort();
}

/** Problems with the reviewed copy's own path: a link, or a folder or file of the wrong kind. */
function layoutProblems(canonicalRoot) {
  const problems = [];
  for (const entry of LAYOUT) {
    const kind = kindOf(path.join(canonicalRoot, entry.path));
    if (kind === entry.kind) continue;
    problems.push(
      kind === "symbolic link"
        ? linkProblem(entry.path)
        : `${mismatch(entry.path, kind, entry.kind)}; the package layout is not the reviewed one.`,
    );
    if (entry.kind === "folder") break; // what lies below it cannot be judged
  }
  return problems;
}

function readTarget(packageDir, target) {
  const file = path.join(packageDir, target.file);
  const kind = kindOf(file);
  const bytes = kind === "file" ? readFileSync(file) : null;
  const digest = bytes === null ? null : sha256(bytes);
  let state = "unexpected";
  if (kind === "missing") state = "missing";
  else if (digest === target.originalSha256) state = "original";
  else if (digest === target.patchedSha256) state = "patched";
  return { file: target.file, format: target.format, state, sha256: digest, bytes };
}

function readState(root) {
  const canonicalRoot = realpathSync(root);
  const problems = [];
  let instances = [];
  try {
    instances = findInstances(canonicalRoot);
  } catch (error) {
    if (!Array.isArray(error.problems)) throw error;
    problems.push(...error.problems);
  }
  // After an incomplete walk, neither the count nor the layout can be judged.
  if (problems.length === 0) {
    if (instances.length === 0) {
      problems.push(
        `${PACKAGE_NAME} is not installed under node_modules. If it is no longer a dependency, retire this patch ` +
          `(docs/dependency-security.md, "Patched dependency").`,
      );
    } else if (instances.length > 1 || instances[0] !== PACKAGE_PATH) {
      problems.push(
        `expected exactly one installed copy of ${PACKAGE_NAME}, at ${PACKAGE_PATH}; found ${instances.length}: ` +
          `${instances.join(", ")}. A copy this patch has not reviewed would stay unpatched.`,
      );
    } else {
      problems.push(...layoutProblems(canonicalRoot));
    }
  }

  const packageDir = path.join(canonicalRoot, PACKAGE_PATH);
  // Nothing is read from the package until its path is known to hold no link.
  const layoutSound = problems.length === 0;
  let version = null;
  if (layoutSound) {
    try {
      const manifest = JSON.parse(readFileSync(path.join(packageDir, "package.json"), "utf8"));
      version = typeof manifest.version === "string" ? manifest.version : null;
      if (manifest.name !== PACKAGE_NAME || version !== PACKAGE_VERSION) {
        problems.push(
          `installed ${String(manifest.name)}@${String(manifest.version)} is not ${PACKAGE_NAME}@${PACKAGE_VERSION}, ` +
            `the only version this patch was reviewed for. Re-qualify the Escape behaviour against the new version ` +
            `and update or retire the patch (docs/dependency-security.md, "Patched dependency").`,
        );
      }
    } catch (error) {
      problems.push(`cannot read ${PACKAGE_PATH}/package.json (${error.code ?? error.name}).`);
    }
  }

  const files = TARGETS.map((target) =>
    layoutSound
      ? readTarget(packageDir, target)
      : { file: target.file, format: target.format, state: "unexpected", sha256: null, bytes: null },
  );
  if (problems.length === 0) {
    for (const file of files) {
      const target = TARGETS.find((candidate) => candidate.file === file.file);
      if (file.state === "unexpected") {
        problems.push(
          `${PACKAGE_PATH}/${file.file} has sha256 ${file.sha256}, which is neither the reviewed original ` +
            `(${target.originalSha256}) nor the reviewed patched file (${target.patchedSha256}). Reinstall the ` +
            `package (rm -rf node_modules && npm ci); if that does not help, its content changed and the patch must ` +
            `be re-qualified.`,
        );
      }
    }
  }

  const states = new Set(files.map((file) => file.state));
  let status = "partial";
  if (problems.length > 0) status = "refused";
  else if (states.size === 1 && states.has("patched")) status = "patched";
  else if (states.size === 1 && states.has("original")) status = "original";

  // A short digest of the installed bytes of every target, for cache keys.
  const key = sha256(files.map((file) => `${file.file}=${file.sha256 ?? "missing"}`).join("\n")).slice(0, 16);
  return { status, problems, version, instances, files, key, packageDir };
}

function publicFiles(files) {
  return files.map(({ file, format, state, sha256: digest }) => ({ file, format, state, sha256: digest }));
}

/**
 * Read-only: classify the installed package.
 *
 * `status` is "patched", "original" (patch not applied; e.g. install scripts
 * were disabled), "partial" (some targets patched, some original; an earlier
 * run stopped between files), or "refused" (anything unreviewed; see
 * `problems`). `key` is a digest of the installed target bytes.
 */
export function inspectPatch(root) {
  const { status, problems, version, instances, files, key } = readState(root);
  return { status, problems, version, instances, files: publicFiles(files), key };
}

/**
 * Replace the regular file `file` with `bytes`, keeping its permission bits.
 *
 * The temporary file is new: a random name beside `file`, opened with "wx"
 * (`O_CREAT | O_EXCL`), which fails if anything, a symbolic link included,
 * already has that name. Renaming it over `file` is atomic on one file system
 * and replaces the directory entry itself. On failure, the temporary file this
 * call created is removed, and nothing else.
 */
function replaceFile(file, bytes) {
  const mode = lstatSync(file).mode & 0o777;
  const temp = path.join(path.dirname(file), `${path.basename(file)}.${randomBytes(8).toString("hex")}${TEMP_SUFFIX}`);
  const descriptor = openSync(temp, "wx", mode);
  try {
    try {
      writeFileSync(descriptor, bytes);
      fchmodSync(descriptor, mode); // the mode given to openSync is reduced by the umask
    } finally {
      closeSync(descriptor);
    }
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

/**
 * Apply the patch, or confirm it is already applied.
 *
 * The layout is checked, every target is read and classified, and every
 * replacement is computed and checked against its reviewed patched hash, all
 * before the first write. Each file is then replaced atomically (see
 * `replaceFile`), and the result is read back and verified, layout included. A
 * run that stopped between the two files leaves a "partial" state of exact,
 * reviewed bytes, which `--check` and the Vite guard report and the next run
 * completes.
 *
 * `status`: "applied", "completed-partial", "already-patched" or "refused".
 */
export function applyPatch(root) {
  const before = readState(root);
  if (before.status === "refused") {
    return { status: "refused", problems: before.problems, files: publicFiles(before.files) };
  }
  if (before.status === "patched") {
    return { status: "already-patched", problems: [], files: publicFiles(before.files) };
  }

  const planned = [];
  for (const file of before.files) {
    if (file.state === "patched") continue;
    const text = file.bytes.toString("utf8");
    const occurrences = text.split(REPLACEMENT.original).length - 1;
    const target = TARGETS.find((candidate) => candidate.file === file.file);
    const next = Buffer.from(text.split(REPLACEMENT.original).join(REPLACEMENT.patched), "utf8");
    if (occurrences !== 1 || sha256(next) !== target.patchedSha256) {
      return {
        status: "refused",
        problems: [`${PACKAGE_PATH}/${file.file}: the replacement does not produce the reviewed patched file.`],
        files: publicFiles(before.files),
      };
    }
    planned.push({ file: file.file, path: path.join(before.packageDir, file.file), next });
  }

  for (const { file, path: filePath, next } of planned) {
    try {
      replaceFile(filePath, next);
    } catch (error) {
      const now = readState(root);
      return {
        status: "refused",
        problems: [
          `writing ${PACKAGE_PATH}/${file} failed (${error.code ?? error.name}).`,
          `installed state now: ${now.status} (${now.files.map((entry) => `${entry.file} ${entry.state}`).join(", ")}). ` +
            `Remove the cause and run the script again.`,
        ],
        files: publicFiles(now.files),
      };
    }
  }

  const after = readState(root);
  if (after.status !== "patched") {
    return {
      status: "refused",
      problems: [
        `verification after writing failed (status "${after.status}").`,
        ...after.problems,
        ...after.files.map((file) => `${file.file}: ${file.state}`),
      ],
      files: publicFiles(after.files),
    };
  }
  return {
    status: before.status === "partial" ? "completed-partial" : "applied",
    problems: [],
    files: publicFiles(after.files),
  };
}
