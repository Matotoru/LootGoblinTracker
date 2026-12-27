'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const dgram=require('node:dgram');
const {once}=require('node:events');
const {execFileSync}=require('node:child_process');
const {createServer}=require('../index');
const {loadDataCatalog}=require('../catalog');
const root=path.resolve(__dirname,'..');
function evidenceFixtures(){
 const script=`
import sys,json,base64
sys.path[:0]=[sys.argv[1],sys.argv[2]]
import save_parser_bridge as b,synth,featurelib as fl
from test_collectibles2_kenton import tables,K

def stat(rows):return (fl.STATS,synth.stats_section(rows))
def story(p=50.0):return ('float','totalprogressmade','story','story000',p)
def bank(n):return ('int32',0x85209c63,'bankrobbery','story000',n)
def extra_rows():return [('float','totalprogressmade','styles','story000',10.0),('float','totalprogressmade',0x3c1ff692,'story000',fl.pct32(1,33)),('float','totalprogressmade','booksandmagazines','story000',fl.pct32(3,30)),('float','totalprogressmade','wainklocations','story000',12.0)]
def save(rows,coll=None):
    sections=[stat(rows)]
    if coll is not None:sections.append((K.SEC,synth.code_section(K.SEC,tables(coll))))
    return synth.container(sections)
valid=[story(57.25),('float','totalprogressmade',0,'story000',28.5),bank(4),('int32','numcollected','collectiblesetscompleted','story000',2),('u32','uniqueraceswon',0,'story000',4),('u8','uniquemeditations',0,'story000',3),*extra_rows()]
# Valid story owner duplicate and invalid unknown group are distinct from a legitimate zero.
malformed=[story(20.0),story(99.0),('float','totalprogressmade',0,'story000',28.0),bank(1),bank(22),('float','totalprogressmade','styles','story000',11.234),('int32','uniquemeditations',0,'story000',18),('int32','numcollected','collectiblesetscompleted','wrong_owner',5),('int32','totalprogressmade','wainklocations','story000',100)]
keys=sorted(int(h,16) for h in b.FLAMINGO_SAVE_KEYS)
# Actual vendor table helper supplies complete U rows for all 125 game keys.
files=[save(valid),save(malformed),save([story(),bank(0)]),save([story(51)]),save([story(52)]),save([story()],{}),save([story()],{keys[0]:(1,5),keys[1]:(1,5)}),save([story()],{keys[0]:(1,7)})]
print(json.dumps([base64.b64encode(x).decode() for x in files]))
`;
 return JSON.parse(execFileSync('python',['-B','-c',script,root,path.resolve(__dirname,'../../vendor/save-garage/tests')],{encoding:'utf8'})).map(b=>Buffer.from(b,'base64'));
}
const line=(p,k)=>p.checklist.checklist?.lines.find(l=>l.key===k);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-checklist-proof-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const source=path.join(dir,'copies');fs.mkdirSync(source);
 const srv=createServer({host:'127.0.0.1',rootDir:dir,saveDirs:[source],enableSaveWatcher:true,savePollIntervalMs:60000,enableAutoPluginSync:false,configPath:path.join(dir,'config.json'),calibrationPath:path.join(dir,'calibration.json'),httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
 const info=await srv.start();t.after(()=>srv.stop());
 const socket=dgram.createSocket('udp4');socket.bind(0,'127.0.0.1');await once(socket,'listening');t.after(()=>socket.close());
 let time=100;
 const progress=async()=>await(await fetch('http://127.0.0.1:'+info.httpPort+'/api/progress')).json();
 const send=msg=>socket.send(Buffer.from(JSON.stringify(msg)),info.udpPort,'127.0.0.1');
 async function write(slot,b){const p=path.join(source,slot+'.sav');fs.writeFileSync(p,b);fs.utimesSync(p,++time,time);await srv.saveWatcher.scanNow();return progress();}
 async function until(fn){for(let i=0;i<80;i++){const p=await progress();if(fn(p))return p;await sleep(12);}assert.fail('Timeout waiting for exact checklist evidence');}
 return {write,progress,send,until};
}

test('typed indexed story percentage, exact counters and representable no-counter lines are read; malformed rows stay unknown',async t=>{
 const [valid,invalid]=evidenceFixtures(), f=await fixture(t);
 const a=await f.write('a',valid);
 assert.equal(loadDataCatalog().thresholds.thresholds.find(r=>r.key==='story').required_for_100,100);
 assert.equal(line(a,'story').pct,57.25);assert.equal(line(a,'story').source,'percent');
 assert.equal(a.checklist.checklist.overall.stored,28.5);
 assert.equal(a.checklist.counts.bankjobs,4);assert.equal(a.checklist.countSources.bankjobs,'save_counter');
 assert.equal(a.checklist.counts.kenton,2);assert.equal(a.checklist.counts.races,4);assert.equal(a.checklist.counts.meditation,3);
 for(const [key,n] of [['styles',7],['underwater',1],['magazines',3],['waink',12]]){
   assert.equal(a.checklist.counts[key],n);assert.equal(a.checklist.countSources[key],'save_percent');
 }
 const b=await f.write('b',invalid);assert.notEqual(a.slotId,b.slotId);
 for(const key of ['story','bankjobs','meditation','kenton','styles','waink'])assert.equal(line(b,key).value,null,key);
 assert.equal(b.checklist.counts.bankjobs,undefined);assert.equal(b.checklist.checklist.overall.stored,28);
});
test('fresh save zero replaces stale live counter; partial same-slot observations preserve live; ordered lower native value and slot boundary',async t=>{
 const [valid,,zero,partial,other]=evidenceFixtures(), f=await fixture(t);
 const a=await f.write('a',valid);await sleep(10);
 const first=Date.now();f.send({type:'checklist_update',ts:first,counts:{bankjobs:7,cat_bankjobs:25}});
 await f.until(p=>p.checklist.counts.bankjobs===7&&p.checklist.countSources.bankjobs==='native');
 const z=await f.write('a',zero);assert.equal(z.checklist.counts.bankjobs,0);assert.equal(z.checklist.countSources.bankjobs,'save_counter');
 f.send({type:'checklist_update',ts:first,counts:{bankjobs:22}});f.send({type:'checklist_update',counts:{bankjobs:21}});await sleep(40);
 assert.equal((await f.progress()).checklist.counts.bankjobs,0);
 await sleep(10);f.send({type:'checklist_update',ts:Date.now(),counts:{bankjobs:5}});await f.until(p=>p.checklist.counts.bankjobs===5);
 const partialResult=await f.write('a',partial);assert.equal(partialResult.checklist.counts.bankjobs,5);assert.equal(partialResult.checklist.countSources.bankjobs,'native');
 await sleep(10);const newer=Date.now();f.send({type:'checklist_update',ts:newer,counts:{bankjobs:1,meditation:19}});await f.until(p=>p.checklist.counts.bankjobs===1);
 f.send({type:'checklist_update',ts:newer-1,counts:{bankjobs:9}});f.send({type:'checklist_update',ts:'bad',counts:{bankjobs:22}});await sleep(30);
 const beforeOther=await f.progress();assert.equal(beforeOther.checklist.counts.bankjobs,1);assert.equal(beforeOther.checklist.counts.meditation,3);
 const b=await f.write('b',other);assert.notEqual(a.slotId,b.slotId);assert.equal(b.checklist.counts.bankjobs,undefined);assert.equal(b.checklist.counts.cat_bankjobs,undefined);
 f.send({type:'checklist_update',ts:Date.now(),slotId:a.slotId,counts:{bankjobs:22}});await sleep(30);assert.equal((await f.progress()).checklist.counts.bankjobs,undefined);
});
test('complete flamingo U family proves zero and two; invalid state is unknown without crossing slot scope',async t=>{
 const [,,,,,zero,two,invalid]=evidenceFixtures();const f=await fixture(t);
 assert.equal((await f.write('a',zero)).extendedProgress.flamingosCompleted,0);
 assert.equal((await f.write('a',two)).extendedProgress.flamingosCompleted,2);
 assert.equal((await f.write('a',invalid)).extendedProgress.flamingosCompleted,2,'Last same-slot exact count retained through unknown');
 assert.equal((await f.write('b',invalid)).extendedProgress.flamingosCompleted,undefined,'Unverified new slot does not inherit');
});
