// 0014: private files, contractor steps, checklists, defects, handover and drawing revisions. Local database with demo data.
import assert from "node:assert/strict"; import { randomUUID } from "node:crypto"; import { after, before, test } from "node:test"; import postgres from "postgres";
process.loadEnvFile(".env.local"); const url = process.env.DATABASE_URL!; assert.match(url, /localhost/);
const sql = postgres(url, { max: 1, ssl: false, onnotice: () => {} }), who: Record<string, string> = {}, pid: Record<string, string> = {}; type Q = postgres.TransactionSql; class Undo extends Error {}
const be = (q: Q, id: string) => q`select set_config('app.employee_id', ${id}, true)`;
async function as(id: string, run: (q: Q) => Promise<unknown>) { try { await sql.begin(async (q) => { await be(q, id); await q`set local role id_cos_app`; await run(q); throw new Undo(); }); } catch (e) { if (!(e instanceof Undo)) throw e; } }
/** A refused statement ends a transaction, so each refusal gets its own savepoint. */
const no = (q: Q, run: (s: Q) => Promise<unknown>, msg: RegExp, code = "23514") => assert.rejects(q.savepoint(async (s) => { await run(s as unknown as Q); }), (e: unknown) => { const x = e as { code: string; message: string }; assert.equal(x.code, code, x.message); assert.match(x.message, msg); return true; });
before(async () => { for (const e of await sql`select split_part(split_part(email, '@', 1), '.', 2) as k, id from employees where is_demo`) who[e.k] = e.id; for (const r of ["admin", "designer", "viewer"]) { const [e] = await sql`insert into employees (full_name, email, role_code) values (${"S " + r}, ${`s.${r}@test.local`}, ${r}) on conflict (email) do update set role_code = excluded.role_code returning id`; who[r] = e.id; } for (const p of await sql`select project_code as c, id from projects where is_demo`) pid[p.c.slice(-3)] = p.id; });
after(() => sql.end());
const pdf = Buffer.from("%PDF-1.4 test"), book = (q: Q, by: string, x: Record<string, unknown> = {}, size = pdf.length) => { const id = randomUUID(); return q`insert into project_documents ${q({ id, project_id: pid["001"], folder: "site_reports", title: "Test file", file_name: "t.pdf", mime_type: "application/pdf", byte_size: size, storage_provider: "database", storage_ref: "x", uploaded_by: by, ...x })}`.then(() => id); };
const photo = async (q: Q, by: string, defect: string, phase: string, project = "001") => { const id = await book(q, by, { defect_id: defect, phase, mime_type: "image/jpeg", project_id: pid[project] }); await q`select app.put_part(${id}, 1, ${pdf})`; return id; };
const step = async (q: Q, p: string, trade: string, s: string) => (await q`select d.* from contractor_dates d join site_contractors c on c.id = d.contractor_id where c.project_id = ${pid[p]} and c.trade = ${trade} and d.step = ${s}`)[0];
const defect = async (q: Q, by: string, x: Record<string, unknown> = {}) => (await q`insert into defects ${q({ project_id: pid["001"], title: "Test defect", raised_by: by, ...x })} returning *`)[0];

test("a contractor gets the seven steps, and they finish in order", () => as(who.hana, async (q) => {
  const [c] = await q`insert into site_contractors (project_id, is_demo, trade, created_by) values (${pid["001"]}, true, 'Flooring', ${who.hana}) returning id`; const rows = await q`select * from contractor_dates where contractor_id = ${c.id} order by sort`;
  assert.deepEqual(rows.map((r) => r.step), ["site_walk", "measurement", "fabrication", "delivery", "installation", "inspection", "handover"]);
  await no(q, (s) => s`update contractor_dates set done_on = app.today(), done_by = ${who.hana} where id = ${rows[1].id}`, /Finish site walk first/); await no(q, (s) => s`update contractor_dates set done_on = app.today() + 1, done_by = ${who.hana} where id = ${rows[0].id}`, /future/);
  await q`update contractor_dates set in_scope = false where id = ${rows[0].id}`; const [d] = await q`update contractor_dates set done_on = app.today(), done_by = ${who.ravi} where id = ${rows[1].id} returning done_by`; assert.equal(d.done_by, who.hana, "whoever ticks it is recorded");
  await no(q, (s) => s`delete from site_contractors where id = ${c.id}`, /record stays/); await no(q, (s) => s`insert into site_contractors (project_id, is_demo, trade, created_by) values (${pid["001"]}, true, ' flooring ', ${who.hana})`, /./, "23505");
}));
test("undoing a step starts from the last one, and a finished project keeps its schedule", async () => {
  await as(who.ravi, async (q) => { const a = await step(q, "002", "Electrical", "installation"); await no(q, (s) => s`update contractor_dates set done_on = null, done_by = null where id = ${a.id}`, /inspection is finished/); });
  await as(who.ravi, (q) => no(q, (s) => s`insert into site_contractors (project_id, is_demo, trade, created_by) values (${pid["009"]}, true, 'Flooring', ${who.ravi})`, /./));
});
test("people without edit rights read the site but change nothing", async () => {
  await as(who.viewer, async (q) => { assert.ok((await q`select 1 from defects`).length); assert.equal((await q`update defects set title = 'Changed' returning id`).length, 0); await no(q, (s) => defect(s, who.viewer), /./, "42501"); const [d] = await q`select id from defects where status = 'fixed'`; await no(q, (s) => s`select app.move_defect(${d.id}, 'open', 'no')`, /permission/, "42501"); });
  await as("", async (q) => { for (const t of ["defects", "site_contractors", "contractor_dates", "site_checks", "handovers", "file_parts", "project_documents"]) assert.equal((await q`select 1 from ${q(t)}`).length, 0, t); });
});
test("a defect status moves only through its own steps, and closing needs a photo after the fix", () => as(who.mei, async (q) => {
  const d = await defect(q, who.hana); assert.equal(d.raised_by, who.mei); assert.equal(d.status, "open"); await no(q, (s) => s`update defects set status = 'closed' where id = ${d.id}`, /./, "42501");
  await no(q, (s) => s`select app.move_defect(${d.id}, 'closed', '')`, /already changed/); await photo(q, who.mei, d.id, "before"); await q`select app.move_defect(${d.id}, 'fixed', '')`; await no(q, (s) => s`select app.move_defect(${d.id}, 'closed', '')`, /photo taken after/);
  await be(q, who.hana); const pic = await photo(q, who.hana, d.id, "after"); await no(q, (s) => s`select app.move_defect(${d.id}, 'open', '')`, /still wrong/); await q`select app.move_defect(${d.id}, 'closed', '')`;
  const [x] = await q`select * from defects where id = ${d.id}`; assert.deepEqual([x.status, x.fixed_by, x.closed_by], ["closed", who.mei, who.hana]); await no(q, (s) => s`select app.remove_file(${pic})`, /proof/); await no(q, (s) => s`update defects set title = 'New title' where id = ${d.id}`, /closed/); await no(q, (s) => photo(s, who.hana, d.id, "after"), /closed/);
}));
test("an open defect stops the contractor from handing over", () => as(who.ravi, async (q) => {
  const h = await step(q, "002", "Electrical", "handover"); await no(q, (s) => s`update contractor_dates set done_on = app.today(), done_by = ${who.ravi} where id = ${h.id}`, /still open/);
  const [d] = await q`select d.id from defects d join site_contractors c on c.id = d.contractor_id where c.trade = 'Electrical' and d.project_id = ${pid["002"]}`; await q`select app.move_defect(${d.id}, 'cancelled', 'It is a loose sticker')`; assert.equal((await q`update contractor_dates set done_on = app.today(), done_by = ${who.ravi} where id = ${h.id} returning id`).length, 1);
  await no(q, (s) => s`select app.move_defect(${d.id}, 'open', 'It is loose')`, /handed over/);
}));
test("a defect can still be recorded after the project is finished", () => as(who.ravi, async (q) => { const d = await defect(q, who.ravi, { project_id: pid["009"] }); assert.equal(d.no, 2); }));
test("a handover needs a finished checklist and no major defect; minor ones are counted", () => as(who.ravi, async (q) => {
  const sign = (s: Q) => s`select app.sign_handover(${pid["005"]}, app.today(), 'Puan Salmah', null)`; await no(q, sign, /1 major defect/);
  await q`select app.move_defect(id, 'cancelled', 'Old stain, dry') from defects where project_id = ${pid["005"]} and major`; await no(q, sign, /check\(s\) are still open/); await q`update site_checks set state = 'ready' where project_id = ${pid["005"]} and list = 'handover' and state = 'open'`;
  await sign(q); const [h] = await q`select * from handovers where project_id = ${pid["005"]}`; assert.deepEqual([h.received_by, h.signed_by, h.minor_open], ["Puan Salmah", who.ravi, 2]);
  await no(q, (s) => s`update handovers set note = 'x' where project_id = ${pid["005"]}`, /signed/); await no(q, (s) => s`update site_checks set state = 'open' where project_id = ${pid["005"]} and list = 'handover'`, /signed/); await no(q, (s) => s`update handovers set signed_on = null where project_id = ${pid["005"]}`, /./, "42501");
  await no(q, (s) => s`select app.reopen_handover(${pid["005"]}, '')`, /reason/); await q`select app.reopen_handover(${pid["005"]}, 'Wrong date')`; assert.equal((await q`select signed_on from handovers where project_id = ${pid["005"]}`)[0].signed_on, null);
}));
test("a file is ready only when every part is here, and the same part twice does no harm", () => as(who.mei, async (q) => {
  const big = Buffer.alloc(524288 + 10, 1), id = await book(q, who.mei, {}, big.length), part = (n: number, b: Buffer) => q`select app.put_part(${id}, ${n}, ${b}) as r`.then((r) => r[0].r);
  assert.equal((await q`select parts from project_documents where id = ${id}`)[0].parts, 2); assert.equal(await part(1, big.subarray(0, 524288)), false); assert.equal(await part(1, big.subarray(0, 524288)), false); await no(q, (s) => s`select app.put_part(${id}, 2, ${big.subarray(0, 5)})`, /not complete/); await no(q, (s) => s`select app.put_part(${id}, 3, ${big.subarray(0, 5)})`, /does not fit/);
  assert.equal(await part(2, big.subarray(524288)), true); await be(q, who.farah); await no(q, (s) => s`select app.put_part(${id}, 2, ${big.subarray(0, 5)})`, /no longer exists/); await no(q, (s) => s`select app.remove_file(${id})`, /Only the person/, "42501"); await no(q, (s) => s`insert into file_parts values (${id}, 9, ${pdf})`, /./, "42501");
  await be(q, who.mei); await q`select app.remove_file(${id})`; assert.equal((await q`select 1 from file_parts where file_id = ${id}`).length, 0); assert.ok((await q`select removed_by from project_documents where id = ${id}`)[0].removed_by);
}));
test("size, type and total space have limits", () => as(who.mei, async (q) => {
  await no(q, (s) => book(s, who.mei, {}, 10485761), /10 MB/); await no(q, (s) => book(s, who.mei, { mime_type: "text/html" }), /photo, a PDF/); const [d] = await q`select id from defects where project_id = ${pid["002"]} limit 1`; await no(q, (s) => book(s, who.mei, { defect_id: d.id, phase: "before", project_id: pid["002"] }), /Use a photo/); await no(q, (s) => book(s, who.mei, { defect_id: d.id, phase: "before", mime_type: "image/png" }), /./, "23503");
  for (let i = 0; i < 29; i++) await book(q, who.mei, {}, 10485760); await no(q, (s) => (async () => { await book(s, who.mei, {}, 10485760); })(), /storage is full/);
}));
test("contract and price files stay with those who may see costs, and with whoever added them", () => as(who.mei, async (q) => {
  const id = await book(q, who.mei, { folder: "quotation_contract" }); await q`select app.put_part(${id}, 1, ${pdf})`; const sees = async (k: string) => { await be(q, who[k]); return [(await q`select 1 from project_documents where id = ${id}`).length, (await q`select 1 from file_parts where file_id = ${id}`).length]; };
  assert.deepEqual([await sees("mei"), await sees("farah"), await sees("siti")], [[1, 1], [0, 0], [1, 1]]);
}));
test("a drawing is checked by someone else, then the client answers, and old revisions stay", () => as(who.mei, async (q) => {
  const [d] = await q`select d.id, d.current_revision n from design_deliverables d join design_projects g on g.id = d.design_project_id where g.project_id = ${pid["003"]} and d.drawing_no = 'V-01'`, r1 = randomUUID(), r2 = randomUUID(), send = (s: Q, r: string, notes = "") => s`select app.submit_drawing(${r}, ${d.id}, null, 'https://drive.google.com/x', ${notes})`;
  await send(q, r1); await send(q, r1); assert.equal((await q`select current_revision n from design_deliverables where id = ${d.id}`)[0].n, 1, "sent twice is one revision"); await no(q, (s) => send(s, r2), /still being checked/); await no(q, (s) => s`select app.review_drawing(${r1}, true, '')`, /./, "42501");
  await be(q, who.hana); await no(q, (s) => s`select app.client_answer(${r1}, true, 'Karya', app.today(), '')`, /not waiting/); await q`select app.review_drawing(${r1}, true, '')`; await no(q, (s) => s`select app.client_answer(${r1}, false, 'Karya', app.today(), '')`, /client wants changed/); await q`select app.client_answer(${r1}, false, 'Karya', app.today(), 'Lower the counter')`;
  await no(q, (s) => s`select app.client_answer(${r1}, true, 'Karya', app.today(), '')`, /not waiting/); await be(q, who.mei); await send(q, r2, "Counter lowered"); assert.deepEqual((await q`select revision_no, client_answer from design_revisions where deliverable_id = ${d.id} order by 1`).map((r) => [r.revision_no, r.client_answer]), [[1, "changes"], [2, null]]);
  assert.ok((await q`select 1`).length);
}));
test("nobody checks a drawing they uploaded, and the Boss step comes after the design check", () => as(who.hana, async (q) => {
  const [d] = await q`select d.id from design_deliverables d join design_projects g on g.id = d.design_project_id where g.project_id = ${pid["003"]} and d.drawing_no = 'V-01'`, r = randomUUID(); await q`select app.submit_drawing(${r}, ${d.id}, null, 'https://drive.google.com/x', '')`; await no(q, (s) => s`select app.review_drawing(${r}, true, '')`, /own submission/, "42501");
  const [b] = await q`select r.id from design_revisions r where r.status = 'pending_management'`; await no(q, (s) => s`select app.review_drawing(${b.id}, true, '')`, /permission/, "42501"); await be(q, who.razak); await q`select app.review_drawing(${b.id}, true, '')`; assert.equal((await q`select status from design_revisions where id = ${b.id}`)[0].status, "approved");
}));
test("a drawing file must be uploaded to the same project's drawings folder first", () => as(who.mei, async (q) => {
  const [d] = await q`select d.id from design_deliverables d join design_projects g on g.id = d.design_project_id where g.project_id = ${pid["003"]} and d.drawing_no = 'V-01'`, f = await book(q, who.mei, { folder: "design_drawings" }); await q`select app.put_part(${f}, 1, ${pdf})`; await no(q, (s) => s`select app.submit_drawing(${randomUUID()}, ${d.id}, ${f}, null, '')`, /not finished uploading/);
  const g = await book(q, who.mei, { folder: "design_drawings", project_id: pid["003"] }); await q`select app.put_part(${g}, 1, ${pdf})`; await q`select app.submit_drawing(${randomUUID()}, ${d.id}, ${g}, null, '')`; await no(q, (s) => s`select app.remove_file(${g})`, /drawing revision/);
}));
test("a demo person cannot write on a live project", async () => {
  await sql.begin(async (q) => { const [c] = await q`insert into clients (client_code, name) values ('CL-T1', 'Live client') returning id`; await be(q, who.admin); const [p] = await q`insert into projects (project_code, name, client_id, category, site_location, region, created_by) values ('LEGIT-9999-001', 'Live house', ${c.id}, 'residential', 'Kajang', 'klang_valley', ${who.admin}) returning id`; await be(q, who.mei); await q`set local role id_cos_app`;
    await no(q, (s) => s`select app.start_checks(${p.id}, 'start')`, /permission/, "42501"); await no(q, (s) => book(s, who.mei, { project_id: p.id }), /permission/, "42501"); await no(q, (s) => defect(s, who.mei, { project_id: p.id }), /./, "42501"); await no(q, (s) => s`insert into site_contractors (project_id, is_demo, trade, created_by) values (${p.id}, false, 'Flooring', ${who.mei})`, /./, "42501"); throw new Undo(); }).catch((e) => { if (!(e instanceof Undo)) throw e; });
});
test("late steps and defects reach the project manager once", () => as(who.ravi, async (q) => {
  await q`select app.refresh_my_notifications()`; await q`select app.refresh_my_notifications()`; const n = await q`select kind, title from notifications where closed_at is null`; assert.equal(n.filter((x) => x.kind === "site_overdue").length, 1, JSON.stringify(n)); assert.ok(n.some((x) => x.kind === "defect_overdue"));
}));
