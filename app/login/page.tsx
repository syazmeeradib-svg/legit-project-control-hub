import { redirect } from "next/navigation";
import { LoginScreen } from "@/components/login";
import { currentUser } from "@/lib/auth";
export const metadata = { title: "Sign in" };
export default async function Login() { if (await currentUser().catch(() => null)) redirect("/"); return <LoginScreen />; }
