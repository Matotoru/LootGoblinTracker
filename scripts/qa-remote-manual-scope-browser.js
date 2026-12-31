'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'lgt-remote-fixture-'));
process.env.TMP=process.env.TEMP=process.env.LOCALAPPDATA=root;
process.env.PYTHONDONTWRITEBYTECODE='1';
process.env.PYTHON_EXE='python';
const req=p=>require(path.resolve(p));
req('server/port_resolver').runningImages=()=>[];
const {CdpClient,waitForCdpTarget,findBrowserBinary}=req('scripts/qa-live-browser');
const origFetch=global.fetch;
global.fetch=(u,o)=>['127.0.0.1','127.0.0.2'].includes(new URL(u).hostname)?origFetch(u,o):Promise.reject(Error('offline'));
const host='127.0.0.2',configPath=path.join(root,'config.json');
fs.writeFileSync(configPath,JSON.stringify({onboardingSeen:true,guideVersion:'1.7.6',lastSeenVersion:'1.7.6',saveDiscoveryDisabled:true}));
const srv=req('server').createServer({rootDir:root,configPath,calibrationPath:path.join(root,'cal.json'),
  host,httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,enableAutoPluginSync:false,enableSaveWatcher:false,saveDirs:[]});
async function main(){
  const {httpPort}=await srv.start(),url=`http://${host}:${httpPort}/`,profile=path.join(root,'chrome');
  let cdp,browser;
  try{
    srv.saveWatcher.resetSlot('A');
    browser=spawn(findBrowserBinary(),['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.2','--no-default-browser-check','--remote-debugging-port=0',`--user-data-dir=${profile}`,url],{stdio:'ignore'});
    cdp=new CdpClient(await waitForCdpTarget(profile,url));await cdp.connect();
    const wait=s=>cdp.waitFor('return '+s,s,20000),ev=s=>cdp.eval(s);
    await wait("window.VodkaDB?.currentSlot?.()==='A' && document.querySelector('#ws-status').textContent.trim()==='Connected'");
    await ev(`document.querySelector('[data-tab="vehicles"]').click();const box=document.querySelector('.catalog-table input[type="checkbox"]:not(:disabled)');window.fixtureLabel=box.getAttribute('aria-label');box.click()`);
    const count="document.querySelector('#tab-cnt-vehicles').textContent";
    await wait(`${count}==='1/280'`);
    const snapshot=`const r=VodkaDB.snapshotProgress().filter(r=>r.category==='vehicles'&&r.source==='manual').map(r=>[r.itemKey,r.collected,r.slotId]);return [window.fixtureLabel,${count},r]`;
    const setPlaylist=async n=>ev("const s=document.querySelector('#playlist-count');s.value="+JSON.stringify(n)+";s.dispatchEvent(new Event('change'));");
    const playlist=()=>ev("return document.querySelector('#playlist-count').value");
    const chooseVehicle=()=>ev("document.querySelector('[data-tab=\"vehicles\"]').click();const box=document.querySelector('.catalog-table input[type=\"checkbox\"]:not(:disabled)');window.fixtureLabel=box.getAttribute('aria-label');box.click()");
    await setPlaylist('2');
    assert.equal(await playlist(),'2');
    srv.saveWatcher.resetSlot('B');
    await wait("VodkaDB.currentSlot()==='B' && !JSON.parse(VodkaDB.progressScope())[3] && "+count+"==='0/280'");
    assert.equal(await playlist(),'');
    await chooseVehicle();
    await wait(count+"==='1/280'");
    await chooseVehicle();
    await wait(count+"==='0/280'");
    await setPlaylist('0');
    assert.equal(await playlist(),'0');
    srv.saveWatcher.resetSlot('A');
    await wait("VodkaDB.currentSlot()==='A' && !JSON.parse(VodkaDB.progressScope())[3] && "+count+"==='1/280'");
    assert.equal(await playlist(),'2');
    const rows=await ev("return (await VodkaDB.getAllProgress()).filter(r=>r.itemKey==='vehicles:236b45dd').map(r=>[r.slotId,r.collected]).sort()");
    assert.deepEqual(rows,[['A',true],['B',false]]);
    const backup=await ev("return (await VodkaDB.exportAllData()).progress.filter(r=>r.itemKey==='vehicles:236b45dd').map(r=>[r.slotId,r.collected]).sort()");
    assert.deepEqual(backup,rows);
    await cdp.call('Page.reload',{});
    await wait("window.VodkaDB?.currentSlot?.()==='A' && "+count+"==='1/280'");
    assert.equal(await playlist(),'2');
    srv.saveWatcher.resetSlot('B');
    await wait("VodkaDB.currentSlot()==='B' && !JSON.parse(VodkaDB.progressScope())[3] && "+count+"==='0/280'");
    assert.equal(await playlist(),'0');
    assert.equal(cdp.exceptions.length,0);
    console.log('remote A/B ordinary corrections and playlists: durable two rows, complete export, reload passed');
  }finally{cdp?.close();browser?.kill();await srv.stop();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
