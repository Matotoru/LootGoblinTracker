'use strict';
const assert=require('node:assert/strict');
const {reviewedCatalog}=require('./completion_catalog');
const {loadOverlayPinsCatalog}=require('../server/live_action_matcher');
const {rows}=require('../server/reviewed_completion_links.json');
const catalog=loadOverlayPinsCatalog();
const pin=id=>structuredClone(catalog.find(p=>p.id===id));
const byKind=kind=>rows.find(r=>r.kind===kind&&r.status==='verified');
const result=reviewedCatalog(structuredClone(catalog));
assert.equal(result.reserved.length,2127);
assert.equal(result.links.length,2088);
const {rows:ordinaryRaces}=require('../server/reviewed_race_pool_links.json');
assert.equal(result.links.filter(r=>r.kind==='ordinaryRace').length,40);
for(const row of ordinaryRaces){
  const check=(p,d,links)=>assert.equal(reviewedCatalog([p],[],d).links.length,links,row.id);
  check(pin(row.id),[row],1);
  check(pin(row.id),[],0);
  check(pin(row.id),[row,row],0);
  for(const wrong of [{...row,pool:'ffffffff'},{...row,contentId:'ffffffffffffffff'},{...row,title:'Other route'},{...row,requiredStat:null}])
    check(pin(row.id),[wrong],0);
  const displaced=pin(row.id);displaced.wx+=.5;
  check(displaced,[row],0);
  assert.equal(displaced.gh,'');
}
const {rows:ordinaryLastRaces}=require('../server/reviewed_race_last_result_links.json');
assert.equal(ordinaryRaces.length,10);assert.equal(ordinaryLastRaces.length,29);
for(const row of ordinaryLastRaces){
  const check=(p,d,links)=>assert.equal(reviewedCatalog([p],[],[],d).links.length,links,row.id);
  check(pin(row.id),[row],1);check(pin(row.id),[],0);check(pin(row.id),[row,row],0);
  for(const wrong of [{...row,resultKey:'ffffffff'},{...row,authoredCourseId:'ffffffff'},
      {...row,title:'Other route'},{...row,requiredStat:null},{...row,pool:'ffffffff'},
      {...row,contentId:'ffffffffffffffff'}, {...row,fallbackStat:null},
      {...row,fallbackStat:{...row.fallbackStat,qualifier:'ffffffff'}},
      {...row,fallbackStat:{...row.fallbackStat,type:'u8'}},
      {...row,fallbackSwitchCase:{...row.fallbackSwitchCase,courseId:'ffffffff'}}])check(pin(row.id),[wrong],0);
  const displaced=pin(row.id);displaced.wx+=.5;check(displaced,[row],0);assert.equal(displaced.gh,'');
  const fake=pin(row.id);fake.gh=row.resultKey;
  const blocked=reviewedCatalog([fake],[],[],[]);
  assert.deepEqual(blocked,{reserved:[row.id],links:[]});assert.equal(fake.gh,'');
}
const {rows:statRaceRows}=require('../server/reviewed_race_stat_links.json');
assert.equal(statRaceRows.length,1);
{
  const row=statRaceRows[0],check=(p,d,links)=>assert.equal(reviewedCatalog([p],[],[],[],d).links.length,links,row.id);
  check(pin(row.id),[row],1);check(pin(row.id),[],0);check(pin(row.id),[row,row],0);
  for(const wrong of [{...row,resultKey:'ffffffff'},{...row,authoredCourseId:'ffffffff'},
    {...row,title:'Other route'},{...row,requiredStat:null},
    {...row,requiredStat:{...row.requiredStat,qualifier:'aad55c3d'}},
    {...row,requiredStat:{...row.requiredStat,type:'u8'}}])check(pin(row.id),[wrong],0);
  const displaced=pin(row.id);displaced.wx+=.5;check(displaced,[row],0);assert.equal(displaced.gh,'');
}
const collection=byKind('collection');
const stale=pin(collection.id);stale.wx+=0.1;
const blocked=reviewedCatalog([stale],[collection]);
assert.deepEqual(blocked,{reserved:[collection.id],links:[]});
assert.equal(stale.gh,'');
const duplicate=reviewedCatalog([pin(collection.id)],[collection,collection]);
assert.equal(duplicate.links.length,0);
const first=rows.find(r=>r.category==='reading'&&rows.filter(s=>s.hashes[0]===r.hashes[0]&&s.category==='reading').length>1);
const same=rows.find(r=>r!==first&&r.category==='reading'&&r.hashes[0]===first.hashes[0]);
assert.ok(first&&same);
const titles=[pin(first.id),pin(same.id)];
assert.equal(reviewedCatalog(structuredClone(titles),[first,same]).links.length,2);
const ambiguous=reviewedCatalog(titles,[{...first,scope:undefined},same]);
assert.equal(ambiguous.links.length,0);
assert.ok(titles.every(p=>p.gh===''));
const candidate=rows.find(r=>r.status==='candidate');
const manual=pin(candidate.id);
assert.deepEqual(reviewedCatalog([manual],[candidate]),{reserved:[candidate.id],links:[]});
assert.equal(manual.gh,'');
const drone=byKind('drone');
assert.equal(reviewedCatalog([pin(drone.id)],[{...drone,ownerHash:'5b5eeffe'}]).links.length,0);
assert.equal(reviewedCatalog([pin(drone.id)],[{...drone,hashes:['00000000']}]).links.length,0);
assert.equal(reviewedCatalog([pin(drone.id)],[{...drone,routeTitle:'Wrong route'}]).links.length,0);
const {rows:droneSupplement}=require('../server/reviewed_drone_route_supplement.json');
assert.equal(result.links.filter(r=>r.kind==='drone').length,42);
assert.equal(droneSupplement.length,8);
for(const row of droneSupplement){
  assert.equal(reviewedCatalog([pin(row.id)],[row]).links.length,1);
  for(const corrupt of [{...row,join:'unique-route-title-and-native-venue-mission-key'},
     {...row,parTimeMs:row.parTimeMs+1},{...row,parKey:'drone_par_1'},
     {...row,level:row.level===3?1:3},{...row,sourceTitle:'Wrong source'},
     {...row,observedTitle:'Wrong observed'}, {...row,nativeKey:'native_race_1'},
     {...row,ownerHash:'5b5eeffe'}, {...row,hashes:['00000000']}])
     assert.deepEqual(reviewedCatalog([pin(row.id)],[corrupt]),{reserved:[row.id],links:[]});
  if(row.previousMapping){
     const prior={...row,...row.previousMapping,join:'unique-route-title-and-native-venue-mission-key'};
     assert.deepEqual(reviewedCatalog([pin(row.id)],[prior]),{reserved:[row.id],links:[]});
  }
}
const range=byKind('shootingRange');
assert.equal(result.links.filter(r=>r.kind==='shootingRange').length,12);
assert.equal(result.links.filter(r=>r.kind==='shootingRange').reduce((n,r)=>n+r.hashes.length,0),42);
for(const corrupt of [{...range,ownerHash:'5b5eeffe'}, {...range,owner:'griffinhookrange'},
  {...range,hashes:range.hashes.slice(1)}, {...range,tiers:range.tiers.slice(1)},
  {...range,title:'Wrong title'}, {...range,nativeKey:drone.nativeKey}])
  assert.deepEqual(reviewedCatalog([pin(range.id)],[corrupt]),{reserved:[range.id],links:[]});
const rangePin=pin(range.id);
rangePin.name='Wrong title';
assert.deepEqual(reviewedCatalog([rangePin],[range]),{reserved:[range.id],links:[]});
const aggregate=pin('1xvx5md');
aggregate.gh='ab5f3da1';
assert.equal(reviewedCatalog([aggregate],[]).links.length,0);
assert.equal(aggregate.gh,'');
const {rows:kentonProof}=require('../server/reviewed_kenton_links.json');
assert.equal(result.links.filter(r=>r.category==='kenton').length,38);
assert.equal(kentonProof.length,41);
for(const row of kentonProof){
  const current=pin(row.id);
  const tested=reviewedCatalog([current],[row]);
  assert.deepEqual(tested.reserved,[row.id]);
  assert.equal(tested.links.length,row.status==='verified'?1:0);
  assert.equal(current.gh,row.status==='verified'?row.hashes[0]:'');
  const omitted=pin(row.id);
  assert.deepEqual(reviewedCatalog([omitted],[]),{reserved:[row.id],links:[]});
  assert.equal(omitted.gh,'');
  for(const mutate of [p=>p.gh='ffffffff',p=>p.name='Different title',p=>p.wz+=1]){
    const wrong=pin(row.id);mutate(wrong);
    assert.deepEqual(reviewedCatalog([wrong],[row]),{reserved:[row.id],links:[]});
    assert.equal(wrong.gh,'');
  }
  for(const corrupt of [{...row,hashes:['ffffffff']},{...row,nativeKey:'kenton_relic_fake'},
      {...row,preExistingIdentity:{...row.preExistingIdentity,detailPinId:'fake'}},
      {...row,sourceAliases:[]},{...row,coordinateDriftMeters:0,status:'verified'}])
    assert.deepEqual(reviewedCatalog([pin(row.id)],[corrupt]),{reserved:[row.id],links:[]});
}
const {rows:fmProof}=require('../server/reviewed_flamingo_meteorite_links.json');
assert.equal(result.links.filter(r=>r.category==='flamingos').length,125);
assert.equal(result.links.filter(r=>r.category==='meteorites').length,295);
assert.equal(fmProof.length,437);
for(const row of fmProof){
  const current=pin(row.id);
  const tested=reviewedCatalog([current],[row]);
  assert.deepEqual(tested.reserved,[row.id]);
  assert.equal(tested.links.length,row.status==='verified'?1:0);
  assert.equal(current.gh,row.status==='verified'?row.hashes[0]:'');
  const omitted=pin(row.id);
  assert.deepEqual(reviewedCatalog([omitted],[]),{reserved:[row.id],links:[]});
  assert.equal(omitted.gh,'');
  for(const mutate of [p=>p.gh='ffffffff',p=>p.name='Different title',p=>p.wz+=1]){
    const wrong=pin(row.id);mutate(wrong);
    assert.deepEqual(reviewedCatalog([wrong],[row]),{reserved:[row.id],links:[]});
    assert.equal(wrong.gh,'');
  }
  for(const corrupt of [{...row,hashes:['ffffffff']},{...row,nativeKey:'flamingo_fake'},
      {...row,preExistingIdentity:{...row.preExistingIdentity,detailPinId:'fake'}},
      {...row,sourceXYZ:[]},{...row,coordinateDriftMeters:0,status:'verified'}])
    assert.deepEqual(reviewedCatalog([pin(row.id)],[corrupt]),{reserved:[row.id],links:[]});
}
const dock050A=rows.find(r=>r.id==='hidden-package-054');
const dock050ADetail=require('../server/collection_details.json').flamingos.items['04baaa49'];
const dock050AImage='items/open-cy67h64j.webp';
assert.equal(dock050ADetail.image,dock050AImage);
assert.equal(dock050A.preExistingIdentity.image,dock050AImage);
assert.equal(result.links.find(r=>r.id===dock050A.id).hashes[0],'04baaa49');
const stale050A={...dock050A,preExistingIdentity:{...dock050A.preExistingIdentity,image:null}};
assert.deepEqual(reviewedCatalog([pin(dock050A.id)],[stale050A]),{reserved:[dock050A.id],links:[]});
try {
  dock050ADetail.image='items/other.webp';
  const stalePin=pin(dock050A.id);
  assert.deepEqual(reviewedCatalog([stalePin],[dock050A]),{reserved:[dock050A.id],links:[]});
  assert.equal(stalePin.gh,'');
} finally {
  dock050ADetail.image=dock050AImage;
}
const {rows:cardRows}=require('../server/reviewed_card_links.json');
const {rows:bottleRows}=require('../server/reviewed_bottle_links.json');
assert.equal(result.links.filter(r=>r.category.startsWith('cardset:')).length,482);
assert.equal(new Set(result.links.filter(r=>r.category.startsWith('cardset:')).map(r=>r.hashes[0])).size,480);
assert.equal(result.links.filter(r=>r.kind==='bottle').length,6);
for(const row of cardRows){
  const current=pin(row.id);
  const tested=reviewedCatalog([current],[row]);
  assert.deepEqual(tested.reserved,[row.id]);
  assert.equal(tested.links.length,row.status==='verified'?1:0);
  assert.equal(current.gh,row.status==='verified'?row.hashes[0]:'');
  const omitted=pin(row.id);
  assert.deepEqual(reviewedCatalog([omitted],[]),{reserved:[row.id],links:[]});
  assert.equal(omitted.gh,'');
  for(const mutate of [p=>p.gh='ffffffff',p=>p.name='Different title',p=>p.wz+=1]){
    const wrong=pin(row.id);mutate(wrong);
    assert.deepEqual(reviewedCatalog([wrong],[row]),{reserved:[row.id],links:[]});
  }
  for(const corrupt of [{...row,hashes:['ffffffff']},{...row,nativeKey:'card_fake'},
      {...row,scope:'unique'},{...row,cardVariant:{...row.cardVariant,player:'fake'}},
      {...row,sourceXYZ:[]},{...row,coordinateDriftMeters:99,status:'verified'}])
    assert.deepEqual(reviewedCatalog([pin(row.id)],[corrupt]),{reserved:[row.id],links:[]});
}
for(const row of bottleRows)for(const corrupt of [{...row,baseHash:'66593d27'},{...row,ownerHash:'00000001'},
  {...row,hashes:['ffffffff']},{...row,nativeKey:'bottle_fake'},{...row,title:'Wrong title'}])
  assert.deepEqual(reviewedCatalog([pin(row.id)],[corrupt]),{reserved:[row.id],links:[]});
const cardCandidate=result.links.filter(r=>r.hashes?.[0]==='1ef84be7');
assert.deepEqual(cardCandidate.map(r=>r.id),['1y5jiqk']);
const {rows:watchRows}=require('../server/reviewed_watch_supplement.json');
const {rows:stuntRows}=require('../server/reviewed_stunt_links.json');
assert.equal(watchRows.length,3);assert.equal(stuntRows.length,372);
for(const row of [...watchRows,...stuntRows]){
  const current=pin(row.id);
  assert.equal(reviewedCatalog([current],[row]).links.length,1);
  assert.deepEqual(reviewedCatalog([pin(row.id)],[]),{reserved:[row.id],links:[]});
  for(const corrupt of [{...row,hashes:['ffffffff']},{...row,title:'Wrong title'},{...row,rule:'wrong'},{...row,nativeKey:'wrong'}])
    assert.deepEqual(reviewedCatalog([pin(row.id)],[corrupt]),{reserved:[row.id],links:[]});
}
console.log('PASS 2088 typed links, 39 manual candidates; stale, conflicting, incorrect owner, title, tier, qualifier and strict-family identity fail closed');
