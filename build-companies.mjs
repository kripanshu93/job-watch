// Weekly: builds boards.txt, the base list of companies with live Greenhouse,
// Lever or Ashby boards. Sources: Wayback Machine and Common Crawl archives of
// board addresses, the Y Combinator directory, two free GitHub lists, and the
// S&P 500 / Russell 1000 / Wikipedia company lists (matched by name).
import fs from "node:fs";
import { get, pool, boardInfo, slugGuesses, nameMatches, extractBoards, readList, writeList, sleep } from "./lib.mjs";

const QUICK = process.env.QUICK === "1";           // small test run
const WAYBACK_FROM = "2024";
const WAYBACK_MAX_LINES = QUICK ? 50000 : 3000000;  // per host
const started = Date.now();
const log = (...a) => console.log(`[${Math.round((Date.now() - started) / 1000)}s]`, ...a);

const direct = new Map();   // "ats:slug" -> source
const addDirect = (set, src) => { for (const b of set) if (!direct.has(b)) direct.set(b, src); };
const named = new Map();    // company name -> source

// 1. Wayback Machine: every archived board address
const HOSTS = [["greenhouse", "boards.greenhouse.io"], ["greenhouse", "job-boards.greenhouse.io"], ["lever", "jobs.lever.co"], ["ashby", "jobs.ashbyhq.com"]];
for (const [ats, host] of HOSTS) {
  let resume = "", lines = 0; const found = new Set();
  while (lines < WAYBACK_MAX_LINES) {
    const url = `https://web.archive.org/cdx/search/cdx?url=${host}/&matchType=prefix&fl=original&collapse=urlkey&from=${WAYBACK_FROM}&limit=100000&showResumeKey=true` + (resume ? `&resumeKey=${encodeURIComponent(resume)}` : "");
    const r = await get(url, { timeout: 240000, tries: 4 });
    if (r.status !== 200) { log(`Wayback ${host}: HTTP ${r.status}, stopping this host`); break; }
    const rows = r.body.split("\n");
    // with showResumeKey the last non-empty line after a blank line is the resume key
    const blank = rows.lastIndexOf("", rows.length - 2);
    resume = blank > -1 && blank < rows.length - 1 ? rows.slice(blank + 1).find(x => x.trim()) || "" : "";
    const urls = blank > -1 ? rows.slice(0, blank) : rows;
    lines += urls.length;
    for (const b of extractBoards(urls.join("\n"))) if (b.startsWith(ats + ":")) found.add(b);
    if (!resume || QUICK) break;
    await sleep(1000);
  }
  addDirect(found, "wayback");
  log(`Wayback ${host}: ${lines} URLs, ${found.size} boards`);
}

// 2. Common Crawl: latest 6 crawls
{
  const coll = await get("https://index.commoncrawl.org/collinfo.json", { json: true });
  const ids = (coll.body || []).slice(0, QUICK ? 1 : 6).map(c => c.id);
  for (const id of ids) for (const [ats, host] of HOSTS) {
    const r = await get(`https://index.commoncrawl.org/${id}-index?url=${host}/*&output=json&fl=url&limit=100000`, { timeout: 180000, tries: 4 });
    const found = [...extractBoards(r.body)].filter(b => b.startsWith(ats + ":"));
    addDirect(found, "commoncrawl");
    log(`Common Crawl ${id} ${host}: HTTP ${r.status}, ${found.length} boards`);
    await sleep(1500);
  }
}

// 3. Free GitHub lists
for (const repo of ["datakit457/ats-company-slugs", "gilmetdinov/ats-job-boards"]) {
  const t = await get(`https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`, { json: true, headers: process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {} });
  const files = (t.body?.tree || []).filter(f => f.type === "blob" && /\.(csv|json|txt|md)$/i.test(f.path));
  let n = 0;
  for (const f of files) {
    const r = await get(`https://raw.githubusercontent.com/${repo}/HEAD/${f.path}`, { timeout: 60000 });
    const b = extractBoards(r.body); n += b.size; addDirect(b, "github-list");
  }
  log(`GitHub list ${repo}: ${files.length} files, ${n} board mentions`);
}

// 4. Name lists (matched by guessing the board name)
{
  const yc = await get("https://yc-oss.github.io/api/companies/all.json", { json: true, timeout: 60000 });
  const ycNames = (yc.body || []).filter(c => c.status === "Active" || c.status === "Public").map(c => c.name);
  ycNames.forEach(n => named.set(n, "yc"));
  log(`Y Combinator: ${ycNames.length} active companies`);
  const wikiText = async page => (await get(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(page)}&prop=wikitext&format=json&redirects=1`, { json: true })).body?.parse?.wikitext?.["*"] || "";
  const tableNames = t => t.split("\n|-").slice(1).map(row => { const m = row.match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/); return m ? (m[2] || m[1]) : ""; }).filter(Boolean);
  const linkNames = t => [...t.matchAll(/\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]/g)].map(m => m[1].trim()).filter(n => !/^(File|Category|Image|Wikipedia|Template|Help|List of|Lists of)\b|:/i.test(n));
  for (const [page, how, src] of [["List of S&P 500 companies", tableNames, "sp500"], ["List of Russell 1000 companies", tableNames, "russell1000"], ["List of California companies", linkNames, "wiki-ca"]]) {
    const names = how(await wikiText(page)); names.forEach(n => named.has(n) || named.set(n, src)); log(`${page}: ${names.length} names`);
  }
  if (!QUICK) {
    const r = await get(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent("Lists of companies of the United States by state")}&prop=links&format=json&redirects=1`, { json: true });
    const pages = (r.body?.parse?.links || []).map(l => l["*"]).filter(p => /^List of .*compan/i.test(p));
    let c = 0; for (const p of pages) { const names = linkNames(await wikiText(p)); c += names.length; names.forEach(n => named.has(n) || named.set(n, "wiki-states")); await sleep(150); }
    log(`Wikipedia state lists: ${pages.length} pages, ${c} names`);
  }
}

// 5. Keep what's already known
for (const f of ["companies.txt", "boards.txt", "discovered.txt"]) addDirect(readList(f), f);
log(`Candidates: ${direct.size} direct boards, ${named.size} company names to match`);

// 6. Verify direct boards are live
const live = new Map(); // board -> {jobs, source}
let checked = 0;
await pool([...direct.keys()], 30, async b => {
  const [ats, slug] = b.split(":");
  const info = await boardInfo(ats, slug);
  if (info.jobs > 0) live.set(b, { jobs: info.jobs, source: direct.get(b) });
  if (++checked % 1000 === 0) log(`verified ${checked}/${direct.size}, live ${live.size}`);
});
log(`Direct boards live: ${live.size}/${direct.size}`);

// 7. Match company names to boards
const liveSlugs = new Set([...live.keys()].map(b => b.split(":")[1]));
let matched = 0;
const names = [...named.keys()].filter(n => !slugGuesses(n).some(s => liveSlugs.has(s)));
await pool(names, 25, async name => {
  for (const slug of slugGuesses(name)) {
    let hit = false;
    for (const ats of ["greenhouse", "ashby", "lever"]) {
      const info = await boardInfo(ats, slug);
      if (info.jobs > 0 && nameMatches(name, slug, info.name)) { live.set(`${ats}:${slug}`, { jobs: info.jobs, source: named.get(name) }); hit = true; matched++; break; }
    }
    if (hit) break;
  }
});
log(`Name matches: ${matched} of ${names.length} names`);

// 8. Write boards.txt and stats
const bySource = {}; const byAts = {};
for (const [b, v] of live) { bySource[v.source] = (bySource[v.source] || 0) + 1; const a = b.split(":")[0]; byAts[a] = (byAts[a] || 0) + 1; }
writeList("boards.txt", [`Built ${new Date().toISOString()} by build-companies.mjs. Do not edit; add your own companies to companies.txt.`,
  `${live.size} live boards: ${JSON.stringify(byAts)}`, `By source: ${JSON.stringify(bySource)}`], [...live.keys()]);
fs.writeFileSync("boards-stats.json", JSON.stringify({ built: new Date().toISOString(), total: live.size, byAts, bySource, candidates: direct.size, names: named.size }, null, 1));
log(`DONE: ${live.size} live boards ${JSON.stringify(byAts)} ${JSON.stringify(bySource)}`);
