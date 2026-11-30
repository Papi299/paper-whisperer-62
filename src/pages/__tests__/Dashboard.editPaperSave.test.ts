import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, it, expect } from "vitest";

/**
 * Dashboard's Edit Paper Save wiring —
 * PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001B.
 *
 * The Edit Paper suites drive the real dialog and the real `updatePaper`
 * through harnesses that call the same `prepareEditPaperUpdate` Dashboard
 * calls. Dashboard itself has no render-test harness (see
 * `Dashboard.deferredProviderQuota.test.ts`), so without this nothing would
 * notice it saving a different way: for example passing the changes straight
 * to `updatePaper`, which would skip the synonym canonicalization of edited
 * keywords, or canonicalizing a keyword list the user never edited.
 *
 * Parsed with the TypeScript parser and compared without comments, so a
 * comment can neither hide a change nor fake the expected text.
 */

const DASHBOARD = resolve(dirname(fileURLToPath(import.meta.url)), "../Dashboard.tsx");
const source = ts.createSourceFile(DASHBOARD, readFileSync(DASHBOARD, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const printer = ts.createPrinter({ removeComments: true });
const print = (node: ts.Node) => printer.printNode(ts.EmitHint.Unspecified, node, source).replace(/\s+/g, " ").trim();

function nodes<T extends ts.Node>(guard: (node: ts.Node) => node is T): T[] {
  const found: T[] = [];
  const visit = (node: ts.Node) => {
    if (guard(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("Dashboard's Edit Paper Save", () => {
  it("handleSavePaper writes the dialog's changes through prepareEditPaperUpdate, and nothing else", () => {
    const declarations = nodes(ts.isVariableDeclaration).filter(
      (declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === "handleSavePaper",
    );
    expect(declarations).toHaveLength(1);
    const handler = declarations[0].initializer;
    if (!handler || !ts.isArrowFunction(handler) || !ts.isBlock(handler.body)) {
      throw new Error("handleSavePaper is no longer an arrow function with a block body");
    }

    expect(handler.parameters.map(print)).toEqual(["changes: EditPaperChanges"]);
    expect(handler.body.statements.map(print)).toEqual([
      "if (!editingPaper) return false;",
      "return await updatePaper(editingPaper.id, prepareEditPaperUpdate(changes, synonymLookup));",
    ]);
  });

  it("is the one way the Edit Paper dialog saves", () => {
    const dialogs = nodes(ts.isJsxSelfClosingElement).filter((element) => element.tagName.getText(source) === "EditPaperDialog");
    expect(dialogs).toHaveLength(1);
    const onSave = dialogs[0].attributes.properties
      .filter(ts.isJsxAttribute)
      .filter((attribute) => attribute.name.getText(source) === "onSave");
    expect(onSave.map(print)).toEqual(["onSave={handleSavePaper}"]);
  });

  it("takes prepareEditPaperUpdate from the edit-draft module", () => {
    const imports = nodes(ts.isImportDeclaration).filter(
      (declaration) => ts.isStringLiteral(declaration.moduleSpecifier) && declaration.moduleSpecifier.text === "@/lib/editPaperDraft",
    );
    expect(imports.map(print)).toEqual(['import { prepareEditPaperUpdate, type EditPaperChanges } from "@/lib/editPaperDraft";']);
  });
});
