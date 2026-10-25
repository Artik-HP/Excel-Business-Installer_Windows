const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../..');
const delta = JSON.parse(fs.readFileSync(path.join(__dirname, 'patch-verification.json'), 'utf8'));
const source = [...delta.changed, ...delta.added].filter(file => file.endsWith('.md'));
const evidence = fs.readdirSync(__dirname).filter(file => file.endsWith('.md')).map(file => 'audit-evidence/20261024-next-stage/' + file);
const checked = [], failures = [];
for (const file of [...source, ...evidence]) {
  const absolute = path.join(root, file);
  const content = fs.readFileSync(absolute, 'utf8');
  for (const match of content.matchAll(/\[[^\]\n]*\]\(([^)\n]+)\)/g)) {
    let target = match[1].trim();
    if (target.startsWith('<')) target = target.slice(1, target.indexOf('>'));
    if (/^(?:https?:|mailto:|codex:|plugin:|#)/i.test(target)) continue;
    target = decodeURIComponent(target.split('#')[0]).replace(/:\d+$/, '');
    const resolved = path.isAbsolute(target) ? target : path.resolve(path.dirname(absolute), target);
    const exists = fs.existsSync(resolved);
    checked.push({file, target, exists});
    if (!exists) failures.push({file, target, resolved});
  }
}
const result = {ok:failures.length === 0, files:source.length + evidence.length, localLinks:checked.length, failures, checked};
fs.writeFileSync(path.join(__dirname, 'link-check.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ok:result.ok, files:result.files, localLinks:result.localLinks, failures}, null, 2));
if (!result.ok) process.exitCode = 1;
