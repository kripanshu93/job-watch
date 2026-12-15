const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const sleep = ms => new Promise(s => setTimeout(s, ms));
let n429 = 0, calls = 0;
async function get(url) {
  for (let a = 0; a < 4; a++) {
    calls++;
    const r = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'en-US' } });
    if (r.status === 429) { n429++; await sleep(4000 * (a + 1)); continue; }
    return { status: r.status, body: await r.text() };
  }
  return { status: 429, body: '' };
}
const dec = s => s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
const all = new Map();
const t0 = Date.now();
for (const kw of ['product manager', 'product owner', 'program manager', 'technical program manager', 'product operations']) {
  let got = 0;
  for (let start = 0; start < 300; start += 10) {
    const r = await get(`https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(kw)}&location=United%20States&geoId=103644278&f_TPR=r3600&sortBy=DD&start=${start}`);
    const cards = r.body.split('<li').slice(1);
    if (!cards.length) break;
    for (const c of cards) {
      const id = (c.match(/jobPosting:(\d+)/) || [])[1]; if (!id) continue;
      const title = dec((c.match(/base-search-card__title">([\s\S]*?)</) || [])[1] || '');
      const co = dec((c.match(/base-search-card__subtitle">[\s\S]*?>([\s\S]*?)</) || [])[1] || '');
      const loc = dec((c.match(/job-search-card__location">([\s\S]*?)</) || [])[1] || '');
      const ago = dec((c.match(/datetime="[^"]+"[^>]*>([\s\S]*?)</) || [])[1] || '');
      if (!all.has(id)) { all.set(id, { id, title, co, loc, ago, kw }); got++; }
    }
    await sleep(1500);
  }
  console.log(`"${kw}": ${got} new unique jobs in past hour`);
}
console.log(`\nTOTAL unique past-hour jobs: ${all.size} | requests ${calls} | 429s ${n429} | ${Math.round((Date.now() - t0) / 1000)}s`);
const list = [...all.values()];
list.slice(0, 40).forEach(j => console.log(`  - ${j.title} | ${j.co} | ${j.loc} | ${j.ago}`));
console.log('\n--- Detail pages (apply link + description) ---');
for (const j of list.slice(0, 6)) {
  const r = await get(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${j.id}`);
  const offsite = (r.body.match(/<code id="applyUrl"[^>]*><!--"([^"]+)"/) || [])[1];
  let apply = offsite ? decodeURIComponent((offsite.match(/url=([^&]+)/) || [])[1] || offsite) : 'Easy Apply / on LinkedIn';
  const desc = (r.body.match(/show-more-less-html__markup[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '';
  const text = desc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const spons = /sponsor|visa|authorized to work|work authorization/i.test(text);
  console.log(`  ${j.title} | ${j.co}\n    HTTP ${r.status}, description ${text.length} chars, mentions sponsorship/visa: ${spons}\n    apply: ${apply.slice(0, 140)}`);
  await sleep(1500);
}
