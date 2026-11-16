import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const [name, command, ...args] = process.argv.slice(2);
if (!name || !command || !/^[a-z0-9-]+$/.test(name)) throw new Error('name command [args]');
const directory = path.resolve('audit-remediation/evidence');
fs.mkdirSync(directory, { recursive: true });
const log = fs.openSync(path.join(directory, name + '.log'), 'w');
const started = new Date();
const child = spawn(command, args, { stdio: ['ignore', log, log], windowsHide: true });
child.on('error', error => fs.writeSync(log, String(error)));
child.on('close', code => {
  fs.closeSync(log);
  const result = { name, command: [command, ...args], started: started.toISOString(), finished: new Date().toISOString(), exitCode: code };
  fs.writeFileSync(path.join(directory, name + '.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  console.log(fs.readFileSync(path.join(directory, name + '.log'), 'utf8').slice(-5000));
  process.exitCode = code ?? 1;
});
