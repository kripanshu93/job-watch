// Quarterly: reads the Department of Labor's public H-1B (LCA) disclosure data,
// keeps certified filings for product/program/project manager titles, and
// 1) writes sponsors.json: board -> number of PM-type H-1B filings (used to rank jobs)
// 2) adds sponsor companies that have a Greenhouse/Lever/Ashby board to discovered.txt
import fs from "node:fs";
import XLSX from "xlsx";
import { pool, boardInfo, slugGuesses, nameMatches, readList, writeList, norm } from "./lib.mjs";

const TITLE = /product manager|product owner|product management|program manager|project manager|product operations/i;
const now = new Date();
const fy = now.getMonth() >= 9 ? now.getFullYear() + 1 : now.getFullYear(); // US fiscal year starts Oct 1
const candidates = [];
for (const y of [fy, fy - 1]) for (const q of [4, 3, 2, 1]) {
  const f = `LCA_Disclosure_Data_FY${y}_Q${q}.xlsx`;
  candidates.push(`https://www.dol.gov/sites/dolgov/files/ETA/oflc/pdfs/FY${String(y).slice(2)}Q${q}/${f}`, `https://www.dol.gov/sites/dolgov/files/ETA/oflc/pdfs/${f}`);
}
const UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36" };

// The quarterly files are cumulative for the fiscal year, so the newest one per year is enough.
// Preferred input: h1b-employers.csv (employer,count), made from a DOL file that
// was downloaded in a normal browser (dol.gov blocks GitHub's servers).
const employers = new Map(); // name -> count
const files = [];
if (fs.existsSync("h1b-employers.csv")) {
  for (const line of fs.readFileSync("h1b-employers.csv", "utf8").split("\n").slice(1)) {
    const m = line.match(/^"?(.*?)"?,(\d+)\s*$/); if (m) employers.set(m[1].replace(/""/g, '"'), Number(m[2]));
  }
  files.push("h1b-employers.csv");
} else {
  const files = []; const yearsDone = new Set();
  for (const url of candidates) {
    const y = url.match(/FY(\d{4})/)[1];
    if (yearsDone.has(y)) continue;
    const h = await fetch(url, { headers: { ...UA, accept: "*/*", "accept-language": "en-US,en;q=0.9", referer: "https://www.dol.gov/agencies/eta/foreign-labor/performance", range: "bytes=0-1023" } }).catch(() => null);
    if (h) await h.arrayBuffer().catch(() => null);
    console.log(`${h?.status ?? "ERR"}  ${url}`);
    if (h && (h.ok || h.status === 206) && /sheet|octet|excel|zip/i.test(h.headers.get("content-type") || "")) { files.push(url); yearsDone.add(y); }
  }
  if (!files.length) { console.log("No LCA disclosure file reachable. Add h1b-employers.csv instead."); process.exit(1); }

  for (const url of files) {
    console.log(`Downloading ${url}`);
    const buf = Buffer.from(await (await fetch(url, { headers: { ...UA, accept: "*/*", referer: "https://www.dol.gov/agencies/eta/foreign-labor/performance" } })).arrayBuffer());
    console.log(`  ${Math.round(buf.length / 1e6)} MB, parsing...`);
    const wb = XLSX.read(buf, { type: "buffer", dense: true });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
    let kept = 0;
    for (const r of rows) {
      if (!/certified/i.test(r.CASE_STATUS || "") || /withdrawn/i.test(r.CASE_STATUS || "")) continue;
      if (!/h-?1b/i.test(r.VISA_CLASS || "H-1B")) continue;
      if (!TITLE.test(r.JOB_TITLE || "")) continue;
      const name = (r.EMPLOYER_NAME || "").trim(); if (!name) continue;
      employers.set(name, (employers.get(name) || 0) + 1); kept++;
    }
    console.log(`  ${rows.length} filings, ${kept} certified PM-type H-1B filings`);
  }
}
// Shared H-1B sponsor workbooks on Google Drive (public files): add approvals per employer
for (const id of ["1PNsRyitxpvm-bSu2Wwzi0vfXqde4CbkK"]) {
  try {
    const r = await fetch(`https://drive.google.com/uc?export=download&id=${id}`, { headers: UA, redirect: "follow" });
    const buf = Buffer.from(await r.arrayBuffer());
    const wb = XLSX.read(buf, { type: "buffer" });
    let added = 0;
    for (const sn of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: "" });
      const hi = rows.findIndex(r => r.some(c => /employer/i.test(String(c))));
      if (hi < 0) continue;
      const h = rows[hi].map(c => String(c));
      const ec = h.findIndex(c => /employer/i.test(c));
      const nums = h.map((c, i) => /approval/i.test(c) ? i : -1).filter(i => i >= 0);
      for (const row of rows.slice(hi + 1)) {
        const name = String(row[ec] || "").trim(); if (!name) continue;
        const n = nums.reduce((a, i) => a + (Number(String(row[i]).replace(/,/g, "")) || 0), 0) || 1;
        employers.set(name, (employers.get(name) || 0) + n); added++;
      }
    }
    console.log(`Drive workbook ${id}: HTTP ${r.status}, ${Math.round(buf.length / 1e3)} KB, ${added} employer rows`);
  } catch (e) { console.log(`Drive workbook ${id} failed: ${e.message}`); }
}
console.log(`${employers.size} employers filed for PM-type H-1Bs`);

{ // merge "Google LLC" and "GOOGLE LLC" etc.
  const merged = new Map();
  for (const [name, n] of employers) { const k = norm(name).replace(/ /g, ""); const cur = merged.get(k); merged.set(k, cur ? [cur[0], cur[1] + n] : [name, n]); }
  employers.clear(); for (const [name, n] of merged.values()) employers.set(name, n);
}
// Extra names (not sponsors): only used to find more boards
const extra = fs.existsSync("extra-names.txt") ? fs.readFileSync("extra-names.txt", "utf8").split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("#")) : [];

// Match employers to boards
const known = new Set([...readList("companies.txt"), ...readList("boards.txt"), ...readList("discovered.txt")]);
const bySlug = new Map([...known].map(b => [b.split(":")[1], b]));
const sponsors = {}; const discovered = readList("discovered.txt"); let added = 0;
const toProbe = [];
for (const [name, n] of employers) {
  const hit = slugGuesses(name).map(s => bySlug.get(s)).find(Boolean);
  if (hit) sponsors[hit] = (sponsors[hit] || 0) + n; else if (n >= 2) toProbe.push(name); // probe repeat sponsors only
}
toProbe.sort((a, b) => employers.get(b) - employers.get(a));
const extraProbe = extra.filter(n => !slugGuesses(n).some(s => bySlug.has(s)));
console.log(`Matched to known boards: ${Object.keys(sponsors).length}. Probing ${toProbe.length} sponsors (2+ filings) and ${extraProbe.length} extra names...`);
let probed = 0;
await pool(extraProbe, 20, async name => {
  for (const slug of slugGuesses(name).slice(0, 2)) for (const ats of ["greenhouse", "ashby", "lever"]) {
    const info = await boardInfo(ats, slug);
    if (info.jobs > 0 && nameMatches(name, slug, info.name)) { const b = `${ats}:${slug}`; if (!known.has(b)) { known.add(b); discovered.push(b); added++; } return; }
  }
});
await pool(toProbe, 20, async name => {
  if (++probed % 1000 === 0) console.log(`  probed ${probed}/${toProbe.length}, sponsor boards ${Object.keys(sponsors).length}`);
  for (const slug of slugGuesses(name).slice(0, 2)) for (const ats of ["greenhouse", "ashby", "lever"]) {
    const info = await boardInfo(ats, slug);
    if (info.jobs > 0 && nameMatches(name, slug, info.name)) {
      const b = `${ats}:${slug}`; sponsors[b] = (sponsors[b] || 0) + employers.get(name);
      if (!known.has(b)) { known.add(b); discovered.push(b); added++; }
      return;
    }
  }
});
fs.writeFileSync("sponsors.json", JSON.stringify({ built: now.toISOString(), files, boards: sponsors }));
writeList("discovered.txt", ["Companies found by discover.mjs (LinkedIn past-hour jobs, TechCrunch funding news) and h1b-sponsors.mjs. Merged into boards.txt weekly."], discovered);
console.log(`DONE: ${Object.keys(sponsors).length} boards are past PM H-1B sponsors; ${added} new boards added to discovered.txt`);
