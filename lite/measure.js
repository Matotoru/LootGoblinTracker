'use strict';
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const root=process.argv[2];
let raw=0, compressed=22;
for(const name of fs.readdirSync(root,{recursive:true})){
  const file=path.join(root,name);
  if(!fs.statSync(file).isFile()||name.startsWith('lite.profile'))continue;
  const data=fs.readFileSync(file);
  raw+=data.length;
  compressed+=Math.min(data.length,zlib.deflateRawSync(data,{level:9}).length)+76+Buffer.byteLength(name)*2;
}
if(compressed>5000000)throw Error('Lite exceeds the 5 MB compressed budget');
console.log('Installed bytes:',raw,'Estimated deflated ZIP bytes:',compressed);
