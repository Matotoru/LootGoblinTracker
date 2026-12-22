'use strict';

// Object coordinates only. Never learn from a player, waypoint or proximity visit.
const fs = require('node:fs');
const box = 'yellow-loot-boxes';
const boxModel = 0xc0323ac3;
const stash = 'hidden-packages';
// Only specific bagged items with a single matching item type in the guide.
const names = {weed:/^weed(?: stash| package)?$/i,lean:/^purple drank$/i,
  coke:/^cocaine(?: bags| stash)?$/i,meth:/^(?:crystal(?: meth)?|meth)(?: stash)?$/i,
  mushrooms:/^shrooms(?: stash)?$/i,pharma:/^pills(?: stash)?$/i,ecstacy:/^ecstasy$/i};
const stashTypes = new Map();
for (const row of Object.values(require('./world_placements.json'))) {
  if (row[0]!==stash) continue;
  for (const [,,,hash,name] of [row.slice(3,8),...row.slice(8)]) {
    const type = /^prop_am_com_drugs_([a-z]+)_bagged_/.exec(name)?.[1];
    if (names[type]) stashTypes.set(parseInt(hash.slice(-8),16),names[type]);
  }
}
const valid = p => Array.isArray(p) && p.length === 3 &&
  p.every(v => Number.isFinite(v) && Math.abs(v)<16384) &&
  (p[0] !== 0 || p[1] !== 0);
const gap = (p,q) => Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2]);

function calibration(file, pins) {
  const boxes = pins.filter(p=>p.subcat===box);
  const stashes = pins.filter(p=>p.subcat===stash);
  const records = new Map();
  let writable = true;

  // Require an isolated, still-unmeasured guide site on both sides of the match.
  function candidate(xyz,model) {
    if (!valid(xyz) || (model!==boxModel && !stashTypes.has(model))) return;
    const [x,y] = xyz;
    let chosen;
    for (const p of model===boxModel ? boxes : stashes) {
      const d = Math.hypot(p.wx-x,p.wy-y);
      if (d>24) continue;
      if (chosen || d>12 || p.model || p.wzVerified || Number.isFinite(p.wz)) return;
      chosen = p;
    }
    if (model!==boxModel && !stashTypes.get(model).test(chosen?.name?.split(' (')[0])) return;
    return chosen;
  }

  function flush() {
    if (!writable) return;
    try {
      fs.writeFileSync(file+'.tmp',JSON.stringify([...records.values()]));
      fs.renameSync(file+'.tmp',file);
    } catch (e) { console.warn('[map] Cannot persist object observations:',e.code); }
  }

  if (fs.existsSync(file)) {
    try {
      const data = JSON.parse(fs.readFileSync(file,'utf8'));
      if (!Array.isArray(data)) throw Error('Invalid observations');
      for (const record of data) {
        const model=record?.model;
        const p = candidate(record?.live,model);
        if (!p || p.id!==record.id || record.x!==p.wx || record.y!==p.wy ||
            records.has(p.id)) continue;
        const {id,x,y,live,conflict} = record;
        const saved = candidate(record.saved,model)===p && gap(record.saved,live)<=0.25 ? record.saved : null;
        records.set(id,{id,x,y,model,live,saved,conflict:!!conflict});
      }
    } catch {
      writable = false;
      records.clear();
      console.warn('[map] Unreadable observations preserved');
    }
  }

  function observe(msg) {
    const model=msg.model;
    if (!['object_looted','object_already_looted'].includes(msg.action) ||
        !Array.isArray(msg.subcats) || (model===boxModel ? msg.subcats.length!==1 || msg.subcats[0]!==box : !msg.subcats.includes(stash))) return false;
    const live=[msg.x,msg.y,msg.z];
    const p=candidate(live,model);
    if (!p) return false;
    const old=records.get(p.id);
    if (old && (old.conflict || (old.model===model && gap(old.live,live)<=0.25))) return false;
    if (old) old.conflict=true;
    else records.set(p.id,{id:p.id,x:p.wx,y:p.wy,model,live,saved:null,conflict:false});
    flush();
    return true;
  }

  function confirm(rows) {
    if (!records.size) return false;
    let changed=false;
    for (const row of rows) {
      const model=row?.subcat===box ? boxModel : row?.model;
      if (!row || row.siteId || (row.model && row.model!==model) ||
          (row.subcat!==box && !(row.subcat===stash && row.observationOnly && stashTypes.has(model)))) continue;
      const saved=[row.x,row.y,row.z];
      const p=candidate(saved,model);
      const record=p && records.get(p.id);
      if (!record || record.conflict) continue;
      if (record.model!==model || gap(saved,record.live)>0.25) record.conflict=true;
      else if (!record.saved) record.saved=saved;
      else continue;
      changed=true;
    }
    if (changed) flush();
    return changed;
  }

  function savedSite(row) {
    if (!row?.observationOnly || row.subcat!==stash || !stashTypes.has(row.model)) return;
    const pos=[row.x,row.y,row.z];
    const p=candidate(pos,row.model);
    const record=p && records.get(p.id);
    if (record?.saved && !record.conflict && record.model===row.model &&
        gap(pos,record.live)<=0.25 && gap(pos,record.saved)<=0.25) return p.id;
  }

  function updates() {
    return [...records.values()].filter(r=>r.saved && !r.conflict)
      .map(({id,x,y,saved:[wx,wy,wz]})=>({id,x,y,wx,wy,wz}));
  }

  function apply(list) {
    const changes=new Map(updates().map(p=>[p.id,p]));
    if (!changes.size) return list;
    return list.map(p=>{
      const site=changes.get(p.id);
      const model=records.get(p.id)?.model;
      if (!site || (p.subcat || p.c)!==(model===boxModel ? box : stash) || site.x!==p.wx || site.y!==p.wy) return p;
      const {wx,wy,wz}=site;
      return {...p,wx,wy,wz,gpsZ:wz,model,wzVerified:true,requiresSiteId:model!==boxModel,calibrationBase:[p.wx,p.wy,p.wz??null]};
    });
  }
  // A stale pre-loot packet must not re-award a rolled-back location via
  // the wider XY matcher, even when the original pin is only metres away.
  const unmeasured = new Map(stashes.filter(p=>!p.model && !p.wzVerified).map(p=>[p.id,p]));
  function blocksScan(hit,msg) {
    if (!hit || !['object_looted','object_already_looted'].includes(msg.action)) return false;
    if (stashTypes.has(msg.model) && hit.subcat!==stash) return true;
    const record = records.get(hit.id);
    if (record?.conflict) return true;
    const pin = unmeasured.get(hit.id);
    if (!pin) return false;
    const name=pin.name?.split(' (')[0];
    const type=stashTypes.get(msg.model);
    if (type && !type.test(name)) return true;
    if (!Object.values(names).some(re=>re.test(name))) return false;
    if (!type || msg.action==='object_already_looted') return true;
    return candidate([msg.x,msg.y,msg.z],msg.model)!==pin;
  }

  function status() {
    return new Map([...records.values()].map(r=>[r.id,r.conflict?'conflicting_objects':'awaiting_save']));
  }
  return {observe,confirm,updates,apply,status,savedSite,blocksScan};
}
module.exports={calibration};
