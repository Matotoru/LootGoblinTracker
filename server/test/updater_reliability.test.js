'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { createSelfUpdater, parseSha256Sums } = require('../self_updater');
const prefix = 'https://github.com/Matotoru/LootGoblinTracker/releases/download/v1.7.1/';
const filename = 'Full-LootGoblinTracker-Portable.zip';
const downloadUrl = prefix + filename;
const checksumUrl = prefix + 'SHA256SUMS.txt';
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lgt-update-fixture-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  return root;
}
function write(root, rel, content) {
  const f = path.join(root,rel); fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,content);return f;
}

test('official published Full asset requires exact matching checksum; no checksum or mismatched release never downloads', async t => {
  const root = fixture(t);
  let requests = 0;
  t.mock.method(global,'fetch',async () => {requests++; throw Error('unexpected network');});
  const u = createSelfUpdater({ rootDir:root, currentVersion:'1.7.0' });
  await assert.rejects(u.startUpdate({ downloadUrl, dryRun:true }), /SHA256SUMS/);
  await assert.rejects(u.startUpdate({ downloadUrl, checksumUrl: checksumUrl.replace('v1.7.1','v1.7.2'), dryRun:true }), /same release/);
  assert.equal(requests,0);
  assert.equal(u.getStatus().state,'error');
  const actual = 'a'.repeat(64), wrong = 'b'.repeat(64);
  assert.equal(parseSha256Sums(`${wrong}  ${filename}.backup\n${actual}  ${filename}`,filename),actual);
  assert.equal(parseSha256Sums(`${wrong}  ${filename}.backup`,filename),null);
  assert.equal(parseSha256Sums(`${actual}  ${filename}\n${wrong}  ${filename}`,filename),null);
  const bundled = '1a18d827494182b97f1122b07ccb6e6a35ffae893dcf99007244bb33f181119e  Full-LootGoblinTracker-Portable.zip\n7462ba6f21b16b720a811c81a7103dceefbcd56651d400777f441a89cf7e5f63  Lite-LootGoblinTracker.zip';
  assert.equal(parseSha256Sums(bundled,filename),'1a18d827494182b97f1122b07ccb6e6a35ffae893dcf99007244bb33f181119e');
});

test('real dry-run ZIP extraction succeeds only for verified bytes and preserves target personal files', async t => {
  const root = fixture(t);
  const target = path.join(root,'target');
  const data = write(target,'server/config.json','{"personal":true}');
  write(path.join(root,'payload'),'server/index.js','// inert synthetic payload');
  const zip = path.join(root,'payload.zip');
  execFileSync('powershell.exe',['-NoProfile','-Command',`Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory('${path.join(root,'payload').replace(/'/g,"''")}','${zip.replace(/'/g,"''")}')`],{windowsHide:true});
  const bytes = fs.readFileSync(zip);
  let sums = 'c'.repeat(64) + '  ' + filename;
  const otherRecovery=write(root,'LootGoblinUpdate/123-deadbeef/rollback/journal.json','unrelated recovery');
  t.mock.method(os,'tmpdir',()=>root);
  t.mock.method(global,'fetch',async url => {
    if (url === downloadUrl) return new Response(bytes);
    if (url === checksumUrl) return new Response(sums);
    throw Error('unexpected request');
  });
  const u = createSelfUpdater({ rootDir:target,currentVersion:'1.7.0' });
  await assert.rejects(u.startUpdate({ downloadUrl, checksumUrl, dryRun:true }),/SHA-256 mismatch/);
  assert.deepEqual(fs.readdirSync(path.join(root,'LootGoblinUpdate')),['123-deadbeef'], 'Failed verification removes only its own staging tree');
  assert.equal(fs.readFileSync(otherRecovery,'utf8'),'unrelated recovery');
  sums = sha(bytes)+'  '+filename;
  assert.equal((await u.startUpdate({ downloadUrl, checksumUrl, dryRun:true })).verified,true);
  assert.equal(fs.readFileSync(data,'utf8'),'{"personal":true}');
  assert.equal(fs.existsSync(path.join(target,'server/index.js')),false);
  assert.deepEqual(fs.readdirSync(path.join(root,'LootGoblinUpdate')),['123-deadbeef']);
  assert.equal(fs.readFileSync(otherRecovery,'utf8'),'unrelated recovery');
});

test('map refresh rejects corrupt/incomplete JSON before replacing last-known-good sources, accepts valid independent update', async t => {
  const root = fixture(t);
  write(root,'server/data_updater.js',fs.readFileSync(path.join(__dirname,'../data_updater.js')));
  write(root,'server/coordinate_feed.js','exports.updateCoordinates = async () => { throw Error("fixture offline"); };');
  write(root,'server/place_positions.js','exports.discoveryCategory = x => x;');
  write(root,'server/live_action_matcher.js','exports.withVerifiedContainers = x => x;');
  const locs = Array.from({length:6},(_,i)=>({id:'location-'+i,kind:'weapon',type:'Unique Weapon',x:500+i,y:500-i,name:'fixture'}));
  const goodPlaces = {format:'sg-places/1',groups:[{}],cats:[{}],pts:{banks:{p:[1,2,3]},golf:{p:[4,5,6]}}};
  const locFile = write(root,'vendor/gta6-weapons-data/locations.json',JSON.stringify(locs));
  const placesFile = write(root,'vendor/save-garage/ui/map/places.json',JSON.stringify(goodPlaces));
  const config = write(root,'server/config.json','{"personal":true}');
  const marks = write(root,'server/manual-progress.json','{"profile":{"mark":true}}');
  const updater = require(path.join(root,'server/data_updater.js'));
  updater.rebuildDerivedFromLocations();
  const derived = path.join(root,'vendor/gta6-weapons-data/unique_weapons.json');
  const before = fs.readFileSync(derived,'utf8');
  let locationsResponse = '{}'; let placesResponse = JSON.stringify({...goodPlaces,pts:{}});
  t.mock.method(global,'fetch',async url=> {
    if (url.startsWith('https://api.github.com/')) return Response.json([{sha:'fixture1'}]);
    if (url.endsWith('locations.json')) return new Response(locationsResponse);
    if (url.endsWith('places.json')) return new Response(placesResponse);
    return new Response('',{status:503});
  });
  const rejected = await updater.checkAndUpdateMapData({force:true});
  assert.equal(rejected.updated,false); assert.match(rejected.output,/Invalid or empty locations feed/); assert.match(rejected.output,/Invalid or empty places feed/);
  assert.equal(fs.readFileSync(locFile,'utf8'),JSON.stringify(locs));
  assert.equal(fs.readFileSync(placesFile,'utf8'),JSON.stringify(goodPlaces));
  assert.equal(fs.readFileSync(derived,'utf8'),before);
  locationsResponse = JSON.stringify(locs.slice(0,1));
  const truncated = await updater.checkAndUpdateMapData({force:true});
  assert.match(truncated.output,/Incomplete map feed/); assert.equal(truncated.updated,false);
  locationsResponse = JSON.stringify([...locs,{...locs[0],id:'new-entry'}]);
  const accepted = await updater.checkAndUpdateMapData({force:true});
  assert.equal(accepted.updated,true); assert.equal(accepted.state.counts.totalLocations,7);
  assert.equal(fs.readFileSync(placesFile,'utf8'),JSON.stringify(goodPlaces));
  assert.equal(fs.readFileSync(config,'utf8'),'{"personal":true}');
  assert.equal(fs.readFileSync(marks,'utf8'),'{"profile":{"mark":true}}');
  const acceptedDerived=fs.readFileSync(derived,'utf8');
  // Corrupt local source cannot erase derived data on direct rebuild either.
  fs.writeFileSync(locFile,'[]'); assert.throws(()=>updater.rebuildDerivedFromLocations(),/Invalid or empty locations feed/);
  assert.equal(fs.readFileSync(derived,'utf8'),acceptedDerived);
  fs.writeFileSync(locFile,locationsResponse); fs.writeFileSync(placesFile,'{}');
  assert.throws(()=>updater.rebuildDerivedFromLocations(),/Invalid or empty places feed/);
  assert.equal(fs.readFileSync(derived,'utf8'),acceptedDerived);
});

test('HTTP updater rejects stale beta selection after switching to stable; checksum-free release disables install', async t => {
  const root=fixture(t);
  const configPath=write(root,'server/config.json','{"betaChannel":true}');
  const app=require('../index').createServer({host:'127.0.0.1',httpPort:0,wsPort:0,udpPort:0,commandUdpPort:0,configPath,
    calibrationPath:path.join(root,'server/calibration.json'),rootDir:root,enableSaveWatcher:false,enableAutoPluginSync:false});
  let downloads=0;
  const release=(tag,prerelease,checksum=true)=>({tag_name:tag,prerelease,assets:[
    {name:filename,browser_download_url:prefix.replace('v1.7.1',tag)+filename},
    ...(checksum?[{name:'SHA256SUMS.txt',browser_download_url:prefix.replace('v1.7.1',tag)+'SHA256SUMS.txt'}]:[])]});
  let stable=release('v1.7.1',false);
  const beta=release('v1.7.2-beta.1',true);
  const nativeFetch=global.fetch;
  t.mock.method(global,'fetch',async (url,ops)=>{
    const u=String(url);
    if(u.startsWith('http://127.0.0.1:')) return nativeFetch(url,ops);
    if(u.endsWith('/releases/latest')) return Response.json(stable);
    if(u.includes('/releases?')) return Response.json([beta,stable]);
    downloads++; throw Error('unexpected download');
  });
  const origin='http://127.0.0.1:'+(await app.start()).httpPort;
  try {
    const before=await (await fetch(origin+'/api/app/update-check?force=1')).json();
    assert.equal(before.isPrerelease,true);assert.equal(before.canSelfUpdate,true);
    write(root,'server/config.json','{"betaChannel":false}');
    const post=await fetch(origin+'/api/app/self-update',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({
      downloadUrl:before.downloadUrl,checksumUrl:before.checksumUrl,targetVersion:before.latestVersion})});
    assert.equal(post.status,409);assert.match((await post.json()).error,/selected channel/);
    assert.equal(downloads,0);
    stable=release('v1.7.1',false,false);
    const noSum=await (await fetch(origin+'/api/app/update-check?force=1')).json();assert.equal(noSum.canSelfUpdate,false);
    assert.equal(noSum.downloadUrl,downloadUrl);
    const unsafe=await fetch(origin+'/api/app/self-update',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({downloadUrl,targetVersion:'1.7.1'})});
    assert.equal(unsafe.status,409);assert.equal(downloads,0);
  } finally {await app.stop();}
});

test('generated PowerShell apply rolls back replaced/new files after a real late sharing violation, then succeeds on retry', t => {
  const root=fixture(t), target=path.join(root,'target'), run=path.join(root,'run');
  const stage=path.join(run,'stage');
  const old=write(target,'a-first.txt','prior');
  const locked=write(target,'z-locked.txt','locked-prior');
  const personal=write(target,'server/config.json','{"private":true}');
  const marks=write(target,'server/map-observations.json','{"observation":true}');
  const third=write(target,'third-party.txt','untouched');
  write(target,'server/config.json.before-update','existing user backup');
  write(stage,'a-first.txt','new first');
  write(stage,'b-new/new.txt','newly added');
  write(stage,'server/config.json','bad publisher config');
  write(stage,'server/map-observations.json','bad publisher observations');
  write(stage,'z-locked.txt','new locked');
  const log=path.join(root,'apply.log');
  const script=write(root,'apply.ps1',require('../self_updater').buildUpdaterScript({serverPid:0,runDir:run,stageContentDir:stage,targetDir:target,shouldRelaunchLauncher:false,logPath:log}));
  const quote=s=>`'${s.replace(/'/g,"''")}'`;
  // Only process launch/sleep are intercepted. All filesystem operations are the
  // actual generated updater, with a real file handle that permits reads but not replacement.
  const wrapper=`$ErrorActionPreference='Stop'; function Start-Process { throw 'Synthetic launch sentinel' }; function Start-Sleep {};`;
  const failed=wrapper+`$lock=[IO.File]::Open(${quote(locked)},[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read); try { & ${quote(script)}; exit 0 } catch { Write-Output $_; exit 7 } finally { $lock.Dispose() }`;
  const out=require('node:child_process').spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-Command',failed],{encoding:'utf8',windowsHide:true});
  assert.equal(out.status,7,out.stderr+out.stdout);
  const output=fs.readFileSync(log,'utf8');
  assert.match(output,/Applied a-first.txt/,out.stderr+out.stdout); assert.match(output,/Applied b-new\\new.txt/);
  assert.match(output,/ERROR applying update/); assert.match(output,/Rolled back a-first.txt/); assert.match(output,/Rolled back b-new\\new.txt/);
  assert.match(output,/Update rolled back successfully/);assert.doesNotMatch(output,/Update complete/);
  assert.equal(fs.readFileSync(old,'utf8'),'prior');assert.equal(fs.readFileSync(locked,'utf8'),'locked-prior');
  assert.equal(fs.existsSync(path.join(target,'b-new')),false);
  assert.equal(fs.readFileSync(personal,'utf8'),'{"private":true}');assert.equal(fs.readFileSync(marks,'utf8'),'{"observation":true}');
  assert.equal(fs.readFileSync(third,'utf8'),'untouched');assert.equal(fs.readFileSync(personal+'.before-update','utf8'),'existing user backup');
  const recovery=fs.readdirSync(run).filter(p=>p.startsWith('rollback-'));assert.equal(recovery.length,1);
  const journal=JSON.parse(fs.readFileSync(path.join(run,recovery[0],'journal.json'),'utf8').replace(/^\uFEFF/,''));
  assert.equal(fs.readFileSync(journal.find(x=>x.Rel==='a-first.txt').Backup,'utf8'),'prior');
  // Fresh transaction against the same staged bytes, with no lock. Mock only launch.
  const success=`$ErrorActionPreference='Stop'; function Start-Process { Write-Output 'Synthetic relaunch' }; function Start-Sleep {}; & ${quote(script)}`;
  const completed=require('node:child_process').spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-Command',success],{encoding:'utf8',windowsHide:true});
  assert.equal(completed.status,0,completed.stderr+completed.stdout);
  assert.match(completed.stdout,/Synthetic relaunch/);
  assert.match(fs.readFileSync(log,'utf8'),/Update complete/);
  assert.equal(fs.readFileSync(old,'utf8'),'new first');assert.equal(fs.readFileSync(locked,'utf8'),'new locked');
  assert.equal(fs.readFileSync(path.join(target,'b-new/new.txt'),'utf8'),'newly added');
  assert.equal(fs.readFileSync(personal,'utf8'),'{"private":true}');assert.equal(fs.readFileSync(marks,'utf8'),'{"observation":true}');assert.equal(fs.readFileSync(third,'utf8'),'untouched');
});

test('transaction rollback refuses concurrent file edits and descendant junctions without touching outside bytes', t => {
  const root=fixture(t), target=path.join(root,'target'), run=path.join(root,'run'),stage=path.join(run,'stage');
  const first=write(target,'a-first.txt','prior');
  const late=write(target,'z-lock.txt','prior locked');
  write(stage,'a-first.txt','replacement');write(stage,'b-new.txt','replacement new');write(stage,'z-lock.txt','replacement lock');
  const log=path.join(root,'log.txt');
  const script=write(root,'script.ps1',require('../self_updater').buildUpdaterScript({serverPid:0,runDir:run,stageContentDir:stage,targetDir:target,shouldRelaunchLauncher:false,logPath:log}));
  const q=s=>`'${s.replace(/'/g,"''")}'`;
  const inject=`$ErrorActionPreference='Stop'; function Start-Process { throw 'Unexpected launch' }; function Start-Sleep { if ([IO.File]::Exists(${q(path.join(target,'b-new.txt'))})) { [IO.File]::WriteAllText(${q(path.join(target,'b-new.txt'))},'concurrent edit'); } };`;
  const command=inject+`$lock=[IO.File]::Open(${q(late)},[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read);try { & ${q(script)}; exit 0 }catch {Write-Output $_;exit 8}finally {$lock.Dispose()}`;
  const failed=require('node:child_process').spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-Command',command],{encoding:'utf8',windowsHide:true});
  assert.equal(failed.status,8,failed.stdout+failed.stderr);assert.match(fs.readFileSync(log,'utf8'),/ROLLBACK ERROR b-new.txt/);
  assert.equal(fs.readFileSync(first,'utf8'),'prior');assert.equal(fs.readFileSync(path.join(target,'b-new.txt'),'utf8'),'concurrent edit');
  assert.doesNotMatch(fs.readFileSync(log,'utf8'),/Update complete/);
  const outside=path.join(root,'outside');const unrelated=write(outside,'original.txt','untouchable');
  const junction=path.join(target,'linked');fs.symlinkSync(outside,junction,'junction');
  try {
    write(stage,'linked/original.txt','would overwrite');
    const result=require('node:child_process').spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-Command',`$ErrorActionPreference='Stop'; function Start-Process { throw 'Unexpected launch' }; function Start-Sleep {};try { & ${q(script)}; exit 0 } catch {Write-Output $_;exit 9}`],{encoding:'utf8',windowsHide:true});
    assert.equal(result.status,9,result.stderr+result.stdout); assert.match(result.stdout,/Reparse point below update root/);
    assert.equal(fs.readFileSync(unrelated,'utf8'),'untouchable');assert.equal(fs.readFileSync(first,'utf8'),'prior');
  } finally { fs.unlinkSync(junction); }
});


test('failed release stream write cannot crash or hang updater; target remains unchanged', t => {
  const root=fixture(t), target=path.join(root,'target');
  const personal=write(target,'server/config.json','{"private":true}');
  const selfUpdater=require.resolve('../self_updater');
  // Use a child process: the old unhandled writable error must not kill the test runner.
  const program=`const assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os');
const {Writable}=require('node:stream');
const {createSelfUpdater}=require(process.argv[1]);
const [root,target,url,sum]=process.argv.slice(2);
os.tmpdir=()=>root;
let requests=0, cancelled=false;
global.fetch=async()=>{ requests++; return new Response(new ReadableStream({
  start(controller){controller.enqueue(new Uint8Array(64));},
  cancel(){cancelled=true;}
})); };
fs.createWriteStream=()=>new Writable({highWaterMark:1,write(chunk,enc,cb){setImmediate(()=>cb(Error('fixture disk full')));}});
(async()=>{const u=createSelfUpdater({rootDir:target,currentVersion:'1.7.0'});
await assert.rejects(u.startUpdate({downloadUrl:url,checksumUrl:sum,dryRun:true}),/fixture disk full/);
assert.equal(u.getStatus().state,'error');assert.equal(requests,1);assert.equal(cancelled,true);
console.log('handled');})().catch(err=>{console.error(err);process.exitCode=1;});`;
  const result=execFileSync(process.execPath,['-e',program,selfUpdater,root,target,downloadUrl,checksumUrl],{encoding:'utf8',timeout:8000,windowsHide:true});
  assert.match(result,/handled/);assert.equal(fs.readFileSync(personal,'utf8'),'{"private":true}');
  assert.equal(fs.existsSync(path.join(target,'server/index.js')),false);
});

test('unwritable staging root enters error state and can retry before network', async t => {
  const root=fixture(t);const target=path.join(root,'target');
  const badBase=write(root,'blocked-tmp','not a directory');
  let requests=0;
  t.mock.method(os,'tmpdir',()=>badBase);
  t.mock.method(global,'fetch',async()=>{requests++;throw Error('unexpected network');});
  const u=createSelfUpdater({rootDir:target,currentVersion:'1.7.0'});
  for(let i=0;i<2;i++){
    await assert.rejects(u.startUpdate({downloadUrl,checksumUrl,dryRun:true}));
    assert.equal(u.getStatus().state,'error');assert.ok(u.getStatus().error);
  }
  assert.equal(requests,0);
});


test('detached helper asynchronous spawn failure is handled before restart or target mutation', t => {
  const root=fixture(t),target=path.join(root,'target');
  const personal=write(target,'server/config.json','{"private":true}');
  write(path.join(root,'payload'),'server/index.js','// inert synthetic payload');
  const zip=path.join(root,'payload.zip');
  execFileSync('powershell.exe',['-NoProfile','-Command',`Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory('${path.join(root,'payload').replace(/'/g,"''")}','${zip.replace(/'/g,"''")}')`],{windowsHide:true});
  const program=`const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'), cp=require('node:child_process'),crypto=require('node:crypto'),{EventEmitter}=require('node:events');
const [modulePath,root,target,url,sum,zip,filename]=process.argv.slice(1);
os.tmpdir=()=>root;
const bytes=fs.readFileSync(zip);const sha=crypto.createHash('sha256').update(bytes).digest('hex');
global.fetch=async u=>u===url?new Response(bytes):new Response(sha+'  '+filename);
const originalExec=cp.execFile;
cp.execFile=(file,args,opts,cb)=>{
 if(args.join(' ').includes('Invoke-CimMethod'))return setImmediate(()=>cb(Error('WMI unavailable')));
 return originalExec(file,args,opts,cb);
};
let fallback=false,exitHook=false;
cp.spawn=()=>{fallback=true;const c=new EventEmitter();c.unref=()=>{};setImmediate(()=>c.emit('error',Error('fixture spawn refused')));return c;};
const {createSelfUpdater}=require(modulePath);
(async()=>{const u=createSelfUpdater({rootDir:target,currentVersion:'1.7.0',onBeforeExit:()=>{exitHook=true;}});
await assert.rejects(u.startUpdate({downloadUrl:url,checksumUrl:sum}),/Failed to launch background updater helper/);
assert.equal(u.getStatus().state,'error');assert.equal(fallback,true);assert.equal(exitHook,false);console.log('handled');})().catch(err=>{console.error(err);process.exitCode=1;});`;
  const result=execFileSync(process.execPath,['-e',program,require.resolve('../self_updater'),root,target,downloadUrl,checksumUrl,zip,filename],{encoding:'utf8',timeout:8000,windowsHide:true});
  assert.match(result,/handled/);assert.equal(fs.readFileSync(personal,'utf8'),'{"private":true}');
  assert.equal(fs.existsSync(path.join(target,'server/index.js')),false);
  const runs=fs.readdirSync(path.join(root,'LootGoblinUpdate'));
  assert.equal(runs.length,1);
  assert.equal(fs.existsSync(path.join(root,'LootGoblinUpdate',runs[0],'apply_update.ps1')),true);
});
