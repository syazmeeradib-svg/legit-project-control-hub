import { BillsPage } from "@/components/bills";
import { Card, Empty, PageHead } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getBills } from "@/lib/finance-queries";
export const metadata = { title: "Supplier Bills" };
export default async function Page() {
  const user = await requireUser();
  if (!user.canSeeCost) return <><PageHead title="Supplier Bills" icon="bill" /><Card><Empty icon="payment" title="Bills are not open to your account"><p>Management, project managers, Accounts and Purchasing can see them.</p></Empty></Card></>;
  const data = await getBills();
  return <><PageHead title="Supplier Bills" icon="bill" sub="What suppliers billed, what is paid, and what is due next." /><BillsPage {...data} me={{ bill: user.canBill, approve: user.canApprove }} /></>;
}
