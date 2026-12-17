// Hourly: grows the company list. Reads LinkedIn's public past-hour job search
// (no login) for PM-type roles and TechCrunch's funding news, guesses each
// company's Greenhouse/Lever/Ashby board, verifies it, and adds new ones to
// discovered.txt. Names already tried are cached so they aren't re-checked.
import fs from "node:fs";
import { get, sleep, pool, boardInfo, slugGuesses, nameMatches, readList, writeList, norm } from "./lib.mjs";

// WINDOW=day (daily run): LinkedIn's past-24-hours search, more keywords and pages.
// Default (hourly run): past hour.
const DAILY = process.env.WINDOW === "day";
const TPR = DAILY ? "r86400" : "r3600";
const KEYWORDS = ["product manager", "product owner", "technical program manager", "program manager", "product operations"]
  .concat(DAILY ? ["associate product manager", "senior product manager", "AI product manager", "product lead"] : []);
const PAGES = DAILY ? 30 : 10; // 10 results per page
const cache = fs.existsSync("discover-cache.json") ? JSON.parse(fs.readFileSync("discover-cache.json", "utf8")) : {};
const known = new Set([...readList("companies.txt"), ...readList("boards.txt"), ...readList("discovered.txt")]);
const knownSlugs = new Set([...known].map(b => b.split(":")[1]));
const discovered = readList("discovered.txt");
const dec = s => s.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();

// 1. LinkedIn past-hour companies
const names = new Map(); let li429 = 0, liJobs = 0;
for (const kw of KEYWORDS) {
  for (let p = 0; p < PAGES; p++) {
    const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(kw)}&location=United%20States&geoId=103644278&f_TPR=${TPR}&sortBy=DD&start=${p * 10}`;
    let r;
    for (let a = 0; a < 4; a++) { r = await get(url, { tries: 1 }); if (r.status !== 429) break; li429++; await sleep(5000 * (a + 1)); }
    if (r.status !== 200) break;
    const cards = r.body.split("<li").slice(1);
    if (!cards.length) break;
    for (const c of cards) {
      const co = dec((c.match(/base-search-card__subtitle">[\s\S]*?>([\s\S]*?)</) || [])[1] || "");
      if (co) { liJobs++; names.set(co, "linkedin"); }
    }
    await sleep(1500);
  }
}
console.log(`LinkedIn: ${liJobs} ${DAILY ? "past-24h" : "past-hour"} jobs, ${names.size} companies, ${li429} rate-limit retries`);

// 2. TechCrunch funding news
for (const feed of ["https://techcrunch.com/tag/funding/feed/", "https://techcrunch.com/category/venture/feed/", "https://techcrunch.com/category/startups/feed/"]) {
  const r = await get(feed);
  for (const m of r.body.matchAll(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/g)) {
    const t = dec(m[1]);
    const hit = t.match(/^(?:[\w-]+-backed |AI |Fintech |Startup )?([A-Z][\w.&' -]{1,40}?) (?:raises|lands|secures|closes|nabs|bags|grabs|snags)\b/);
    if (hit) names.set(hit[1].trim(), "techcrunch");
  }
}

// 3. Guess and verify boards for names not tried in the last 30 days
const fresh = [...names.keys()].filter(n => {
  const c = cache[norm(n)]; if (c && Date.now() - c < 30 * 86400e3) return false;
  return !slugGuesses(n).some(s => knownSlugs.has(s));
});
let added = 0;
const dlog = fs.existsSync("discovered-log.json") ? JSON.parse(fs.readFileSync("discovered-log.json", "utf8")) : {};
await pool(fresh, 12, async name => {
  cache[norm(name)] = Date.now();
  for (const slug of slugGuesses(name).slice(0, 4)) {
    for (const ats of ["greenhouse", "ashby", "lever"]) {
      const info = await boardInfo(ats, slug);
      if (info.jobs > 0 && nameMatches(name, slug, info.name)) {
        const b = `${ats}:${slug}`;
        if (!known.has(b)) { discovered.push(b); known.add(b); added++; dlog[b] = Date.now(); console.log(`  + ${b}  (${name}, from ${names.get(name)})`); }
        return;
      }
    }
  }
});
// keep the cache small
for (const k of Object.keys(cache)) if (Date.now() - cache[k] > 45 * 86400e3) delete cache[k];
fs.writeFileSync("discover-cache.json", JSON.stringify(cache));
fs.writeFileSync("discovered-log.json", JSON.stringify(dlog));
writeList("discovered.txt", ["Companies found by discover.mjs (LinkedIn past-hour jobs, TechCrunch funding news). Merged into boards.txt weekly."], discovered);
console.log(`Checked ${fresh.length} new company names, added ${added} boards. discovered.txt now has ${discovered.length}.`);
