import { AddWork } from "@/components/quick-add";
import { SiteBoard } from "@/components/site-board";
import { PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getWork } from "@/lib/queries";
import { getSiteBoard } from "@/lib/site-queries";
export const metadata = { title: "Site Management" };
export default async function Page() {
  const user = await requireUser(), [data, issues] = await Promise.all([getSiteBoard(), getWork("site_issue")]);
  return <><PageHead title="Site Management" icon="site" sub="Who is on which site, what is late, and what still has to be put right."><AddWork type="site_issue">Site issue</AddWork></PageHead><SiteBoard {...data} issues={issues} me={user.id} canEdit={user.canEdit} /></>;
}
