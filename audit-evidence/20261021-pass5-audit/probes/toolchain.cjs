const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const root=path.resolve(__dirname,'../../..');
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
const versions={};
for(const name of [...Object.keys(pkg.dependencies),...Object.keys(pkg.devDependencies)].sort())versions[name]=JSON.parse(fs.readFileSync(path.join(root,'node_modules',name,'package.json'),'utf8')).version;
console.log(JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,osRelease:os.release(),lockSha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'package-lock.json'))).digest('hex'),versions},null,2));
