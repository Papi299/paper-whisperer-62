import { describe, it, expect } from "vitest";
import { classifyWriteFailure } from "../writeOutcome";

/**
 * PAPERLUME-CODEQL-Q3-EDIT-BOUNDARY-INTEGRITY-001C: which failed writes are
 * known to have stored nothing. A wrong "rejected" would let the client keep a
 * value the database no longer holds, so everything not on the narrow list is
 * "uncertain".
 */
describe("classifyWriteFailure", () => {
  it("calls a failure the statement itself raised rejected: its transaction rolled back", () => {
    for (const code of [
      "23514", // check_violation: the provenance shape CHECK
      "23505", // unique_violation
      "22P02", // invalid_text_representation
      "42501", // insufficient_privilege
      "42703", // undefined_column
      "40001", // serialization_failure
      "40P01", // deadlock_detected
      "55P03", // lock_not_available
      "P0001", // raise_exception
      "57014", // query_canceled: a statement timeout
    ]) {
      expect(classifyWriteFailure({ code })).toBe("rejected");
    }
  });

  it("calls PostgREST's request, schema-cache and JWT errors rejected: they are raised before the database runs anything", () => {
    for (const code of ["PGRST100", "PGRST116", "PGRST204", "PGRST301"]) {
      expect(classifyWriteFailure({ code })).toBe("rejected");
    }
  });

  it("calls a failure with no answer uncertain: postgrest-js reports a dropped request with an empty code", () => {
    expect(classifyWriteFailure({ code: "" })).toBe("uncertain");
    expect(classifyWriteFailure({})).toBe("uncertain");
    expect(classifyWriteFailure(null)).toBe("uncertain");
    expect(classifyWriteFailure(undefined)).toBe("uncertain");
    expect(classifyWriteFailure({ code: 20 })).toBe("uncertain");
  });

  it("calls failures that can happen while a transaction commits uncertain", () => {
    for (const code of [
      "08006", // connection_failure
      "08003", // connection_does_not_exist
      "57P01", // admin_shutdown
      "53100", // disk_full
      "58030", // io_error
      "XX000", // internal_error
      "40003", // statement_completion_unknown
      "PGRST000", // PostgREST could not reach the database
      "PGRST003", // timed out waiting for a pool connection
    ]) {
      expect(classifyWriteFailure({ code })).toBe("uncertain");
    }
  });

  it("calls an answer that is not PostgREST's uncertain: a gateway error carries no SQLSTATE", () => {
    expect(classifyWriteFailure({ code: "502" })).toBe("uncertain");
    expect(classifyWriteFailure({ code: "ECONNRESET" })).toBe("uncertain");
    expect(classifyWriteFailure({ code: "23514 " })).toBe("uncertain");
  });
});
