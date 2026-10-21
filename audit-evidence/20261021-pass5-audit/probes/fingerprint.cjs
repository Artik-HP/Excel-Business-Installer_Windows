const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../..');
const rows=[];
function walk(relative) { const absolute=path.join(root,relative); if(!fs.existsSync(absolute))return; if(fs.statSync(absolute).isDirectory()){for(const name of fs.readdirSync(absolute).sort())walk(path.join(relative,name));}else rows.push({file:relative.replaceAll('\\','/'),bytes:fs.statSync(absolute).size,sha256:crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex')}); }
for(const file of ['src','test','scripts','docs','build','assets','package.json','package-lock.json','electron-builder.cjs','tsconfig.json','tsconfig.main.json','vite.config.ts','playwright.config.ts','vitest.config.ts','eslint.config.mjs'])walk(file);
const sha256=crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
const result={at:new Date().toISOString(),files:rows.length,sha256,manifest:rows};
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(result,null,2));
console.log(JSON.stringify({files:rows.length,sha256}));
