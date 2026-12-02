// @vitest-environment node
import ts from "typescript";
import { describe, expect, it } from "vitest";
import hookSource from "../useNormalizationWorker.ts?raw";

/**
 * NORMALIZATION-WORKER-LIFECYCLE-001A — what the normalization hook can log or
 * show, checked on its TypeScript syntax tree. Anything it logged or showed
 * beyond its own fixed text could quote record or pool contents. The lifecycle
 * suite checks the console and the message on the paths it runs; these checks
 * hold on every path, one that only some batch sizes, replies or failure counts
 * reach included. Code is compared without its comments, so a comment can
 * neither satisfy nor break a check.
 * - The hook logs only through its three `console.error` calls, and never
 *   through `reportError`.
 * - Each line is built from fixed text, the reason a Worker was stopped (fixed
 *   text, or the deadline in whole seconds) and how many requests were
 *   rejected.
 * - The only errors its code throws, rejects a request with or stops a Worker
 *   with are its own `NormalizationWorkerError`s, each created in that `throw`,
 *   `reject` or call, with a kind written out; it constructs no other `…Error`
 *   or `…Exception`. That class and its table of messages are fixed text, and
 *   its one post to the Worker is inside a `try`, so the browser's error for a
 *   post does not escape.
 * - It imports only `useRef`, `useCallback` and `useEffect` from React and the
 *   two modules it normalizes with, and names no global but the twelve it
 *   uses, so it names no toast, page title, storage, performance mark,
 *   `fetch` or beacon.
 * Not checked here: how often a line is logged (the lifecycle suite checks
 * that on the paths it runs), an error the JavaScript engine raises on its own
 * inside the hook, and code written to hide what it reaches, such as a
 * function built from text.
 */
const FILE = "useNormalizationWorker.ts";
const source = ts.createSourceFile(FILE, hookSource, ts.ScriptTarget.Latest, true);
const printer = ts.createPrinter({ removeComments: true });

/** A node's code, without its comments. */
const text = (node: ts.Node): string => printer.printNode(ts.EmitHint.Unspecified, node, source);

/** A node's line and code, for the failure messages. */
const where = (node: ts.Node): string =>
  `line ${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${text(node)}`;

/** Every node of the hook, in source order. */
const nodes: ts.Node[] = [];
const collect = (node: ts.Node): void => {
  nodes.push(node);
  ts.forEachChild(node, collect);
};
collect(source);

/** The hook's top-level functions, by name. */
const topLevel = new Map(source.statements.filter(ts.isFunctionDeclaration).map((fn) => [fn.name?.text, fn]));

/** Whether `node` is inside the top-level function `name`. */
const within = (node: ts.Node, name: string): boolean =>
  ts.findAncestor(node.parent, (ancestor) => ancestor === topLevel.get(name)) !== undefined;

/** Whether `node` is the `index`th parameter's name of the top-level function `name`. */
const isParameterOf = (node: ts.Node, name: string, index: number): boolean =>
  ts.isParameter(node.parent) && node.parent.name === node && topLevel.get(name)?.parameters[index] === node.parent;

/** Fixed text: a string, a template without substitutions, or a choice between two such. */
const isFixed = (node: ts.Expression): boolean =>
  ts.isStringLiteral(node) ||
  ts.isNoSubstitutionTemplateLiteral(node) ||
  (ts.isParenthesizedExpression(node) && isFixed(node.expression)) ||
  (ts.isConditionalExpression(node) && isFixed(node.whenTrue) && isFixed(node.whenFalse));

/** Fixed text, or a template whose every substitution is one of `allowed`, written exactly so. */
const isBuiltFrom = (node: ts.Expression | undefined, allowed: string[]): boolean =>
  node !== undefined &&
  (isFixed(node) ||
    (ts.isTemplateExpression(node) && node.templateSpans.every((span) => allowed.includes(text(span.expression)))));

/** A plain call of `name`, such as `fail(...)`. */
const isCallOf = (node: ts.Node, name: string): node is ts.CallExpression =>
  ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name;

/** `new NormalizationWorkerError(kind)`, the kind written out or, in fail(), fail()'s `failure`. */
const isOwnError = (node: ts.Node | undefined): node is ts.NewExpression =>
  node !== undefined &&
  ts.isNewExpression(node) &&
  text(node.expression) === "NormalizationWorkerError" &&
  node.arguments?.length === 1 &&
  (ts.isStringLiteral(node.arguments[0]) || (text(node.arguments[0]) === "failure" && within(node, "fail")));

describe("what useNormalizationWorker can log or show, on every path", () => {
  it("names `console` only to call console.error, and never names reportError", () => {
    const consoleErrorCalls: string[] = [];
    const otherUses: string[] = [];
    for (const node of nodes) {
      if (ts.isIdentifier(node) && (node.text === "console" || node.text === "reportError")) {
        const parent = node.parent;
        // Written exactly `console.error(...)`, as the next test finds the lines: `console?.error` would escape it.
        const isConsoleErrorCall =
          node.text === "console" &&
          ts.isPropertyAccessExpression(parent) &&
          parent.expression === node &&
          text(parent) === "console.error" &&
          ts.isCallExpression(parent.parent) &&
          parent.parent.expression === parent;
        (isConsoleErrorCall ? consoleErrorCalls : otherUses).push(where(parent));
      }
    }
    expect(otherUses, "console used other than in a console.error(...) call, or reportError").toEqual([]);
    // A Worker that failed, a Worker that cannot be created, and a request that cannot be posted.
    expect(consoleErrorCalls, "the hook's console.error calls").toHaveLength(3);
  });

  it("builds every line from fixed text, the reason a Worker was stopped and how many requests were rejected", () => {
    const problems: string[] = [];
    for (const node of nodes) {
      if (ts.isCallExpression(node)) {
        // A line is fixed text; fail()'s may add the reason it was given and how many requests it rejected.
        if (text(node.expression) === "console.error") {
          const allowed = within(node, "fail") ? ["reason", "generation.pending.size"] : [];
          if (!(node.arguments.length === 1 && isBuiltFrom(node.arguments[0], allowed))) problems.push(where(node));
        }
        // fail() is given a kind written out and a reason: fixed text, what describeError says, or the deadline in whole seconds.
        if (isCallOf(node, "fail")) {
          const [, , kind, reason] = node.arguments;
          const reasonIsKnown =
            reason !== undefined &&
            (text(reason) === "describeError(event)" || isBuiltFrom(reason, ["Math.round(deadline / 1000)"]));
          if (!(node.arguments.length === 4 && kind !== undefined && ts.isStringLiteral(kind) && reasonIsKnown)) {
            problems.push(where(node));
          }
        }
      }
      // What describeError says is fixed text.
      if (ts.isReturnStatement(node) && within(node, "describeError") && !(node.expression && isFixed(node.expression))) {
        problems.push(where(node));
      }
      // `reason` is only fail()'s own parameter, logged unchanged in its line.
      if (ts.isIdentifier(node) && node.text === "reason") {
        const inLine =
          ts.isTemplateSpan(node.parent) &&
          node.parent.expression === node &&
          within(node, "fail") &&
          ts.findAncestor(node, (ancestor) => ts.isCallExpression(ancestor) && text(ancestor.expression) === "console.error") !==
            undefined;
        if (!(isParameterOf(node, "fail", 3) || inLine)) problems.push(where(node.parent));
      }
    }
    expect(problems, "console.error takes one argument of fixed text, in fail() adding only ${reason} and ${generation.pending.size}; fail() takes a kind written out and a known reason; `reason` is only fail()'s parameter").toEqual([]);
  });

  it("creates, throws, rejects with and stops a Worker with only its own error, of a fixed kind and with the fixed message", () => {
    const problems: string[] = [];
    // fail(), retire() and describeError() are declared once, at the top level, and only ever called directly.
    for (const name of ["fail", "retire", "describeError"]) {
      expect(topLevel.has(name), `top-level ${name}()`).toBe(true);
    }
    for (const node of nodes) {
      if (!ts.isIdentifier(node)) continue;
      const parent = node.parent;
      if (["fail", "retire", "describeError"].includes(node.text)) {
        const isDeclaration = ts.isFunctionDeclaration(parent) && parent.name === node && topLevel.get(node.text) === parent;
        const isCallee = ts.isCallExpression(parent) && parent.expression === node;
        if (!(isDeclaration || isCallee)) problems.push(where(parent));
      }
      // `reject` is the Promise executor's parameter, called directly or stored as the request's `reject`.
      if (node.text === "reject") {
        const isExecutorParameter =
          ts.isParameter(parent) &&
          parent.name === node &&
          (ts.isArrowFunction(parent.parent) || ts.isFunctionExpression(parent.parent)) &&
          parent.parent.parameters[1] === parent &&
          ts.isNewExpression(parent.parent.parent) &&
          text(parent.parent.parent.expression) === "Promise";
        const isCallee = ts.isCallExpression(parent) && parent.expression === node;
        const isStored = ts.isShorthandPropertyAssignment(parent);
        const isRequestMethod =
          (ts.isPropertyAccessExpression(parent) &&
            parent.name === node &&
            ts.isCallExpression(parent.parent) &&
            parent.parent.expression === parent) ||
          (ts.isPropertySignature(parent) && parent.name === node);
        if (!(isExecutorParameter || isCallee || isStored || isRequestMethod)) problems.push(where(parent));
      }
      // retire() passes on the error it was given only to the requests it rejects.
      if (node.text === "error" && within(node, "retire")) {
        const isRejected =
          ts.isCallExpression(parent) &&
          parent.arguments.length === 1 &&
          parent.arguments[0] === node &&
          ts.isPropertyAccessExpression(parent.expression) &&
          parent.expression.name.text === "reject";
        if (!(isParameterOf(node, "retire", 2) || isRejected)) problems.push(where(parent));
      }
      // `failure` outside the error class is only fail()'s parameter, turned into the hook's own error.
      if (node.text === "failure" && !ts.findAncestor(node, ts.isClassDeclaration)) {
        const isOwnErrorKind = ts.isNewExpression(parent) && isOwnError(parent) && parent.arguments?.[0] === node;
        if (!(isParameterOf(node, "fail", 2) || isOwnErrorKind)) problems.push(where(parent));
      }
    }
    for (const node of nodes) {
      // Every error created, with or without `new` (Error(...), new DOMException(...)), is the hook's own, of a fixed kind.
      if (
        (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
        /(^|\.)([A-Z]\w*)?(Error|Exception)$/.test(text(node.expression)) &&
        !isOwnError(node)
      ) {
        problems.push(where(node));
      }
      // ...and is used where it is created: thrown, passed alone to reject(), or passed to retire().
      if (isOwnError(node)) {
        const { parent } = node;
        const used =
          (ts.isThrowStatement(parent) && parent.expression === node) ||
          (isCallOf(parent, "reject") && parent.arguments.length === 1 && parent.arguments[0] === node) ||
          (isCallOf(parent, "retire") && parent.arguments.length === 3 && parent.arguments[2] === node);
        if (!used) problems.push(where(parent));
      }
      if (ts.isThrowStatement(node) && !isOwnError(node.expression)) problems.push(where(node));
      if (ts.isCallExpression(node)) {
        // reject() and retire() get the hook's own error, created there; in retire(), each request gets retire()'s.
        if (isCallOf(node, "reject") && !(node.arguments.length === 1 && isOwnError(node.arguments[0]))) {
          problems.push(where(node));
        }
        if (
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === "reject" &&
          !(within(node, "retire") && node.arguments.length === 1 && text(node.arguments[0]) === "error")
        ) {
          problems.push(where(node));
        }
        if (isCallOf(node, "retire") && !(node.arguments.length === 3 && isOwnError(node.arguments[2]))) {
          problems.push(where(node));
        }
      }
      // A Promise's executor names its parameters resolve and reject, so every rejection is seen above.
      if (ts.isNewExpression(node) && text(node.expression) === "Promise") {
        const executor = node.arguments?.[0];
        const names =
          executor && (ts.isArrowFunction(executor) || ts.isFunctionExpression(executor))
            ? executor.parameters.map((parameter) => text(parameter.name))
            : [];
        if (names.join(",") !== "resolve,reject") problems.push(where(node));
      }
      // The class itself names its own error only to create it.
      if (ts.isIdentifier(node) && node.text === "NormalizationWorkerError") {
        const isClassName = ts.isClassDeclaration(node.parent) && node.parent.name === node;
        const isCreated = ts.isNewExpression(node.parent) && node.parent.expression === node;
        const isType = ts.findAncestor(node.parent, ts.isTypeNode) !== undefined;
        if (!(isClassName || isCreated || isType)) problems.push(where(node.parent));
      }
    }
    // Its one post to the Worker is a statement of a `try` block, so a post that throws ends in its catch.
    const posts = nodes.filter(
      (node): node is ts.CallExpression =>
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "postMessage",
    );
    expect(posts.map(where), "one postMessage call").toHaveLength(1);
    const [post] = posts;
    const statement = post.parent;
    const block = statement.parent;
    const tryStatement = block.parent;
    expect(
      ts.isExpressionStatement(statement) &&
        ts.isBlock(block) &&
        ts.isTryStatement(tryStatement) &&
        tryStatement.tryBlock === block &&
        tryStatement.catchClause !== undefined,
      `postMessage directly in a try block with a catch: ${where(post)}`,
    ).toBe(true);
    expect(problems, "errors: only `new NormalizationWorkerError(\"kind\")`, thrown, passed to reject() or retire() where it is created").toEqual([]);

    // The error class takes its message from MESSAGES, and nothing else.
    const errorClass = source.statements.find(
      (statement): statement is ts.ClassDeclaration =>
        ts.isClassDeclaration(statement) && statement.name?.text === "NormalizationWorkerError",
    );
    expect(errorClass, "class NormalizationWorkerError").toBeDefined();
    expect(errorClass!.heritageClauses?.map((clause) => text(clause).trim())).toEqual(["extends Error"]);
    const [field, constructor, ...others] = errorClass!.members;
    expect(others.map(where), "other members of NormalizationWorkerError").toEqual([]);
    expect(field && text(field)).toBe("readonly failure: NormalizationFailure;");
    expect(constructor && ts.isConstructorDeclaration(constructor), "the constructor").toBe(true);
    const ctor = constructor as ts.ConstructorDeclaration;
    expect(ctor.parameters.map(text)).toEqual(["failure: NormalizationFailure"]);
    expect(ctor.body?.statements.map(text)).toEqual([
      "super(MESSAGES[failure]);",
      'this.name = "NormalizationWorkerError";',
      "this.failure = failure;",
    ]);
    // MESSAGES is fixed text, with RETRY, also fixed; neither is used anywhere else.
    const constants = new Map(
      source.statements
        .filter(ts.isVariableStatement)
        .flatMap((statement) => [...statement.declarationList.declarations])
        .map((declaration) => [text(declaration.name), { declaration, list: declaration.parent }]),
    );
    const retry = constants.get("RETRY");
    const messages = constants.get("MESSAGES");
    expect(retry && retry.list.flags & ts.NodeFlags.Const, "const RETRY").toBeTruthy();
    expect(messages && messages.list.flags & ts.NodeFlags.Const, "const MESSAGES").toBeTruthy();
    expect(retry!.declaration.initializer && isFixed(retry!.declaration.initializer), "RETRY is fixed text").toBe(true);
    const table = messages!.declaration.initializer;
    expect(table && ts.isObjectLiteralExpression(table), "MESSAGES is an object literal").toBe(true);
    const entries = (table as ts.ObjectLiteralExpression).properties;
    expect(
      entries.filter((entry) => !(ts.isPropertyAssignment(entry) && isBuiltFrom(entry.initializer, ["RETRY"]))).map(where),
      "MESSAGES entries other than fixed text with ${RETRY}",
    ).toEqual([]);
    const uses = (name: string) =>
      nodes.filter((node) => ts.isIdentifier(node) && node.text === name && !ts.isVariableDeclaration(node.parent));
    expect(uses("MESSAGES").map((node) => text(node.parent))).toEqual(["MESSAGES[failure]"]);
    expect(
      uses("RETRY").filter((node) => !(ts.findAncestor(node, (ancestor) => ancestor === table) && ts.isTemplateSpan(node.parent))).map(where),
      "RETRY used outside MESSAGES",
    ).toEqual([]);
  });

  it("imports only React's useRef, useCallback and useEffect and the two modules it normalizes with, and uses no other global", () => {
    // Static imports: the modules, and the values imported from them (types are erased).
    const imports = source.statements.filter(ts.isImportDeclaration);
    expect([...new Set(imports.map((declaration) => text(declaration.moduleSpecifier)))].sort()).toEqual([
      '"@/lib/normalizePaperData"',
      '"@/workers/normalization.worker"',
      '"react"',
    ]);
    const values = imports
      .filter((declaration) => !declaration.importClause?.isTypeOnly)
      .flatMap((declaration) => {
        const clause = declaration.importClause;
        const named: readonly ts.ImportSpecifier[] =
          clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : [];
        return [
          ...(clause?.name ? [`default ${clause.name.text}`] : []),
          ...(clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings) ? [`* as ${clause.namedBindings.name.text}`] : []),
          ...named.filter((element) => !element.isTypeOnly).map((element) => text(element)),
        ];
      });
    expect(values.sort()).toEqual(["normalizePaperData", "useCallback", "useEffect", "useRef"]);
    expect(source.statements.filter(ts.isExportDeclaration).filter((declaration) => declaration.moduleSpecifier).map(where), "re-exports").toEqual([]);
    const problems: string[] = [];
    for (const node of nodes) {
      // import() would bring in a module the list above does not show.
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) problems.push(where(node));
      // import.meta only gives the Worker script's URL.
      if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) {
        const url = node.parent.parent;
        const isWorkerUrl =
          ts.isPropertyAccessExpression(node.parent) &&
          node.parent.name.text === "url" &&
          ts.isNewExpression(url) &&
          text(url) === 'new URL("../workers/normalization.worker.ts", import.meta.url)';
        if (!isWorkerUrl) problems.push(where(node.parent));
      }
    }
    expect(problems, "import() or import.meta other than the Worker's URL").toEqual([]);

    // A `declare` would give a global a local name that the checker below resolves.
    expect(nodes.filter((node) => node.kind === ts.SyntaxKind.DeclareKeyword).map((node) => where(node.parent)), "declare").toEqual([]);

    // The globals it reads: every name in its code that it neither declares nor imports. A program of
    // this one file, without the standard library, leaves exactly those unresolved, except
    // `globalThis`, which the checker always knows and which reaches every other global.
    const host: ts.CompilerHost = {
      getSourceFile: (name) => (name === FILE ? source : undefined),
      getDefaultLibFileName: () => "lib.d.ts",
      writeFile: () => undefined,
      getCurrentDirectory: () => "/",
      getCanonicalFileName: (name) => name,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => "\n",
      fileExists: (name) => name === FILE,
      readFile: () => undefined,
    };
    const checker = ts
      .createProgram({ rootNames: [FILE], options: { noLib: true, noResolve: true, types: [] }, host })
      .getTypeChecker();
    const globals = new Set<string>();
    for (const node of nodes) {
      if (!ts.isIdentifier(node)) continue;
      const { parent } = node;
      // A property's name, or a name in a type, reads no global.
      if ((ts.isPropertyAccessExpression(parent) && parent.name === node) || ts.isQualifiedName(parent)) continue;
      if (ts.findAncestor(parent, (ancestor) => ts.isTypeNode(ancestor) && !ts.isExpressionWithTypeArguments(ancestor))) continue;
      if (node.text === "globalThis" || checker.getSymbolAtLocation(node) === undefined) globals.add(node.text);
    }
    expect([...globals].sort(), "globals the hook reads").toEqual([
      "Array",
      "Error",
      "ErrorEvent",
      "Map",
      "Math",
      "Number",
      "Promise",
      "URL",
      "Worker",
      "clearTimeout",
      "console",
      "setTimeout",
    ]);
  });
});
