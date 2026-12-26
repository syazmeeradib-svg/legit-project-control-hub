// After a Cloudflare build: the bundler copies .env files into the upload. Remove them, then prove no database password is left.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
const stop = (m: string): never => { console.error(m); process.exit(1); };
writeFileSync(".open-next/cloudflare/next-env.mjs", "export const production = {};\nexport const development = {};\nexport const test = {};\n");
const secrets = [".env", ".env.local", ".env.production", ".env.production.local", ".dev.vars"].filter((f) => existsSync(f)).map((f) => parseEnv(readFileSync(f, "utf8")).DATABASE_URL).filter((s): s is string => !!s);
for (const e of readdirSync(".open-next", { recursive: true, withFileTypes: true })) {
  if (!e.isFile()) continue;
  if (e.name.startsWith(".env") || e.name.startsWith(".dev.vars")) stop(`Stopped: ${join(e.parentPath, e.name)} must not be uploaded.`);
  const text = readFileSync(join(e.parentPath, e.name), "utf8");
  if (secrets.some((s) => text.includes(s))) stop(`Stopped: a database password is inside ${join(e.parentPath, e.name)}.`);
}
if (process.argv[2] === "deploy" && readFileSync("wrangler.jsonc", "utf8").includes("PASTE_HYPERDRIVE_ID")) stop("Stopped: put your Hyperdrive ID in wrangler.jsonc first. See docs/DEPLOY-CLOUDFLARE.md.");
console.log("Cloudflare build checked: no database password inside.");
