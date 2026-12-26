import { DesignBoard } from "@/components/design";
import { requireUser } from "@/lib/auth";
import { getDesignBoard } from "@/lib/design-queries";
import { getWork } from "@/lib/queries";
export const metadata = { title: "Design Management" };
export default async function Page() { const user = await requireUser(), [board, items] = await Promise.all([getDesignBoard(), getWork("design")]); return <DesignBoard {...board} items={items} lead={user.canLeadDesign} />; }
