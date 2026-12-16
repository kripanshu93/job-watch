// Shared helpers for job-watch: HTTP, board checks, slug guessing, list files.
import fs from "node:fs";

export const sleep = ms => new Promise(s => setTimeout(s, ms));
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

// fetch with retries on 429/5xx; returns {status, body}
export async function get(url, { json = false, timeout = 30000, tries = 3, headers = {} } = {}) {
  let last = { status: "ERR", body: json ? null : "" };
  for (let a = 0; a < tries; a++) {
    try {
      const r = await fetch(url, { headers: { "user-agent": UA, ...headers }, signal: AbortSignal.timeout(timeout) });
      if (r.status === 429 || r.status >= 500) { last = { status: r.status, body: json ? null : "" }; await sleep(3000 * (a + 1)); continue; }
      return { status: r.status, body: json ? await r.json().catch(() => null) : await r.text() };
    } catch (e) { last = { status: "ERR " + e.message, body: json ? null : "" }; await sleep(1500 * (a + 1)); }
  }
  return last;
}

// run fn over items with a fixed number of parallel workers
export async function pool(items, n, fn) {
  const q = [...items]; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (q.length) { const it = q.shift(); await fn(it, i++); } }));
}

// how many open jobs a board has (0 = missing or empty); Greenhouse also returns the board's name
export async function boardInfo(ats, slug) {
  if (ats === "greenhouse") {
    const r = await get(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`, { json: true, timeout: 25000 });
    const n = r.status === 200 ? (r.body?.jobs?.length || 0) : 0;
    let name = "";
    if (n) { const b = await get(`https://boards-api.greenhouse.io/v1/boards/${slug}`, { json: true, timeout: 15000 }); name = b.body?.name || ""; }
    return { jobs: n, name };
  }
  if (ats === "lever") {
    const r = await get(`https://api.lever.co/v0/postings/${slug}?mode=json`, { json: true, timeout: 25000 });
    return { jobs: r.status === 200 && Array.isArray(r.body) ? r.body.length : 0, name: "" };
  }
  const r = await get(`https://api.ashbyhq.com/posting-api/job-board/${slug}`, { json: true, timeout: 25000 });
  return { jobs: r.status === 200 ? (r.body?.jobs?.length || 0) : 0, name: "" };
}

export const norm = s => (s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const SUFFIX = /\b(the|inc|incorporated|corp|corporation|co|company|companies|holdings?|group|ltd|limited|llc|plc|lp|nv|sa|ag|se|class [a-z]|common stock|labs?|ai|hq|technologies|technology|software|systems|health|bancorp|international)\b/g;

// slug guesses for a company name, most specific first
export function slugGuesses(name) {
  const full = norm(name.replace(/\(.*?\)/g, ""));
  const core = full.replace(SUFFIX, " ").replace(/\s+/g, " ").trim();
  const out = [];
  for (const b of [full, core]) if (b && b.length >= 3) out.push(b.replace(/ /g, ""), b.replace(/ /g, "-"));
  return [...new Set(out)].filter(s => s.length >= 3);
}

// does a board found by guessing really belong to this company?
export function nameMatches(company, slug, boardName) {
  const c = norm(company).replace(/ /g, "");
  if (boardName) { const b = norm(boardName).replace(/ /g, ""); return b.length >= 3 && (b.includes(c.slice(0, 6)) || c.includes(b.slice(0, 6))); }
  const s = slug.replace(/[-_.]/g, "");
  return s.length >= 5 && (c === s || c.startsWith(s) && s.length >= c.length * 0.6);
}

const BAD = new Set(["embed", "jobs", "api", "v0", "v1", "static", "assets", "favicon.ico", "robots.txt", "sitemap.xml", "search", "apply", "login", "careers", "job_board", "boards", "includes", "js", "css", "images", "test", "demo", "example", "company", "undefined", "null"]);
export const cleanSlug = s => { s = decodeURIComponent(s || "").toLowerCase().trim(); return s.length >= 2 && s.length <= 60 && /^[a-z0-9][a-z0-9._-]*$/.test(s) && !BAD.has(s) ? s : null; };

// pull ats:slug pairs out of any text (URLs, API links, CSV rows)
export function extractBoards(text) {
  const out = new Set(); const add = (ats, s) => { s = cleanSlug(s); if (s) out.add(`${ats}:${s}`); };
  for (const m of text.matchAll(/(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_board\?for=)?([A-Za-z0-9._-]+)/g)) add("greenhouse", m[1]);
  for (const m of text.matchAll(/boards-api\.greenhouse\.io\/v1\/boards\/([A-Za-z0-9._-]+)/g)) add("greenhouse", m[1]);
  for (const m of text.matchAll(/jobs\.lever\.co\/([A-Za-z0-9._-]+)/g)) add("lever", m[1]);
  for (const m of text.matchAll(/api\.lever\.co\/v0\/postings\/([A-Za-z0-9._-]+)/g)) add("lever", m[1]);
  for (const m of text.matchAll(/jobs\.ashbyhq\.com\/([A-Za-z0-9._%-]+)/g)) add("ashby", m[1]);
  for (const m of text.matchAll(/posting-api\/job-board\/([A-Za-z0-9._%-]+)/g)) add("ashby", m[1]);
  for (const m of text.matchAll(/^\s*"?(greenhouse|lever|ashby)"?\s*,\s*"?([A-Za-z0-9._-]+)"?/gim)) add(m[1].toLowerCase(), m[2]);
  return out;
}

export function readList(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").map(l => l.split("#")[0].trim()).filter(l => /^(greenhouse|lever|ashby):\S+$/.test(l));
}
export function writeList(file, header, entries) {
  fs.writeFileSync(file, header.map(h => "# " + h).join("\n") + "\n" + [...new Set(entries)].sort().join("\n") + "\n");
}
