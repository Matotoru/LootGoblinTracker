'use strict';

const fs=require('node:fs');
const path=require('node:path');
const record=value=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const validStatus=value=>Number.isInteger(value)&&value>=0&&value<=2;
const validAutoStatus=value=>value===1||value===2;
const validPinId=id=>typeof id==='string'&&/^random-event-\d{3,}$/.test(id);
const validGroupId=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9._:-]{0,127}$/.test(id);
const xyzOf=pin=>[pin.wx,pin.wy,pin.wz];
function readEncounterGroups(){
  try{return JSON.parse(fs.readFileSync(path.join(__dirname,'reviewed_encounter_groups.json'),'utf8'));}
  catch{return null;} // missing/invalid evidence means no alternate starts inferred
}
function readRawEncounters(){
  try{return JSON.parse(fs.readFileSync(path.join(__dirname,'..','vendor','gta6-weapons-data','extra_pois.json'),'utf8'));}
  catch{return null;}
}
function bindEncounterGroups(document,pins,rawPoints=readRawEncounters()){
  const groups=new Map(), byPin=new Map();
  const data=record(document)&&document.version===1&&Array.isArray(document.groups)?document.groups:[];
  const catalog=new Map(), rawCatalog=new Map(), ids=new Map(), members=new Map();
  for(const pin of Array.isArray(rawPoints)?rawPoints:[]){
    if(record(pin)&&validPinId(pin.id)){
      if(rawCatalog.has(pin.id))rawCatalog.set(pin.id,null);else rawCatalog.set(pin.id,pin);
    }
  }
  for(const pin of pins){
    if(catalog.has(pin.id))catalog.set(pin.id,null);else catalog.set(pin.id,pin);
  }
  for(const group of data){
    if(!record(group))continue;
    ids.set(group.id,(ids.get(group.id)||0)+1);
    for(const pin of Array.isArray(group.pins)?group.pins:[]){
      if(record(pin))members.set(pin.id,(members.get(pin.id)||0)+1);
    }
  }
  for(const group of data){
    if(!record(group)||!validGroupId(group.id)||ids.get(group.id)!==1||
       typeof group.name!=='string'||!group.name.trim()||group.name.length>200||
       group.repeatable!==false||!record(group.proof)||!Array.isArray(group.proof.sources)||!group.proof.sources.length||!record(group.proof.rawDescriptions)||
       !Array.isArray(group.pins)||group.pins.length<2||group.pins.length>100)continue;
    if(!group.pins.every(pin=>{
      if(!record(pin)||!validPinId(pin.id)||members.get(pin.id)!==1||
         typeof pin.name!=='string'||!Array.isArray(pin.xyz)||pin.xyz.length!==3||!pin.xyz.every(Number.isFinite))return false;
      const actual=catalog.get(pin.id),raw=rawCatalog.get(pin.id);
      if(!raw||raw.subcat!=='encounters'||raw.name!==pin.name||
        typeof group.proof.rawDescriptions[pin.id]!=='string'||raw.desc!==group.proof.rawDescriptions[pin.id]||
        raw.wx!==pin.xyz[0]||raw.wy!==pin.xyz[1])return false;
      return actual?.c==='encounters'&&actual.name===pin.name&&
        xyzOf(actual).every((coordinate,i)=>Number.isFinite(coordinate)&&Math.abs(coordinate-pin.xyz[i])<=0.01);
    }))continue;
    const bound={id:group.id,name:group.name,pins:group.pins.map(pin=>({
      id:pin.id,name:pin.name,xyz:pin.xyz.slice(),desc:group.proof.rawDescriptions[pin.id]
    })),auto:record(group.statusEvidence)&&group.statusEvidence.kind==='strict-save-only'&&record(group.statusEvidence.completed)};
    groups.set(bound.id,bound);
    for(const pin of bound.pins)byPin.set(pin.id,bound);
  }
  const publicGroups=[...groups.values()].map(({id,name,pins,auto})=>({id,name,pins,auto}));
  function affected(id){return byPin.get(id)?.pins.map(p=>p.id)||[id];}
  function explicit(id,marks,statuses){
    const value=statuses[id];
    return validStatus(value)?value:typeof marks[id]==='boolean'?(marks[id]?2:0):undefined;
  }
  function manualStatus(id,marks,statuses){
    // Independent event pins are the overwhelming majority. Avoid allocating
    // a one-element array, two intermediates and a spread for every map refresh.
    const group=byPin.get(id);
    if(!group)return explicit(id,marks,statuses);
    let maximum;
    for(const pin of group.pins){
      const value=explicit(pin.id,marks,statuses);
      if(validStatus(value)&&(maximum===undefined||value>maximum))maximum=value;
    }
    return maximum;
  }
  function effectiveStatus(id,marks,statuses,autoStates,gameSync){
    const group=byPin.get(id);
    return manualStatus(id,marks,statuses) ??
      (gameSync&&group?.auto&&validAutoStatus(autoStates[group.id])?autoStates[group.id]:0);
  }
  function setStatus(id,status,marks,statuses){
    if(!validStatus(status))return false;
    let changed=false;
    for(const member of affected(id)){
      if(statuses[member]!==status||marks[member]!== (status===2))changed=true;
      statuses[member]=status;
      marks[member]=status===2;
    }
    return changed;
  }
  function reconcile(marks,statuses){
    let changed=false;
    // Preserve the most advanced explicit old manual state when reviewed
    // alternatives were previously independent. Unknown is not a negative.
    // Once edited, all physical members are written atomically and agree.
    for(const group of groups.values()){
      const id=group.pins[0].id,status=manualStatus(id,marks,statuses);
      if(validStatus(status)&&setStatus(id,status,marks,statuses))changed=true;
    }
    return changed;
  }
  function mergeAuto(states,update){
    const next=Object.create(null);
    for(const group of groups.values()){
      if(!group.auto)continue;
      if(validAutoStatus(states?.[group.id]))next[group.id]=states[group.id];
      if(record(update)&&Object.hasOwn(update,group.id)&&validAutoStatus(update[group.id]))next[group.id]=update[group.id];
    }
    return next;
  }
  return {groups,byPin,publicGroups,signature:JSON.stringify(publicGroups),affected,manualStatus,effectiveStatus,setStatus,reconcile,mergeAuto};
}
module.exports={readEncounterGroups,readRawEncounters,bindEncounterGroups,validStatus};
