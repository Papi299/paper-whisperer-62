// @vitest-environment node
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";

import {
  GuardDiscoveryError,
  READING_LIMITS,
  discoverSources,
  formatViolation,
  isTestPath,
  scanHtmlPage,
  scanRepository,
  scanScript,
  type GuardRule,
  type KnownModules,
} from "./htmlSinkGuard";

/**
 * HTML-sink guard: the suite (CodeQL Q3, part 4). The first block scans the
 * repository itself and is the guard; the rest qualifies the scanner it uses.
 * What each rule covers, and what no rule can see, is described in
 * `htmlSinkGuard.ts`.
 *
 * A failure in the first block names the file, the position and the rule. The
 * fix is to render the value as text or to build the element without markup.
 * If a construct must stay, it needs a reviewed exception for that one
 * construct, with its trust contract; see the scanner's header.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

describe("HTML sink guard — this repository", () => {
  const report = scanRepository(ROOT);

  it("reads the production source of the web app, its Worker, the code shared with Edge Functions and the extension", () => {
    const { scripts, html, assets, excludedTests } = report.sources;
    expect(scripts).toEqual(
      expect.arrayContaining([
        "extension/src/popup.ts",
        "extension/src/detectPaperFromMetadata.ts",
        "src/App.tsx",
        "src/main.tsx",
        "src/workers/normalization.worker.ts",
        "supabase/functions/_shared/askPaperLume/contract.ts",
        "supabase/functions/_shared/librarySearch/contract.ts",
      ]),
    );
    expect(html).toEqual(expect.arrayContaining(["extension/popup.html", "index.html"]));
    expect(assets).toEqual(expect.arrayContaining(["public/robots.txt", "src/index.css"]));
    expect(excludedTests).toEqual(
      expect.arrayContaining(["extension/src/__tests__/popup.test.ts", "src/test/htmlSinkGuard.test.ts"]),
    );
  });

  it("leaves out no file that the build copies to the site", () => {
    const { scripts, html, assets } = report.sources;
    const shipped = readdirSync(join(ROOT, "public"), { recursive: true, encoding: "utf8" })
      .map((path) => `public/${path}`)
      .filter((path) => statSync(join(ROOT, path)).isFile() && !path.endsWith("/.DS_Store"));
    expect(shipped).toContain("public/robots.txt");
    expect([...scripts, ...html, ...assets].filter((path) => path.startsWith("public/")).sort()).toEqual(shipped.sort());
  });

  it("holds no construct that hands text to the browser as markup, a stylesheet or code", () => {
    expect(report.violations.map(formatViolation)).toEqual([]);
  });
});

/** What a fixture may import. */
const KNOWN: KnownModules = {
  scripts: new Set([
    "src/components/ui/button.tsx",
    "src/lib/papers/index.ts",
    "src/pages/Library.tsx",
    "src/workers/normalization.worker.ts",
  ]),
  packages: new Set(["@tanstack/react-query", "@xmldom/xmldom", "react"]),
};

/** The rules a fixture breaks, in order, when it is production code. */
const rulesOf = (source: string, file = "src/fixture.tsx"): GuardRule[] =>
  scanScript(file, source, KNOWN).map(({ rule }) => rule);

describe("HTML sink guard — constructs it reports", () => {
  const RAW: GuardRule = "react-raw-html";
  const WRITE: GuardRule = "markup-write";
  const INSERT: GuardRule = "markup-insertion";
  const ATTRIBUTE: GuardRule = "markup-attribute";
  const CODE: GuardRule = "style-or-script-injection";
  const UNSCANNED: GuardRule = "unscanned-code";

  it.each<[string, GuardRule[], string]>([
    ["React's raw markup prop on an element", [RAW, RAW], `const x = <p dangerouslySetInnerHTML={{ __html: abstract }} />;`],
    ["React's raw markup prop on a component", [RAW], `const x = <Abstract dangerouslySetInnerHTML={markup} />;`],
    ["a props object spread onto an element", [RAW, RAW], `const props = { dangerouslySetInnerHTML: { __html: abstract } }; const x = <p {...props} />;`],
    ["a props object that names a variable", [RAW], `const props = { title, dangerouslySetInnerHTML };`],
    ["React.createElement with the raw prop", [RAW, RAW], `React.createElement("p", { dangerouslySetInnerHTML: { __html: abstract } });`],
    ["a component that takes the raw prop to pass it on", [RAW, RAW], `function Abstract({ dangerouslySetInnerHTML, ...rest }) { ({ dangerouslySetInnerHTML: markup } = rest); }`],
    ["the raw prop set on a props object", [RAW], `props.dangerouslySetInnerHTML = markup;`],
    ["the raw prop defined on a props object", [RAW], `Object.defineProperty(props, "dangerouslySetInnerHTML", { value: markup });`],
    ["the payload key in brackets", [RAW], `const markup = { ["__html"]: abstract };`],

    ["innerHTML", [WRITE], `element.innerHTML = abstract;`],
    ["outerHTML", [WRITE], `element.outerHTML = abstract;`],
    ["a bracket key", [WRITE], `element["innerHTML"] = abstract;`],
    ["a template literal key", [WRITE], "element[`outerHTML`] = abstract;"],
    ["a key held in a const", [WRITE], `const KEY = "innerHTML"; element[KEY] = abstract;`],
    ["a key joined from static strings", [WRITE, WRITE, WRITE], "const SIDE = 'inner', REST = 'HTML'; element[SIDE + 'HTML'] = abstract; element[`${SIDE}HTML`] = abstract; element[`inner${REST}`] = abstract;"],
    ["a const name that two functions use", [WRITE], `function a() { const KEY = "innerHTML"; element[KEY] = abstract; } function b() { const KEY = "title"; element[KEY] = title; }`],
    ["a key joined from consts declared later", [WRITE], `const show = () => { element[KEY] = abstract; }; const KEY = PREFIX + "HTML"; const PREFIX = "inner";`],
    ["a key chosen by a conditional", [WRITE, WRITE], `element[plain ? "textContent" : "innerHTML"] = abstract; element[rich ? "outerHTML" : "textContent"] = abstract;`],
    ["a compound assignment", [WRITE], `element.innerHTML += abstract;`],
    ["logical assignments", [WRITE, WRITE, WRITE], `a.innerHTML ??= x; b.innerHTML ||= x; c.innerHTML &&= x;`],
    ["type assertions around the element", [WRITE], `(element as HTMLElement)!.innerHTML = abstract;`],
    ["type assertions around the property", [WRITE, WRITE], `(element.innerHTML as string) = abstract; (element.innerHTML satisfies string) = abstract;`],
    ["array destructuring targets", [WRITE, WRITE], `[element.innerHTML] = [abstract]; [, ...element.innerHTML] = abstracts;`],
    ["object destructuring targets", [WRITE, WRITE], `({ abstract: element.innerHTML } = paper); ({ title, ...element.innerHTML } = paper);`],
    ["loop variables", [WRITE, WRITE], `for (element.innerHTML of abstracts) count += 1; for (element.innerHTML in papers) count += 1;`],
    ["Object.assign onto an element", [WRITE], `Object.assign(element, { innerHTML: abstract });`],
    ["Reflect.set and Reflect.defineProperty", [WRITE, WRITE], `Reflect.set(element, "innerHTML", abstract); Reflect.defineProperty(props, "innerHTML", { value: abstract });`],
    ["a shadow root", [WRITE], `element.attachShadow({ mode: "open" }).innerHTML = abstract;`],
    ["the textarea decoder part 3 removed", [WRITE], `function decode(text: string) { const area = document.createElement("textarea"); area.innerHTML = text; return area.value; }`],
    ["a detached template", [WRITE], `const holder = document.createElement("template"); holder.innerHTML = abstract;`],
    ["a frame's srcdoc, as a property and as a prop", [WRITE, WRITE], `frame.srcdoc = abstract; props.srcDoc = abstract;`],

    ["insertAdjacentHTML", [INSERT], `element.insertAdjacentHTML("beforeend", abstract);`],
    ["insertAdjacentHTML by an optional call", [INSERT], `element?.insertAdjacentHTML?.("beforeend", abstract);`],
    ["insertAdjacentHTML by a bracket key", [INSERT], `element["insertAdjacentHTML"]("beforeend", abstract);`],
    ["insertAdjacentHTML bound for later", [INSERT], `const insert = element.insertAdjacentHTML.bind(element);`],
    ["insertAdjacentHTML taken by destructuring", [INSERT, INSERT], `const { insertAdjacentHTML: insert } = element; ({ insertAdjacentHTML: other } = element);`],
    ["createContextualFragment", [INSERT], `document.createRange().createContextualFragment(abstract);`],
    ["DOMParser", [INSERT, INSERT], `const page = new DOMParser().parseFromString(abstract, "text/html");`],
    ["DOMParser from window", [INSERT], `const parser = new window.DOMParser();`],
    ["DOMParser under another name", [INSERT, INSERT], `const Parser = DOMParser; const tools = { DOMParser };`],
    ["setHTMLUnsafe", [INSERT], `element.setHTMLUnsafe(abstract);`],
    ["setHTML, which also parses", [INSERT], `element.setHTML(abstract);`],
    ["Document.parseHTML and parseHTMLUnsafe", [INSERT, INSERT], `const page = Document.parseHTML(abstract); const other = Document.parseHTMLUnsafe(abstract);`],
    ["document.write", [INSERT], `document.write(abstract);`],
    ["writeln through window", [INSERT], `window.document.writeln(abstract);`],
    ["write on another frame's document", [INSERT], `frame.contentDocument!.write(abstract);`],
    ["write on ownerDocument, as a member and as a name", [INSERT, INSERT], `element.ownerDocument.write(abstract); function print(ownerDocument) { ownerDocument.write(abstract); }`],
    ["write through a name for the document", [INSERT], `const page = window.document; page.write(abstract);`],
    ["write through a renamed document", [INSERT], `const { document: page } = window; page["write"](abstract);`],
    ["write on parameters typed as documents", [INSERT, INSERT], `function print(page: Document | null, frame: HTMLDocument) { page?.write(abstract); frame.write(abstract); }`],
    ["write taken by destructuring", [INSERT, INSERT, INSERT], `const { write } = document; function print({ writeln }: Document) {} ({ write: put } = document);`],
    ["write taken from a document inside a pattern", [INSERT, INSERT], `const { document: { write } } = window; ({ ownerDocument: { writeln } } = element);`],
    ["the insertHTML editing command, in any case", [INSERT, INSERT], `document.execCommand("insertHTML", false, abstract); document.execCommand("InsertHtml", false, abstract);`],
    ["an editing command chosen at run time", [INSERT, INSERT], `document.execCommand(command, false, abstract); const edit = document.execCommand.bind(document);`],

    ["a frame's srcDoc prop", [ATTRIBUTE], `const x = <iframe srcDoc={abstract} />;`],
    ["srcDoc in a props object", [WRITE], `const props = { srcDoc: abstract };`],
    ["setAttribute with srcdoc, in any case", [ATTRIBUTE, ATTRIBUTE], `frame.setAttribute("srcdoc", abstract); frame.setAttribute("SrcDoc", abstract);`],
    ["setAttribute with an inline handler", [ATTRIBUTE], `element.setAttribute("onclick", code);`],
    ["setAttributeNS", [ATTRIBUTE], `frame.setAttributeNS(null, "srcdoc", abstract);`],
    ["an attribute name chosen at run time", [ATTRIBUTE, ATTRIBUTE], `element.setAttribute(name, value); let attribute = "title"; attribute = pick(); element.setAttribute(attribute, value);`],

    ["a style element", [CODE], `const x = <style>{css}</style>;`],
    ["the removed chart module's style element", [CODE, RAW, RAW], `const x = <style dangerouslySetInnerHTML={{ __html: css }} />;`],
    ["a script element", [CODE], `const x = <script src={url} />;`],
    ["an element named by a const", [CODE], `const Tag = "style"; const x = <Tag>{css}</Tag>;`],
    ["createElement with style", [CODE], `const sheet = document.createElement("style");`],
    ["createElement with script, in any case", [CODE], `const loader = document.createElement("SCRIPT");`],
    ["React.createElement with style", [CODE, CODE], `React.createElement("style", null, css); createElement("style", null, css);`],
    ["createElementNS with script, with and without a prefix", [CODE, CODE], `document.createElementNS(SVG, "script"); document.createElementNS(SVG, "svg:script");`],
    ["an element name chosen at run time", [CODE], `const node = document.createElement(tag);`],
    ["insertRule and addRule", [CODE, CODE], `sheet.insertRule(rule, 0); sheet.addRule("p", css);`],
    ["a constructed stylesheet", [CODE, CODE, CODE], `new CSSStyleSheet().replaceSync(css); const sheet = new window.CSSStyleSheet();`],
    ["adoptedStyleSheets", [CODE], `document.adoptedStyleSheets = [sheet];`],
    ["a stylesheet API taken by destructuring", [CODE, CODE], `const { CSSStyleSheet: Sheet } = window; ({ insertRule: insert } = sheet);`],
    ["cssText, as a property and as a key", [CODE, CODE], `element.style.cssText = css; Object.assign(element.style, { cssText: css });`],
    ["text assigned to style", [CODE, CODE], `element.style = css; element.style += css;`],
    ["setAttribute with style", [CODE], `element.setAttribute("style", css);`],

    ["test code imported by production code", [UNSCANNED, UNSCANNED], `import { paper } from "./__tests__/fixtures"; import "@/test/setup";`],
    ["a module the scan does not read", [UNSCANNED], `export { parse } from "../supabase/functions/_shared/xmlText";`],
    ["a module by its address on the site", [UNSCANNED], `const tool = import("/tool.js");`],
    ["a module from another origin", [UNSCANNED], `import { render } from "https://cdn.example/render.js";`],
    ["a module under an unknown alias", [UNSCANNED], `import { render } from "@shared/render";`],
    ["a module outside the package that its path starts with", [UNSCANNED, UNSCANNED], `import "react/../../scripts/tool"; import("@tanstack/react-query/../../../scripts/tool");`],
    ["a Worker the scan does not read", [UNSCANNED], `new Worker(new URL("../scripts/worker.ts", import.meta.url));`],
    ["a module path chosen at run time", [UNSCANNED], `const page = import(path);`],
    ["import.meta.glob", [UNSCANNED], `const pages = import.meta.glob("./pages/*.tsx");`],
    ["a file that does not parse", ["unparsable-source"], `const = 1;`],
  ])("reports %s", (_label, rules, source) => {
    expect(rulesOf(source)).toEqual(rules);
  });

  it("says where each construct is", () => {
    const source = ["export function Abstract({ text }) {", "  return (", "    <p", "      dangerouslySetInnerHTML={{", "        __html: text,", "      }}", "    />", "  );", "}"].join("\n");
    expect(scanScript("src/components/Abstract.tsx", source, KNOWN).map(formatViolation)).toEqual([
      "src/components/Abstract.tsx:4:7 react-raw-html: dangerouslySetInnerHTML",
      "src/components/Abstract.tsx:5:9 react-raw-html: __html",
    ]);
  });

  it("reads each kind of script by its own grammar", () => {
    const element = `const x = <p dangerouslySetInnerHTML={markup} />;`;
    for (const file of ["src/a.tsx", "src/a.jsx", "src/a.js", "src/a.mjs", "src/a.cjs"]) expect(rulesOf(element, file)).toEqual([RAW]);
    // In these files `<HTMLElement>` is a type assertion, not an element.
    const assertion = `(<HTMLElement>element).innerHTML = abstract; (<string>element.outerHTML) = abstract;`;
    for (const file of ["src/a.ts", "src/a.mts", "src/a.cts"]) expect(rulesOf(assertion, file)).toEqual([WRITE, WRITE]);
  });
});

describe("HTML sink guard — code it accepts", () => {
  it.each<[string, string]>([
    ["comments that name sinks", `// element.innerHTML = abstract;\n/* <p dangerouslySetInnerHTML={{ __html: x }} /> document.write(x) */`],
    ["strings that name sinks", `const note = "Never assign innerHTML or use dangerouslySetInnerHTML.";`],
    ["a string that holds markup and reaches no sink", "const label = `<b>${title}</b>`;"],
    ["types that name sinks", `type Props = { dangerouslySetInnerHTML?: { __html: string }; innerHTML?: string }; interface Frame { srcDoc: string; write(text: string): void } let parser: DOMParser | undefined; type Parser = typeof DOMParser; interface Sheet extends CSSStyleSheet {}`],
    ["a package's own parser, imported under another name", `import { DOMParser as XmlParser } from "@xmldom/xmldom"; const parser = new XmlParser();`],
    ["scientific text rendered by React", `const x = <p title="A < B">{"p < 0.05, 95% CI, R&D, A &lt; B, A < B, &unknown; and 'quoted' names"}{paper.title}</p>;`],
    ["a decoded character reference rendered as text", `const x = <p>{decodeHTMLEntities("A &amp;lt; B")}</p>;`],
    ["text written with textContent", `element.textContent = abstract; element.innerText = abstract;`],
    ["elements built without markup", `const link = document.createElement("a"); link.href = url; link.download = name; document.head.appendChild(link);`],
    ["attributes that are not markup", `element.setAttribute("aria-label", title); element.setAttribute("data-paper-id", id); icon.setAttributeNS(null, "viewBox", box);`],
    ["React and DOM event handlers", `const x = <button onClick={() => save(abstract)} />; element.addEventListener("click", save);`],
    ["reading a serialization", `const copy = element.innerHTML; const parts = { html: element.innerHTML, ...element.outerHTML }; last = element.innerHTML; for (const character of element.innerHTML) count += 1; if (element.outerHTML === copy) count += 1; const { innerHTML } = element; ({ innerHTML: copy } = element);`],
    ["React style objects and single CSS properties", `const x = <i style={{ backgroundColor: project.color }} />; element.style.setProperty("--proj-color", color); element.style.color = color; row.style = { color }; props.style ??= { color };`],
    ["writes that are not to a document", `writer.write(chunk); process.stdout.write(line); navigator.clipboard.writeText(title); const { write } = stream; ({ write: put } = stream); const { stdout: { write: print } } = process; ({ stdout: { write: print } } = process);`],
    ["editing commands other than insertHTML", `document.execCommand("copy");`],
    ["object values that name sinks", `const field = { key: "innerHTML", label: "A < B", html: "<sup>2</sup>" };`],
    ["names that only resemble sinks", `const [html, setHTML] = useState(""); setHTML(title); const innerHtmlLength = 1; table.insertRow(row); parser.parse(text); record.parseFromText(text);`],
    ["a component created with React.createElement", `React.createElement(Panel, { title });`],
    ["imports of scanned files", `import { Button } from "@/components/ui/button"; export * from "./lib/papers"; const page = import("./pages/Library");`],
    ["declared packages, and an image from elsewhere", `import { useQuery } from "@tanstack/react-query"; import { jsx } from "react/jsx-runtime"; import mark from "../assets/brand/mark.svg?no-inline";`],
    ["a scanned Worker", `new Worker(new URL("./workers/normalization.worker.ts", import.meta.url), { type: "module" });`],
  ])("accepts %s", (_label, source) => {
    expect(scanScript("src/fixture.tsx", source, KNOWN).map(formatViolation)).toEqual([]);
  });
});

/** What the guard says about a fixture, a line of it per item: the place, the rule and the detail of each finding. */
const findingsOf = (source: string[], file = "src/fixture.tsx"): string[] =>
  scanScript(file, source.join("\n"), KNOWN).map((violation) => formatViolation(violation).slice(file.length + 1));

describe("HTML sink guard — which declaration a name refers to", () => {
  const WRITE = "markup-write: a write to .innerHTML";

  it.each<[string, string[], string[]]>([
    [
      "the const of its own function, the sink first",
      [`function a() { const KEY = "innerHTML";`, `element[KEY] = abstract; }`, `function b() { const KEY = "title";`, `element[KEY] = title; }`],
      [`2:1 ${WRITE}`],
    ],
    [
      "the const of its own function, the sink last",
      [`function a() { const KEY = "title";`, `element[KEY] = title; }`, `function b() { const KEY = "innerHTML";`, `element[KEY] = abstract; }`],
      [`4:1 ${WRITE}`],
    ],
    [
      "the const of its own block",
      [`const KEY = "title";`, `if (rich) { const KEY = "innerHTML";`, `element[KEY] = abstract; }`, `element[KEY] = title;`],
      [`3:1 ${WRITE}`],
    ],
    [
      "the file's const, next to a block that has its own",
      [`const KEY = "innerHTML";`, `if (plain) { const KEY = "title";`, `element[KEY] = title; }`, `element[KEY] = abstract;`],
      [`4:1 ${WRITE}`],
    ],
    [
      "the file's const, next to a function that a block declares",
      [`const KEY = "innerHTML"; { function KEY() {}`, `element[KEY] = title; }`, `element[KEY] = abstract;`],
      [`3:1 ${WRITE}`],
    ],
    [
      "a const further out, from functions inside each other",
      [`const KEY = "innerHTML";`, `const show = () => { const title = "title"; return () => {`, `element[KEY] = abstract; }; };`],
      [`3:1 ${WRITE}`],
    ],
    [
      "what a const meant where it was declared, not where it is used",
      [`const SIDE = "inner"; const KEY = SIDE + "HTML";`, `function show() { const SIDE = "outer";`, `element[KEY] = abstract; }`],
      [`3:1 ${WRITE}`],
    ],
    [
      "a parameter, a caught value or a loop's variable, whose text nothing fixes",
      [
        `const KEY = "innerHTML";`,
        `function set(KEY: string) { element[KEY] = title; }`,
        `try { save(); } catch (KEY) { element[KEY] = title; }`,
        `for (const KEY of keys) element[KEY] = title;`,
      ],
      [],
    ],
    [
      "a document, by the same rules",
      [`const page = document;`, `function print(page: Stream) { page.write(line); }`, `page.write(abstract);`],
      ["3:1 markup-insertion: document.write"],
    ],
  ])("takes %s", (_label, source, expected) => {
    expect(findingsOf(source)).toEqual(expected);
  });

  it("follows a name in every kind of script, and an exported one too", () => {
    for (const name of ["a.ts", "a.tsx", "a.mts", "a.cts", "a.js", "a.jsx", "a.mjs", "a.cjs", ".a.ts", "A.TS"]) {
      for (const declared of [`const KEY = "innerHTML";`, `export const KEY = "innerHTML";`]) {
        expect(findingsOf([declared, `element[KEY] = abstract;`], `src/${name}`), name).toEqual([`2:1 ${WRITE}`]);
      }
    }
  });
});

describe("HTML sink guard — texts it knows only in part", () => {
  const ATTRIBUTE = "markup-attribute: an attribute name decided at run time";
  const ELEMENT = "style-or-script-injection: an element name decided at run time";
  const COMMAND = "markup-insertion: .execCommand";
  const MODULE = "unscanned-code: a module path decided at run time";

  it.each<[string, string[], string[]]>([
    ["an attribute", [`element.setAttribute(wide ? "title" : name, value);`], [`1:1 ${ATTRIBUTE}`]],
    ["an attribute with a fallback", [`element.setAttribute(name ?? "title", value);`, `element.setAttribute(name || "title", value);`], [`1:1 ${ATTRIBUTE}`, `2:1 ${ATTRIBUTE}`]],
    ["an attribute in a namespace", [`element.setAttributeNS(null, wide ? "viewBox" : name, value);`], [`1:1 ${ATTRIBUTE}`]],
    ["an attribute from a spread", [`element.setAttribute(...pair);`, `element.setAttributeNS(...triple);`, `element.setAttributeNS(null, ...pair);`], [`1:1 ${ATTRIBUTE}`, `2:1 ${ATTRIBUTE}`, `3:1 ${ATTRIBUTE}`]],
    ["an element of a document", [`document.createElement(wide ? "div" : tag);`], [`1:1 ${ELEMENT}`]],
    ["an element in a namespace", [`document.createElementNS(SVG, wide ? "g" : tag);`], [`1:1 ${ELEMENT}`]],
    ["an editing command", [`document.execCommand(rich ? "copy" : command, false, value);`], [`1:1 ${COMMAND}`]],
    ["a module", [`import(wide ? "./pages/Library" : path);`], [`1:1 ${MODULE}`]],
    ["a Worker", [`new Worker(new URL(wide ? "./workers/normalization.worker.ts" : path, import.meta.url));`], [`1:12 ${MODULE}`]],
    ["a module held in a const", [`const TARGET = wide ? "./pages/Library" : path;`, `import(TARGET);`], [`2:1 ${MODULE}`]],
    ["a const that names another one", [`const PART = wide ? "title" : name;`, `const NAME = PART;`, `element.setAttribute(NAME, value);`], [`3:1 ${ATTRIBUTE}`]],
    [
      "a name declared with a text, which it need not keep",
      [`let NAME = "title";`, `element.setAttribute(NAME, value);`, `function set(name = "title") {`, `element.setAttribute(name, value); }`, `const { label = "title" } = options;`, `element.setAttribute(label, value);`],
      [`2:1 ${ATTRIBUTE}`, `4:1 ${ATTRIBUTE}`, `6:1 ${ATTRIBUTE}`],
    ],
    ["the end of a joined text", [`element.setAttribute("data-" + (wide ? "id" : name), value);`, "element.setAttribute(`data-${wide ? 'id' : name}`, value);"], [`1:1 ${ATTRIBUTE}`, `2:1 ${ATTRIBUTE}`]],
    ["the start of a joined text", [`element.setAttribute((wide ? "data" : name) + "-id", value);`, "element.setAttribute(`${wide ? 'data' : name}-id`, value);"], [`1:1 ${ATTRIBUTE}`, `2:1 ${ATTRIBUTE}`]],
  ])("refuses %s when one possibility is decided at run time", (_label, source, expected) => {
    expect(findingsOf(source)).toEqual(expected);
  });

  it.each<[string, string]>([
    ["a name the file does not declare", `element.setAttribute(name, value);`],
    ["a parameter", `function set(name) { element.setAttribute(name, value); }`],
    ["a variable without a value", `let name; element.setAttribute(name, value);`],
    ["what a pattern takes out of an object", `const { name } = options; element.setAttribute(name, value);`],
    ["what a pattern takes out of an array", `const [name] = names; element.setAttribute(name, value);`],
    ["a loop's variable", `for (const name of names) element.setAttribute(name, value);`],
    ["a caught value", `try { save(); } catch (name) { element.setAttribute(name, value); }`],
    ["an import", `import { name } from "react"; element.setAttribute(name, value);`],
    ["a function", `function name() {} element.setAttribute(name, value);`],
    ["what a function returns", `element.setAttribute(pick(), value);`],
    ["an object's field", `const names = { title: "title" }; element.setAttribute(names.title, value);`],
    ["an array's item", `const names = ["title"]; element.setAttribute(names[0], value);`],
    ["a text that a method makes", `element.setAttribute("title".trim(), value);`],
    ["a tagged template", "element.setAttribute(String.raw`title`, value);"],
    ["an assignment", `element.setAttribute((name = "title"), value);`],
    ["the last of several expressions", `element.setAttribute((save(), "title"), value);`],
  ])("takes %s for something decided at run time", (_label, source) => {
    expect(scanScript("src/fixture.tsx", source, KNOWN).map(({ detail }) => detail)).toEqual(["an attribute name decided at run time"]);
  });

  it.each<[string, string[], string[]]>([
    ["an attribute", [`frame.setAttribute(wide ? "srcdoc" : name, value);`], [`1:1 ${ATTRIBUTE}`, `1:1 markup-attribute: setAttribute("srcdoc")`]],
    ["an element of a document", [`document.createElement(wide ? "script" : tag);`], [`1:1 style-or-script-injection: createElement("script")`, `1:1 ${ELEMENT}`]],
    ["an editing command", [`document.execCommand(rich ? "insertHTML" : command, false, abstract);`], [`1:1 ${COMMAND}`]],
    ["a module", [`import(wide ? "./pages/Missing" : path);`], [`1:1 ${MODULE}`, `1:1 unscanned-code: "./pages/Missing" leads to a file this scan does not read`]],
    ["a property", [`element[rich ? "innerHTML" : name] = abstract;`], ["1:1 markup-write: a write to .innerHTML"]],
    [
      "a property with a fallback or a condition",
      [`element[name ?? "innerHTML"] = abstract;`, `element[name || "innerHTML"] = abstract;`, `element[rich && "innerHTML"] = abstract;`],
      ["1:1 markup-write: a write to .innerHTML", "2:1 markup-write: a write to .innerHTML", "3:1 markup-write: a write to .innerHTML"],
    ],
    ["a property joined from parts", [`element[(rich ? "inner" : side) + "HTML"] = abstract;`], ["1:1 markup-write: a write to .innerHTML"]],
    ["a property held in a const", [`const KEY = key ?? "innerHTML";`, `element[KEY] = abstract;`], ["2:1 markup-write: a write to .innerHTML"]],
    [
      "a name that can change, or that has a default",
      [`let KEY = "innerHTML";`, `element[KEY] = abstract;`, `function set(key = "innerHTML") {`, `element[key] = abstract; }`, `const { name = "innerHTML" } = options;`, `element[name] = abstract;`],
      ["2:1 markup-write: a write to .innerHTML", "4:1 markup-write: a write to .innerHTML", "6:1 markup-write: a write to .innerHTML"],
    ],
    [
      "a name that is declared more than once",
      [`var KEY = "title"; var KEY = "innerHTML";`, `element[KEY] = abstract;`, `var NAME = "innerHTML"; var NAME = "title";`, `element[NAME] = abstract;`, `function set(key) { var key = "innerHTML";`, `element[key] = abstract; }`],
      ["2:1 markup-write: a write to .innerHTML", "4:1 markup-write: a write to .innerHTML", "6:1 markup-write: a write to .innerHTML"],
    ],
    ["a method", [`element[rich ? "insertAdjacentHTML" : method]("beforeend", abstract);`], ["1:1 markup-insertion: .insertAdjacentHTML"]],
    ["a key", [`const props = { [raw ? "__html" : name]: abstract };`, `Reflect.set(element, rich ? "innerHTML" : name, abstract);`], ["1:17 react-raw-html: __html", "2:1 markup-write: the key innerHTML"]],
    ["a React element", [`React.createElement(styled ? "style" : Panel, props);`, `const Tag = styled ? "style" : Panel; const x =`, `<Tag />;`], [`1:1 style-or-script-injection: createElement("style")`, "3:1 style-or-script-injection: <style>"]],
    [
      "a document",
      [`(frame.contentDocument ?? other).write(abstract);`, `(other || document).write(abstract);`, `(own && document).write(abstract);`, `const page = own ? document : stream;`, `page.write(abstract);`],
      ["1:1 markup-insertion: document.write", "2:1 markup-insertion: document.write", "3:1 markup-insertion: document.write", "5:1 markup-insertion: document.write"],
    ],
    [
      "a pattern with a default, whether its key or its default is the document",
      [`({ document: { write } = stream } = frame);`, `({ stream: { write } = document } = frame);`],
      ["1:16 markup-insertion: document.write", "2:14 markup-insertion: document.write"],
    ],
    [
      "a style for which a pattern's default is an object",
      [`({ css: element.style = {} } = theme);`, `[element.style = {}] = styles;`],
      ["1:9 style-or-script-injection: a write to .style", "2:2 style-or-script-injection: a write to .style"],
    ],
  ])("reports the sink among the possibilities of %s", (_label, source, expected) => {
    expect(findingsOf(source)).toEqual(expected);
  });

  it.each<[string, string[]]>([
    ["attributes, each one harmless", [`element.setAttribute(wide ? "title" : "aria-label", value);`, `const NAME = wide ? "title" : "lang";`, `element.setAttribute(NAME, value);`]],
    ["an attribute and an element with a spread after the name", [`element.setAttribute("title", ...values);`, `document.createElement("div", ...options);`]],
    ["an attribute whose const shares its name with a type", [`const NAME = "title"; type NAME = typeof NAME;`, `element.setAttribute(NAME, value);`]],
    ["attributes joined from known parts", ["element.setAttribute(`data-${wide ? 'id' : 'kind'}`, value);", `element.setAttribute("aria-" + (wide ? "label" : "hidden"), value);`]],
    ["an empty text, which is as known as any other", [`element.setAttribute("title" + (wide ? "" : "s"), value);`, "element.setAttribute(`${''}title`, value);"]],
    ["elements, each one harmless", [`document.createElement(wide ? "section" : "div");`]],
    ["editing commands, none of them insertHTML", [`document.execCommand(cut ? "cut" : "copy");`]],
    ["modules, each one scanned", [`import(wide ? "./pages/Library" : "./lib/papers");`]],
    ["a property that is harmless or unknown", [`element[wide ? "title" : name] = title;`, `record[name] = value;`]],
    ["a React element that is harmless or a component", [`React.createElement(wide ? "div" : Panel, props);`, `const Tag = wide ? "section" : Panel; const x = <Tag />;`]],
    ["what a pattern takes out of a stream, by default or beside a document", [`({ stdout: { write } = stream } = process);`, `({ write } = stream, document);`]],
  ])("accepts %s", (_label, source) => {
    expect(findingsOf(source)).toEqual([]);
  });
});

describe("HTML sink guard — how far it reads", () => {
  const { texts, length, steps } = READING_LIMITS;
  const TOO_MANY = `evaluation-limit: more than ${texts} possible texts`;
  const TOO_LONG = `evaluation-limit: a text of more than ${length} characters`;
  const TOO_FAR = `evaluation-limit: more than ${steps} expressions and names to follow`;
  const CIRCULAR = "evaluation-limit: a name defined through itself";

  /** `count` choices between two texts, one after the other: 2 ** `count` texts. */
  const choices = (count: number) => Array.from({ length: count }, (_, n) => `(c${n} ? "a" : "b")`).join(" + ");
  /** A text of `count` terms. The whole is the first expression, and its first term is expression number `count`. */
  const terms = (count: number) => Array.from({ length: count }, () => `"a"`).join(" + ");
  /** `count` names for a document, each for the one before it. Every one takes two steps: the name, and its declaration. */
  const pages = (count: number) => Array.from({ length: count }, (_, n) => `const page${n + 1} = ${n === 0 ? "document" : `page${n}`};`).join(" ");
  const attribute = (text: string) => [`element.setAttribute(${text}, value);`];

  it.each<[string, string[], string[], string[], string[]]>([
    [
      "the texts that alternatives add up to",
      attribute(`wide ? ${choices(Math.log2(texts) - 1)} + "a" : ${choices(Math.log2(texts) - 1)} + "b"`),
      [],
      attribute(`wide ? ${choices(Math.log2(texts))} : "title"`),
      [`1:22 ${TOO_MANY}`],
    ],
    ["the texts that parts multiply to", attribute(choices(Math.log2(texts))), [], attribute(choices(Math.log2(texts) + 1)), [`1:22 ${TOO_MANY}`]],
    ["the characters of a joined text", attribute(`"${"a".repeat(length - 1)}" + "a"`), [], attribute(`"${"a".repeat(length)}" + "a"`), [`1:22 ${TOO_LONG}`]],
    ["expressions inside each other", attribute(terms(steps)), [], attribute(terms(steps + 1)), [`1:22 ${TOO_FAR}`]],
    [
      "names for a document",
      [pages(steps / 2 - 1), `page${steps / 2 - 1}.write(abstract);`],
      ["2:1 markup-insertion: document.write"],
      [pages(steps / 2), `page${steps / 2}.write(abstract);`],
      [`2:1 ${TOO_FAR}`],
    ],
  ])("follows %s up to its limit, and reports what goes past it", (_label, within, accepted, past, refused) => {
    expect(findingsOf(within)).toEqual(accepted);
    expect(findingsOf(past)).toEqual(refused);
  });

  it("reports a text it stopped reading to every rule that asks for one", () => {
    const uses = [
      `element[FAR] = value;`,
      `element[FAR](value);`,
      `const props = { [FAR]: value };`,
      `const { [FAR]: taken } = element;`,
      `element.setAttribute(FAR, value);`,
      `element.setAttributeNS(null, FAR, value);`,
      `document.createElement(FAR);`,
      `document.createElementNS(SVG, FAR);`,
      `React.createElement(FAR, props);`,
      `document.execCommand(FAR);`,
      `import(FAR);`,
      `new Worker(new URL(FAR, import.meta.url));`,
      `Reflect.set(element, FAR, value);`,
      `const x = <FAR />;`,
    ];
    const declared = `const FAR = ${terms(steps + 1)};`;
    expect(findingsOf([declared, ...uses])).toEqual(uses.map((use, n) => `${n + 2}:${use.indexOf("FAR") + 1} ${TOO_FAR}`));
    // What no rule asks about is no concern of the guard, however large it is.
    expect(findingsOf([declared, `const label = FAR;`])).toEqual([]);
  });

  it("reports what it did read together with the limit", () => {
    const WRITE = "1:1 markup-write: a write to .innerHTML";
    const atLimit = choices(Math.log2(texts));
    expect(findingsOf([`element[rich ? "innerHTML" : ${atLimit} + ${atLimit}] = abstract;`])).toEqual([`1:9 ${TOO_MANY}`, WRITE]);
    expect(findingsOf([`element[rich ? "innerHTML" : ${atLimit}] = abstract;`])).toEqual([`1:9 ${TOO_MANY}`, WRITE]);
    // One text too many is not kept. The report of the limit stands for it.
    expect(findingsOf([`element[plain ? ${atLimit} : "innerHTML"] = abstract;`])).toEqual([`1:9 ${TOO_MANY}`]);
    expect(findingsOf([`const KEY = rich ? "innerHTML" : KEY;`, `element[KEY] = abstract;`])).toEqual([`2:9 ${CIRCULAR}`, WRITE.replace("1:1", "2:1")]);
    expect(findingsOf(attribute(`(name ?? ${atLimit}) + ${atLimit}`))).toEqual([`1:22 ${TOO_MANY}`, "1:1 markup-attribute: an attribute name decided at run time"]);
  });

  it("reports a document that it stopped following once, whatever is taken out of it", () => {
    expect(findingsOf([pages(steps / 2), `const { write, writeln }`, `= page${steps / 2};`])).toEqual([`2:7 ${TOO_FAR}`]);
  });

  it("reports names that lead back to themselves, in a file that does not parse as well", () => {
    for (const text of [`KEY`, `KEY + "s"`, `"s" + KEY`, "`${KEY}s`", "`s${KEY}`", `wide ? KEY : "s"`, `wide ? "s" : KEY`, `KEY || "s"`, `"s" && KEY`]) {
      expect(findingsOf([`const KEY = ${text};`, `element[KEY] = title;`]), text).toEqual([`2:9 ${CIRCULAR}`]);
    }
    const circle = [`const A = B; const B = C; const C = A;`, `element[A] = abstract;`];
    expect(findingsOf(circle)).toEqual([`2:9 ${CIRCULAR}`]);
    expect(findingsOf([...circle, `const = 1;`])).toEqual(["3:7 unparsable-source: Variable declaration expected.", `2:9 ${CIRCULAR}`]);
  });

  /**
   * Scan each source in a process of its own. A scan is synchronous, so one that
   * never ended would block this worker, and Vitest's own timeout with it. The
   * process is stopped when it has run for 30 seconds, which says nothing about
   * how fast a scan should be: what is compared is what it found.
   */
  const scanApart = (sources: Record<string, string>) =>
    new Promise<{ failure: string | null; findings: Record<string, string[]> }>((done) => {
      const scanner = readFileSync(join(ROOT, "src/test/htmlSinkGuard.ts"), "utf8");
      const compilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 };
      const program = `${ts.transpileModule(scanner, { compilerOptions }).outputText}
        import { writeSync } from "node:fs";
        for (const [label, source] of Object.entries(${JSON.stringify(sources)})) {
          const found = scanScript("a.tsx", source, { scripts: new Set(), packages: new Set() });
          writeSync(1, JSON.stringify([label, found.map(formatViolation)]) + "\\n");
        }`;
      const child = execFile(
        process.execPath,
        ["--input-type=module", "--max-old-space-size=512"],
        { cwd: ROOT, timeout: 30_000, killSignal: "SIGKILL" },
        (error, stdout, stderr) => {
          const lines = stdout.split("\n").filter(Boolean);
          const findings = Object.fromEntries(lines.map((line) => JSON.parse(line) as [string, string[]]));
          done({ failure: error && `${error.signal ?? error.code} ${stderr}`.trim(), findings });
        },
      );
      child.stdin?.end(program);
    });

  it("ends on input made to keep it busy", { timeout: 60_000 }, async () => {
    const chain = (count: number, first: string, next: (name: string) => string) =>
      [`const K0 = ${first};`, ...Array.from({ length: count }, (_, n) => `const K${n + 1} = ${next(`K${n}`)};`)].join("\n");
    const tree = (depth: number): string => (depth === 0 ? `"a"` : `(wide ? ${tree(depth - 1)} : ${tree(depth - 1)})`);
    const inputs: Record<string, [source: string, findings: string[]]> = {
      // The first is ordinary code. Read by name alone, its constants form a circle that makes ever longer texts.
      "two functions that use each other's names": [
        `const name = "alpha";\n\nfunction f() {\n  const key = name + "-x";\n  return key;\n}\n\nfunction g() {\n  const key = "beta";\n  const name = key + "-y";\n  return name;\n}\n`,
        [],
      ],
      "the same, with a sink in one of them": [
        `const side = "inner";\nfunction f() { const key = side + "HTML";\nelement[key] = abstract; }\nfunction g() { const key = "title"; const side = key + "s";\nelement[side] = title; }`,
        ["a.tsx:3:1 markup-write: a write to .innerHTML"],
      ],
      "constants that grow through each other": [
        `const a = b + "x"; const b = (wide ? "y" : a) + "z";\nelement[a] = abstract;`,
        [`a.tsx:2:9 ${CIRCULAR}`],
      ],
      "the same, in a file that does not parse": [
        `const a = b + "x"; const b = (wide ? "y" : a) + "z"; const = 1;\nelement[a] = abstract;`,
        ["a.tsx:1:60 unparsable-source: Variable declaration expected.", `a.tsx:2:9 ${CIRCULAR}`],
      ],
      "constants that all name each other": [
        Array.from({ length: 25 }, (_, n) => `const K${n} = ${Array.from({ length: 25 }, (_, m) => `c${m} ? K${m} : `).join("")}"title";`).join("\n") + "\nelement[K0] = abstract;",
        [`a.tsx:26:9 ${CIRCULAR}`],
      ],
      "2 ** 40 texts in one expression": [`element[${choices(40)}] = abstract;`, [`a.tsx:1:9 ${TOO_MANY}`]],
      "2 ** 30 texts through constants": [`${chain(30, `wide ? "a" : "b"`, (name) => `${name} + (wide ? "a" : "b")`)}\nelement[K30] = abstract;`, [`a.tsx:32:9 ${TOO_MANY}`]],
      "a text of 2 ** 31 characters": [`${chain(30, `"ab"`, (name) => `${name} + ${name}`)}\nelement[K30] = abstract;`, [`a.tsx:32:9 ${TOO_LONG}`]],
      "2 ** 30 ways to one text": [`${chain(30, `"innerHTML"`, (name) => `wide ? ${name} : ${name}`)}\nelement[K30] = abstract;`, ["a.tsx:32:1 markup-write: a write to .innerHTML"]],
      "20,000 constants in a row": [`${chain(20_000, `"innerHTML"`, (name) => name)}\nelement[K20000] = abstract;`, [`a.tsx:20002:9 ${TOO_FAR}`]],
      "10,000 terms": [`element[${terms(10_000)}] = abstract;`, [`a.tsx:1:9 ${TOO_FAR}`]],
      "a key of 16,383 expressions that 20,000 uses lead to": [`const page = frame[${tree(13)}];\n${"page.write(line);\n".repeat(20_000)}`, []],
      "documents that name each other": [`let page = other; let other = page;\npage.write(abstract);`, []],
    };
    const result = await scanApart(Object.fromEntries(Object.entries(inputs).map(([label, [source]]) => [label, source])));
    expect(result).toEqual({ failure: null, findings: Object.fromEntries(Object.entries(inputs).map(([label, [, findings]]) => [label, findings])) });
  });
});

describe("HTML sink guard — HTML pages", () => {
  const scripts = new Set(["src/main.tsx", "extension/src/popup.ts"]);
  const page = (body: string) => `<!doctype html>\n<html lang="en">\n  <body>\n    ${body}\n  </body>\n</html>\n`;
  const findings = (file: string, html: string) => scanHtmlPage(file, html, scripts).map(formatViolation);

  it("accepts a page that only loads scanned modules, and ignores comments", () => {
    expect(findings("index.html", page(`<!-- <button onclick="x()"> <script>x()</script> --><div id="root"></div><script type="module" src="/src/main.tsx"></script>`))).toEqual([]);
    expect(findings("extension/popup.html", page(`<script type="module" src="./src/popup.ts"></script>`))).toEqual([]);
  });

  it.each<[string, string, string]>([
    ["a script written in the page", `<script>start()</script>`, "index.html:4:5 html-page-code: a script written in the page"],
    ["an inline event handler", `<button\n  onclick="start()">Start</button>`, "index.html:5:3 html-page-code: the onclick attribute"],
    ["a srcdoc frame", `<iframe srcdoc="<b>hi</b>"></iframe>`, "index.html:4:13 html-page-code: the srcdoc attribute"],
    ["a script from another origin", `<script src="https://cdn.example/x.js"></script>`, 'index.html:4:5 unscanned-code: <script src="https://cdn.example/x.js"> is not a scanned file'],
    ["a script the scan does not read", `<script type="module" src="/src/missing.ts"></script>`, 'index.html:4:5 unscanned-code: <script src="/src/missing.ts"> is not a scanned file'],
    ["a script inside a template", `<template><script>start()</script></template>`, "index.html:4:15 html-page-code: a script written in the page"],
    ["the script after a commented one", `<!-- <script> --><script type="module" src="/src/main.tsx"></script><script>start()</script>`, "index.html:4:73 html-page-code: a script written in the page"],
  ])("reports %s", (_label, body, expected) => {
    expect(findings("index.html", page(body))).toEqual([expected]);
  });
});

describe("HTML sink guard — finding the source", () => {
  const trees: string[] = [];
  afterEach(() => {
    for (const tree of trees.splice(0)) rmSync(tree, { recursive: true, force: true });
  });

  /** A small repository with the real layout, plus `files`; a null value removes a default file. */
  const plant = (files: Record<string, string | null> = {}): string => {
    const tree = mkdtempSync(join(tmpdir(), "html-sink-guard-"));
    trees.push(tree);
    const defaults = {
      "package.json": `{ "dependencies": { "react": "18" }, "devDependencies": { "vitest": "4" } }`,
      "public/robots.txt": "User-agent: *",
      "index.html": `<!doctype html><html><body><script type="module" src="/src/main.tsx"></script></body></html>`,
      "src/main.tsx": `export const main = 1;`,
      "extension/popup.html": `<!doctype html><html><body><script type="module" src="./src/popup.ts"></script></body></html>`,
      "extension/src/popup.ts": `export const popup = 1;`,
      "supabase/functions/_shared/askPaperLume/contract.ts": `export const contract = 1;`,
      "supabase/functions/_shared/librarySearch/state.ts": `export const state = 1;`,
    };
    for (const [file, text] of Object.entries({ ...defaults, ...files })) {
      if (text === null) continue;
      mkdirSync(join(tree, dirname(file)), { recursive: true });
      writeFileSync(join(tree, file), text);
    }
    return tree;
  };
  const scan = (tree: string) => scanRepository(tree).violations.map(formatViolation);

  it("scans a new production file without being told about it", () => {
    const tree = plant({
      "src/lib/report/renderAbstract.ts": `export const render = (el: Element, text: string) => {\n  el.innerHTML = text;\n};\n`,
      "extension/src/inject.js": `document.body.insertAdjacentHTML("beforeend", text);\n`,
      "public/legacy.js": `document.write(text);\n`,
      "public/about.htm": `<!doctype html><button onclick="start()">Start</button>`,
    });
    expect(scan(tree)).toEqual([
      "extension/src/inject.js:1:1 markup-insertion: .insertAdjacentHTML",
      "public/about.htm:1:24 html-page-code: the onclick attribute",
      "public/legacy.js:1:1 markup-insertion: document.write",
      "src/lib/report/renderAbstract.ts:2:3 markup-write: a write to .innerHTML",
    ]);
  });

  /** What the planted tree holds of the two folders of Edge code. */
  const SHARED = ["supabase/functions/_shared/askPaperLume/contract.ts", "supabase/functions/_shared/librarySearch/state.ts"];

  it("scans every kind of script, hidden ones included, and passes over the files a system or an editor hides", () => {
    const names = ["a.cjs", "b.cts", "c.js", "d.jsx", "e.mjs", "f.mts", "g.ts", "h.tsx", ".i.ts", "J.TS"];
    const tree = plant({
      ...Object.fromEntries(names.map((name) => [`src/${name}`, `element.innerHTML = abstract;`])),
      "src/.DS_Store": "\u0000",
      "src/.main.tsx.swp": "\u0000",
    });
    expect(scanRepository(tree).violations.map(({ file }) => file)).toEqual(names.map((name) => `src/${name}`).sort());
  });

  it("lists files by repository path, in the same order every time", () => {
    const tree = plant({ "src/z.ts": "export {};", "src/a/b.tsx": "export {};", "src/a.ts": "export {};", "src/styles.css": "p {}" });
    const sources = discoverSources(tree);
    expect(sources.scripts).toEqual(["extension/src/popup.ts", "src/a.ts", "src/a/b.tsx", "src/main.tsx", "src/z.ts", ...SHARED]);
    expect(sources.html).toEqual(["extension/popup.html", "index.html"]);
    expect(sources.assets).toEqual(["public/robots.txt", "src/styles.css"]);
    expect(discoverSources(tree)).toEqual(sources);
  });

  it("leaves out the tests and dependencies of a source directory, and reports production code that imports them", () => {
    const sink = `element.innerHTML = abstract;`;
    const tree = plant({
      "src/papers.test.ts": sink,
      "src/__tests__/helpers.ts": sink,
      "src/test/setup.ts": sink,
      "src/node_modules/pkg/index.js": sink,
      "extension/popup.spec.html": `<!doctype html><script>start()</script>`,
      "extension/src/__tests__/popup.test.ts": sink,
      "extension/node_modules/pkg/index.js": sink,
      "src/papers.ts": `import { helper } from "./__tests__/helpers";\nimport "./node_modules/pkg";\nimport "vitest";\nimport "undeclared";\n`,
    });
    expect(discoverSources(tree)).toEqual({
      scripts: ["extension/src/popup.ts", "src/main.tsx", "src/papers.ts", ...SHARED],
      html: ["extension/popup.html", "index.html"],
      assets: ["public/robots.txt"],
      excludedTests: ["extension/popup.spec.html", "extension/src/__tests__/popup.test.ts", "src/__tests__/helpers.ts", "src/papers.test.ts", "src/test/setup.ts"],
    });
    expect(scan(tree)).toEqual([
      'src/papers.ts:1:1 unscanned-code: "./__tests__/helpers" leads to a file this scan does not read',
      'src/papers.ts:2:1 unscanned-code: "./node_modules/pkg" leads to a file this scan does not read',
      'src/papers.ts:4:1 unscanned-code: "undeclared" is not a declared package',
    ]);
  });

  it("reads all of the static directory, where a file ships whatever its name and place", () => {
    const sink = `element.innerHTML = abstract;`;
    const tree = plant({
      "public/preview.test.js": sink,
      "public/__tests__/preview.js": sink,
      "public/node_modules/example/index.js": sink,
      "public/src/test/setup.js": sink,
      "public/.hidden/.tool.mjs": sink,
      "public/landing.spec.html": `<!doctype html><script>start()</script>`,
      "public/__tests__/frame.htm": `<!doctype html><button onclick="start()">Start</button>`,
    });
    expect(discoverSources(tree)).toEqual({
      scripts: [
        "extension/src/popup.ts",
        "public/.hidden/.tool.mjs",
        "public/__tests__/preview.js",
        "public/node_modules/example/index.js",
        "public/preview.test.js",
        "public/src/test/setup.js",
        "src/main.tsx",
        ...SHARED,
      ],
      html: ["extension/popup.html", "index.html", "public/__tests__/frame.htm", "public/landing.spec.html"],
      assets: ["public/robots.txt"],
      excludedTests: [],
    });
    expect(scan(tree)).toEqual([
      "public/.hidden/.tool.mjs:1:1 markup-write: a write to .innerHTML",
      "public/__tests__/frame.htm:1:24 html-page-code: the onclick attribute",
      "public/__tests__/preview.js:1:1 markup-write: a write to .innerHTML",
      "public/landing.spec.html:1:16 html-page-code: a script written in the page",
      "public/node_modules/example/index.js:1:1 markup-write: a write to .innerHTML",
      "public/preview.test.js:1:1 markup-write: a write to .innerHTML",
      "public/src/test/setup.js:1:1 markup-write: a write to .innerHTML",
    ]);
  });

  it("accepts harmless scripts, pages, images and text in the static directory", () => {
    const tree = plant({
      "public/count.test.js": `document.title = "A < B";\n`,
      "public/about.test.html": `<!doctype html><p>p &lt; 0.05, R&amp;D</p><script src="./count.test.js"></script>`,
      "public/brand/mark.svg": `<svg xmlns="http://www.w3.org/2000/svg"></svg>`,
      "public/.DS_Store": "\u0000",
    });
    expect(scanRepository(tree)).toEqual({
      sources: {
        scripts: ["extension/src/popup.ts", "public/count.test.js", "src/main.tsx", ...SHARED],
        html: ["extension/popup.html", "index.html", "public/about.test.html"],
        assets: ["public/brand/mark.svg", "public/robots.txt"],
        excludedTests: [],
      },
      violations: [],
    });
  });

  it("reports a file that does not parse", () => {
    expect(scan(plant({ "src/broken.ts": "export const = 1;\n" }))).toEqual([
      "src/broken.ts:1:14 unparsable-source: Variable declaration expected.",
    ]);
  });

  it.each<[string, Record<string, string | null>, RegExp]>([
    ["a missing source directory", { "extension/popup.html": null, "extension/src/popup.ts": null }, /the directory "extension" does not exist/],
    ["a source directory with nothing to scan", { "extension/popup.html": null, "extension/src/popup.ts": null, "extension/styles.css": "p {}" }, /the source directory "extension" holds no file to scan/],
    ["a missing static directory", { "public/robots.txt": null }, /the directory "public" does not exist/],
    ["a missing HTML page", { "index.html": null }, /the HTML page "index\.html" is missing/],
    ["a file type it does not know", { "src/page.vue": "<template></template>" }, /src\/page\.vue: this guard does not know the file type "\.vue"/],
    ["such a file in the static directory, even a hidden one", { "public/.draft.xhtml": "<html/>" }, /public\/\.draft\.xhtml: this guard does not know the file type "\.xhtml"/],
    ["such a file among the static directory's packages", { "public/node_modules/pkg/LICENSE": "MIT" }, /public\/node_modules\/pkg\/LICENSE: this guard does not know the file type "LICENSE"/],
  ])("refuses to pass on %s", (_label, files, message) => {
    const tree = plant(files);
    expect(() => scanRepository(tree)).toThrow(GuardDiscoveryError);
    expect(() => scanRepository(tree)).toThrow(message);
  });

  it("refuses a layout that leads to no script", () => {
    const layout = { sourceRoots: [], staticRoots: ["public"], htmlPages: ["index.html"] };
    expect(() => scanRepository(plant(), layout)).toThrow(/no script to scan/);
  });

  it("refuses a directory that is a file, and symbolic links", () => {
    const noExtension = { "extension/popup.html": null, "extension/src/popup.ts": null };
    expect(() => discoverSources(plant({ ...noExtension, extension: "text" }))).toThrow(/"extension" is not a directory/);

    const elsewhere = plant({ "src/elsewhere.ts": `element.innerHTML = abstract;` });
    const linkedRoot = plant(noExtension);
    symlinkSync(join(elsewhere, "src"), join(linkedRoot, "extension"));
    expect(() => discoverSources(linkedRoot)).toThrow(/"extension" is not a directory/);

    const linkedInside = plant();
    symlinkSync(join(elsewhere, "src"), join(linkedInside, "src/shared"));
    expect(() => discoverSources(linkedInside)).toThrow(/src\/shared is a symbolic link/);

    const linkedStaticRoot = plant({ "public/robots.txt": null });
    symlinkSync(join(elsewhere, "src"), join(linkedStaticRoot, "public"));
    expect(() => discoverSources(linkedStaticRoot)).toThrow(/"public" is not a directory/);

    const linkedStaticFile = plant({ "public/__tests__/page.js": "export {};" });
    symlinkSync(join(elsewhere, "src/elsewhere.ts"), join(linkedStaticFile, "public/__tests__/tool.js"));
    expect(() => discoverSources(linkedStaticFile)).toThrow(/public\/__tests__\/tool\.js is a symbolic link/);
  });

  it.each([
    ["src/lib/__tests__/fixtures.ts", true],
    ["src/hooks/usePapers.test.tsx", true],
    ["extension/src/popup.spec.mjs", true],
    ["src/test/setup.ts", true],
    ["src/lib/contest.ts", false],
    ["src/testing/papers.ts", false],
    ["src/lib/tests.ts", false],
  ])("decides whether %s is a test: %s", (file, expected) => {
    expect(isTestPath(file)).toBe(expected);
  });
});
