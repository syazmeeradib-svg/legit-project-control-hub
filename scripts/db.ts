// node scripts/db.ts local    -> wipe and rebuild a LOCAL database (baseline + migrations)
// node scripts/db.ts migrate  -> apply pending files in db/migrations, each in its own transaction
import { readdirSync, readFileSync } from "node:fs";
import { isLocal, sql } from "./env.ts";

const mode = process.argv[2];
if (mode === "local") {
  if (!isLocal) { console.error("Refusing: DATABASE_URL is not a local database."); process.exit(1); }
  await sql.unsafe("drop schema if exists app cascade; drop schema if exists app_private cascade; drop schema public cascade; create schema public;");
  await sql.begin((t) => t.unsafe(readFileSync("db/baseline/id-cos-schema.sql", "utf8")));
  console.log("baseline created");
} else if (mode !== "migrate") { console.error("Use: local | migrate"); process.exit(1); }

const done = new Set((await sql`select name from app_private.migrations`).map((r) => r.name));
for (const f of readdirSync("db/migrations").filter((f) => f.endsWith(".sql")).sort()) {
  if (done.has(f)) continue;
  await sql.begin(async (t) => {
    await t.unsafe(readFileSync(`db/migrations/${f}`, "utf8"));
    await t`insert into app_private.migrations (name) values (${f})`;
  });
  console.log("applied", f);
}
await sql.end();
