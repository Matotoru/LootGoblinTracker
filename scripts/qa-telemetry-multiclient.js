'use strict';
// Isolated synthetic Full-server soak: desktop + two companion readers.
// Simulated timestamps are not real session duration and CPU/GPU FPS is not measured.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {once}=require('node:events');
const {setImmediate:yieldLoop}=require('node:timers/promises');
const {WebSocket}=require('../server/node_modules/ws');
const {createServer}=require('../server/index');

async function main(){
  assert.ok(global.gc,'Use node --expose-gc scripts/qa-telemetry-multiclient.js');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-multi-'));
  const server=createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,
    enableSaveWatcher:false,enableAutoPluginSync:false,saveDirs:[],configPath:path.join(dir,'config.json')});
  const clients=new Set();
  try{
    const info=await server.start(),base='http://127.0.0.1:'+info.httpPort;
    let invalidReceived=0,totalValid=0;
    async function connect(){
      const ws=new WebSocket('ws://127.0.0.1:'+info.wsPort+'/?role=observer',{origin:base});
      clients.add(ws);
      const state={ws,last:null,received:0};
      ws.on('message',raw=>{
        const msg=JSON.parse(raw);
        if(msg.type!=='telemetry')return;
        if(!Number.isFinite(msg.x)||!Number.isFinite(msg.y)||msg.x===-999999)invalidReceived++;
        state.last=msg;state.received++;totalValid++;
      });
      await once(ws,'open');
      return state;
    }
    const desktop=await connect(), slow=await connect();
    let mobile=await connect(), peak=0,invalidSent=0,observations=0,validSent=0;
    const heap=[];
    const send=msg=>server.udpSocket.emit('message',Buffer.from(typeof msg==='string'?msg:JSON.stringify(msg)),{address:'127.0.0.1'});
    // The same scan without model identity must never credit a nearby box.
    send({type:'live_action_pickup',action:'object_already_looted',x:-4069.7,y:7404.1,z:27.9,subcats:['yellow-loot-boxes']});
    for(let b=0;b<9;b++){
      if(b%3===0)slow.ws.pause();
      if(b%3===1)slow.ws.resume();
      if(b===3||b===6){
        const closed=once(mobile.ws,'close');mobile.ws.terminate();await closed;
        clients.delete(mobile.ws);mobile=await connect();
      }
      for(let n=0;n<20000;n++){
        const f=b*20000+n;
        send({type:'telemetry',ts:f+1,x:f%1800,y:f%300,z:7,map_open:f%8000<4000});
        validSent++;
        if(n%80===0){
          send('{"type":"telemetry","x":-999999,"y":1e309,"map_open":true}');
          invalidSent++;
        }
        if(n%300===0){
          send({type:'live_action_pickup',action:'object_already_looted',x:-4097.077,y:7168.524,z:73.891,model:0xc0323ac3,subcats:['yellow-loot-boxes']});
          observations++;
        }
        for(const peer of server.wss.clients)peak=Math.max(peak,peer.bufferedAmount);
        if(n%200===199)await yieldLoop();
      }
      global.gc();heap.push(Math.round(process.memoryUsage().heapUsed/104857.6)/10);
      assert.equal(desktop.ws.readyState,WebSocket.OPEN);
      assert.equal(slow.ws.readyState,WebSocket.OPEN);
      assert.equal(mobile.ws.readyState,WebSocket.OPEN);
    }
    slow.ws.resume();
    const final={type:'telemetry',x:-7777,y:56,z:7,ts:999999999,map_open:false};
    send(final);validSent++;
    const limit=Date.now()+10000;
    while([desktop,slow,mobile].some(c=>c.last?.ts!==final.ts)&&Date.now()<limit)
      await new Promise(resolve=>setTimeout(resolve,20));
    for(const c of [desktop,slow,mobile]){assert.equal(c.last?.ts,final.ts);assert.ok(c.received>0);}
    const health=await fetch(base+'/api/health').then(r=>r.json());
    const progress=await fetch(base+'/api/progress').then(r=>r.json());
    assert.equal(health.telemetryCount,validSent);
    assert.equal(invalidReceived,0);
    assert.equal(progress.items.some(p=>p.pinId==='yellow-loot-box-221'),false);
    assert.equal(progress.items.filter(p=>p.pinId==='yellow-loot-box-790').length,1);
    assert.equal(progress.lastTelemetry.ts,final.ts);
    assert.ok(peak<65536,'Excessive telemetry backlog');
    console.log(JSON.stringify({validSent,invalidSent,observations,totalValid,peakBytes:peak,heapMiB:heap,reconnections:2,finalClients:3}));
  }finally{
    for(const ws of clients)ws.terminate();
    await server.stop();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});