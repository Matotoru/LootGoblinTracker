'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function fixture(){
  const localStorage=new Map([['lootgoblin_lang','en']]);
  const window={localStorage:{getItem:k=>localStorage.get(k)||null,setItem:(k,v)=>localStorage.set(k,v)}};
  let source=fs.readFileSync(path.resolve(__dirname,'../../dashboard/i18n.js'),'utf8');
  // Private catalog keys only, no execution of remote code.
  source=source.replace('  global.LootI18n = {','  global.__dict=DICT;global.__pinNames=chinesePinNames;global.LootI18n = {');
  vm.runInNewContext(source,{window});
  return {window,storage:localStorage,i:window.LootI18n};
}

test('Chinese UI covers every currently supported EN/RU/IT static key and preserves legacy language selection',()=>{
  const {window,i,storage}=fixture();
  const expected=new Set(['en','ru','it'].flatMap(lang=>Object.keys(window.__dict[lang])));
  assert.ok(expected.size>=356);
  for(const key of expected)assert.ok(Object.hasOwn(window.__dict.zh,key),key);
  for(const lang of ['en','zh','ru','it','en']){
    assert.equal(i.setLang(lang),lang);
    assert.equal(i.getLang(),lang);assert.equal(storage.get('lootgoblin_lang'),lang);
  }
  i.setLang('zh');
  assert.equal(i.t('encounter_started'),'已发现 / 已开始');
  assert.equal(i.t('filter_safehouses'),'安全屋');
  assert.equal(i.pinLabel('The Vault — scan record 1/3'),'The Vault — 扫描记录 1/3');
});

test('overlay document locale never changes the dashboard preference; unsupported locales fall back',()=>{
  const {i,storage}=fixture();
  i.setLang('ru');i.setDocumentLang('zh');
  assert.equal(i.getLang(),'zh');
  assert.equal(storage.get('lootgoblin_lang'),'ru');
  i.setDocumentLang('__proto__');
  assert.equal(i.getLang(),'ru');
  i.setLang('invalid');
  assert.equal(i.getLang(),'en');
});

test('translated marker labels are plain exact strings; unknown names and ID-like values remain unchanged',()=>{
  const {window,i}=fixture();
  i.setLang('zh');
  for(const [name,value] of Object.entries(window.__pinNames)){
    assert.equal(i.pinLabel(name),value);
    assert.equal(/[<>\u0000-\u001f]/.test(value),false);
  }
  for(const original of ['04baaa49','<img src=x onerror=alert(1)>','unknown_marker_0001','__proto__'])assert.equal(i.pinLabel(original),original);
  i.setLang('it');assert.equal(i.pinLabel('247 - Millport'),'247 - Millport');
});

test('Setup language survives unavailable storage without overriding an explicit overlay locale',()=>{
  const {window,i}=fixture();
  window.localStorage.setItem=()=>{};
  i.setLang('zh');
  assert.match(i.ui('Mods are disabled. Enable mods in the game runner and check the active profile.'),/模组已禁用/);
  i.setDocumentLang('it');
  assert.equal(i.getLang(),'it');
  i.setDocumentLang(null);
  assert.equal(i.getLang(),'zh');
  window.localStorage.setItem=()=>{throw Error('Storage disabled');};
  i.setLang('ru');
  assert.equal(i.getLang(),'ru');
});

test('Setup localizes sibling loader and malformed configuration errors while preserving exact path',()=>{
  const {window,i}=fixture();
  const ui=fs.readFileSync(path.resolve(__dirname,'../../dashboard/vodka_ui.js'),'utf8');
  const body=ui.split('  function setupError')[1].split('  function renderBadges')[0];
  const msg=Function('window','ru','text','return function setupError'+body)(
    window,()=>i.getLang()==='ru',(en,ru)=>i.getLang()==='ru'?ru:i.ui(en));
  const filename='X:\\Fixture\\bin\\ScriptHookVI.dll';
  const corrupt='Tracker configuration is invalid or unreadable. Original file preserved; no files changed. Check config.json.';
  const words={};
  for(const lang of ['en','ru','zh']){
    i.setLang(lang);
    const chosen=msg('Another loader location: '+filename);
    const broken=msg(corrupt);
    assert.ok(chosen.endsWith(filename));
    assert.match(broken,/config\.json/);
    words[lang]=[chosen,broken];
  }
  assert.notDeepEqual(words.en,words.ru);
  assert.notDeepEqual(words.en,words.zh);
  assert.notDeepEqual(words.ru,words.zh);
});

test('Map overlay loads bundled Leaflet assets, not an external CDN',()=>{
  const dashboard=path.resolve(__dirname,'../../dashboard');
  const html=fs.readFileSync(path.join(dashboard,'map-overlay.html'),'utf8');
  assert.match(html,/href="lib\/leaflet-1\.9\.4\/leaflet\.css"/);
  assert.match(html,/src="lib\/leaflet-1\.9\.4\/leaflet\.js"/);
  assert.doesNotMatch(html,/<(?:script|link)\b[^>]*(?:src|href)\s*=\s*['"]https?:\/\//i);
  for(const name of ['leaflet.css','leaflet.js','LICENSE'])
    assert.ok(fs.statSync(path.join(dashboard,'lib/leaflet-1.9.4',name)).isFile());
});
