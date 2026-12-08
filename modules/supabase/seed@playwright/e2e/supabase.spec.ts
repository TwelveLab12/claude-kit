import { expect, test } from "@playwright/test";

// e2e against the LOCAL Supabase (`pnpm db:start`), tagged @supabase: the CI runs them in its
// `supabase` job, once the database is up. Without a URL they are skipped (the `build` job, a
// machine without the database). A URL that is not local fails them: these tests may write, and
// never to a hosted project. Without any @supabase test, `--grep @supabase` would fail the job.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const SUPABASE = { tag: "@supabase" };

test.describe("local Supabase", SUPABASE, () => {
  test.skip(!url, "NEXT_PUBLIC_SUPABASE_URL is not set: no local database");

  test.beforeAll(() => {
    const host = new URL(url ?? "").hostname;
    if (!LOCAL_HOSTS.includes(host)) {
      throw new Error(`Refusing a non-local Supabase (${host}): @supabase tests only run locally`);
    }
    expect(key, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set").toBeTruthy();
  });

  test("the auth API answers with the publishable key", async ({ request }) => {
    const response = await request.get(`${url}/auth/v1/health`, {
      headers: { apikey: key ?? "" },
    });
    expect(response.ok(), await response.text()).toBe(true);
  });
});
