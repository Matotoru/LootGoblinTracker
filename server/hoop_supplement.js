'use strict';
const {isDeepStrictEqual}=require('node:util');
const {scoopId}=require('./coordinate_feed');
const proof=require('./reviewed_hoop_supplement.json');
const {rows}=require('./reviewed_completion_links.json');
const byId=new Map(proof.rows.map(r=>[r.id,r]));
const legacyIds=new Set(proof.legacyRows.map(r=>r.id));
const oldIds=new Set(rows.filter(r=>r.kind==='hoop'&&!byId.has(r.id)).map(r=>r.id));
function validHoopSupplement(row,p){
  const ref=byId.get(row.id);
  return !!ref&&isDeepStrictEqual(ref,row)&&scoopId(row.nativeKey)===row.id&&
    p.name===row.title&&p.c==='hoops'&&row.baseHash==='41f14d28'&&
    row.ownerHash==='5b5eeffe'&&row.rule==='story000-hoopscored-true';
}
function applyHoopSupplement(points){
  const hoops=points.filter(p=>p?.subcat==='hoops');
  const ids=new Set(points.map(p=>p?.id));
  // All or nothing. No silent replacement if the source feed changes.
  if(proof.version!==1||proof.rows.length!==11||oldIds.size!==89||
     hoops.length!==100||new Set(hoops.map(p=>p.id)).size!==100||
     !hoops.every(p=>oldIds.has(p.id)||legacyIds.has(p.id))||
     !proof.legacyRows.every(old=>isDeepStrictEqual(hoops.find(p=>p.id===old.id),old))||
     proof.rows.some(r=>ids.has(r.id)||scoopId(r.nativeKey)!==r.id))return points;
  return [...points.filter(p=>!legacyIds.has(p.id)),...proof.rows.map(r=>({
    id:r.id,name:r.title,subcat:'hoops',section:'ACTIVITIES',catName:'Basketball hoops',
    desc:'Exact physical placement and scored flag verified. Game index '+r.gameIndex+'.',
    region:'',wx:r.xyz[0],wy:r.xyz[1],wz:r.xyz[2],replacesPlaces:true
  }))];
}
module.exports={applyHoopSupplement,validHoopSupplement,hoopSupplementById:byId,legacyHoopIds:legacyIds,legacyHoopRows:proof.legacyRows};
