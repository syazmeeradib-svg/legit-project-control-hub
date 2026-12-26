import { NoticeList } from "@/components/notice-list";
import { Card, PageHead } from "@/components/ui";
import { getNotices } from "@/lib/queries";
export const metadata = { title: "Notifications" };
export default async function Notices() { return <><PageHead title="Notifications" icon="bell" sub="Assignments, deadlines within 3 days, and overdue milestones or payments on your projects." /><Card><NoticeList rows={await getNotices()} /></Card></>; }
