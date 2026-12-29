/**
 * The repository's own local Supabase database, and nothing else.
 *
 * Every statement goes through `docker exec` into the container the Supabase CLI
 * names after `project_id` in supabase/config.toml, over that container's own
 * socket. There is no URL, host, key or password here, so the scripts in this
 * folder cannot reach a hosted database.
 */

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** A string as an SQL literal. */
export const literal = (text) => `'${text.replaceAll("'", "''")}'`;

/** A JSON value as an SQL literal. */
export const jsonLiteral = (value) => (value === null ? "NULL" : literal(JSON.stringify(value)));

/** The running local database container, with the structured search in it. */
export function localDatabase() {
  const ref = /^\s*project_id\s*=\s*"([^"]+)"/m.exec(readFileSync(path.join(ROOT, "supabase/config.toml"), "utf-8"))?.[1];
  const container = `supabase_db_${ref}`;
  const state = spawnSync("docker", ["inspect", "--format", "{{.State.Running}}", container], { encoding: "utf-8" });
  if (state.status !== 0 || state.stdout.trim() !== "true") {
    throw new Error("the local Supabase database is not running. Start it with `supabase start`, then `supabase db reset --local`.");
  }
  /** Run a script and return the lines it prints. Stops at the first error. */
  const run = (sql, user = "postgres") => {
    const result = spawnSync(
      "docker",
      ["exec", "-i", container, "psql", "-U", user, "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-X", "-q", "-A", "-t"],
      { input: sql, encoding: "utf-8", maxBuffer: 1 << 29 },
    );
    if (result.status !== 0) throw new Error(`the local database refused a statement: ${result.stderr.trim().slice(0, 600)}`);
    return { lines: result.stdout.split("\n").filter(Boolean), notices: result.stderr };
  };
  if (run("SELECT to_regprocedure('public.search_library_structured(jsonb)') IS NOT NULL;").lines[0] !== "t") {
    throw new Error("the local database has no search_library_structured. Run `supabase db reset --local` first.");
  }
  return { run };
}

/** Become an account for the rest of the transaction, as PostgREST does: its role, its token, its RLS. */
export const actAs = (userId) =>
  `SELECT set_config('request.jwt.claims', ${literal(JSON.stringify({ sub: userId, role: "authenticated" }))}, true) IS NULL;\n` +
  "SET LOCAL ROLE authenticated;";
