"use strict";
const assert=require('node:assert/strict');
const {encounterGroups}=require('./encounter_catalog');
const {loadOverlayPinsCatalog}=require('../server/live_action_matcher');
const {groups}=require('../server/reviewed_encounter_groups.json');
const catalog=loadOverlayPinsCatalog();
const actual=encounterGroups(catalog);
assert.equal(actual.length,1);
assert.deepEqual(actual[0].pins.map(p=>p.id),['random-event-065','random-event-336','random-event-357','random-event-360']);
assert.ok(actual.every(g=>g.repeatable===false));
for(const member of groups[0].pins){
  for(const mutate of [p=>p.wx+=1,p=>p.wz+=1,p=>p.name='Different title',p=>p.c='easter-eggs']){
    const wrong=structuredClone(catalog);
    mutate(wrong.find(p=>p.id===member.id));
    assert.deepEqual(encounterGroups(wrong),[]);
  }
}
assert.deepEqual(encounterGroups(catalog.filter(p=>p.id!=='random-event-065')),[]);
assert.deepEqual(encounterGroups([...catalog,catalog.find(p=>p.id==='random-event-336')]),[]);
assert.deepEqual(encounterGroups(catalog,[groups[0],groups[0]]),[]);
for(const edited of [{...groups[0],repeatable:true},{...groups[0],name:'Same name?'},
  {...groups[0],pins:groups[0].pins.slice(1)},{...groups[0],pins:[...groups[0].pins,
  {id:'random-event-337',name:'Fox House',xyz:[0,0,0]}]}]){
  assert.deepEqual(encounterGroups(catalog,[edited]),[]);
}
console.log('PASS 1 logical nonrepeatable event / 4 alternate starts; exact identity, duplicate and repeatability guards');
