'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createServer}=require('../index');

// Public researcher reports #412, #629 and #619 are hypotheses/controls,
// NOT new approved logical encounter outcomes. This exercises the actual
// server save decoder/watcher + overlay endpoint using synthetic JSAV only.
test('Unverified public encounter tags or permanent family cooldowns cannot mark any encounter',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-candidate-encounters-'));
  const source=path.join(root,'saves');fs.mkdirSync(source);
  const srv=createServer({rootDir:root,saveDirs:[source],enableSaveWatcher:true,
    enableAutoPluginSync:false,savePollIntervalMs:60000,configPath:path.join(root,'config.json'),
    calibrationPath:path.join(root,'calibration.json'),host:'127.0.0.1',
    httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await srv.stop();fs.rmSync(root,{recursive:true,force:true});});
  const addr=await srv.start(),base='http://127.0.0.1:'+addr.httpPort;
  const script=String.raw`
import sys,json,base64
sys.path.insert(0,sys.argv[1]);sys.path.insert(0,sys.argv[2])
import synth,featurelib as fl,completiondata as cd
from test_missables import tags_section
from test_nopaws import flow_section
from test_encounters_193 import cooldowns
anchor=(fl.STATS,synth.stats_section([('int32','completionstate',cd.BASE_JUMPS[0],'story000',0)]))
# Actual family/variation/category and expire values reported for merely
# seeing the VR character through a window. Other records are synthetic.
vr=[(0x8cb946ac,0xffffffff,0,1),(0x8cb946ac,0xffffffff,4,2)]
lawyer=[(0x3a4319f1,0xffffffff,v,c) for v in range(3) for c in (1,2)]
tags=[0x28d9d595,0xdcbe57fc,0xc80e4f67,0x82dd0276,0x2d32b93d,0x337407f0,0xf4e96663,0xb73b54fc,0xbf9b9e8c,0x6edea84d]
def sample(ts,done):
  return synth.container([anchor,(0x749dffa7,cooldowns(vr+lawyer)),
    (0x8496351d,tags_section(ts)),(0xd9851844,flow_section(done=done))])
print(json.dumps([base64.b64encode(x).decode() for x in [
  sample(tags,[]),sample(tags+[0x0308b043],[0x7393ef18,0xd263d73e])]]))
`;
  const files=JSON.parse(execFileSync('python',['-B','-c',script,path.resolve(__dirname,'..'),
    path.resolve(__dirname,'../../vendor/save-garage/tests')],{encoding:'utf8'})).map(b=>Buffer.from(b,'base64'));
  const group=require('../reviewed_encounter_groups.json').groups.find(g=>g.id==='no-paws-clause');
  assert.equal(group.pins.length,4);
  const verified=new Set(group.pins.map(p=>p.id));
  let time=100;
  for(let i=0;i<files.length;i++){
    const file=path.join(source,'slot-'+i+'.sav');fs.writeFileSync(file,files[i]);fs.utimesSync(file,++time,time);
    await srv.saveWatcher.scanNow();assert.notEqual(srv.saveWatcher.importStatus,'error');
    const progress=await (await fetch(base+'/api/progress')).json();
    assert.deepEqual(progress.encounterGroupStates,i===0?{}:{'no-paws-clause':2});
    const pins=(await (await fetch(base+'/api/overlay/pins?full=1')).json()).pins.filter(p=>p.c==='encounters');
    assert.equal(pins.length,1219);
    for(const pin of pins){
      const completed=i===1&&verified.has(pin.id);
      assert.equal(pin.encounterStatus,completed?2:0,pin.id);
      assert.equal(pin.f,completed?1:0,pin.id);
    }
  }
});
