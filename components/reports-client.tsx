"use client";
import { useState } from "react";
import { Icon } from "./ui";

export const PrintButton = () => <button type="button" className="btn pri" onClick={() => print()}>Print or save PDF</button>;
/** A few words for this copy only. Nothing is stored, and an empty box does not print. */
export function Remarks({ client }: { client: boolean }) {
  const [v, set] = useState("");
  return <section className={`part${v.trim() ? "" : " noprint"}`}><h2>Summary</h2><label className="field noprint"><span>{client ? "Message to the client" : "Your summary"}</span><textarea className="in" rows={3} maxLength={1500} value={v} onChange={(e) => set(e.target.value)} /><small>Optional. It is printed on this copy only and not saved.</small></label><p className="onlyprint says">{v}</p></section>;
}
/** The newest six are chosen. Press one to leave it out or put it back. */
export function ReportPhotos({ photos }: { photos: { id: string; title: string }[] }) {
  const [on, set] = useState(() => new Set(photos.slice(0, 6).map((p) => p.id))), flip = (id: string) => set((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  if (!photos.length) return null;
  return <section className={`part${on.size ? "" : " noprint"}`}><h2>Site photos</h2><p className="cap noprint">{on.size} of {photos.length} will be printed. Press a photo to leave it out or put it back.</p>
    <ul className="rep-shots">{photos.map((p) => <li key={p.id} className={on.has(p.id) ? "" : "noprint"}><button type="button" aria-pressed={on.has(p.id)} aria-label={`Print the photo of ${p.title}`} onClick={() => flip(p.id)}><img src={`/api/files/${p.id}?p=1`} alt="" />{on.has(p.id) && <span className="noprint"><Icon n="check" s={16} /></span>}</button><span className="cap">{p.title}</span></li>)}</ul></section>;
}
