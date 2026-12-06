import { useRef } from "react";
import { areServerFiltersReady, type ServerFilterParams } from "./types";

/**
 * The last filter params whose ID filter had resolved.
 *
 * While a filter change is still resolving (`filterPaperIds` undefined), the
 * papers queries stay on the previous params, so the list keeps its old key
 * and data instead of resetting. Every cache write aimed at "the list on
 * screen" must use the same params, or it lands on a key nothing reads
 * (PAPERLUME-PAPER-DELETION-RELIABILITY-001C).
 */
export function useResolvedFilterParams(serverFilterParams: ServerFilterParams): ServerFilterParams {
  const resolvedRef = useRef(serverFilterParams);
  if (areServerFiltersReady(serverFilterParams)) {
    resolvedRef.current = serverFilterParams;
  }
  return resolvedRef.current;
}
