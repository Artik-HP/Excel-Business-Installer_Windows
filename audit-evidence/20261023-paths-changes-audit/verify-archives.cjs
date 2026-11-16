const fs=require('fs'),p=require('path'),crypto=require('crypto'),zlib=require('zlib'),{pipeline}=require('stream/promises'),{Writable}=require('stream'),cp=require('child_process');
const root=p.resolve(__dirname,'../..'),JSZip=require(p.join(root,'node_modules/jszip'));
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
(async()=>{const rows=[];for(const a of read(p.join(__dirname,'all-archives-and-patches.json')).filter(x=>x.category==='BACKUP_ARCHIVE')){
 const r={path:a.path,bytes:a.bytes,sha256:a.sha256};
 try{if(/\.zip$/i.test(a.path)){
   const z=await JSZip.loadAsync(fs.readFileSync(a.path),{checkCRC32:true});const names=Object.keys(z.files).filter(n=>!z.files[n].dir);r.format='ZIP';r.entries=names.length;r.crcValid=true;r.unsafeNames=names.filter(n=>/(^|[\\/])\.\.([\\/]|$)|^[\\/]|^[A-Z]:/i.test(n));
   const dir=p.dirname(a.path),candidates=[p.join(dir,'BASELINE.json'),p.join(dir,'baseline.json'),p.resolve(dir,'../baseline/storeflow.json')];
   for(const f of candidates){if(!fs.existsSync(f))continue;const j=read(f);if(!Array.isArray(j.files))continue;r.manifest=f;r.manifestFiles=j.files.length;r.manifestMismatches=[];
    for(const x of j.files){const name=x.path.replace(/\\/g,'/'),entry=z.file(name);if(!entry){r.manifestMismatches.push({path:x.path,status:'MISSING_ENTRY'});continue;}if(hash(await entry.async('nodebuffer'))!==x.sha256.toLowerCase())r.manifestMismatches.push({path:x.path,status:'HASH_DIFF'});}break;}
 }else{r.format='TAR.GZ';let bytes=0;await pipeline(fs.createReadStream(a.path),zlib.createGunzip(),new Writable({write(chunk,enc,cb){bytes+=chunk.length;cb();}}));r.gzipCrcValid=true;r.uncompressedBytes=bytes;const list=cp.execFileSync('tar',['-tf',a.path],{encoding:'utf8',maxBuffer:64*1024*1024});r.entries=list.split(/\r?\n/).filter(Boolean).length;}
 r.ok=!(r.manifestMismatches?.length||r.unsafeNames?.length);
 }catch(e){r.ok=false;r.error=String(e.message).slice(0,400);}rows.push(r);}
 fs.writeFileSync(p.join(__dirname,'archive-content-verification.json'),JSON.stringify(rows,null,2)+'\n');console.log(JSON.stringify({archives:rows.length,passed:rows.filter(x=>x.ok).length,zipManifests:rows.filter(x=>x.manifest).length,manifestFiles:rows.reduce((n,x)=>n+(x.manifestFiles||0),0),failures:rows.filter(x=>!x.ok)}));
})().catch(e=>{console.error(e);process.exitCode=1;});
