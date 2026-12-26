"use client";
import { createContext, startTransition, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { unstable_rethrow, usePathname } from "next/navigation";
import { useActionState } from "react";
import type { FormState } from "@/lib/actions";
import { Icon } from "./icons";

const LOST = "Not confirmed as saved. Your text is still here. Check the signal and try again; nothing is recorded twice.";
/** Turns a lost connection into a message, so the page and the typed text stay where they are. */
export async function safely(run: () => Promise<FormState>): Promise<FormState> {
  try { return await run(); } catch (e) { unstable_rethrow(e); return { error: LOST }; }
}
/** With onOk the form closes on success, so a toast says that it was saved. Without it the form shows its own result. */
export function useAction(action: (s: FormState, f: FormData) => Promise<FormState>, onOk?: () => void) {
  const toast = useToast();
  return useActionState<FormState, FormData>(async (s, f) => { const r = await safely(() => action(s, f)); if (r?.ok && onOk) { toast(r.ok); onOk(); } return r; }, null);
}
type Toast = { msg?: string; undo?: () => void; bad?: FormState };
const Toasts = createContext<(t: Toast) => void>(() => {});
/** One message at a time, always in view. Errors stay until closed; the rest leave by themselves unless pointed at. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [t, setT] = useState<(Toast & { id: number }) | null>(null), [hold, setHold] = useState(false), n = useRef(0), path = usePathname();
  const show = useCallback((x: Toast) => { setHold(false); setT({ ...x, id: ++n.current }); }, []), hide = () => { setHold(false); setT(null); };
  useEffect(() => { setT((x) => (x?.bad ? null : x)); }, [path]);
  useEffect(() => { if (!t || t.bad || hold) return; const k = setTimeout(() => setT(null), t.undo ? 9000 : 5000); return () => clearTimeout(k); }, [t, hold]);
  const x = <button type="button" className="icon" aria-label="Close message" onClick={hide}><Icon n="close" s={16} /></button>;
  return <Toasts value={show}>{children}<div className="toasts" onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
    <div role="status">{t && !t.bad && <div key={t.id} className="toast dark"><span className="grow">{t.msg}</span>{t.undo && <button type="button" className="btn sm" onClick={() => { hide(); t.undo!(); }}>Undo</button>}{x}</div>}</div>
    {t?.bad && <div key={t.id} className="toast bad"><FormNote s={t.bad} />{x}</div>}</div></Toasts>;
}
/** toast("Order saved."), or toast("Order cancelled.", () => reopen()) to offer Undo. */
export const useToast = () => { const show = useContext(Toasts); return useCallback((msg: string, undo?: () => void) => show({ msg, undo }), [show]); };
/** Shows the outcome of an action that has no form of its own: the server's reason if it refused, otherwise the message. */
export const useReport = () => { const show = useContext(Toasts); return useCallback((s: FormState, msg?: string, undo?: () => void) => {
  const why = s?.error ?? Object.values(s?.fields ?? {})[0]; show(why ? { bad: { ...s, error: why } } : { msg: msg ?? s?.ok ?? "Saved.", undo });
}, [show]); };
export const FormNote = ({ s }: { s: FormState }) => !s?.error ? null : <div className="note t-critical full" role="alert">{s.error}{s.signIn && <> <a href="/login" target="_blank" rel="noreferrer">Sign in on a new tab</a>, then press save again here.</>}{s.stale && <> <button type="button" className="btn sm" onClick={() => location.reload()}>Load latest</button></>}</div>;

export function Field({ label, name, error, hint, children, as = "input", full, ...rest }: { label: string; name: string; error?: string; hint?: string; children?: ReactNode; as?: "input" | "select" | "textarea"; full?: boolean } & Record<string, unknown>) {
  const id = useId(), Tag = as as "input";
  return (
    <div className={`field${full ? " full" : ""}`}>
      <label htmlFor={id}>{label}</label>
      <Tag id={id} name={name} className="in" aria-invalid={!!error} aria-describedby={error || hint ? `${id}h` : undefined} {...rest}>{children as never}</Tag>
      {error ? <span className="err" id={`${id}h`}>{error}</span> : hint ? <small id={`${id}h`}>{hint}</small> : null}
    </div>
  );
}
const Pending = createContext(false);
/** What the page around a form knows about the person: the workspace it was drawn for, and whether costs are open to them. */
export const Session = createContext<{ workspace?: "live" | "demo"; canSeeCost: boolean; company: string }>({ canSeeCost: false, company: "" });
/** Sends a server action without React's automatic form reset, which would silently undo dropdown choices after an error. */
export function ActionForm({ action, pending, children, className, version }: { action: (f: FormData) => void; pending: boolean; children: ReactNode; className?: string; version?: string }) {
  // The id makes a repeated save harmless. The version catches a form that is out of date. The workspace is the one the form was opened in, even if another tab switches.
  const now = useContext(Session).workspace, [id] = useState(() => crypto.randomUUID()), [v] = useState(version), [workspace] = useState(now);
  // A long form on a phone hides the message above the button, so the first problem is brought into view once the answer is back.
  const form = useRef<HTMLFormElement>(null), sent = useRef(false);
  useEffect(() => {
    if (pending) { sent.current = true; return; }
    if (!sent.current) return; sent.current = false;
    const field = form.current?.querySelector<HTMLElement>("[aria-invalid=true]");
    if (field) { field.focus({ preventScroll: true }); field.scrollIntoView({ block: "center" }); } else form.current?.querySelector("[role=alert]")?.scrollIntoView({ block: "center" });
  }, [pending]);
  return <form ref={form} noValidate className={className} method="post" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); f.set("id", id); if (v) f.set("version", v); if (workspace && !f.has("workspace")) f.set("workspace", workspace); startTransition(() => action(f)); }}><Pending value={pending}>{children}</Pending></form>;
}
export function Submit({ children, className = "btn pri", busy = "Saving" }: { children: ReactNode; className?: string; busy?: string }) {
  const pending = useContext(Pending);
  return <button className={className} disabled={pending}>{pending ? `${busy}…` : children}</button>;
}
const Leave = createContext<(() => void) | null>(null);
/** For a Cancel button inside a dialog: asks first when something was typed. */
export const useLeave = (close: () => void) => useContext(Leave) ?? close;
/** Closes on Esc, the close button, or a press that starts and ends outside. If a form inside was changed, it asks before the text is lost. */
export function Dialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId(), outside = useRef(false), typed = useRef(false), [ask, setAsk] = useState(false);
  useEffect(() => { const d = ref.current; typed.current = false; setAsk(false); if (open && !d?.open) d?.showModal(); if (!open && d?.open) d.close(); }, [open]);
  const leave = () => { if (typed.current) setAsk(true); else onClose(); };
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={() => open && onClose() /* arrives late: must not close a dialog that opened next */}
      onKeyDown={(e) => { if (e.key !== "Escape") return; e.stopPropagation(); e.preventDefault(); leave(); }} onCancel={(e) => { if (e.target !== ref.current) return; e.preventDefault(); leave(); }}
      onInput={(e) => { if ((e.target as Element).closest("form[method=post]")) typed.current = true; }}
      onPointerDown={(e) => { outside.current = e.target === ref.current; }} onClick={(e) => { if (e.target === ref.current && outside.current) leave(); }}>
      {open && <Leave value={leave}><div className="dlg"><div className="between"><h2 id={id}>{title}</h2><button type="button" className="icon" aria-label="Close" onClick={leave}><Icon n="close" /></button></div>{children}</div>
        {ask && <Confirm open title="Discard what you typed?" body="It has not been saved." action="Discard" keep="Keep editing" onClose={() => setAsk(false)} onYes={() => { typed.current = false; onClose(); }} />}</Leave>}
    </dialog>
  );
}
export function Confirm({ open, title, body, action, keep = "Cancel", tone = "danger", onYes, onClose }: { open: boolean; title: string; body: string; action: string; keep?: string; tone?: "danger" | "pri"; onYes: () => void; onClose: () => void }) {
  return <Dialog open={open} onClose={onClose} title={title}><p>{body}</p><div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={onClose}>{keep}</button><button type="button" className={`btn ${tone}`} onClick={() => { onClose(); onYes(); }}>{action}</button></div></Dialog>;
}
export function Tabs({ tabs }: { tabs: { id: string; label: string; body: ReactNode }[] }) {
  const [on, set] = useState(tabs[0].id), base = useId();
  return (
    <div className="stack">
      <div className="seg" role="tablist" style={{ justifySelf: "start" }} onKeyDown={(e) => {
        const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (!step) return;
        const next = tabs[(tabs.findIndex((t) => t.id === on) + step + tabs.length) % tabs.length].id; set(next); document.getElementById(base + next)?.focus();
      }}>
        {tabs.map((t) => <button key={t.id} type="button" id={base + t.id} role="tab" aria-selected={on === t.id} aria-controls={`${base + t.id}p`} tabIndex={on === t.id ? 0 : -1} onClick={() => set(t.id)}>{t.label}</button>)}
      </div>
      {tabs.map((t) => <div key={t.id} role="tabpanel" id={`${base + t.id}p`} aria-labelledby={base + t.id} hidden={on !== t.id}>{t.body}</div>)}
    </div>
  );
}
/** Picks and checks files, camera included on phones. The caller decides where they go. */
export function FileDrop({ accept = ".pdf,.jpg,.jpeg,.png,.dwg", maxMb = 25, onFiles }: { accept?: string; maxMb?: number; onFiles?: (f: File[]) => void }) {
  const [files, setFiles] = useState<File[]>([]), [error, setError] = useState(""), [over, setOver] = useState(false);
  const take = (list: FileList | null) => {
    const all = [...(list ?? [])], ok = all.filter((f) => f.size <= maxMb * 1048576 && accept.split(",").some((x) => f.name.toLowerCase().endsWith(x)));
    setError(ok.length < all.length ? `Some files were skipped. Use ${accept.replaceAll(".", "").replaceAll(",", ", ").toUpperCase()} up to ${maxMb} MB.` : "");
    setFiles(ok); onFiles?.(ok);
  };
  return (
    <div className="stack" style={{ gap: ".5rem" }}>
      <label className={`drop${over ? " over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}>
        <Icon n="upload" s={26} /><b>Choose files or take a photo</b><span className="cap">{accept.replaceAll(".", "").replaceAll(",", ", ").toUpperCase()}, up to {maxMb} MB each</span>
        <input type="file" multiple accept={accept} className="sr" onChange={(e) => take(e.target.files)} />
      </label>
      {error && <p className="note t-critical" role="alert">{error}</p>}
      {files.map((f) => <p key={f.name} className="row cap"><Icon n="docs" s={16} />{f.name}, {(f.size / 1048576).toFixed(1)} MB</p>)}
    </div>
  );
}
export function Marquee({ children, label, seconds }: { children: ReactNode; label: string; seconds: number }) {
  const [off, setOff] = useState(false);
  return (
    <div className={`marq dark${off ? " off" : ""}`} role="region" aria-label={label}>
      <div className="lead"><button type="button" aria-label={off ? "Play ticker" : "Pause ticker"} onClick={() => setOff(!off)}><Icon n={off ? "play" : "pause"} s={14} /></button><span className="hidem">{label}</span></div>
      <div className="view"><div className="track" style={{ "--dur": `${seconds}s` } as React.CSSProperties}><ul>{children}</ul><ul className="copy2" aria-hidden="true" inert>{children}</ul></div></div>
    </div>
  );
}
/** Sets --mx/--my (pointer, -1..1) and, when scroll is on, --spread (1 at the top, 0 once scrolled past). */
export function useParallax<T extends HTMLElement>(scroll: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) { el.style.setProperty("--spread", "1"); return; }
    let raf = 0, x = 0, y = 0, tx = 0, ty = 0, sp = 0; const t0 = performance.now();
    const tick = (t: number) => {
      const r = el.getBoundingClientRect(), gone = scroll ? Math.min(1, Math.max(0, -r.top + 60) / (r.height * .8)) : 0;
      const intro = Math.min(1, (t - t0) / 1100), want = (1 - Math.pow(1 - intro, 3)) * (1 - gone);
      x += (tx - x) * .08; y += (ty - y) * .08; sp += (want - sp) * .2;
      el.style.setProperty("--mx", x.toFixed(3)); el.style.setProperty("--my", y.toFixed(3)); el.style.setProperty("--spread", sp.toFixed(3)); el.style.setProperty("--sy", gone.toFixed(3));
      raf = intro < 1 || Math.abs(tx - x) + Math.abs(ty - y) + Math.abs(want - sp) > .004 ? requestAnimationFrame(tick) : 0;
    };
    const go = () => { raf ||= requestAnimationFrame(tick); };
    const move = (e: PointerEvent) => { if (e.pointerType !== "mouse") return; const r = el.getBoundingClientRect(); tx = ((e.clientX - r.left) / r.width) * 2 - 1; ty = ((e.clientY - r.top) / r.height) * 2 - 1; go(); };
    const leave = () => { tx = ty = 0; go(); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerleave", leave); if (scroll) addEventListener("scroll", go, { passive: true }); go();
    return () => { cancelAnimationFrame(raf); el.removeEventListener("pointermove", move); el.removeEventListener("pointerleave", leave); removeEventListener("scroll", go); };
  }, [scroll]);
  return ref;
}
