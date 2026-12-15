const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
async function get(url, opts = {}) {
  const t = Date.now();
  try {
    const r = await fetch(url, { ...opts, headers: { 'user-agent': UA, 'accept-language': 'en-US', ...(opts.headers || {}) }, signal: AbortSignal.timeout(30000) });
    const body = await r.text();
    return { status: r.status, body, ms: Date.now() - t, final: r.url };
  } catch (e) { return { status: 'ERR ' + e.message, body: '', ms: Date.now() - t }; }
}
const show = (name, r, extra) => console.log(`\n=== ${name} ===\nHTTP ${r.status} in ${r.ms}ms, ${r.body.length} bytes${r.final ? ' -> ' + r.final.slice(0, 90) : ''}\n${extra || r.body.slice(0, 300).replace(/\s+/g, ' ')}`);

// 1. LinkedIn guest search, past hour and past day, US
for (const tpr of ['r3600', 'r86400']) {
  for (const start of [0, 25]) {
    const r = await get(`https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent('product manager')}&location=United%20States&f_TPR=${tpr}&start=${start}`);
    const titles = [...r.body.matchAll(/base-search-card__title">\s*([^<]+?)\s*</g)].map(m => m[1]);
    const cos = [...r.body.matchAll(/base-search-card__subtitle">[\s\S]*?>\s*([^<]+?)\s*</g)].map(m => m[1]);
    const times = [...r.body.matchAll(/datetime="([^"]+)"[^>]*>\s*([^<]+?)\s*</g)].map(m => m[2]);
    show(`LinkedIn ${tpr} start=${start}`, r, `${titles.length} jobs\n` + titles.slice(0, 10).map((t, i) => `  - ${t} | ${cos[i] || ''} | ${times[i] || ''}`).join('\n'));
    await new Promise(s => setTimeout(s, 3000));
  }
}
// 2. Workable global search
{
  const r = await get('https://jobs.workable.com/api/v1/jobs?query=product%20manager&location=United%20States');
  let extra; try { const j = JSON.parse(r.body); const jobs = j.jobs || j.results || []; extra = `${jobs.length} jobs, keys: ${Object.keys(j).join(',')}\n` + jobs.slice(0, 6).map(x => `  - ${x.title} | ${x.company?.title || x.company?.name || ''} | ${x.created || x.updated || x.publishedDate || ''}`).join('\n'); } catch { }
  show('Workable global search', r, extra);
}
// 3. ATS sitemaps
for (const u of ['https://job-boards.greenhouse.io/sitemap.xml', 'https://boards.greenhouse.io/sitemap.xml', 'https://jobs.lever.co/sitemap.xml', 'https://jobs.ashbyhq.com/sitemap.xml', 'https://apply.workable.com/sitemap.xml', 'https://jobs.smartrecruiters.com/sitemap.xml']) {
  const r = await get(u); const locs = (r.body.match(/<loc>/g) || []).length;
  show('Sitemap ' + u, r, `${locs} <loc> entries; sample: ${(r.body.match(/<loc>[^<]+/g) || []).slice(0, 3).join(' ')}`);
}
// 4. Common Crawl index: count distinct board slugs
{
  const c = await get('https://index.commoncrawl.org/collinfo.json');
  let id; try { id = JSON.parse(c.body)[0].id; } catch { }
  console.log(`\n=== Common Crawl latest index: ${id} (HTTP ${c.status}) ===`);
  if (id) for (const host of ['jobs.ashbyhq.com', 'jobs.lever.co', 'job-boards.greenhouse.io']) {
    const r = await get(`https://index.commoncrawl.org/${id}-index?url=${host}/*&output=json&fl=url&limit=20000`);
    const slugs = new Set(r.body.split('\n').map(l => { try { return new URL(JSON.parse(l).url).pathname.split('/')[1]; } catch { return null; } }).filter(Boolean));
    console.log(`  ${host}: HTTP ${r.status}, ${slugs.size} distinct company slugs in first 20k URLs`);
  }
}
// 5. HiringCafe
{
  const r = await get('https://hiring.cafe/api/search-jobs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ size: 20, page: 0, searchState: { searchQuery: 'product manager', dateFetchedPastNDays: 1 } }) });
  show('HiringCafe search API', r);
}
// 6. Built In
{
  const r = await get('https://builtin.com/jobs?search=product%20manager&daysSinceUpdated=1');
  const t = [...r.body.matchAll(/data-id="job-card-title"[^>]*>([^<]+)</g)].map(m => m[1]);
  show('Built In past day', r, `${t.length} job titles: ${t.slice(0, 6).join(' | ')}`);
}
// 7. You.com free search (no key)
{
  const r = await get('https://api.ydc-index.io/search?query=' + encodeURIComponent('site:jobs.ashbyhq.com "Product Manager" "United States"'));
  show('You.com search (no key)', r);
}
