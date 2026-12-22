'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {calibration}=require('../location_calibration');
const {loadLiveActionPins}=require('../live_action_matcher');
const pin=loadLiveActionPins().find(p=>p.id==='hidden-package-056');
const row={subcat:pin.subcat,model:0x9e9fb710,x:pin.wx+5,y:pin.wy,z:4,observationOnly:true};
const scan={x:row.x,y:row.y,z:row.z,model:row.model,action:'object_already_looted',subcats:['yellow-loot-boxes','scoops',pin.subcat,'treasures']};
function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-stash-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return path.join(dir,'sample.json');
}

test('A matching saved model can calibrate only its isolated named stash',t=>{
  const file=temp(t);
  const c=calibration(file,loadLiveActionPins());
  assert.equal(c.observe({...scan,model:0xf93ee2cd}),false);
  assert.equal(c.observe(scan),true);
  assert.deepEqual(c.updates(),[]);
  assert.equal(c.confirm([{...row,model:0xf93ee2cd}]),false);
  assert.equal(c.confirm([row]),true);
  assert.equal(c.savedSite(row),pin.id);
  assert.equal(c.savedSite({...row,z:8}),undefined);
  assert.equal(c.savedSite({...row,x:row.x+.26}),undefined);
  assert.equal(c.savedSite({...row,y:row.y+.26}),undefined);
  const {wx,wy,wz}=c.apply([pin])[0];
  assert.deepEqual([wx,wy,wz],[row.x,row.y,row.z]);
  assert.equal(calibration(file,[pin]).savedSite(row),pin.id);
  assert.deepEqual(calibration(file,[{...pin,name:'Wallet'}]).updates(),[]);
  assert.equal(c.confirm([{...row,z:8}]),true);
  assert.deepEqual(c.updates(),[]);
  assert.equal(c.savedSite(row),undefined);
});

test('Two nearby stashes cannot be calibrated by the same object',t=>{
  assert.ok(calibration(temp(t),[pin]).observe(scan));
  const c=calibration(temp(t),[pin,{...pin,id:'other',wx:pin.wx+20}]);
  assert.equal(c.observe(scan),false);
});

test('Unmapped persisted stash models are observations only, with full model and height checks',()=>{
  const script=`
import sys,json
sys.path.insert(0,sys.argv[1])
from save_parser_bridge import saved_containers
def record(m,z):
    return {"$0x00e97e62":{"$data":m},"$0x0c928991":{"$x":${row.x},"$y":${row.y},"$z":z}}
model='0x6617d8869e9fb710'
assert not saved_containers({"$0x7a47cb05":{"$0x5399d3f4":{"$0x1abb83d2":[record('0x555555559e9fb710',4)]}}})
items=[record(model,4),record(model,None),record('0x555555559e9fb710',4)]
print(json.dumps(saved_containers({"$0x7a47cb05":{"$0x5399d3f4":{"$0x1abb83d2":items*2}}})))`;
  assert.deepEqual(JSON.parse(require('node:child_process').execFileSync('python',
    ['-c',script,path.resolve(__dirname,'..')],{encoding:'utf8'})),[row]);
});

test('A mixed category scan cannot credit an unrelated yellow box for a stash model',t=>{
  const c=calibration(temp(t),[pin]);
  assert.ok(c.blocksScan({id:'yellow-loot-box-065',subcat:'yellow-loot-boxes'},scan));
});

test('Actual Save Garage section reports family activity without assigning any encounter',()=>{
  const script=`
import sys,json
sys.path.insert(0,sys.argv[1])
sys.path.insert(0,sys.argv[2])
from save_parser_bridge import extract_from_jsav_bytes
from test_encounters_193 import save, E, fl
from unittest.mock import patch
sample=save()
section=fl.Save(sample).text(E.SEC)
with patch.object(fl,"Save") as file:
    file.return_value.text.side_effect=lambda key: section if key==E.SEC else b"{}"
    items,*_,ext=extract_from_jsav_bytes(sample)
assert not any(item.get("category")=="encounters" for item in items)
print(json.dumps(ext["encounterFamilies"]))`;
  const rows=JSON.parse(require('node:child_process').execFileSync('python',
    ['-c',script,path.resolve(__dirname,'..'),path.resolve(__dirname,'../../vendor/save-garage/tests')],{encoding:'utf8'}));
  assert.deepEqual(rows.find(r=>r.family==='3a4319f1'),{family:'3a4319f1',attracted:8,engaged:4,exhausted:4});
});
