// Daily practice sampler. No issues, no emails. Writes:
//   practice/YYYY-MM-DD.json      10-15 US PM-type postings (full text), spread across role types and levels
//   practice/YYYY-MM-DD-rejected.md  a sample of jobs the filters dropped, with the reason, to check the filters
//   practice/latest.txt            the date of the newest sample
// SINCE (ISO date) sets the earliest posting date; default: the last 30 hours. COUNT sets how many (default 12).
import fs from "node:fs";
import { pool, readList } from "./lib.mjs";
import { readers, isUS, wanted, TITLE_INCLUDE, TITLE_EXCLUDE, PROGRAM_NOISE, NO_SPONSOR, YES_SPONSOR, plain, getJSON } from "./check-jobs.mjs";

const SINCE = process.env.SINCE ? Date.parse(process.env.SINCE) : Date.now() - 30 * 3600e3;
const COUNT = +(process.env.COUNT || 12);
const today = new Date().toISOString().slice(0, 10);
const used = new Set(fs.existsSync("practice/used.json") ? JSON.parse(fs.readFileSync("practice/used.json", "utf8")) : []);
// boards whose name says referrals-only can't take normal applications
const boards = [...new Set([...readList("companies.txt"), ...readList("boards.txt"), ...readList("discovered.txt")])].filter(b => !/referral/i.test(b));

const kept = [], rejected = { title: [], program: [], project: [], location: [], sponsorship: [] };
let scanned = 0, ok = 0;
const t0 = Date.now();
await pool(boards, 12, async entry => {
  const [ats, slug] = entry.split(":");
  try {
    const jobs = await readers[ats](slug); ok++; scanned += jobs.length;
    for (const j of jobs) {
      const t = Date.parse(j.published); if (isNaN(t) || t < SINCE) continue;
      const job = { ...j, ats, company: slug, key: `${ats}-${slug}-${j.id}` };
      const title = j.title || "";
      const productish = /product|program|project|\bpm\b|\btpm\b/i.test(title);
      if (!wanted(title)) {
        if (!productish) continue;
        const excl = title.match(TITLE_EXCLUDE);
        if (excl && /staff|principal|director|head of|vp|vice president|group product|chief|intern|internship|co-?op/i.test(excl[0])) continue; // excluded by choice
        const why = !TITLE_INCLUDE.test(title) ? "title not matched by the include list"
          : excl ? `excluded word "${excl[0]}"`
          : /project manager/i.test(title) && !PROGRAM_NOISE.test(title) ? "plain project manager, no tech word" : `program-noise word "${(title.match(PROGRAM_NOISE) || [""])[0]}"`;
        const bucket = why.startsWith("title") ? "title" : why.startsWith("plain") ? "project" : why.startsWith("program") ? "program" : "title";
        if (isUS(j.location)) rejected[bucket].push({ ...job, why });
        continue;
      }
      if (!isUS(j.location)) { if (j.location && !/\b(canada|uk|london|india|germany|ireland|israel|australia|singapore|poland|netherlands|spain|france|mexico|brazil|japan)\b/i.test(j.location)) rejected.location.push({ ...job, why: "location not read as US" }); continue; }
      if (!used.has(job.key)) kept.push(job);
    }
  } catch { }
});
console.log(`Scanned ${ok}/${boards.length} boards, ${scanned} jobs in ${Math.round((Date.now() - t0) / 1000)}s. Matching since ${new Date(SINCE).toISOString().slice(0, 10)}: ${kept.length}`);

// role type and level, for a spread
const typeOf = t => /technical program|\btpm\b/i.test(t) ? "TPM" : /product op/i.test(t) ? "Product Ops" : /product owner/i.test(t) ? "Product Owner"
  : /program manager|project manager/i.test(t) ? "Program/Project" : /\b(ai|ml|machine learning|data|platform|technical|api|infrastructure)\b/i.test(t) ? "Technical/AI PM" : "PM";
const levelOf = t => /\b(associate|apm|junior|rotational|new grad)\b/i.test(t) ? "Associate" : /\b(senior|sr\.?|lead|iii|iv)\b/i.test(t) ? "Senior" : "Mid";
async function fullText(j) {
  if (j.text) return plain(j.text);
  try { const d = await getJSON(`https://boards-api.greenhouse.io/v1/boards/${j.company}/jobs/${j.id}?questions=true`);
    j.coverField = (d.questions || []).some(q => /cover letter/i.test(q.label || "")); return plain(d.content || ""); } catch { return ""; }
}
// shuffle, then pick round-robin across type x level cells, one job per company
kept.sort(() => Math.random() - 0.5);
const cells = {}; for (const j of kept) { const k = typeOf(j.title) + " / " + levelOf(j.title); (cells[k] ||= []).push(j); }
const picked = [], companies = new Set(), droppedForVisa = [];
// core roles first (what Kripanshu applies to most), then the rest for variety
const PRIORITY = ["PM / Mid", "PM / Senior", "Technical/AI PM / Mid", "Technical/AI PM / Senior", "PM / Associate", "TPM / Mid", "TPM / Senior",
  "Product Ops / Mid", "Product Owner / Mid", "Product Ops / Senior", "Product Owner / Senior", "Program/Project / Mid", "Technical/AI PM / Associate", "Product Ops / Associate", "Program/Project / Senior"];
const order = [...PRIORITY.filter(k => cells[k]), ...Object.keys(cells).filter(k => !PRIORITY.includes(k))];
for (let round = 0; picked.length < COUNT && round < 50; round++) {
  let progress = false;
  for (const k of order) {
    if (picked.length >= COUNT) break;
    while (cells[k].length) {
      const j = cells[k].shift();
      if (companies.has(j.company)) continue;
      const text = await fullText(j);
      if (text.length < 400) continue;
      if (NO_SPONSOR.test(text)) { droppedForVisa.push({ ...j, why: "no-sponsorship wording", snippet: (text.match(new RegExp(".{0,90}(" + NO_SPONSOR.source + ").{0,60}", "i")) || [""])[0] }); continue; }
      j.description = text.slice(0, 12000); j.visa = YES_SPONSOR.test(text) ? "Sponsors" : "Not mentioned";
      j.type = typeOf(j.title); j.level = levelOf(j.title); companies.add(j.company); picked.push(j); progress = true; break;
    }
  }
  if (!progress) break;
}
// also sample sponsorship drops among other matches, to check the regex
for (const j of kept.filter(j => !picked.includes(j)).slice(0, 40)) {
  const text = await fullText(j);
  if (text && NO_SPONSOR.test(text)) droppedForVisa.push({ ...j, why: "no-sponsorship wording", snippet: (text.match(new RegExp(".{0,90}(" + NO_SPONSOR.source + ").{0,60}", "i")) || [""])[0] });
}
rejected.sponsorship = droppedForVisa;

fs.mkdirSync("practice", { recursive: true });
fs.writeFileSync(`practice/${today}.json`, JSON.stringify(picked.map(({ text, ...j }) => j), null, 1));
const sample = (arr, n) => [...arr].sort(() => Math.random() - 0.5).slice(0, n);
const md = [`# Rejected-jobs sample, ${today}`, "", `Jobs posted since ${new Date(SINCE).toISOString().slice(0, 10)} that the filters dropped. Staff/Principal/Director/VP/intern titles are left out (excluded by choice).`, ""];
const sections = [["title", "Product/program titles the include list or an excluded word dropped", 12], ["program", "Program manager titles dropped as non-product (program-noise words)", 6], ["project", "Project manager titles dropped for having no tech word", 6], ["location", "PM titles whose location wasn't read as US", 8], ["sponsorship", "Dropped for no-sponsorship wording (check the snippet really says that)", 10]];
for (const [k, label, n] of sections) {
  md.push(`## ${label} (${rejected[k].length} total, ${Math.min(n, rejected[k].length)} shown)`, "");
  for (const j of sample(rejected[k], n)) md.push(`- ${j.title} | ${j.company} | ${j.location || "no location"} | ${j.why}${j.snippet ? ` | "...${j.snippet.trim()}..."` : ""} | ${j.url}`);
  md.push("");
}
fs.writeFileSync(`practice/${today}-rejected.md`, md.join("\n"));
fs.writeFileSync("practice/latest.txt", today + "\n");
for (const j of picked) used.add(j.key);
fs.writeFileSync("practice/used.json", JSON.stringify([...used]));
console.log(`Picked ${picked.length}: ` + picked.map(j => `${j.type}/${j.level} ${j.company}`).join("; "));
console.log(`Rejected: ` + Object.entries(rejected).map(([k, v]) => `${k} ${v.length}`).join(", "));
