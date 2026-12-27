import Link from "next/link";
import { CompanyForm, PasswordForm, ProfileForm, Team } from "@/components/settings";
import { BillingSettings } from "@/components/settings-billing";
import { Roles } from "@/components/settings-roles";
import { Approvals } from "@/components/settings-approvals";
import { Card, PageHead } from "@/components/ui";
import { switchWorkspace } from "@/lib/actions";
import { when } from "@/lib/domain";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getBilling } from "@/lib/finance-queries";
import { getApprovalSettings } from "@/lib/purchase-queries";
import { getRoles } from "@/lib/role-queries";
import { getAccountHistory, getCompany, getTeam } from "@/lib/queries";
import pkg from "@/package.json";
export const metadata = { title: "Settings" };
const TABS = [["", "My profile", false], ["team", "Team and access", true], ["roles", "Roles", true], ["history", "Account history", true], ["approvals", "Purchase approval", false], ["billing", "SST and invoices", false], ["company", "Company", true], ["about", "About", false]] as const;
export default async function Settings({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser(), demo = await isDemoWorkspace(), { tab: asked } = await searchParams, open = TABS.filter(([k, , admin]) => (k === "approvals" || k === "billing" ? user.canSeeCost : !admin || user.isAdmin)), tab = open.find(([k]) => k === asked)?.[0] ?? "";
  const body = tab === "team" ? <Card title="Team accounts"><Team {...await getTeam()} me={user.id} /></Card>
    : tab === "roles" ? <Roles {...await getRoles()} canSet={user.canSetRoles} demo={demo} />
    : tab === "history" ? <Card title="Account history"><ul className="list">{(await getAccountHistory()).map((h) => <li key={h.id} className="li"><span className="txt"><b>{h.person}</b>: {h.what}<br /><span className="cap">by {h.actor}</span></span><span className="cap num">{when(h.at)}</span></li>)}</ul></Card>
    : tab === "approvals" ? <Approvals {...await getApprovalSettings()} me={user.id} boss={user.canApprove} demo={demo} />
    : tab === "billing" ? <BillingSettings b={await getBilling()} demo={demo} canBill={user.canBill} />
    : tab === "company" ? <Card title="Company"><CompanyForm c={await getCompany()} /></Card>
    : tab === "about" ? <div className="cols2"><Card title="About"><dl className="facts"><div><dt>System</dt><dd>{(await getCompany()).product}</dd></div><div><dt>Version</dt><dd>{pkg.version}</dd></div><div><dt>Workspace</dt><dd>{demo ? "Demo data" : "Live data"}</dd></div></dl></Card>
      <Card title="Design system"><p className="mute">Colours, type and components used across every module.</p><Link className="link" href="/settings/design-system">Open the component library</Link></Card></div>
    : <div className="cols2"><div className="stack"><Card title="My profile"><ProfileForm me={user} /></Card>{!user.acting && <Card title="Password"><PasswordForm /></Card>}</div>
      <div className="stack"><Card title="Account"><dl className="facts"><div><dt>Email</dt><dd style={{ overflowWrap: "anywhere" }}>{user.email}</dd></div><div><dt>Role</dt><dd>{user.roleName}</dd></div><div><dt>Job title</dt><dd>{user.jobTitle ?? "Not set"}</dd></div><div><dt>Department</dt><dd>{user.department ?? "Not set"}</dd></div></dl></Card>
        <Card title="Workspace"><p className="mute" style={{ marginBottom: "1rem" }}>{demo ? "You are viewing demo data. Anything you change here stays in the demo set." : "You are viewing live company data."}</p><form action={switchWorkspace}><button className="btn" name="to" value={demo ? "live" : "demo"}>{demo ? "Switch to live data" : "Open demo data"}</button></form></Card></div></div>;
  return <><PageHead title="Settings" icon="settings" sub="Your profile, the team and the company." />
    <nav className="tabs" aria-label="Settings sections">{open.map(([k, l]) => <Link key={k} href={k ? `/settings?tab=${k}` : "/settings"} aria-current={tab === k ? "page" : undefined}>{l}</Link>)}</nav>{body}</>;
}
