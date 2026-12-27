'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createServer}=require('../index');

// Production Full parser/watcher/HTTP, using generated files in isolated tmp.
// No game or user save is read or written.
test('All 397 reviewed stunts respect exact successful typed enum and aerial live provenance',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-stunt-proof-'));
  const source=path.join(root,'saves');fs.mkdirSync(source);
  const srv=createServer({rootDir:root,saveDirs:[source],enableSaveWatcher:true,savePollIntervalMs:60000,
    enableAutoPluginSync:false,configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),
    host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await srv.stop();fs.rmSync(root,{recursive:true,force:true});});
  const addr=await srv.start(),api='http://127.0.0.1:'+addr.httpPort;
  const rows=require('../reviewed_completion_links.json').rows.filter(r=>r.kind==='stunt'&&r.status==='verified');
  const ground=rows.filter(r=>['base-jumps','stunt-jumps'].includes(r.category));
  const flights=rows.filter(r=>['knife-flights','under-bridges'].includes(r.category));
  assert.equal(ground.length,155);assert.equal(flights.length,242);
  const sample=[rows.find(r=>r.category==='stunt-jumps'),rows.find(r=>r.category==='base-jumps'),
    rows.find(r=>r.category==='knife-flights'),rows.find(r=>r.category==='under-bridges')];
  const py=String.raw`
import sys,json,base64
sys.path[:0]=[sys.argv[1],sys.argv[2]]
import synth,featurelib as fl
rows,sample=json.loads(sys.argv[3])
keys=[int(r,16) for r in rows]
s=[int(r,16) for r in sample]
def pack(rows):
    # Independent readable stat row; global objective is not a physical pin.
    rows += [('float','totalprogressmade',0,'story000',17.5)]
    return synth.container([(fl.STATS,synth.stats_section(rows))])
def state(v,kind='u8'):
    return [(''+kind,'completionstate',k,'story000',v) for k in keys]
files=[pack(state(1)),pack(state(0)),pack(state(3)),pack(state(2)),pack(state(1,'int32')),
       pack([('bool','found',k,'story000',True) for k in keys]+[('u32','uniquestuntscompleted','totalstunts','story000',397)])]
files += [
 pack([('bool','completionstate',s[2],'story000',True)]),
 pack([('u8','completionstate',s[2],'charlucia',1)]),
 pack([('u8','completionstate',0xdeadbeef,'story000',1)]),
 pack([('u8','completionstate',s[2],'story000',1),('u8','completionstate',s[2],'story000',1)]),
 pack([('u8','completionstate',s[2],'story000',1),('u8','completionstate',s[2],'story000',0)]),
 pack([('u8','completionstate',s[2],'story000',1),('int32','completionstate',s[2],'story000',3)]),
 pack([('u8','completionstate',s[2],'story000',3)]),
]
print(json.dumps([base64.b64encode(x).decode() for x in files]))
`;
  const files=JSON.parse(execFileSync('python',['-B','-c',py,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests'),JSON.stringify([rows.map(r=>r.hashes[0]),sample.map(r=>r.hashes[0])])],{encoding:'utf8'})).map(b=>Buffer.from(b,'base64'));
  let time=100;
  const allIds=new Set(rows.map(r=>r.id));
  const found=async(expected=[])=>{
    const prog=await (await fetch(api+'/api/progress')).json();
    const seen=prog.reviewedCompletion.found.filter(id=>allIds.has(id)).sort();
    assert.deepEqual(seen,[...expected].sort());
    const pins=(await (await fetch(api+'/api/overlay/pins?full=1')).json()).pins;
    const set=new Set(expected);
    for(const p of pins.filter(p=>allIds.has(p.id)))assert.equal(p.f,set.has(p.id)?1:0,p.id);
  };
  async function write(slot,file){const dest=path.join(source,slot+'.sav');fs.writeFileSync(dest,file);fs.utimesSync(dest,++time,time);await srv.saveWatcher.scanNow();}
  await write('one',files[0]);await found(rows.map(r=>r.id));
  await write('one',files[1]);await found();
  await write('one',files[2]);await found(ground.map(r=>r.id));
  // Unsupported/unknown type is not an authoritative negative in same slot.
  await write('one',files[3]);await found(ground.map(r=>r.id));
  await write('one',files[1]);await found();
  await write('one',files[4]);await found(rows.map(r=>r.id));
  // On new slot, unsupported state, mere discovery, global counter and
  // malformed or duplicate individual facts cannot award any physical pin.
  for(let i=5;i<files.length;i++){await write('other-'+i,files[i]);await found();}
  await write('new',files[3]);await found();
  const wire=(row,extra={},source='runtime_hook')=>srv.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'progress_update',category:'stunts',source,
    item_hash:row.hashes[0],native_id:'0x37FD10C1898043D5',collected:true,...extra})),{address:'127.0.0.1'});
  for(const row of sample.slice(2)){
    wire(row);for(const v of [0,2,3,4,'1',true,1.5,null])wire(row,{completion_state:v});
    wire(row,{completion_state:1,native_id:'0x518C0B70EE4A192D'});
    wire(row,{completion_state:1},'save_parser');wire(row,{completion_state:1},'collectible_pickup');
  }
  for(const row of sample.slice(0,2)){wire(row,{completion_state:2});wire(row,{completion_state:'1'});}
  await found();
  wire(sample[0]);wire(sample[1],{completion_state:3});wire(sample[2],{completion_state:1});wire(sample[3],{completion_state:1});
  await found(sample.map(r=>r.id));
});
