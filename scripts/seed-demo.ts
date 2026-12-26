// Loads db/demo-data.sql: fictional projects, all flagged is_demo.
import { readFileSync } from "node:fs";
import { sql } from "./env.ts";
const [{ n }] = await sql`select count(*)::int n from projects where is_demo`;
if (n) console.log("Demo data already present.");
else { await sql.unsafe(readFileSync("db/demo-data.sql", "utf8")); console.log("Seeded 9 demo projects."); }
await sql.end();
