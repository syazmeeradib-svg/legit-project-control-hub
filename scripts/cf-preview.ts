// Runs the Cloudflare build on this computer against the LOCAL database in .env.local. Never touches Cloudflare.
import { spawn } from "node:child_process";
import { isLocal, sql, url } from "./env.ts";
await sql.end();
if (!isLocal) { console.error("Refusing: DATABASE_URL is not a local database."); process.exit(1); }
const p = spawn(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "dev", "--port", "3000"], { stdio: "inherit", env: { ...process.env, CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: url } });
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => p.kill(s));
p.on("exit", (c) => process.exit(c ?? 0));
