'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-typed-'));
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
    const hash='64cc6f26';
    const send=category=>server.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'progress_update',category,source:'runtime_hook',item_hash:hash,collected:true,ts:Date.now()})),{address:'127.0.0.1'});
    const categories=()=>cdp.eval("return VodkaDB.snapshotProgress().filter(r=>r.item_hash==='64cc6f26').map(r=>r.category)");
    send('animals');
    await wait("VodkaDB.snapshotProgress().some(r=>r.item_hash==='64cc6f26')",'animal event');
    assert.deepEqual(await categories(),['animals']);
    await cdp.call('Page.reload',{});
    await wait("window.VodkaDB?.snapshotProgress && VodkaDB.snapshotProgress().some(r=>r.item_hash==='64cc6f26')",'snapshot after reload');
    assert.deepEqual(await categories(),['animals']);
    send('collectibles');
    await wait("VodkaDB.snapshotProgress().some(r=>r.item_hash==='64cc6f26'&&r.category==='collectibles')",'correct domain');
    assert.ok((await categories()).includes('collectibles'));
    assert.equal(cdp.exceptions.length,0);
    console.log('typed progress stays in its own category: live, reload and correct-domain event passed');
  }finally{cdp?.close();browser?.kill();await server.stop();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
