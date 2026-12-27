import { initials } from "@/lib/domain";

// Our own block people: a square, bevelled timber-block head with drawn hair. Not a toy brand's figure, and never with a company logo on it.
type Look = { skin: string; hair: string; top: string; style: "short" | "side" | "long" | "bob" | "bun" | "curly" | "bald" | "hijab" | "helmet" | "cap"; glasses?: boolean; beard?: boolean };
const S = { a: "#f3d3b5", b: "#e2b48c", c: "#c98f63", d: "#9a6a45", e: "#6f4a30" }, H = { black: "#262322", brown: "#5b3a26", chest: "#8a5630", grey: "#9b9890" };
export const LOOKS: Record<string, Look> = {
  b01: { skin: S.b, hair: H.black, top: "#2f3a44", style: "short", glasses: true }, b02: { skin: S.a, hair: H.brown, top: "#ffffff", style: "long" }, b03: { skin: S.b, hair: "#b9a58c", top: "#4b5a4a", style: "hijab" }, b04: { skin: S.c, hair: "#e8e3d8", top: "#8a5630", style: "hijab" },
  b05: { skin: S.b, hair: "#3f4d5c", top: "#d9c29f", style: "hijab" }, b06: { skin: S.d, hair: H.black, top: "#ffffff", style: "side", beard: true }, b07: { skin: S.a, hair: H.black, top: "#5a6b52", style: "bun" }, b08: { skin: S.c, hair: H.black, top: "#c4633f", style: "curly" },
  b09: { skin: S.c, hair: "#ffc814", top: "#ff8a1f", style: "helmet" }, b10: { skin: S.a, hair: H.black, top: "#245f93", style: "side" }, b11: { skin: S.b, hair: "#d98f86", top: "#f2ece0", style: "hijab" }, b12: { skin: S.c, hair: "#2b2a28", top: "#ffc814", style: "cap" },
  b13: { skin: S.e, hair: H.black, top: "#e8e3d8", style: "short", beard: true }, b14: { skin: S.b, hair: H.chest, top: "#2b2a28", style: "bob", glasses: true }, b15: { skin: S.a, hair: H.grey, top: "#44433f", style: "bald", glasses: true, beard: true }, b16: { skin: S.d, hair: "#f3f1ea", top: "#ff8a1f", style: "helmet" },
};
const box = (x: number, y: number, w: number, h: number, r: number, fill: string) => <rect x={x} y={y} width={w} height={h} rx={r} fill={fill} />;
const Hair = ({ l }: { l: Look }) => {
  const c = l.hair, shade = "rgb(0 0 0 / .16)";
  switch (l.style) {
    case "short": return <path d="M13 18v-5a5 5 0 0 1 5-5h13a4 4 0 0 1 4 4v6l-3-4H17z" fill={c} />;
    case "side": return <path d="M13 19v-6a6 6 0 0 1 6-6h12a4 4 0 0 1 4 4v7h-2l-2-5-12 1-4 5z" fill={c} />;
    case "curly": return <g fill={c}>{[[15, 12], [19, 9], [24, 8], [29, 9], [33, 12], [14, 17], [34, 17]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="3.6" />)}</g>;
    case "bald": return <g fill={c}>{box(12, 17, 3, 6, 1, c)}{box(33, 17, 3, 6, 1, c)}</g>;
    case "bob": return <path d="M11.5 28V15a7 7 0 0 1 7-7h11a7 7 0 0 1 7 7v13h-4V17l-6-2-10 2v11z" fill={c} />;
    case "bun": return <g fill={c}><circle cx="24" cy="6.5" r="4" /><path d="M13 19v-5a6 6 0 0 1 6-6h10a6 6 0 0 1 6 6v5l-4-5H17z" /></g>;
    case "long": return <path d="M10.5 34V15a7 7 0 0 1 7-7h13a7 7 0 0 1 7 7v19h-5V17l-9-3-8 4v16z" fill={c} />;
    case "helmet": return <g><path d="M13 16a8 8 0 0 1 8-9h6a8 8 0 0 1 8 9z" fill={c} />{box(10.5, 14.5, 27, 3, 1.5, c)}{box(22.5, 5.5, 3, 9, 1, shade)}</g>;
    case "cap": return <g><path d="M13 16v-2a6 6 0 0 1 6-6h10a6 6 0 0 1 6 6v2z" fill={c} />{box(13, 14.5, 26, 2.5, 1.2, c)}</g>;
    default: return null;
  }
};
/** A person's picture: their own photo, the block they chose, or their initials. */
export function Person({ name, pic, size = 40, alt = false }: { name: string | null; pic?: string | null; size?: number; alt?: boolean }) {
  const l = pic ? LOOKS[pic] : undefined, label = name ?? "Unassigned";
  if (pic?.startsWith("photo:")) return <img className="person" src={`/api/people/${pic.slice(6)}`} width={size} height={size} alt={alt ? label : ""} loading="lazy" />;
  if (!l) return <span className="avatar s" style={{ width: size, height: size, fontSize: size * .36 }} title={label} aria-hidden={!alt} role={alt ? "img" : undefined} aria-label={alt ? label : undefined}>{name ? initials(name) : "–"}</span>;
  return <svg className="person" width={size} height={size} viewBox="0 0 48 48" role={alt ? "img" : undefined} aria-label={alt ? label : undefined} aria-hidden={alt ? undefined : true}>
    <rect width="48" height="48" rx="14" fill="var(--gold-soft)" />
    {l.style === "hijab" && <path d="M9 44V18a11 11 0 0 1 11-11h8a11 11 0 0 1 11 11v26z" fill={l.hair} />}{l.style === "long" && box(10.5, 14, 27, 22, 6, l.hair)}
    <path d="M7 48v-6a6 6 0 0 1 6-6h22a6 6 0 0 1 6 6v6z" fill={l.top} stroke="rgb(0 0 0 / .14)" strokeWidth=".6" />{box(20, 31, 8, 7, 1.5, l.skin)}<path d="M20 33.500h8v1.500l-8 1z" fill="rgb(0 0 0 / .14)" />
    {box(13.5, 11, 21, 22, 4, l.skin)}<path d="M31 11h-.5a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4h.5z" fill="rgb(0 0 0 / .1)" />
    {l.beard && <path d="M13.5 25.500h4l2 1.500h9l2-1.500h4V29a4 4 0 0 1-4 4h-13a4 4 0 0 1-4-4z" fill={l.style === "bald" ? l.hair : "#2b2624"} />}
    <Hair l={l} />{l.style === "hijab" && <path fillRule="evenodd" d="M9 40V18a11 11 0 0 1 11-11h8a11 11 0 0 1 11 11v22q-15 5-30 0zM15.5 18v8a5 5 0 0 0 5 5h7a5 5 0 0 0 5-5v-8a4 4 0 0 0-4-4h-9a4 4 0 0 0-4 4z" fill={l.hair} />}
    {box(19, 20.5, 2.2, 3, .8, "#262322")}{box(26.8, 20.5, 2.2, 3, .8, "#262322")}<path d="M21.5 28.200q2.5 1.6 5 0" stroke={l.beard ? "#f3d3b5" : "#262322"} strokeWidth="1.2" fill="none" strokeLinecap="round" />
    {l.glasses && <g fill="none" stroke="#262322" strokeWidth="1.1">{<rect x="16.7" y="18.8" width="6.6" height="6.2" rx="1.6" />}{<rect x="24.7" y="18.8" width="6.6" height="6.2" rx="1.6" />}<path d="M23.3 21h1.4" /></g>}
  </svg>;
}
