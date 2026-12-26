import { existsSync } from "node:fs";
import postgres from "postgres";
for (const f of [".env.local", ".env"]) if (existsSync(f)) process.loadEnvFile(f);
export const url = process.env.DATABASE_URL ?? "";
if (!url) { console.error("DATABASE_URL is not set. See .env.example."); process.exit(1); }
export const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
export const sql = postgres(url, { max: 1, ssl: process.env.DATABASE_SSL === "disable" ? false : "require", onnotice: () => {} });
