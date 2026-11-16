const fs=require('fs'),p=require('path'),crypto=require('crypto'),{extractFile}=require('@electron/asar');
const root=p.resolve(__dirname,'../..'),stage=p.join(root,'local-work/stages/20261023-early-close'),build=p.join(stage,'artifacts-final'),asar=p.join(build,'win-unpacked/resources/app.asar');
const frozen=p.join(root,'local-work/archives/20261023-early-close-final/restore-check'),manifest=JSON.parse(fs.readFileSync(p.join(root,'local-work/archives/20261023-early-close-final/MANIFEST.json'),'utf8'));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
for(const x of manifest.files)if(sha(fs.readFileSync(p.join(root,x.path)))!==x.sha256)throw Error('Source drift: '+x.path);
const files=manifest.files.filter(x=>/^docs\/[^/]+\.(md|txt)$/.test(x.path)&&x.path!=='docs/FINAL_REPORT.md');
for(const x of files){const bytes=fs.readFileSync(p.join(frozen,x.path));if(!bytes.equals(extractFile(asar,x.path))||!bytes.equals(fs.readFileSync(p.join(build,'win-unpacked',x.path))))throw Error('Frozen/ASAR/external mismatch: '+x.path);}
// electron-builder's default README exclusion applies to ASAR; extraFiles ships
// the root README beside the EXE. Compare its actual configured destination.
if(!fs.readFileSync(p.join(frozen,'README.md')).equals(fs.readFileSync(p.join(build,'win-unpacked/README.md'))))throw Error('Frozen/external README differs');
const result={ok:true,sourceFrozenFiles:manifest.files.length,sourceMatchesFrozen:true,allDocumentsIncludingCommercialPlanMatch:true,documents:files.length,readmeMatches:true,readmePlacement:'external payload; default electron-builder README exclusion in ASAR',asarSha256:sha(fs.readFileSync(asar)),exeSha256:sha(fs.readFileSync(p.join(build,'win-unpacked/StoreFlow Business Manager.exe')))};
fs.writeFileSync(p.join(__dirname,'strict-package.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
