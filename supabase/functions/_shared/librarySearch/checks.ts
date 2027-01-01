/**
 * Small checks for data from a network, to be put together into the check of a whole answer.
 * Each says only whether a value is as it should be. Pure and dependency-free.
 */
export type Check = (value: unknown) => boolean;

export const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
/** A number of papers or of values: whole, not negative, and exact in JavaScript. */
export const count: Check = (value) => Number.isSafeInteger(value) && (value as number) >= 0;
export const text = (most: number): Check => (value) => typeof value === "string" && value.length <= most * 2 && Array.from(value).length <= most;
export const orNull = (check: Check): Check => (value) => value === null || check(value);
export const oneOf = (allowed: readonly unknown[]): Check => (value) => allowed.includes(value);
/** A list within bounds. With `key`, no two entries may share one. */
export const list = (check: Check, least: number, most: number, key?: (entry: never) => unknown): Check => (value) =>
  Array.isArray(value) && value.length >= least && value.length <= most && Array.from(value).every(check) && (!key || new Set((value as never[]).map(key)).size === value.length);
/** An object with every field of `T`, each as it should be. A further field is no fault, so the function may add one without a new version. */
export const shape = <T>(fields: { readonly [K in keyof T]-?: Check }): Check => (value) => isObject(value) && Object.entries<Check>(fields).every(([name, check]) => check(value[name]));
/** An object with none but these keys, each of them in order. */
export const record = (key: Check, check: Check, least = 0): Check => (value) => isObject(value) && Object.keys(value).length >= least && Object.entries(value).every(([name, entry]) => key(name) && check(entry));
export const itself = (entry: unknown) => entry;

/** Whether two values are the same JSON, whatever the order of their fields. It goes no deeper than `a`. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  const names = Object.keys(a);
  return Array.isArray(a) === Array.isArray(b) && names.length === Object.keys(b).length && names.every((name) => name in b && sameJson((a as Record<string, unknown>)[name], (b as Record<string, unknown>)[name]));
}
