import { chromium } from 'playwright';
const qs = [
  ['Greenhouse', 'site:job-boards.greenhouse.io "Product Manager" "United States"'],
  ['Lever', 'site:jobs.lever.co "Product Manager" "United States"'],
  ['Ashby', 'site:jobs.ashbyhq.com "Product Manager" "United States"'],
];
const engines = [
  ['DuckDuckGo (past day)', q => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&df=d`],
  ['Bing (past day)', q => `https://www.bing.com/search?q=${encodeURIComponent(q)}&filters=ex1%3a%22ez1%22`],
];
const browser = await chromium.launch();
const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', locale: 'en-US' });
let total = 0;
for (const [ename, url] of engines) for (const [label, q] of qs) {
  const page = await ctx.newPage();
  try {
    await page.goto(url(q), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2500);
    const body = (await page.content()).toLowerCase();
    const blocked = /captcha|unusual traffic|are you a robot|anomaly|challenge/.test(body);
    const links = await page.$$eval('a', as => as.map(a => ({ h: a.href, t: a.textContent.trim() })));
    const jobs = [...new Map(links.filter(l => /greenhouse\.io|lever\.co|ashbyhq\.com/.test(decodeURIComponent(l.h)) && l.t.length > 8).map(l => [l.t, l])).values()];
    total += jobs.length;
    console.log(`\n=== ${ename} | ${label} ===\nBlocked: ${blocked ? 'YES' : 'no'}  Job results: ${jobs.length}`);
    jobs.slice(0, 8).forEach(j => console.log('  - ' + j.t.slice(0, 110)));
  } catch (e) { console.log(`\n=== ${ename} | ${label} ===\nERROR ${e.message.slice(0, 120)}`); }
  await page.close();
}
console.log(`\nSUMMARY: ${total} job results across ${engines.length * qs.length} searches`);
await browser.close();
