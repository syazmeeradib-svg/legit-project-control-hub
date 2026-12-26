import Link from "next/link";
export default function NotFound() { return <div className="card empty"><h1>Not found</h1><p>This record does not exist in the current workspace. Demo and live projects are kept apart.</p><Link className="btn pri" href="/projects">See all projects</Link></div>; }
