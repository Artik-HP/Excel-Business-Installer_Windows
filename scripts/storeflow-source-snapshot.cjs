/* Local source/Git recovery only. Never reads user profiles or the working DB. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const JSZip = require('jszip');

const root = path.resolve(__dirname, '..');
const archiveRoot = path.join(root, 'local-work', 'archives');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const git = args => execFileSync('git', args, {cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: {...process.env, GIT_OPTIONAL_LOCKS: '0'}});
const slash = value => value.replace(/\\/g, '/');

function below(base, target) {
  return target.toLowerCase().startsWith(base.toLowerCase() + path.sep);
}

function safeArchiveDirectory(relative, mustExist) {
  if (!relative || path.isAbsolute(relative) || relative.includes(':')) throw new Error('Use a relative snapshot directory inside local-work/archives');
  const target = path.resolve(root, relative);
  if (!below(archiveRoot, target)) throw new Error('Snapshot must be a child of local-work/archives');
  for (let current = target; current && current.length >= root.length; current = path.dirname(current)) {
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error('Snapshot path must not contain links/junctions');
  }
  if (mustExist && (!fs.existsSync(target) || !fs.statSync(target).isDirectory())) throw new Error('Snapshot does not exist');
  if (!mustExist && fs.existsSync(target)) throw new Error('Snapshot already exists; use a new name or --check');
  return target;
}

function sourceFiles() {
  const allowedRoots = new Set(['src', 'test', 'scripts', 'docs', 'prompts', 'build', 'assets', 'server', 'license-manager', '.github', '.vscode']);
  const excluded = [];
  const included = [];
  const names = [...new Set(git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean))].sort();
  for (const original of names) {
    const name = slash(original);
    const parts = name.split('/');
    let reason;
    if (parts.includes('node_modules') || parts.includes('.git') || ['local-work', 'dist', 'release', 'test-results', 'playwright-report', 'audit-evidence', 'audit-remediation', 'audit-remediation-results', 'excel-audit', 'excel-remediation', 'excel-compatibility', 'functional-audit', 'modernization'].includes(parts[0])) reason = 'generated output, local data or historical evidence';
    if (parts.some(x => /^\.env(?:\.|$)|^id_(?:rsa|ed25519)$|^(?:credentials|secrets)(?:\.|$)/i.test(x)) || /\.(?:pem|pfx|p12|key|lnk)$/i.test(name)) reason = 'credential material or machine shortcut';
    if (/\.sqlite(?:-wal|-shm)?$/i.test(name) && !/^test\/fixtures\/[^/]+\.sqlite$/i.test(name)) reason = 'database outside synthetic test fixtures';
    if (parts.length > 1 && !allowedRoots.has(parts[0])) reason ??= 'outside source roots';
    if (parts.length === 1 && !/^\.[\w.-]+$|\.(?:md|json|cjs|mjs|js|ts|tsx|html|ps1|txt|yml|yaml)$/i.test(name)) reason ??= 'not a root source/configuration file';
    const file = path.resolve(root, original);
    if (!below(root, file) || !fs.existsSync(file)) reason = 'missing or outside project';
    if (!reason) {
      for (let current = file; current.length > root.length; current = path.dirname(current)) {
        if (fs.lstatSync(current).isSymbolicLink()) { reason = 'source path contains a link/junction'; break; }
      }
    }
    if (reason) { excluded.push({path: name, reason}); continue; }
    if (!fs.statSync(file).isFile()) { excluded.push({path: name, reason: 'not a regular file'}); continue; }
    included.push({path: name, bytes: fs.readFileSync(file)});
  }
  return {included, excluded};
}

async function verify(directory, restore) {
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'MANIFEST.json'), 'utf8'));
  const zipBytes = fs.readFileSync(path.join(directory, 'SOURCE.zip'));
  if (sha(zipBytes) !== manifest.archive.sha256) throw new Error('Source ZIP hash mismatch');
  const zip = await JSZip.loadAsync(zipBytes, {checkCRC32: true});
  const actualNames = Object.values(zip.files).filter(x => !x.dir).map(x => x.name).sort();
  const expectedNames = manifest.files.map(x => x.path).sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) throw new Error('Unexpected or missing ZIP entries');
  let restoredDirectory;
  if (restore) {
    restoredDirectory = path.join(directory, 'restore-check');
    if (fs.existsSync(restoredDirectory)) throw new Error('Restore-check directory already exists');
    fs.mkdirSync(restoredDirectory);
  }
  for (const file of manifest.files) {
    const target = path.resolve(directory, 'restore-check', file.path);
    if (path.isAbsolute(file.path) || file.path.includes('\\') || !below(path.join(directory, 'restore-check'), target)) throw new Error('Unsafe snapshot entry');
    const bytes = await zip.file(file.path).async('nodebuffer');
    if (bytes.length !== file.bytes || sha(bytes) !== file.sha256) throw new Error('Snapshot content differs: ' + file.path);
    if (restore) {
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, bytes, {flag: 'wx'});
      if (sha(fs.readFileSync(target)) !== file.sha256) throw new Error('Restored content differs: ' + file.path);
    }
  }
  for (const artifact of ['TRACKED.patch', 'REPOSITORY.bundle']) {
    if (sha(fs.readFileSync(path.join(directory, artifact))) !== manifest.artifacts[artifact].sha256) throw new Error('Snapshot artifact differs: ' + artifact);
  }
  git(['bundle', 'verify', path.join(directory, 'REPOSITORY.bundle')]);
  return {ok: true, files: manifest.files.length, zipCrcValid: true, allHashesMatch: true, bundleValid: true, restored: Boolean(restore), restoredDirectory};
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === '--check') {
    const directory = safeArchiveDirectory(args[1], true);
    console.log(JSON.stringify({directory, ...await verify(directory, false)}, null, 2));
    return;
  }
  if (args.length !== 2 || args[0] !== '--out') throw new Error('Usage: node scripts/storeflow-source-snapshot.cjs --out local-work/archives/<new-name> | --check local-work/archives/<name>');
  const directory = safeArchiveDirectory(args[1], false);
  const head = git(['rev-parse', 'HEAD']).trim();
  const branch = git(['branch', '--show-current']).trim();
  const status = git(['status', '--porcelain=v1', '-uall']);
  const {included, excluded} = sourceFiles();
  if (!included.some(x => x.path === 'package.json') || !included.some(x => x.path === 'src/main.ts')) throw new Error('Incomplete source selection');
  fs.mkdirSync(directory, {recursive: true});
  const zip = new JSZip();
  for (const file of included) zip.file(file.path, file.bytes);
  const zipBytes = await zip.generateAsync({type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: {level: 6}});
  fs.writeFileSync(path.join(directory, 'SOURCE.zip'), zipBytes, {flag: 'wx'});
  fs.writeFileSync(path.join(directory, 'TRACKED.patch'), git(['diff', '--binary', 'HEAD']), {flag: 'wx'});
  git(['bundle', 'create', path.join(directory, 'REPOSITORY.bundle'), '--all']);
  const manifest = {schemaVersion: 1, createdAt: new Date().toISOString(), project: root, head, branch, status, scope: 'Current source/configuration/tests/docs/prompts plus Git history; excludes profiles, working databases, binaries and historical evidence', syntheticFixtures: included.filter(x => /^test\/fixtures\/.*\.sqlite$/i.test(x.path)).map(x => x.path), files: included.map(x => ({path: x.path, bytes: x.bytes.length, sha256: sha(x.bytes)})), excluded, archive: {file: 'SOURCE.zip', bytes: zipBytes.length, sha256: sha(zipBytes)}, artifacts: Object.fromEntries(['TRACKED.patch', 'REPOSITORY.bundle'].map(n => {const b = fs.readFileSync(path.join(directory, n)); return [n, {bytes: b.length, sha256: sha(b)}];}))};
  fs.writeFileSync(path.join(directory, 'MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n', {flag: 'wx'});
  const verification = await verify(directory, true);
  const changed = manifest.files.filter(x => !fs.existsSync(path.join(root, x.path)) || sha(fs.readFileSync(path.join(root, x.path))) !== x.sha256).map(x => x.path);
  if (changed.length || git(['rev-parse', 'HEAD']).trim() !== head) throw new Error('Project changed while snapshot was being created: ' + changed.join(', '));
  fs.writeFileSync(path.join(directory, 'VERIFIED.json'), JSON.stringify({...verification, currentSourceMatches: true, headUnchanged: true, checkedAt: new Date().toISOString()}, null, 2) + '\n');
  fs.writeFileSync(path.join(directory, 'RESTORE.md'), `# Восстановление исходников StoreFlow

SOURCE.zip содержит зафиксированные исходники с выбранными untracked. Извлекать только в новую пустую папку и сверять каждый файл с MANIFEST.json. Зависимости и исполняемые пакеты создаются отдельно.

REPOSITORY.bundle сохраняет локальные Git refs и историю. В Windows у старых UI-доказательств есть длинные пути: обычный clone в глубоком каталоге может отказать. Используйте короткое новое назначение и настройку только новой копии:

    git clone --config core.longpaths=true --branch "${branch}" REPOSITORY.bundle NEW_EMPTY_CHECKOUT

После clone проверьте HEAD по MANIFEST.json. Затем наложите SOURCE.zip на эту новую частную копию и сверьте все SHA-256: именно ZIP задаёт captured dirty-исходники. TRACKED.patch поверх такого ZIP не применять. Patch — отдельная альтернатива только для tracked-изменений; untracked в нём нет.

Не восстанавливать поверх рабочего проекта или профилей. Рабочие БД, main/example, CURRENT.json, бинарники, исторические untracked evidence, установка и ярлыки в SOURCE.zip не входят. Bundle сохраняет Git-историю; исключения ZIP не переписывают исторические Git objects. Фикстуры test/fixtures/*.sqlite синтетические и перечислены в manifest.

Это локальный снимок исходников/Git, не независимый off-device backup. Параметр core.longpaths меняется только в новой восстановленной копии; глобальный Git и политики Windows не меняются.
`);
  console.log(JSON.stringify({directory, archive: manifest.archive, head, branch, ...verification}, null, 2));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
