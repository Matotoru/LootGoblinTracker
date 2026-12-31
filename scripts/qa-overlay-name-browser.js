'use strict';
// No game, save discovery, game commands, updater traffic or shared Chrome profile.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {createServer}=require('../server');
const {CdpClient,waitForCdpTarget,findBrowserBinary,sendUdpJson}=require('./qa-live-browser');

async function main(){
  const dir=path.resolve(__dirname,'../dist');
  fs.mkdirSync(dir,{recursive:true});
  const root=fs.mkdtempSync(path.join(dir,'ports-ui-'));
  // Disposable browser fixture only: never let the user's running launcher drive test state.
  require('../server/port_resolver').runningImages=()=>[];
  const configPath=path.join(root,'config.json');
  const profile=path.join(root,'profile');
  const write=(name,bytes)=>{
    const target=path.join(root,name);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,bytes);
  };
  for (const name of ['runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll',
    'runtime/scripthook-vi/mods-folder/extras/native_table_full.json',
    'runtime/scripthook-vi/mods-folder/mods/shvi/shvi_crash.exe',
    'plugin/build/auto_tracker.asi','plugin/cpp/pickup_natives.ini','plugin/cpp/pickup_natives.json']) write(name,'inert '+name);
  write('config.json',JSON.stringify({onboardingSeen:true,guideVersion:'1.7.8',lastSeenVersion:'1.7.8',saveDiscoveryDisabled:true}));
  const localFetch=global.fetch;
  global.fetch=(url,options)=>new URL(url).hostname==='127.0.0.1'?localFetch(url,options):Promise.reject(Error('offline'));
  const srv=createServer({rootDir:root,configPath,httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    enableAutoPluginSync:false,enableSaveWatcher:false,saveDirs:[]});
  let browser,cdp;
  try {
    const info=await srv.start();
    const url=`http://127.0.0.1:${info.httpPort}/`;
    browser=spawn(findBrowserBinary(),['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-default-browser-check','--remote-debugging-port=0',
      '--window-size=1366,850',`--user-data-dir=${profile}`,url],{stdio:'ignore'});
    cdp=new CdpClient(await waitForCdpTarget(profile,url));
    await cdp.connect();
    const wait=(expr)=>cdp.waitFor(`return ${expr}`,expr);
    const click=async selector=>{
      const el=`document.querySelector(${JSON.stringify(selector)})`;
      await wait(`${el}?.offsetWidth && !${el}.disabled`);
      await cdp.eval(`${el}.scrollIntoView({block:'center'});${el}.click()`);
    };
    await wait("document.readyState==='complete' && document.querySelector('#ws-status')?.textContent.trim()==='Connected'");
    for(const [lang,label] of Object.entries({ru:'Оверлей',zh:'叠加层',it:'Overlay',en:'Overlay'})){
      await cdp.eval("const el=document.querySelector('#language-select');el.value="+JSON.stringify(lang)+";el.dispatchEvent(new Event('change'));");
      await wait("document.querySelector('[data-overlay-mode=native]').textContent==="+JSON.stringify(label));
      const title=await cdp.eval("return document.querySelector('#btn-overlay-sync-filters').title");
      assert.equal(title,{ru:'Скопировать активные фильтры карты в оверлей',zh:'将当前地图筛选条件复制到叠加层',it:'Copia i filtri attivi della mappa nell’overlay',en:'Copy active map filters to the overlay'}[lang]);
      const modeTitle=await cdp.eval("return document.querySelector('[data-overlay-mode=native]').title");
      assert.equal(modeTitle,label);
      console.log(lang,label,title);
    }
    await click('[data-overlay-mode=native]');
    await wait("!document.querySelector('#native-minimap-tip-modal').classList.contains('hidden')");
    assert.match(await cdp.eval("return document.querySelector('#native-tip-title').textContent"),/Overlay/);
    await click('#btn-native-tip-ok');
    await click('[data-overlay-mode=companion]');
    console.log('Overlay and Companion transitions passed');
    assert.deepEqual(cdp.exceptions,[]);
    assert.deepEqual(cdp.consoleErrors,[]);
  } catch(e){console.error(cdp?.exceptions,cdp?.consoleErrors,await cdp?.eval("return [document.title,document.readyState,document.getElementById('ws-status')?.textContent,document.querySelector('[data-overlay-mode=native]')?.textContent,window.LootI18n?.getLang()]"));throw e;} finally {
    cdp?.close();
    if (browser && browser.exitCode===null) browser.kill();
    await srv.stop();
    global.fetch=localFetch;
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
