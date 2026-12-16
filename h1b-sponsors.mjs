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
console.log(`${employers.size} employers filed for PM-type H-1Bs`);

// Match employers to boards
const known = new Set([...readList("companies.txt"), ...readList("boards.txt"), ...readList("discovered.txt")]);
const bySlug = new Map([...known].map(b => [b.split(":")[1], b]));
const sponsors = {}; const discovered = readList("discovered.txt"); let added = 0;
const toProbe = [];
for (const [name, n] of employers) {
  const hit = slugGuesses(name).map(s => bySlug.get(s)).find(Boolean);
  if (hit) sponsors[hit] = (sponsors[hit] || 0) + n; else if (n >= 2) toProbe.push(name); // probe repeat sponsors only
}
console.log(`Matched to known boards: ${Object.keys(sponsors).length}. Probing ${toProbe.length} more employers...`);
await pool(toProbe, 25, async name => {
  for (const slug of slugGuesses(name).slice(0, 4)) for (const ats of ["greenhouse", "ashby", "lever"]) {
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
