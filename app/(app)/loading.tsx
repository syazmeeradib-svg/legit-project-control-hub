import { Skeleton } from "@/components/ui";
export default function Loading() { return <div className="stack" role="status" aria-label="Loading"><Skeleton h="2.5rem" w="18rem" /><Skeleton h="22rem" /><div className="grid3"><Skeleton h="11rem" /><Skeleton h="11rem" /><Skeleton h="11rem" /></div></div>; }
