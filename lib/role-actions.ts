"use server";
import { revalidatePath } from "next/cache";
import type { FormState } from "./actions";
import * as auth from "./auth";
import { asUser } from "./db";
import { explain, text } from "./edit";

const said = (e: unknown): FormState => { const { code, message } = e as { code?: string; message?: string }; return code === "40001" ? { stale: true, error: `${message}.` } : code === "P0002" ? { error: `${message}.` } : explain(e); };
/** The database checks who may do this and which permissions can move (0017, save_role). */
export async function saveRole(code: string | null, _: FormState, f: FormData): Promise<FormState> {
  const name = text(f, "name"), may = f.getAll("may").map(String).slice(0, 40);
  if (name.length < 2 || name.length > 40) return { fields: { name: "Give the role a name of 2 to 40 characters." } };
  try { const user = await auth.requireUser(); await asUser(user.id, (sql) => sql`select app.save_role(${code}, ${name}, ${may}, ${code === null ? null : text(f, "version")})`); } catch (e) { return said(e); }
  revalidatePath("/", "layout");
  return { ok: code === null ? "Role added." : "Role saved." };
}
export async function removeRole(code: string): Promise<FormState> {
  try { const user = await auth.requireUser(); await asUser(user.id, (sql) => sql`select app.remove_role(${code})`); } catch (e) { return said(e); }
  revalidatePath("/settings");
  return { ok: "Role removed." };
}
/** The browser has already made it a small square JPEG, which also drops the position stored in a phone photo. */
export async function savePhoto(f: FormData): Promise<(NonNullable<FormState> & { pic?: string }) | null> {
  const p = f.get("photo");
  if (!(p instanceof Blob) || p.size < 100 || p.size > 60000) return { error: "This photo could not be used. Try another one." };
  try {
    const user = await auth.requireUser(), data = Buffer.from(await p.arrayBuffer());
    if (data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) return { error: "This photo could not be used. Try another one." };
    const [r] = await asUser(user.id, (sql) => sql`select app.save_my_photo(${data}) as pic`);
    revalidatePath("/", "layout");
    return { ok: "Photo saved.", pic: r.pic as string };
  } catch (e) { return explain(e); }
}
