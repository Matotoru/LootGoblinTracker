'use strict';

// Replay a synthetic session on loopback. Simulated timestamps are not wall time.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {once} = require('node:events');
const {setImmediate: yieldLoop} = require('node:timers/promises');
const {WebSocket} = require('../server/node_modules/ws');
const {createServer} = require('../server/index');

async function run() {
  assert.ok(global.gc, 'Use node --expose-gc scripts/qa-telemetry-stress.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'lgt-load-'));
  const server = createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    enableSaveWatcher:false,enableAutoPluginSync:false,saveDirs:[],configPath:path.join(dir,'config.json')});
  let client;
  try {
    const info = await server.start();
    client = new WebSocket('ws://127.0.0.1:'+info.wsPort+'/?role=observer',
      {origin:'http://127.0.0.1:'+info.httpPort});
    await once(client,'open');
    const peer = [...server.wss.clients][0];
    const sender = {address:'127.0.0.1'};
    const input = data => server.udpSocket.emit('message',Buffer.from(JSON.stringify(data)),sender);
    const samples = [];
    let peak = 0;
    // The same scan without model identity must never credit a nearby box.
    input({type:'live_action_pickup',action:'object_already_looted',x:-4069.7,y:7404.1,z:27.9,subcats:['yellow-loot-boxes']});
    for(let block=0;block<12;block++) {
      if(block%3===0) client.pause();
      if(block%3===1) client.resume();
      for(let n=0;n<27000;n++) {
        const frame = block*27000+n;
        input({type:'telemetry',ts:1+Math.floor(frame*1000/30),x:frame%2048,y:frame%200,z:7});
        if(n%300===0) input({type:'live_action_pickup',action:'object_already_looted',
          x:-4097.077,y:7168.524,z:73.891,model:0xc0323ac3,subcats:['yellow-loot-boxes']});
        peak=Math.max(peak,peer.bufferedAmount);
        if(n%200===199) await yieldLoop();
      }
      global.gc();
      samples.push(Math.round(process.memoryUsage().heapUsed/104857.6)/10);
      assert.equal(client.readyState,WebSocket.OPEN);
    }
    const latest=new Promise(resolve=>client.on('message',raw=>{
      if(JSON.parse(raw).x===-7777) resolve();
    }));
    input({type:'telemetry',x:-7777,y:0,z:0});
    const timer=setTimeout(()=>client.terminate(),10000);
    try {
      await Promise.race([latest,once(client,'close').then(()=>{throw Error('Missing final position');})]);
    } finally { clearTimeout(timer); }
    const response=await fetch('http://127.0.0.1:'+info.httpPort+'/api/progress');
    const progress=await response.json();
    assert.equal(progress.items.some(p=>p.pinId==='yellow-loot-box-221'),false);
    assert.equal(progress.items.filter(p=>p.pinId==='yellow-loot-box-790').length,1);
    assert.ok(peak<65536,'Excessive telemetry backlog');
    console.log(JSON.stringify({frames:324000,observations:1080,peakBytes:peak,heapMiB:samples}));
  } finally {
    client?.terminate();
    await server.stop();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
