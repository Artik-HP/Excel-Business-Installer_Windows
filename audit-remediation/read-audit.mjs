import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const out = path.resolve('audit-remediation/evidence');
fs.mkdirSync(out, { recursive: true });
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const files = [...walk('audit-evidence'), ...walk('docs').filter(f => /\.(md|txt)$/.test(f)), ...fs.readdirSync('.').filter(f => /AUDIT|MATRIX/.test(f) && f.endsWith('.md'))];
const inventory = [], findings = [], failures = [];
for (const file of files) {
  const bytes = fs.readFileSync(file);
  const ext = path.extname(file).toLowerCase();
  const text = !['.png', '.zip'].includes(ext) ? bytes.toString('utf8') : null;
  let json = null, parseError;
  if (ext === '.json') try { json = JSON.parse(text); } catch (e) { parseError = e.message; }
  inventory.push({ file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), read: text === null ? 'binary metadata' : 'full text', parseError });
  if (ext === '.md') {
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      if ((/\|.*(❌|🟡|◐|⚪|🔵)/.test(line) || /^#{1,5} .*([A-Z]+[0-9-]+|ошиб|дефект|проблем|огранич|наход|рис|исправ|недоработ|Незаверш)/i.test(line)) && !/\|.*\b(src\/|src\\).*\b(fn\b|callback)/.test(line)) findings.push({ file, line: i + 1, text: line });
    });
  }
  if (json && (Array.isArray(json.results) || Array.isArray(json.testResults))) {
    for (const r of [...(json.results ?? []), ...(json.testResults ?? [])]) {
      if (r.status === 'FAIL' || r.status === 'failed') failures.push({ file, id: r.id, title: r.title ?? r.name, error: r.error ?? r.message, failures: r.assertionResults?.filter(a => a.status === 'failed') });
    }
  }
}
fs.writeFileSync(path.join(out, 'audit-inputs.json'), JSON.stringify(inventory, null, 2));
fs.writeFileSync(path.join(out, 'audit-extracted-findings.json'), JSON.stringify(findings, null, 2));
fs.writeFileSync(path.join(out, 'historical-failures.json'), JSON.stringify(failures, null, 2));
fs.writeFileSync(path.join(out, 'baseline-status.txt'), execFileSync('git', ['status', '--short'], { encoding: 'utf8' }));
const sourceFiles = [...walk('src'), ...walk('test'), ...walk('scripts'), ...walk('build'), ...walk('.github') , 'package.json', 'package-lock.json', 'electron-builder.cjs'];
fs.writeFileSync(path.join(out, 'baseline-source-hashes.json'), JSON.stringify(sourceFiles.map(file => ({ file, sha256: createHash('sha256').update(fs.readFileSync(file)).digest('hex') })), null, 2));
console.log(JSON.stringify({ files: inventory.length, bytesRead: inventory.reduce((s, f) => s + f.bytes, 0), markdownFindingRows: findings.length, historicalFailures: failures.length }));
for (const r of findings.filter(r => r.file.includes('READINESS') && !r.text.includes('fn:'))) console.log(JSON.stringify(r));
