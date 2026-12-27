"use client";
import Link from "next/link";
import { Fragment, useContext, useState, useTransition } from "react";
import { CATEGORIES, day, qty, rm, sen, when, type Company } from "@/lib/domain";
import { byArea, LOST, PIPE, pipeAt, QUOTE_ACTIONS, QUOTE_STATES, quoteMargin, quoteMessage, type Pipe, type QuoteHead, type QuoteLine, type QuoteStep } from "@/lib/sales";
import { answerQuote, decideQuote, loseEnquiry, reopenEnquiry, reviseQuote, saveQuoteCosts, sendQuote, submitQuote, undoAnswer, withdrawQuote } from "@/lib/sales-actions";
import type { Sale } from "@/lib/sales-queries";
import { NoteForm } from "./purchase-request";
import { Badge, Card, Empty, Icon } from "./ui";
import { ActionForm, Dialog, Field, FormNote, safely, Session, useAction, useReport } from "./ui/client";
import { AddFiles } from "./ui/files";
import { Buttons, options } from "./work-form";

type Data = { project: Sale; quotes: QuoteHead[]; quote: QuoteHead | null; lines: QuoteLine[]; costs: Record<string, number>; steps: (QuoteStep & { revision: number })[]; waiting: string[]; today: string };
type Me = { id: string; sell: boolean; see: boolean; cost: boolean; decide: boolean; edit: boolean };
type Dlg = null | "submit" | "approve" | "back" | "take" | "withdraw" | "send" | "revise" | "yes" | "no" | "undo" | "lose" | "costs";
const names = (n: string[]) => (n.length < 3 ? n.join(" or ") : `${n.slice(0, 2).join(", ")} or ${n.length - 2} more`), WORKING = ["draft", "approval", "approved"];

export function SalePage({ data, me, company }: { data: Data; me: Me; company: Company }) {
  const { project: p, quotes, quote: q, lines, costs, steps, today } = data, [dlg, setDlg] = useState<Dlg>(null), close = () => setDlg(null), report = useReport(), [busy, go] = useTransition(), { workspace } = useContext(Session);
  const at = pipeAt({ status: p.status, stage: p.stage, designing: p.designing, quotes: quotes.filter((x) => !["replaced", "withdrawn"].includes(x.status)) as never }), enquiry = p.status === "proposal", newest = q === null || q === quotes.find((x) => !["replaced", "withdrawn"].includes(x.status)), working = quotes.find((x) => WORKING.includes(x.status)), sent = quotes.find((x) => x.status === "sent"), sold = quotes.some((x) => x.status === "accepted");
  const canStart = me.sell && !working && !sold && p.contractValue === null && ["proposal", "active", "on_hold"].includes(p.status), n = steps.length;
  return <div className="stack">
    <section className="card noprint"><div className="stack">
      <div className="row wrap"><span className="num mute">{p.code}</span>{p.lost ? <Badge tone="idle">Closed enquiry</Badge> : at && <Badge tone={sold || !enquiry ? "done" : "gold"}>{PIPE[at]}</Badge>}</div>
      <div className="between wrap"><h1>{p.name}</h1><div className="row wrap"><Link className="btn" href={`/projects/${p.code}`}>Open project</Link>{enquiry && me.edit && <Link className="btn" href={`/design/${p.code}`}>{p.hasDesign ? "Open design" : "Set up design"}</Link>}</div></div>
      {at && <PipeSteps at={at} />}
      {p.lost && <div className="note t-idle between wrap"><span>Closed {day(p.lostOn)}: {LOST[p.lost].toLowerCase()}.{p.lostNote && ` ${p.lostNote}`}</span>{me.sell && <button className="btn sm" disabled={busy} onClick={() => go(async () => report(await safely(() => reopenEnquiry(p.code))))}>Open again</button>}</div>}
      <dl className="facts">{([["Client", p.clientPhone ? `${p.clientName}, ${p.clientPhone}` : p.clientName], ["Site", p.location], ["Property", p.propertyType ?? (p.category ? CATEGORIES[p.category] : "Not set")], ["Sales", p.sales ?? "Not assigned"], ...(p.contractValue !== null ? [["Contract value", rm(p.contractValue)]] : p.clientBudget !== null ? [["Client's budget", rm(p.clientBudget)]] : []), [enquiry ? "Wanted by" : "Target", day(p.target)]] as [string, string][]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {p.scope && <p className="notes" style={{ maxWidth: "75ch" }}>{p.scope}</p>}
      {q && newest && <Turn data={data} me={me} set={setDlg} company={company} />}
      {q && !newest && <p className="note t-pending">You are looking at an older revision. <Link className="link" href={`/sales/${p.code}`}>Open the newest</Link></p>}
      {canStart && (!q || !["sent", "declined"].includes(q.status)) && <div className="turn"><p>{quotes.length ? "The last quotation was withdrawn." : "No quotation yet. Type the BOQ, or paste it from Excel."}</p><Link className="btn pri" href={`/sales/${p.code}/quotation`}><Icon n="plus" s={18} />New quotation</Link></div>}
      {!q && !canStart && !p.lost && p.contractValue !== null && <p className="note t-idle">This project was confirmed with a contract value typed on the project, so it has no quotation here. Price extra work as a client change on the project.</p>}
    </div></section>

    {q && <Paper p={p} q={q} lines={lines} company={company} demo={workspace === "demo"} />}
    {!q && <div className="noprint"><Empty icon="sales" title="No quotation"><p>The BOQ, the approval and the client&apos;s answer will be here.</p></Empty></div>}

    {q && me.see && <div className="noprint"><Card title="Costs behind this price" action={me.cost && [...WORKING, "sent"].includes(q.status) && <button className="btn sm" onClick={() => setDlg("costs")}>Fill in costs</button>}><Margin q={q} lines={lines} costs={costs} /></Card></div>}
    <div className="cols2 noprint">
      <Card title="History">{n ? <ul className="list">{steps.map((d) => <li key={d.id} className="li"><span className="txt"><b>{QUOTE_ACTIONS[d.action]}</b> by {d.by}{d.for && `, for ${d.for}`}{quotes.length > 1 && <span className="cap"> (Rev {d.revision})</span>}{d.note && <><br /><span className="cap">{d.note}</span></>}</span><span className="cap num" style={{ textAlign: "right" }}>{d.amount !== null && <>{rm(d.amount)}<br /></>}{when(d.at)}</span></li>)}</ul> : <p className="mute">Nothing yet.</p>}</Card>
      <div className="stack">{quotes.length > 1 && <Card title="Revisions"><ul className="list">{quotes.map((x) => <li key={x.id} className="li"><span className="txt"><Link className="link" href={`/sales/${p.code}?rev=${x.revision}`} aria-current={x === q ? "true" : undefined}>{x.revision ? `Revision ${x.revision}` : "First quotation"}</Link><br /><span className="cap num">{rm(x.total)}, {day(x.createdOn)}</span></span><Badge tone={QUOTE_STATES[x.status][1]}>{QUOTE_STATES[x.status][0]}</Badge></li>)}</ul></Card>}
        <Card title="Files"><p className="mute" style={{ marginBottom: ".75rem" }}>Signed quotation, floor plan from the client. Only people who may see prices can open them.</p><div className="row wrap">{me.edit && !p.lost && <AddFiles to={{ code: p.code, folder: "quotation_contract" }}>Add files</AddFiles>}<Link className="btn sm" href={`/documents?project=${p.code}`}>Open documents</Link></div></Card>
        {me.sell && enquiry && <div className="row wrap" style={{ justifyContent: "flex-end" }}><button className="btn sm danger" onClick={() => setDlg("lose")}>Close this enquiry</button></div>}</div></div>

    {q && <><Dialog open={dlg === "submit"} onClose={close} title="Send this to the Boss?">{dlg === "submit" && <Step action={submitQuote.bind(null, q.id)} v={q.version} yes="Send for approval" onDone={close}><p><b className="num">{rm(q.total)}</b> for {p.name}. The lines are locked while it is being approved.</p>{sent && <p className="cap">The client keeps {sent.no} until this one is sent.</p>}</Step>}</Dialog>
      <Dialog open={dlg === "approve"} onClose={close} title="Approve this quotation?">{dlg === "approve" && <NoteForm action={decideQuote.bind(null, q.id, true)} v={q.version} text={`${rm(q.total)} for ${p.name}, valid until ${day(q.until)}. Sales can send it straight away.`} yes={`Approve ${rm(q.total)}`} label="Note" optional onDone={close} />}</Dialog>
      <Dialog open={dlg === "back"} onClose={close} title="Send this back?">{dlg === "back" && <NoteForm action={decideQuote.bind(null, q.id, false)} v={q.version} text="It becomes a draft again. After the change it needs a new approval." yes="Send back" label="What has to change" onDone={close} />}</Dialog>
      <Dialog open={dlg === "take"} onClose={close} title="Take this back?">{dlg === "take" && <NoteForm action={withdrawQuote.bind(null, q.id, false)} v={q.version} text="It becomes a draft again, and any approval is cancelled." yes="Take back" label="Reason" onDone={close} />}</Dialog>
      <Dialog open={dlg === "withdraw"} onClose={close} title="Withdraw this quotation?">{dlg === "withdraw" && <NoteForm action={withdrawQuote.bind(null, q.id, true)} v={q.version} text={q.status === "sent" ? "Do this only when the client knows it no longer stands. It stays in the revisions." : "It stays in the revisions, marked withdrawn."} yes="Withdraw" label="Reason" danger onDone={close} />}</Dialog>
      <Dialog open={dlg === "send"} onClose={close} title="Sent to the client?">{dlg === "send" && <Send q={q} today={today} replaced={sent?.no} onDone={close} />}</Dialog>
      <Dialog open={dlg === "revise"} onClose={close} title="Start a revision?">{dlg === "revise" && <Step action={reviseQuote.bind(null, q.id)} v={q.version} yes="Start revision" onDone={close}><p>A new draft opens with the same lines. {q.status === "sent" ? `${q.no} stays with the client until the revision is approved and sent.` : "It needs approval before it is sent."}</p></Step>}</Dialog>
      <Dialog open={dlg === "yes"} onClose={close} title="The client accepted">{dlg === "yes" && <Accept data={data} q={q} onDone={close} />}</Dialog>
      <Dialog open={dlg === "no"} onClose={close} title="The client declined">{dlg === "no" && <Decline q={q} today={today} onDone={close} />}</Dialog>
      <Dialog open={dlg === "undo"} onClose={close} title="Take back the client's answer?">{dlg === "undo" && <NoteForm action={undoAnswer.bind(null, q.id)} v={q.version} text={q.status === "accepted" ? "Only for an answer recorded by mistake. The contract value, and the budget lines and payment stages made from it, are taken out again. It is refused once money or orders follow it." : "Only for an answer recorded by mistake. The quotation waits for the client again."} yes="Take back the answer" label="Reason" danger onDone={close} />}</Dialog>
      <Dialog open={dlg === "costs"} onClose={close} title="Costs behind this price">{dlg === "costs" && <Costs q={q} lines={lines} costs={costs} onDone={close} />}</Dialog></>}
    <Dialog open={dlg === "lose"} onClose={close} title="Close this enquiry?">{dlg === "lose" && <Lose code={p.code} open={!!working || !!sent} onDone={close} />}</Dialog>
  </div>;
}

function PipeSteps({ at }: { at: Pipe }) {
  const keys = Object.keys(PIPE) as Pipe[], i = keys.indexOf(at);
  return <ol className="rsteps six" aria-label="Where this project is">{keys.map((k, n) => <li key={k} className={n < i ? "ok" : n === i ? "now" : ""} aria-current={n === i ? "step" : undefined}><i aria-hidden="true">{n < i ? <Icon n="check" s={15} /> : n + 1}</i><span><b>{PIPE[k]}</b></span></li>)}</ol>;
}

/** What happens next: the buttons when it is this person's turn, otherwise who it waits for. */
function Turn({ data: { project: p, quote, quotes, lines, costs, waiting, today }, me, set, company }: { data: Data; me: Me; set: (d: Dlg) => void; company: Company }) {
  const q = quote!, m = quoteMargin(lines, costs, q), own = me.id === q.preparedById || me.id === q.submittedById, expired = !!q.until && q.until < today, waitingRev = quotes.find((x) => WORKING.includes(x.status) && x !== q), older = q.status !== "sent" && quotes.find((x) => x.status === "sent");
  const back = q.lastNote && <p className="note t-pending"><b>{q.lastNoteBy}</b>: {q.lastNote}</p>, B = ({ d, children, c = "" }: { d: Dlg; children: string; c?: string }) => <button className={`btn ${c}`} onClick={() => set(d)}>{children}</button>;
  const figure = <p><b className="money">{rm(q.total)}</b> {q.no}{q.status !== "draft" && q.until && <span className={expired && q.status !== "accepted" ? "late" : "mute"}>{expired ? ", expired " : ", valid until "}{day(q.until)}</span>}</p>, edit = `/sales/${p.code}/quotation`;
  const withClient = older && <p className="cap">The client still has {older.no}, {rm(older.total)}.</p>;
  if (q.status === "draft") return <>{back}<div className="turn"><div className="stack" style={{ gap: ".35rem" }}>{figure}<p>{q.lines ? "Draft. Check the lines, then send it to the Boss." : "Draft without lines."}</p>{withClient}</div>{me.sell && <div className="row wrap"><Link className="btn" href={edit}>Edit quotation</Link><B d="submit" c="pri">Send for approval</B></div>}</div></>;
  if (q.status === "approval") return <div className="turn"><div className="stack" style={{ gap: ".35rem" }}>{figure}{q.waits ? me.see && <p className="cap" style={m.missing || m.margin < 0 ? { color: "var(--pending)", fontWeight: 600 } : undefined}>{m.missing === lines.length ? "No costs filled in, so the margin is not known." : `Margin ${rm(m.margin)}${m.pct !== null ? `, ${m.pct}%` : ""}${m.missing ? `, but ${m.missing} line${m.missing > 1 ? "s have" : " has"} no cost yet` : ""}.`}</p> : <p>{waiting.length ? `Waiting for ${names(waiting)} to approve.` : "Nobody else can approve this. Another person with the Management role is needed."}{own && me.decide && " You prepared it, so someone else decides."}</p>}{withClient}</div>
    <div className="row wrap">{q.waits && <><B d="approve" c="pri">Approve</B><B d="back">Send back</B></>}{me.sell && !q.waits && <B d="take">Take back to change it</B>}</div></div>;
  if (q.status === "approved") return <div className="turn"><div className="stack" style={{ gap: ".35rem" }}>{figure}<p>Approved by {q.approvedBy}{q.approvedFor && `, for ${q.approvedFor}`}. Save the PDF, send it, then record the day.</p>{withClient}</div><div className="row wrap"><button className="btn" onClick={() => print()}>Print or save PDF</button>{me.sell && <><a className="btn" href={`https://wa.me/?text=${encodeURIComponent(quoteMessage(company.name, p.clientName, p.name, q))}`} target="_blank" rel="noreferrer">WhatsApp message</a><B d="send" c="pri">Record as sent</B><B d="take">Take back to change it</B></>}</div></div>;
  if (q.status === "sent") return <div className="turn"><div className="stack" style={{ gap: ".35rem" }}>{figure}<p>Sent {day(q.sentOn)}. {expired ? "The validity has passed. Ask the client, or send a revision." : "Record the client's answer here."}</p></div>{me.sell && <div className="row wrap"><B d="yes" c="pri">Client accepted</B><B d="no">Client declined</B>{!waitingRev && <B d="revise">Make a revision</B>}</div>}</div>;
  if (q.status === "declined") return <div className="turn"><div className="stack" style={{ gap: ".35rem" }}>{figure}<p>Declined {day(q.answeredOn)}: {q.declineReason}</p></div>{me.sell && !p.lost && <div className="row wrap"><B d="revise" c="pri">Make a revision</B><B d="undo">Undo this answer</B></div>}</div>;
  if (q.status === "accepted") return <div className="note t-done between wrap"><span>Accepted by {q.answeredBy} on {day(q.answeredOn)}. {rm(q.total)} is the contract value. Proof: {q.evidence}</span>{me.decide && <button className="btn sm" onClick={() => set("undo")}>Undo this answer</button>}</div>;
  return null;
}

/** The sheet the client gets. On paper only this part is printed. */
function Paper({ p, q, lines, company: c, demo }: { p: Sale; q: QuoteHead; lines: QuoteLine[]; company: Company; demo: boolean }) {
  const draft = WORKING.includes(q.status) && q.status !== "approved", mark = [draft && "DRAFT, NOT APPROVED", ["replaced", "withdrawn"].includes(q.status) && QUOTE_STATES[q.status][0].toUpperCase(), demo && "DEMO, NOT A REAL QUOTATION"].filter(Boolean).join(". "), groups = byArea(lines);
  return <section className="card po quo" data-company={c.legalName ?? c.name}><div className="stack">
    <div className="between wrap"><div><h2 className="row wrap">{q.no}<Badge tone={QUOTE_STATES[q.status][1]}>{QUOTE_STATES[q.status][0]}</Badge></h2><p className="onlyprint cap">{[c.registrationNo && `Reg. no. ${c.registrationNo}`, c.address, c.phone, c.email].filter(Boolean).join(", ")}</p></div><button className="btn sm noprint" onClick={() => print()}>Print or save PDF</button></div>
    {mark && <b className="onlyprint">{mark}</b>}
    <dl className="facts">{([["Client", p.clientName], ["Project", p.name], ["Site", p.location], ["Date", day(q.sentOn ?? (q.approvedAt ?? q.submittedAt)?.slice(0, 10) ?? q.createdOn)], ["Valid until", day(q.until)], ["Prepared by", q.preparedBy.replace(" (Demo)", "")]] as [string, string][]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    {q.note && <p className="notes" style={{ maxWidth: "75ch" }}>{q.note}</p>}
    <table className="table"><thead><tr><th>Description</th><th className="r">Quantity</th><th className="r">Rate</th><th className="r">Amount</th></tr></thead>
      {groups.map(([area, list], g) => <tbody key={area}><tr className="grp"><th colSpan={3} scope="colgroup">{groups.length > 1 && `${g + 1}. `}{area}</th><td className="r">{rm(sen(list.reduce((a, l) => a + l.amount, 0)))}</td></tr>{list.map((l) => <tr key={l.id}><td><span className="notes">{l.description}</span><div className="cap">{l.trade}</div></td><td className="r" data-l="Quantity:">{qty(l.qty)} {l.unit}</td><td className="r" data-l="Rate:">{rm(l.rate)}</td><td className="r" data-l="Amount:"><b>{l.amount ? rm(l.amount) : "Included"}</b></td></tr>)}</tbody>)}
      <tfoot>{(q.discount > 0 || q.sst > 0) && <tr><th colSpan={3} className="r">Subtotal</th><td className="r">{rm(q.subtotal)}</td></tr>}{q.discount > 0 && <tr><th colSpan={3} className="r">Discount</th><td className="r">−{rm(q.discount)}</td></tr>}{q.sst > 0 && <tr><th colSpan={3} className="r">SST{q.sstRate ? ` ${q.sstRate}%` : ""}</th><td className="r">{rm(q.sst)}</td></tr>}<tr><th colSpan={3} className="r">Total</th><td className="r"><b className="money">{rm(q.total)}</b></td></tr></tfoot></table>
    {(q.terms || q.exclusions) && <div className="twocol">{([["Payment terms", q.terms], ["Not included", q.exclusions]] as const).map(([k, v]) => v && <Fragment key={k}><div><h3>{k}</h3><p className="notes">{v}</p></div></Fragment>)}</div>}
    <div className="signs onlyprint" aria-hidden="true">{["For the company", "Accepted by the client"].map((x) => <div key={x}><span>{x}</span><i /><span>Name, signature and date</span></div>)}</div>
  </div></section>;
}

function Margin({ q, lines, costs }: { q: QuoteHead; lines: QuoteLine[]; costs: Record<string, number> }) {
  const m = quoteMargin(lines, costs, q); if (m.missing === lines.length) return <p className="mute">No costs yet. Purchasing or Sales fills them in from supplier prices or past jobs. The client never sees them.</p>;
  return <div className="stack"><div className="figs"><div><span className="cap">Price{q.discount > 0 && " after discount"}{q.sst > 0 && ", without SST"}</span><b className="stat">{rm(m.price)}</b></div><div><span className="cap">Our cost</span><b className="stat">{rm(m.cost)}</b></div><div className={m.margin < 0 ? "bad" : "gold"}><span className="cap">Margin before staff and overheads</span><b className="stat">{rm(m.margin)}</b></div><div className={m.margin < 0 ? "bad" : ""}><span className="cap">Margin</span><b className="stat">{m.pct === null ? "–" : `${m.pct}%`}</b></div></div>
    {m.missing > 0 && <p className="note t-pending">{m.missing} of {lines.length} lines {m.missing > 1 ? "have" : "has"} no cost yet, so the real margin is lower than this.</p>}{m.below > 0 && <p className="note t-critical">{m.below} line{m.below > 1 ? "s cost" : " costs"} more than the price to the client.</p>}</div>;
}

type Act = (s: import("@/lib/actions").FormState, f: FormData) => Promise<import("@/lib/actions").FormState>;
function Step({ action, v, yes, children, onDone }: { action: Act; v: string; yes: string; children: React.ReactNode; onDone: () => void }) {
  const [s, act, busy] = useAction(action, onDone); return <ActionForm action={act} pending={busy} className="stack" version={v}><FormNote s={s} />{children}<Buttons onDone={onDone}>{yes}</Buttons></ActionForm>;
}
function Send({ q, today, replaced, onDone }: { q: QuoteHead; today: string; replaced?: string; onDone: () => void }) {
  const [s, act, busy] = useAction(sendQuote.bind(null, q.id), onDone);
  return <ActionForm action={act} pending={busy} className="stack" version={q.version}><FormNote s={s} /><p>This records the day. The PDF itself goes out by your own email or WhatsApp.{replaced && ` ${replaced} is then marked as replaced.`}</p><Field label="Sent on" name="on" type="date" max={today} defaultValue={today} error={s?.fields?.on} /><Buttons onDone={onDone}>Record as sent</Buttons></ActionForm>;
}
function Accept({ data: { project: p, today }, q, onDone }: { data: Data; q: QuoteHead; onDone: () => void }) {
  const [s, act, busy] = useAction(answerQuote.bind(null, q.id, true), onDone), e = s?.fields ?? {};
  return <ActionForm action={act} pending={busy} className="form" version={q.version}><FormNote s={s} /><p className="full"><b className="num">{rm(q.total)}</b> becomes the contract value of {p.name}{p.status === "proposal" && ", and the project starts running"}.</p>
    <Field label="Accepted on" name="on" type="date" max={today} defaultValue={today} error={e.on} /><Field label="Accepted by" name="by" maxLength={120} defaultValue={p.clientName} error={e.by} />
    <Field label="Where is the proof" name="evidence" full maxLength={300} hint="For example signed quotation in Documents, or WhatsApp on 3 January." error={e.evidence} />
    <Field label="Start date" name="start" type="date" defaultValue={p.start ?? ""} hint="Optional" error={e.start} /><Field label="Target completion" name="target" type="date" defaultValue={p.target ?? ""} error={e.target} />
    {p.budgetLines === 0 ? <Field label="Cost budget from the BOQ" name="costBudget" as="select" full defaultValue="trade" hint="Made from the costs behind this price. A line without a cost is marked as provisional.">{options({ trade: "One line per trade (easiest to control)", item: "One line per BOQ item", none: "Do not make a budget" })}</Field> : <p className="cap full">This project already has a budget, so none is made.</p>}
    <div className="full stack">{!p.hasPayments && <label className="check"><input type="checkbox" name="paymentPlan" /><span><b>Add the 40 / 30 / 25 / 5 payment plan</b><br /><span className="cap">Leave it out when the terms on this quotation differ. Stages can be typed on the project.</span></span></label>}
      {!p.hasProgramme && <label className="check"><input type="checkbox" name="programme" defaultChecked /><span><b>Add the standard programme</b><br /><span className="cap">Design approval, procurement, site works, installation, handover. Set the dates on the project.</span></span></label>}</div>
    <Buttons onDone={onDone}>Record acceptance</Buttons></ActionForm>;
}
function Decline({ q, today, onDone }: { q: QuoteHead; today: string; onDone: () => void }) {
  const [s, act, busy] = useAction(answerQuote.bind(null, q.id, false), onDone), e = s?.fields ?? {};
  return <ActionForm action={act} pending={busy} className="stack" version={q.version}><FormNote s={s} /><p>The enquiry stays open, so you can send a revision. To stop altogether, close the enquiry after this.</p><Field label="Declined on" name="on" type="date" max={today} defaultValue={today} error={e.on} /><Field label="Why" name="reason" maxLength={300} hint="For example over their budget by RM10,000." error={e.reason} autoFocus /><Buttons onDone={onDone}>Record answer</Buttons></ActionForm>;
}
function Lose({ code, open, onDone }: { code: string; open: boolean; onDone: () => void }) {
  const [s, act, busy] = useAction(loseEnquiry.bind(null, code), onDone);
  return <ActionForm action={act} pending={busy} className="stack"><FormNote s={s} /><p>Nothing is deleted, and it can be opened again.{open && " The open quotation is withdrawn."}</p><Field label="Main reason" name="reason" as="select" defaultValue="" error={s?.fields?.reason}><option value="">Choose</option>{options(LOST)}</Field><Field label="Details" name="note" maxLength={300} hint="Optional" /><Buttons onDone={onDone}>Close enquiry</Buttons></ActionForm>;
}
function Costs({ q, lines, costs, onDone }: { q: QuoteHead; lines: QuoteLine[]; costs: Record<string, number>; onDone: () => void }) {
  const [s, act, busy] = useAction(saveQuoteCosts.bind(null, q.id), onDone), e = s?.fields ?? {};
  return <ActionForm action={act} pending={busy} className="stack" version={q.version}><FormNote s={s} /><p className="mute">What one unit costs us, from supplier prices or past jobs. Leave a line empty when you do not know yet.</p>
    <ul className="costrows">{lines.map((l) => <li key={l.id}><span><b>{l.description}</b><br /><span className="cap num">{l.area}, {qty(l.qty)} {l.unit}, client pays {rm(l.rate)} each</span></span><Field label={`RM per ${l.unit}`} name={`cost:${l.id}`} inputMode="decimal" aria-label={`Cost per ${l.unit}, ${l.description}`} defaultValue={costs[l.id]?.toFixed(2) ?? ""} error={e[`cost:${l.id}`]} /></li>)}</ul><Buttons onDone={onDone}>Save costs</Buttons></ActionForm>;
}
