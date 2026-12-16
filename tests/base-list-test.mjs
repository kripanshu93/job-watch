const UA = process.env.CONTACT_UA || 'JobWatchResearch/1.0 (personal job search script)';
const sleep = ms => new Promise(s => setTimeout(s, ms));
async function get(url, json = false) {
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
      if (r.status === 429) { await sleep(3000); continue; }
      return { status: r.status, body: json ? await r.json().catch(() => null) : await r.text() };
    } catch (e) { if (a === 2) return { status: 'ERR ' + e.message, body: json ? null : '' }; }
  }
  return { status: 429, body: json ? null : '' };
}
const wikiText = async page => {
  const r = await get(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(page)}&prop=wikitext&format=json&redirects=1`, true);
  return r.body?.parse?.wikitext?.['*'] || '';
};
const wikiLinks = async page => [...(await wikiText(page)).matchAll(/\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]/g)]
  .map(m => m[1].trim()).filter(n => !/^(File|Category|Image|Wikipedia|Template|Help|List of|Lists of)\b|:/i.test(n));

const sources = {};
sources['Wikipedia: California companies'] = await wikiLinks('List of California companies');
{
  const r = await get(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent('Lists of companies of the United States by state')}&prop=links&format=json&redirects=1`, true);
  const pages = (r.body?.parse?.links || []).map(l => l['*']).filter(p => /^List of .*compan/i.test(p));
  console.log(`State list pages found: ${pages.length}`);
  const names = [];
  for (const p of pages) { names.push(...await wikiLinks(p)); await sleep(200); }
  sources['Wikipedia: all state lists'] = names;
}
{
  const r = await get('https://www.sec.gov/files/rules/other/4-460list.htm');
  console.log(`SEC 4-460 page: HTTP ${r.status}, ${r.body.length} bytes, title: ${(r.body.match(/<title>([^<]*)/i) || [])[1]}`);
  console.log('  sample: ' + r.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(1500, 1900));
  sources['SEC 4-460 list'] = [...new Set(r.body.replace(/<[^>]+>/g, '\n').split('\n').map(s => s.trim())
    .filter(s => /^[A-Z0-9][A-Za-z0-9 .,&'-]{2,60}$/.test(s) && /[A-Z]{3}/.test(s)))];
}
for (const [label, page] of [['S&P 500', 'List of S&P 500 companies'], ['Russell 1000', 'Russell 1000 Index']]) {
  const t = await wikiText(page);
  sources[label] = t.split('\n|-').slice(1).map(row => {
    const m = row.match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/);
    return m ? (m[2] || m[1]) : '';
  }).filter(Boolean);
}
{
  const r = await get('https://www.sec.gov/files/company_tickers.json', true);
  console.log(`SEC company_tickers.json: HTTP ${r.status}`);
  sources['SEC all listed companies (covers Russell 3000)'] = r.body ? Object.values(r.body).map(c => c.title) : [];
  const i = await get('https://www.ishares.com/us/products/239710/ishares-russell-2000-etf/1467271812596.ajax?fileType=csv&fileName=IWM_holdings&dataType=fund');
  console.log(`iShares Russell 2000 CSV: HTTP ${i.status}, ${i.body.split('\n').length} lines`);
}

const STOP = /\b(the|inc|incorporated|corp|corporation|co|company|companies|holdings?|group|ltd|limited|llc|plc|lp|nv|sa|ag|se|class [a-z]|common stock|trust|bancorp|international|technologies|technology)\b/g;
const slugs = name => {
  const base = name.toLowerCase().replace(/\(.*?\)/g, '').replace(/&/g, ' and ').replace(/[.,'’]/g, '')
    .replace(STOP, ' ').replace(/[^a-z0-9 ]/g, ' ').trim().replace(/\s+/g, ' ');
  if (!base || base.length < 2) return [];
  return [...new Set([base.replace(/ /g, ''), base.replace(/ /g, '-')])];
};
async function probe(slug) {
  const hits = [];
  const g = await get(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`, true);
  if (g.status === 200 && g.body?.jobs?.length) hits.push(`greenhouse:${slug}(${g.body.jobs.length})`);
  const l = await get(`https://api.lever.co/v0/postings/${slug}?mode=json&limit=1`, true);
  if (l.status === 200 && Array.isArray(l.body) && l.body.length) hits.push(`lever:${slug}`);
  const a = await get(`https://api.ashbyhq.com/posting-api/job-board/${slug}`, true);
  if (a.status === 200 && a.body?.jobs?.length) hits.push(`ashby:${slug}(${a.body.jobs.length})`);
  return hits;
}
const SAMPLE = 250, summary = [], found = new Set();
for (const [label, rawNames] of Object.entries(sources)) {
  const names = [...new Set(rawNames)];
  const sample = names.length <= SAMPLE ? names : [...names].sort(() => Math.random() - 0.5).slice(0, SAMPLE);
  let hitNames = 0; const examples = [];
  const queue = sample.map(n => [n, slugs(n)]);
  const worker = async () => {
    while (queue.length) {
      const [n, ss] = queue.shift(); let hit = [];
      for (const s of ss) { hit = hit.concat(await probe(s)); if (hit.length) break; }
      if (hit.length) { hitNames++; hit.forEach(h => found.add(h.replace(/\(.*$/, ''))); if (examples.length < 12) examples.push(`${n} -> ${hit.join(', ')}`); }
    }
  };
  const t = Date.now(); await Promise.all(Array.from({ length: 15 }, worker));
  const rate = sample.length ? hitNames / sample.length : 0;
  summary.push(`${label}: ${names.length} names | sample ${sample.length} | ${hitNames} on GH/Lever/Ashby (${(rate * 100).toFixed(1)}%) | est. full: ~${Math.round(rate * names.length)} | ${Math.round((Date.now() - t) / 1000)}s`);
  console.log(`\n=== ${label} ===\n${summary.at(-1)}\n  e.g. ${names.slice(0, 5).join('; ')}\n` + examples.map(e => '  + ' + e).join('\n'));
}
console.log('\nSUMMARY\n' + summary.join('\n') + `\nDistinct boards found in samples: ${found.size}`);
