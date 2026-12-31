'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawn}=require('node:child_process'),assert=require('node:assert/strict');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-backup-scopes-'));
process.env.TMP=process.env.TEMP=process.env.LOCALAPPDATA=root;
process.env.PYTHONDONTWRITEBYTECODE='1';
delete process.env.GTA6_SAVE_KEYS;
const {CdpClient,waitForCdpTarget,findBrowserBinary}=require('./qa-live-browser');
require('../server/port_resolver').runningImages=()=>[];
const oldFetch=global.fetch;
global.fetch=(url,options)=>new URL(url).hostname==='127.0.0.1'?oldFetch(url,options):Promise.reject(Error('offline'));
function create(name){
  const dir=path.join(root,name);fs.mkdirSync(dir);
  const configPath=path.join(dir,'config.json');
  fs.writeFileSync(configPath,JSON.stringify({onboardingSeen:true,guideVersion:'1.7.7',lastSeenVersion:'1.7.7',saveDiscoveryDisabled:true}));
  return require('../server').createServer({rootDir:dir,configPath,host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,enableAutoPluginSync:false,enableSaveWatcher:false,saveDirs:[]});
}
async function main(){
  const source=create('source'),dest=create('destination');
  let browser,cdp;
  try{
    const first='http://127.0.0.1:'+(await source.start()).httpPort;
    const second='http://127.0.0.1:'+(await dest.start()).httpPort;
    const pins=base=>fetch(base+'/api/overlay/pins?full=1').then(r=>r.json());
    const scope=async base=>{const {profile,slot,gameSync,scopeVersion}=await pins(base);return {profile,slot,gameSync,scopeVersion};};
    const post=async(base,api,data,expect=200)=>{const res=await fetch(base+'/api/overlay/'+api,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(data)});assert.equal(res.status,expect);return res.json();};
    const set=async(base,id,found,encounterStatus)=>post(base,'pin-toggle',{...await scope(base),id,found,...(encounterStatus===undefined?{}:{encounterStatus})});
    const ids=['yellow-loot-box-221','yellow-loot-box-222','yellow-loot-box-223','random-event-003'];
    source.saveWatcher.resetSlot('A');
    await set(first,ids[0],true);await set(first,ids[1],false);await set(first,ids[3],false,1);
    source.saveWatcher.resetSlot('B');await set(first,ids[2],true);
    dest.saveWatcher.resetSlot('B');
    const profile=path.join(root,'chrome'),url=first+'/';
    browser=spawn(findBrowserBinary(),['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-default-browser-check','--remote-debugging-port=0','--window-size=1366,850','--user-data-dir='+profile,url],{stdio:'ignore'});
    cdp=new CdpClient(await waitForCdpTarget(profile,url));await cdp.connect();
    const ready="window.VodkaDB?.currentSlot?.()==='B' && document.querySelector('#ws-status').textContent.trim()==='Connected' && JSON.parse(VodkaDB.progressScope())[2] && !JSON.parse(VodkaDB.progressScope())[3]";
    await cdp.waitFor('return '+ready,'source B',30000);
    const json=await cdp.eval("return JSON.stringify(await VodkaDB.exportAllData())");
    const exported=JSON.parse(json).progress;
    assert.ok(exported.some(r=>r.item_hash===ids[0]&&r.slotId==='A'&&r.collected===true));
    assert.ok(exported.some(r=>r.item_hash===ids[1]&&r.slotId==='A'&&r.collected===false));
    assert.ok(exported.some(r=>r.item_hash===ids[3]&&r.slotId==='A'&&r.encounterStatus===1));
    assert.ok(exported.some(r=>r.item_hash===ids[2]&&r.slotId==='B'&&r.collected===true));
    await post(first,'manual-backup',{...await scope(first),profile:'other'},409);
    await cdp.call('Page.navigate',{url:second+'/'});
    await cdp.waitFor('return '+ready,'destination B fresh',30000);
    await cdp.eval("const f=document.querySelector('#file-import'), dt=new DataTransfer();dt.items.add(new File(["+JSON.stringify(json)+"],'migration.json',{type:'application/json'}));f.files=dt.files;f.dispatchEvent(new Event('change'));");
    const waitPin=async(id,status,key='f')=>cdp.waitFor("return (await (await fetch('/api/overlay/pins?full=1')).json()).pins.find(p=>p.id==="+JSON.stringify(id)+")?."+key+"==="+JSON.stringify(status),'restored '+id+' '+status,30000);
    await waitPin(ids[2],1);await waitPin(ids[0],0);
    dest.saveWatcher.resetSlot('A');
    await cdp.waitFor("return VodkaDB.currentSlot()==='A'&&!JSON.parse(VodkaDB.progressScope())[3]",'destination A',30000);
    await waitPin(ids[0],1);await waitPin(ids[1],0);await waitPin(ids[3],1,'encounterStatus');await waitPin(ids[2],0);
    const data=await post(second,'manual-backup',await scope(second));
    assert.equal(data.scopes.find(s=>s.slotId==='A').marks[ids[1]],false);
    assert.equal(cdp.exceptions.length,0);
    console.log('complete overlay backup: A positive, A negative, A partial encounter and B positive; fresh installation restore and profile guard passed');
  }finally{cdp?.close();browser?.kill();await source.stop();await dest.stop();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
