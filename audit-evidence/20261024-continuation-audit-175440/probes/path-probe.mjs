import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Database } from '../../../src/core/database.ts';
const ev = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(ev, '../..');
const stage = path.join(root, 'local-work/stages', path.basename(ev));
const results = [];
for (const label of ['temp-baseline', 't']) {
  const base = path.join(stage, label);
  await fs.mkdir(base, {recursive:true});
  const dir = await fs.mkdtemp(path.join(base, 'sf-independent-audit-'));
  const db = new Database(path.join(dir, 'source.sqlite'));
  const target = path.join(dir, 'target', 'backups', 'before-restore-1792830000000.sqlite');
  await fs.mkdir(path.dirname(target), {recursive:true});
  try {
    await db.backupTo(target);
    results.push({label, backupLength:target.length, tempLength:target.length+41, ok:true});
  } catch(error) {
    results.push({label, backupLength:target.length, tempLength:target.length+41, ok:false, message:error.message});
  } finally {
    db.close();
    if(path.dirname(dir)!==base || !path.basename(dir).startsWith('sf-independent-audit-')) throw Error('Unsafe cleanup');
    await fs.rm(dir, {recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
}
await fs.writeFile(path.join(ev,'logs/path-probe.json'), JSON.stringify(results,null,2));
console.log(JSON.stringify(results,null,2));
