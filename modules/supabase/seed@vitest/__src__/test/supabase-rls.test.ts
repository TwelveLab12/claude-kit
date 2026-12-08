// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createSupabaseTestDatabase, migrationFiles } from "./supabase-database";

// A table of `public` that a GRANT exposes to the API is readable, row by row, by anyone holding the
// publishable key, unless row level security is enabled. The repo's migrations, applied in PGlite
// as the CLI applies them, must leave no such table (.claude/kit/supabase.md).
describe("supabase migrations", () => {
  it("leave no table of the public schema without row level security", { timeout: 30_000 }, async () => {
    const { db } = await createSupabaseTestDatabase();
    const { rows } = await db.query<{ name: string }>(`
      select c.relname as name
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity
      order by c.relname
    `);
    const tables = rows.map((row) => row.name);
    expect(tables, `tables without row level security, ${migrationFiles().length} migration(s)`).toEqual([]);
  });
});
