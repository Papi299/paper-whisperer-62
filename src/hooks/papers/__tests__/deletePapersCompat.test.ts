import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * The pre-migration paper-deletion path.
 *
 * It is reached only while Production has the new frontend and not yet the
 * cleanup migration, and it deliberately keeps the old, lossy sequence: read the
 * attachment paths, delete the papers, then ask Storage to remove the objects. A
 * client cannot make that durable against a schema with no queue in it, and
 * pretending otherwise would be worse than saying so.
 *
 * One thing here is a genuine fix rather than a preserved limitation. The
 * original wrote:
 *
 *     try { await supabase.storage.from("attachments").remove(paths); }
 *     catch (e) { console.warn("Storage cleanup failed (non-critical):", e); }
 *
 * Supabase Storage reports most failures by RETURNING `{ error }`, so that
 * `catch` almost never fired and almost every real cleanup failure was recorded
 * as a success. Both shapes now count, which is what lets the caller tell the
 * user that files remain.
 */

const { mockFrom, mockStorageRemove, state, resetSupabase } = vi.hoisted(() => {
  const state = {
    attachmentsResult: { data: [] as { file_path: string }[] | null, error: null as unknown },
    deleteResult: { error: null as unknown },
    /** When set, the attachment read or the DELETE throws instead of answering. */
    attachmentsThrow: null as Error | null,
    deleteThrow: null as Error | null,
    selectInCalls: [] as [string, unknown][],
    deleteInCalls: [] as [string, unknown][],
    deleteEqCalls: [] as [string, unknown][],
  };

  const mockStorageRemove = vi.fn(async (_paths: string[]) => ({ data: null, error: null as unknown }));

  const mockFrom = vi.fn((table: string) => {
    if (table === "paper_attachments") {
      const chain = {
        select: () => chain,
        in: async (column: string, values: unknown) => {
          state.selectInCalls.push([column, values]);
          if (state.attachmentsThrow) throw state.attachmentsThrow;
          return state.attachmentsResult;
        },
      };
      return chain;
    }
    const deleteChain = {
      in: (column: string, values: unknown) => {
        state.deleteInCalls.push([column, values]);
        return deleteChain;
      },
      eq: (column: string, value: unknown) => {
        state.deleteEqCalls.push([column, value]);
        return deleteChain;
      },
      then: (onF: (v: unknown) => unknown, onR?: (r: unknown) => unknown) =>
        (state.deleteThrow ? Promise.reject(state.deleteThrow) : Promise.resolve(state.deleteResult)).then(onF, onR),
    };
    return { delete: () => deleteChain };
  });

  return {
    mockFrom,
    mockStorageRemove,
    state,
    resetSupabase: () => {
      state.attachmentsResult = { data: [], error: null };
      state.deleteResult = { error: null };
      state.attachmentsThrow = null;
      state.deleteThrow = null;
      state.selectInCalls = [];
      state.deleteInCalls = [];
      state.deleteEqCalls = [];
    },
  };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: mockFrom, storage: { from: () => ({ remove: mockStorageRemove }) } },
}));

import { legacyDeletePapersWithBestEffortCleanup } from "../deletePapersCompat";

const USER = "user-1";
const PATHS = [`${USER}/paper-1/a.pdf`, `${USER}/paper-2/b.pdf`];

beforeEach(() => {
  vi.clearAllMocks();
  resetSupabase();
  mockStorageRemove.mockResolvedValue({ data: null, error: null });
});

describe("legacyDeletePapersWithBestEffortCleanup", () => {
  it("reads the attachment paths BEFORE deleting, then removes them", async () => {
    state.attachmentsResult = { data: PATHS.map((file_path) => ({ file_path })), error: null };

    const result = await legacyDeletePapersWithBestEffortCleanup(USER, ["paper-1", "paper-2"]);

    // Order is load-bearing: the metadata rows cascade away with the papers, so
    // a read afterwards would return nothing and the binaries would be lost.
    expect(state.selectInCalls).toEqual([["paper_id", ["paper-1", "paper-2"]]]);
    expect(mockStorageRemove).toHaveBeenCalledWith(PATHS);
    expect(result).toEqual({ outcome: "deleted", cleanupFailed: false });
  });

  it("scopes the delete by both row ids and user_id", async () => {
    await legacyDeletePapersWithBestEffortCleanup(USER, ["paper-1"]);

    expect(state.deleteInCalls).toEqual([["id", ["paper-1"]]]);
    expect(state.deleteEqCalls).toEqual([["user_id", USER]]);
  });

  it("makes no Storage call when the papers have no attachments", async () => {
    const result = await legacyDeletePapersWithBestEffortCleanup(USER, ["paper-1"]);

    expect(mockStorageRemove).not.toHaveBeenCalled();
    expect(result).toEqual({ outcome: "deleted", cleanupFailed: false });
  });

  it("reports a RETURNED Storage error as a cleanup failure", async () => {
    state.attachmentsResult = { data: [{ file_path: PATHS[0] }], error: null };
    mockStorageRemove.mockResolvedValue({ data: null, error: { message: "storage unavailable" } });

    const result = await legacyDeletePapersWithBestEffortCleanup(USER, ["paper-1"]);

    // The papers ARE deleted — that part committed — but the files remain, and
    // this is the flag that stops the caller claiming otherwise.
    expect(result).toEqual({ outcome: "deleted", cleanupFailed: true });
  });

  it("reports a THROWN Storage error as a cleanup failure too", async () => {
    state.attachmentsResult = { data: [{ file_path: PATHS[0] }], error: null };
    mockStorageRemove.mockRejectedValue(new TypeError("Failed to fetch"));

    const result = await legacyDeletePapersWithBestEffortCleanup(USER, ["paper-1"]);

    expect(result).toEqual({ outcome: "deleted", cleanupFailed: true });
  });

  it("fails without deleting when the attachment read fails", async () => {
    // Deleting now would destroy the only record of paths we could not read.
    state.attachmentsResult = { data: null, error: { message: "permission denied" } };

    const result = await legacyDeletePapersWithBestEffortCleanup(USER, ["paper-1"]);

    expect(state.deleteInCalls).toEqual([]);
    expect(result).toEqual({ outcome: "not-sent", message: "permission denied" });
  });

  it("fails without deleting when the attachment read THROWS", async () => {
    state.attachmentsThrow = new TypeError("Failed to fetch");

    const result = await legacyDeletePapersWithBestEffortCleanup(USER, ["paper-1"]);

    expect(state.deleteInCalls).toEqual([]);
    expect(mockStorageRemove).not.toHaveBeenCalled();
    expect(result.outcome).toBe("not-sent");
  });

  it("fails without touching Storage when the database refuses the paper delete", async () => {
    state.attachmentsResult = { data: [{ file_path: PATHS[0] }], error: null };
    state.deleteResult = { error: { code: "42501", message: "permission denied" } };

    const result = await legacyDeletePapersWithBestEffortCleanup(USER, ["paper-1"]);

    // The papers still exist, so their attachments are still reachable and must
    // not be removed.
    expect(mockStorageRemove).not.toHaveBeenCalled();
    expect(result).toEqual({ outcome: "rejected", message: "permission denied" });
  });

  /**
   * PAPERLUME-PAPER-DELETION-RELIABILITY-001C. A DELETE with no usable answer
   * may have committed. Removing the files would strip the attachments off
   * papers that may still exist, so Storage is not touched, and the caller is
   * told the outcome is unknown rather than that it failed.
   */
  it.each([
    ["a lost answer (no code, status 0)", { error: { code: "", message: "TypeError: Failed to fetch" } }],
    ["an error without a code", { error: { message: "permission denied" } }],
    ["a gateway error", { error: { code: "PGRST002", message: "Could not query the database" } }],
  ])("reports %s on the paper delete as uncertain, without touching Storage", async (_label, deleteResult) => {
    state.attachmentsResult = { data: [{ file_path: PATHS[0] }], error: null };
    state.deleteResult = deleteResult;

    const result = await legacyDeletePapersWithBestEffortCleanup(USER, ["paper-1"]);

    expect(mockStorageRemove).not.toHaveBeenCalled();
    expect(result).toEqual({ outcome: "uncertain", hadAttachments: true });
  });

  it("reports a THROWN paper delete as uncertain, without touching Storage", async () => {
    state.deleteThrow = new TypeError("Failed to fetch");

    const result = await legacyDeletePapersWithBestEffortCleanup(USER, ["paper-1"]);

    expect(state.deleteInCalls).toEqual([["id", ["paper-1"]]]);
    expect(mockStorageRemove).not.toHaveBeenCalled();
    expect(result).toEqual({ outcome: "uncertain", hadAttachments: false });
  });

  /**
   * The stale-bundle case, at the exact shape the database now produces.
   *
   * This helper is only ever reached against a PRE-migration schema by the
   * corrected client — but a browser tab that loaded the OLD bundle before the
   * deploy calls the same sequence directly, and after `20260904120000` no
   * browser role holds DELETE on `papers`. What matters is not that it fails:
   * it is that it fails BEFORE the Storage call, so the binaries of papers that
   * still exist are never removed. If this path ever started deleting objects on
   * a failed database delete, a stale tab would strip the files off papers it
   * had not deleted.
   */
  it("refuses safely when the post-migration schema denies the paper delete (42501)", async () => {
    state.attachmentsResult = { data: [{ file_path: PATHS[0] }, { file_path: PATHS[1] }], error: null };
    state.deleteResult = {
      error: {
        code: "42501",
        message: 'permission denied for table papers',
        details: null,
        hint: null,
      },
    };

    const result = await legacyDeletePapersWithBestEffortCleanup(USER, ["paper-1"]);

    // Not reported as a cleanup failure: nothing needed cleaning up, because
    // nothing was deleted.
    expect(result).toEqual({ outcome: "rejected", message: expect.stringContaining("permission denied") });
    expect(mockStorageRemove).not.toHaveBeenCalled();
  });

  it("refuses a stale BULK delete the same way, with no Storage call for any paper", async () => {
    state.attachmentsResult = {
      data: [{ file_path: PATHS[0] }, { file_path: PATHS[1] }],
      error: null,
    };
    state.deleteResult = { error: { code: "42501", message: "permission denied for table papers" } };

    const result = await legacyDeletePapersWithBestEffortCleanup(USER, ["paper-1", "paper-2", "paper-3"]);

    expect(result.outcome).toBe("rejected");
    expect(mockStorageRemove).not.toHaveBeenCalled();
    // The read still happened for every selected paper — the refusal is the
    // database's, not a client-side pre-check that could drift from it.
    expect(state.selectInCalls).toEqual([["paper_id", ["paper-1", "paper-2", "paper-3"]]]);
  });
});
