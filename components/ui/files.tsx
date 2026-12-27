"use client";
import { useContext, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { FormState } from "@/lib/actions";
import { fileSize, type Folder, type Photo } from "@/lib/domain";
import { filesAdded, removeFile, startFile } from "@/lib/site-actions";
import { Confirm, Dialog, safely, Session, useReport } from "./client";
import { Icon } from "./icons";

const PART = 524288, MAX = 10 * 1048576, PHOTO = /\.(jpe?g|png|webp|heic|heif)$/i, TYPES: Record<string, string> = { pdf: "application/pdf", dwg: "image/vnd.dwg" };
export type Target = { code: string; folder: Folder; defect?: string; phase?: "before" | "after"; task?: string; quote?: string };
const isPhoto = (f: File) => f.type.startsWith("image/") && !/dwg/.test(f.type) || PHOTO.test(f.name);

/** A square from the middle, small enough to sit in the database with the person. */
export async function squarePhoto(f: File): Promise<Blob | null> {
  try { const src = await createImageBitmap(f), s = Math.min(src.width, src.height), mid = await createImageBitmap(src, (src.width - s) / 2, (src.height - s) / 2, s, s), out = await draw(mid, 256, .82); src.close(); mid.close(); return out; } catch { return null; }
}
async function draw(src: ImageBitmap, side: number, quality: number) {
  const k = Math.min(1, side / Math.max(src.width, src.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(src.width * k)); c.height = Math.max(1, Math.round(src.height * k));
  const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0, c.width, c.height);
  return new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error("empty"))), "image/jpeg", quality));
}
type Ready = { id: string; name: string; mime: string; body: Blob; preview: Blob | null };
/** Phone photos of 5 MB become about 300 KB here, before anything is sent. That also drops the GPS position stored inside them. */
async function prepare(f: File): Promise<Ready | string> {
  const id = crypto.randomUUID();
  if (isPhoto(f)) {
    try { const src = await createImageBitmap(f), body = await draw(src, 1600, .82), preview = await draw(src, 360, .7); src.close(); return { id, name: `${f.name.replace(/\.[^.]+$/, "") || "Photo"}.jpg`, mime: "image/jpeg", body, preview }; }
    catch { return `${f.name} could not be read as a photo. Take it again, or save it as JPG.`; }
  }
  const mime = TYPES[f.name.split(".").pop()?.toLowerCase() ?? ""];
  return !mime ? `${f.name} was left out. Use a photo, a PDF or a DWG file.` : f.size > MAX ? `${f.name} is ${fileSize(f.size)}. A file can be up to 10 MB; share a larger one as a Google Drive link.` : { id, name: f.name, mime, body: f, preview: null };
}
async function put(id: string, n: number, part: Blob): Promise<string | null> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(`/api/files/${id}?n=${n}`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: part });
      if (r.ok) return null; if (r.status < 500) return (await r.json().catch(() => null))?.error ?? "The file was refused.";
    } catch { /* no signal */ }
    if (i === 2) return "The upload stopped. Check the signal and try again; parts already sent are kept."; await new Promise((ok) => setTimeout(ok, 800 * (i + 1)));
  }
}
/** Prepares and sends files, and says how far it is. Files that did not get through stay with the caller, so one more press tries only those. */
export function useUpload() {
  const [busy, setBusy] = useState(""), ready = useRef(new Map<File, Ready>()), { workspace } = useContext(Session);
  const send = async (files: File[], to: Target): Promise<{ error?: string; left: File[]; ids: string[] }> => {
    const left: File[] = [], ids: string[] = []; let error: string | undefined;
    for (const [k, f] of files.entries()) {
      const say = (pct: number) => setBusy(`${files.length > 1 ? `${k + 1} of ${files.length}, ` : ""}${pct}%`); say(0);
      const got = ready.current.get(f) ?? (await prepare(f)); if (typeof got === "string") { error = got; continue; } ready.current.set(f, got);
      const { code, ...rest } = to, begun = await safely(() => startFile(code, { id: got.id, name: got.name, mime: got.mime, size: got.body.size, ...rest }, workspace ?? ""));
      if (begun?.error) { error = begun.error; left.push(f); continue; }
      const parts = Math.ceil(got.body.size / PART); let bad: string | null = null;
      if (got.preview) bad = await put(got.id, 0, got.preview);
      for (let n = 1; !bad && n <= parts; n++) { bad = await put(got.id, n, got.body.slice((n - 1) * PART, n * PART)); say(Math.round((n / parts) * 100)); }
      if (bad) { error = bad; left.push(f); } else ids.push(got.id);
    }
    if (ids.length) await safely(() => filesAdded(to.code, ids)); setBusy(""); return { error, left, ids };
  };
  return { send, busy };
}

/** Chooses files; on a phone the camera is one of the choices. */
export function PickFiles({ photos, many = true, label, files, onPick, disabled }: { photos?: boolean; many?: boolean; label?: string; files: File[]; onPick: (f: File[]) => void; disabled?: boolean }) {
  return <div className="stack" style={{ gap: ".5rem" }}><label className={`btn${photos ? " gold" : ""}`} style={{ justifySelf: "start", ...(disabled ? { opacity: .5, pointerEvents: "none" } : {}) }}><Icon n={photos ? "camera" : "upload"} s={18} />{label ?? (photos ? "Add photos" : "Choose files")}<input type="file" className="sr" multiple={many} disabled={disabled} accept={photos ? "image/*" : "image/*,.pdf,.dwg"} onChange={(e) => { const got = [...(e.target.files ?? [])]; e.target.value = ""; if (got.length) onPick(many ? [...files, ...got].slice(0, 20) : got.slice(0, 1)); }} /></label>
    {files.map((f, i) => <p key={`${f.name}${i}`} className="row cap"><Icon n={isPhoto(f) ? "camera" : "docs"} s={16} /><span className="clip grow">{f.name}</span><span className="num">{fileSize(f.size)}</span><button type="button" className="link" disabled={disabled} aria-label={`Leave out ${f.name}`} onClick={() => onPick(files.filter((x) => x !== f))}>Leave out</button></p>)}</div>;
}
/** One button: choose, send, done. For adding to something that already exists. */
export function AddFiles({ to, photos, many, children }: { to: Target; photos?: boolean; many?: boolean; children: ReactNode }) {
  const { send, busy } = useUpload(), report = useReport(), [wait, setWait] = useState<File[]>([]), router = useRouter();
  const go = async (list: File[]) => { const r = await send(list, to); setWait(r.left); if (r.error) report({ error: r.error }); else report(null, r.ids.length > 1 ? `${r.ids.length} files added.` : "File added."); if (r.ids.length) router.refresh(); };
  return <span className="row wrap" style={{ gap: ".5rem" }}><label className={`btn sm${photos ? " gold" : ""}`} style={busy ? { opacity: .6, pointerEvents: "none" } : undefined}><Icon n={photos ? "camera" : "upload"} s={16} />{busy ? `Sending ${busy}` : children}<input type="file" className="sr" multiple={many !== false} disabled={!!busy} accept={photos ? "image/*" : "image/*,.pdf,.dwg"} onChange={(e) => { const got = [...(e.target.files ?? [])]; e.target.value = ""; if (got.length) void go(got); }} /></label>
    {wait.length > 0 && !busy && <button type="button" className="btn sm" onClick={() => go(wait)}>Try {wait.length} again</button>}</span>;
}
/** Small previews. A press shows the photo large. */
export function Photos({ code, photos, canRemove = () => false, label = "Photo" }: { code: string; photos: Photo[]; canRemove?: (p: Photo) => boolean; label?: string }) {
  const [at, setAt] = useState<number | null>(null), [ask, setAsk] = useState(false), [busy, go] = useTransition(), report = useReport(), p = at === null ? null : photos[at];
  if (!photos.length) return null;
  return <><ul className="shots">{photos.map((x, i) => <li key={x.id}><button type="button" aria-label={`${label} ${i + 1} of ${photos.length}, open`} onClick={() => setAt(i)}><img src={`/api/files/${x.id}?p=1`} alt="" loading="lazy" /></button></li>)}</ul>
    <Dialog open={!!p} onClose={() => setAt(null)} title={`${label} ${(at ?? 0) + 1} of ${photos.length}`}>{p && <div className="stack"><img className="shot" src={`/api/files/${p.id}`} alt={p.name} /><div className="between wrap"><span className="row">{photos.length > 1 && <><button type="button" className="btn sm" onClick={() => setAt((at! + photos.length - 1) % photos.length)}>Previous</button><button type="button" className="btn sm" onClick={() => setAt((at! + 1) % photos.length)}>Next</button></>}</span><span className="row"><a className="btn sm" href={`/api/files/${p.id}?dl=1`} download>Download</a>{canRemove(p) && <button type="button" className="btn sm danger" disabled={busy} onClick={() => setAsk(true)}>Remove</button>}</span></div></div>}</Dialog>
    <Confirm open={ask} title="Remove this photo?" body="It is deleted from the storage. The history keeps who removed it." action="Remove photo" onClose={() => setAsk(false)} onYes={() => p && go(async () => { report(await safely(() => removeFile(code, p.id)), "Photo removed."); setAt(null); })} /></>;
}
export function RemoveFile({ code, id, name }: { code: string; id: string; name: string }) {
  const [ask, setAsk] = useState(false), [busy, go] = useTransition(), report = useReport();
  return <><button type="button" className="btn sm ghost" disabled={busy} aria-label={`Remove ${name}`} onClick={() => setAsk(true)}>Remove</button><Confirm open={ask} title="Remove this file?" body={`${name} is deleted from the storage. The history keeps who removed it.`} action="Remove file" onClose={() => setAsk(false)} onYes={() => go(async () => report(await safely(() => removeFile(code, id)), "File removed."))} /></>;
}
/** Saves a form, then sends the files that were picked in it. If only the files fail, the record is kept and the next press sends just those. */
export async function saveThenSend(save: () => Promise<FormState>, up: ReturnType<typeof useUpload>, files: File[], to: Target, keep: (left: File[]) => void): Promise<FormState> {
  const r = await save(); if (!r?.ok || !files.length) return r;
  const sent = await up.send(files, to); keep(sent.left); return sent.error ? { error: `Saved, but not every photo went through. ${sent.error}` } : r;
}
