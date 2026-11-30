/**
 * An in-memory stand-in for the Supabase calls Edit Paper's save path makes
 * (PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001B): the `papers` UPDATE, the
 * on-demand abstract read, the Tag and Project setter RPCs, the duplicate
 * merge and the AI-analysis invoke.
 *
 * It keeps state, so a test can assert what is STORED after a Save and not
 * only what was sent. Three database behaviours the edit path depends on are
 * reproduced from their migrations:
 *
 *   - `papers_author_provenance_shape_check` (20260817120000): non-null
 *     provenance must be as long as `authors`. A violating UPDATE fails with
 *     23514 and changes nothing.
 *   - `papers_clear_author_identity_links_on_authors_change` (20260818120000):
 *     an UPDATE that changes `authors` deletes every identity link on the paper.
 *   - `merge_exact_duplicates` (20260904110000): the kept paper's abstract is
 *     `COALESCE(kept, earliest discarded non-null)`, and the discarded papers
 *     are deleted.
 *
 * `get_duplicate_papers` answers with whatever `setDuplicateGroups` was given.
 * Nothing else a database does is modelled. Every request is recorded, and a
 * call this fake does not know throws, so unexpected traffic fails a test.
 */

export type StoredPaper = Record<string, unknown> & { id: string; user_id: string };

export interface StoreError {
  code: string;
  message: string;
}

export type StoreRequest =
  | { kind: "update"; table: string; patch: Record<string, unknown>; eq: [string, unknown][] }
  | { kind: "select"; table: string; columns: string; eq: [string, unknown][] }
  | { kind: "rpc"; name: string; args: Record<string, unknown> }
  | { kind: "invoke"; name: string; body: unknown };

interface Held<T> {
  resolve: (value: T) => void;
}

type ReadAnswer = { data: { abstract: string | null } | null; error: StoreError | null };
type WriteAnswer = { data: unknown; error: StoreError | null };
type InvokeAnswer = { data: unknown; error: unknown };

export function createEditPaperStore() {
  const papers = new Map<string, StoredPaper>();
  const paperTags = new Map<string, string[]>();
  const paperProjects = new Map<string, string[]>();
  const identityLinks = new Map<string, string[]>();
  const requests: StoreRequest[] = [];

  let abstractReads: "answer" | "hold" | "fail" = "answer";
  const heldReads: Array<{ paperId: string; release: () => void }> = [];
  let holdUpdates = false;
  const heldUpdates: Array<() => void> = [];
  const failUpdates: StoreError[] = [];
  const failRpcs = new Map<string, StoreError[]>();
  const heldInvokes: Array<Held<InvokeAnswer>> = [];
  let duplicateGroups: unknown[] = [];

  const clone = <T>(value: T): T => (value === undefined ? value : structuredClone(value));

  function readAbstract(paperId: string, userId: unknown): ReadAnswer {
    const row = papers.get(paperId);
    if (!row || row.user_id !== userId) {
      return { data: null, error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" } };
    }
    return { data: { abstract: (row.abstract as string | null) ?? null }, error: null };
  }

  function applyUpdate(patch: Record<string, unknown>, eq: [string, unknown][]): WriteAnswer {
    const failure = failUpdates.shift();
    if (failure) return { data: null, error: failure };
    const id = eq.find(([column]) => column === "id")?.[1];
    const userId = eq.find(([column]) => column === "user_id")?.[1];
    const row = typeof id === "string" ? papers.get(id) : undefined;
    if (!row || row.user_id !== userId) return { data: null, error: null }; // RLS: zero rows, no error

    const next = { ...row, ...clone(patch) };
    const provenance = next.author_provenance;
    const authors = next.authors as unknown[];
    if (Array.isArray(provenance) && (provenance.length === 0 || provenance.length !== authors.length)) {
      return {
        data: null,
        error: { code: "23514", message: 'new row for relation "papers" violates check constraint "papers_author_provenance_shape_check"' },
      };
    }
    if ("authors" in patch && JSON.stringify(next.authors) !== JSON.stringify(row.authors)) {
      identityLinks.delete(row.id);
    }
    papers.set(row.id, next);
    return { data: null, error: null };
  }

  function thenable<T>(run: () => Promise<T>) {
    return {
      then: (ok: (value: T) => unknown, fail?: (reason: unknown) => unknown) => run().then(ok, fail),
    };
  }

  function updateBuilder(table: string, patch: Record<string, unknown>) {
    const eq: [string, unknown][] = [];
    const builder = {
      eq: (column: string, value: unknown) => {
        eq.push([column, value]);
        return builder;
      },
      ...thenable<WriteAnswer>(() => {
        if (table !== "papers") throw new Error(`fake store: unexpected UPDATE on ${table}`);
        requests.push({ kind: "update", table, patch: clone(patch), eq: [...eq] });
        if (!holdUpdates) return Promise.resolve(applyUpdate(patch, eq));
        return new Promise<WriteAnswer>((resolve) => heldUpdates.push(() => resolve(applyUpdate(patch, eq))));
      }),
    };
    return builder;
  }

  function selectBuilder(table: string, columns: string) {
    const eq: [string, unknown][] = [];
    const builder = {
      eq: (column: string, value: unknown) => {
        eq.push([column, value]);
        return builder;
      },
      single: (): Promise<ReadAnswer> => {
        if (table !== "papers" || columns !== "abstract") {
          throw new Error(`fake store: unexpected SELECT ${columns} FROM ${table}`);
        }
        requests.push({ kind: "select", table, columns, eq: [...eq] });
        const paperId = String(eq.find(([column]) => column === "id")?.[1]);
        const userId = eq.find(([column]) => column === "user_id")?.[1];
        if (abstractReads === "fail") {
          return Promise.resolve({ data: null, error: { code: "08006", message: "connection failure" } });
        }
        if (abstractReads === "hold") {
          return new Promise<ReadAnswer>((resolve) =>
            heldReads.push({ paperId, release: () => resolve(readAbstract(paperId, userId)) }),
          );
        }
        return Promise.resolve(readAbstract(paperId, userId));
      },
    };
    return builder;
  }

  function rpc(name: string, args: Record<string, unknown>): Promise<WriteAnswer> {
    requests.push({ kind: "rpc", name, args: clone(args) });
    const failure = failRpcs.get(name)?.shift();
    if (failure) return Promise.resolve({ data: null, error: failure });
    switch (name) {
      case "get_duplicate_papers":
        return Promise.resolve({ data: clone(duplicateGroups), error: null });
      case "set_paper_tags":
        paperTags.set(String(args.p_paper_id), [...(args.p_tag_ids as string[])]);
        break;
      case "set_paper_projects":
        paperProjects.set(String(args.p_paper_id), [...(args.p_project_ids as string[])]);
        break;
      case "merge_exact_duplicates": {
        const keep = papers.get(String(args.p_keep_id));
        if (!keep) return Promise.resolve({ data: null, error: { code: "P0002", message: "paper not found" } });
        const discards = (args.p_discard_ids as string[]).map((id) => papers.get(id)).filter((row): row is StoredPaper => !!row);
        const donor = [...discards]
          .filter((row) => row.abstract !== null && row.abstract !== undefined)
          .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.id.localeCompare(b.id))[0];
        papers.set(keep.id, { ...keep, abstract: keep.abstract ?? donor?.abstract ?? null });
        for (const row of discards) {
          papers.delete(row.id);
          paperTags.delete(row.id);
          paperProjects.delete(row.id);
          identityLinks.delete(row.id);
        }
        break;
      }
      default:
        throw new Error(`fake store: unexpected RPC ${name}`);
    }
    return Promise.resolve({ data: null, error: null });
  }

  const client = {
    from: (table: string) => ({
      update: (patch: Record<string, unknown>) => updateBuilder(table, patch),
      select: (columns: string) => selectBuilder(table, columns),
      insert: () => {
        throw new Error(`fake store: unexpected INSERT on ${table}`);
      },
      upsert: () => {
        throw new Error(`fake store: unexpected UPSERT on ${table}`);
      },
      delete: () => {
        throw new Error(`fake store: unexpected DELETE on ${table}`);
      },
    }),
    rpc,
    functions: {
      invoke: (name: string, options: { body?: unknown }) => {
        requests.push({ kind: "invoke", name, body: clone(options?.body) });
        return new Promise<InvokeAnswer>((resolve) => heldInvokes.push({ resolve }));
      },
    },
    auth: { getSession: async () => ({ data: { session: { access_token: "test-token" } } }) },
  };

  return {
    client,
    requests,
    /** Forget every row, request, failure and held call. */
    reset() {
      papers.clear();
      paperTags.clear();
      paperProjects.clear();
      identityLinks.clear();
      requests.length = 0;
      abstractReads = "answer";
      heldReads.length = 0;
      holdUpdates = false;
      heldUpdates.length = 0;
      failUpdates.length = 0;
      failRpcs.clear();
      heldInvokes.length = 0;
      duplicateGroups = [];
    },
    /** What `get_duplicate_papers` answers. */
    setDuplicateGroups(groups: unknown[]) {
      duplicateGroups = groups;
    },
    seed(row: StoredPaper, assignments: { tagIds?: string[]; projectIds?: string[]; identityLinks?: string[] } = {}) {
      papers.set(row.id, clone(row));
      paperTags.set(row.id, [...(assignments.tagIds ?? [])]);
      paperProjects.set(row.id, [...(assignments.projectIds ?? [])]);
      if (assignments.identityLinks) identityLinks.set(row.id, [...assignments.identityLinks]);
    },
    /** A write made by some other operation, straight into the store. */
    writeDirect(paperId: string, patch: Record<string, unknown>) {
      const row = papers.get(paperId);
      if (!row) throw new Error(`fake store: no paper ${paperId}`);
      papers.set(paperId, { ...row, ...clone(patch) });
    },
    setAssignmentsDirect(paperId: string, assignments: { tagIds?: string[]; projectIds?: string[] }) {
      if (assignments.tagIds) paperTags.set(paperId, [...assignments.tagIds]);
      if (assignments.projectIds) paperProjects.set(paperId, [...assignments.projectIds]);
    },
    paper: (id: string) => clone(papers.get(id)),
    tagsOf: (id: string) => [...(paperTags.get(id) ?? [])],
    projectsOf: (id: string) => [...(paperProjects.get(id) ?? [])],
    linksOf: (id: string) => [...(identityLinks.get(id) ?? [])],
    updates: () => requests.filter((r): r is Extract<StoreRequest, { kind: "update" }> => r.kind === "update"),
    rpcs: (name?: string) =>
      requests.filter((r): r is Extract<StoreRequest, { kind: "rpc" }> => r.kind === "rpc" && (name === undefined || r.name === name)),
    abstractReadCount: () => requests.filter((r) => r.kind === "select").length,
    /** "answer" now, "hold" until `releaseAbstractReads`, or "fail". */
    setAbstractReads(mode: "answer" | "hold" | "fail") {
      abstractReads = mode;
    },
    /** Answer every held read from the store as it is NOW. Optionally only one paper's. */
    releaseAbstractReads(paperId?: string) {
      for (let i = heldReads.length - 1; i >= 0; i--) {
        if (paperId !== undefined && heldReads[i].paperId !== paperId) continue;
        const [held] = heldReads.splice(i, 1);
        held.release();
      }
    },
    heldAbstractReads: () => heldReads.map((held) => held.paperId),
    holdUpdates(hold: boolean) {
      holdUpdates = hold;
    },
    releaseUpdates() {
      for (const release of heldUpdates.splice(0)) release();
    },
    failNextUpdate(error: StoreError) {
      failUpdates.push(error);
    },
    failNextRpc(name: string, error: StoreError) {
      failRpcs.set(name, [...(failRpcs.get(name) ?? []), error]);
    },
    resolveInvoke(answer: InvokeAnswer) {
      const held = heldInvokes.shift();
      if (!held) throw new Error("fake store: no invoke is waiting");
      held.resolve(answer);
    },
  };
}

export type EditPaperStore = ReturnType<typeof createEditPaperStore>;

/** The one store a test file's Supabase mock answers from. */
export const editPaperStore = createEditPaperStore();
