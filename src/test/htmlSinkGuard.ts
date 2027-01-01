import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { JSDOM } from "jsdom";
import ts from "typescript";

/**
 * HTML-sink guard: the scanner (CodeQL Q3, part 4).
 *
 * It parses every production script of the web app, its Web Worker and the
 * Chrome extension with the TypeScript parser, reads the HTML pages that load
 * them, and reports the constructs that hand text to the browser as markup, as
 * a stylesheet or as code. `htmlSinkGuard.test.ts` runs it on the repository in
 * the required `validate` job and proves each rule on inline fixtures.
 *
 * A report is a question for review, not a proven vulnerability. The policy is
 * that production source has none of them. A construct that must stay needs a
 * reviewed change to this file that names that one construct and its trust
 * contract; a path or a directory is never excused as a whole, because that
 * would excuse every later construct in it too.
 *
 * ## How it decides
 *
 * By syntax and by name, so `x.setHTML(y)` is reported whatever `x` is. A name
 * in a comment, a string or a type never counts. A key is read from
 * identifiers, strings, template literals and `+`, from each side of a
 * conditional, `??`, `||` and `&&`, and from the value that a name is declared
 * with in the same file, found by TypeScript's scope rules. A document is
 * `document`, `ownerDocument` or `contentDocument`, as a name or as the member
 * of anything, and a name that the same file declares as one. Where syntax
 * cannot tell, the rules lean towards a report: a key named `innerHTML` in any
 * object literal, anything but an object literal assigned to any `.style`.
 *
 * What is known and what is not are kept apart. `wide ? "title" : name` can be
 * `title`, and can be something decided at run time. So can a `let` or a
 * parameter declared with `"title"`, while a `const` is just that. A sink's name
 * among the known texts is reported whatever else is possible. One unknown
 * possibility is enough for the rules that refuse a choice made at run time: an
 * attribute's name, the name of an element a document creates, an editing
 * command, a module's path. In `x[key]` it passes, as most are plain lookups.
 *
 * Reading is bounded (`READING_LIMITS`). An expression that passes a limit, or
 * whose text is defined through itself, is reported as `evaluation-limit`
 * wherever a rule asks for it, so stopping early is never a pass.
 *
 * Importing what the scan leaves out is reported: a path in a scanned file may
 * lead only to scanned files, images and other data, and declared packages. A
 * static directory ships without being imported, so nothing in it is left out.
 *
 * ## What it does not see
 *
 * - A key or a document that arrives another way: by an assignment, out of an
 *   object's field, an array or an enum, from a function or another file, through
 *   an operator not named above, as text built at run time. The same goes for the
 *   tag of `<Tag>`, and of a `createElement` that is not called on a document.
 *   This is a source rule, not taint analysis.
 * - Where an import leads if its path does not say so. This is not Vite's
 *   resolver: a `package.json` that sends a file or a directory elsewhere, or a
 *   test file beside a directory of the same name, goes unnoticed.
 * - What is inside a stylesheet, an image (SVG included), JSON or a text file:
 *   those are listed, not read.
 * - Props spread onto an element from an object built elsewhere, such as parsed
 *   data or what a package returns, and what a package does inside itself.
 * - An API the tables below do not name, or one that is reached another way, such
 *   as `createElement` under another name, `setAttribute` through `call` or `set`
 *   taken out of `Reflect`; a setter taken from a property descriptor; a `style`
 *   key given to `Object.assign`; and text put into a `<style>` or `<script>` that
 *   is already in the page.
 * - Code made from text: `eval`, `new Function`, a timer given a string, a Worker
 *   built from a `blob:`.
 * - Addresses: a `javascript:` link, `window.open`, or what a frame, a link
 *   element, a `<base>` or a Worker points to. Their rules are the URL policy's,
 *   which is separate work.
 * - CSS set one property at a time, by React's `style` prop or
 *   `style.setProperty`: the browser reads each value alone, so it cannot open
 *   a rule or a selector.
 *
 * Reading `innerHTML` or `outerHTML` is allowed: a serialization is not a sink.
 */

export type GuardRule =
  /** React's raw-markup prop, or its payload key. */
  | "react-raw-html"
  /** A write to a property the browser parses as markup, or an object key that would become one. */
  | "markup-write"
  /** An API that parses or inserts markup, called or only referenced. */
  | "markup-insertion"
  /** An attribute the browser reads as a document or as a script. */
  | "markup-attribute"
  /** A `<style>` or `<script>` built from code, a stylesheet API, or declaration text. */
  | "style-or-script-injection"
  /** Code written inside an HTML page. */
  | "html-page-code"
  /** A reference to code this scan did not read. */
  | "unscanned-code"
  /** A file with syntax errors, which the scan cannot vouch for. */
  | "unparsable-source"
  /** An expression the guard did not follow to the end (`READING_LIMITS`), so it could hold a sink's name unseen. */
  | "evaluation-limit";

export interface Violation {
  file: string;
  line: number;
  column: number;
  rule: GuardRule;
  detail: string;
}

/** Repository-relative paths, always with `/`. */
export interface GuardLayout {
  /** Directories of source, scanned in full, whether or not the app reaches a file. */
  sourceRoots: readonly string[];
  /** Directories the build copies to the site as they are: a file in one ships, whatever its name or its place there. */
  staticRoots: readonly string[];
  /** HTML pages outside those directories. */
  htmlPages: readonly string[];
}

/**
 * What this repository ships to a browser. `index.html` loads `src/main.tsx`,
 * the extension build starts from `extension/popup.html`, and Vite copies
 * `public/` as it is. A new page or directory that ships has to be added here.
 * `_shared/librarySearch` and `_shared/askPaperLume` are the two folders of Edge
 * code the browser imports as well (`src/lib/librarySearch`, `src/lib/askPaperLume`).
 * Build scripts, all other Edge Functions, e2e tests and build output live elsewhere
 * and are not browser source.
 */
export const REPOSITORY_LAYOUT: GuardLayout = {
  sourceRoots: ["src", "extension", "supabase/functions/_shared/librarySearch", "supabase/functions/_shared/askPaperLume"],
  staticRoots: ["public"],
  htmlPages: ["index.html"],
};

export interface GuardSources {
  scripts: string[];
  html: string[];
  /** Stylesheets, images, data and text: listed, not read. */
  assets: string[];
  /** Test files and test support in the source directories, left out by `isTestPath`. */
  excludedTests: string[];
}

/** What production code may import besides assets. */
export interface KnownModules {
  /** The scripts this scan reads, as repository paths. */
  scripts: ReadonlySet<string>;
  /** The packages `package.json` declares. */
  packages: ReadonlySet<string>;
}

export interface GuardReport {
  sources: GuardSources;
  violations: Violation[];
}

/** The scan cannot say what it covered, so it must not pass. */
export class GuardDiscoveryError extends Error {
  override name = "GuardDiscoveryError";
}

const SCRIPT_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const HTML_EXTENSIONS = new Set([".html", ".htm"]);
const ASSET_EXTENSIONS = new Set([
  ".css", ".json", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2", ".txt", ".md",
]);

const RAW_HTML_NAMES = new Set(["dangerouslySetInnerHTML", "__html"]);
/** React spells the frame's prop `srcDoc`. */
const MARKUP_PROPERTIES = new Set(["innerHTML", "outerHTML", "srcdoc", "srcDoc"]);
const DECLARATION_TEXT_PROPERTIES = new Set(["cssText", "style"]);
const MARKUP_APIS = new Set([
  "insertAdjacentHTML", "createContextualFragment", "setHTML", "setHTMLUnsafe", "parseHTML", "parseHTMLUnsafe",
  "parseFromString", "DOMParser",
]);
/** `replace` is missing because every string has one; it works only on a `CSSStyleSheet` built here, which is reported. */
const STYLESHEET_APIS = new Set(["insertRule", "addRule", "replaceSync", "adoptedStyleSheets", "CSSStyleSheet"]);
const GLOBAL_CONSTRUCTORS = new Map<string, GuardRule>([
  ["DOMParser", "markup-insertion"],
  ["CSSStyleSheet", "style-or-script-injection"],
]);
const DOCUMENT_WRITERS = new Set(["write", "writeln"]);
const DOCUMENT_NAMES = new Set(["document", "ownerDocument", "contentDocument"]);
const DOCUMENT_TYPES = new Set(["Document", "HTMLDocument"]);
const CODE_ELEMENTS = new Set(["style", "script"]);

/**
 * Whether a path in a source directory is test code: under a `__tests__/`
 * directory, named `*.test.*` or `*.spec.*`, or under `src/test/` (the Vitest
 * setup and the architecture guards, this one included). Such code reaches the
 * browser only if production code imports it, and that import is reported. A
 * static directory needs no import to ship, so no name excuses a file there.
 */
export function isTestPath(path: string): boolean {
  return path.split("/").includes("__tests__") || /\.(test|spec)\.[^./]+$/.test(path) || path.startsWith("src/test/");
}

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * How far the guard follows an expression. `+` multiplies the texts of its
 * sides, so without a bound a short expression can stand for more texts than
 * fit in memory. What passes a limit is reported, never taken as safe. The most
 * that any key in this repository or its installed packages was found to need is
 * 6 texts, 51 characters and 9 steps.
 */
export const READING_LIMITS = {
  /** Different texts that one expression can be. */
  texts: 64,
  /** Characters in a text that is put together from parts. */
  length: 1000,
  /** Expressions and names that lead from the one a rule asks about to what it is. */
  steps: 64,
} as const;

/** What an expression can be, as far as its file fixes it. */
interface StaticText {
  /** The texts it can be, each once. The empty text is one like any other. */
  texts: readonly string[];
  /** Whether it can also be something that is decided at run time. */
  open: boolean;
  /** Why the guard stopped working it out, if it did: a text may then be missing from `texts`. */
  stopped?: string;
}

const RUN_TIME: StaticText = { texts: [], open: true };
const TOO_MANY = `more than ${READING_LIMITS.texts} possible texts`;
const TOO_LONG = `a text of more than ${READING_LIMITS.length} characters`;
const TOO_FAR = `more than ${READING_LIMITS.steps} expressions and names to follow`;
const CIRCULAR = "a name defined through itself";

const fixed = (text: string): StaticText => ({ texts: [text], open: false });
const stoppedBy = (reason: string): StaticText => ({ texts: [], open: false, stopped: reason });

/** One or the other. */
function either(a: StaticText, b: StaticText): StaticText {
  const texts = [...new Set([...a.texts, ...b.texts])];
  const stopped = texts.length > READING_LIMITS.texts ? TOO_MANY : (a.stopped ?? b.stopped);
  return { texts: texts.slice(0, READING_LIMITS.texts), open: a.open || b.open, stopped };
}

/** One after the other. How many texts that makes, and how long each is, is checked before any is built. */
function joined(a: StaticText, b: StaticText): StaticText {
  const open = a.open || b.open;
  if (a.texts.length * b.texts.length > READING_LIMITS.texts) return { texts: [], open, stopped: TOO_MANY };
  let stopped = a.stopped ?? b.stopped;
  const texts = new Set<string>();
  for (const left of a.texts) {
    for (const right of b.texts) {
      if (left.length + right.length > READING_LIMITS.length) stopped = TOO_LONG;
      else texts.add(left + right);
    }
  }
  return { texts: [...texts], open, stopped };
}

/**
 * List what the guard reads. Throws instead of returning a partial list: a
 * missing directory, a source directory with nothing to scan, a symbolic link
 * (it could hide code or lead the walk out of the repository), or a file type
 * this module has not classified. Only a source directory has parts that are
 * left out, its tests and `node_modules`; all of a static directory ships.
 */
export function discoverSources(absoluteRoot: string, layout: GuardLayout = REPOSITORY_LAYOUT): GuardSources {
  const sources: GuardSources = { scripts: [], html: [], assets: [], excludedTests: [] };

  const walk = (directory: string, isStatic: boolean): void => {
    for (const entry of readdirSync(join(absoluteRoot, directory), { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        throw new GuardDiscoveryError(`${path} is a symbolic link, which this guard does not follow`);
      }
      if (entry.isDirectory()) {
        // Packages are not this repository's source. A path that leads into them is reported.
        if (isStatic || entry.name !== "node_modules") walk(path, isStatic);
        continue;
      }
      const extension = posix.extname(entry.name).toLowerCase();
      if (!isStatic && isTestPath(path)) sources.excludedTests.push(path);
      else if (SCRIPT_EXTENSIONS.has(extension)) sources.scripts.push(path);
      else if (HTML_EXTENSIONS.has(extension)) sources.html.push(path);
      else if (ASSET_EXTENSIONS.has(extension)) sources.assets.push(path);
      // A hidden file of no known type is the system's or an editor's: `.DS_Store`, a swap file. In a static
      // directory it ships too, so there only the one that macOS leaves in any folder is passed over.
      else if (isStatic ? entry.name !== ".DS_Store" : !entry.name.startsWith(".")) {
        throw new GuardDiscoveryError(
          `${path}: this guard does not know the file type "${extension || entry.name}". ` +
            "Classify it in src/test/htmlSinkGuard.ts as a script, an HTML page or an asset.",
        );
      }
    }
  };

  for (const root of [...layout.sourceRoots, ...layout.staticRoots]) {
    const stat = lstatSync(join(absoluteRoot, root), { throwIfNoEntry: false });
    if (!stat) throw new GuardDiscoveryError(`the directory "${root}" does not exist under ${absoluteRoot}`);
    if (!stat.isDirectory()) throw new GuardDiscoveryError(`"${root}" is not a directory`);
    const before = sources.scripts.length + sources.html.length;
    const isStatic = layout.staticRoots.includes(root);
    walk(root, isStatic);
    if (!isStatic && sources.scripts.length + sources.html.length === before) {
      throw new GuardDiscoveryError(`the source directory "${root}" holds no file to scan`);
    }
  }
  for (const page of layout.htmlPages) {
    const stat = lstatSync(join(absoluteRoot, page), { throwIfNoEntry: false });
    if (!stat?.isFile()) throw new GuardDiscoveryError(`the HTML page "${page}" is missing`);
    sources.html.push(page);
  }
  if (sources.scripts.length === 0) throw new GuardDiscoveryError("no script to scan");

  for (const list of [sources.scripts, sources.html, sources.assets, sources.excludedTests]) list.sort(byCodePoint);
  return sources;
}

function scriptKindOf(file: string): ts.ScriptKind {
  switch (posix.extname(file).toLowerCase()) {
    case ".tsx":
      return ts.ScriptKind.TSX;
    case ".jsx":
      return ts.ScriptKind.JSX;
    case ".js":
    case ".mjs":
    case ".cjs":
      return ts.ScriptKind.JS;
    default:
      return ts.ScriptKind.TS;
  }
}

type Wrapper = ts.ParenthesizedExpression | ts.AsExpression | ts.TypeAssertion | ts.NonNullExpression | ts.SatisfiesExpression;

/** Parentheses, and TypeScript's wrappers that are gone at run time: `(x)`, `x as T`, `<T>x`, `x!`, `x satisfies T`. */
const isWrapper = (node: ts.Node): node is Wrapper =>
  ts.isParenthesizedExpression(node) ||
  ts.isAsExpression(node) ||
  ts.isTypeAssertionExpression(node) ||
  ts.isNonNullExpression(node) ||
  ts.isSatisfiesExpression(node);

/** What `node` wraps: `(x as T)!` is `x`. */
function unwrap(node: ts.Node): ts.Node {
  while (isWrapper(node)) node = node.expression;
  return node;
}

/** The outermost wrapper around `node`, or `node` itself. */
function wrapped(node: ts.Node): ts.Node {
  while (isWrapper(node.parent)) node = node.parent;
  return node;
}

const isAssignment = (kind: ts.SyntaxKind): boolean =>
  kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;

/** Operators that give one of their sides. */
const CHOICES = new Set([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken]);

/** A declaration that can give its name a value to start with, or to fall back to. */
type DeclaredValue = ts.VariableDeclaration | ts.ParameterDeclaration | ts.BindingElement;

const isDeclaredValue = (node: ts.Node): node is DeclaredValue =>
  ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node);

/**
 * Whether `node` is written: by `=` or a compound operator, as the variable of
 * a `for…of` or `for…in`, or as a target in a destructuring assignment.
 */
function isWriteTarget(node: ts.Node): boolean {
  const target = wrapped(node);
  const { parent } = target;
  if (ts.isBinaryExpression(parent)) return parent.left === target && isAssignment(parent.operatorToken.kind);
  if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) return parent.initializer === target;
  if (ts.isArrayLiteralExpression(parent) || ts.isSpreadElement(parent)) return isWriteTarget(parent);
  if (ts.isPropertyAssignment(parent)) return parent.initializer === target && isWriteTarget(parent.parent);
  if (ts.isSpreadAssignment(parent)) return isWriteTarget(parent.parent);
  return false;
}

/** Whether an assignment gives `node` an object literal and nothing else. Inside a pattern, `= {}` is only a default. */
function isAssignedObject(node: ts.Node): boolean {
  const { parent } = wrapped(node);
  return ts.isBinaryExpression(parent) && ts.isObjectLiteralExpression(unwrap(parent.right)) && !isWriteTarget(parent);
}

/** Whether an identifier reads a variable, rather than naming a type, a member, a declaration or an import. */
function isValueReference(node: ts.Identifier): boolean {
  const parent: ts.Node & { name?: ts.Node; propertyName?: ts.Node } = node.parent;
  if (ts.isPartOfTypeNode(node) || ts.isTypeQueryNode(parent) || ts.isQualifiedName(parent)) return false;
  return ts.isShorthandPropertyAssignment(parent) || (parent.name !== node && parent.propertyName !== node);
}

const isImportMeta = (node: ts.Node, property: string): boolean => {
  const inner = unwrap(node);
  return ts.isPropertyAccessExpression(inner) && inner.name.text === property && ts.isMetaProperty(inner.expression);
};

/** The alternatives `node` chooses between: a conditional's arms, or the sides of `??`, `||` or `&&`. */
function alternativesOf(node: ts.Node): [] | [ts.Expression, ts.Expression] {
  if (ts.isConditionalExpression(node)) return [node.whenTrue, node.whenFalse];
  if (!ts.isBinaryExpression(node)) return [];
  const { left, right, operatorToken } = node;
  return CHOICES.has(operatorToken.kind) ? [left, right] : [];
}

/**
 * Find what a name refers to, by TypeScript's own scope rules: the symbol it
 * shares with every other use and with its declarations. The program holds this
 * one file, without a library and without its imports, so it only binds names:
 * it checks no types and reads nothing from the disk.
 */
function createNameLookup(sourceFile: ts.SourceFile): (name: ts.Identifier) => ts.Symbol | undefined {
  let checker: ts.TypeChecker | undefined;
  return (name) => {
    checker ??= ts
      .createProgram({
        rootNames: [sourceFile.fileName],
        // Strict, as every module is: a function declared in a block belongs to that block.
        options: { allowJs: true, alwaysStrict: true, noLib: true, noResolve: true, types: [], target: ts.ScriptTarget.Latest },
        host: {
          getSourceFile: () => sourceFile,
          getDefaultLibFileName: () => "",
          writeFile: () => undefined,
          getCurrentDirectory: () => "",
          // Lower case, so that the program takes `.TS` for the script it is.
          getCanonicalFileName: (path) => path.toLowerCase(),
          useCaseSensitiveFileNames: () => false,
          getNewLine: () => "\n",
          fileExists: () => false,
          readFile: () => undefined,
        },
      })
      .getTypeChecker();
    return checker.getSymbolAtLocation(name);
  };
}

/**
 * What the file itself fixes: the texts an expression can be, and which names
 * are a document. An expression the guard could not work out to the end is
 * handed to `onStopped`, whoever asks for it and whatever they make of it.
 */
function readBindings(sourceFile: ts.SourceFile, onStopped: (expression: ts.Node, reason: string) => void) {
  const symbolOf = createNameLookup(sourceFile);
  /** Each name, and each expression a rule asks about, is worked out once: the work grows with the file, not with the ways through it. */
  const names = new Map<ts.Symbol, StaticText>();
  const answers = new Map<ts.Node, StaticText>();
  const stopped = new Set<ts.Node>();
  const stopAt = (expression: ts.Node, reason: string): void => {
    if (!stopped.has(expression)) onStopped(expression, reason);
    stopped.add(expression);
  };

  /** A `const` is what it is declared with. A `let`, a parameter or a destructured name can be that, or anything else. */
  const declaredText = (declaration: DeclaredValue, step: number): StaticText => {
    if (!declaration.initializer) return RUN_TIME;
    const text = evaluate(declaration.initializer, step);
    const isFixed = ts.isVariableDeclaration(declaration) && (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0;
    return isFixed ? text : { ...text, open: true };
  };
  const nameText = (name: ts.Identifier, step: number): StaticText => {
    const symbol = symbolOf(name);
    if (!symbol) return RUN_TIME;
    const known = names.get(symbol);
    if (known) return known;
    // What the name is until its value is worked out, so one that leads back to itself ends here.
    names.set(symbol, stoppedBy(CIRCULAR));
    // There is more than one when a `var` is repeated, or has the name of a parameter.
    const [first = RUN_TIME, ...others] = (symbol.declarations ?? []).filter(isDeclaredValue).map((each) => declaredText(each, step));
    const text = others.reduce(either, first);
    names.set(symbol, text);
    return text;
  };
  const evaluate = (expression: ts.Node, step: number): StaticText => {
    if (step > READING_LIMITS.steps) return stoppedBy(TOO_FAR);
    const part = (inner: ts.Node) => evaluate(inner, step + 1);
    const node = unwrap(expression);
    if (ts.isStringLiteralLike(node)) return fixed(node.text);
    if (ts.isIdentifier(node)) return nameText(node, step + 1);
    const [first, second] = alternativesOf(node);
    if (first && second) return either(part(first), part(second));
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return joined(part(node.left), part(node.right));
    }
    if (ts.isTemplateExpression(node)) {
      return node.templateSpans.reduce(
        (text, { expression: inner, literal }) => joined(joined(text, part(inner)), fixed(literal.text)),
        fixed(node.head.text),
      );
    }
    return RUN_TIME;
  };
  const staticText = (expression: ts.Node): StaticText => {
    const known = answers.get(expression);
    if (known) return known;
    const text = evaluate(expression, 1);
    answers.set(expression, text);
    if (text.stopped) stopAt(expression, text.stopped);
    return text;
  };

  /** The names a member can have, as far as they are known. An unknown one passes: most are ordinary lookups. */
  const memberNames = (node: ts.Node): readonly string[] => {
    if (ts.isPropertyAccessExpression(node)) return [node.name.text];
    if (ts.isElementAccessExpression(node)) return staticText(node.argumentExpression).texts;
    return [];
  };
  /** What an expression goes by: a variable's own name, or the names a member can have. */
  const namesOf = (node: ts.Node): readonly string[] => (ts.isIdentifier(node) ? [node.text] : memberNames(node));
  const propertyNames = (name: ts.PropertyName): readonly string[] =>
    ts.isComputedPropertyName(name) ? staticText(name.expression).texts : [name.text];
  /** The member a pattern's element takes: what its key names, or else its own name. */
  const takenNames = ({ propertyName, name }: ts.BindingElement): readonly string[] =>
    propertyName ? propertyNames(propertyName) : ts.isIdentifier(name) ? [name.text] : [];

  const isDocumentName = (name: string): boolean => DOCUMENT_NAMES.has(name);
  const isDocumentType = (type: ts.TypeNode | undefined): boolean => {
    if (!type) return false;
    if (ts.isUnionTypeNode(type)) return type.types.some(isDocumentType);
    return ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) && DOCUMENT_TYPES.has(type.typeName.text);
  };
  /** Whether an expression, or the name a declaration gives, is a document or can be one. */
  const isDocument = (start: ts.Node): boolean => {
    // The Set is also the list of what is left to look at. It holds a node once, so names that lead in a circle end.
    const reached = new Set<ts.Node>([start]);
    for (const next of reached) {
      if (reached.size > READING_LIMITS.steps) {
        stopAt(start, TOO_FAR);
        return false;
      }
      if (isDeclaredValue(next)) {
        if (ts.isBindingElement(next) ? takenNames(next).some(isDocumentName) : isDocumentType(next.type)) return true;
        if (next.initializer) reached.add(next.initializer);
        continue;
      }
      const node = unwrap(next);
      if (namesOf(node).some(isDocumentName)) return true;
      for (const alternative of alternativesOf(node)) reached.add(alternative);
      const symbol = ts.isIdentifier(node) ? symbolOf(node) : undefined;
      for (const declaration of symbol?.declarations ?? []) {
        if (reached.size > READING_LIMITS.steps) break;
        if (isDeclaredValue(declaration)) reached.add(declaration);
      }
    }
    return false;
  };
  /** Whether a destructuring pattern, declared or assigned, takes its members out of a document. */
  const isFromDocument = ({ parent }: ts.Node): boolean => {
    // After a pattern inside another one, `=` gives only a default: `{ document: { write } = other }`.
    if (ts.isBinaryExpression(parent)) return isDocument(parent.right) || (isWriteTarget(parent) && isFromDocument(parent));
    // In `{ document: { write } }` they come out of what the key names.
    if (ts.isPropertyAssignment(parent)) return propertyNames(parent.name).some(isDocumentName);
    return isDocument(parent);
  };

  return { staticText, memberNames, namesOf, propertyNames, takenNames, isDocument, isFromDocument };
}

/** Where a module specifier leads, as a repository path; null when it is not a path. */
function resolveSpecifier(file: string, specifier: string): string | null {
  const [path] = specifier.split(/[?#]/);
  if (path.startsWith("@/")) return posix.normalize(`src/${path.slice(2)}`);
  if (path.startsWith("/")) return posix.normalize(path.slice(1));
  if (/^\.\.?(\/|$)/.test(path)) return posix.normalize(posix.join(posix.dirname(file), path));
  return null;
}

/** Scan one production script. */
export function scanScript(file: string, text: string, known: KnownModules): Violation[] {
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindOf(file));
  const violations: Violation[] = [];
  const report = (node: ts.Node, rule: GuardRule, detail: string): void => {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    violations.push({ file, line: line + 1, column: character + 1, rule, detail });
  };

  // The parser recovers from a syntax error, so a broken file would otherwise
  // be judged by whatever shape it recovered to.
  const errors = (sourceFile as unknown as { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics;
  if (!Array.isArray(errors)) {
    throw new Error("TypeScript no longer exposes a file's syntax errors, so this guard cannot vouch for what it parsed");
  }
  if (errors.length > 0) {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(errors[0].start ?? 0);
    const detail = ts.flattenDiagnosticMessageText(errors[0].messageText, " ");
    violations.push({ file, line: line + 1, column: character + 1, rule: "unparsable-source", detail });
  }

  const { staticText, memberNames, namesOf, propertyNames, takenNames, isDocument, isFromDocument } = readBindings(
    sourceFile,
    (expression, reason) => report(expression, "evaluation-limit", reason),
  );
  /** What the argument at `index` can be. A spread at or before it decides it at run time. */
  const argument = (call: ts.CallExpression | ts.NewExpression, index: number): StaticText | undefined => {
    const upTo = (call.arguments ?? []).slice(0, index + 1);
    if (upTo.some(ts.isSpreadElement)) return RUN_TIME;
    return upTo.length > index ? staticText(upTo[index]) : undefined;
  };

  const isScanned = (path: string): boolean =>
    ["", ...SCRIPT_EXTENSIONS].some((ending) => known.scripts.has(path + ending) || known.scripts.has(`${path}/index${ending}`));
  const checkReference = (node: ts.Node, specifiers: StaticText): void => {
    if (specifiers.open) report(node, "unscanned-code", "a module path decided at run time");
    for (const specifier of specifiers.texts) {
      const path = resolveSpecifier(file, specifier);
      if (path === null) {
        // An alias this guard does not know, or an address, would otherwise pass for a package. `pkg/../../x` is outside `pkg`.
        const name = posix.normalize(specifier).split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
        if (!known.packages.has(name)) report(node, "unscanned-code", `"${specifier}" is not a declared package`);
      } else if (!isScanned(path) && !ASSET_EXTENSIONS.has(posix.extname(path).toLowerCase())) {
        report(node, "unscanned-code", `"${specifier}" leads to a file this scan does not read`);
      }
    }
  };

  /** A key put on an object, in a literal or through `Reflect.set` or `defineProperty`. */
  const checkKey = (node: ts.Node, name: string): void => {
    if (RAW_HTML_NAMES.has(name)) report(node, "react-raw-html", name);
    if (MARKUP_PROPERTIES.has(name)) report(node, "markup-write", `the key ${name}`);
    if (name === "cssText") report(node, "style-or-script-injection", "the key cssText");
  };

  /** A member a destructuring pattern takes out of an object. Taking `innerHTML` only reads it. */
  const checkTaken = (node: ts.Node, name: string): void => {
    if (RAW_HTML_NAMES.has(name)) report(node, "react-raw-html", name);
    if (MARKUP_APIS.has(name)) report(node, "markup-insertion", name);
    if (STYLESHEET_APIS.has(name)) report(node, "style-or-script-injection", name);
    if (DOCUMENT_WRITERS.has(name) && isFromDocument(node.parent)) report(node, "markup-insertion", `document.${name}`);
  };

  const checkMember = (node: ts.PropertyAccessExpression | ts.ElementAccessExpression, name: string): void => {
    if (RAW_HTML_NAMES.has(name)) report(node, "react-raw-html", name);
    else if (MARKUP_PROPERTIES.has(name)) {
      if (isWriteTarget(node)) report(node, "markup-write", `a write to .${name}`);
    } else if (DECLARATION_TEXT_PROPERTIES.has(name)) {
      // `el.style = text` is `el.style.cssText = text`; an object is React's style prop.
      const isStyleObject = name === "style" && isAssignedObject(node);
      if (isWriteTarget(node) && !isStyleObject) report(node, "style-or-script-injection", `a write to .${name}`);
    } else if (MARKUP_APIS.has(name)) report(node, "markup-insertion", `.${name}`);
    else if (STYLESHEET_APIS.has(name)) report(node, "style-or-script-injection", `.${name}`);
    else if (DOCUMENT_WRITERS.has(name) && isDocument(node.expression)) report(node, "markup-insertion", `document.${name}`);
    else if (name === "execCommand") {
      // `execCommand("copy")` and kin are not markup; `insertHTML` parses its value.
      const call = wrapped(node).parent;
      const command = ts.isCallExpression(call) && unwrap(call.expression) === node ? argument(call, 0) : undefined;
      const insertsMarkup = command?.texts.some((text) => text.toLowerCase() === "inserthtml");
      if (!command || command.open || insertsMarkup) report(node, "markup-insertion", ".execCommand");
    }
  };

  const checkCall = (node: ts.CallExpression): void => {
    const callee = unwrap(node.expression);
    const names = namesOf(callee);
    const receiver = ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee) ? unwrap(callee.expression) : null;

    for (const [method, index] of [["setAttribute", 0], ["setAttributeNS", 1]] as const) {
      const attribute = names.includes(method) ? argument(node, index) : undefined;
      if (attribute?.open) report(node, "markup-attribute", "an attribute name decided at run time");
      for (const name of attribute?.texts.map((text) => text.toLowerCase()) ?? []) {
        if (name === "srcdoc" || name.startsWith("on")) report(node, "markup-attribute", `setAttribute("${name}")`);
        if (name === "style") report(node, "style-or-script-injection", 'setAttribute("style")');
      }
    }
    for (const [method, index] of [["createElement", 0], ["createElementNS", 1]] as const) {
      const element = names.includes(method) ? argument(node, index) : undefined;
      for (const name of element?.texts.map((text) => text.toLowerCase()) ?? []) {
        // `svg:script` is a `<script>` too.
        if (CODE_ELEMENTS.has(name.slice(name.indexOf(":") + 1))) report(node, "style-or-script-injection", `createElement("${name}")`);
      }
      // `React.createElement(Component)` is ordinary; `document.createElement(name)` could be a script.
      if (element?.open && receiver && isDocument(receiver)) {
        report(node, "style-or-script-injection", "an element name decided at run time");
      }
    }
    if (receiver && ts.isIdentifier(receiver)) {
      const reflective =
        (receiver.text === "Reflect" && (names.includes("set") || names.includes("defineProperty"))) ||
        (receiver.text === "Object" && names.includes("defineProperty"));
      const key = reflective ? argument(node, 1) : undefined;
      for (const name of key?.texts ?? []) checkKey(node, name);
    }
    if (callee.kind === ts.SyntaxKind.ImportKeyword) checkReference(node, argument(node, 0) ?? RUN_TIME);
    if (isImportMeta(callee, "glob")) report(node, "unscanned-code", "import.meta.glob, whose files this guard does not resolve");
  };

  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      for (const name of memberNames(node)) checkMember(node, name);
    }
    if (ts.isObjectLiteralElementLike(node) && ts.isObjectLiteralExpression(node.parent) && !ts.isSpreadAssignment(node)) {
      // `({ name: x } = source)` takes a member out; any other literal puts one in.
      const check = isWriteTarget(node.parent) ? checkTaken : checkKey;
      for (const name of propertyNames(node.name)) check(node, name);
    }
    // An array pattern names no member: `const [html, setHTML] = useState("")`.
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      for (const name of takenNames(node)) checkTaken(node, name);
    }
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(sourceFile);
      if (RAW_HTML_NAMES.has(name)) report(node, "react-raw-html", name);
      if (name.toLowerCase() === "srcdoc") report(node, "markup-attribute", name);
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      // `<Tag>` is whatever its const says: `const Tag = "style"`.
      for (const tag of [node.tagName.getText(sourceFile), ...staticText(node.tagName).texts]) {
        if (CODE_ELEMENTS.has(tag)) report(node, "style-or-script-injection", `<${tag}>`);
      }
    }
    if (ts.isIdentifier(node)) {
      const rule = GLOBAL_CONSTRUCTORS.get(node.text);
      if (rule && isValueReference(node)) report(node, rule, node.text);
    }
    if (ts.isCallExpression(node)) checkCall(node);
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "URL") {
      const base = node.arguments?.[1];
      if (base && isImportMeta(base, "url")) checkReference(node, argument(node, 0) ?? RUN_TIME);
    }
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      checkReference(node, staticText(node.moduleSpecifier));
    }
  };
  // From a list and not by recursion, so that a long chain of `+` does not exhaust the stack.
  const pending: ts.Node[] = [sourceFile];
  for (let node = pending.pop(); node; node = pending.pop()) {
    visit(node);
    const children: ts.Node[] = [];
    ts.forEachChild(node, (child) => void children.push(child));
    for (const child of children.reverse()) pending.push(child);
  }
  return violations;
}

interface SourcePosition {
  startLine: number;
  startCol: number;
}

/**
 * Scan one HTML page. The browser parses the page itself, so its markup is not
 * the concern here; code written inside it is, because the scan of the scripts
 * never sees that code. jsdom only parses: it runs and loads nothing.
 */
export function scanHtmlPage(file: string, text: string, scripts: ReadonlySet<string>): Violation[] {
  const dom = new JSDOM(text, { includeNodeLocations: true });
  const violations: Violation[] = [];

  const check = (element: Element): void => {
    const found: (SourcePosition & { attrs?: Record<string, SourcePosition> }) | null | undefined = dom.nodeLocation(element);
    const report = (rule: GuardRule, detail: string, attribute = ""): void => {
      const at = found?.attrs?.[attribute] ?? found;
      violations.push({ file, line: at?.startLine ?? 1, column: at?.startCol ?? 1, rule, detail });
    };
    if (element.localName === "script") {
      const src = element.getAttribute("src");
      if (src === null) report("html-page-code", "a script written in the page");
      else if (!scripts.has(resolveSpecifier(file, src) ?? "")) report("unscanned-code", `<script src="${src}"> is not a scanned file`);
    }
    for (const name of element.getAttributeNames()) {
      if (name === "srcdoc" || name.startsWith("on")) report("html-page-code", `the ${name} attribute`, name);
    }
    const { children } = element.localName === "template" ? (element as HTMLTemplateElement).content : element;
    for (const child of Array.from(children)) check(child);
  };
  check(dom.window.document.documentElement);
  return violations;
}

/** Scan the repository at `absoluteRoot`, laid out as `layout` says. */
export function scanRepository(absoluteRoot: string, layout: GuardLayout = REPOSITORY_LAYOUT): GuardReport {
  const sources = discoverSources(absoluteRoot, layout);
  const read = (file: string) => readFileSync(join(absoluteRoot, file), "utf8");
  const manifest = JSON.parse(read("package.json")) as Partial<Record<"dependencies" | "devDependencies", Record<string, string>>>;
  const known: KnownModules = {
    scripts: new Set(sources.scripts),
    packages: new Set(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })),
  };
  const violations = [
    ...sources.scripts.flatMap((file) => scanScript(file, read(file), known)),
    ...sources.html.flatMap((file) => scanHtmlPage(file, read(file), known.scripts)),
  ];
  return { sources, violations: violations.sort(compareViolations) };
}

function compareViolations(a: Violation, b: Violation): number {
  return (
    byCodePoint(a.file, b.file) || a.line - b.line || a.column - b.column || byCodePoint(a.rule, b.rule) || byCodePoint(a.detail, b.detail)
  );
}

export function formatViolation({ file, line, column, rule, detail }: Violation): string {
  return `${file}:${line}:${column} ${rule}: ${detail}`;
}
