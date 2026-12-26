import { redirect } from "next/navigation";
/** Handover is part of Site Management. Old links still arrive here. */
export default function Page() { redirect("/site?tab=handover"); }
