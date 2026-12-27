'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createServer}=require('../index');

// Actual synthetic indexed save -> embedded Python -> watcher -> HTTP.
// No real save, game, runtime or install is used.
test('Six individual bottle flags require exact typed FOUND story000 evidence with slot authority',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-bottles-'));
  const source=path.join(root,'saves');fs.mkdirSync(source);
  const srv=createServer({rootDir:root,saveDirs:[source],enableSaveWatcher:true,savePollIntervalMs:60000,
    enableAutoPluginSync:false,configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),
    host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await srv.stop();fs.rmSync(root,{recursive:true,force:true});});
  const addr=await srv.start(),base='http://127.0.0.1:'+addr.httpPort;
  const rows=require('../reviewed_bottle_links.json').rows;
  const code=String.raw`
import sys,json,base64
sys.path[:0]=[sys.argv[1],sys.argv[2]]
import synth,featurelib as fl
keys=[int(r['hashes'][0],16) for r in json.loads(sys.argv[3])]
def pack(rows):
    # A legitimate independent progress reader keeps a negative fixture readable.
    rows += [('u8','nummessagesinabottlefound',0,'story000',6),
             ('float','totalprogressmade',0,'story000',17.5)]
    return synth.container([(fl.STATS,synth.stats_section(rows))])
def flags(k=None):
    return [('bool','found',h,'story000',h==k) for h in keys]
files=[pack(flags(k)) for k in keys]+[pack(flags())]
files += [
 pack([('bool','found',keys[0],'charlucia',True)]),
 pack([('bool','meditatedatspot',keys[0],'story000',True)]),
 pack([('u8','found',keys[0],'story000',1)]),
 pack([('bool','found',0xdeadbeef,'story000',True)]),
 pack([('bool','found',keys[0],'story000',True),('bool','found',keys[0],'story000',True)]),
 pack([('bool','found',keys[0],'story000',True),('bool','found',keys[0],'story000',False)]),
 pack([('bool','found',keys[0],'story000',True),('u8','found',keys[0],'story000',1)]),
 pack([]),
]
# Invalid lexical Bool representation must not masquerade as true.
raw=synth.stats_section(flags(keys[0]))
assert b'true' in raw
files.append(synth.container([(fl.STATS,raw.replace(b'true',b'1',1))]))
print(json.dumps([base64.b64encode(x).decode() for x in files]))
`;
  const files=JSON.parse(execFileSync('python',['-B','-c',code,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests'),JSON.stringify(rows)],{encoding:'utf8'})).map(b=>Buffer.from(b,'base64'));
  let time=100;
  const progress=async()=>await (await fetch(base+'/api/progress')).json();
  const found=async(expected=[])=>{
    const prog=await progress();
    const foundIds=prog.reviewedCompletion.found.filter(id=>rows.some(r=>r.id===id)).sort();
    assert.deepEqual(foundIds,[...expected].sort());
    const pins=(await (await fetch(base+'/api/overlay/pins?full=1')).json()).pins;
    for(const r of rows)assert.equal(pins.find(p=>p.id===r.id).f,expected.includes(r.id)?1:0,r.id);
    for(const item of prog.items.filter(x=>rows.some(r=>r.hashes[0]===x.hash))) {
      assert.equal(item.source,'save_parser');
      assert.equal(item.category,'bottles');
    }
  };
  async function write(slot,file){const dest=path.join(source,slot+'.sav');fs.writeFileSync(dest,file);fs.utimesSync(dest,++time,time);await srv.saveWatcher.scanNow();}
  for(let i=0;i<rows.length;i++){
    await write('one',files[i]);await found([rows[i].id]);
  }
  await write('one',files[6]);await found();
  for(let i=7;i<files.length-1;i++){
    await write('other-'+i,files[i]);await found();
  }
  await write('fresh',files[0]);await found([rows[0].id]);
  const slot=srv.saveWatcher.slotId;
  await write('invalid',files.at(-1));assert.equal(srv.saveWatcher.importStatus,'error');
  assert.equal(srv.saveWatcher.slotId,slot);await found([rows[0].id]);
  await write('fresh',files[6]);await found();
  for(const source of ['runtime_hook','save_parser','collectible_pickup']){
    srv.udpSocket.emit('message',Buffer.from(JSON.stringify({type:'progress_update',category:'bottles',source,
      item_hash:rows[1].hashes[0],native_id:'0x518C0B70EE4A192D',collected:true})),{address:'127.0.0.1'});
  }
  await found();
});
