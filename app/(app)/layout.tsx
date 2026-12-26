import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getDemoPeople, getInboxCount } from "@/lib/purchase-queries";
import { getCompany, getNotices } from "@/lib/queries";
import { getQuoteInbox } from "@/lib/sales-queries";
export const dynamic = "force-dynamic";
export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser(), demo = await isDemoWorkspace(), [notices, company, inbox, quotes, people] = await Promise.all([getNotices(), getCompany(), getInboxCount(), user.canSeeQuotes ? getQuoteInbox() : 0, demo && (user.isAdmin || user.acting) ? getDemoPeople() : []]);
  return <Shell user={user} demo={demo} notices={notices} company={company} inbox={{ "/procurement": inbox, "/sales": quotes }} people={people}>{children}</Shell>;
}
