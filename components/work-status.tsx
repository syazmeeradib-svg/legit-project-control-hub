"use client";
import { useState, useTransition } from "react";
import { setWorkStatus } from "@/lib/actions";
import { WORK_STATUS, type WorkRow, type WorkStatus } from "@/lib/domain";
import { Dialog, safely, useReport } from "./ui/client";
import { BlockForm } from "./work-form";

/** Changing the status of a work item, the same way on every page. Put `dialog` in the page once. */
export function useWorkStatus() {
  const report = useReport(), [busy, start] = useTransition(), [block, setBlock] = useState<WorkRow | null>(null);
  const send = (w: WorkRow, status: WorkStatus, back = false) => start(async () => {
    const r = await safely(() => setWorkStatus(w.projectCode, w.id, status, status === "on_hold" ? w.waitingFor ?? undefined : undefined));
    // Undo only where it restores everything: not the completion date, and not a reason that the change has cleared.
    const safe = !back && w.status !== "completed" && (w.status === "on_hold" ? !!w.waitingFor : !w.waitingFor);
    report(r, status === "completed" ? `${w.title} is done.` : `${w.title} is ${back ? "back to" : "now"} ${WORK_STATUS[status].toLowerCase()}.`, safe ? () => send(w, w.status, true) : undefined);
  });
  const set = (w: WorkRow, status: WorkStatus) => status === "on_hold" ? setBlock(w) : send(w, status);
  return { set, busy, dialog: <Dialog open={!!block} onClose={() => setBlock(null)} title="Put on hold">{block && <BlockForm w={block} onDone={() => setBlock(null)} />}</Dialog> };
}
export const StatusPick = ({ w, busy, set }: { w: WorkRow; busy: boolean; set: (w: WorkRow, s: WorkStatus) => void }) =>
  <select className="pick" aria-label={`Status of ${w.title}`} value={w.status} disabled={busy} onChange={(e) => set(w, e.target.value as WorkStatus)}>{Object.entries(WORK_STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
