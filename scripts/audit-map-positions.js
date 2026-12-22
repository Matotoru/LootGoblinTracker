'use strict';

// Offline review only. Supply an extracted tracker root and a new CSV path.
// Read public map data only, never load code or progress from the target.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {buildCoordinates,coordinates}=require('../server/coordinate_feed');
const {mapExtras}=require('../server/live_action_matcher');
const placements=require('../server/world_placements.json');
const verified=require('../server/verified_containers.json');

function review(points,table) {
  const ids=new Set();
  for (const p of points) {
    assert.ok(p.id && !ids.has(p.id),'Missing or duplicate ID: '+p.id);
    assert.ok(Number.isFinite(p.wx) && Number.isFinite(p.wy),'Invalid position: '+p.id);
    ids.add(p.id);
  }
  const boxes=points.filter(p=>p.subcat==='yellow-loot-boxes');
  const reference=[
    ...Object.entries(table.boxes).map(([id,[key,x,y,z]])=>({id,key,x,y,z})),
    ...Object.entries(table.additional).map(([key,[x,y,z]])=>({id:key,key,x,y,z})),
  ];
  const pending=[];
  for(const p of boxes) {
    const placement=placements[p.id];
    if (placement?.[0]===p.subcat && p.wx===placement[3] && p.wy===placement[4] && p.wz===placement[5]) continue;
    const pos=verified[p.id];
    const target=table.boxes[p.id]?.slice(1) || table.additional[p.id];
    if (pos && p.wx===pos.wx && p.wy===pos.wy && p.wz===pos.wz) continue;
    if (target && p.wx===target[0] && p.wy===target[1] && p.wz===target[2]) continue;
    let nearest, distance=Infinity;
    for(const other of boxes) {
      if(other===p) continue;
      const d=Math.hypot(p.wx-other.wx,p.wy-other.wy);
      if(d<distance) {distance=d; nearest=other.id;}
    }
    // A neighbor in the community map may itself be unverified. Report
    // independent candidates separately, never auto-merge based on this list.
    const nearby=reference.filter(q=>Math.hypot(q.x-p.wx,q.y-p.wy)<=20);
    const reason=pos||target ? 'position mismatch' :
      !nearby.length ? 'no reference within 20 m' :
      nearby.length>1 ? 'multiple references' : 'verify identity';
    pending.push({id:p.id,name:p.name,wx:p.wx,wy:p.wy,nearest,distance,reason,
      candidates:nearby.map(q=>q.key+' ('+q.id+', Z='+q.z+')').join(' | '),
      description:p.desc,photo:p.screenshotUrl});
  }
  return pending.sort((a,b)=>a.distance-b.distance || a.id.localeCompare(b.id));
}

if(require.main===module) {
  const [root,out]=process.argv.slice(2);
  if(!out) throw Error('Usage: node scripts/audit-map-positions.js tracker-root new-report.csv');
  const load=file=>JSON.parse(fs.readFileSync(path.resolve(root,file),'utf8'));
  const cache='server/map_coordinates_cache.json';
  if(fs.existsSync(path.resolve(root,cache))) Object.assign(coordinates,buildCoordinates(load(cache)));
  else Object.assign(coordinates,load('server/map_coordinates.json'));
  const points=mapExtras(load('vendor/gta6-weapons-data/extra_pois.json'));
  const rows=review(points,coordinates);
  const fields=['id','name','wx','wy','nearest','distance','reason','candidates','description','photo'];
  function cell(v) {
    if(typeof v==='number') return Number.isFinite(v)?String(v):'';
    const safe=String(v??'').replace(/^\s*[=+@-]/,"'$&").replaceAll('"','""');
    return '"'+safe+'"';
  }
  const csv=[fields.join(';'),...rows.map(row=>fields.map(k=>cell(row[k])).join(';'))];
  fs.writeFileSync(out,'\ufeff'+csv.join('\r\n'),{flag:'wx'});
  console.log({points:points.length,boxes:points.filter(p=>p.subcat==='yellow-loot-boxes').length,
    pending:rows.length,near4:rows.filter(r=>r.distance<=4).length,near20:rows.filter(r=>r.distance<=20).length});
}
module.exports={review};
