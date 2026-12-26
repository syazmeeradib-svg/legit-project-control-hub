import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// Same stored format as the existing id-cos app: scrypt$<base64 16-byte salt>$<base64 64-byte key>
const derive = (password: string, salt: Buffer | string) =>
  new Promise<Buffer>((ok, fail) => scrypt(password, salt, 64, (e, key) => (e ? fail(e) : ok(key))));

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${(await derive(password, salt)).toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [scheme, salt, key] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !key) return false;
  const expected = Buffer.from(key, "base64");
  const actual = await derive(password, Buffer.from(salt, "base64"));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export const passwordProblem = (p: string) =>
  p.length < 10 ? "Use at least 10 characters." : p.length > 200 ? "Use 200 characters or fewer." : null;
