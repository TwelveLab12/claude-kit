import { existsSync, readdirSync, readFileSync } from "node:fs";
import { PGlite, type Results } from "@electric-sql/pglite";

// An in-memory Postgres (PGlite) set up like a Supabase project: the API roles, a minimal `auth`
// schema, then the repo's migrations in the order the CLI applies them. Tests migrations and row
// level security without Docker, in `pnpm test`. Add what the project's migrations rely on (other
// `auth` functions, extensions).

export const MIGRATIONS_DIR = "supabase/migrations";

export type Row = Record<string, unknown>;

export interface SupabaseTestDatabase {
  db: PGlite;
  /** A query made as the API makes it: by a signed-in account (`sub`), or by a visitor without. */
  as<T extends Row = Row>(sub: string | null, sql: string, params?: unknown[]): Promise<Results<T>>;
}

/** The repo's migrations, sorted as the CLI applies them (timestamp first in the name). */
export function migrationFiles(dir = MIGRATIONS_DIR): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
}

export async function createSupabaseTestDatabase(): Promise<SupabaseTestDatabase> {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(auth.jwt() ->> 'sub', '')::uuid
    $$;
    create function auth.role() returns text language sql stable as $$
      select nullif(auth.jwt() ->> 'role', '')
    $$;
    grant usage on schema public, auth to anon, authenticated, service_role;
    grant execute on all functions in schema auth to anon, authenticated, service_role;
  `);
  for (const file of migrationFiles()) {
    await db.exec(readFileSync(`${MIGRATIONS_DIR}/${file}`, "utf8"));
  }

  return {
    db,
    as: (async (sub: string | null, sql: string, params: unknown[] = []) =>
      db.transaction(async (tx) => {
        await tx.exec(`set local role ${sub ? "authenticated" : "anon"}`);
        const claims = sub ? { sub, role: "authenticated" } : { role: "anon" };
        await tx.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify(claims),
        ]);
        return tx.query(sql, params);
      })) as SupabaseTestDatabase["as"],
  };
}
