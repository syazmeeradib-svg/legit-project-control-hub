"use client";
import { useState } from "react";
import { Badge, Card, Empty, Icon, Progress, Skeleton } from "./ui";
import { Axo } from "./ui/axo";
import { Confirm, Dialog, Field, FileDrop, Tabs } from "./ui/client";
const COLOURS = [["Brand gold", "--gold"], ["Secondary gold", "--gold-2"], ["Gold for text", "--gold-ink"], ["Charcoal", "--charcoal"], ["Primary background", "--bg"], ["Secondary background", "--bg-2"], ["Card", "--card"], ["Primary text", "--ink"], ["Secondary text", "--ink-2"], ["Border", "--line"], ["Success", "--done"], ["Warning", "--pending"], ["Danger", "--critical"], ["Information", "--progress"]];
export function ComponentLibrary() {
  const [d, setD] = useState(false), [c, setC] = useState(false);
  return <div className="stack">
    <Card title="Colour"><div className="swatches">{COLOURS.map(([n, v]) => <div key={v}><i style={{ background: `var(${v})` }} /><p><b>{n}</b><br /><span className="mute">{v}</span></p></div>)}</div></Card>
    <Card title="Type"><div className="stack"><h1>Page heading, Oswald</h1><h2>Section heading, Oswald</h2><h3>Card heading, Hanken Grotesk</h3><p>Body text, Hanken Grotesk 15 px.</p><p className="cap">Label and caption, 13 px.</p><p className="stat">70.5%</p></div></Card>
    <Card title="Status"><div className="row wrap"><Badge tone="done">Completed</Badge><Badge tone="pending">Attention required</Badge><Badge tone="critical">Overdue</Badge><Badge tone="progress">In progress</Badge><Badge tone="idle">Not started</Badge><Badge tone="gold">Highlight</Badge></div></Card>
    <Card title="Buttons"><div className="row wrap"><button className="btn pri">Primary</button><button className="btn gold">Accent</button><button className="btn">Secondary</button><button className="btn ghost">Quiet</button><button className="btn danger">Destructive</button><button className="btn" disabled>Disabled</button><button className="icon tip" data-tip="Tooltip on hover or focus" aria-label="Notifications"><Icon n="bell" /><span className="count">3</span></button></div></Card>
    <Card title="Inputs"><div className="form"><Field label="Text" name="a" hint="Helper text" /><Field label="With an error" name="b" error="Enter the site location." /><Field label="Dropdown" name="c" as="select"><option>Klang Valley</option><option>Southern</option></Field><Field label="Date" name="d" type="date" /></div></Card>
    <Card title="Progress"><div className="stack"><Progress value={62} planned={74} /><Progress big value={62} planned={74} /><p className="cap">Solid: verified. Hatched: remaining. Red tick: planned by today.</p></div></Card>
    <Card title="Dialogs and tabs"><div className="stack"><div className="row wrap"><button className="btn" onClick={() => setD(true)}>Open dialog</button><button className="btn danger" onClick={() => setC(true)}>Open confirmation</button></div><Tabs tabs={[{ id: "1", label: "Overview", body: <p>First panel</p> }, { id: "2", label: "Drawings", body: <p>Second panel</p> }]} /></div></Card>
    <Card title="File upload"><FileDrop /><p className="cap" style={{ marginTop: ".5rem" }}>Checks type and size. Storage is connected in Phase 6.</p></Card>
    <Card title="Empty and loading"><div className="form"><Empty title="Nothing open here"><p>Say what will appear and what to do next.</p></Empty><div className="stack"><Skeleton h="2rem" w="60%" /><Skeleton h="7rem" /></div></div></Card>
    <Card title="Project drawing"><div className="grid3">{[1, 2, 3, 4, 5].map((n) => <div key={n} className="empty" style={{ padding: 0 }}><Axo show={n} /><span className="cap">{n === 5 ? "80% and above" : `${(n - 1) * 20}% to ${n * 20 - 1}%`}</span></div>)}</div></Card>
    <Dialog open={d} onClose={() => setD(false)} title="Dialog"><p>Esc, the close button or a click outside closes it.</p></Dialog><Confirm open={c} title="Delete this item?" body="Say what is lost and whether it can be undone." action="Delete item" onYes={() => {}} onClose={() => setC(false)} /></div>;
}
