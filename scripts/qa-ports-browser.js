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
  write('config.json',JSON.stringify({onboardingSeen:true,guideVersion:'1.7.2',lastSeenVersion:'1.7.2',saveDiscoveryDisabled:true}));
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
    await wait(`document.getElementById('ws-status')?.textContent.trim()==='Connected' &&
      document.querySelectorAll('.g6-subcat-pill').length>0`);
    console.log('Connected');
    const udp=packet=>sendUdpJson(info.udpPort,'127.0.0.1',packet);
    await udp({type:'progress_update',source:'runtime_hook',category:'collectibles',
      item_hash:'0x0000000001832c64',native_id:'0xB2C37E9607C2C225',collected:true});
    await wait(`document.querySelector('#tab-cnt-collectibles')?.textContent.startsWith('1/')`);
    await udp({type:'checklist_update',counts:{stunts:12,hoops:7,gangs:3,meditation:2}});
    await wait(`document.getElementById('thresholds-list').innerText.includes('12/')`);
    await udp({type:'gang_slot_update',owner_hash:'0xab25ee93',slot:'0x0e3a164e',item_hash:'0xc8134591',taken:true});
    await udp({type:'region_update',slug:'vicecity',name:'Vice City'});
    await wait(`(await (await fetch('/api/progress')).json()).exploredRegions.visited.some(r=>r.slug==='vicecity')`);
    await cdp.eval(`const inp=document.querySelector('#map-global-search');inp.value='Kingpin Bowling';
      inp.dispatchEvent(new Event('input',{bubbles:true}))`);
    await cdp.waitFor(`const op=[...document.querySelectorAll('#map-search-results .map-search-item')]
      .find(b=>/kingpin bowling/i.test(b.textContent)&&!/crowex/i.test(b.textContent));
      if(op)op.click();return !!op;`,'Select gang operation');
    await wait(`document.querySelector('.gta6-dark-popup .gta6-kv-row.is-taken')!==null`);
    console.log('Live UDP progress, checklist, gang slot and region OK');
    for (const exe of ['tequila.exe','vodka-continued.exe','fork.exe']) {
      const b=Buffer.alloc(1024);
      b.write('MZ');b.writeUInt32LE(128,60);b.write('PE\0\0',128);b.writeUInt16LE(0x8664,132);
      b.writeUInt16LE(1,134);b.writeUInt16LE(240,148);b.writeUInt16LE(0x202,150);b.writeUInt16LE(0x20b,152);
      b.write('.rdata',392); b.write('LARP_MODS_DIR\0LARP_NO_MODS',512);
      const runner=path.join(root,'runner '+exe);
      write('runner '+exe+'/'+exe,b);
      const manual=exe==='fork.exe';
      if(manual){
        write('runner '+exe+'/mods/ScriptHookVI.dll','inert runtime/scripthook-vi/mods-folder/mods/ScriptHookVI.dll');
        write('runner '+exe+'/mods/shvi/natives/1794606036.json','inert runtime/scripthook-vi/mods-folder/extras/native_table_full.json');
      }
      const plugin=path.join(runner,'mods/shvi/plugins/auto_tracker.asi');
      await click('#btn-vodka-setup');
      await wait(`!document.getElementById('btn-vodka-save').disabled`);
      const visible=await cdp.eval(`return [...document.querySelectorAll('[data-runtime-mode]')].every(b=>{
        const r=b.getBoundingClientRect();return b.scrollWidth<=b.clientWidth+1&&r.width>0&&r.height>0&&
          document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===b})`);
      assert.equal(visible,true,'Runtime buttons clipped or covered');
      await click(`[data-runtime-mode="${manual?'manual':'vodka'}"]`);
      await click('#btn-vodka-save');
      await cdp.eval(`const field=document.getElementById('input-vodka-dir');field.value=${JSON.stringify(runner)};field.dispatchEvent(new Event('input'))`);
      if(!manual){
        const key=exe==='tequila.exe'?'engine':'renderer';
        const config=path.join(runner,'launcher-config.json');
        fs.writeFileSync(config,JSON.stringify({launch:{[key]:'native'}}));
        const original=fs.readFileSync(configPath);
        await click('#btn-vodka-save');
        await wait(`document.querySelector('#vodka-output').textContent.includes('Native')`);
        assert.deepEqual(fs.readFileSync(configPath),original);
        assert.equal(fs.existsSync(plugin),false);
        fs.writeFileSync(config,JSON.stringify({launch:{[key]:key==='engine'?'classic':'normal'}}));
      }
      await click('#btn-vodka-save');
      await wait(`document.querySelector('#vodka-status-pills').textContent.includes('${exe}')`);
      await click('#btn-vodka-deploy');
      await wait(`!document.querySelector('#btn-plugin-pause').hidden`);
      assert.ok(fs.existsSync(plugin));
      fs.writeFileSync(path.join(root,exe+'.png'),Buffer.from((await cdp.call('Page.captureScreenshot')).data,'base64'));
      for (const paused of [true,false]){
        await click('#btn-plugin-pause');
        await wait(`document.querySelector('#btn-plugin-pause').dataset.paused==='${paused}'`);
        assert.ok(fs.existsSync(plugin+(paused?'.disabled':'')));
      }
      await click('#vodka-modal [data-step="4"]');
      await click('#btn-vodka-diagnose');
      await wait(`!document.querySelector('#btn-vodka-diagnose').disabled`);
      assert.ok(await cdp.eval(`return document.querySelector('#vodka-output').textContent.includes('${exe}')`));
      await click('#vodka-modal [data-step="2"]');
      await click('#btn-vodka-uninstall');
      await wait(`document.querySelector('#btn-plugin-pause').hidden`);
      assert.ok(!fs.existsSync(plugin));
      await click('#btn-vodka-close');
      console.log(exe,'Setup, install, pause, resume, diagnostics, uninstall OK');
    }
    assert.deepEqual(cdp.exceptions,[]);
    assert.deepEqual(cdp.consoleErrors,[]);
    console.log('No JS errors. Screenshots:',root);
  } finally {
    cdp?.close();
    if (browser && browser.exitCode===null) browser.kill();
    await srv.stop();
    global.fetch=localFetch;
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
