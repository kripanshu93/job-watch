const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const sleep = ms => new Promise(s => setTimeout(s, ms));
async function get(url) { for (let a = 0; a < 5; a++) { const r = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'en-US' } }); if (r.status === 429) { await sleep(5000 * (a + 1)); continue; } return { status: r.status, body: await r.text() }; } return { status: 429, body: '' }; }
const ids = [];
for (const start of [0, 10, 20, 30, 40]) {
  const r = await get(`https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=product%20manager&location=United%20States&geoId=103644278&f_TPR=r86400&sortBy=DD&start=${start}`);
  for (const m of r.body.matchAll(/jobPosting:(\d+)[\s\S]*?base-search-card__title">\s*([^<]+?)\s*<[\s\S]*?base-search-card__subtitle">[\s\S]*?>\s*([^<]+?)\s*</g)) ids.push([m[1], m[2], m[3]]);
  await sleep(1500);
}
const counts = { external: 0, easy: 0, unknown: 0 }; const hosts = {};
let dumped = false;
for (const [id, title, co] of ids.slice(0, 40)) {
  const r = await get(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}`);
  const code = (r.body.match(/id="applyUrl"[\s\S]{0,40}?<!--\s*"?([^"<]+)"?\s*-->/) || [])[1];
  let kind, link = '';
  if (code) { kind = 'external'; const u = code.match(/[?&]url=([^&"]+)/); link = u ? decodeURIComponent(u[1]) : code; try { const h = new URL(link).hostname.replace(/^www\./, ''); hosts[h] = (hosts[h] || 0) + 1; } catch {} }
  else if (/easy apply|apply-button--default|sign-in-modal.*apply/i.test(r.body) && /Easy Apply/i.test(r.body)) kind = 'easy';
  else { kind = 'unknown'; if (!dumped) { dumped = true; const i = r.body.search(/apply/i); console.log('UNKNOWN SAMPLE:', r.body.slice(Math.max(0, i - 200), i + 600).replace(/\s+/g, ' ')); } }
  counts[kind]++;
  console.log(`${kind.padEnd(8)} | ${title.slice(0, 50)} | ${co} | ${link.slice(0, 110)}`);
  await sleep(1500);
}
console.log('\nCOUNTS', JSON.stringify(counts), '\nHOSTS', JSON.stringify(hosts));
