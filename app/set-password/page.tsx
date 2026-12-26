import { redirect } from "next/navigation";
import { PasswordForm } from "@/components/settings";
import { logout } from "@/lib/actions";
import { currentUser } from "@/lib/auth";
export const metadata = { title: "Set your password" }; export const dynamic = "force-dynamic";
export default async function SetPassword() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!user.mustChange) redirect("/");
  return <main className="main" style={{ maxWidth: "32rem", paddingTop: "12vh" }}><section className="card stack"><h1>Set your own password</h1><p className="mute">You signed in with a one-time password. Choose your own before you continue, {user.name.split(" ")[0]}.</p><PasswordForm /><form action={logout}><button className="btn ghost sm">Sign out</button></form></section></main>;
}
