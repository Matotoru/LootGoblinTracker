'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-standout-backup-'));
process.env.LOCALAPPDATA=process.env.TMP=process.env.TEMP=root;
process.env.PYTHONDONTWRITEBYTECODE='1';
delete process.env.GTA6_SAVE_KEYS;
const {CdpClient,waitForCdpTarget,findBrowserBinary}=require('./qa-live-browser');
require('../server/port_resolver').runningImages=()=>[];
const fetchLocal=global.fetch;
global.fetch=(url,options)=>new URL(url).hostname==='127.0.0.1'?fetchLocal(url,options):Promise.reject(Error('offline'));
const configPath=path.join(root,'config.json');
fs.writeFileSync(configPath,JSON.stringify({onboardingSeen:true,saveDiscoveryDisabled:true}));
const server=require('../server').createServer({rootDir:root,configPath,host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,enableAutoPluginSync:false,enableSaveWatcher:false,saveDirs:[]});
async function main(){
  let browser,cdp;
  try{
    const {httpPort}=await server.start(),url='http://127.0.0.1:'+httpPort+'/';
    const profile=path.join(root,'chrome');
    browser=spawn(findBrowserBinary(),['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-default-browser-check','--remote-debugging-port=0','--window-size=1366,850','--user-data-dir='+profile,url],{stdio:'ignore'});
    cdp=new CdpClient(await waitForCdpTarget(profile,url));await cdp.connect();
    const wait=(source,desc)=>cdp.waitFor('return '+source,desc,20000);
    await wait("window.VodkaDB?.snapshotProgress && document.querySelector('#ws-status').textContent.trim()==='Connected'",'dashboard connected');
    const saves=path.join(root,'only-synthetic');fs.mkdirSync(saves);
    fs.writeFileSync(path.join(saves,'preset.sav'),JSON.stringify({CodeSaveBlocks:[{Name:'dbf71c51',Data:{Discoverables:[
      {DiscoverableType:3,NameHashes:{$data:[0x218a42c8]},Flags:{$data:[1]}}]}}]}));
    await server.saveWatcher.setDirectory(saves);
    await wait("document.querySelector('#tab-cnt-vehicles').textContent==='1/280'",'verified save preset');
    const backup=await cdp.eval("return JSON.stringify(await VodkaDB.exportAllData())");
    assert.ok(JSON.parse(backup).progress.some(r=>r.itemKey==='vehicles:218a42c8'&&r.collected));
    const empty=path.join(root,'empty');fs.mkdirSync(empty);
    await server.saveWatcher.setDirectory(empty);
    await wait("VodkaDB.currentSlot()===null && !JSON.parse(VodkaDB.progressScope())[3] && document.querySelector('#tab-cnt-vehicles').textContent==='0/280'",'empty game directory');
    await cdp.eval("const f=document.querySelector('#file-import'), dt=new DataTransfer();dt.items.add(new File(["+JSON.stringify(backup)+"],'migration.json',{type:'application/json'}));f.files=dt.files;f.dispatchEvent(new Event('change'));");
    await wait("VodkaDB.snapshotProgress().some(r=>r.itemKey==='vehicles:218a42c8'&&r.source==='backup')",'restored exact row');
    await wait("document.querySelector('#tab-cnt-vehicles').textContent==='1/280'",'backup vehicle count');
    const gallery=await cdp.eval("document.querySelector('#screen-gallery').click();if(!document.querySelector('.album-tile[data-id=\"218a42c8\"]'))document.querySelector('[data-group=\"vehicles\"]').click();return document.querySelector('.album-tile[data-id=\"218a42c8\"]').classList.contains('found')");
    assert.equal(gallery,true);
    const fresh=path.join(root,'other-synthetic');fs.mkdirSync(fresh);
    fs.writeFileSync(path.join(fresh,'other.sav'),JSON.stringify({CodeSaveBlocks:[{Name:'dbf71c51',Data:{Discoverables:[{DiscoverableType:3,NameHashes:{$data:[0xc1e908d2]},Flags:{$data:[1]}}]}}]}));
    await server.saveWatcher.setDirectory(fresh);
    await wait("VodkaDB.currentSlot()!==null && !JSON.parse(VodkaDB.progressScope())[3]",'different slot');
    assert.equal(await cdp.eval("return document.querySelector('.album-tile[data-id=\"218a42c8\"]').classList.contains('found')"),false);
    assert.equal(cdp.exceptions.length,0);
    console.log('exact Standout backup round trip and stale-slot exclusion passed');
  }finally{cdp?.close();browser?.kill();await server.stop();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
