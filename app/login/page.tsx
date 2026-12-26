import { redirect } from "next/navigation";
import { LoginScreen } from "@/components/login";
import { currentUser } from "@/lib/auth";
import { getCompany } from "@/lib/queries";
export const metadata = { title: "Sign in" };
export default async function Login() { if (await currentUser().catch(() => null)) redirect("/"); const c = await getCompany().catch(() => null); return <LoginScreen company={c?.name ?? ""} product={c?.product ?? "Project Control Hub"} />; }
