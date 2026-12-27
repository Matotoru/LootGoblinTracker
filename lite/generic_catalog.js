"use strict";
const fs=require('node:fs'),path=require('node:path');
const {rows}=require('../server/reviewed_completion_links.json');
const registry=new Set([...fs.readFileSync(path.join(__dirname,'../plugin/cpp/collectible_hashes.h'),'utf8')
  .matchAll(/\{0x([0-9a-f]{8})u,/gi)].map(m=>m[1].toLowerCase()));
const ordinaryCollectibles=new Set(['watches','doubloons','clothing-pickups','wyman']);
const stunts=new Set(['stunt-jumps','under-bridges','knife-flights']);
const ownership=new Map([['standouts','vehicle'],['unique-weapons','weapon'],['hunting','animal']]);
const ownershipKinds=new Set(ownership.values());
function genericCatalog(pins,reviewed){
  const restricted=new Set(reviewed.reserved),known=new Set(rows.flatMap(r=>r.hashes));
  const groups=new Map();
  for(const p of pins){
    if(restricted.has(p.id)||!/^[a-f0-9]{8}$/.test(p.gameHash||'')||known.has(p.gameHash))continue;
    const domain=ownership.get(p.c)||(stunts.has(p.c)?'stunt':ordinaryCollectibles.has(p.c)&&registry.has(p.gameHash)?'collectible':'');
    if(!domain)continue;
    const entry={id:p.id,category:p.c,hash:p.gameHash,title:p.name,xyz:[p.wx,p.wy,p.wz],domain};
    const group=groups.get(entry.hash)||[];
    group.push(entry);groups.set(entry.hash,group);
  }
  return [...groups.values()].flatMap(g=>g.length===1||
    g.every(p=>p.domain===g[0].domain&&p.category===g[0].category&&ownershipKinds.has(p.domain))?g:[]);
}
module.exports={genericCatalog};
