"use client";
import { useActionState } from "react";
import { login, type FormState } from "@/lib/actions";
import { STAGES } from "@/lib/domain";
import { Axo } from "./ui/axo";
import { ActionForm, Field, Marquee, Submit, useParallax } from "./ui/client";
export function LoginScreen({ company, product }: { company: string; product: string }) {
  const [s, act, busy] = useActionState<FormState, FormData>(login, null), ref = useParallax<HTMLDivElement>(false);
  return <main className="login dark"><div className="scene" ref={ref}><div className="grid" /><Axo spread={1} />
    <ActionForm action={act} pending={busy}><img src="/logo.png" alt={company} width={162} height={96} /><h1>{product}</h1>{s?.error && <p className="note" role="alert">{s.error}</p>}
      <Field label="Work email" name="email" type="email" autoComplete="username" /><Field label="Password" name="password" type="password" autoComplete="current-password" /><Submit className="btn gold" busy="Signing in">Sign in</Submit><p style={{ fontSize: ".8125rem", color: "#c4c1b8", textAlign: "center" }}>Internal use only. Ask your administrator for an account.</p></ActionForm></div>
    <Marquee label="Project stages" seconds={50}>{[...Object.values(STAGES), ...Object.values(STAGES)].map((x, i) => <li key={i}>{x}</li>)}</Marquee></main>;
}
