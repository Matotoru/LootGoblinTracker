'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-obs-'));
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
    const {httpPort}=await server.start(),url='http://127.0.0.1:'+httpPort+'/overlay?lang=en';
    const set=stored=>{server.saveWatcher.lastChecklist={overall:{stored},lines:[]};};
    const update=(stored,stunts)=>{set(stored);server.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'checklist_update',counts:{stunts}})),{address:'127.0.0.1'});};
    set(28.5);
    const profile=path.join(root,'chrome');
    browser=spawn(findBrowserBinary(),['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-default-browser-check','--remote-debugging-port=0','--window-size=1366,850','--user-data-dir='+profile,url],{stdio:'ignore'});
    cdp=new CdpClient(await waitForCdpTarget(profile,url));await cdp.connect();
    const width=()=>cdp.eval("return document.getElementById('ov-bar').style.width");
    const wait=async expected=>{await cdp.waitFor("return document.getElementById('ov-bar')?.style.width==="+JSON.stringify(expected),'OBS width '+expected,8000);assert.equal(await width(),expected);};
    await wait('28.5%');
    update(0,1);await wait('0%');
    update(100,2);await wait('100%');
    update(null,3);await wait('');
    assert.equal(cdp.exceptions.length,0);
    console.log('OBS overall 28.5%, exact 0, 100, unknown: 4/4');
  }finally{cdp?.close();browser?.kill();await server.stop();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
