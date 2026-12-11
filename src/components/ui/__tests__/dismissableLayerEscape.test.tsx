/**
 * Escape and the overlay stack, under PaperLume's patched
 * `@radix-ui/react-dismissable-layer` 1.1.10.
 *
 * Every Radix overlay in the app (Dialog, AlertDialog, Sheet, Popover, menus,
 * Select, Tooltip) is a DismissableLayer. On Escape each layer asks whether it
 * is the top of the stack. Upstream 1.1.10 answers with an index computed at
 * that layer's last render, so a change to the stack (a layer opening, or a
 * lower layer closing) leaves every layer's answer stale until a re-render that
 * React runs in a later task. In that window an Escape is ignored, or taken by
 * the wrong layer. The patch (`scripts/lib/radix-dismissable-layer-patch.mjs`)
 * answers from the live stack instead.
 *
 * These are deterministic controlled regressions, not natural CI failure
 * reproductions. Each changes the stack the way a click does, outside act(),
 * lets React commit that change (microtasks only), and sends one Escape before
 * any macrotask can run, and so before the stack's deferred re-render. Browser
 * timing hits that window only occasionally; these tests hit it every time.
 * Against the unpatched package they fail.
 *
 * The package is the real installed one, in both of its builds: the ESM build
 * that Vite and the app's overlays below run, and the CommonJS build that
 * `require` gets. Layers are observed only through what a user sees (what is
 * open, where focus is) and the components' public callbacks, never through
 * Radix internals. The last group checks the steady-state behaviour the patch
 * must not change.
 */

import * as React from "react";
import { createRequire } from "node:module";
import { flushSync } from "react-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as DismissableLayerEsm from "@radix-ui/react-dismissable-layer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AssignOnImportSection } from "@/components/papers/AssignOnImportSection";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const requireFromHere = createRequire(import.meta.url);
const DismissableLayerCjs = requireFromHere("@radix-ui/react-dismissable-layer") as typeof DismissableLayerEsm;

type Layer = typeof DismissableLayerEsm.DismissableLayer;

beforeAll(() => {
  // jsdom gaps that cmdk and Radix touch (as in the other overlay suites).
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture = () => false;
  proto.setPointerCapture = () => {};
  proto.releasePointerCapture = () => {};
  proto.scrollIntoView = () => {};
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as Record<string, unknown>).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

let escapesSent = 0;
const restoreAfterTest: Array<() => void> = [];
const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let previousActEnvironment: boolean | undefined;

beforeEach(() => {
  escapesSent = 0;
  // The stack changes below happen outside act() on purpose, as in a browser;
  // this only silences React's "not wrapped in act()" warnings for them.
  previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
});

afterEach(() => {
  actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  while (restoreAfterTest.length > 0) restoreAfterTest.pop()?.();
});

function sendKey(key: string) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(event);
}

/** One Escape keydown, at whatever has focus, as a keyboard sends it. */
function pressEscape() {
  escapesSent += 1;
  sendKey("Escape");
}

/**
 * Click `element` outside act(), let React commit what the click changes in the
 * layer stack, and return before any macrotask has run: the stack's deferred
 * re-render is still pending when the caller sends its Escape.
 */
async function clickThenStopBeforeStackRefresh(element: Element) {
  let aMacrotaskRan = false;
  // React's scheduler runs its tasks through setImmediate here, first in first
  // out, so if this one has not run, neither has the stack's re-render.
  setImmediate(() => {
    aMacrotaskRan = true;
  });
  element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  expect(aMacrotaskRan, "the Escape must arrive before any macrotask").toBe(false);
}

/** Let every pending render, effect and timer run. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Open a surface the way a user's click does, focus included, and wait for it. */
async function clickOpen(trigger: HTMLElement) {
  trigger.focus();
  fireEvent.click(trigger);
  await settle();
}

function expectPageUnlocked() {
  expect(document.body.style.pointerEvents, "no layer still blocks the page's pointer events").toBe("");
  expect(document.body, "no scroll lock is left behind").not.toHaveAttribute("data-scroll-locked");
  expect(screen.queryAllByRole("dialog", { hidden: true }), "no overlay is left behind").toHaveLength(0);
}

function emulatePhoneWidth() {
  const width = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 390 });
  restoreAfterTest.push(() =>
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width }),
  );
}

function emulateCoarsePointer() {
  const matchMedia = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    ...matchMedia(query),
    matches: query === "(pointer: coarse)",
  })) as typeof window.matchMedia;
  restoreAfterTest.push(() => {
    window.matchMedia = matchMedia;
  });
}

// ── Bare layers, for each build of the package ─────────────────────────────

type OnDismiss = (layer: string) => void;
type OnEscapeKeyDown = (layer: string, event: KeyboardEvent) => void;

/** Transition 1: a child layer opened inside a parent layer. */
function ParentAndChild({
  Layer,
  onDismiss,
  onEscapeKeyDown,
  childClosesSynchronously = false,
}: {
  Layer: Layer;
  onDismiss: OnDismiss;
  onEscapeKeyDown?: OnEscapeKeyDown;
  childClosesSynchronously?: boolean;
}) {
  const [parentOpen, setParentOpen] = React.useState(true);
  const [childOpen, setChildOpen] = React.useState(false);
  if (!parentOpen) return null;
  return (
    <Layer
      role="group"
      aria-label="Parent layer"
      onEscapeKeyDown={(event) => onEscapeKeyDown?.("parent", event)}
      onDismiss={() => {
        onDismiss("parent");
        setParentOpen(false);
      }}
    >
      <button type="button" onClick={() => setChildOpen(true)}>
        Open child
      </button>
      {childOpen && (
        <Layer
          role="group"
          aria-label="Child layer"
          onEscapeKeyDown={(event) => onEscapeKeyDown?.("child", event)}
          onDismiss={() => {
            onDismiss("child");
            if (childClosesSynchronously) flushSync(() => setChildOpen(false));
            else setChildOpen(false);
          }}
        >
          <input aria-label="Child field" />
        </Layer>
      )}
    </Layer>
  );
}

/** Transition 2: a lower layer that the app closes while the layer above it stays. */
function LowerAndUpper({ Layer, onDismiss }: { Layer: Layer; onDismiss: OnDismiss }) {
  const [lowerOpen, setLowerOpen] = React.useState(true);
  const [upperOpen, setUpperOpen] = React.useState(false);
  return (
    <>
      {lowerOpen && (
        <Layer role="group" aria-label="Lower layer" onDismiss={() => onDismiss("lower")}>
          <button type="button" onClick={() => setUpperOpen(true)}>
            Open upper
          </button>
        </Layer>
      )}
      {upperOpen && (
        <Layer
          role="group"
          aria-label="Upper layer"
          onDismiss={() => {
            onDismiss("upper");
            setUpperOpen(false);
          }}
        >
          <button type="button" onClick={() => setLowerOpen(false)}>
            Close lower
          </button>
        </Layer>
      )}
    </>
  );
}

/** Transition 2 with three layers: the bottom one closes under a middle layer and its child. */
function BottomMiddleTop({ Layer, onDismiss }: { Layer: Layer; onDismiss: OnDismiss }) {
  const [bottomOpen, setBottomOpen] = React.useState(true);
  const [middleOpen, setMiddleOpen] = React.useState(false);
  const [topOpen, setTopOpen] = React.useState(false);
  return (
    <>
      {bottomOpen && (
        <Layer role="group" aria-label="Bottom layer" onDismiss={() => onDismiss("bottom")}>
          <button type="button" onClick={() => setMiddleOpen(true)}>
            Open middle
          </button>
        </Layer>
      )}
      {middleOpen && (
        <Layer
          role="group"
          aria-label="Middle layer"
          onDismiss={() => {
            onDismiss("middle");
            setMiddleOpen(false);
          }}
        >
          <button type="button" onClick={() => setTopOpen(true)}>
            Open top
          </button>
          {topOpen && (
            <Layer
              role="group"
              aria-label="Top layer"
              onDismiss={() => {
                onDismiss("top");
                setTopOpen(false);
              }}
            >
              <button type="button" onClick={() => setBottomOpen(false)}>
                Close bottom
              </button>
            </Layer>
          )}
        </Layer>
      )}
    </>
  );
}

const layerGroup = (name: string) => screen.queryByRole("group", { name });

describe("Escape and the overlay stack — deterministic controlled regressions, not natural CI failure reproductions", () => {
  it("loads both builds of the installed package, and they are distinct", () => {
    expect(requireFromHere.resolve("@radix-ui/react-dismissable-layer").replace(/\\/g, "/")).toMatch(
      /\/node_modules\/@radix-ui\/react-dismissable-layer\/dist\/index\.js$/,
    );
    expect(DismissableLayerCjs.DismissableLayer).toBeTypeOf("object");
    expect(DismissableLayerCjs.DismissableLayer).not.toBe(DismissableLayerEsm.DismissableLayer);
  });

  describe.each([
    { build: "ESM build (dist/index.mjs, what import and Vite load)", Layer: DismissableLayerEsm.DismissableLayer },
    { build: "CommonJS build (dist/index.js, what require loads)", Layer: DismissableLayerCjs.DismissableLayer },
  ])("$build", ({ Layer }) => {
    it("transition 1: a layer opened inside another takes the first Escape, and the parent the next", async () => {
      const onDismiss = vi.fn();
      render(<ParentAndChild Layer={Layer} onDismiss={onDismiss} />);
      await settle();

      await clickThenStopBeforeStackRefresh(screen.getByRole("button", { name: "Open child" }));
      expect(layerGroup("Child layer"), "the child is open when the Escape is sent").toBeInTheDocument();
      pressEscape();
      await settle();

      expect(escapesSent).toBe(1);
      expect(onDismiss.mock.calls).toEqual([["child"]]);
      expect(layerGroup("Child layer")).not.toBeInTheDocument();
      expect(layerGroup("Parent layer")).toBeInTheDocument();

      pressEscape();
      await settle();
      expect(onDismiss.mock.calls).toEqual([["child"], ["parent"]]);
      expect(layerGroup("Parent layer")).not.toBeInTheDocument();
    });

    it("transition 2: when a lower layer closes, the layer left on top takes the Escape", async () => {
      const onDismiss = vi.fn();
      render(<LowerAndUpper Layer={Layer} onDismiss={onDismiss} />);
      fireEvent.click(screen.getByRole("button", { name: "Open upper" }));
      await settle();

      await clickThenStopBeforeStackRefresh(screen.getByRole("button", { name: "Close lower" }));
      expect(layerGroup("Lower layer"), "the lower layer is gone when the Escape is sent").not.toBeInTheDocument();
      pressEscape();
      await settle();

      expect(escapesSent).toBe(1);
      expect(onDismiss.mock.calls).toEqual([["upper"]]);
      expect(layerGroup("Upper layer")).not.toBeInTheDocument();
    });

    it("transition 2, three layers: when the bottom layer closes, the middle layer does not take the top layer's Escape", async () => {
      const onDismiss = vi.fn();
      render(<BottomMiddleTop Layer={Layer} onDismiss={onDismiss} />);
      fireEvent.click(screen.getByRole("button", { name: "Open middle" }));
      fireEvent.click(screen.getByRole("button", { name: "Open top" }));
      await settle();

      await clickThenStopBeforeStackRefresh(screen.getByRole("button", { name: "Close bottom" }));
      expect(layerGroup("Bottom layer"), "the bottom layer is gone when the Escape is sent").not.toBeInTheDocument();
      pressEscape();
      await settle();

      expect(escapesSent).toBe(1);
      expect(onDismiss.mock.calls).toEqual([["top"]]);
      expect(layerGroup("Top layer")).not.toBeInTheDocument();
      expect(layerGroup("Middle layer")).toBeInTheDocument();

      pressEscape();
      await settle();
      expect(onDismiss.mock.calls).toEqual([["top"], ["middle"]]);
      expect(layerGroup("Middle layer")).not.toBeInTheDocument();
    });

    it("onEscapeKeyDown can still keep the top layer open, inside the window and after it, and nothing beneath closes instead", async () => {
      const onDismiss = vi.fn();
      const onEscapeKeyDown = vi.fn<OnEscapeKeyDown>((layer, event) => {
        if (layer === "child") event.preventDefault();
      });
      render(<ParentAndChild Layer={Layer} onDismiss={onDismiss} onEscapeKeyDown={onEscapeKeyDown} />);
      await settle();

      await clickThenStopBeforeStackRefresh(screen.getByRole("button", { name: "Open child" }));
      pressEscape();
      await settle();
      pressEscape();
      await settle();

      expect(onEscapeKeyDown.mock.calls.map(([layer]) => layer)).toEqual(["child", "child"]);
      expect(onDismiss).not.toHaveBeenCalled();
      expect(layerGroup("Child layer")).toBeInTheDocument();
      expect(layerGroup("Parent layer")).toBeInTheDocument();
    });

    it("a top layer that closes itself synchronously while handling Escape does not pass the Escape down", async () => {
      const onDismiss = vi.fn();
      const onEscapeKeyDown = vi.fn<OnEscapeKeyDown>();
      render(
        <ParentAndChild
          Layer={Layer}
          onDismiss={onDismiss}
          onEscapeKeyDown={onEscapeKeyDown}
          childClosesSynchronously
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Open child" }));
      await settle();

      pressEscape();
      expect(layerGroup("Child layer"), "the child left the stack during the Escape").not.toBeInTheDocument();
      await settle();

      expect(onDismiss.mock.calls).toEqual([["child"]]);
      expect(onEscapeKeyDown.mock.calls.map(([layer]) => layer)).toEqual(["child"]);
      expect(layerGroup("Parent layer")).toBeInTheDocument();
    });

    it("keys other than Escape dismiss nothing, inside the window or after it", async () => {
      const otherKeys = ["Enter", " ", "Tab", "Esc", "a"];
      const onDismiss = vi.fn();
      render(<ParentAndChild Layer={Layer} onDismiss={onDismiss} />);
      await settle();

      await clickThenStopBeforeStackRefresh(screen.getByRole("button", { name: "Open child" }));
      otherKeys.forEach(sendKey);
      await settle();
      otherKeys.forEach(sendKey);
      await settle();

      expect(onDismiss).not.toHaveBeenCalled();
      expect(layerGroup("Child layer")).toBeInTheDocument();
      expect(layerGroup("Parent layer")).toBeInTheDocument();
    });
  });

  // ── The app's own overlays (ESM build, as Vite serves it) ──────────────────

  const PROJECTS = [
    { id: "project-1", name: "Cardiology", color: "#ef4444" },
    { id: "project-2", name: "Oncology", color: "#3b82f6" },
  ];
  const TAGS = [{ id: "tag-1", name: "Systematic review", color: "#22c55e" }];
  const TIP = "Paste DOIs or PMIDs, one per line.";
  // cmdk names its input through an empty aria-labelledby, which jsdom's name
  // computation does not fall back from, so the field is found by placeholder.
  const SEARCH_PROJECTS = "Search projects...";

  function addPapersSpies() {
    return {
      dialogOpenChange: vi.fn<(open: boolean) => void>(),
      toggleProject: vi.fn<(id: string) => void>(),
      toggleTag: vi.fn<(id: string) => void>(),
      importPapers: vi.fn<() => void>(),
    };
  }
  type AddPapersSpies = ReturnType<typeof addPapersSpies>;

  /**
   * The composition of e2e/touch-tablet-ux.spec.ts:664: the app's Dialog with the
   * shared assign-on-import section (desktop popover, phone sheet) inside it.
   */
  function AddPapers({ spies, children }: { spies: AddPapersSpies; children?: React.ReactNode }) {
    const [open, setOpen] = React.useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Add Papers</Button>
        <Dialog
          open={open}
          onOpenChange={(next) => {
            spies.dialogOpenChange(next);
            setOpen(next);
          }}
        >
          <DialogContent>
            <DialogTitle>Add Papers</DialogTitle>
            <DialogDescription>Import papers into your library.</DialogDescription>
            {children}
            <AssignOnImportSection
              projects={PROJECTS}
              tags={TAGS}
              selectedProjectIds={[]}
              selectedTagIds={[]}
              onToggleProject={spies.toggleProject}
              onToggleTag={spies.toggleTag}
              context="current-import"
            />
            <Button onClick={spies.importPapers}>Import</Button>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  /** A non-modal tips popover under Add Papers that only the app closes (transition 2). */
  function TipsUnderAddPapers({ spies }: { spies: AddPapersSpies }) {
    const [tipsOpen, setTipsOpen] = React.useState(true);
    return (
      <>
        <Popover open={tipsOpen}>
          <PopoverTrigger asChild>
            <Button>Import tips</Button>
          </PopoverTrigger>
          <PopoverContent>{TIP}</PopoverContent>
        </Popover>
        <AddPapers spies={spies}>
          <Button onClick={() => setTipsOpen(false)}>Hide import tips</Button>
        </AddPapers>
      </>
    );
  }

  async function openAddPapers() {
    const opener = screen.getByRole("button", { name: "Add Papers" });
    await clickOpen(opener);
    expect(screen.getByRole("dialog", { name: "Add Papers" })).toBeVisible();
    expect(document.body.style.pointerEvents, "the open dialog blocks the page behind it").toBe("none");
    expect(document.body).toHaveAttribute("data-scroll-locked");
    return opener;
  }

  function expectNothingSelectedOrImported(spies: AddPapersSpies) {
    expect(spies.toggleProject).not.toHaveBeenCalled();
    expect(spies.toggleTag).not.toHaveBeenCalled();
    expect(spies.importPapers).not.toHaveBeenCalled();
  }

  describe("the app's overlays", () => {
    it.each([
      { pointer: "fine pointer (desktop)", coarse: false },
      { pointer: "coarse pointer (tablet)", coarse: true },
    ])(
      "transition 1, Projects popover in Add Papers, $pointer: the first Escape closes only the popover",
      async ({ coarse }) => {
        if (coarse) emulateCoarsePointer();
        const spies = addPapersSpies();
        render(<AddPapers spies={spies} />);
        const opener = await openAddPapers();
        const projects = screen.getByRole("button", { name: "Projects" });

        projects.focus();
        await clickThenStopBeforeStackRefresh(projects);
        const search = screen.getByPlaceholderText(SEARCH_PROJECTS);
        const popover = search.closest('[role="dialog"]');
        expect(popover, "focus is inside the open popover").toContainElement(document.activeElement as HTMLElement);
        if (coarse) {
          expect(document.activeElement, "a coarse pointer does not focus the search field").not.toBe(search);
        } else {
          expect(search, "a fine pointer still autofocuses the search field").toHaveFocus();
        }
        expect(screen.queryByRole("dialog", { name: "Add Papers" }), "the dialog is inert behind the popover").toBeNull();
        pressEscape();
        await settle();

        expect(escapesSent).toBe(1);
        expect(screen.queryByPlaceholderText(SEARCH_PROJECTS)).toBeNull();
        expect(screen.getByRole("dialog", { name: "Add Papers" })).toBeVisible();
        expect(screen.queryAllByRole("dialog", { hidden: true })).toHaveLength(1);
        expect(spies.dialogOpenChange).not.toHaveBeenCalled();
        await waitFor(() => expect(projects).toHaveFocus());

        pressEscape();
        await settle();
        expect(spies.dialogOpenChange.mock.calls).toEqual([[false]]);
        await waitFor(() => expect(opener).toHaveFocus());
        expectPageUnlocked();
        expectNothingSelectedOrImported(spies);
      },
    );

    it("transition 1, Projects sheet in Add Papers on a phone: the first Escape closes only the sheet, and Done is unchanged", async () => {
      emulatePhoneWidth();
      const spies = addPapersSpies();
      render(<AddPapers spies={spies} />);
      const opener = await openAddPapers();
      const projects = screen.getByRole("button", { name: "Projects" });
      expect(projects).toHaveAttribute("aria-haspopup", "dialog");

      projects.focus();
      await clickThenStopBeforeStackRefresh(projects);
      expect(screen.getByRole("dialog", { name: "Select projects" })).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { name: "Select projects" }),
        "opening the sheet focuses its heading, not the search field",
      ).toHaveFocus();
      pressEscape();
      await settle();

      expect(escapesSent).toBe(1);
      expect(screen.queryByRole("dialog", { name: "Select projects", hidden: true })).toBeNull();
      expect(screen.getByRole("dialog", { name: "Add Papers" })).toBeVisible();
      expect(spies.dialogOpenChange).not.toHaveBeenCalled();
      await waitFor(() => expect(projects).toHaveFocus());

      await clickOpen(projects);
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      await settle();
      expect(screen.queryByRole("dialog", { name: "Select projects", hidden: true })).toBeNull();
      expect(screen.getByRole("dialog", { name: "Add Papers" })).toBeVisible();
      await waitFor(() => expect(projects).toHaveFocus());

      pressEscape();
      await settle();
      expect(escapesSent).toBe(2);
      expect(spies.dialogOpenChange.mock.calls).toEqual([[false]]);
      await waitFor(() => expect(opener).toHaveFocus());
      expectPageUnlocked();
      expectNothingSelectedOrImported(spies);
    });

    it("transition 2, three layers: when a popover under Add Papers closes, the dialog does not take the nested popover's Escape", async () => {
      const spies = addPapersSpies();
      render(<TipsUnderAddPapers spies={spies} />);
      expect(screen.getByText(TIP)).toBeInTheDocument();
      const opener = await openAddPapers();
      const projects = screen.getByRole("button", { name: "Projects" });
      await clickOpen(projects);
      const search = screen.getByPlaceholderText(SEARCH_PROJECTS);
      expect(search).toHaveFocus();

      // The click does not move focus: the app closes the tips on its own.
      await clickThenStopBeforeStackRefresh(screen.getByRole("button", { name: "Hide import tips", hidden: true }));
      expect(screen.queryByText(TIP), "the tips are gone when the Escape is sent").toBeNull();
      expect(search).toHaveFocus();
      pressEscape();
      await settle();

      expect(escapesSent).toBe(1);
      expect(screen.queryByPlaceholderText(SEARCH_PROJECTS)).toBeNull();
      expect(screen.getByRole("dialog", { name: "Add Papers" })).toBeVisible();
      expect(spies.dialogOpenChange).not.toHaveBeenCalled();
      await waitFor(() => expect(projects).toHaveFocus());

      pressEscape();
      await settle();
      expect(spies.dialogOpenChange.mock.calls).toEqual([[false]]);
      await waitFor(() => expect(opener).toHaveFocus());
      expectPageUnlocked();
      expectNothingSelectedOrImported(spies);
    });

    it("transition 1, delete confirmation in Edit Paper: Escape cancels without deleting; Cancel and Delete are unchanged", async () => {
      const deletePaper = vi.fn<() => void>();
      const editClosed = vi.fn<() => void>();
      function EditPaperWithDelete() {
        const [editOpen, setEditOpen] = React.useState(false);
        const [confirmOpen, setConfirmOpen] = React.useState(false);
        return (
          <>
            <Button onClick={() => setEditOpen(true)}>Edit paper</Button>
            <Dialog
              open={editOpen}
              onOpenChange={(next) => {
                if (!next) editClosed();
                setEditOpen(next);
              }}
            >
              <DialogContent>
                <DialogTitle>Edit Paper</DialogTitle>
                <DialogDescription>Change this paper's details.</DialogDescription>
                <Button onClick={() => setConfirmOpen(true)}>Delete paper</Button>
                <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
                  <AlertDialogContent>
                    <AlertDialogTitle>Delete this paper?</AlertDialogTitle>
                    <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={deletePaper}>Delete</AlertDialogAction>
                  </AlertDialogContent>
                </AlertDialog>
              </DialogContent>
            </Dialog>
          </>
        );
      }
      render(<EditPaperWithDelete />);
      const opener = screen.getByRole("button", { name: "Edit paper" });
      await clickOpen(opener);
      const deleteButton = screen.getByRole("button", { name: "Delete paper" });

      deleteButton.focus();
      await clickThenStopBeforeStackRefresh(deleteButton);
      const confirm = screen.getByRole("alertdialog", { name: "Delete this paper?" });
      expect(confirm, "focus is inside the confirmation").toContainElement(document.activeElement as HTMLElement);
      pressEscape();
      await settle();

      expect(escapesSent).toBe(1);
      expect(screen.queryByRole("alertdialog", { hidden: true })).toBeNull();
      expect(screen.getByRole("dialog", { name: "Edit Paper" })).toBeVisible();
      expect(editClosed).not.toHaveBeenCalled();
      await waitFor(() => expect(deleteButton).toHaveFocus());

      await clickOpen(deleteButton);
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await settle();
      expect(screen.queryByRole("alertdialog", { hidden: true })).toBeNull();
      expect(deletePaper).not.toHaveBeenCalled();

      await clickOpen(deleteButton);
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      await settle();
      expect(screen.queryByRole("alertdialog", { hidden: true })).toBeNull();
      expect(deletePaper).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("dialog", { name: "Edit Paper" })).toBeVisible();

      pressEscape();
      await settle();
      expect(escapesSent).toBe(2);
      expect(editClosed).toHaveBeenCalledTimes(1);
      expect(deletePaper).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(opener).toHaveFocus());
      expectPageUnlocked();
    });

    it("steady state: three stacked layers close top-down, one per Escape, each returning focus to its opener", async () => {
      const closed = vi.fn<(surface: string) => void>();
      const save = vi.fn<() => void>();
      function ManageProjects() {
        const [manageOpen, setManageOpen] = React.useState(false);
        const [editOpen, setEditOpen] = React.useState(false);
        const [colorOpen, setColorOpen] = React.useState(false);
        const track = (surface: string, setOpen: (open: boolean) => void) => (next: boolean) => {
          if (!next) closed(surface);
          setOpen(next);
        };
        return (
          <>
            <Button onClick={() => setManageOpen(true)}>Manage projects</Button>
            <Dialog open={manageOpen} onOpenChange={track("Manage Projects", setManageOpen)}>
              <DialogContent>
                <DialogTitle>Manage Projects</DialogTitle>
                <DialogDescription>Create, rename and recolor projects.</DialogDescription>
                <Button onClick={() => setEditOpen(true)}>Edit project Cardiology</Button>
                <Dialog open={editOpen} onOpenChange={track("Edit Project", setEditOpen)}>
                  <DialogContent>
                    <DialogTitle>Edit Project</DialogTitle>
                    <DialogDescription>Rename or recolor Cardiology.</DialogDescription>
                    <Popover open={colorOpen} onOpenChange={track("Project colors", setColorOpen)}>
                      <PopoverTrigger asChild>
                        <Button>Project color</Button>
                      </PopoverTrigger>
                      <PopoverContent aria-label="Project colors">
                        <Button onClick={save}>Red</Button>
                      </PopoverContent>
                    </Popover>
                    <Button onClick={save}>Save</Button>
                  </DialogContent>
                </Dialog>
              </DialogContent>
            </Dialog>
          </>
        );
      }
      render(<ManageProjects />);
      const manage = screen.getByRole("button", { name: "Manage projects" });
      await clickOpen(manage);
      const edit = screen.getByRole("button", { name: "Edit project Cardiology" });
      await clickOpen(edit);
      const color = screen.getByRole("button", { name: "Project color" });
      await clickOpen(color);
      expect(screen.queryAllByRole("dialog", { hidden: true })).toHaveLength(3);

      for (const [surface, opener, remaining] of [
        ["Project colors", color, 2],
        ["Edit Project", edit, 1],
        ["Manage Projects", manage, 0],
      ] as const) {
        pressEscape();
        await settle();
        expect(closed.mock.calls.at(-1)).toEqual([surface]);
        expect(screen.queryByRole("dialog", { name: surface, hidden: true })).toBeNull();
        expect(screen.queryAllByRole("dialog", { hidden: true })).toHaveLength(remaining);
        await waitFor(() => expect(opener).toHaveFocus());
      }

      expect(escapesSent).toBe(3);
      expect(closed).toHaveBeenCalledTimes(3);
      expect(save).not.toHaveBeenCalled();
      expectPageUnlocked();
    });
  });
});
