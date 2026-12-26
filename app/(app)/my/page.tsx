import { MyWork } from "@/components/my-work";
import { PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getMyWork, getToday } from "@/lib/queries";
export const metadata = { title: "My work" };
export default async function My() {
  const user = await requireUser(), [rows, today] = await Promise.all([getMyWork(), getToday()]);
  return <><PageHead title="My work" icon="work" /><MyWork rows={rows} today={today} canEdit={user.canEdit} /></>;
}
