"use strict";
// Development report only: current public/source catalogue, never player progress,
// save files, credentials, actual game runtime, or a release status percentage.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const {loadOverlayPinsCatalog,loadLiveActionPins}=require('../server/live_action_matcher');
const {pendingLocations}=require('../server/location_report');
const {reviewedCatalog}=require('../lite/completion_catalog');
const {genericCatalog}=require('../lite/generic_catalog');
const {encounterGroups}=require('../lite/encounter_catalog');
const {isReservedPhone,bindPhonePositions}=require('../server/phone_world_positions');
const {coordinates}=require('../server/coordinate_feed');
const sourceReviewCategories=new Set(['encounters','easter-eggs','cards','treasures','hidden-packages','clothing-pickups','yellow-loot-boxes','scoops']);
const category=c=>c.startsWith('cardset:')?'cards':c;
const distinct=(rows,what)=>{
  assert.ok(rows.every(r=>typeof r.id==='string'&&r.id.length>0),`${what} requires stable IDs`);
  const ids=new Set(rows.map(r=>r.id));
  assert.equal(ids.size,rows.length,`${what} IDs must be unique`);
  return ids;
};
function summarize({meta,pins,reviewed,generic,actions,pending,groups,phonePositions,phoneReservations}){
  assert.ok(meta?.ok===true && Array.isArray(meta.unnamedCollectibles) && Array.isArray(meta.standouts));
  const pinIds=distinct(pins,'map pin');
  const strictIds=distinct(reviewed.links,'strict binding');
  const genericIds=distinct(generic,'generic binding');
  distinct(actions,'live rule');distinct(pending,'pending location');
  assert.ok([...strictIds,...genericIds].every(id=>pinIds.has(id)));
  assert.ok([...strictIds].every(id=>!genericIds.has(id)));
  const byId=new Map(pins.map(p=>[p.id,p])),byCat=new Map();
  const empty=()=>({mapPins:0,strictTypedPins:0,genericTypedPins:0,liveRuleRows:0,liveManualOnly:0,liveMeasuredModelPins:0,sourceReviewScopePins:0,sourceReviewPending:null});
  for(const p of pins){const c=category(p.c);if(!byCat.has(c))byCat.set(c,empty());const r=byCat.get(c);r.mapPins++;
    if(sourceReviewCategories.has(c)||p.reviewDiscovery){r.sourceReviewScopePins++;r.sourceReviewPending??=0;}}
  for(const p of reviewed.links)byCat.get(category(byId.get(p.id).c)).strictTypedPins++;
  for(const p of generic)byCat.get(category(byId.get(p.id).c)).genericTypedPins++;
  for(const p of actions){assert.ok(pinIds.has(p.id));const r=byCat.get(category(byId.get(p.id).c));r.liveRuleRows++;
    if(phoneReservations.has(p.id)){assert.ok(!p.wzVerified&&!p.model,'manual-only phone must not be a measured live object');r.liveManualOnly++;}
    else if(p.wzVerified&&p.model)r.liveMeasuredModelPins++;}
  for(const p of pending){assert.ok(pinIds.has(p.id));const r=byCat.get(category(p.category));assert.ok(r&&r.sourceReviewScopePins>0);r.sourceReviewPending=(r.sourceReviewPending??0)+1;assert.ok(r.sourceReviewPending<=r.sourceReviewScopePins);}
  const eventsPins=pins.filter(p=>p.c==='encounters').length;
  const eventMembers=distinct(groups.flatMap(g=>g.pins),'reviewed event member');
  assert.ok([...eventMembers].every(id=>byId.get(id)?.c==='encounters'));
  const ordinary=reviewed.links.filter(r=>r.kind==='ordinaryRace');
  const ordinaryProof={routes:ordinary.length,cumulativePool:0,firstOrTypedWin:0,firstOnly:0,typedWinAndTime:0};
  for(const r of ordinary){
    if(r.pool&&r.contentId)ordinaryProof.cumulativePool++;
    else if(r.resultKey&&r.requiredStat)ordinaryProof.typedWinAndTime++;
    else if(r.resultKey&&r.fallbackStat)ordinaryProof.firstOrTypedWin++;
    else if(r.resultKey)ordinaryProof.firstOnly++;
    else throw Error('Unrecognized ordinary race proof type');
  }
  const photos={};
  for(const [g,v] of Object.entries(meta.collectionDetails||{})){
    const items=Object.entries(v.items||{}),missing=items.filter(([,row])=>!row.image).map(([id])=>id).sort();
    if(missing.length)photos[g]={itemRecords:items.length,missingFields:missing.length,ids:missing};
  }
  return {scope:'source catalog only; not in-game validation or percent complete',
    totals:{mapPins:pins.length,strictTypedPins:strictIds.size,genericTypedPins:genericIds.size,liveRuleRows:actions.length,
      liveManualOnly:actions.filter(p=>phoneReservations.has(p.id)).length,
      liveMeasuredModelPins:actions.filter(p=>!phoneReservations.has(p.id)&&p.wzVerified&&p.model).length,
      pendingSourcePositionReviews:pending.length},
    events:{physicalPins:eventsPins,sourceReviewPending:byCat.get('encounters')?.sourceReviewPending??null,
      provenLogicalGroups:groups.length,groupMemberPins:eventMembers.size,
      trackedLogicalEntries:eventsPins-eventMembers.size+groups.length},
    phoneGeometry:{reservedExistingPins:phoneReservations.size,exactSourcePositions:phonePositions.size},
    standout:{variants:meta.standouts.length,conditionalMissionPins:pins.filter(p=>p.c==='standouts'&&p.missionOnly===true).length},
    ordinaryRaceProof:ordinaryProof,
    unknownCollectibleIds:meta.unnamedCollectibles.length,
    gallery:{missingImageFields:Object.values(photos).reduce((n,g)=>n+g.missingFields,0),groups:photos},
    byCategory:Object.fromEntries([...byCat].sort(([a],[b])=>a.localeCompare(b)))};
}
function coverage(){
  const meta=JSON.parse(execFileSync(path.join(root,'runtime/python/python.exe'),['-B',path.join(root,'server/save_parser_bridge.py'),'--catalog-meta'],{cwd:root,maxBuffer:64*1024*1024}));
  const pins=loadOverlayPinsCatalog(meta),reviewed=reviewedCatalog(pins),groups=encounterGroups(pins);
  const generic=genericCatalog(pins.map(p=>({id:p.id,c:p.c,gameHash:p.gh||'',name:p.name,wx:p.wx,wy:p.wy,wz:p.wz??12})),reviewed);
  const raw=JSON.parse(fs.readFileSync(path.join(root,'vendor/gta6-weapons-data/extra_pois.json'),'utf8'));
  const phone=bindPhonePositions(pins.filter(p=>p.c==='yellow-loot-boxes').map(p=>({...p,subcat:p.c})),raw,coordinates);
  const actions=loadLiveActionPins(),reserved=new Set(pins.filter(p=>isReservedPhone({...p,subcat:p.c})).map(p=>p.id));
  assert.ok([...phone.keys()].every(id=>reserved.has(id)));
  return summarize({meta,pins,reviewed,generic,groups,actions,pending:pendingLocations(pins),phonePositions:phone,phoneReservations:reserved});
}
if(require.main===module)console.log(JSON.stringify(coverage(),null,2));
module.exports={coverage,summarize};
