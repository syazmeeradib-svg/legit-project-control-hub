// Exploded axonometric of one unit, built from real geometry. Five layers, bottom to top, match LAYERS in lib/domain.ts:
// drawing sheet, floor finishes, walls, joinery, furnishing. A project card shows only the layers its progress has reached.
type V = [number, number, number];
const S = 22, C = Math.cos(Math.PI / 6) * S;
const pt = ([x, y, z]: V) => `${((x - y) * C).toFixed(1)} ${((x + y) * S / 2 - z * S).toFixed(1)}`;
const face = (vs: V[], fill: string, stroke = "#3a3733", w = .7) => ({ d: `M${vs.map(pt).join("L")}Z`, fill, stroke, w });
const seg = (a: V, b: V, stroke: string, w = .8) => ({ d: `M${pt(a)}L${pt(b)}`, fill: "none", stroke, w });
const box = (x: number, y: number, z: number, a: number, b: number, h: number, [top, front, side]: string[]) => [
  face([[x, y + b, z], [x + a, y + b, z], [x + a, y + b, z + h], [x, y + b, z + h]], front),
  face([[x + a, y, z], [x + a, y + b, z], [x + a, y + b, z + h], [x + a, y, z + h]], side),
  face([[x, y, z + h], [x + a, y, z + h], [x + a, y + b, z + h], [x, y + b, z + h]], top)];
const WALL = ["#fffdf8", "#ece5d7", "#dcd3c1"], WOOD = ["#b58e60", "#94704a", "#7a5a3a"], DARK = ["#55524c", "#3b3936", "#2b2a28"], SOFT = ["#d8d0bf", "#c3b9a4", "#aca18a"], GOLD = ["#f4df76", "#e3c64c", "#c9ab35"];
const G = "#9a7b1c", range = (n: number, step = 1, from = 0) => Array.from({ length: n }, (_, i) => from + i * step);

const layers = [
  [...box(0, 0, -.12, 10, 8, .12, ["#fffdf6", "#e9e2d2", "#d9d0bc"]),
    ...range(9, 1, 1).map((x) => seg([x, 0, 0], [x, 8, 0], "#e4d9b8", .5)), ...range(7, 1, 1).map((y) => seg([0, y, 0], [10, y, 0], "#e4d9b8", .5)),
    ...([[[.4, .4], [9.6, .4]], [[.4, .4], [.4, 7.6]], [[.4, 7.6], [9.6, 7.6]], [[9.6, .4], [9.6, 7.6]], [[6, .4], [6, 3.4]], [[6, 4.4], [6, 5]], [[6, 5], [9.6, 5]]] as [number, number][][]).map(([a, b]) => seg([...a, 0] as V, [...b, 0] as V, G, 1.7)),
    seg([.4, 8.7, 0], [9.6, 8.7, 0], G, .7), seg([.4, 8.5, 0], [.4, 8.9, 0], G, .7), seg([9.6, 8.5, 0], [9.6, 8.9, 0], G, .7), seg([6, 8.5, 0], [6, 8.9, 0], G, .7)],
  [...box(0, 0, 0, 10, 8, .14, ["#d9c29f", "#b99f78", "#a18861"]), ...range(15, .5, .5).map((y) => seg([0, y, .14], [6, y, .14], "#c2a87f", .5)), ...range(8).map((i) => seg([(i * 2.3) % 5 + .6, i, .14], [(i * 2.3) % 5 + .6, i + .5, .14], "#b3976c", .5)),
    face([[6, 0, .14], [10, 0, .14], [10, 5, .14], [6, 5, .14]], "#e9e4da"), ...range(4, .8, 6.8).map((x) => seg([x, 0, .14], [x, 5, .14], "#c9c1b1", .5)), ...range(6, .8, .8).map((y) => seg([6, y, .14], [10, y, .14], "#c9c1b1", .5))],
  [...box(0, 0, .14, 10, .22, 2.7, WALL), ...box(0, .22, .14, .22, 7.78, 2.7, WALL),
    face([[1.4, .22, 1], [4.6, .22, 1], [4.6, .22, 2.4], [1.4, .22, 2.4]], "#cfdde2"), seg([3, .22, 1], [3, .22, 2.4], "#3a3733"), face([[.22, 4.9, .14], [.22, 6.1, .14], [.22, 6.1, 2.2], [.22, 4.9, 2.2]], "#a8865c"),
    ...box(6, .22, .14, .18, 3.1, 2.7, WALL), ...box(6, 5, .14, 4, .18, 1, WALL)],
  [...box(6.3, .25, .14, 1, .9, 2.35, DARK), ...box(7.3, .25, .14, 2.6, .85, .95, WOOD), ...box(7.3, .25, 1.09, 2.6, .9, .07, ["#f4f1ea", "#d9d4c8", "#c7c1b3"]), ...box(7.3, .25, 1.75, 2.6, .5, .7, WOOD), ...box(.25, .9, .14, .55, 3.4, .55, WOOD), ...box(.25, 1.5, .95, .1, 2.1, 1.1, DARK), ...box(8, 2.4, .14, 1.5, .8, .95, GOLD)],
  [face([[1.5, 1.2, .16], [4.8, 1.2, .16], [4.8, 4.2, .16], [1.5, 4.2, .16]], "#efe9dc", "#c9bfa9"), ...box(2, 2.1, .16, .9, 1.4, .38, DARK), ...box(3.6, 1.3, .16, 1, 2.8, .48, SOFT), ...box(4.4, 1.3, .16, .3, 2.8, 1, SOFT),
    ...range(2, 1.3, 2.4).flatMap((x) => box(x, 5, .16, .55, .5, .85, GOLD)), ...box(2, 5.7, .72, 2.4, 1, .1, WOOD), ...box(2.1, 5.8, .16, .1, .1, .56, DARK), ...box(4.2, 6.5, .16, .1, .1, .56, DARK), ...box(2.1, 6.5, .16, .1, .1, .56, DARK), ...range(2, 1.3, 2.4).flatMap((x) => box(x, 6.95, .16, .55, .5, .85, GOLD)),
    ...box(7.3, 6, .16, 2.2, 1.6, .5, ["#fffdf8", "#dcd3c1", "#c9bfa9"]), ...box(9.2, 6, .16, .3, 1.6, 1, WOOD)],
];
export const layersFor = (progress: number | null) => Math.min(5, 1 + Math.floor((progress ?? 0) / 20));

export function Axo({ show = 5, spread = 0, hot = null, label }: { show?: number; spread?: number; hot?: number | null; label?: string }) {
  const top = -64 - 58 * 4 * spread;
  return (
    <svg className="axo" viewBox={`-160 ${top} 358 ${206 - top}`} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} data-hot={hot === null ? undefined : ""}
      style={{ aspectRatio: `358 / ${206 - top}`, ...(spread ? {} : { "--spread": 0 }) } as React.CSSProperties}>
      {layers.slice(0, show).map((shapes, i) => (
        <g key={i} className={`l${hot === i ? " hot" : ""}`} style={{ "--i": i } as React.CSSProperties}>
          {shapes.map((s, k) => <path key={k} d={s.d} fill={s.fill} stroke={s.stroke} strokeWidth={s.w} />)}
        </g>
      ))}
    </svg>
  );
}
