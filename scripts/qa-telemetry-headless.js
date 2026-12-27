'use strict';
// Reproducible CPU/load baseline for the native-only (no WS subscribers) use case.
// No actual UDP or game command sockets are used by the synthetic frames.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {once}=require('node:events');
const {WebSocket}=require('../server/node_modules/ws');
const {createServer}=require('../server/index');
async function run(){
  assert.ok(global.gc,'Use node --expose-gc scripts/qa-telemetry-headless.js');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-headless-'));
  const server=createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    enableSaveWatcher:false,enableAutoPluginSync:false,saveDirs:[],configPath:path.join(dir,'config.json')});
  let client;
  try {
    const info=await server.start();
    const frames=Array.from({length:20000},(_,i)=>Buffer.from(JSON.stringify({type:'telemetry',ts:i*33+1,
      x:i%2048,y:i%200,z:7,heading_rad:1.2,heading:68,map_open:false,in_vehicle:true,zone_hash:'0x12345678'})));
    const sender={address:'127.0.0.1'};
    const work=n=>{for(let i=0;i<n;i++)server.udpSocket.emit('message',frames[i%frames.length],sender);};
    work(30000);
    const runs=[];
    for(let i=0;i<5;i++){
      global.gc();const cpu=process.cpuUsage(),start=performance.now();
      work(200000);
      const wall=performance.now()-start,cost=process.cpuUsage(cpu);
      global.gc();
      runs.push({elapsedMs:Math.round(wall),cpuMs:Math.round((cost.user+cost.system)/1000),
        heapMiB:Math.round(process.memoryUsage().heapUsed/104857.6)/10});
    }
    const progress=await fetch('http://127.0.0.1:'+info.httpPort+'/api/health').then(r=>r.json());
    assert.equal(progress.telemetryCount,1030000);
    assert.equal(progress.wsClients,0);
    const last=JSON.parse(frames[frames.length-1]);
    const origin='http://127.0.0.1:'+info.httpPort;
    const before=performance.now();
    const snapshot=await fetch(origin+'/api/progress').then(r=>r.json());
    const httpSnapshotMs=performance.now()-before;
    assert.equal(snapshot.lastTelemetry.ts,last.ts);
    client=new WebSocket('ws://127.0.0.1:'+info.wsPort+'/?role=observer',{origin});
    await once(client,'open');
    const message=once(client,'message');
    client.send(JSON.stringify({type:'get_state'}));
    const [raw]=await message;
    assert.equal(JSON.parse(raw).telemetry.ts,last.ts,'Late subscriber received latest unseen frame');
    console.log(JSON.stringify({framesPerRun:200000,runs,httpSnapshotMs:Math.round(httpSnapshotMs*10)/10}));
  }finally{client?.terminate();await server.stop();fs.rmSync(dir,{recursive:true,force:true});}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
