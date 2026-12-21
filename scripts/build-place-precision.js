'use strict';

// Offline input: a flat directory of GTAVIMap datasets and the Open map's
// derived extra_pois.json. No changes to the vendor snapshots or player data.
const fs = require('node:fs');
const path = require('node:path');
const {scoopId} = require('../server/coordinate_feed');
const {pts} = require('../vendor/save-garage/ui/map/places.json');
const [dir, extraFile, output] = process.argv.slice(2);
if (!output) throw Error('Usage: node scripts/build-place-precision.js directory extra_pois.json output.json');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const extras = read(extraFile);
const records = new Map();
for (const dataset of read(path.join(dir, 'datasets.json')).datasets) {
  const groups = read(path.join(dir, path.basename(dataset.path)));
  if (!Array.isArray(groups)) continue;
  for (const group of groups) for (const p of group.markers || []) {
    if (!p.key || ![p.x,p.y,p.z].every(v => Number.isFinite(v) && Math.abs(v)<16384)) continue;
    const id = scoopId(p.key);
    records.set(id, records.has(id) ? null : p);
  }
}
const data = {
  source:'GTAVIMap by jeanropke https://jeanropke.github.io/GTAVIMap/ via Save Garage place IDs',
  places:{}, links:{}
};
const normalize = s => s.toLowerCase().replace(/[^a-z0-9]/g,'');
// Shop feeds append the neighborhood or station type to the same venue.
// Compare only within category after the mutual separation check below.
function venueName(cat, text) {
  let s = text.toLowerCase();
  if (cat==='trains') s=s.replace(/ (?:metro |train |metromover )?station$/, '');
  if (cat==='clothes') s=s.split(' - ')[0];
  if (cat==='gun-stores') s=s.replace(/&/g,'and');
  return normalize(s);
}
// Alternate Open event titles reviewed against the native event labels.
// These are only eligible after the same two-way isolation test as exact titles.
const eventTitles = [
  ['Informal Target Practice', /^(Zeke.*Target Practice|Redneck Shooting Party|Iguana Shooting Contest)/i],
  ['Influencer on the Bridge', /Influencer.*(Bridge|Overpass)/i],
  ['Polar Bear Protest', /^Polar Bear (Activists|Protest)/i],
  ['Bridge Jumpers', /^(Bridge Jump|People Jumping in the Water)$/i],
  ['Attempted Carjacking', /carjacking|try to steal your car|carjackers at gunpoint/i],
  ['Drunk on a Police Car', /^Drunk Man on a Police Car$/i],
  ['Bud the Alien Hunter', /^Bud (on the Train Tracks|the UFO Believer|and the Falling Satellite)$/i],
  ['Corrupt Police Shakedown', /^Corrupt Cops (Rob a Dealer|Shake Down a Driver)$/i],
  ['Broken-Down Car', /^(Car Broke Down|Lady with a Broken Car|Woman with a Broken-Down Car)$/i],
  ['Tow Truck Scuffle', /^Tow Truck Road Rage$/i],
  ['Overpass Vandals', /^Overpass (Droppings|Tyre Throwers)$/i],
  ['Chimpanzee Sanctuary Protest', /^Anti-Chimpanzee Sanctuary Protesters$/i],
  ['Drive-Thru Argument', /^Drive-Thru (Drama|Karen)$/i],
  ['Drunken Sea Captain', /^Jimmy the Drunk Sea Captain$/i],
  ['Couch Trap', /with a couch/i],
];
const distance = (pin,p) => Math.hypot(pin.wx-p.x,pin.wy-p.y);
const counts = {};
for (const [cat,b] of Object.entries(pts)) {
  if (cat==='scoops') continue; // Updated separately by coordinate_feed.
  const targets = [];
  b.id.forEach((id,i)=>{
    const p = records.get(id);
    if (!p) return;
    const xyz = [p.x,p.y,p.z];
    // Require agreement with all three rounded components, not just a hash.
    if (xyz.some((v,j)=>Math.abs(v-b.p[i*3+j])>0.501)) return;
    (data.places[cat] ??= {})[id] = xyz.map(v=>+v.toFixed(3));
    targets.push({id,x:p.x,y:p.y,title:b.t?.[i] || b.s?.[i] || ''});
  });
  const pins = extras.filter(p=>p.subcat===cat && p.replacesPlaces);
  if (!pins.length || ['easter-eggs','arcade','drone-races'].includes(cat)) continue;
  for (const pin of pins) {
    const [target,second] = targets.map(p=>({...p,d:distance(pin,p)})).sort((a,b)=>a.d-b.d);
    if (!target || target.d>16) continue;
    // Both sides must select one another with a large separation margin.
    const limit = Math.max(target.d+5,2*target.d);
    if (second?.d<limit || pins.some(q=>q!==pin && distance(q,target)<limit)) continue;
    const name = normalize(pin.name || '');
    const title = normalize(target.title);
    const venue = venueName(cat,target.title);
    const eventAlias = cat==='encounters' && (
      (title.length>=6 && normalize((pin.name || '').replace(/\s*\(.*\)$/,''))===title) ||
      eventTitles.some(([label,pattern])=>label===target.title && pattern.test(pin.name)));
    const sameName = eventAlias || (title.length>=5 && name===title) ||
      (['trains','clothes','gun-stores'].includes(cat) && venue.length>=4 && venue===venueName(cat,pin.name || ''));
    // Never use proximity alone for events. Multiple spawns can share a name.
    if (cat==='encounters' && !sameName) continue;
    const fixedObject = ['safes','hoops','bus-stops'].includes(cat) && target.d<=12;
    const part = cat==='wyman' && /(\d\/\d)$/.test(pin.name) &&
      target.title.endsWith(pin.name.slice(-3)) && title.includes(normalize(pin.name.split(' part ')[0]).replace(/^\d+/, ''));
    if (!sameName && !fixedObject && !part) continue;
    if (Object.hasOwn(data.links,pin.id)) throw Error('Duplicate pin ID: '+pin.id);
    data.links[pin.id] = [cat,target.id,pin.wx,pin.wy];
    counts[cat]=(counts[cat]||0)+1;
  }
}
const n = Object.values(data.places).reduce((n,b)=>n+Object.keys(b).length,0);
if (n<5000 || Object.keys(data.links).length<400) throw Error('Incomplete placement data');
fs.writeFileSync(output,JSON.stringify(data)+'\n');
console.log({places:n, links:Object.keys(data.links).length, counts});
