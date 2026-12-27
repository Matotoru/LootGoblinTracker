'use strict';
// A matching physical phonebox is a GPS fact, not a certificate of a pickup,
// opened container, card reward, or persisted player progress.
const data=require('./reviewed_phone_positions.json');
const {rows}=data,cat='yellow-loot-boxes',own=(o,k)=>Object.hasOwn(o||{},k);
const validXYZ=a=>Array.isArray(a)&&a.length===3&&a.every(v=>Number.isFinite(v)&&Math.abs(v)<16384);
const exact=(a,b)=>validXYZ(a)&&validXYZ(b)&&a.every((v,i)=>v===b[i]);
const xyz=p=>[p?.wx,p?.wy,p?.wz],normalized=new WeakMap();
const unique=xs=>new Set(xs).size===xs.length;
if(data.version!==1||data.category!==cat||data.model64!=='f10697740c0407bd'||data.archetype32!=='186855ac'||
   rows.length!==149||rows.filter(r=>r.guid).length!==148||!['key','id'].every(k=>unique(rows.map(r=>r[k])))||
   !unique(rows.filter(r=>r.guid).map(r=>r.guid))||!unique(rows.filter(r=>r.xyz).map(r=>r.xyz.join(',')))||
   !rows.every(r=>typeof r.title==='string'&&r.title&&/^yellow_phone_[0-9a-f]{8}$/.test(r.key)&&validXYZ(r.anchor)&&
    (r.id===r.key?!own(r,'rawTitle'):typeof r.rawTitle==='string'&&r.rawTitle)&&
    (r.key==='yellow_phone_c9518437'?!own(r,'guid')&&!own(r,'xyz'):
     /^[0-9a-f]{16}$/.test(r.guid)&&r.guid!=='0000000000000000'&&r.key.endsWith(r.guid.slice(-8))&&validXYZ(r.xyz)&&
     r.xyz.every(v=>Math.fround(v)===v)&&exact(r.anchor,r.xyz.map(v=>Number(v.toFixed(3)))))))
  throw Error('Invalid reviewed phonebox locations');
const reserved=new Set(rows.map(r=>r.id));
const isReservedPhone=p=>p?.subcat===cat&&reserved.has(p.id);
function bindPhonePositions(pins,raw,coordinates){
  const toMap=arr=>{const out=new Map();for(const p of arr||[])if(reserved.has(p?.id))out.set(p.id,out.has(p.id)?null:p);return out;};
  const active=toMap(pins),sourceRows=toMap(raw),keyCounts=new Map(),bound=new Map();
  for(const [id,value] of Object.entries(coordinates?.boxes||{})){
    if(Array.isArray(value))keyCounts.set(value[0],(keyCounts.get(value[0])||0)+1);
  }
  for(const key of Object.keys(coordinates?.additional||{}))keyCounts.set(key,(keyCounts.get(key)||0)+1);
  for(const r of rows){
    const p=active.get(r.id);
    if(!r.guid||!isReservedPhone(p)||p.name!==r.title||keyCounts.get(r.key)!==1||
       !(exact(xyz(p),r.anchor)||exact(xyz(p),r.xyz)))continue;
    if(r.id===r.key){
      if(own(coordinates.boxes,r.id)||!own(coordinates.additional,r.key)||!exact(coordinates.additional[r.key],r.anchor))continue;
    }else{
      const a=coordinates.boxes?.[r.id],raw=sourceRows.get(r.id);
      if(own(coordinates.additional,r.id)||!Array.isArray(a)||a[0]!==r.key||!exact(a.slice(1),r.anchor)||
        !isReservedPhone(raw)||!(raw.name===r.rawTitle&&exact(xyz(raw),r.anchor)||
          normalized.get(raw)===r&&raw.name===r.title&&exact(xyz(raw),r.xyz)))continue;
    }
    bound.set(r.id,r);
  }
  return bound;
}
function applyPhonePositions(pins,raw,coordinates){
  const bound=bindPhonePositions(pins,raw,coordinates);
  return pins.map(p=>{
    const r=bound.get(p.id);if(!r)return p;
    const [wx,wy,wz]=r.xyz, result={...p,wx,wy,wz};normalized.set(result,r);return result;
  });
}
module.exports={bindPhonePositions,applyPhonePositions,isReservedPhone};
