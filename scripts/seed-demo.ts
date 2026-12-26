// DEMO DATA. Fictional people, clients and projects, all flagged is_demo and coded DEMO-nnn.
// Dates are relative to today so the dashboard always shows a believable mix.
import { sql } from "./env.ts";

const [{ n }] = await sql`select count(*)::int n from projects where is_demo`;
if (n) { console.log("Demo data already present."); await sql.end(); process.exit(0); }
const [{ t0 }] = await sql`select app.today()::text t0`;
const d = (offset: number | null) => offset === null ? null : new Date(Date.parse(t0) + offset * 86400000).toISOString().slice(0, 10);

const people: Record<string, [string, string, string]> = {
  hana: ["Hana Iskandar (Demo)", "project_manager", "Project Manager"], ravi: ["Ravi Menon (Demo)", "project_manager", "Project Manager"],
  mei: ["Mei Ling Tan (Demo)", "designer", "Senior Designer"], danial: ["Danial Rosli (Demo)", "designer", "Interior Designer"],
  farah: ["Farah Nabila (Demo)", "designer", "Interior Designer"], zul: ["Zulkifli Omar (Demo)", "project_manager", "Site Supervisor"],
  aina: ["Aina Sofea (Demo)", "client_contact", "Purchasing"],
};
type M = [title: string, weight: number, start: number, due: number, done: number | null];
type T = [title: string, category: string, who: string, due: number, status: string, priority: string, milestone: number | null];
type P = { name: string; client: string; loc: string; region: string; cat: string; type: string; stage: string; status?: string; pm: string; value: number; sqft: number; start: number; target: number; doneOn?: number; ms: M[]; tasks: T[]; paid: number[]; payDue: number[]; design?: [title: string, due: number, status: string][]; locked?: boolean; moved?: [milestone: number, days: number, cause: string, note: string]; change?: [title: string, state: string, amount: number]; hold?: string };

const P: P[] = [
  { name: "Bukit Seraya Bungalow", client: "Keluarga Rahman", loc: "Bukit Seraya, Shah Alam", region: "klang_valley", cat: "residential", type: "3-storey bungalow", stage: "construction", pm: "hana", value: 485000, sqft: 3850, start: -96, target: 58,
    ms: [["Design approval", 20, -96, -60, -58], ["Wet works and hacking", 20, -56, -22, -20], ["M&E first fix", 20, -20, 6, null], ["Carpentry installation", 25, 8, 40, null], ["Finishing and handover", 15, 42, 58, null]],
    tasks: [["Close ceiling after BOMBA sprinkler check", "task", "zul", 4, "in_progress", "high", 2], ["Conduit route for KNX panel", "task", "zul", -6, "completed", "normal", 2], ["DB relocation inspection", "task", "zul", -2, "completed", "normal", 2], ["Hairline crack at master bath wall", "site_issue", "zul", 2, "in_progress", "urgent", null], ["Confirm quartz slab lot number", "procurement", "aina", 5, "in_progress", "high", 3]],
    paid: [194000, 0, 0, 0], payDue: [-90, 7, 40, 58], design: [["Kitchen detail drawing", 3, "in_progress"], ["Wardrobe shop drawing", 9, "in_progress"]], locked: true, moved: [2, 9, "building_management", "Management office approved the sprinkler shutdown late"], change: ["Add two power points at pantry", "approved", 1650] },
  { name: "Residensi Lumina 18-06", client: "Cik Wong", loc: "Cyberjaya", region: "klang_valley", cat: "condominium", type: "Condominium, 1,180 sqft", stage: "installation", pm: "ravi", value: 88500, sqft: 1180, start: -74, target: -5,
    ms: [["Design approval", 25, -74, -52, -50], ["Fabrication", 30, -48, -20, -14], ["Installation on site", 30, -12, -7, null], ["Handover", 15, -6, -5, null]],
    tasks: [["Install TV cabinet and fluted panel", "task", "zul", -7, "completed", "high", 2], ["Replace scratched wardrobe door", "site_issue", "zul", -3, "in_progress", "high", 2], ["Soft-close hinges, missing 6 pcs", "procurement", "aina", -4, "in_progress", "urgent", 2]],
    paid: [35400, 26550, 0, 0], payDue: [-70, -14, -5, 6], locked: true, moved: [2, 5, "material", "Hinges short by 6 pcs"] },
  { name: "Menara Karya Level 9", client: "Karya Digital Sdn Bhd", loc: "Bangsar South, Kuala Lumpur", region: "klang_valley", cat: "commercial", type: "Office fit-out", stage: "design_approval", pm: "hana", value: 620000, sqft: 5200, start: -32, target: 104,
    ms: [["Concept and space plan", 15, -32, -12, -11], ["Working drawings", 20, -10, 12, null], ["Authority submission", 15, 14, 36, null], ["Fit-out works", 35, 38, 92, null], ["Testing and handover", 15, 93, 104, null]],
    tasks: [["RCP and lighting layout, revision B", "design", "mei", 1, "in_progress", "high", 1], ["Client sign-off on workstation layout", "client_approval", "hana", -1, "on_hold", "high", 1], ["Acoustic panel sample to client", "procurement", "aina", 8, "not_started", "normal", null], ["Furniture arrangement plan", "design", "mei", -4, "completed", "normal", 1]],
    paid: [248000, 0, 0, 0], payDue: [-28, 38, 92, 104], design: [["Reflected ceiling plan", 1, "in_progress"], ["Reception 3D render", 6, "in_progress"], ["Pantry detail", 14, "not_started"]], change: ["Extra meeting room partition", "priced", 8400] },
  { name: "Sutera Atelier Boutique", client: "Sutera Atelier", loc: "Johor Bahru", region: "southern", cat: "retail", type: "Retail shoplot", stage: "procurement", pm: "ravi", value: 146000, sqft: 1420, start: -41, target: 27,
    ms: [["Design approval", 25, -41, -21, -19], ["Material procurement", 25, -18, -2, null], ["Shopfront and carpentry", 35, 0, 21, null], ["Handover", 15, 22, 27, null]],
    tasks: [["Order brass garment rails", "procurement", "aina", -8, "completed", "high", 1], ["Terrazzo tile delivery from supplier", "procurement", "aina", 3, "in_progress", "urgent", 1], ["Shopfront glass measurement", "task", "zul", 2, "in_progress", "normal", 2]],
    paid: [58400, 20000, 0, 0], payDue: [-38, 4, 21, 27] },
  { name: "Taman Melur Refurbishment", client: "Puan Salmah", loc: "Kajang", region: "klang_valley", cat: "refurbishment", type: "2-storey terrace", stage: "rectification", pm: "ravi", value: 72000, sqft: 1650, start: -88, target: 6,
    ms: [["Design approval", 20, -88, -72, -72], ["Renovation works", 50, -70, -18, -16], ["Defect rectification", 20, -14, 3, null], ["Handover", 10, 4, 6, null]],
    tasks: [["Touch up PU paint at pantry", "site_issue", "zul", 1, "in_progress", "normal", 2], ["Regrout guest bath", "site_issue", "zul", -1, "completed", "normal", 2], ["Handover file and warranty cards", "task", "hana", 5, "not_started", "normal", 3]],
    paid: [28800, 21600, 18000, 0], payDue: [-85, -30, -4, 6] },
  { name: "Damai Heights Semi-D", client: "Encik Lim", loc: "Semenyih", region: "klang_valley", cat: "residential", type: "2-storey semi-D", stage: "design_development", pm: "hana", value: 215000, sqft: 2780, start: -12, target: 122,
    ms: [["Concept and moodboard", 10, -12, 2, null], ["Working drawings", 20, 3, 28, null], ["Site works", 40, 30, 88, null], ["Installation", 20, 89, 114, null], ["Handover", 10, 115, 122, null]],
    tasks: [["Moodboard, Japandi with dark timber", "design", "danial", -2, "completed", "normal", 0], ["Floor plan option A and B", "design", "danial", 1, "in_progress", "high", 0], ["Site measurement check", "task", "zul", -7, "completed", "normal", 0]],
    paid: [86000, 0, 0, 0], payDue: [-10, 30, 88, 122], design: [["Floor plan options", 1, "in_progress"], ["Living room 3D model", 12, "not_started"]] },
  { name: "Seri Cempaka Kitchen", client: "Keluarga Aziz", loc: "Putrajaya", region: "klang_valley", cat: "refurbishment", type: "Kitchen and dining", stage: "site_preparation", pm: "ravi", value: 54000, sqft: 420, start: -19, target: 33,
    ms: [["Design approval", 25, -19, -5, -5], ["Hacking and wet works", 30, -3, 11, null], ["Cabinet installation", 35, 14, 28, null], ["Handover", 10, 29, 33, null]],
    tasks: [["Hack existing worktop", "task", "zul", -1, "completed", "normal", 1], ["Waterproofing test 24 hours", "task", "zul", 6, "not_started", "high", 1], ["Sink model approval", "client_approval", "farah", 3, "on_hold", "normal", 2]],
    paid: [21600, 0, 0, 0], payDue: [-16, 13, 28, 33] },
  { name: "Harbour View Studio", client: "Encik Prakash", loc: "Iskandar Puteri", region: "southern", cat: "condominium", type: "Studio, 640 sqft", stage: "planning", status: "on_hold", pm: "hana", value: 41600, sqft: 640, start: 10, target: 80,
    ms: [["Design approval", 30, 10, 30, null], ["Works", 55, 31, 74, null], ["Handover", 15, 75, 80, null]], tasks: [["Waiting for vacant possession letter", "client_approval", "farah", 12, "on_hold", "normal", null]], paid: [0, 0, 0, 0], payDue: [10, 31, 74, 80], hold: "client" },
  { name: "Persiaran Kenanga Condo", client: "Cik Nurul", loc: "Bangi", region: "klang_valley", cat: "condominium", type: "Condominium, 960 sqft", stage: "handover", status: "completed", pm: "ravi", value: 68000, sqft: 960, start: -140, target: -24, doneOn: -26,
    ms: [["Design approval", 25, -140, -118, -119], ["Works", 60, -116, -34, -33], ["Handover", 15, -33, -24, -26]], tasks: [], paid: [27200, 20400, 17000, 3400], payDue: [-136, -60, -34, -24] },
];
const PAY: [string, number][] = [["40% deposit", 0.4], ["30% before installation", 0.3], ["25% substantial completion", 0.25], ["5% final balance", 0.05]];

await sql.begin(async (q) => {
  const id: Record<string, string> = {};
  for (const [k, [name, role, title]] of Object.entries(people)) {
    const [r] = await q`insert into employees (full_name, email, role_code, job_title, is_demo) values (${name}, ${`demo.${k}@demo.invalid`}, ${role}, ${title}, true) returning id`;
    id[k] = r.id;
  }
  await q`select set_config('app.employee_id', ${id.hana}, true)`;
  let i = 0;
  for (const p of P) {
    const code = `DEMO-${String(++i).padStart(3, "0")}`;
    const [c] = await q`insert into clients (client_code, name, is_demo) values (${`DEMO-C${i}`}, ${`${p.client} (Demo)`}, true) returning id`;
    const [pr] = await q`insert into projects (project_code, client_id, name, site_location, region, property_type, built_up_sqft, status, stage, category, contract_value, kickoff_date, target_date, completed_on, project_manager_id, created_by, is_demo, hold_cause, hold_note, scope_summary)
      values (${code}, ${c.id}, ${p.name}, ${p.loc}, ${p.region}, ${p.type}, ${p.sqft}, ${p.status ?? "active"}, ${p.stage}, ${p.cat}, ${p.value}, ${d(p.start)}, ${d(p.target)}, ${d(p.doneOn ?? null)}, ${id[p.pm]}, ${id.hana}, true, ${p.hold ?? null}, ${p.hold ? "Vacant possession letter" : null}, 'DEMO DATA. Fictional project for interface testing.') returning id`;
    for (const who of new Set([p.pm, ...p.tasks.map((t) => t[2])]))
      await q`insert into project_members (project_id, employee_id, responsibility, added_by) values (${pr.id}, ${id[who]}, ${people[who][2]}, ${id.hana})`;
    const ms: string[] = [];
    for (const [k, [title, weight, start, due, done]] of p.ms.entries()) {
      const [m] = await q`insert into project_milestones (project_id, title, sort, weight, start_date, due_date, completed_on, verified_by, created_by)
        values (${pr.id}, ${title}, ${k}, ${weight}, ${d(start)}, ${d(p.moved?.[0] === k ? due - p.moved[1] : due)}, ${d(done)}, ${done === null ? null : id[p.pm]}, ${id.hana}) returning id`;
      ms.push(m.id);
    }
    for (const [k, [title, share]] of PAY.entries()) {
      const [m] = await q`insert into project_milestones (project_id, kind, title, sort, due_date, amount_due, amount_received, created_by)
        values (${pr.id}, 'payment', ${title}, ${k}, ${d(p.payDue[k])}, ${(p.value * share).toFixed(2)}, 0, ${id.hana}) returning id`;
      if (p.paid[k]) await q`insert into payment_receipts (id, project_id, milestone_id, amount, received_on, method, reference, recorded_by)
        values (gen_random_uuid(), ${pr.id}, ${m.id}, ${p.paid[k]}, ${d(Math.min(p.payDue[k] + 1, 0))}, 'bank_transfer', ${`DEMO-${i}${k}`}, ${id.hana})`;
    }
    if (p.locked) await q`update projects set programme_locked_at = now(), programme_locked_by = ${id.hana} where id = ${pr.id}`;
    if (p.moved) {
      const [k, , cause, note] = p.moved;
      await q`select set_config('app.delay_cause', ${cause}, true), set_config('app.delay_note', ${note}, true)`;
      await q`update project_milestones set due_date = ${d(p.ms[k][3])} where id = ${ms[k]}`;
    }
    for (const [title, cat, who, due, status, pri, m] of p.tasks)
      await q`insert into project_tasks (project_id, milestone_id, category, title, assignee_id, due_date, priority, status, completed_at, created_by)
        values (${pr.id}, ${m === null ? null : ms[m]}, ${cat}, ${title}, ${id[who]}, ${d(due)}, ${pri}, ${status}, ${status === "completed" ? new Date(Date.parse(t0) + due * 86400000) : null}, ${id.hana})`;
    for (const [title, due, status] of p.design ?? [])
      await q`insert into project_tasks (project_id, category, title, assignee_id, due_date, status, created_by) values (${pr.id}, 'design', ${title}, ${id.danial}, ${d(due)}, ${status}, ${id.hana})`;
    if (p.change) {
      const [title, state, amount] = p.change, ok = state === "approved";
      const [t] = await q`insert into project_tasks (project_id, category, title, assignee_id, due_date, created_by, change_state, change_amount, approved_by_client, approved_on, approval_evidence)
        values (${pr.id}, 'change_request', ${title}, ${id[p.pm]}, ${d(5)}, ${id.hana}, ${state}, ${amount}, ${ok ? p.client : null}, ${ok ? d(-2) : null}, ${ok ? "WhatsApp message from the client" : null}) returning id`;
      if (ok) await q`insert into project_milestones (project_id, kind, title, sort, due_date, amount_due, amount_received, change_id, created_by) values (${pr.id}, 'payment', ${`Change: ${title}`}, 100, ${d(14)}, ${amount}, 0, ${t.id}, ${id.hana})`;
    }
  }
  const log: [string, string, string, string, number][] = [
    ["DEMO-001", "zul", "site.report", "submitted a site report: M&E first fix 70% on Level 2", 0.6], ["DEMO-003", "mei", "design.upload", "uploaded revised drawings: RCP revision B", 2.2],
    ["DEMO-004", "aina", "procurement.update", "updated delivery status: terrazzo tile leaves warehouse this week", 5], ["DEMO-005", "zul", "site.resolved", "marked a defect resolved: guest bath regrouted", 20],
    ["DEMO-005", "ravi", "payment.received", "recorded a client payment: RM18,000", 27], ["DEMO-007", "zul", "task.completed", "completed a task: hack existing worktop", 30],
    ["DEMO-006", "danial", "design.upload", "completed the moodboard: Japandi with dark timber", 49]];
  for (const [code, who, action, summary, hours] of log)
    await q`insert into activity_log (module, project_id, actor_id, action, summary, created_at) select 'core.projects', id, ${id[who]}, ${action}, ${summary}, now() - make_interval(mins => ${Math.round(hours * 60)}) from projects where project_code = ${code}`;
});
console.log(`Seeded ${P.length} demo projects.`);
await sql.end();
