"use client";
import { usePathname } from "next/navigation";
import { createContext, useContext, useState, type ReactNode } from "react";
import type { WorkCategory } from "@/lib/domain";
import { Empty, Icon, Skeleton } from "./ui";
import { Dialog, useToast } from "./ui/client";
import { WorkForm, type Person } from "./work-form";

export type WorkOptions = { projects: { code: string; name: string; milestones: { id: string; title: string }[] }[]; people: Person[] };
type Ask = { type?: WorkCategory; mine?: boolean };
const TYPES: Record<string, WorkCategory> = { site: "site_issue", handover: "site_issue", design: "design", procurement: "procurement" };
const Add = createContext<((a: Ask) => void) | null>(null);
/** Null for read-only accounts, so pages can leave the controls out. */
export const useQuickAdd = () => useContext(Add);
export const AddWork = ({ children, ...ask }: Ask & { children: ReactNode }) => { const add = useQuickAdd(); return add && <button type="button" className="btn sm gold" onClick={() => add(ask)}><Icon n="plus" s={16} />{children}</button>; };

/** Add a work item from any page. The project list is read when the form opens, so ordinary pages do not pay for it. */
export function QuickAdd({ canEdit, me, children }: { canEdit: boolean; me: string; children: ReactNode }) {
  const [ask, setAsk] = useState<Ask | null>(null), [opts, setOpts] = useState<WorkOptions | null>(null), [bad, setBad] = useState<"" | "lost" | "out">(""), [code, setCode] = useState(""), path = usePathname(), toast = useToast();
  const load = async () => {
    setBad(""); setOpts(null);
    try {
      const r = await fetch("/api/work-options"); if (!r.ok) { setBad(r.status === 401 ? "out" : "lost"); return; }
      const o: WorkOptions = await r.json(), has = (c?: string) => !!c && o.projects.some((p) => p.code === c), here = path.match(/^\/projects\/([^/]+)/)?.[1];
      setOpts(o); setCode((c) => has(here) ? here! : has(c) ? c : o.projects.length === 1 ? o.projects[0].code : "");
    } catch { setBad("lost"); }
  };
  const close = () => setAsk(null), project = opts?.projects.find((p) => p.code === code);
  return <Add value={canEdit ? (a) => { setAsk({ ...a, type: a.type ?? TYPES[path.split("/")[1]] }); load(); } : null}>{children}
    <Dialog open={!!ask} onClose={close} title={ask?.type === "site_issue" ? "Add site issue" : "Add work item"}>{ask && (bad ? <div className="stack"><p className="note t-critical" role="alert">{bad === "out" ? <>You have been signed out. <a href="/login">Sign in again</a>.</> : "Could not load the project list. Check the signal."}</p>{bad === "lost" && <div><button type="button" className="btn" onClick={load}>Try again</button></div>}</div>
      : !opts ? <Skeleton h="16rem" /> : opts.projects.length === 0 ? <Empty icon="projects" title="No open project"><p>Work items belong to a project. Create the project first.</p></Empty>
      : <WorkForm code={code} type={ask.type} me={ask.mine ? me : undefined} pick={{ list: opts.projects, set: setCode }} people={opts.people} milestones={project?.milestones ?? []} onDone={() => { toast(`Added to ${project?.name}.`); close(); }} />)}</Dialog></Add>;
}
