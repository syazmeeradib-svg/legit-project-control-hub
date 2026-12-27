const P = {
  bill: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6", sales: "M12 4h8v8l-8.5 8.5-8-8zM16 8h.01", home: "M4 11 12 4l8 7v9h-5v-6H9v6H4z", projects: "M4 20V8l8-4 8 4v12M4 20h16M9 20v-5h6v5M8 11h2m4 0h2", design: "M4 20 15 9m2-6 4 4-3 3-4-4zM4 20l1-5 3 3zM4 4h6M4 8h4",
  site: "M4 17h16M6 17v-2a6 6 0 0 1 12 0v2M10 9V6h4v3M3 20h18", box: "m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9", payment: "M3 6h18v12H3zM3 10h18M7 15h4",
  costs: "M6 3h12v18H6zM9 7h6M9 12h.5M14.5 12h.5M9 16.5h.5M14.5 16.5h.5", docs: "M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h5", handover: "M14 10a4 4 0 1 1-1.2-2.8M13 10h8v3M18 10v2M4 20h12", reports: "M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6", bell: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5", search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.5 4.5", menu: "M4 7h16M4 12h16M4 17h10", collapse: "M4 4h16v16H4zM9 4v16M15 10l-2 2 2 2",
  go: "M7 17 17 7M9 7h8v8", plus: "M12 5v14M5 12h14", clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2", alert: "M12 4 2.8 20h18.4zM12 10v4M12 17v.2", check: "m5 12.5 4.5 4.5L19 7.5", calendar: "M4 6h16v14H4zM4 10h16M8 3v5M16 3v5",
  camera: "M4 8h4l1.5-3h5L16 8h4v11H4zM12 16.5a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5z", pause: "M8 5v14M16 5v14", play: "M8 5l11 7-11 7z", close: "M6 6l12 12M18 6 6 18", tv: "M3 5h18v12H3zM8 21h8", logout: "M10 4H5v16h5M14 8l4 4-4 4M18 12H9", upload: "M12 16V5M7 10l5-5 5 5M4 20h16", list: "M9 6h11M9 12h11M9 18h11M4 6h.5M4 12h.5M4 18h.5", work: "M8 5H5v16h14V5h-3M8 3h8v4H8zM9 13l2 2 4-4", grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z", rail: "M3 7h5v10H3zM10 7h5v10h-5zM17 7h4v10h-4z",
} as const;
export type IconName = keyof typeof P;
export const Icon = ({ n, s = 20 }: { n: IconName; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>
);
