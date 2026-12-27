'use strict';

// Audit the actual pins after scenario overrides, aliases and source selection.
// Source coordinates do not prove that the in-game object is still there.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {loadOverlayPinsCatalog,loadLiveActionPins}=require('../server/live_action_matcher');
const {review}=require('./audit-map-positions');
const {coordinates,buildCoordinates}=require('../server/coordinate_feed');
const {linkedPosition,millportWatch,reynoldsPart,bottles,reviewedManualAnchor}=require('../server/place_positions');
const precision=require('../server/place_precision.json');
const placements=require('../server/world_placements.json');
const details=require('../server/collection_details.json');

function audit(root) {
  const extrasPath=path.resolve(root,'vendor/gta6-weapons-data/extra_pois.json');
  const cache=path.resolve(root,'server/map_coordinates_cache.json');
  assert.ok(fs.existsSync(extrasPath),'Missing extra_pois.json');
  if(fs.existsSync(cache)) Object.assign(coordinates,buildCoordinates(JSON.parse(fs.readFileSync(cache,'utf8'))));
  const header=fs.readFileSync(path.resolve(__dirname,'../plugin/cpp/collectible_hashes.h'),'utf8');
  const scanned=new Set([...header.matchAll(/\{0x([0-9a-f]{8})u,/ig)].map(m=>m[1].toLowerCase()));
  assert.ok(scanned.size > 0,'Cannot read collectible scan table');
  const pins=loadOverlayPinsCatalog(null,[],extrasPath);
  const live=new Map(loadLiveActionPins({extrasPath}).map(p=>[p.id,p]));
  const scenario=new Set(Object.values(details).flatMap(group=>Object.values(group.items||{})
    .filter(e=>e.worldGroup).flatMap(e=>e.pins.map(p=>p[4]))));
  const boxes=pins.filter(p=>p.c==='yellow-loot-boxes').map(p=>({...p,subcat:p.c}));
  const unresolved=new Set(review(boxes,coordinates).map(p=>p.id));
  const app=fs.readFileSync(path.resolve(__dirname,'../dashboard/app.js'),'utf8');
  const section=app.split("title: 'COLLECTIBLES',")[1].split("title: 'COLLECTIBLE CARDS'")[0];
  const filters=[...section.matchAll(/catIds: \[([^\]]+)\]/g)].map(m=>m[1].replaceAll("'","").split(', '));
  assert.ok(filters.length>=25);
  filters.push(['cards'],['wyman'],['easter-eggs'],['encounters']);
  return filters.map(cats=>{
    const rows=pins.filter(p=>cats.includes(p.c) || (cats[0]==='cards' && p.c.startsWith('cardset:')));
    assert.ok(rows.length,cats[0]);
    const missing=[];
    let tracked=0, byHash=0, both=0;
    const unboundIds=[], notScanned=[];
    for(const p of rows) {
      assert.ok(Number.isFinite(p.wx)&&Number.isFinite(p.wy),p.id);
      const action=live.get(p.id);
      if(p.gh) byHash++;
      if(p.gh && !scanned.has(p.gh)) notScanned.push(p.id);
      if(!p.gh && !action) unboundIds.push(p.id);
      if(action && p.gh) both++;
      if(action) {
        assert.deepEqual([action.wx,action.wy],[p.wx,p.wy],p.id);
        tracked++;
      }
      const cat=p.c.startsWith('cardset:')?'cards':p.c;
      const link=precision.links[p.id];
      const direct=precision.places[cat]?.[p.id] || (cat==='treasures' && precision.places.kenton[p.id]);
      const reviewed=p.id==='har1no' ? millportWatch : p.id==='wyman-car-013' ? reynoldsPart :
        cat==='bottles' ? bottles[p.id]?.slice(2) : null;
      const world=placements[p.id];
      const xyz=reviewedManualAnchor(p.id,cat,p.name) || (world?.[0]===cat && world.slice(3,6)) || reviewed || direct || linkedPosition(link);
      const matched=xyz && p.wx===xyz[0] && p.wy===xyz[1];
      if (scenario.has(p.id) || matched || (cat==='yellow-loot-boxes' && !unresolved.has(p.id)) ||
          (cat==='scoops' && (coordinates.scoops[p.id]||coordinates.observedScoops[p.id])) ||
          (cat==='easter-eggs' && (coordinates.eggs[p.id]||coordinates.extraEggs[p.id])) ||
          (p.id==='hidden-package-451' && p.wx===-1262.2042 && p.wy===16.8273)) continue;
      missing.push(p.id);
    }
    return {category:cats[0],total:rows.length,linked:rows.length-missing.length,pending:missing.length,liveXY:tracked,byHash,actionOnly:tracked-both,notScanned,
      withoutBinding:unboundIds.length,unboundIds,missing};
  });
}
if(require.main===module){
  const [root,out]=process.argv.slice(2);
  if(!out) throw Error('Usage: node scripts/audit-collectibles.js tracker-root new-report.json');
  const rows=audit(root);
  fs.writeFileSync(out,JSON.stringify(rows,null,2)+'\n',{flag:'wx'});
  for(const r of rows) console.log(r.category,r.total,r.linked,r.pending);
}
module.exports={audit};
