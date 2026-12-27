"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {createServer}=require("../index");

test("Malformed plaintext collectible aliases/widths cannot mark or switch the last complete slot",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"lgt-plain-bounds-")),source=path.join(root,"saves");fs.mkdirSync(source);
  const srv=createServer({rootDir:root,saveDirs:[source],enableSaveWatcher:true,savePollIntervalMs:60000,enableAutoPluginSync:false,
    configPath:path.join(root,"config.json"),calibrationPath:path.join(root,"calibration.json"),host:"127.0.0.1",httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0});
  t.after(async()=>{await srv.stop();fs.rmSync(root,{recursive:true,force:true});});
  const addr=await srv.start(),url="http://127.0.0.1:"+addr.httpPort+"/api/progress";
  let now=100;
  const wrap=table=>({CodeSaveBlocks:[{Name:"e4fcc5fa",Data:{InfiniteCollectibles:table}}]});
  const valid={keys:[" 0X34178513 "],stateFlags:[5],foundCounts:[4294967295],turnedInCounts:[0]};
  async function write(slot,data){
    const file=path.join(source,slot+".sav");fs.writeFileSync(file,typeof data==="string"?data:JSON.stringify(data));fs.utimesSync(file,++now,now);
    await srv.saveWatcher.scanNow();return (await fetch(url)).json();
  }
  const confirmed=await write("valid",wrap(valid));
  assert.ok(confirmed.reviewedCompletion.found.includes("1cdoqb2"));
  const slot=srv.saveWatcher.slotId;
  const base={keys:["34178513"],stateFlags:[5],foundCounts:[1],turnedInCounts:[0]};
  const malformed=[
    {...base,foundCounts:[4294967296]}, {...base,turnedInCounts:[4294967296]},
    {...base,stateFlags:[256]}, {...base,stateFlags:[true]}, {...base,timestampsSec:[]},
    {...base,cab27d5f:[0]}, {...base,"2c99b768":["514c6370"]},
    {...base,"69e24cfe":[0]}, {...base,"9607f9af":[1]},
    {...base,turnedInCounts:[null]},
  ].map(wrap);
  malformed.push(JSON.stringify(wrap(base)).replace('"stateFlags":[5]','"stateFlags":[5.0]'));
  malformed.push(JSON.stringify(wrap(base)).replace('"foundCounts":[1]','"foundCounts":[1.0]'));
  malformed.push(JSON.stringify(wrap(base)).replace('"stateFlags":[5]','"stateFlags":[5],"stateFlags":[0]'));
  malformed.push({CodeSaveBlocks:[...wrap(base).CodeSaveBlocks,{Name:"e4fcc5fa",Data:{UniqueCollectibles:{keys:["e2e7de31"],stateFlags:[5]}}}]});
  for(let i=0;i<malformed.length;i++){
    const after=await write("bad-"+i,malformed[i]);assert.equal(srv.saveWatcher.slotId,slot,"fixture "+i);
    assert.equal(srv.saveWatcher.importStatus,"error");assert.ok(after.reviewedCompletion.found.includes("1cdoqb2"));
  }
  const pair=await write("new",wrap({keys:["bb37d528","bb37d528","34178513"],stateFlags:[5,5,5],foundCounts:[1,1,1]}));
  assert.ok(pair.reviewedCompletion.found.includes("1cdoqb2"));assert.ok(!pair.items.some(x=>x.hash==="bb37d528"));
});
