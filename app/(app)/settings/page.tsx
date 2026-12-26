import Link from "next/link";
import { PasswordForm, Team } from "@/components/settings";
import { Card, PageHead } from "@/components/ui";
import { switchWorkspace } from "@/lib/actions";
import { when } from "@/lib/domain";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getAccountHistory, getTeam } from "@/lib/queries";
export const metadata = { title: "Settings" };
export default async function Settings() {
  const user = await requireUser(), demo = await isDemoWorkspace(), team = user.isAdmin ? await getTeam() : null, history = team ? await getAccountHistory() : [];
  return <><PageHead title="Settings" /><div className="cols2"><div className="stack">{team && <Card title="Team accounts"><Team {...team} me={user.id} /></Card>}{history.length > 0 && <Card title="Account history"><ul className="list">{history.map((h) => <li key={h.id} className="li"><span className="txt"><b>{h.person}</b>: {h.what}<br /><span className="cap">by {h.actor}</span></span><span className="cap num">{when(h.at)}</span></li>)}</ul></Card>}{!team && <Card title="Password"><PasswordForm /></Card>}</div>
    <div className="stack"><Card title="Profile"><dl className="facts"><div><dt>Name</dt><dd>{user.name}</dd></div><div><dt>Role</dt><dd>{user.roleName}</dd></div><div><dt>Email</dt><dd style={{ overflowWrap: "anywhere" }}>{user.email}</dd></div></dl></Card>{team && <Card title="Password"><PasswordForm /></Card>}
      <Card title="Workspace"><p className="mute" style={{ marginBottom: "1rem" }}>{demo ? "You are viewing demo data. Anything you change here stays in the demo set." : "You are viewing live company data."}</p><form action={switchWorkspace}><button className="btn" name="to" value={demo ? "live" : "demo"}>{demo ? "Switch to live data" : "Open demo data"}</button></form></Card>
      <Card title="Design system"><p className="mute">Colours, type and components used across every module.</p><Link className="link" href="/settings/design-system">Open the component library</Link></Card></div></div></>;
}
