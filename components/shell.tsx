"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { logout, markRead, switchWorkspace } from "@/lib/actions";
import type { SessionUser } from "@/lib/auth";
import { initials, when, type Company, type NoticeRow } from "@/lib/domain";
import { noticeHref } from "./notice-list";
import { QuickAdd, useQuickAdd } from "./quick-add";
import { Dialog, Session, ToastProvider } from "./ui/client";
import { Icon, type IconName } from "./ui/icons";
import { Person } from "./ui/person";
import { tryAs } from "@/lib/purchase-actions";

export const NAV: [href: string, label: string, icon: IconName][] = [
  ["/", "Dashboard", "home"], ["/my", "My Work", "work"], ["/sales", "Sales", "sales"], ["/projects", "Projects", "projects"], ["/design", "Design Management", "design"], ["/procurement", "Procurement", "box"], ["/site", "Site Management", "site"],
  ["/costs", "Costs", "costs"], ["/payments", "Client Payments", "payment"], ["/bills", "Supplier Bills", "bill"], ["/documents", "Documents", "docs"], ["/reports", "Reports", "reports"], ["/notifications", "Notifications", "bell"], ["/settings", "Settings", "settings"],
];
const NAMES: Record<string, string> = { ...Object.fromEntries(NAV.map(([h, l]) => [h.slice(1), l])), new: "New project", edit: "Edit", work: "Work items", quotation: "Quotation", suppliers: "Suppliers", "design-system": "Design system" };
/** Orders have no short code in their address, so the breadcrumb says what the page is. */
const crumb = (parts: string[], i: number) => parts[0] === "procurement" && i > 0 ? { new: "New request", edit: "Edit", suppliers: "Suppliers", requests: "Requests" }[parts[i]] ?? (parts[1] === "requests" ? "Request" : "Order") : parts[0] === "invoices" ? i === 0 ? "Invoices" : "Invoice" : parts[0] === "sales" && parts[i] === "new" ? "New enquiry" : parts[0] === "reports" && i > 0 ? parts[i] === "management" ? "Management report" : "Project report" : parts[0] === "projects" && parts[i] === "site" ? "Site" : NAMES[parts[i]] ?? decodeURIComponent(parts[i]);

function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close(), esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("pointerdown", out); addEventListener("keydown", esc);
    return () => { removeEventListener("pointerdown", out); removeEventListener("keydown", esc); };
  }, [open, close]);
  return ref;
}

type Props = { user: SessionUser; demo: boolean; notices: NoticeRow[]; company: Pick<Company, "name" | "product">; inbox: Record<string, number>; people: { id: string; name: string; role: string }[]; children: ReactNode };
export const Shell = (p: Props) => <Session value={{ workspace: p.demo ? "demo" : "live", canSeeCost: p.user.canSeeCost, company: p.company.name }}><ToastProvider><QuickAdd canEdit={p.user.canEdit} me={p.user.id}><Frame {...p} /></QuickAdd></ToastProvider></Session>;
function Frame({ user, demo, notices, company, inbox, people, children }: Props) {
  const path = usePathname(), add = useQuickAdd();
  const [min, setMin] = useState(false), [drawer, setDrawer] = useState(false), [menu, setMenu] = useState<"" | "bell" | "me">(""), [find, setFind] = useState(false);
  const [close] = useState(() => () => setMenu(""));
  const menus = useDismiss(menu !== "", close);
  const unread = notices.filter((n) => !n.read);
  useEffect(() => { setMin(localStorage.getItem("side") === "min"); }, []); // layout preference only, never data
  useEffect(() => { setDrawer(false); setMenu(""); setFind(false); }, [path]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setFind(true); } if (e.key === "Escape") setDrawer(false); };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, []);
  const on = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
  const parts = path.split("/").filter(Boolean);
  const count = unread.length ? <span className="count">{unread.length > 99 ? "99+" : unread.length}<span className="sr"> unread</span></span> : null;

  return (
    <div className={`shell${min ? " min" : ""}`}>
      <a href="#main" className="sr">Skip to content</a>
      {drawer && <div className="scrim" onClick={() => setDrawer(false)} />}
      <aside className={`side dark${drawer ? " open" : ""}`}>
        <Link href="/" className="brand"><img src="/mark.png" alt="" width={38} height={34} /><span><span className="clip" style={{ display: "block" }}>{company.name}</span><small>{company.product}</small></span></Link>
        <nav className="nav" aria-label="Main">
          {NAV.filter(([href]) => href === "/costs" || href === "/bills" ? user.canSeeCost : href !== "/sales" || user.canSeeQuotes).map(([href, label, icon]) => <Link key={href} href={href} aria-current={on(href) ? "page" : undefined} title={min ? label : undefined}><Icon n={icon} /><span className="lbl">{label}</span>{href === "/notifications" && count}{inbox[href] > 0 && <span className="count">{inbox[href]}<span className="sr"> waiting for you</span></span>}</Link>)}
        </nav>
        <div className="roof" aria-hidden="true"><svg viewBox="0 0 248 120" fill="none" stroke="currentColor" strokeWidth="1.2"><path d="M0 104 78 44l78 60M0 112l78-60 78 60M0 120l78-60 78 60" /><path d="M156 104 248 33M156 112l92-71M156 120l92-71" /><path d="M60 120V88h36v32" /></svg></div>
        <footer>
          <button className="sidebtn collapse" aria-expanded={!min} onClick={() => { setMin(!min); localStorage.setItem("side", min ? "" : "min"); }}><span className="flip"><Icon n="collapse" /></span><span className="lbl">{min ? "Expand sidebar" : "Collapse sidebar"}</span></button>
        </footer>
      </aside>
      <div>
        {demo && <div className="demo"><span>DEMO DATA<span className="hidem">{user.acting ? "" : ". Fictional projects for testing, kept apart from live records."}</span></span>{people.length > 0 && <form action={tryAs} className="row"><label htmlFor="tryas" className="hidem">{user.acting ? "You are now" : "Try it as"}</label><select id="tryas" name="person" aria-label="Try the demo as" className="pick" key={user.id} defaultValue={user.acting ? user.id : ""} onChange={(e) => e.target.form?.requestSubmit()}><option value="">{user.acting ?? user.name}, myself</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name.replace(" (Demo)", "")}, {p.role}</option>)}</select></form>}<form action={switchWorkspace}><button name="to" value="live" className="btn sm" aria-label="Switch to live data"><span className="hidem">Switch to live data</span><span className="short" aria-hidden="true">Live data</span></button></form></div>}
        <header className="top">
          <button className="icon onlym" aria-label="Open menu" aria-expanded={drawer} onClick={() => setDrawer(true)}><Icon n="menu" /></button>
          <nav className="crumbs" aria-label="Breadcrumb">
            {parts.length ? <><Link href="/">Dashboard</Link>{parts.map((p, i) => { if (p === "requests") return null; const label = crumb(parts, i); return <span key={p} className="row" style={{ gap: ".5rem" }}><i aria-hidden="true">/</i>{i === parts.length - 1 ? <span aria-current="page">{label}</span> : <Link href={`/${parts.slice(0, i + 1).join("/")}`}>{label}</Link>}</span>; })}</> : <span aria-current="page">Dashboard</span>}
          </nav>
          <button className="searchbtn" onClick={() => setFind(true)} aria-label="Search projects and work items"><Icon n="search" s={17} /><span>Search</span><kbd>Ctrl K</kbd></button>
          <div className="row rel" ref={menus}>
            <button className="icon" aria-label={`Notifications, ${unread.length} unread`} aria-expanded={menu === "bell"} onClick={() => setMenu(menu === "bell" ? "" : "bell")}><Icon n="bell" />{count}</button>
            <button className={`avatar${user.pic ? " pic" : ""}`} aria-label={`Account: ${user.name}`} aria-expanded={menu === "me"} onClick={() => setMenu(menu === "me" ? "" : "me")}>{user.pic ? <Person name={user.name} pic={user.pic} size={42} /> : initials(user.name)}</button>
            {menu === "bell" && <div className="menu">
              <div className="between" style={{ padding: ".2rem .65rem .5rem" }}><h3>Notifications</h3>{unread.length > 0 && <button className="btn ghost sm" onClick={() => markRead(null)}>Mark all read</button>}</div>
              {unread.length === 0 && <p className="cap" style={{ padding: ".65rem" }}>You are up to date.</p>}
              {unread.slice(0, 5).map((n) => <Link key={n.id} className="item" href={noticeHref(n)} onClick={() => markRead(n.id)}><span className={`dot ${n.kind.includes("overdue") ? "t-critical" : ""}`} /><span className="grow" style={{ lineHeight: 1.35 }}>{n.title}<br /><span className="cap">{when(n.at)}</span></span></Link>)}
              <Link href="/notifications" className="item" style={{ justifyContent: "center", fontWeight: 600 }}>See all notifications</Link>
            </div>}
            {menu === "me" && <div className="menu" style={{ width: "16rem" }}>
              <div style={{ padding: ".4rem .65rem .7rem" }}><b>{user.name}</b><p className="cap">{user.roleName}{user.department ? `, ${user.department}` : ""}</p></div>
              <Link href="/settings" className="item"><Icon n="settings" />Profile and settings</Link><Link href="/tv" className="item"><Icon n="tv" />Office TV view</Link>
              <form action={logout}><button className="item"><Icon n="logout" />Sign out</button></form>
            </div>}
          </div>
        </header>
        <main id="main" className="main">
          {children}
        </main>
      </div>
      <nav className="tabbar glass" aria-label="Quick access">
        {([["/", "Home", "home"], ["/my", "My work", "work"], ["", "", "plus"], ["/projects", "Projects", "projects"], ["/notifications", "Notifications", "bell"]] as [string, string, IconName][]).map(([h, l, i]) => h ? <Link key={h} href={h} aria-current={on(h) ? "page" : undefined}><Icon n={i} />{l}{h === "/notifications" && count}</Link>
          : add && <button key="add" type="button" className="add" aria-label="Add work item" onClick={() => add({ mine: path === "/my" })}><Icon n="plus" s={24} /></button>)}
      </nav>
      <Dialog open={find} onClose={() => setFind(false)} title="Search"><SearchBox onDone={() => setFind(false)} /></Dialog>
    </div>
  );
}

type Hit = { type: string; label: string; detail: string; href: string };
function SearchBox({ onDone }: { onDone: () => void }) {
  const [q, setQ] = useState(""), [hits, setHits] = useState<Hit[] | null>(null), [bad, setBad] = useState(false), router = useRouter();
  useEffect(() => {
    if (q.trim().length < 2) { setHits(null); return; }
    const c = new AbortController(), t = setTimeout(async () => {
      try { const r = await fetch(`/api/search?q=${encodeURIComponent(q.trim())}`, { signal: c.signal }); if (!r.ok) throw 0; setHits(await r.json()); setBad(false); } catch { if (!c.signal.aborted) setBad(true); }
    }, 180);
    return () => { clearTimeout(t); c.abort(); };
  }, [q]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (hits?.[0]) { router.push(hits[0].href); onDone(); } }}>
      <input autoFocus className="in" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Project, client, code, site or task" aria-label="Search" />
      <div aria-live="polite" style={{ marginTop: ".75rem", minHeight: "9rem" }}>
        {bad ? <p className="note t-critical">Search is not available. Check the connection.</p> : hits === null ? <p className="cap">Type at least 2 characters.</p> : hits.length === 0 ? <p className="cap">Nothing matches “{q}”.</p>
          : <ul className="list">{hits.map((h, i) => <li key={i}><Link className="li" href={h.href} onClick={onDone}><Icon n={h.type === "Project" ? "projects" : "work"} /><span className="txt"><span className="ttl">{h.label}</span><br /><span className="cap">{h.detail}</span></span><span className="cap">{h.type}</span></Link></li>)}</ul>}
      </div>
    </form>
  );
}
