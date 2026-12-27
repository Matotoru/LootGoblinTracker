'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const script = path.resolve(__dirname,'../../scripts/diff-save-evidence.py');
const C=0xe4fcc5fa, S=0x0635cbd9, T=0x8496351d, F=0xd9851844, E=0x749dffa7;
function jsav(sections){
  const h=Buffer.alloc(16+20*sections.length);h.write('JSAV');h.writeUInt32LE(sections.length,8);
  let off=h.length;
  const rows=sections.map(([key,doc],i)=>{const b=Buffer.from(typeof doc==='string'?doc:JSON.stringify(doc)); h.writeUInt32LE(key,16+20*i);h.writeUInt32LE(off,28+20*i);h.writeUInt32LE(b.length,32+20*i);off+=b.length;return b;});
  return Buffer.concat([h,...rows]);
}
function wrap(sec,row){return {'$0x7a47cb05':{['$0x'+sec.toString(16).padStart(8,'0')]:row}};}
function col(n,base,after,infinite=false){
  const keys=Array.from({length:n},(_,i)=>base+i), flags=Array(n).fill(0), times=Array(n).fill(0);
  const out={'$0x2c99b768':keys,'$0xa7cc5745':times,'$0xcab27d5f':flags};
  if(infinite){out['$0x69e24cfe']=Array(n).fill(0);out['$0x9607f9af']=Array(n).fill(0);}
  if(after){flags[1]=5;times[1]=1899876543;times[2]=1234567890;if(infinite)out['$0x69e24cfe'][1]=1;}
  return out;
}
function collection(after=false){return wrap(C,{'$0xbc515b02':col(722,0x10000000,after),'$0xa474d047':col(887,0x20000000,after,true)});}
function stats(after=false){return wrap(S,{'$0x50983a95':[0x12345678,0x12345679,0x12345680],'$0x592f1d24':[1],'$0xe93457ea':[0x5b5eeffe],
  '$0x77096582':{'$0x92f37a48':[0],'$0x4d20ff5b':[0],'$0x46be9d78':[0],'$0x450ce2f0':[after]},
  '$0x085ee24c':{'$0x92f37a48':[1],'$0x4d20ff5b':[0],'$0x46be9d78':[0],'$0x450ce2f0':[after?987654321:123456789]},
  '$0x0d49085d':{'$0x92f37a48':[2],'$0x4d20ff5b':[0],'$0x46be9d78':[0],'$0x450ce2f0':[after?111.123:0.11]}});}
function tags(after=false){return wrap(T,{'$0x87fcfc4b':after?[{'$0x964561c1':{'$data':'0x0308b043'},private:'PRIVATE-PAYLOAD'}]:[]});}
function flow(after=false){return {'$0x24d043f2':{'$0xd9851844':{'$0x45a134ec':{'$0xb1c573d9':{'$0xe528edb8':after?[{'$0xe30a73b2':0x7393ef18}]:[]}}}}};}
function cooldown(after=false){return wrap(E,{'$0x4eaa5ba8':{'$0x126c38b0':[0x3a4319f1,0x34561234], '$0x3fe7456c':[after?0xffffffff:0,after?12345678:12345677],'$0x2db5fcdb':[1,1],'$0x3e37b632':[2,2]},
  '$0x4355c489':{'$0x126c38b0':[0x3a4319f1],'$0x781a1d67':[after?1:0],'$0xda3b659a':[0],'$0x144f6d73':[0]}});}
function fixture(after=false){return jsav([[C,collection(after)],[S,stats(after)],[E,cooldown(after)],[T,tags(after)],[F,flow(after)]]);}
function run(t,a,b,args=[],entry=[script]){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-copied-fixture-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const before=path.join(dir,'private-before.bin'),after=path.join(dir,'private-after.bin');fs.writeFileSync(before,a);fs.writeFileSync(after,b);
 const ret=spawnSync('python',['-B',...entry,'--copied-fixtures',before,after,...args],{encoding:'utf8'});
 assert.deepEqual(fs.readFileSync(before),a);assert.deepEqual(fs.readFileSync(after),b);
 assert.ok(!(ret.stdout+ret.stderr).includes(dir),'No private file paths in output');return ret;
}
function output(ret){assert.equal(ret.status,0,ret.stderr);return JSON.parse(ret.stdout);}

test('raw typed state changes observed; timestamps and private values omitted; no completion claim',t=>{
 const ret=run(t,fixture(),fixture(true));const d=output(ret);
 assert.equal(d.observationsOnly,true);assert.equal(d.automaticCompletion,false);
 assert.equal(d.totalChanges,9);assert.equal(d.omittedChanges,0);
 const get=(family,identity)=>d.changes.find(x=>x.family===family&&x.identity.includes(identity));
 assert.deepEqual(get('collectibles','10000001').after,{flags:5});
 assert.deepEqual(get('collectibles','20000001').after,{flags:5,foundCount:1,turnedInCount:0});
 assert.equal(get('stats','12345678').before,false);assert.equal(get('stats','12345678').after,true);
 assert.deepEqual(get('stats','12345679').after,{redacted:true});assert.deepEqual(get('stats','12345680').after,{redacted:true});
 assert.equal(get('contentTags','0308b043').change,'row_appeared');assert.equal(get('scriptFlow','7393ef18').before,null);
 assert.ok(!ret.stdout.includes('1899876543')&&!ret.stdout.includes('1234567890')&&!ret.stdout.includes('987654321')&&!ret.stdout.includes('PRIVATE-PAYLOAD'));
 assert.equal(d.changes.filter(x=>x.family==='cooldowns').length,2);
});
test('candidate filters exact identities and truncates with accurate totals',t=>{
 const d=output(run(t,fixture(),fixture(true),['--candidate','0x3a4319f1','--max-changes','1']));
 assert.equal(d.totalChanges,2);assert.equal(d.changes.length,1);assert.equal(d.omittedChanges,1);
 assert.ok(d.changes[0].identity.includes('3a4319f1'));
});
test('missing or duplicate family is unknown, not cleared; valid independent families survive',t=>{
 const a=fixture();let wrong=stats(true);wrong['$0x7a47cb05']['$0x0635cbd9']['$0x77096582']['$0x450ce2f0']=[1];
 const b=jsav([[C,collection(true)],[S,wrong],[T,tags(true)],[T,tags(true)]]);
 const d=output(run(t,a,b));assert.equal(d.families.stats.after,'invalid_or_ambiguous');
 assert.equal(d.families.contentTags.after,'invalid_or_ambiguous');assert.equal(d.families.scriptFlow.after,'missing');
 assert.equal(d.totalChanges,2);assert.ok(d.changes.every(x=>x.family==='collectibles'));
});
test('duplicate exact identity, incomplete rows, non-finite or deceptive aliases never become evidence',t=>{
 const x=collection(true);x['$0x7a47cb05']['$0xe4fcc5fa']['$0xbc515b02']['$0x2c99b768'][2]=0x10000001;
 const broken=stats(true);broken['$0x7a47cb05']['$0x0635cbd9']['$0x085ee24c']['$0x92f37a48']=[0]; // same stat identity in a different type
 const d=output(run(t,fixture(),jsav([[C,x],[S,broken],[T,tags(true)]])));
 assert.equal(d.families.collectibles.after,'invalid_or_ambiguous');assert.equal(d.families.stats.after,'invalid_or_ambiguous');
 assert.equal(d.totalChanges,1);assert.equal(d.changes[0].family,'contentTags');
});
test('non-finite raw stats, duplicate collectible aliases and missing count columns are not comparable',t=>{
 const bad=collection(true);bad['$0x7a47cb05']['$0xe4fcc5fa']['$0xbc515b02']['keys']=bad['$0x7a47cb05']['$0xe4fcc5fa']['$0xbc515b02']['$0x2c99b768'];
 const badStat=JSON.stringify(stats(true)).replace('111.123','NaN');
 const d=output(run(t,fixture(),jsav([[C,bad],[S,badStat],[T,tags(true)]])));
 assert.equal(d.families.collectibles.after,'invalid_or_ambiguous');assert.equal(d.families.stats.after,'invalid_or_ambiguous');
 const missing=collection(true);delete missing['$0x7a47cb05']['$0xe4fcc5fa']['$0xa474d047']['$0x69e24cfe'];
 const e=output(run(t,fixture(),jsav([[C,missing],[T,tags(true)]])));
 assert.equal(e.families.collectibles.after,'invalid_or_ambiguous');assert.equal(e.totalChanges,1);
});
test('bad index bounds, no comparable sections, wrong support format and excessive result cap are refused',t=>{
 const a=fixture(), bad=Buffer.from(fixture(true));bad.writeUInt32LE(1,28);
 for(const [b,args] of [[bad,[]],[jsav([[0x1234,{}]]),[]],[Buffer.from('{"CodeSaveBlocks":[]}'),[]],[fixture(true),['--max-changes','5001']],[fixture(true),['--candidate','not-a-hash']]]){
   const ret=run(t,a,b,args);assert.equal(ret.status,2);assert.equal(ret.stdout,'');
 }
});
function asav(data,slot='SARC0001',encrypted=false){
 const header=Buffer.alloc(0x170);header.write('ASAV');const chunks=[Buffer.from([Math.min(data.length,15)<<4])];
 if(data.length>=15){let remain=data.length-15;while(remain>=255){chunks.push(Buffer.from([255]));remain-=255;}chunks.push(Buffer.from([remain]));}
 const body=Buffer.concat([...chunks,data]);
 [2,1,3,encrypted?0x80:0,0x170,0x170+body.length,0x170+data.length].forEach((v,i)=>header.writeUInt32LE(v,4+4*i));
 header.write('PRIVATE TITLE',0x28,'utf16le');header.write(slot,0x128,'ascii');
 let h=0x4bf672ed;for(const c of header){h=(h+(c>127?c-256:c))>>>0;h=(h+(h<<10))>>>0;h=(h^(h>>>6))>>>0;}h=(h+(h<<3))>>>0;h=(h^(h>>>11))>>>0;h=(h+(h<<15))>>>0;
 header.writeUInt32LE(h,0x160);return Buffer.concat([header,body]);
}
test('unencrypted ASAV same slot works; cross-slot, encrypted, mixed and same-file comparisons refuse',t=>{
 const a=asav(fixture()), b=asav(fixture(true)),ret=run(t,a,b);assert.equal(output(ret).totalChanges,9);assert.ok(!ret.stdout.includes('PRIVATE TITLE')&&!ret.stdout.includes('SARC0001'));
 for(const wrong of [asav(fixture(true),'SARC0002'),asav(fixture(true),'SARC0001',true),fixture(true)])assert.equal(run(t,a,wrong).status,2);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-copy-self-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const p=path.join(dir,'one');fs.writeFileSync(p,a);
 assert.equal(spawnSync('python',['-B',script,'--copied-fixtures',p,p]).status,2);
 assert.equal(spawnSync('python',['-B',script,p,p]).status,2);
});


test('oversize sparse input and hard-linked same file rejected without reading contents',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-bounded-copies-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const a=path.join(dir,'before'), b=path.join(dir,'oversized'), c=path.join(dir,'hardlink');
 fs.writeFileSync(a,fixture());fs.closeSync(fs.openSync(b,'w'));fs.truncateSync(b,64*1024*1024+1);
 assert.equal(spawnSync('python',['-B',script,'--copied-fixtures',a,b]).status,2);
 fs.linkSync(a,c);assert.equal(spawnSync('python',['-B',script,'--copied-fixtures',a,c]).status,2);
});
const bottleBase=0x66593d26, bottleAggregate=0x61f97681, storyOwner=0x5b5eeffe;
const bottleIds=[0x04845f87,0xa506a081,0xb6c94406,0x61e99a44,0x74533f17,0x8370dd52];
const cardId=0x514c6370; // exact reviewed Lexi Campbell Gold identity; derived solely from synthetic row.
function cardSnapshot(flags,found,turned){
 const d=collection(),i=d['$0x7a47cb05']['$0xe4fcc5fa']['$0xa474d047'];
 i['$0x2c99b768'][0]=cardId;i['$0xcab27d5f'][0]=flags;i['$0x69e24cfe'][0]=found;i['$0x9607f9af'][0]=turned;
 return d;
}
function bottlesSnapshot(foundIndex,total){
 return wrap(S,{'$0x50983a95':[bottleBase,bottleAggregate],'$0x592f1d24':[...bottleIds,0],'$0xe93457ea':[storyOwner],
   '$0x77096582':{'$0x92f37a48':bottleIds.map(()=>0),'$0x4d20ff5b':bottleIds.map((_,i)=>i),'$0x46be9d78':bottleIds.map(()=>0),'$0x450ce2f0':bottleIds.map((_,i)=>i===foundIndex)},
   '$0x085ee24c':{'$0x92f37a48':[1],'$0x4d20ff5b':[6],'$0x46be9d78':[0],'$0x450ce2f0':[total]}});
}
test('actual card Infinite state transitions distinguish sold and repicked counts; no automatic completion',t=>{
 const collected=jsav([[C,cardSnapshot(5,1,0)]]),sold=jsav([[C,cardSnapshot(7,1,1)]]),repicked=jsav([[C,cardSnapshot(7,2,1)]]);
 const a=output(run(t,collected,sold,['--candidate','514c6370'])),b=output(run(t,sold,repicked,['--candidate','514c6370']));
 assert.equal(a.totalChanges,1);assert.equal(b.totalChanges,1);
 assert.deepEqual(a.changes[0],{family:'collectibles',identity:['I','514c6370'],change:'value_changed',before:{flags:5,foundCount:1,turnedInCount:0},after:{flags:7,foundCount:1,turnedInCount:1}});
 assert.deepEqual(b.changes[0].before,{flags:7,foundCount:1,turnedInCount:1});
 assert.deepEqual(b.changes[0].after,{flags:7,foundCount:2,turnedInCount:1});
 assert.equal(a.automaticCompletion,false);assert.equal(b.automaticCompletion,false);
});
test('actual six bottle BoolData identities remain distinct from aggregate count-only change',t=>{
 const a=jsav([[S,bottlesSnapshot(-1,0)]]),countOnly=jsav([[S,bottlesSnapshot(-1,1)]]),picked=jsav([[S,bottlesSnapshot(1,1)]]);
 const d=output(run(t,a,countOnly,['--candidate','66593d26']));assert.equal(d.totalChanges,0);
 const e=output(run(t,countOnly,picked));assert.equal(e.totalChanges,1);
 assert.deepEqual(e.changes[0],{family:'stats',identity:['66593d26','a506a081','5b5eeffe','bool'],change:'value_changed',before:false,after:true});
 assert.equal(e.automaticCompletion,false);
});


let unidentifiedMeta;
function currentUnidentified(){
 if (!unidentifiedMeta){
  const bridge=path.resolve(__dirname,'../save_parser_bridge.py');
  unidentifiedMeta=output(spawnSync('python',['-B',bridge,'--catalog-meta'],{encoding:'utf8'}));
 }
 assert.equal(unidentifiedMeta.ok,true);
 return [...unidentifiedMeta.unnamedCollectibles].sort();
}
function changeCol(doc,family,index,key,flag,timestamp=0){
 const table=doc['$0x7a47cb05']['$0xe4fcc5fa'][family==='U'?'$0xbc515b02':'$0xa474d047'];
 table['$0x2c99b768'][index]=parseInt(key,16);
 table['$0xcab27d5f'][index]=flag;
 table['$0xa7cc5745'][index]=timestamp;
 if(family==='I') table['$0x69e24cfe'][index]=flag===5?1:0;
}
function unidentifiedPair(){
 const ids=currentUnidentified(), [changed,unchanged,missing,infiniteOnly,statOnly,changed2]=ids;
 assert.ok(changed2);
 const a=collection(),b=collection();
 const resolved='0eab5dc3';
 assert.ok(!ids.includes(resolved));
 for (const [i,key,old,next] of [[0,changed,0,5],[1,unchanged,5,5],[3,resolved,0,5],[4,changed2,0,5]]){
  changeCol(a,'U',i,key,old,1800000001);changeCol(b,'U',i,key,next,1800000002);
 }
 changeCol(a,'U',2,missing,5);
 changeCol(a,'I',0,infiniteOnly,0);changeCol(b,'I',0,infiniteOnly,5);
 const x=stats(),y=stats(true);
 for (const d of [x,y]) d['$0x7a47cb05']['$0x0635cbd9']['$0x592f1d24']=[parseInt(statOnly,16)];
 return {a:jsav([[C,a],[S,x],[T,tags()]]),b:jsav([[C,b],[S,y],[T,tags(true)]]),ids,resolved};
}

test('unidentified-only real local catalog selects exact Unique rows, not Infinite, Stats or resolved identities',t=>{
 const {a,b,ids,resolved}=unidentifiedPair();
 const [changed,unchanged,missing,infiniteOnly,statOnly,changed2]=ids;
 const ret=run(t,a,b,['--unidentified-only']),d=output(ret);
 const row=key=>d.rows.find(r=>r.identity[1]===key);
 assert.equal(d.mode,'unidentified-only');assert.equal(d.observationsOnly,true);assert.equal(d.automaticCompletion,false);
 assert.equal(d.catalogCount,ids.length);assert.deepEqual(d.rows.map(x=>x.identity),ids.map(id=>['U',id]));
 assert.deepEqual(d.counts,{changed:2,unchanged:1,unknown:ids.length-3});
 assert.deepEqual(d.families,{collectibles:{before:'valid',after:'valid',comparable:true}});
 assert.deepEqual(row(changed),{identity:['U',changed],status:'changed',before:{flags:0},after:{flags:5}});
 assert.equal(row(changed2).status,'changed');
 assert.equal(row(unchanged).status,'unchanged');
 assert.deepEqual(row(missing),{identity:['U',missing],status:'unknown',before:{flags:5},after:null});
 for (const id of [infiniteOnly,statOnly]) assert.deepEqual(row(id),{identity:['U',id],status:'unknown',before:null,after:null});
 assert.equal(row(resolved),undefined);
 for (const secret of ['1800000001','1800000002','PRIVATE-PAYLOAD','foundCount','turnedInCount']) assert.ok(!ret.stdout.includes(secret));
 const capped=output(run(t,a,b,['--unidentified-only','--max-changes','1']));
 assert.equal(capped.totalChanges,2);assert.equal(capped.omittedChanges,1);assert.equal(capped.rows.length,ids.length-1);
 assert.deepEqual(capped.counts,d.counts);
});

test('unidentified-only reports absent/invalid families as unknown without claiming a change',t=>{
 const {a,ids}=unidentifiedPair();
 const bad=collection();changeCol(bad,'U',0,ids[0],5);changeCol(bad,'U',1,ids[0],5);
 const malformed=collection();malformed['$0x7a47cb05']['$0xe4fcc5fa']['$0xbc515b02']['$0xcab27d5f'][0]='5';
 for (const [b,status] of [[jsav([[S,stats(true)]]),'missing'], [jsav([[C,bad]]),'invalid_or_ambiguous'],
                          [jsav([[C,malformed]]),'invalid_or_ambiguous'], [jsav([[C,collection()],[C,collection(true)]]),'invalid_or_ambiguous']]){
  const d=output(run(t,a,b,['--unidentified-only']));
  assert.deepEqual(d.families.collectibles,{before:'valid',after:status,comparable:false});
  assert.deepEqual(d.counts,{changed:0,unchanged:0,unknown:ids.length});
  assert.ok(d.rows.every(r=>r.status==='unknown'&&r.after===null));
  assert.deepEqual(d.rows.find(r=>r.identity[1]===ids[1]).before,{flags:5});
 }
 const {b}=unidentifiedPair();
 assert.equal(run(t,a,b,['--unidentified-only','--candidate',ids[0]]).status,2);
});

test('unidentified-only rejects malformed/failed local catalog and does not fall back',t=>{
 const {a,b,ids}=unidentifiedPair();
 // Inject only the classification source in a child test process, with no writes to project catalog data.
 const stub=`import json, pathlib, runpy, sys, types
script, mode = sys.argv[1:3]
sys.argv = [script] + sys.argv[3:]
meta = types.ModuleType('save_parser_bridge')
def build_catalog_meta():
    if mode == 'error':
        raise ValueError('PRIVATE-CATALOG-ERROR')
    result = json.loads(mode)
    if result.get('ok') is True:
        result['collectionDetails'] = json.loads((pathlib.Path(script).parent.parent / 'server' / 'collection_details.json').read_text(encoding='utf-8'))
    return result
meta.build_catalog_meta = build_catalog_meta
sys.modules['save_parser_bridge'] = meta
runpy.run_path(script, run_name='__main__')`;
 const failures=['error',JSON.stringify({ok:false,error:'PRIVATE-CATALOG-ERROR'}),
   ...[{...unidentifiedMeta,unnamedCollectibles:[ids[0],ids[0]]},
       {...unidentifiedMeta,unnamedCollectibles:['this-is-no-id']},
       {...unidentifiedMeta,unnamedCollectibles:ids.slice(1)},
       {...unidentifiedMeta,unnamedCollectibles:[...ids,'0eab5dc3']},
       {...unidentifiedMeta,extraCollectibles:null}].map(x=>JSON.stringify({ok:x.ok,unnamedCollectibles:x.unnamedCollectibles,extraCollectibles:x.extraCollectibles}))];
 for (const meta of failures){
  const ret=run(t,a,b,['--unidentified-only'],['-c',stub,script,meta]);
  assert.equal(ret.status,2,ret.stderr);assert.equal(ret.stdout,'');
  assert.ok(!ret.stderr.includes('PRIVATE-CATALOG-ERROR'));
 }
});


test('unidentified-only CLI reads only local project, Python and explicit copied fixture paths',t=>{
 const {a,b}=unidentifiedPair();
 const guard=`import os, pathlib, runpy, sys
script = pathlib.Path(sys.argv[1]).resolve()
sys.argv = sys.argv[1:]
allowed_files = {pathlib.Path(sys.argv[i]).resolve() for i in (2,3)}
allowed_roots = [script.parent.parent, pathlib.Path(sys.base_prefix).resolve()]
os.environ['GTA6_SAVE_KEYS'] = str(script.parent.parent.parent / 'OUTSIDE-FIXTURE-KEYS')
def policy(event, args):
    if event.startswith(('socket.', 'subprocess.')):
        raise PermissionError('Network and subprocesses are disabled in this fixture')
    if event == 'open' and not isinstance(args[0], int):
        p = pathlib.Path(os.fsdecode(args[0])).resolve()
        if p not in allowed_files and not any(p.is_relative_to(r) for r in allowed_roots):
            raise PermissionError('Only explicit copies and project/stdlib files are allowed')
        if args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND):
            raise PermissionError('No file writes')
sys.addaudithook(policy)
runpy.run_path(str(script), run_name='__main__')`;
 const result=output(run(t,a,b,['--unidentified-only'],['-c',guard,script]));
 assert.equal(result.totalChanges,2);
});
