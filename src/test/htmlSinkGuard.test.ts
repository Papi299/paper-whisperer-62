// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import {
  GuardDiscoveryError,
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

  it("reads the production source of the web app, its Worker and the extension", () => {
    const { scripts, html, assets, excludedTests } = report.sources;
    expect(scripts).toEqual(
      expect.arrayContaining([
        "extension/src/popup.ts",
        "extension/src/detectPaperFromMetadata.ts",
        "src/App.tsx",
        "src/main.tsx",
        "src/workers/normalization.worker.ts",
      ]),
    );
    expect(html).toEqual(expect.arrayContaining(["extension/popup.html", "index.html"]));
    expect(assets).toEqual(expect.arrayContaining(["public/robots.txt", "src/index.css"]));
    expect(excludedTests).toEqual(
      expect.arrayContaining(["extension/src/__tests__/popup.test.ts", "src/test/htmlSinkGuard.test.ts"]),
    );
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
    ["a key joined from static strings", [WRITE, WRITE], "const SIDE = 'inner'; element[SIDE + 'HTML'] = abstract; element[`${SIDE}HTML`] = abstract;"],
    ["a const name that two functions use", [WRITE, WRITE], `function a() { const KEY = "innerHTML"; element[KEY] = abstract; } function b() { const KEY = "title"; element[KEY] = title; }`],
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
    ["write on ownerDocument", [INSERT], `element.ownerDocument.write(abstract);`],
    ["write through a name for the document", [INSERT], `const page = window.document; page.write(abstract);`],
    ["write through a renamed document", [INSERT], `const { document: page } = window; page["write"](abstract);`],
    ["write on parameters typed as documents", [INSERT, INSERT], `function print(page: Document | null, frame: HTMLDocument) { page?.write(abstract); frame.write(abstract); }`],
    ["write taken by destructuring", [INSERT, INSERT, INSERT], `const { write } = document; function print({ writeln }: Document) {} ({ write: put } = document);`],
    ["write taken from a document inside a pattern", [INSERT, INSERT], `const { document: { write } } = window; ({ ownerDocument: { writeln } } = element);`],
    ["the insertHTML editing command", [INSERT], `document.execCommand("insertHTML", false, abstract);`],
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
    ["createElementNS with script", [CODE], `document.createElementNS("http://www.w3.org/2000/svg", "script");`],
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
    ["writes that are not to a document", `writer.write(chunk); process.stdout.write(line); navigator.clipboard.writeText(title); const { write } = stream; ({ write: put } = stream); const { stdout: { write: print } } = process;`],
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
    expect(sources.scripts).toEqual(["extension/src/popup.ts", "src/a.ts", "src/a/b.tsx", "src/main.tsx", "src/z.ts"]);
    expect(sources.html).toEqual(["extension/popup.html", "index.html"]);
    expect(sources.assets).toEqual(["public/robots.txt", "src/styles.css"]);
    expect(discoverSources(tree)).toEqual(sources);
  });

  it("leaves out tests and dependencies, and reports production code that imports what it left out", () => {
    const sink = `element.innerHTML = abstract;`;
    const tree = plant({
      "src/papers.test.ts": sink,
      "src/__tests__/helpers.ts": sink,
      "src/test/setup.ts": sink,
      "src/node_modules/pkg/index.js": sink,
      "src/papers.ts": `import { helper } from "./__tests__/helpers";\nimport "./node_modules/pkg";\nimport "vitest";\nimport "undeclared";\n`,
    });
    expect(discoverSources(tree).excludedTests).toEqual(["src/__tests__/helpers.ts", "src/papers.test.ts", "src/test/setup.ts"]);
    expect(scan(tree)).toEqual([
      'src/papers.ts:1:1 unscanned-code: "./__tests__/helpers" leads to a file this scan does not read',
      'src/papers.ts:2:1 unscanned-code: "./node_modules/pkg" leads to a file this scan does not read',
      'src/papers.ts:4:1 unscanned-code: "undeclared" is not a declared package',
    ]);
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
