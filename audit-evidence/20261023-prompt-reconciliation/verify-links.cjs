const fs=require('fs'),p=require('path'),crypto=require('crypto');
const root=p.resolve(__dirname,'../..'),ev=__dirname;
const docs=['HANDOFF.md','START_HERE.md','AGENTS.md','prompts/storeflow/README.md','prompts/storeflow/STOREFLOW_CONTINUATION_MASTER_PROMPT_2026-10-23.md','prompts/storeflow/STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md',...['REPORT.md','REVIEW.md','VERIFICATION.md','FUNCTION_MATRIX.md','REMAINING.md','EXTERNAL_RETENTION.md','CHECKPOINT.md'].map(n=>'audit-evidence/20261023-prompt-reconciliation/'+n)];
const refs=[];
for(const rel of docs){const file=p.join(root,rel),text=fs.readFileSync(file,'utf8').replace(/```[\s\S]*?```/g,'');for(const m of text.matchAll(/\[[^\]\n]+\]\((?:<([^>]+)>|([^\s)]+))\)/g)){let target=m[1]||m[2];if(/^(https?:|mailto:|codex:)/i.test(target))continue;target=target.split('#')[0].replace(/:\d+$/,'');if(!target)continue;const resolved=p.isAbsolute(target)?target:p.resolve(p.dirname(file),target);refs.push({file:rel,target,resolved,exists:fs.existsSync(resolved)});}}
const missing=refs.filter(x=>!x.exists);const result={at:new Date().toISOString(),documents:docs.length,references:refs.length,missing,allOk:missing.length===0,referencesDetail:refs};
fs.writeFileSync(p.join(ev,'LINKS.json'),JSON.stringify(result,null,2)+'\n');
const applied=fs.readFileSync(p.join(ev,'PROMPT.md')),source=fs.readFileSync(p.join(root,'prompts/storeflow/STOREFLOW_AUDIT_RECONCILIATION_PROMPT_2026-10-23.md'));
if(!applied.equals(source))throw Error('Saved executed prompt differs');
const manifest=JSON.parse(fs.readFileSync(p.join(root,'local-work/archives/20261023-prompt-reconciliation-final/MANIFEST.json'),'utf8'));
const diff=manifest.files.filter(x=>crypto.createHash('sha256').update(fs.readFileSync(p.join(root,x.path))).digest('hex')!==x.sha256).map(x=>x.path);
if(diff.length||missing.length)throw Error(JSON.stringify({missing,diff}));
const files=fs.readdirSync(ev).filter(n=>fs.statSync(p.join(ev,n)).isFile()&&n!=='ARTIFACTS.json').map(n=>{const b=fs.readFileSync(p.join(ev,n));return{file:n,bytes:b.length,sha256:crypto.createHash('sha256').update(b).digest('hex')};});
fs.writeFileSync(p.join(ev,'ARTIFACTS.json'),JSON.stringify({generatedAt:new Date().toISOString(),linksValid:true,snapshotMatchesCurrentSource:true,executedPromptCopyMatches:true,files},null,2)+'\n');
console.log(JSON.stringify({documents:docs.length,references:refs.length,missing:missing.length,snapshotMatchesCurrentSource:diff.length===0,executedPromptCopyMatches:true}));
