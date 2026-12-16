const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const sleep = ms => new Promise(s => setTimeout(s, ms));
async function get(url, json = false, timeout = 60000) {
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(timeout) });
      if (r.status === 429 || r.status === 503) { await sleep(5000 * (a + 1)); continue; }
      return { status: r.status, body: json ? await r.json().catch(() => null) : await r.text() };
    } catch (e) { if (a === 2) return { status: 'ERR ' + e.message, body: json ? null : '' }; }
  }
  return { status: 'retry-fail', body: json ? null : '' };
}
const BAD = new Set(['embed', 'jobs', 'api', 'v1', 'v0', 'static', 'assets', 'favicon.ico', 'robots.txt', 'sitemap.xml', 'search', 'apply', 'login', 'careers', 'job_board', 'boards']);
const slugOf = u => { try { const p = new URL(u.startsWith('http') ? u : 'https://' + u).pathname.split('/')[1]?.toLowerCase(); return p && !BAD.has(p) && /^[a-z0-9][a-z0-9._-]{1,60}$/.test(p) ? p : null; } catch { return null; } };

async function probe(ats, slug) {
  if (ats === 'greenhouse') { const g = await get(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`, true, 20000); return g.status === 200 && g.body?.jobs?.length ? g.body.jobs.length : 0; }
  if (ats === 'lever') { const l = await get(`https://api.lever.co/v0/postings/${slug}?mode=json`, true, 20000); return l.status === 200 && Array.isArray(l.body) ? l.body.length : 0; }
  const a = await get(`https://api.ashbyhq.com/posting-api/job-board/${slug}`, true, 20000); return a.status === 200 && a.body?.jobs?.length ? a.body.jobs.length : 0;
}
async function liveRate(ats, slugs, n = 200) {
  const sample = [...slugs].sort(() => Math.random() - 0.5).slice(0, n);
  let live = 0, jobs = 0; const q = [...sample];
  await Promise.all(Array.from({ length: 15 }, async () => { while (q.length) { const s = q.shift(); const c = await probe(ats, s); if (c) { live++; jobs += c; } } }));
  return { sample: sample.length, live, rate: sample.length ? live / sample.length : 0, avgJobs: live ? Math.round(jobs / live) : 0 };
}
const results = [];

// 1. Wayback Machine CDX: every archived board URL
const hosts = { greenhouse: ['boards.greenhouse.io', 'job-boards.greenhouse.io'], lever: ['jobs.lever.co'], ashby: ['jobs.ashbyhq.com'] };
const wayback = { greenhouse: new Set(), lever: new Set(), ashby: new Set() };
for (const [ats, hs] of Object.entries(hosts)) for (const h of hs) {
  const t = Date.now();
  const r = await get(`https://web.archive.org/cdx/search/cdx?url=${h}/&matchType=prefix&fl=original&collapse=urlkey&from=2023&limit=150000`, false, 180000);
  r.body.split('\n').forEach(l => { const s = slugOf(l.trim()); if (s) wayback[ats].add(s); });
  console.log(`Wayback ${h}: HTTP ${r.status}, ${r.body.split('\n').length} URLs, ${wayback[ats].size} distinct ${ats} slugs so far (${Math.round((Date.now() - t) / 1000)}s)`);
}
for (const ats of Object.keys(wayback)) { const lr = await liveRate(ats, wayback[ats]); results.push(`Wayback ${ats}: ${wayback[ats].size} slugs | live now ${lr.live}/${lr.sample} (${(lr.rate * 100).toFixed(0)}%) | est. live boards ~${Math.round(lr.rate * wayback[ats].size)} | avg ${lr.avgJobs} jobs`); }

// 2. Common Crawl (retry, several crawls)
const cc = { greenhouse: new Set(), lever: new Set(), ashby: new Set() };
const coll = await get('https://index.commoncrawl.org/collinfo.json', true);
const ids = (coll.body || []).slice(0, 3).map(c => c.id);
for (const id of ids) for (const [ats, hs] of Object.entries(hosts)) for (const h of hs) {
  const r = await get(`https://index.commoncrawl.org/${id}-index?url=${h}/*&output=json&fl=url&limit=50000`, false, 120000);
  r.body.split('\n').forEach(l => { try { const s = slugOf(JSON.parse(l).url); if (s) cc[ats].add(s); } catch { } });
  console.log(`CommonCrawl ${id} ${h}: HTTP ${r.status}, total ${ats} ${cc[ats].size}`);
  await sleep(2000);
}
for (const ats of Object.keys(cc)) { const newOnes = [...cc[ats]].filter(s => !wayback[ats].has(s)); results.push(`Common Crawl ${ats}: ${cc[ats].size} slugs, ${newOnes.length} not in Wayback`); }

// 3. Curvo Russell pages
for (const idx of ['russell-2000', 'russell-1000', 'russell-3000']) {
  const r = await get(`https://curvo.eu/backtest/en/market-index/${idx}`);
  const names = [...new Set([...r.body.matchAll(/>([A-Z][A-Za-z0-9&.,' -]{2,50}(?:Inc|Corp|Co|Ltd|Holdings|Group|Company|plc)\.?)</g)].map(m => m[1]))];
  results.push(`Curvo ${idx}: HTTP ${r.status}, ${r.body.length} bytes, ${names.length} company names found (e.g. ${names.slice(0, 5).join('; ')})`);
}

// 4. Newly funded companies: TechCrunch funding feeds
for (const feed of ['https://techcrunch.com/category/venture/feed/', 'https://techcrunch.com/tag/funding/feed/']) {
  const r = await get(feed);
  const titles = [...r.body.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/g)].map(m => m[1]);
  const raises = titles.filter(t => /raises|funding|series [a-e]|seed/i.test(t));
  results.push(`TechCrunch ${feed.split('/').slice(-3, -2)[0]}: HTTP ${r.status}, ${titles.length} items, ${raises.length} funding stories, e.g. ${raises.slice(0, 4).join(' | ')}`);
}
console.log('\nRESULTS\n' + results.join('\n'));
