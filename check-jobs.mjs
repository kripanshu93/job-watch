// Job watcher: checks public Greenhouse, Lever and Ashby job boards (your
// companies.txt + the built boards.txt + discovered.txt) for new US product,
// program and project manager roles, and opens ONE ranked GitHub issue per run.
// Runs on GitHub Actions every 30 minutes. No dependencies.
import fs from "node:fs";
import { pool, readList } from "./lib.mjs";

// ---- settings you can change -------------------------------------------
export const TITLE_INCLUDE = /product manager|product owner|product management|program manager|project manager|product operations|product ops|\bproducts? lead\b|\blead,? product\b/i;
export const TITLE_EXCLUDE = /\b(design lead|product design|designer|staff|principal|director|head of|vp|vice president|group product|chief|intern|internship|co-?op|product marketing|marketing|sales|account manager|customer success|contract|contractor|temporary|part[- ]time)\b/i;
// program/project manager titles in these areas are not PM roles
export const PROGRAM_NOISE = /\b(public relations|pr|brand|community|social media|hr|people|benefits?|payroll|events?|legal|equity|compensation|facilities|construction|clinical|recruiting|talent|learning|l&d|communications|procurement|audit|accounting|tax|real estate|workplace|ehs|safety|grants?|nurs\w*|medical|field|site|installation|electrical|mechanical|maintenance|manufacturing|warehouse|creative|content|editorial|philanthropy|fundraising|volunteer|research program|government|federal|security clearance)\b/i;
const MAX_AGE_HOURS = 24;      // ignore anything posted longer ago than this
const DIGEST_ROWS = 200;        // rows shown in each run's issue
const PARALLEL = 12;           // boards checked at once
// -------------------------------------------------------------------------

const STATES = "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";
const RE_US = new RegExp(`\\b(united states|usa|u\\.s\\.a?|us-remote|remote[ ,\\-–(]*us\\b|us[ ,\\-–]*remote|new york|san francisco|bay area|seattle|bellevue|boston|chicago|austin|dallas|houston|denver|los angeles|san diego|san jose|palo alto|mountain view|atlanta|washington|charlotte|miami|philadelphia|pittsburgh|portland|salt lake|phoenix|minneapolis|nashville|raleigh|detroit|columbus|mclean|arlington|plano|irvine|san mateo|sunnyvale|menlo park|redwood city|oakland|santa clara|cupertino|santa monica|el segundo|pasadena|burbank|reston|herndon|tysons|baltimore|bethesda|st\\.? louis|kansas city|cincinnati|cleveland|indianapolis|milwaukee|orlando|tampa|jacksonville|fort lauderdale|las vegas|sacramento|boulder|ann arbor|jersey city|hoboken|newark|princeton|stamford|somerville|irving|fort worth|san antonio|scottsdale|tempe|provo|lehi|draper|boise|omaha|madison|louisville|new orleans|honolulu|anchorage|brooklyn|manhattan|silicon valley|nyc|sf bay)\\b|,\\s*(${STATES})\\b`, "i");
const RE_NON_US = /\b(canada|toronto|vancouver|montreal|mexico|brazil|argentina|colombia|uk|united kingdom|london|ireland|dublin|germany|berlin|munich|france|paris|spain|madrid|barcelona|portugal|lisbon|netherlands|amsterdam|poland|warsaw|estonia|sweden|switzerland|zurich|europe|emea|india|bengaluru|bangalore|hyderabad|pune|mumbai|chennai|gurgaon|gurugram|noida|delhi|singapore|hong kong|japan|tokyo|korea|seoul|taiwan|taipei|indonesia|jakarta|philippines|manila|vietnam|australia|sydney|melbourne|new zealand|israel|tel aviv|uae|dubai|apac|latam)\b/i;
// strong US signals: the country, US-remote, or a US city name (not a bare state code, since ", IN" can mean India)
const RE_US_WORDS = /\b(united states|usa|u\.s\.a?|us-remote|remote[ ,\-–(]*us\b|us[ ,\-–]*remote|new york|san francisco|bay area|seattle|bellevue|boston|chicago|austin|dallas|houston|denver|los angeles|san diego|san jose|palo alto|mountain view|atlanta|washington|charlotte|miami|philadelphia|pittsburgh|portland|salt lake|phoenix|minneapolis|nashville|raleigh|detroit|columbus|mclean|arlington|plano|irvine|san mateo|sunnyvale|menlo park|redwood city|oakland|santa clara|cupertino|santa monica|el segundo|pasadena|burbank|reston|herndon|tysons|baltimore|bethesda|st\.? louis|kansas city|cincinnati|cleveland|indianapolis|milwaukee|orlando|tampa|jacksonville|fort lauderdale|las vegas|sacramento|boulder|ann arbor|jersey city|hoboken|newark|princeton|stamford|somerville|irving|fort worth|san antonio|scottsdale|tempe|provo|lehi|draper|boise|omaha|madison|louisville|new orleans|honolulu|anchorage|brooklyn|manhattan|silicon valley|nyc|sf bay)\b/i;
export function isUS(loc) {
  const s = loc || "";
  if (RE_NON_US.test(s) && !RE_US_WORDS.test(s)) return false; // e.g. "Bengaluru, IN": the IN is India, not Indiana
  if (RE_US.test(s)) return true;
  if (RE_NON_US.test(s)) return false;
  return /^\s*remote\s*$/i.test(s); // plain "Remote" counts; anything unclear doesn't
}

export async function getJSON(url) {
  for (let a = 0; ; a++) {
    let r;
    try { r = await fetch(url, { headers: { "User-Agent": "job-watch/1.0", Accept: "application/json" }, signal: AbortSignal.timeout(30000) }); }
    catch (e) { if (a < 3) { await new Promise(s => setTimeout(s, 2000 * (a + 1))); continue; } throw e; }
    if (r.status === 404) throw new Error("board not found (check the slug)");
    if ((r.status === 429 || r.status >= 500) && a < 5) { await new Promise(s => setTimeout(s, 3000 * 2 ** a)); continue; }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
}

export const readers = {
  async greenhouse(slug) {
    const d = await getJSON(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`);
    return (d.jobs || []).map(j => ({ id: String(j.id), title: j.title, location: j.location?.name || "",
      published: j.first_published || j.updated_at, url: j.absolute_url, pay: "" }));
  },
  async lever(slug) {
    const d = await getJSON(`https://api.lever.co/v0/postings/${slug}?mode=json`);
    return (Array.isArray(d) ? d : []).map(j => {
      const c = j.categories || {}; const sr = j.salaryRange;
      return { id: j.id, title: j.text, location: (c.allLocations?.length ? c.allLocations.join("; ") : c.location || "") + (j.workplaceType && j.workplaceType !== "unspecified" ? ` (${j.workplaceType})` : ""),
        published: j.createdAt ? new Date(j.createdAt).toISOString() : null, url: j.hostedUrl,
        text: [j.descriptionPlain, ...(j.lists || []).map(l => l.text + " " + (l.content || "")), j.additionalPlain].join(" "),
        pay: sr && (sr.min || sr.max) ? `${sr.currency || "USD"} ${Number(sr.min || 0).toLocaleString("en-US")}–${Number(sr.max || 0).toLocaleString("en-US")}` : "" };
    });
  },
  async ashby(slug) {
    const d = await getJSON(`https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`);
    return (d.jobs || []).filter(j => j.isListed !== false).map(j => ({ id: j.id, title: j.title,
      location: [j.location, ...(j.secondaryLocations || []).map(s => s.location)].filter(Boolean).join("; ") + (j.isRemote ? " (remote)" : ""),
      published: j.publishedAt, url: j.jobUrl, text: j.descriptionPlain || "", pay: j.compensation?.compensationTierSummary || "" }));
  },
};

const norm = s => (s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const fmtET = iso => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";
const pretty = slug => slug.replace(/[-_.]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());

export function wanted(title) {
  if (!TITLE_INCLUDE.test(title) || TITLE_EXCLUDE.test(title)) return false;
  if (/program manager|project manager/i.test(title) && !/product|technical program/i.test(title) && PROGRAM_NOISE.test(title)) return false;
  // plain "project manager" is usually construction/engineering; keep only tech ones
  if (/project manager/i.test(title) && !/product|program/i.test(title) && !/\b(software|it|technical|technology|digital|data|ai|ml|platform|saas|cloud|implementation|agile|scrum|product)\b/i.test(title)) return false;
  return true;
}

// ---- sponsorship check from the job description -------------------------
export const NO_SPONSOR = /\b(?:not|unable to|cannot|can'?t|won'?t|will not|does not|do not|is not able to|are not able to|no)\s+(?:be able to\s+)?(?:provide|offer|support|sponsor|consider)\w*\s+(?:\w+\s+){0,5}?(?:visa|sponsorship|h-?1b|work authorization)|without\s+(?:the\s+)?(?:need(?:ing)?\s+(?:for\s+|of\s+)?|requir(?:e|es|ing)\s+(?:the\s+)?|need\s+for\s+)?(?:current\s+or\s+future\s+|now\s+or\s+in\s+the\s+future\s+|future\s+)?(?:employer\s+|employment\s+|visa\s+|immigration\s+|company\s+)?(?:visa\s+)?sponsorship|sponsorship\s+(?:is\s+)?not\s+(?:available|offered|provided|possible)|no\s+(?:visa\s+)?sponsorship|(?:u\.?s\.?|united states)\s+citizenship\s+(?:is\s+)?required|must\s+be\s+(?:a\s+)?(?:u\.?s\.?|united states)\s+citizen|(?:active|current)\s+(?:\w+\s+)?(?:security\s+)?clearance\s+(?:is\s+)?required|(?:secret|ts\/sci|top secret)\s+clearance|must\s+be\s+(?:a\s+)?u\.?s\.?\s+persons?|u\.?s\.?\s+persons?\s+requirement|(?:only|solely)\s+(?:consider|hire|accept)\w*\s+(?:\w+\s+){0,3}?(?:u\.?s\.?\s+citizens|permanent\s+residents)|(?:not|unable\s+to)\s+(?:be\s+)?(?:able\s+to\s+)?(?:sponsor|support)\s+(?:\w+\s+){0,3}?(?:f-?1|opt|stem\s+opt|cpt)/i;
export const YES_SPONSOR = /\b(?:we|will|can|able to|do|does|happy to|open to)\s+(?:provide|offer|sponsor|support|consider)\w*\s+(?:\w+\s+){0,5}?(?:visas?|sponsorship|h-?1b)|(?:visa\s+)?sponsorship\s+(?:is\s+)?available|we\s+sponsor\s+visas/i;
export const plain = h => (h || "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&mdash;|&#8212;/g, "—").replace(/&ndash;|&#8211;/g, "–").replace(/&#39;|&rsquo;/g, "'").replace(/&nbsp;|&#160;/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
export async function sponsorship(j) {
  let text = j.text || "";
  if (!text && j.ats === "greenhouse") {
    try { text = (await getJSON(`https://boards-api.greenhouse.io/v1/boards/${j.company}/jobs/${j.id}`)).content || ""; } catch { }
  }
  text = plain(text);
  if (!j.pay && text) { const m = text.match(/\$\s?\d{2,3}(?:,\d{3}|\.\d+)?\s?[kK]?\s*(?:–|-|—|to)\s*\$?\s?\d{2,3}(?:,\d{3}|\.\d+)?\s?[kK]?(?:\s*(?:USD|per year|\/yr|annually))?/); if (m) j.pay = m[0].replace(/\s+/g, " "); }
  if (!text) return "unknown";
  if (NO_SPONSOR.test(text)) return "no";
  if (YES_SPONSOR.test(text)) return "yes";
  return "not mentioned";
}

// higher = better fit for a new-MBA PM candidate
function score(j) {
  const t = j.title.toLowerCase(); let s = 0;
  if (/product manager|product management/.test(t)) s += 4;
  else if (/product owner|technical program manager|product operations|product ops/.test(t)) s += 3;
  else if (/program manager/.test(t)) s += 2;
  else s += 1;
  if (/\b(associate|apm|rotational|mba)\b/.test(t)) s += 1.5;
  if (/\b(senior|sr\.?)\b/.test(t)) s += 1;
  if (/\b(iii|iv|lead)\b/.test(t)) s -= 0.5;
  if (/\b(ai|ml|data|platform|growth|payments?|fintech|consumer|marketplace|api|analytics)\b/.test(t)) s += 0.5;
  const ageH = (Date.now() - Date.parse(j.published)) / 3600e3;
  s += ageH < 1 ? 1.5 : ageH < 3 ? 1 : ageH < 12 ? 0.5 : 0;
  if (j.pay) s += 0.3;
  if (/remote/i.test(j.location)) s += 0.3;
  if (j.visa === "yes") s += 1;
  if (j.pastSponsor) s += 0.7;
  return Math.round(s * 10) / 10;
}

async function createDigest(jobs, dropped) {
  const repo = process.env.GITHUB_REPOSITORY, token = process.env.GITHUB_TOKEN, owner = process.env.GITHUB_REPOSITORY_OWNER;
  const age = j => { const m = Math.round((Date.now() - Date.parse(j.published)) / 60000); return m < 120 ? `${m} min` : `${Math.round(m / 60)} h`; };
  const esc = s => (s || "").replace(/\|/g, "/").replace(/\n/g, " ");
  const rows = jobs.slice(0, DIGEST_ROWS).map((j, i) => `| ${i + 1} | [${esc(j.title)}](${j.url}) | ${esc(pretty(j.company))} | ${esc(j.location).slice(0, 60) || "n/a"} | ${age(j)} ago | ${esc(j.pay) || ""} | ${j.visa === "yes" ? "✅ sponsors" : j.visa === "unknown" ? "?" : "not mentioned"}${j.pastSponsor ? ` · past PM H-1B (${j.pastSponsor})` : ""} | ${j.ats} | ${NEW_BOARDS.has(`${j.ats}:${j.company}`) ? "LinkedIn (new company)" : "company list"} |`);
  const body = [
    `**${jobs.length} new matching jobs** this run, newest first.` + (dropped.length ? ` ${dropped.length} more were left out because the description says no visa sponsorship or requires US citizenship/clearance.` : ""), "",
    `| # | Role | Company | Location | Posted | Pay | Visa | Board | Found via |`, `|---|---|---|---|---|---|---|---|---|`, ...rows,
    jobs.length > DIGEST_ROWS ? `\n_${jobs.length - DIGEST_ROWS} lower-ranked matches not shown._` : "", "",
    `<details><summary>Job keys</summary>\n\n${jobs.slice(0, DIGEST_ROWS).map(j => "`" + j.key + "`").join(" ")}\n</details>`, "",
    owner ? `@${owner}` : "",
  ].join("\n");
  const title = `${jobs.length} new PM jobs · ${fmtET(new Date().toISOString())} · newest: ${jobs[0].title} @ ${pretty(jobs[0].company)}`.slice(0, 250);
  if (!repo || !token) { console.log("DRY RUN\n" + title + "\n" + body.split("\n").slice(0, 45).join("\n")); return true; }
  const r = await fetch(`https://api.github.com/repos/${repo}/issues`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "job-watch" },
    body: JSON.stringify({ title, body, labels: ["digest"] }),
  });
  if (!r.ok) { console.error("Issue failed:", r.status, await r.text()); return false; }
  return true;
}

// boards discovery added in the last 2 hours (from discovered-log.json)
const NEW_BOARDS = new Set(fs.existsSync("discovered-log.json") ? Object.entries(JSON.parse(fs.readFileSync("discovered-log.json", "utf8"))).filter(([, t]) => Date.now() - t < 2 * 3600e3).map(([b]) => b) : []);
const SPONSORS = fs.existsSync("sponsors.json") ? JSON.parse(fs.readFileSync("sponsors.json", "utf8")).boards || {} : {};

async function main() {
  const companies = [...new Set([...readList("companies.txt"), ...readList("boards.txt"), ...readList("discovered.txt")])];
  const DRY = process.env.DRY_RUN === "1"; // test mode: ignore history, print instead of opening an issue
  if (DRY) delete process.env.GITHUB_TOKEN;
  let seen = !DRY && fs.existsSync("seen.json") ? JSON.parse(fs.readFileSync("seen.json", "utf8")) : {};
  if (seen.version !== 2) seen = { version: 2, jobs: {}, titles: seen.titles || {} }; // v2 stores matching jobs only
  const cutoff = Date.now() - MAX_AGE_HOURS * 3600e3;
  const fresh = []; const errors = [];
  let scanned = 0, ok = 0;
  const t0 = Date.now();

  await pool(companies, PARALLEL, async entry => {
    const [ats, slug] = entry.split(":");
    if (!readers[ats] || !slug) return;
    try {
      const jobs = await readers[ats](slug);
      scanned += jobs.length; ok++;
      for (const j of jobs) {
        if (!wanted(j.title) || !isUS(j.location)) continue;
        const t = Date.parse(j.published);
        if (isNaN(t) || t < cutoff) continue;
        const key = `${ats}-${slug}-${j.id}`;
        if (seen.jobs[key]) continue;
        seen.jobs[key] = Date.now();
        const dupKey = norm(j.title) + "|" + norm(slug);
        if (seen.titles[dupKey]) continue; // same role already reported under another id or location
        seen.titles[dupKey] = Date.now();
        fresh.push({ ...j, ats, company: slug, key });
      }
    } catch (e) { errors.push(`${entry}: ${e.message}`); }
  });

  await pool(fresh, 8, async j => { j.visa = await sponsorship(j); });
  const dropped = fresh.filter(j => j.visa === "no");
  const keep = fresh.filter(j => j.visa !== "no");
  for (const j of keep) { j.pastSponsor = SPONSORS[`${j.ats}:${j.company}`] || 0; j.score = score(j); }
  keep.sort((a, b) => Date.parse(b.published) - Date.parse(a.published)); // newest first, nothing cut
  let opened = 0;
  if (keep.length && await createDigest(keep, dropped)) opened = 1;
  dropped.forEach(j => console.log(`  dropped (no sponsorship): ${j.title} | ${j.company}`));

  const old = Date.now() - 60 * 86400e3;
  for (const m of [seen.jobs, seen.titles]) for (const k of Object.keys(m)) if (m[k] < old) delete m[k];
  if (!DRY) fs.writeFileSync("seen.json", JSON.stringify(seen));
  console.log(`Checked ${ok}/${companies.length} boards, ${scanned} jobs in ${Math.round((Date.now() - t0) / 1000)}s. New matches: ${fresh.length} (${dropped.length} dropped for sponsorship). Digest issues opened: ${opened}.`);
  keep.slice(0, 15).forEach(j => console.log(`  ${j.score}  [visa: ${j.visa}]  ${j.title} | ${j.company} | ${j.location}`));
  if (errors.length) console.log(`${errors.length} boards failed, e.g.:\n  ` + errors.slice(0, 10).join("\n  "));
}
// run only when executed directly (practice-sample.mjs imports the filters above)
import { pathToFileURL } from "node:url";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e); process.exit(1); });
