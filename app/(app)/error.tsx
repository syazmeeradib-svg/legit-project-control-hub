"use client";
export default function AppError({ reset }: { reset: () => void }) { return <div className="card empty" role="alert"><h1>This page could not load</h1><p>The database did not answer. Saved records are not affected. If you were saving something, check that it is there before you enter it again.</p><button className="btn pri" onClick={reset}>Try again</button></div>; }
