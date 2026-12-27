'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');

function isolated(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-refresh-integrity-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put=(rel,content)=>{
    const dest=path.join(root,rel);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,content);return dest;
  };
  put('server/data_updater.js',fs.readFileSync(path.join(__dirname,'../data_updater.js')));
  put('server/coordinate_feed.js','exports.updateCoordinates=async()=>false;');
  put('server/place_positions.js','exports.discoveryCategory=x=>x;');
  put('server/live_action_matcher.js','exports.withVerifiedContainers=x=>x;');
  const locations=Array.from({length:6},(_,i)=>({id:'location-'+i,kind:'weapon',type:'Unique Weapon',x:500+i,y:500-i,name:'fixture'}));
  const places={format:'sg-places/1',groups:[{}],cats:[{}],pts:{banks:{p:[1,2,3]},golf:{p:[4,5,6]}}};
  const collectibles='key_hash\tname\tcategory\n00112233\t\tCards\n00112234\tfixture\tCards\n00112235\tfixture\tCards\n00112236\tfixture\tCards\n';
  const items='hash\tname\tconfidence\n12345670\titem_a\tconfirmed\n12345671\t\t\n12345672\titem_c\tconfirmed\n12345673\titem_d\tconfirmed\n';
  const rels={
    locations:'vendor/gta6-weapons-data/locations.json',
    places:'vendor/save-garage/ui/map/places.json',
    collectibles:'vendor/gta6-hash-database/data/save/collectibles.tsv',
    items:'vendor/gta6-hash-database/data/save/items.tsv',
    state:'server/update_state.json',
    weapons:'vendor/gta6-weapons-data/unique_weapons.json',
    extras:'vendor/gta6-weapons-data/extra_pois.json',
    choices:'vendor/gta6-weapons-data/source_choices.json',
  };
  const initial={locations:JSON.stringify(locations),places:JSON.stringify(places),collectibles,items};
  for(const [k,v] of Object.entries(initial))put(rels[k],v);
  const remote={...initial}, sha={locations:'revision-1',places:'revision-1',collectibles:'revision-1',items:'revision-1'};
  const requests=[];
  t.mock.method(global,'fetch',async url=>{
    const u=String(url);
    const suffix=Object.keys(remote).find(k=>u.includes(k+'.json')||u.includes(k+'.tsv'));
    // GitHub commits URL encodes the whole repo-relative path, extension remains literal.
    assert.ok(suffix,'unexpected network '+u);requests.push([u,suffix]);
    if(u.startsWith('https://api.github.com/'))return Response.json([{sha:sha[suffix]}]);
    return new Response(remote[suffix]);
  });
  const updater=require(path.join(root,'server/data_updater.js'));
  updater.rebuildDerivedFromLocations();
  const file=k=>path.join(root,rels[k]);
  const read=k=>fs.readFileSync(file(k),'utf8');
  return {updater,put,rels,file,read,locations,places,initial,remote,sha,requests};
}

test('map update recovers invalid persisted state',async t=>{
  const f=isolated(t);
  f.put(f.rels.state,'null');
  assert.equal(f.updater.loadUpdateState().lastCheckedAt,0);
  const res=await f.updater.checkAndUpdateMapData({force:true});
  assert.ok(res.state.shas);
});

test('map update rejects malformed/empty/truncated hash feeds',async t=>{
  const f=isolated(t);
  f.remote.collectibles='<!doctype html>gateway error';
  f.remote.items='hash\tname\tconfidence\n12345670\titem_a\tconfirmed\n';
  const res=await f.updater.checkAndUpdateMapData({force:true});
  assert.equal(f.read('collectibles'),f.initial.collectibles);
  assert.equal(f.read('items'),f.initial.items);
  assert.match(res.output,/Invalid or empty hash feed/);
  assert.match(res.output,/Incomplete map feed/);
});

test('same upstream revision does not prevent explicit recovery of damaged cached source',async t=>{
  const f=isolated(t);
  await f.updater.checkAndUpdateMapData({force:true});
  f.put(f.rels.locations,'{}');
  f.put(f.rels.collectibles,'gateway error');
  const res=await f.updater.checkAndUpdateMapData({force:true});
  assert.equal(f.read('locations'),f.initial.locations);
  assert.equal(f.read('collectibles'),f.initial.collectibles);
  assert.equal(res.state.counts.totalLocations,6);
});

test('map source and derivative group rolls back on late atomic replace failure, then retries',async t=>{
  const f=isolated(t);
  await f.updater.checkAndUpdateMapData({force:true});
  const keys=['locations','places','weapons','extras','choices'];
  const before=Object.fromEntries(keys.map(k=>[k,f.read(k)]));
  f.remote.locations=JSON.stringify([...f.locations,{...f.locations[0],id:'new-unique'}]);
  f.remote.places=JSON.stringify({...f.places,pts:{...f.places.pts,banks:{p:[8,9,10]},hoops:{p:[7,8,9]}}});
  f.sha.locations='revision-2';f.sha.places='revision-2';
  const nativeRename=fs.renameSync;let blocked=false, priorWrite=false;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(path.resolve(to)===path.resolve(f.file('weapons')))priorWrite=true;
    if(path.resolve(to)===path.resolve(f.file('choices'))&&!blocked){blocked=true;assert.equal(f.read('locations'),f.remote.locations);assert.equal(JSON.parse(f.read('weapons')).length,7);const e=Error('fixture file locked');e.code='EPERM';throw e;}
    return nativeRename(from,to);
  });
  const failed=await f.updater.checkAndUpdateMapData({force:true});
  assert.equal(blocked,true);assert.equal(priorWrite,true);
  assert.match(failed.output,/fixture file locked/);
  for(const k of keys)assert.equal(f.read(k),before[k],k+' retained');
  assert.notEqual(f.failed,'revision-2');
  assert.notEqual(failed.state.shas.fbritoferreira_locations,'revision-2');
  const retry=await f.updater.checkAndUpdateMapData({force:true});
  assert.equal(retry.state.shas.fbritoferreira_locations,'revision-2');
  assert.equal(retry.state.counts.totalLocations,7);
  assert.equal(f.read('locations'),f.remote.locations);
  assert.equal(JSON.parse(f.read('weapons')).length,7);
});

test('background checks respect digest, retry a partial outage, and reject duplicate map IDs',async t=>{
  const f=isolated(t);
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const initial=await f.updater.checkAndUpdateMapData({force:true});
  assert.equal(initial.updated,false);
  const priorRequests=f.requests.length;
  assert.equal((await f.updater.checkAndUpdateMapData()).skipped,true);
  assert.equal(f.requests.length,priorRequests);
  now+=13*60*60*1000;
  // Same valid-looking geometry with changed content; recorded digest detects it.
  f.put(f.rels.locations,JSON.stringify(f.locations.map((v,i)=>i===0?{...v,x:999}:v)));
  const repaired=await f.updater.checkAndUpdateMapData();
  assert.equal(repaired.updated,true);
  assert.equal(f.read('locations'),f.initial.locations);
  const rawRequests=f.requests.filter(([url])=>!url.startsWith('https://api.github.com/'));
  assert.equal(rawRequests.length,5,'four initial feeds plus only the damaged feed');
  now+=13*60*60*1000;
  f.sha.locations='revision-2';
  f.remote.locations=JSON.stringify([...f.locations,{...f.locations[0],id:f.locations[0].id.toUpperCase()}]);
  const duplicate=await f.updater.checkAndUpdateMapData();
  assert.match(duplicate.output,/duplicate IDs/);
  assert.equal(duplicate.state.lastCheckFailed,true);
  assert.equal(f.read('locations'),f.initial.locations);
  now+=5*60*1000;
  assert.equal((await f.updater.checkAndUpdateMapData()).skipped,true);
  now+=11*60*1000;
  f.remote.locations=JSON.stringify([...f.locations,{...f.locations[0],id:'new-location'}]);
  const retry=await f.updater.checkAndUpdateMapData();
  assert.equal(retry.updated,true);
  assert.equal(retry.state.lastCheckFailed,false);
  assert.equal(retry.state.shas.fbritoferreira_locations,'revision-2');
  assert.equal(retry.state.counts.totalLocations,7);
});

test('metadata save failure reports committed map refresh and retains old metadata on disk',async t=>{
  const f=isolated(t);
  await f.updater.checkAndUpdateMapData({force:true});
  const oldState=f.read('state');
  f.sha.locations='revision-2';
  f.remote.locations=JSON.stringify([...f.locations,{...f.locations[0],id:'new-location'}]);
  const nativeRename=fs.renameSync;
  t.mock.method(fs,'renameSync',(from,to)=>{
    if(path.resolve(to)===path.resolve(f.file('state')))throw Error('metadata locked');
    return nativeRename(from,to);
  });
  const result=await f.updater.checkAndUpdateMapData({force:true});
  assert.equal(result.updated,true);
  assert.match(result.output,/Could not store map update metadata: metadata locked/);
  assert.equal(f.read('state'),oldState);
  assert.equal(f.read('locations'),f.remote.locations);
  assert.equal(JSON.parse(f.read('weapons')).length,7);
});