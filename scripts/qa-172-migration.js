'use strict';
// Isolated migration from exact known previous release payloads (no game binary executed).
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const mgr=require('../server/vodka_manager');
const resolver=require('../server/port_resolver');
const current=path.resolve(__dirname,'..');
const known=new Map([['78d1bfa07bceb27c5e468867f898b761a5e92bdb59ff089a3c653887e20474fc','1.7.0'],['89ca657211a8ddcfdb6087ffcee2ee2c47fc1003137e8600e8813c1648ffb70a','1.7.1-beta.1']]);
const asi='plugin/build/auto_tracker.asi';
const bytes=(root,rel)=>fs.readFileSync(path.join(root,rel));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const prior=process.argv.slice(2).map(p=>path.resolve(p));
assert.equal(prior.length,2,'Provide verified old stable and beta fixture roots');
assert.equal(new Set(prior.map(p=>known.get(hash(bytes(p,asi))))).size,2);
assert.ok(prior.every(p=>known.has(hash(bytes(p,asi)))));
const fresh=bytes(current,asi);
// The only mutations in this process target unique synthetic runner roots.
resolver.runningImages=()=>[];
async function check(oldRoot,runtimeMode,layout,shared){
 const old=require(path.join(oldRoot,'server/vodka_manager.js'));
 const oldAsi=bytes(oldRoot,asi),ver=known.get(hash(oldAsi));assert.notDeepEqual(oldAsi,fresh);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-172-migration-'));
 try {
  const mods=layout==='mods',vise=layout==='vise',bin=mods?root:path.join(root,'bin');
  const base=mods?path.join(root,'mods'):vise?path.join(bin,'plugins'):bin;
  const plugins=path.join(base,'shvi','plugins'),configPath=path.join(root,'config.json');
  fs.mkdirSync(plugins,{recursive:true});
  const exe=runtimeMode==='larpcity'?'larp':mods&&runtimeMode==='victory'?'suspect':runtimeMode;
  fs.writeFileSync(path.join(bin,exe+'.exe'),'inert fixture');
  if(vise){fs.writeFileSync(path.join(bin,'xinput1_4.dll'),'vise_core_bootstrap');fs.writeFileSync(path.join(bin,'vise_core.dll'),'stub');}
  const other=path.join(plugins,'other.asi'),user=path.join(root,'progress.fixture');
  if(shared)fs.writeFileSync(other,'other');fs.writeFileSync(user,'private progress fixture');
  const setup={vodkaDir:root,runtimeMode,configPath,useVise:vise,mode:'asi'};
  old.saveConfig({vodkaDir:root,runtimeMode},configPath);
  const first=await old.runDeploy({...setup,repoRoot:oldRoot});assert.ok(first.ok,first.output);
  const installed=path.join(plugins,'auto_tracker.asi');assert.deepEqual(fs.readFileSync(installed),oldAsi);
  const result=mgr.autoSyncInstalledPlugin({configPath,repoRoot:current});
  assert.equal(result.status,'updated',JSON.stringify(result));assert.deepEqual(fs.readFileSync(installed),fresh);
  assert.equal(mgr.autoSyncInstalledPlugin({configPath,repoRoot:current}).status,'up_to_date');
  assert.equal(fs.readFileSync(user,'utf8'),'private progress fixture');if(shared)assert.equal(fs.readFileSync(other,'utf8'),'other');
  const modified=Buffer.from('foreign edited ASI');fs.writeFileSync(installed,modified);
  const refused=await mgr.runDeploy({...setup,repoRoot:current});assert.equal(refused.ok,false,refused.output);assert.deepEqual(fs.readFileSync(installed),modified);
  console.log('PASS',ver,runtimeMode,layout,shared?'shared':'standalone');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
(async()=>{for(const root of prior)for(const shared of [false,true]){await check(root,'vodka','mods',shared);await check(root,'victory','mods',shared);for(const mode of ['larpcity','victory'])for(const layout of ['runner','vise'])await check(root,mode,layout,shared);}console.log('PASS 24 previous-release migration scenarios');})().catch(err=>{console.error(err);process.exitCode=1;});
