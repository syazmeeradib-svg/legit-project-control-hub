"use client";
import Link from "next/link";
import { useState, useTransition, type CSSProperties } from "react";
import type { FormState } from "@/lib/actions";
import { decide, placeOrder, recommend, removeQuote, review, saveQuote, withdraw } from "@/lib/purchase-actions";
import { compareQuotes, day, DECISIONS, PO_KINDS, qty, REQ_STATES, rm, sen, when, type Charge, type Decision, type Quote, type RequestDetail, type RequestLine } from "@/lib/domain";
import { Badge, Card, Due, Empty, Icon } from "./ui";
import { ActionForm, Confirm, Dialog, Field, FormNote, Submit, safely, useAction, useReport } from "./ui/client";
import { AddFiles, RemoveFile } from "./ui/files";
import { Buttons } from "./work-form";

type Data = { request: RequestDetail; lines: RequestLine[]; quotes: Quote[]; decisions: Decision[]; budget: Charge[]; suppliers: { id: string; name: string }[]; today: string; limit: number; closed: boolean; waiting: string[] };
type Me = { id: string; see: boolean; buy: boolean; edit: boolean; review: boolean; decide: boolean };
type Dlg = null | "pass" | "back" | "approve" | "reject" | "take" | "cancel" | "order" | "quote" | { quote: Quote } | { drop: Quote };
/** Only quotations with a price for every item can be compared. */
const complete = (quotes: Quote[], lines: RequestLine[]) => quotes.filter((q) => lines.every((l) => q.prices[l.id]));
const lineTotal = (l: RequestLine, p?: { price: number; tax: number }) => p ? sen(sen(l.qty * p.price) + p.tax) : null;
const list = (n: string[]) => n.length < 3 ? n.join(" or ") : `${n.slice(0, 2).join(", ")} or ${n.length - 2} more`;

export function PurchaseRequest({ data, me }: { data: Data; me: Me }) {
  const { request: r, lines, quotes, decisions, budget, today, waiting } = data, [label, tone] = REQ_STATES[r.status], [dlg, setDlg] = useState<Dlg>(null), close = () => setDlg(null), report = useReport(), [busy, go] = useTransition();
  const open = r.status === "open", mine = r.requestedById === me.id, moving = ["review", "approval", "approved"].includes(r.status), full = complete(quotes, lines), cmp = compareQuotes(full, r.quoteId), pick = quotes.find((q) => q.id === r.quoteId);
  const dead = r.status === "ordered" && !r.orderId;
  return <div className="stack">
    <section className="card"><div className="stack">
      <div className="row wrap"><span className="num mute">{r.no}</span><Badge tone={dead ? "idle" : tone}>{dead ? "Order cancelled" : label}</Badge><span className="cap">{r.increase ? "Price increase" : PO_KINDS[r.kind]}</span></div>
      <div className="between wrap"><h1>{r.title}</h1><div className="row wrap">
        {open && !r.increase && (mine || me.buy) && me.edit && <Link className="btn" href={`/procurement/requests/${r.id}/edit`}>Edit request</Link>}
        {r.orderId && <Link className="btn pri" href={`/procurement/${r.orderId}`}>Open order {r.orderNo ?? r.increaseNo}</Link>}</div></div>
      <Steps r={r} />
      <dl className="facts">{([["Project", <Link key="p" className="link" href={me.see ? `/projects/${r.projectCode}/costs` : `/projects/${r.projectCode}`}>{r.projectName}</Link>], ...(r.neededBy ? [["Needed by", <span key="n">{day(r.neededBy)}{(open || moving) && <span className="cap"> (<Due due={r.neededBy} today={today} />)</span>}</span>]] : []), ["Asked by", r.requestedBy], ...(r.task ? [["Work item", r.task]] : [])] as [string, React.ReactNode][]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {r.note && <p style={{ whiteSpace: "pre-wrap", maxWidth: "75ch" }}>{r.note}</p>}
      {r.lastNote && <p className={`note ${r.status === "rejected" ? "t-critical" : "t-pending"}`}><b>{r.lastNoteBy}</b>: {r.lastNote}</p>}
      {(open || moving) && <Turn data={data} me={me} cmp={cmp} set={setDlg} />}
    </div></section>

    {me.see ? <Card title="Quotations" action={open && me.buy && !r.increase && <button className={`btn sm ${quotes.length < 3 ? "gold" : ""}`} onClick={() => setDlg("quote")}><Icon n="plus" s={16} />Add quotation</button>}>
      {quotes.length ? <><ul className="quotes" style={{ "--n": lines.length + 4 } as CSSProperties}>{quotes.map((q) => { const low = full.includes(q) && q.total === Math.min(...full.map((x) => x.total)), late = r.neededBy && q.deliver && q.deliver > r.neededBy; return <li key={q.id} className={q.id === r.quoteId ? "on" : ""}>
        <div className="qh"><h3>{q.supplier}</h3><span className="row wrap" style={{ gap: ".35rem" }}>{q.id === r.quoteId && <Badge tone="gold">Recommended</Badge>}{low && full.length > 1 && <Badge tone="done">Lowest</Badge>}</span></div>
        <p className="money">{rm(q.total)}</p>
        {lines.map((l) => { const p = q.prices[l.id]; return <div key={l.id} className="ql"><span>{l.description}<br /><span className="cap num">{qty(l.qty)} {l.unit}{p && `, ${rm(p.price)} each`}{p && p.tax > 0 && `, SST ${rm(p.tax)}`}</span></span>{p ? <b className="num">{rm(lineTotal(l, p)!)}</b> : <span className="cap" style={{ color: "var(--critical)" }}>No price</span>}</div>; })}
        <p className="cap num">{q.deliver ? <span style={late ? { color: "var(--critical)", fontWeight: 600 } : undefined}>{r.kind === "subcontract" ? "Finish" : "Deliver"} by {day(q.deliver)}{late && ", after it is needed"}</span> : "No delivery date"}{q.ref && <><br />Ref {q.ref}{q.on && `, ${day(q.on)}`}</>}{q.terms && <><br />{q.terms}</>}{q.note && <><br />{q.note}</>}</p>{q.files.map((f) => <div key={f.id} className="row"><a className="link" href={`/api/files/${f.id}`} target="_blank" rel="noreferrer">{f.name}</a>{open && me.buy && <RemoveFile code={r.projectCode} id={f.id} name={f.name} />}</div>)}
        <div className="row wrap">{open && me.buy && <AddFiles many={false} to={{ code: r.projectCode, folder: "procurement", quote: q.id }}>Attach file</AddFiles>}{open && me.buy && !r.increase && <><button className="btn sm" aria-label={`Edit quotation from ${q.supplier}`} onClick={() => setDlg({ quote: q })}>Edit</button><button className="btn sm ghost" disabled={busy} aria-label={`Remove quotation from ${q.supplier}`} onClick={() => setDlg({ drop: q })}>Remove</button></>}</div></li>; })}</ul>
        {open && quotes.length === 1 && !r.increase && r.kind !== "direct" && <p className="note t-pending" style={{ marginTop: "1rem" }}>Only one quotation so far. Finance and the Boss will see that.</p>}</>
        : <Empty icon="box" title="No quotations yet"><p>{me.buy ? "Add two or three, so the prices can be compared side by side." : "Purchasing adds them here."}</p></Empty>}</Card>
      : <Card title="Items"><ul className="list">{lines.map((l) => <li key={l.id} className="li"><span className="txt"><b>{l.description}</b></span><span className="num">{qty(l.qty)} {l.unit}</span></li>)}</ul></Card>}

    {open && me.buy && quotes.length > 0 && !data.closed && <Recommend key={quotes.map((q) => q.id + q.version).join()} data={data} boss={me.decide} />}
    {me.see && r.quoteId && pick && <Card title="Effect on the budget"><Effect data={data} charges={Object.fromEntries(lines.map((l) => [l.id, l.budgetLineId ?? ""]))} quote={pick} after={r.status === "ordered"} />{r.overReason && <p className="note t-pending" style={{ marginTop: "1rem" }}>Over budget because: {r.overReason}</p>}</Card>}
    {me.see && decisions.length > 0 && <Card title="History"><ul className="list">{decisions.map((d) => <li key={d.id} className="li"><span className="txt"><b>{DECISIONS[d.action]}</b> by {d.by}{d.for && `, for ${d.for}`}{d.note && <><br /><span className="cap">{d.note}</span></>}</span><span className="cap num" style={{ textAlign: "right" }}>{d.amount !== null && <>{rm(d.amount)}<br /></>}{when(d.at)}</span></li>)}</ul></Card>}
    {me.edit && (mine || me.buy) && (open || (moving && !(r.waits && r.status !== "approved"))) && <div className="row wrap" style={{ justifyContent: "flex-end" }}>{moving && !r.increase && <button className="btn sm" onClick={() => setDlg("take")}>Take back to change it</button>}<button className="btn sm danger" onClick={() => setDlg("cancel")}>Cancel request</button></div>}

    <Dialog open={dlg === "pass"} onClose={close} title="Pass this to the Boss?">{dlg === "pass" && <NoteForm action={review.bind(null, r.id, true)} v={r.version} text={`${rm(r.amount ?? 0)} to ${r.supplier}.${(r.amount ?? 0) <= data.limit ? ` It is within the small purchase limit of ${rm(data.limit)}, so it can be ordered straight after this.` : ""}`} yes={(r.amount ?? 0) <= data.limit ? "Confirm and approve" : "Pass to the Boss"} label="Note for the Boss" optional onDone={close} />}</Dialog>
    <Dialog open={dlg === "approve"} onClose={close} title="Approve this purchase?">{dlg === "approve" && <NoteForm action={decide.bind(null, r.id, "approve")} v={r.version} text={`${rm(r.amount ?? 0)} to ${r.supplier}, for ${r.projectName}. Purchasing can order it straight away.`} yes={`Approve ${rm(r.amount ?? 0)}`} label="Note" optional onDone={close} />}</Dialog>
    <Dialog open={dlg === "back"} onClose={close} title="Send this back?">{dlg === "back" && <NoteForm action={r.status === "review" ? review.bind(null, r.id, false) : decide.bind(null, r.id, "back")} v={r.version} text={r.increase ? "This price increase ends here. Purchasing can ask again from the order." : "It goes back to purchasing. After the change it is reviewed and approved again."} yes="Send back" label="What has to change" onDone={close} />}</Dialog>
    <Dialog open={dlg === "reject"} onClose={close} title="Do not approve?">{dlg === "reject" && <NoteForm action={decide.bind(null, r.id, "reject")} v={r.version} text="This ends the request. To ask for a change instead, send it back." yes="Do not approve" label="Reason" danger onDone={close} />}</Dialog>
    <Dialog open={dlg === "take"} onClose={close} title="Take this back?">{dlg === "take" && <NoteForm action={withdraw.bind(null, r.id, false)} v={r.version} text="Every review and approval so far is cancelled. After the change it goes through Finance and the Boss again." yes="Take back" label="Reason" onDone={close} />}</Dialog>
    <Dialog open={dlg === "cancel"} onClose={close} title="Cancel this request?">{dlg === "cancel" && <NoteForm action={withdraw.bind(null, r.id, true)} v={r.version} text="It stays in the list, marked cancelled." yes="Cancel request" label="Reason" danger onDone={close} />}</Dialog>
    <Dialog open={dlg === "order"} onClose={close} title={r.increase ? "Record the higher price?" : r.kind === "direct" ? "Record this purchase?" : "Issue the order?"}>{dlg === "order" && <OrderNow r={r} deliver={pick?.deliver ?? r.neededBy} onDone={close} />}</Dialog>
    <Dialog open={dlg === "quote" || (!!dlg && typeof dlg === "object" && "quote" in dlg)} onClose={close} title={dlg === "quote" ? "Add a quotation" : "Edit quotation"}>{dlg && (dlg === "quote" || (typeof dlg === "object" && "quote" in dlg)) && <QuoteForm data={data} q={typeof dlg === "object" && "quote" in dlg ? dlg.quote : undefined} onDone={close} />}</Dialog>
    <Confirm open={!!dlg && typeof dlg === "object" && "drop" in dlg} title="Remove this quotation?" body="The prices typed for it are removed too." action="Remove quotation" onClose={close} onYes={() => { const q = dlg && typeof dlg === "object" && "drop" in dlg ? dlg.drop : null; if (q) go(async () => report(await safely(() => removeQuote(r.id, q.id)))); }} />
  </div>;
}

/** Five steps in words, so the state never depends on colour alone. */
function Steps({ r }: { r: RequestDetail }) {
  const at = { open: 1, review: 2, approval: 3, approved: 4, ordered: 5, rejected: 3, cancelled: -1 }[r.status], short = (x: string | null) => (x ? when(x).split(",")[0] : "");
  const steps: [string, string][] = [["Request", r.requestedBy], ["Quotations", r.recommendedBy && at !== 1 ? `${r.recommendedBy}, ${short(r.recommendedAt)}` : ""], ["Finance", r.reviewedBy ? `${r.reviewedBy}, ${short(r.reviewedAt)}` : ""],
    [r.how === "cover" ? "Coordinator" : r.how === "limit" ? "Small purchase" : "Boss", r.how === "limit" ? "Within the limit" : r.approvedBy ? `${r.approvedBy}, ${short(r.approvedAt)}${r.approvedFor ? `, for ${r.approvedFor}` : ""}` : ""], ["Order", r.orderNo ?? (r.status === "ordered" ? r.increaseNo : null) ?? ""]];
  return <ol className="rsteps" aria-label="Where this request is">{steps.map(([k, v], i) => { const s = at < 0 ? "off" : i < at ? "ok" : i === at ? (r.status === "rejected" ? "no" : "now") : ""; return <li key={k} className={s} aria-current={s === "now" ? "step" : undefined}><i aria-hidden="true">{s === "ok" ? <Icon n="check" s={15} /> : s === "no" ? <Icon n="close" s={15} /> : i + 1}</i><span><b>{k}</b><span className="cap">{v || (s === "now" ? "Now" : s === "no" ? "Not approved" : "")}</span></span></li>; })}</ol>;
}

/** What happens next: the buttons when it is this person's turn, otherwise who it waits for. */
function Turn({ data, me, cmp, set }: { data: Data; me: Me; cmp: ReturnType<typeof compareQuotes>; set: (d: Dlg) => void }) {
  const { request: r, waiting, quotes } = data, own = [r.requestedById, r.recommendedById].includes(me.id), turn = r.waits || (me.buy && (r.status === "open" || r.status === "approved"));
  if (turn && r.status === "open") return <p className="note t-gold">{quotes.length ? r.kind !== "direct" && quotes.length === 1 ? "Your turn: add one or two more quotations to compare, or recommend this one." : "Your turn: compare the quotations below, then recommend one to Finance." : "Your turn: add the quotations from two or three suppliers."}</p>;
  if (!turn) return <p className="note t-idle">{!waiting.length ? r.status === "review" ? <>Nobody can review this yet. Give someone the Finance role in <Link className="link" href="/settings?tab=team">Settings</Link>.</> : r.status === "approval" ? "Nobody else can approve this. Another person with the Management role is needed." : <>Nobody is in purchasing yet. Give someone the Procurement role in <Link className="link" href="/settings?tab=team">Settings</Link>.</> : <>Waiting for {list(waiting)}{r.status === "review" ? " in Finance" : r.status === "approval" ? " to approve" : " in purchasing"}.{own && (r.status === "review" ? me.review : r.status === "approval" && me.decide) && " You asked for this or recommended it, so someone else decides."}</>}</p>;
  const facts = me.see && r.amount !== null && <div className="stack" style={{ gap: ".35rem" }}><p><b className="money">{rm(r.amount)}</b> to <b>{r.supplier}</b></p><p>{r.reason}</p>{cmp && !r.increase && <p className="cap" style={cmp.more > 0 || cmp.count === 1 ? { color: "var(--pending)", fontWeight: 600 } : undefined}>{cmp.text}.</p>}{r.overReason && <p className="cap" style={{ color: "var(--critical)", fontWeight: 600 }}>Goes over budget: {r.overReason}</p>}</div>;
  return <div className="turn">{facts}<div className="row wrap">
    {r.status === "review" && <><button className="btn pri" onClick={() => set("pass")}>{(r.amount ?? 0) <= data.limit ? "Confirm and approve" : "Pass to the Boss"}</button><button className="btn" onClick={() => set("back")}>Send back</button></>}
    {r.status === "approval" && <><button className="btn pri" onClick={() => set("approve")}>Approve</button><button className="btn" onClick={() => set("back")}>Send back</button><button className="btn danger" onClick={() => set("reject")}>Do not approve</button></>}
    {r.status === "approved" && <button className="btn pri" onClick={() => set("order")}>{r.increase ? "Record the higher price" : r.kind === "direct" ? "Record purchase" : "Issue order"}</button>}</div></div>;
}

function Effect({ data: { budget, lines, request }, charges, quote, after = false }: { data: Data; charges: Record<string, string>; quote?: Quote; after?: boolean }) {
  const ids = [...new Set(Object.values(charges).filter(Boolean))]; if (!quote || !ids.length) return null;
  return <table className="table"><thead><tr><th>Budget line</th><th className="r">Budget</th><th className="r">Committed</th><th className="r">Other requests</th><th className="r">This request</th><th className="r">Left after</th></tr></thead><tbody>{ids.map((id) => {
    const b = budget.find((x) => x.id === id); if (!b) return null; const add = sen(lines.filter((l) => charges[l.id] === id).reduce((a, l) => a + (lineTotal(l, quote.prices[l.id]) ?? 0), 0)), left = sen(b.budget - b.committed - b.pending - (after && request.orderId ? 0 : add));
    return <tr key={id}><td><b>{b.description}</b><div className="cap">{b.trade}</div></td><td className="r" data-l="Budget:">{rm(b.budget)}</td><td className="r" data-l="Committed:">{rm(b.committed)}</td><td className="r" data-l="Other requests:">{rm(b.pending)}</td><td className="r" data-l="This request:">{after && request.orderId ? "In committed" : rm(add)}</td><td className="r" data-l="Left after:">{left < 0 ? <Badge tone="critical">{`Over by ${rm(-left)}`}</Badge> : <b>{rm(left)}</b>}</td></tr>; })}</tbody></table>;
}

function Recommend({ data, boss }: { data: Data; boss: boolean }) {
  const { request: r, quotes, lines, budget } = data, [s, act, busy] = useAction(recommend.bind(null, r.id), () => {}), e = s?.fields ?? {}, whole = complete(quotes, lines);
  const low = whole.reduce<Quote | undefined>((a, q) => (!a || q.total < a.total ? q : a), undefined), [quote, setQuote] = useState(low?.id ?? "");
  const guess = (l: RequestLine) => l.budgetLineId ?? budget.find((b) => [l.description, r.title].some((t) => t.toLowerCase().includes(b.description.toLowerCase()) || b.description.toLowerCase().includes(t.toLowerCase())))?.id ?? (budget.length === 1 ? budget[0].id : "");
  const [charges, setCharges] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.id, guess(l)]))), chosen = quotes.find((q) => q.id === quote), cmp = compareQuotes(whole, quote);
  if (!budget.length) return <Card title="Recommend one"><p className="mute">This project has no budget yet, and every purchase is charged to a budget line. <Link className="link" href={`/projects/${r.projectCode}/costs`}>Add the budget</Link></p></Card>;
  return <Card title="Recommend one"><ActionForm action={act} pending={busy} className="form" version={r.version}><FormNote s={s} />
    <Field label="Quotation" name="quote" as="select" full value={quote} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => setQuote(x.target.value)} error={e.quote} hint={cmp ? `${cmp.text}.` : undefined}><option value="">Choose</option>{quotes.map((q) => <option key={q.id} value={q.id} disabled={!whole.includes(q)}>{q.supplier}, {rm(q.total)}{whole.includes(q) ? "" : " (a price is missing)"}</option>)}</Field>
    {lines.map((l) => <Field key={l.id} label={lines.length > 1 ? `Charge ${l.description} to` : "Charge to budget line"} name={`budget:${l.id}`} as="select" full={lines.length === 1} value={charges[l.id]} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => setCharges({ ...charges, [l.id]: x.target.value })} error={e[`budget:${l.id}`]}><option value="">Choose</option>{budget.map((b) => <option key={b.id} value={b.id}>{b.trade}: {b.description}</option>)}</Field>)}
    <div className="full"><Effect data={data} charges={charges} quote={chosen} /></div>
    <Field label="Why this supplier" name="reason" full maxLength={300} hint="Finance and the Boss read this first. For example lowest price, stock ready, or did well on the last job." error={e.reason} />
    {e.overReason && <Field label="Why go over budget?" name="overReason" full maxLength={300} error={e.overReason} autoFocus />}
    {boss && <p className="cap full">If you recommend this yourself, someone else has to approve it.</p>}
    <div className="full row" style={{ justifyContent: "flex-end" }}><Submit busy="Sending">Send to Finance</Submit></div></ActionForm></Card>;
}

function QuoteForm({ data: { request: r, lines, suppliers }, q, onDone }: { data: Data; q?: Quote; onDone: () => void }) {
  const [s, act, busy] = useAction(saveQuote.bind(null, r.id, q?.id ?? null), onDone), e = s?.fields ?? {}, all = q && !suppliers.some((x) => x.id === q.supplierId) ? [...suppliers, { id: q.supplierId, name: q.supplier }] : suppliers, [sup, setSup] = useState(q?.supplierId ?? (all.length ? "" : "new"));
  return <ActionForm action={act} pending={busy} className="form" version={q?.version}><FormNote s={s} />
    <Field label="Supplier" name="supplier" as="select" full value={sup} onChange={(x: React.ChangeEvent<HTMLSelectElement>) => setSup(x.target.value)} error={e.supplier}><option value="">Choose</option>{all.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}<option value="new">Add a new supplier…</option></Field>
    {sup === "new" && <Field label="New supplier name" name="supplierName" full maxLength={160} error={e.supplierName} />}
    <ul className="full stack">{lines.map((l) => <li key={l.id}><p><b>{l.description}</b> <span className="cap num">{qty(l.qty)} {l.unit}</span></p><div className="form" style={{ marginTop: ".5rem", gridTemplateColumns: "1fr 1fr" }}><Field label={`RM per ${l.unit}`} name={`price:${l.id}`} inputMode="decimal" defaultValue={q?.prices[l.id]?.price.toFixed(2) ?? ""} error={e[`price:${l.id}`]} aria-label={`Unit price, ${l.description}`} /><Field label="SST (RM), whole line" name={`tax:${l.id}`} inputMode="decimal" defaultValue={q?.prices[l.id]?.tax ? q.prices[l.id].tax.toFixed(2) : ""} error={e[`tax:${l.id}`]} aria-label={`SST, ${l.description}`} /></div></li>)}</ul>
    <Field label={r.kind === "direct" ? "Receipt or invoice number" : "Quotation number"} name="ref" maxLength={80} defaultValue={q?.ref ?? ""} error={e.ref} /><Field label={r.kind === "direct" ? "Bought on" : "Quotation date"} name="on" type="date" defaultValue={q?.on ?? ""} error={e.on} />
    {r.kind !== "direct" && <><Field label={r.kind === "subcontract" ? "Can finish by" : "Can deliver by"} name="deliver" type="date" defaultValue={q?.deliver ?? ""} error={e.deliver} /><Field label="Payment terms" name="terms" maxLength={200} placeholder="For example 50% deposit" defaultValue={q?.terms ?? ""} /></>}
    <Field label="Note" name="note" full maxLength={300} hint="Optional, for example warranty or what is left out" defaultValue={q?.note ?? ""} /><Buttons onDone={onDone}>Save quotation</Buttons></ActionForm>;
}
function OrderNow({ r, deliver, onDone }: { r: RequestDetail; deliver: string | null; onDone: () => void }) {
  const [s, act, busy] = useAction(placeOrder.bind(null, r.id)), e = s?.fields ?? {};
  return <ActionForm action={act} pending={busy} className="stack" version={r.version}><FormNote s={s} /><p><b className="num">{rm(r.amount ?? 0)}</b> {r.increase ? `is added to ${r.increaseNo}` : `to ${r.supplier}`} and counts against the budget of {r.projectName}.</p>
    {!r.increase && r.kind !== "direct" && <><Field label={r.kind === "supply" ? "Expected on site" : "Finish by"} name="expected" type="date" defaultValue={deliver ?? ""} error={e.expected} /><Field label="Note to supplier" name="notes" as="textarea" rows={2} maxLength={1000} hint="Printed on the order. Keep prices out." /></>}
    {e.overReason && <Field label="Why go over budget?" name="overReason" maxLength={300} error={e.overReason} autoFocus />}
    <Buttons onDone={onDone}>{r.increase ? "Record the higher price" : r.kind === "direct" ? "Record purchase" : "Issue order"}</Buttons></ActionForm>;
}
export function NoteForm({ action, v, text, yes, label, optional, danger, onDone }: { action: (s: FormState, f: FormData) => Promise<FormState>; v: string; text: string; yes: string; label: string; optional?: boolean; danger?: boolean; onDone: () => void }) {
  const [s, act, busy] = useAction(action, onDone);
  return <ActionForm action={act} pending={busy} className="stack" version={v}><FormNote s={s} /><p>{text}</p><Field label={label} name="note" maxLength={300} hint={optional ? "Optional" : "Everyone on the project can read this, so keep prices out."} error={s?.fields?.note} autoFocus={!optional} />
    <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={onDone}>Go back</button><Submit className={`btn ${danger ? "danger" : "pri"}`}>{yes}</Submit></div></ActionForm>;
}
