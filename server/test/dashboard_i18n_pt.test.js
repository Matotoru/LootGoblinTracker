'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const dashboard=path.resolve(__dirname,'../../dashboard');
const read=name=>fs.readFileSync(path.join(dashboard,name),'utf8');

function fixture(){
  const storage=new Map();
  const window={localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)}};
  vm.runInNewContext(read('ptbr-card-translations.js'),{window});
  vm.runInNewContext(read('i18n.js').replace('  global.LootI18n = {','  global.__dict=DICT;global.__ui=portugueseUI;global.LootI18n = {'),{window});
  window.LootI18n.setLang('pt');
  return {window,i:window.LootI18n};
}

test('Portuguese strings are non-empty, keep placeholders and add no markup',()=>{
  const {window}=fixture();
  const tokens=s=>(s.match(/\{\w+\}/g)||[]).sort().join();
  const english=window.__dict.en;
  const pairs=[...Object.entries(window.LootPtBR_Cards),...Object.entries(window.__ui),
    ...Object.entries(window.__dict.pt).filter(([k])=>Object.hasOwn(english,k)).map(([k,v])=>[english[k],v])];
  assert.ok(pairs.length>16000);
  for(const [source,value] of pairs){
    assert.ok(value.trim(),source);
    assert.equal(tokens(value),tokens(source),source);
    if(!/<[a-z]/i.test(source))assert.doesNotMatch(value,/<[a-z]/i,source);
  }
});

test('Portuguese localizes generated labels and leaves unknown values and other languages unchanged',()=>{
  const {i}=fixture();
  assert.equal(i.getLang(),'pt');
  assert.equal(i.ui('Map Filters'),'Filtros do mapa');
  assert.equal(i.ui('Map Filters #12'),'Filtros do mapa #12');
  assert.equal(i.ui('Map Filters • Settings'),'Filtros do mapa • Configurações');
  for(const value of ['04baaa49','<img src=x onerror=alert(1)>','__proto__',''])assert.equal(i.pinLabel(value),value);
  i.setLang('en');
  assert.equal(i.ui('Map Filters'),'Map Filters');
  assert.equal(i.pinLabel('Map Filters'),'Map Filters');
});

test('Every localized page loads the Portuguese catalog before i18n.js',()=>{
  for(const page of ['index.html','map-overlay.html','overlay.html','notifications.html']){
    const html=read(page);
    const catalog=html.indexOf('src="ptbr-card-translations.js"');
    assert.ok(catalog>0&&catalog<html.indexOf('src="i18n.js"'),page);
  }
});
