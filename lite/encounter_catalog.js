"use strict";
// Logical event groups are a reviewed exception, never a title/proximity join.
const {groups:reviewed}=require('../server/reviewed_encounter_groups.json');
const {isDeepStrictEqual}=require('node:util');
const reference=new Map(reviewed.map(g=>[g.id,g]));
function encounterGroups(pins,groups=reviewed){
  const byId=new Map(), duplicate=new Set(), groupIds=new Set(), memberships=new Map();
  for(const p of pins){if(byId.has(p.id))duplicate.add(p.id);byId.set(p.id,p);}
  for(const g of groups){
    if(!g||typeof g.id!=='string')continue;
    if(groupIds.has(g.id))duplicate.add(g.id);
    groupIds.add(g.id);
    if(!Array.isArray(g.pins))continue;
    for(const member of g.pins){
      if(!member||typeof member.id!=='string')continue;
      if(memberships.has(member.id)){
        duplicate.add(g.id);duplicate.add(memberships.get(member.id));
      }else memberships.set(member.id,g.id);
    }
  }
  return groups.flatMap(g=>{
    if(!g||duplicate.has(g.id)||!isDeepStrictEqual(g,reference.get(g.id))||
       !/^[a-z0-9][a-z0-9_-]*$/.test(g.id)||typeof g.name!=='string'||!g.name.trim()||
       g.repeatable!==false||!Array.isArray(g.pins)||g.pins.length<2)return [];
    for(const m of g.pins){
      const p=byId.get(m.id);
      if(!p||duplicate.has(m.id)||p.c!=='encounters'||p.name!==m.name||
         !Array.isArray(m.xyz)||m.xyz.length!==3||![p.wx,p.wy,p.wz].every((v,i)=>
           Number.isFinite(v)&&Number.isFinite(m.xyz[i])&&Math.abs(v-m.xyz[i])<0.01))return [];
    }
    return [{id:g.id,name:g.name,pins:g.pins.map(m=>({...m})),repeatable:false}];
  });
}
module.exports={encounterGroups};
