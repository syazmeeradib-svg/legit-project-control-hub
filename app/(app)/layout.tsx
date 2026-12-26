import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { isDemoWorkspace, requireUser } from "@/lib/auth";
import { getCompany, getNotices } from "@/lib/queries";
export const dynamic = "force-dynamic";
export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  return <Shell user={user} demo={await isDemoWorkspace()} notices={await getNotices()} company={await getCompany()}>{children}</Shell>;
}
