// One-time test: can GitHub's servers get Google results for site: job searches?
// Runs each search once and reports whether Google answered or blocked it.
const searches = {
  "Greenhouse, product manager, past hour": "site:job-boards.greenhouse.io \"product manager\"|qdr:h",
  "Greenhouse, product manager, past day": "site:job-boards.greenhouse.io \"product manager\"|qdr:d",
  "Greenhouse, \"Product Manager\" \"United States\", past day": "site:job-boards.greenhouse.io \"Product Manager\" \"United States\"|qdr:d",
  "Greenhouse, Product Manager United States, past day": "site:job-boards.greenhouse.io Product Manager United States|qdr:d",
  "Lever, Product Manager United States, past day": "site:jobs.lever.co Product Manager United States|qdr:d",
  "Ashby, Product Manager United States, past day": "site:jobs.ashbyhq.com Product Manager United States|qdr:d",
};
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const JOB_LINK = /(job-boards\.greenhouse\.io|boards\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com)\/[a-z0-9._-]+\/[a-z0-9/_-]+/gi;
let answered = 0, blockedCount = 0;
for (const [label, spec] of Object.entries(searches)) {
  const [q, tbs] = spec.split("|");
  const url = `https://www.google.com/search?q=${encodeURIComponent(q)}&tbs=${tbs}&hl=en`;
  console.log(`\n=== ${label} ===`);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" }, redirect: "follow" });
    const html = await r.text();
    const blocked = /unusual traffic|not a robot|recaptcha|\/sorry\//i.test(html) || /\/sorry\//.test(r.url);
    const consent = /consent\.google|before you continue/i.test(html) || /consent\./.test(r.url);
    const links = [...new Set((html.match(JOB_LINK) || []).map(l => l.toLowerCase()))];
    const companies = [...new Set(links.map(l => l.split("/")[1]))];
    if (blocked) blockedCount++; else if (links.length) answered++;
    console.log(`HTTP status: ${r.status}   final URL: ${r.url.slice(0, 80)}`);
    console.log(`Blocked by Google: ${blocked ? "YES" : "no"}   Consent page: ${consent ? "YES" : "no"}`);
    console.log(`Job links found: ${links.length}   Companies: ${companies.join(", ") || "none"}`);
    if (!links.length && !blocked) console.log(`First 300 characters of the page: ${html.replace(/\s+/g, " ").slice(0, 300)}`);
  } catch (e) {
    console.log(`Request failed: ${e.message}`);
  }
  await new Promise(r => setTimeout(r, 5000));
}
console.log(`\nSUMMARY: ${Object.keys(searches).length} searches, ${answered} returned job links, ${blockedCount} blocked.`);
