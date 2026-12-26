import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getDemoPeople, getInboxCount } from "@/lib/purchase-queries";
import { getCompany, getNotices } from "@/lib/queries";
export const dynamic = "force-dynamic";
export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser(), demo = await isDemoWorkspace(), [notices, company, inbox, people] = await Promise.all([getNotices(), getCompany(), getInboxCount(), demo && (user.isAdmin || user.acting) ? getDemoPeople() : []]);
  return <Shell user={user} demo={demo} notices={notices} company={company} inbox={inbox} people={people}>{children}</Shell>;
}
