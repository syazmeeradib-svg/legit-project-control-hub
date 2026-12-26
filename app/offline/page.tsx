export const metadata = { title: "Offline" };
export default function Offline() { return <main className="empty" style={{ minHeight: "100dvh", alignContent: "center" }}><h1>You are offline</h1><p>Project data needs a connection, so nothing out of date is shown here. Reconnect, then try again.</p><a className="btn pri" href="/">Try again</a></main>; }
