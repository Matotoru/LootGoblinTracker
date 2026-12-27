'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../index');

test('invalid player coordinates cannot replace last valid telemetry or toggle map state', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgt-tel-validity-'));
  const server = createServer({host:'127.0.0.1', httpPort:0, wsPort:0, udpPort:0, commandUdpPort:0,
    enableSaveWatcher:false, enableAutoPluginSync:false, saveDirs:[], configPath:path.join(dir,'config.json')});
  try {
    const info=await server.start();
    const base='http://127.0.0.1:'+info.httpPort;
    const get=async url => (await fetch(base+url)).json();
    const packet=raw=>server.udpSocket.emit('message',Buffer.from(typeof raw==='string'?raw:JSON.stringify(raw)),{address:'127.0.0.1'});
    packet({type:'telemetry',x:91,y:-31,z:10,map_open:true,heading_rad:1.5,ts:12345});
    const valid=(await get('/api/progress')).lastTelemetry;
    assert.equal(valid.x,91);
    assert.equal((await get('/api/overlay/state')).mapOpen,true);
    const count=(await get('/api/health')).telemetryCount;
    for(const invalid of [
      '{"type":"telemetry","x":1e309,"y":1,"map_open":false}',
      '{"type":"telemetry","x":1,"y":-1e309,"map_open":false}',
      {type:'telemetry',y:4,map_open:false},
      {type:'telemetry',x:null,y:null,map_open:false},
      {type:'telemetry',pos:{x:50},map_open:false},
      {type:'telemetry',x:'90',y:100,map_open:false},
    ]) packet(invalid);
    assert.deepEqual((await get('/api/progress')).lastTelemetry,valid);
    assert.equal((await get('/api/overlay/state')).mapOpen,true);
    assert.equal((await get('/api/health')).telemetryCount,count);
    // Historical nested position and legitimate origin remain valid; bad optional fields
    // must not poison the valid position, heading or timestamp.
    packet('{"type":"telemetry","pos":{"x":0,"y":0,"z":1e309},"heading_rad":1e309,"heading":90,"ts":1e309,"map_open":false}');
    const revived=(await get('/api/progress')).lastTelemetry;
    assert.deepEqual([revived.x,revived.y,revived.z,revived.hasElevation],[0,0,0,false]);
    assert.ok(Math.abs(revived.heading_rad-Math.PI/2)<1e-10);
    assert.ok(Number.isFinite(revived.ts)&&revived.ts>0);
    assert.equal((await get('/api/overlay/state')).mapOpen,false);
    assert.equal((await get('/api/health')).telemetryCount,count+1);
    // Newer/legacy sample formats must not combine elevation from an unrelated pair.
    packet({type:'telemetry',x:10,z:70,pos:{x:20,y:30,z:4}});
    const nested=(await get('/api/progress')).lastTelemetry;
    assert.deepEqual([nested.x,nested.y,nested.z,nested.hasElevation],[20,30,4,true]);
    packet({type:'telemetry',x:55,y:66,pos:{x:1,y:2,z:5}});
    const conflict=(await get('/api/progress')).lastTelemetry;
    assert.deepEqual([conflict.x,conflict.y,conflict.z,conflict.hasElevation],[55,66,0,false]);
    packet({type:'telemetry',x:55,y:66,pos:{x:55,y:66,z:5}});
    const matching=(await get('/api/progress')).lastTelemetry;
    assert.deepEqual([matching.x,matching.y,matching.z,matching.hasElevation],[55,66,5,true]);
  } finally { await server.stop(); fs.rmSync(dir,{recursive:true,force:true}); }
});