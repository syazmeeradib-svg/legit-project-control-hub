import { connection } from "next/server";
/** For addresses outside the app. Rendered per request, because a prebuilt page cannot carry the script nonce from proxy.ts. */
export default async function NotFound() { await connection(); return <main className="empty" style={{ minHeight: "100dvh", alignContent: "center" }}><h1>Not found</h1><p>This address does not exist.</p><a className="btn pri" href="/">Back to the dashboard</a></main>; }
