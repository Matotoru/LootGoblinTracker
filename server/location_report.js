'use strict';

// Snapshot of unresolved guide positions. No player, account or save data.
const fs = require('node:fs');
const {coordinates} = require('./coordinate_feed');
const {linkedPosition}=require('./place_positions');
const precision = require('./place_precision.json');
const placements = require('./world_placements.json');
const boxes = require('./verified_containers.json');
const details = require('./collection_details.json');

const groups = new Set(['encounters','easter-eggs','cards','treasures','hidden-packages',
  'clothing-pickups','yellow-loot-boxes','scoops']);
const scenario = new Set(Object.values(details).flatMap(group=>Object.values(group.items||{})
  .filter(e=>e.worldGroup).flatMap(e=>e.pins.map(p=>p[4]))));

function pendingLocations(pins, observations = new Map()) {
  const pending=[];
  for (const p of pins) {
    const id=p.id, cat=p.c.startsWith('cardset:')?'cards':p.c;
    if (!groups.has(cat) && !p.reviewDiscovery) continue;
    if (p.calibrationBase || scenario.has(id)) continue;
    const link=precision.links[id];
    const site=placements[id];
    const direct=precision.places[cat]?.[id] || (cat==='treasures' && precision.places.kenton[id]);
    let xyz=(site?.[0]===cat && site.slice(3,6)) || direct ||
      (link?.[0]===cat && linkedPosition(link));
    if (cat==='yellow-loot-boxes') {
      const known=boxes[id];
      xyz=xyz || (known && [known.wx,known.wy]) || coordinates.boxes[id]?.slice(1) || coordinates.additional[id];
    }
    if (cat==='scoops') xyz=coordinates.observedScoops[id] || coordinates.scoops[id]?.slice(1);
    if (cat==='easter-eggs') xyz=xyz || coordinates.eggs[id]?.slice(1) || coordinates.extraEggs[id];
    if (id==='hidden-package-451') xyz=[-1262.2042,16.8273];
    if (xyz && p.wx===xyz[0] && p.wy===xyz[1]) continue;
    pending.push({id,category:cat,x:p.wx,y:p.wy,reason:observations.get(id) ||
      (cat==='encounters'?'scenario_unverified':'location_unverified')});
  }
  return pending;
}

function writeReport(file,pins,observations,encounterFamilies=[]) {
  const pending=pendingLocations(pins,observations);
  const data=JSON.stringify({count:pending.length,pending,encounterFamilies});
  if (fs.existsSync(file) && fs.readFileSync(file,'utf8')===data) return;
  fs.writeFileSync(file+'.tmp',data);
  fs.renameSync(file+'.tmp',file);
}

module.exports={pendingLocations,writeReport};
