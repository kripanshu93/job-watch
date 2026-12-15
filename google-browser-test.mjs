// One-time test: run the Google site: searches inside a real (headless) Chrome
// on GitHub's servers, so Google's page scripts run like in a normal browser.
import { chromium } from "playwright";

const searches = {
  "Greenhouse, Product Manager United States, past day": "site:job-boards.greenhouse.io Product Manager United States|qdr:d",
  "Lever, Product Manager United States, past day": "site:jobs.lever.co Product Manager United States|qdr:d",
  "Ashby, Product Manager United States, past day": "site:jobs.ashbyhq.com Product Manager United States|qdr:d",
  "Greenhouse, \"Product Manager\" \"United States\", past day": "site:job-boards.greenhouse.io \"Product Manager\" \"United States\"|qdr:d",
};
const JOB_LINK = /(job-boards\.greenhouse\.io|boards\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com)\/[a-z0-9._-]+\/[a-z0-9/_-]+/i;

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  locale: "en-US",
  viewport: { width: 1366, height: 800 },
});
const page = await context.newPage();
let answered = 0, blocked = 0;

for (const [label, spec] of Object.entries(searches)) {
  const [q, tbs] = spec.split("|");
  console.log(`\n=== ${label} ===`);
  try {
    await page.goto(`https://www.google.com/search?q=${encodeURIComponent(q)}&tbs=${tbs}&hl=en&gl=us`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(3000);
    const url = page.url();
    const text = await page.evaluate(() => document.body ? document.body.innerText.slice(0, 3000) : "");
    const isBlocked = /\/sorry\//.test(url) || /unusual traffic|not a robot/i.test(text);
    const isConsent = /consent\./.test(url) || /before you continue/i.test(text);
    const results = await page.$$eval("a h3", hs => hs.map(h => ({ title: h.innerText, href: h.closest("a")?.href || "" })));
    const jobs = results.filter(r => /greenhouse\.io|lever\.co|ashbyhq\.com/.test(r.href));
    const stats = await page.$eval("#result-stats", e => e.innerText).catch(() => "");
    if (isBlocked) blocked++; else if (jobs.length) answered++;
    console.log(`Final URL: ${url.slice(0, 90)}`);
    console.log(`Blocked (CAPTCHA): ${isBlocked ? "YES" : "no"}   Consent page: ${isConsent ? "YES" : "no"}   ${stats}`);
    console.log(`Job results on page 1: ${jobs.length}`);
    for (const j of jobs) {
      const m = j.href.match(JOB_LINK);
      console.log(`  - ${j.title.slice(0, 80)}  |  ${m ? m[0] : j.href.slice(0, 80)}`);
    }
    if (!jobs.length && !isBlocked) console.log(`Page text start: ${text.replace(/\s+/g, " ").slice(0, 300)}`);
  } catch (e) {
    console.log(`Failed: ${e.message.slice(0, 200)}`);
  }
  await page.waitForTimeout(6000);
}
await browser.close();
console.log(`\nSUMMARY: ${Object.keys(searches).length} searches, ${answered} returned job results, ${blocked} hit a CAPTCHA.`);
