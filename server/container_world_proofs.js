'use strict';

// Authored positions, not completion flags. Existing active pin IDs, exact
// native source key and 3D anchor, and local CEntityDef proof are the only
// joins. No new nearest association, progress migration or visit-based credit.
const yellow = require('./reviewed_yellow_world_links.json');
const scoop = require('./reviewed_scoop_world_links.json');
const configs = Object.freeze({
  'yellow-loot-boxes': {descriptor:yellow, model:0xc0323ac3, full:'1beed6bac0323ac3', archetype:'8d1161f7', count:1123,
    pattern:/^yellow_box_[0-9a-f]{8}$/, source:'https://jeanropke.github.io/GTAVIMap/data/gtavi/native-yellow-loot-boxes.json'},
  scoops: {descriptor:scoop, model:0x75b22870, full:'30c4edff75b22870', archetype:'79782470', count:125,
    pattern:/^scoop_[0-9a-f]{8}$/, source:'https://jeanropke.github.io/GTAVIMap/data/gtavi/native-scoop-containers.json'},
});
const own = (o,k) => Object.hasOwn(o || {},k);
const hex = (v,n) => typeof v === 'string' && v.length===n && /^[0-9a-f]+$/.test(v);
const xyz = v => Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<16384);
const exact = (a,b) => xyz(a)&&xyz(b)&&a.every((n,i)=>n===b[i]);
const title = p => String(p?.name||p?.catName||p?.subcat||'');
const coordinatesOf = p => [p?.wx,p?.wy,p?.wz];
// Only actual output of this validated normalizer may reuse an in-process
// exact row. Raw JSON cannot claim normalized provenance; GC owns lifetime.
const normalizedProofs = new WeakMap();
function scoopId(key){
  let hash=0x811c9dc5;
  for(const byte of Buffer.from(key))hash=Math.imul(hash^byte,0x01000193);
  return (hash>>>0).toString(36);
}

function validateDescriptor(desc){
  const cfg=configs[desc?.category];
  if(!cfg || desc.version!==1 || desc.model64!==cfg.full ||
      desc.model32!==cfg.model || desc.archetype32!==cfg.archetype || desc.count!==cfg.count ||
      !Array.isArray(desc.rows)||desc.rows.length!==cfg.count||desc.provenance?.sourceURL!==cfg.source||
      !['sourceCacheSHA256','currentExtrasSHA256','localProofSHA256'].every(k=>hex(desc.provenance[k],64)))
    throw Error('Invalid reviewed container descriptor header');
  const ids=new Set(),keys=new Set(),guids=new Set(),positions=new Set();
  for(const row of desc.rows){
    let origin=false;
    if(desc.category==='scoops')origin=row?.origin==='scoop-fnv-key' &&
      row.id===scoopId(row.sourceKey||'') && row.rawTitle===row.title;
    else origin=row?.origin==='native-key' ? row.id===row.sourceKey && row.rawTitle===undefined :
      row?.origin==='current-legacy-key' && row.id!==row.sourceKey && typeof row.rawTitle==='string' && row.rawTitle.length>0;
    if(!row||typeof row.id!=='string'||!row.id.length||row.id.length>120||!cfg.pattern.test(row.sourceKey||'')||
       typeof row.title!=='string'||!row.title.length||!hex(row.guid,16)||row.guid==='0000000000000000'||
       !row.sourceKey.endsWith(row.guid.slice(-8))||!xyz(row.xyz)||!row.xyz.every(v=>Math.fround(v)===v)||
       !exact(row.anchor,row.xyz.map(v=>Number(v.toFixed(3))))||!origin)
      throw Error('Invalid reviewed container descriptor row');
    const p=row.xyz.join(' ');
    if(ids.has(row.id)||keys.has(row.sourceKey)||guids.has(row.guid)||positions.has(p))
      throw Error('Duplicate reviewed container descriptor identity');
    ids.add(row.id);keys.add(row.sourceKey);guids.add(row.guid);positions.add(p);
  }
  return desc;
}

function sourceFor(id,category,coordinateSource){
  if(!coordinateSource||typeof id!=='string')return null;
  if(category==='scoops'){
    // Keep independently observed Scoop sites out of this source-only path.
    if(own(coordinateSource.observedScoops,id)||!own(coordinateSource.scoops,id))return null;
    const row=coordinateSource.scoops[id];
    if(!Array.isArray(row)||row.length!==4||!configs.scoops.pattern.test(row[0]||'')||
       scoopId(row[0])!==id||!xyz(row.slice(1)))return null;
    return {origin:'scoop-fnv-key',key:row[0],anchor:row.slice(1)};
  }
  if(category!=='yellow-loot-boxes')return null;
  const a=own(coordinateSource.boxes,id),b=own(coordinateSource.additional,id);
  if(a===b)return null; // absent or conflicting dual namespace
  if(a){
    const row=coordinateSource.boxes[id];
    if(!Array.isArray(row)||row.length!==4||!configs[category].pattern.test(row[0]||'')||!xyz(row.slice(1)))return null;
    return {origin:'current-legacy-key',key:row[0],anchor:row.slice(1)};
  }
  const point=coordinateSource.additional[id];
  if(!configs[category].pattern.test(id)||!xyz(point))return null;
  return {origin:'native-key',key:id,anchor:point};
}
function uniqueById(rows){
  const map=new Map();
  for(const row of rows){
    if(typeof row?.id!=='string')continue;
    map.set(row.id,map.has(row.id)?null:row);
  }
  return map;
}

function bindContainerWorldRows({pins,rawExtras,coordinateSource,descriptors=[yellow,scoop]}={}){
  if(!Array.isArray(pins)||!Array.isArray(rawExtras)||!Array.isArray(descriptors))return new Map();
  // Reject duplicate GUID/ID/key across both descriptors, not just within a
  // category. If a single source changes, exclude only the affected live row.
  const validated=[],seenKinds=new Set(),seenIds=new Set(),seenKeys=new Set(),seenGuids=new Set();
  for(const d of descriptors){
    try { validateDescriptor(d); } catch { continue; }
    if(seenKinds.has(d.category))return new Map();
    seenKinds.add(d.category);validated.push(d);
    for(const row of d.rows){
      if(seenIds.has(row.id)||seenKeys.has(row.sourceKey)||seenGuids.has(row.guid))return new Map();
      seenIds.add(row.id);seenKeys.add(row.sourceKey);seenGuids.add(row.guid);
    }
  }
  const byPin=uniqueById(pins),byRaw=uniqueById(rawExtras),keyCounts=new Map();
  for(const pin of pins){
    if(!own(configs,pin?.subcat))continue;
    const src=sourceFor(pin.id,pin.subcat,coordinateSource);
    if(src)keyCounts.set(src.key,(keyCounts.get(src.key)||0)+1);
  }
  const out=new Map();
  for(const desc of validated)for(const row of desc.rows){
    const p=byPin.get(row.id),src=sourceFor(row.id,desc.category,coordinateSource);
    if(!p||p.subcat!==desc.category||title(p)!==row.title||!src||src.key!==row.sourceKey||
       src.origin!==row.origin||keyCounts.get(src.key)!==1||!exact(src.anchor,row.anchor)||
       !(exact(coordinatesOf(p),row.anchor)||exact(coordinatesOf(p),row.xyz)))continue;
    if(row.origin==='current-legacy-key'){
      // Guard the explicit current source mapping AND current raw source XYZ.
      // No claims about historical pre-mapping labels/photos/manual marks.
      const raw=byRaw.get(row.id);
      if(!raw||raw.subcat!==desc.category)continue;
      const original=raw.name===row.rawTitle&&exact(coordinatesOf(raw),row.anchor);
      const prior=normalizedProofs.get(raw);
      const normalized=prior?.id===row.id&&prior.key===row.sourceKey&&prior.guid===row.guid&&
        title(raw)===row.title&&exact(coordinatesOf(raw),row.xyz);
      if(!original&&!normalized)continue;
    }
    out.set(row.id,{row,category:desc.category,model:desc.model32});
  }
  return out;
}

function applyContainerWorldRows(pins,rawExtras,coordinateSource,{measured=false,descriptors=[yellow,scoop]}={}){
  if(!Array.isArray(pins))return pins;
  const bound=bindContainerWorldRows({pins,rawExtras,coordinateSource,descriptors});
  return pins.map(pin=>{
    const proof=bound.get(pin?.id);
    if(!proof)return pin;
    const [wx,wy,wz]=proof.row.xyz;
    const result={...pin,wx,wy,wz};
    normalizedProofs.set(result,{id:proof.row.id,key:proof.row.sourceKey,guid:proof.row.guid});
    // Only the production matcher calls measured=true after existing pin
    // normalization. Source-provided booleans are not accepted as proof.
    if(measured)Object.assign(result,{wzVerified:true,model:proof.model,requiresSiteId:false});
    return result;
  });
}
module.exports={configs,validateDescriptor,sourceFor,bindContainerWorldRows,applyContainerWorldRows};
