'use strict';
// A synthetic loopback soak that uses the actual UDP listener, WS peers, HTTP,
// current pin catalog, and isolated save watcher. No game sockets or real saves.
// Workload is deliberately accelerated; wall time and simulated frames are distinct.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {once}=require('node:events');
const {performance,monitorEventLoopDelay}=require('node:perf_hooks');
const {setTimeout:sleep}=require('node:timers/promises');
const dgram=require('node:dgram');
const {WebSocket}=require('../server/node_modules/ws');
const {createServer}=require('../server/index');

async function main(){
  assert.ok(global.gc,'Use node --expose-gc scripts/qa-telemetry-udp-soak.js');
  const int=(k,d,min,max)=>{const v=Number(process.env[k]??d);assert.ok(Number.isInteger(v)&&v>=min&&v<=max,k);return v;};
  const cycles=int('SOAK_CYCLES',12,2,30);
  const frames=int('SOAK_FRAMES',20000,64,100000);
  const minPhaseMs=int('SOAK_PHASE_MS',10000,500,60000);
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-udp-soak-'));
  const saveDir=path.join(root,'saves'); fs.mkdirSync(saveDir);
  const watcherRoot={rootDir:root,saveDirs:[saveDir],enableSaveWatcher:true,savePollIntervalMs:600000,
    enableAutoPluginSync:false,configPath:path.join(root,'config.json'),calibrationPath:path.join(root,'calibration.json'),
    host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0};
  const server=createServer(watcherRoot);
  const udp=dgram.createSocket('udp4');
  const clients=new Set();
  const soaks=[];
  let received=0,lastSent=0,tx=0,valid=0,invalid=0,wrongFrame=0,peakBytes=0,wsTelemetry=0;
  let telemetrySequence=0, senderSequence=0, wsReconnects=0, slotTransitions=0;
  let previousSlot,previousPacket,previousControl;
  const sid='0123456789abcdef0123456789abcdef';
  const loop=monitorEventLoopDelay({resolution:10});
  const snapMiB=()=>Object.fromEntries(Object.entries(process.memoryUsage()).map(([k,v])=>[k,Math.round(v/104857.6)/10]));
  const box={type:'live_action_pickup',action:'object_already_looted',subcats:['yellow-loot-boxes'],
    x:-4069.7,y:7404.1,z:27.9,radius:4,model:0xc0323ac3};
  const stunt={type:'progress_update',source:'runtime_hook',native_id:'0x37FD10C1898043D5',
    category:'stunts',item_hash:'0x00000000F8008CF3',completion_state:1};
  const packet=body=>({sender_id:sid,sender_seq:++senderSequence,ts:Date.now(),...body});
  const telemetry=(map_open=false)=>{const t=++telemetrySequence;return packet({
    type:'telemetry',x:1000+t%1200,y:t%1200,z:16+t%11,heading_rad:.4,heading:23,map_open,in_vehicle:false,frame:t});};
  let addr;
  const get=async endpoint=>{const r=await fetch('http://127.0.0.1:'+addr.httpPort+endpoint);
    assert.ok(r.ok,endpoint+' status '+r.status); return r.json();};
  let onReceived;
  server.udpSocket.on('message',()=>{received++;if(onReceived)onReceived();});
  async function sendBatch(msgs){
    const target=tx+msgs.length;
    tx=target;lastSent=Date.now();
    const complete=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{onReceived=null;reject(Error('UDP delivery timeout: '+received+'/'+target));},5000);
      onReceived=()=>{if(received===target){clearTimeout(timer);onReceived=null;resolve();}};
    });
    try {
      await Promise.all(msgs.map(msg=>new Promise((resolve,reject)=>
        udp.send(typeof msg==='string'?msg:JSON.stringify(msg),addr.udpPort,'127.0.0.1',e=>e?reject(e):resolve()))));
      await complete;
    } catch(e){await complete.catch(()=>{});throw e;}
    for(const peer of server.wss.clients)peakBytes=Math.max(peakBytes,peer.bufferedAmount);
  }
  async function connect(){
    const ws=new WebSocket('ws://127.0.0.1:'+addr.wsPort+'/?role=observer',{origin:'http://127.0.0.1:'+addr.httpPort});
    clients.add(ws);
    const state={ws,last:null,lastSnapshot:null,received:0};
    ws.on('message',raw=>{
      const msg=JSON.parse(raw);
      if(msg.type==='telemetry'){
        if(!Number.isFinite(msg.x)||!Number.isFinite(msg.y)||msg.x===-999999)wrongFrame++;
        state.last=msg;state.received++;wsTelemetry++;
      }else if(msg.type==='state_snapshot')state.lastSnapshot=msg;
    });
    await once(ws,'open');return state;
  }
  async function waitFrame(states, f){
    const limit=Date.now()+10000;
    while(states.some(state=>state.last?.frame!==f)&&Date.now()<limit)await sleep(20);
    for(const state of states)assert.equal(state.last?.frame,f,'WS failed to converge to final frame');
  }
  const exact=()=>[...new Set(['f8008cf3','yellow-loot-box-221'])].sort();
  const progressHashes=progress=>progress.items.map(item=>item.hash).sort();
  const blocks=[{Name:'dbf71c51',Data:{Discoverables:[{DiscoverableType:3,NameHashes:[],Flags:[]}]}}];
  async function setSlot(n){
    // All files are artificial plaintext tables within a generated temp dir;
    // monotonically different file mtimes force a real watcher handover.
    const fp=path.join(saveDir,'slot'+String(n).padStart(3,'0')+'.sav');
    fs.writeFileSync(fp,JSON.stringify({CodeSaveBlocks:blocks}));
    fs.utimesSync(fp,100+n,100+n);
    await server.saveWatcher.scanNow();
    const p=await get('/api/progress');
    assert.ok(p.slotId);
    if(previousSlot){assert.notEqual(p.slotId,previousSlot);slotTransitions++;}
    previousSlot=p.slotId;
    assert.deepEqual(progressHashes(p),[]);
    return p;
  }
  const begin=performance.now(),cpu=process.cpuUsage();
  loop.enable();
  try{
    addr=await server.start();
    const desktop=await connect(), slow=await connect();
    let mobile=await connect();
    assert.ok((await get('/api/data/extended')).ok);
    const initial=await get('/api/overlay/pins?full=1');
    assert.equal(initial.pins.length,10840);
    for(let b=0;b<cycles;b++){
      const phaseBegin=performance.now();
      await setSlot(b);
      if(previousPacket){
        await sendBatch([{...previousPacket,ts:Date.now()},{...previousControl,ts:Date.now()}]);
        assert.deepEqual(progressHashes(await get('/api/progress')),[],'old seq leaked across slot');
      }
      const veto=packet({...box,not_looted:[{x:box.x,y:box.y,z:box.z}]});
      await sendBatch([veto]);
      assert.deepEqual(progressHashes(await get('/api/progress')),[],'closed competitor wrongly marked');
      previousPacket=packet({...box});previousControl=packet(stunt);
      // Reordered new frames (seq n+2 first then n+1 and n) must both count.
      await sendBatch([telemetry(),previousControl,previousPacket]);valid++;
      assert.deepEqual(progressHashes(await get('/api/progress')),exact());
      if(b%3===0)slow.ws.pause();
      if(b%3===1)slow.ws.resume();
      if(b>0&&b%2===0){
        const closed=once(mobile.ws,'close');mobile.ws.terminate();await closed;
        clients.delete(mobile.ws);mobile=await connect();wsReconnects++;
      }
      let pending=[];
      for(let n=0;n<frames;n++){
        const frame=telemetry(n%5000<2500);
        pending.push(frame);valid++;
        if(n%128===0){
          pending.push('{"type":"telemetry","x":-999999,"y":1e309,"map_open":true}');
          invalid++;
          pending.push(packet({type:'telemetry',x:-999999,y:2,sender_seq:0}));
          invalid++;
        }
        if(n%512===0){pending.push(packet(box));pending.push(packet(stunt));}
        if(pending.length>=64||n===frames-1){
          await sendBatch(pending);pending=[];
          // Pace the actual UDP path; no fake EventEmitter delivery.
          await sleep(2);
        }
      }
      // maintain a minimum phase duration; feed real telemetry while pacing so
      // the idle interval itself exercises long session clock/stat handling.
      while(performance.now()-phaseBegin<minPhaseMs){
        const f=telemetry();await sendBatch([f]);valid++;await sleep(25);
      }
      const last=telemetry();await sendBatch([last]);valid++;
      await waitFrame([desktop,mobile],last.frame);
      slow.ws.resume();await waitFrame([slow],last.frame);
      const p=await get('/api/progress');
      assert.deepEqual(progressHashes(p),exact());
      assert.equal(p.lastTelemetry.frame,last.frame);
      assert.equal(p.lastTelemetry.sender_id,undefined);
      assert.equal(p.lastTelemetry.sender_seq,undefined);
      const overlay=await get('/api/overlay/pins?full=1');
      assert.equal(overlay.pins.length,10840);
      assert.equal(overlay.pins.find(pin=>pin.id==='yellow-loot-box-221')?.f,1);
      assert.equal(wrongFrame,0);
      const health=await get('/api/health');
      assert.equal(health.telemetryCount,valid);
      global.gc();
      const sample={phase:b+1,valid,invalid,datagrams:tx,received,wsTelemetry,slotTransitions,
        wallMs:Math.round(performance.now()-phaseBegin),memoryMiB:snapMiB(),peakBytes,
        eventLoopP99Ms:Math.round(loop.percentile(99)/10000)/100};
      soaks.push(sample);console.log(JSON.stringify(sample));loop.reset();
    }
    const final=await get('/api/progress');
    assert.deepEqual(progressHashes(final),exact());
    const history=JSON.parse(fs.readFileSync(path.join(root,'live-action-progress.json'),'utf8'));
    assert.equal(Object.keys(history).length,cycles);
    assert.ok(Object.values(history).every(slot=>Object.keys(slot).length===1&&slot['yellow-loot-box-221']));
    assert.equal(received,tx);assert.equal(wrongFrame,0);assert.ok(peakBytes<65536,'Excessive telemetry backlog');
    const used=process.cpuUsage(cpu);
    console.log(JSON.stringify({summary:{cycles,framesPerCycle:frames,minPhaseMs,wallMs:Math.round(performance.now()-begin),
      cpuMs:Math.round((used.user+used.system)/1000),valid,invalid,datagrams:tx,received,wsTelemetry,wsReconnects,
      slotTransitions,peakBytes,finalClients:3,historySlots:Object.keys(history).length,initialPins:initial.pins.length,
      finalProgress:progressHashes(final),samples:soaks}}));
  } finally{
    loop.disable();for(const ws of clients)ws.terminate();try{udp.close();}catch{}
    await server.stop();
    // Generated per-run data only, no project or user files.
    assert.equal(path.dirname(root),os.tmpdir());
    assert.match(path.basename(root),/^lgt-udp-soak-[A-Za-z0-9]+$/);
    fs.rmSync(root,{recursive:true,force:true});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
