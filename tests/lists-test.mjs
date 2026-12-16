for (const repo of ['pa-nuzz/company-dataset-']) {
  const r = await fetch(`https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`);
  const j = await r.json();
  console.log(`=== ${repo}: HTTP ${r.status}`);
  (j.tree || []).filter(f => f.type === 'blob').slice(0, 40).forEach(f => console.log(`  ${f.path} ${f.size}`));
  const info = await (await fetch(`https://api.github.com/repos/${repo}`)).json();
  console.log(`  updated ${info.pushed_at}, stars ${info.stargazers_count}, desc: ${info.description}`);
}
const s = await fetch('https://api.github.com/search/repositories?q=greenhouse+lever+ashby+companies+slugs&sort=updated&per_page=10');
const sj = await s.json();
console.log('\n=== Other public lists');
(sj.items || []).forEach(i => console.log(`  ${i.full_name} | ${i.stargazers_count}★ | ${i.pushed_at} | ${(i.description || '').slice(0, 90)}`));
