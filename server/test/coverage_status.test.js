"use strict";
const {test}=require('node:test');const assert=require('node:assert/strict');
const {coverage,summarize}=require('../../scripts/qa-coverage-status');
test('coverage report distinguishes physical pins, reserved phones, strict bindings, and unknown fields',()=>{
  const r=coverage();
  assert.equal(r.totals.mapPins,Object.values(r.byCategory).reduce((n,c)=>n+c.mapPins,0));
  assert.equal(r.totals.strictTypedPins,Object.values(r.byCategory).reduce((n,c)=>n+c.strictTypedPins,0));
  assert.equal(r.totals.genericTypedPins,Object.values(r.byCategory).reduce((n,c)=>n+c.genericTypedPins,0));
  assert.equal(r.phoneGeometry.reservedExistingPins,r.byCategory['yellow-loot-boxes'].liveManualOnly);
  assert.ok(r.phoneGeometry.exactSourcePositions<=r.phoneGeometry.reservedExistingPins);
  assert.equal(r.totals.pendingSourcePositionReviews,Object.values(r.byCategory).reduce((n,c)=>n+(c.sourceReviewPending??0),0));
  assert.equal(r.events.trackedLogicalEntries,r.events.physicalPins-r.events.groupMemberPins+r.events.provenLogicalGroups);
  assert.equal(r.gallery.missingImageFields,Object.values(r.gallery.groups).reduce((n,g)=>n+g.ids.length,0));
  assert.equal(r.byCategory['hoops'].strictTypedPins,100);
  const q=r.ordinaryRaceProof;assert.equal(q.routes,q.cumulativePool+q.firstOrTypedWin+q.firstOnly+q.typedWinAndTime);
});
test('coverage does not promote absent state, unknown location-review scope, or duplicate binding',()=>{
  const input={meta:{ok:true,standouts:[],unnamedCollectibles:['12345678'],collectionDetails:{a:{items:{'12345678':{}}}}},pins:[{id:'p',c:'yellow-loot-boxes'},{id:'r',c:'pool'}],reviewed:{links:[]},generic:[],groups:[],actions:[{id:'p',wzVerified:false,model:0}],pending:[{id:'p',category:'yellow-loot-boxes'}],phonePositions:new Map(),phoneReservations:new Set(['p'])};
  const r=summarize(input);assert.equal(r.totals.liveRuleRows,1);assert.equal(r.totals.liveManualOnly,1);assert.equal(r.totals.liveMeasuredModelPins,0);assert.equal(r.totals.strictTypedPins,0);assert.equal(r.byCategory.pool.sourceReviewPending,null);assert.equal(r.byCategory.pool.sourceReviewScopePins,0);assert.equal(r.byCategory['yellow-loot-boxes'].sourceReviewScopePins,1);assert.equal(r.unknownCollectibleIds,1);assert.equal(r.gallery.missingImageFields,1);
  assert.throws(()=>summarize({...input,reviewed:{links:[{id:'p'}]},generic:[{id:'p'}]}));
  assert.throws(()=>summarize({...input,actions:[{id:'p',wzVerified:true,model:1}]}));
});
