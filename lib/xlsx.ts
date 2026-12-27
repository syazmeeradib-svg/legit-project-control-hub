// A real Excel file without a library: a zip of a few XML files. Numbers stay numbers and dates stay dates, so a total or a filter works at once.
export type Sheet = { name: string; rows: Record<string, unknown>[] };

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** Stored, not compressed: the files are small and this costs the server almost nothing. */
export function zip(files: [name: string, text: string][]): Uint8Array {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], index: Uint8Array[] = []; let at = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name), d = enc.encode(text), crc = crc32(d), head = new DataView(new ArrayBuffer(30)), dir = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x800, true); head.setUint16(12, 0x21, true); head.setUint32(14, crc, true); head.setUint32(18, d.length, true); head.setUint32(22, d.length, true); head.setUint16(26, n.length, true);
    dir.setUint32(0, 0x02014b50, true); dir.setUint16(4, 20, true); dir.setUint16(6, 20, true); dir.setUint16(8, 0x800, true); dir.setUint16(14, 0x21, true); dir.setUint32(16, crc, true); dir.setUint32(20, d.length, true); dir.setUint32(24, d.length, true); dir.setUint16(28, n.length, true); dir.setUint32(42, at, true);
    parts.push(new Uint8Array(head.buffer), n, d); index.push(new Uint8Array(dir.buffer), n); at += 30 + n.length + d.length;
  }
  const size = index.reduce((a, b) => a + b.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22); let o = 0; for (const p of [...parts, ...index, new Uint8Array(end.buffer)]) { out.set(p, o); o += p.length; } return out;
}

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export const heading = (k: string) => { const s = k.replaceAll("_", " ").replace(/\bpct\b/, "%").replace(/\bsst\b/g, "SST").replace(/\bpo\b/g, "PO").replace(/\bno\b/, "no."); return s[0].toUpperCase() + s.slice(1); };
const col = (i: number): string => (i > 25 ? col(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
const serial = (d: string) => (Date.parse(d.length > 10 ? `${d.replace(" ", "T")}Z` : d) - Date.UTC(1899, 11, 30)) / 864e5;
/** Codes and references stay text even when they look like a number. */
const isCode = (k: string) => /(_no|number|reference|phone|quotation|title|name|description|note|notes|reason)$/.test(k);
/** Columns that hold one of the fixed words of the database, such as bank_transfer. */
const WORDS = /^(region|category|status|stage|kind|method|priority|waiting_for|change_state)$/;
/** Styles: 1 heading, 2 money, 3 date, 4 date and time, 5 wrapped text. */
export function cell(ref: string, key: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "boolean") return `<c r="${ref}" t="inlineStr"><is><t>${v ? "Yes" : "No"}</t></is></c>`;
  if (typeof v === "number") return Number.isFinite(v) ? `<c r="${ref}"><v>${v}</v></c>` : "";
  const s = String(v);
  if (!isCode(key)) {
    if (/^-?\d{1,15}\.\d{1,6}$/.test(s)) return `<c r="${ref}" s="2"><v>${s}</v></c>`; // Postgres sends numeric as text
    if (/^\d{4}-\d{2}-\d{2}$/.test(s) && serial(s) > 0) return `<c r="${ref}" s="3"><v>${serial(s)}</v></c>`;
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) return `<c r="${ref}" s="4"><v>${serial(s)}</v></c>`;
  }
  if (WORDS.test(key) && /^[a-z]+(_[a-z]+)*$/.test(s)) return cell(ref, "name", s[0].toUpperCase() + s.slice(1).replaceAll("_", " "));
  // Typed as text, so a leading = never runs as a formula.
  return `<c r="${ref}"${s.length > 60 ? ' s="5"' : ""} t="inlineStr"><is><t xml:space="preserve">${esc(s.slice(0, 32000))}</t></is></c>`;
}
function sheetXml({ rows }: Sheet) {
  const keys = Object.keys(rows[0] ?? {}), head = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`;
  if (!keys.length) return `${head}<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>No records</t></is></c></row></sheetData></worksheet>`;
  const wide = keys.map((k) => Math.min(48, Math.max(heading(k).length + 4, ...rows.slice(0, 200).map((r) => String(r[k] ?? "").length + 2)))), last = `${col(keys.length - 1)}${rows.length + 1}`;
  return `${head}<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${wide.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData><row r="1">${keys.map((k, i) => `<c r="${col(i)}1" s="1" t="inlineStr"><is><t>${esc(heading(k))}</t></is></c>`).join("")}</row>${
    rows.map((r, y) => `<row r="${y + 2}">${keys.map((k, x) => cell(`${col(x)}${y + 2}`, k, r[k])).join("")}</row>`).join("")}</sheetData><autoFilter ref="A1:${last}"/><pageSetup orientation="landscape" paperSize="9" fitToHeight="0"/></worksheet>`;
}
export function workbook(sheets: Sheet[]): Uint8Array {
  const X = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`, P = "http://schemas.openxmlformats.org/package/2006", O = "http://schemas.openxmlformats.org/officeDocument/2006", M = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const names = sheets.map((s) => esc(s.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31)));
  return zip([
    ["[Content_Types].xml", `${X}<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${M}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${M}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${M}.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${X}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${O}/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${O}/relationships"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${X}<Relationships xmlns="${P}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${O}/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${O}/relationships/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `${X}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="d mmm yyyy"/><numFmt numFmtId="166" formatCode="d mmm yyyy hh:mm"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFC814"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ]);
}
