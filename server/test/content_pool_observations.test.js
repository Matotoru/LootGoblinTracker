"use strict";
const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const scripts = path.resolve(__dirname, '../../scripts');
const decoder = [
  'import json,sys',
  'sys.path.insert(0,sys.argv[1])',
  'from content_pool_observations import read_content_pool_observations as read',
  'try:',
  ' print(json.dumps(sorted(read(sys.stdin.buffer.read()).items())))',
  'except (ValueError,RecursionError):',
  ' sys.exit(2)',
].join('\n');

function run(doc) {
  return spawnSync('python', ['-B', '-c', decoder, scripts], {input:doc, encoding:'utf8'});
}
function valid(doc) {
  const res = run(doc);
  assert.equal(res.status,0,res.stderr);
  return JSON.parse(res.stdout);
}
function invalid(doc) {
  const res = run(doc);
  assert.equal(res.status,2,res.stderr);
  assert.equal(res.stdout,'');
}
function wrap(...rows) {
  return '{"$0x24d043f2":{"$0xba7a26ca":{"$0x86ed7191":['+rows.join(',')+']}}}';
}
function pool(key, ...pairs) {
  return '{"$key":'+JSON.stringify(key)+',"$0x9147ec30":["PRIVATE-POOL-META"],"$0xee18971a":['+pairs.join(',')+']}';
}
function pair(content, unlock) {
  // Treat the ContentId as JSON syntax, not a JS Number, to preserve every u64 bit.
  return '{"$0x7ba4461c":'+content+',"$0x98bab591":{"$data":'+JSON.stringify(unlock)+'},"note":"PRIVATE-PAIR-META"}';
}
const finish = '0x5bf7f75e', first = '0x6d65fff1', fail='0xff6220a6';
const p = '0x84f50707', q = '0xbfaffcf7';
const x = '9007199254740992', y = '9007199254740993', m = '18446744073709551615';

test('ContentPools exact u64 and typed hash identities; independent pools/results, no other metadata',()=>{
  const doc = wrap(pool(p,pair(y,first),pair(x,finish),pair(y,finish),pair(m,fail)),pool(q,pair(y,finish)));
  const rows = valid(doc);
  assert.deepEqual(rows,[
    [[p.slice(2),'0020000000000000',finish.slice(2)],'present'],
    [[p.slice(2),'0020000000000001',finish.slice(2)],'present'],
    [[p.slice(2),'0020000000000001',first.slice(2)],'present'],
    [[p.slice(2),'ffffffffffffffff',fail.slice(2)],'present'],
    [[q.slice(2),'0020000000000001',finish.slice(2)],'present'],
  ]);
  assert.ok(!JSON.stringify(rows).includes('PRIVATE'));
  assert.deepEqual(rows,valid(wrap(pool(q,pair(y,finish)),pool(p,pair(m,fail),pair(y,finish),pair(x,finish),pair(y,first)))));
  assert.deepEqual(valid(wrap(pool(p))),[]);
  assert.deepEqual(valid(wrap()),[]);
});

test('ContentPools rejects malformed/ambiguous record or pool rather than partially admitting evidence',()=>{
  for(const doc of [
    wrap(pool(p,pair(y,finish),pair(y,finish))),
    wrap(pool(p,pair(y,finish)),pool(p.toUpperCase(),pair(x,first))),
    wrap(pool('0x00000000',pair(y,finish))),
    wrap(pool('0x0000000000000001',pair(y,finish))),
    wrap(pool(p,pair(y,'0x00000000'))),
    wrap(pool(p,pair(y,'0x5bf7f75'))),
    wrap(pool(p,pair(y,'0x5bf7f75e '))),
    wrap(pool(p,pair(y,finish))).replace('{"$data":"0x5bf7f75e"}','"0x5bf7f75e"'),
    wrap(pool(p,pair(y,finish))).replace('"$data":"0x5bf7f75e"','"$data":"0x5bf7f75e","$data":"0x6d65fff1"'),
    wrap(pool(p,pair(y,finish))).replace('"$data":"0x5bf7f75e"','"$data":"0x5bf7f75e","candidate":1'),
    wrap(pool(p,pair(y,finish))).replace('"note":"PRIVATE-PAIR-META"','"note":1e9999'),
    wrap(pool(p,pair(y,finish))).replace('"note":"PRIVATE-PAIR-META"','"note":NaN'),
    wrap(pool(p,pair(y,finish))).replace('"$0xee18971a"','"contentUnlocks"'),
    wrap('{"$key":"'+p+'","$0xee18971a":{}}'),
    '{"$0x24d043f2":{"$0xba7a26ca":{"$0x86ed7191":{}}}}',
    '{}',
  ]) invalid(doc);
  for(const bad of ['0','-1','1.0','1e1','true','null','"9007199254740993"','18446744073709551616'])
    invalid(wrap(pool(p,pair(bad,finish))));
});

test('ContentPools rejects direct oversize and invalid UTF-8 input',()=>{
  invalid(Buffer.alloc(8*1024*1024+1,0x20));
  invalid(Buffer.from([0xff,0xff]));
});


const fs = require('node:fs');
const os = require('node:os');
const section = 0xba7a26ca;
const cli = path.join(scripts,'diff-save-evidence.py');
function jsav(...sections) {
  const h=Buffer.alloc(16+20*sections.length);h.write('JSAV');h.writeUInt32LE(sections.length,8);
  let off=h.length;
  const bodies=sections.map(([key,doc],i)=>{const b=Buffer.from(doc);h.writeUInt32LE(key,16+20*i);h.writeUInt32LE(off,28+20*i);h.writeUInt32LE(b.length,32+20*i);off+=b.length;return b;});
  return Buffer.concat([h,...bodies]);
}
function cliRun(t, a, b, ...args) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lgt-copied-content-pools-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const p=path.join(dir,'private-before.jsav'),q=path.join(dir,'private-after.jsav');
  fs.writeFileSync(p,a);fs.writeFileSync(q,b);
  const result=spawnSync('python',['-B',cli,'--copied-fixtures',p,q,...args],{encoding:'utf8'});
  assert.deepEqual(fs.readFileSync(p),a);assert.deepEqual(fs.readFileSync(q),b);
  assert.ok(!(result.stdout+result.stderr).includes(dir));
  return result;
}
function cliOutput(result) {
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout);
}

test('CLI opt-in reports observed exact 64-bit results, no finish/win inference and no outside metadata',t=>{
  const a=jsav([section,wrap(pool(p,pair(x,fail)),pool(q))],[0xe4fcc5fa,'PRIVATE-NOT-JSON']);
  const b=jsav([section,wrap(pool(p,pair(x,fail),pair(y,finish),pair(y,first)),pool(q,pair(y,finish)))],[0xe4fcc5fa,'PRIVATE-NOT-JSON']);
  const d=cliOutput(cliRun(t,a,b,'--content-pools','--candidate',p,'--content-id','0X0020000000000001','--max-changes','1'));
  assert.deepEqual(Object.keys(d.families),['contentPools']);
  assert.equal(d.mode,'content-pools');assert.equal(d.observationsOnly,true);assert.equal(d.automaticCompletion,false);
  assert.equal(d.totalChanges,2);assert.equal(d.omittedChanges,1);
  assert.deepEqual(d.changes,[{family:'contentPools',identity:[p.slice(2),'0020000000000001',finish.slice(2)],change:'row_appeared',before:null,after:'present'}]);
  assert.ok(!JSON.stringify(d).includes('PRIVATE'));
  const loss=cliOutput(cliRun(t,b,a,'--content-pools','--content-id','0020000000000001'));
  assert.equal(loss.totalChanges,3);
  assert.ok(loss.changes.every(r=>r.change==='row_disappeared'&&r.before==='present'&&r.after===null));
  assert.equal(cliOutput(cliRun(t,a,b,'--content-pools','--content-id','0020000000000000')).totalChanges,0);
  assert.equal(cliRun(t,a,b).status,2); // default mode does not silently expose ContentPools
});

test('CLI refuses duplicate/missing ContentPools sections and incompatible/invalid modes',t=>{
  const a=jsav([section,wrap(pool(p,pair(x,fail)))]),valid=jsav([section,wrap(pool(p,pair(y,finish)))]);
  const dupe=jsav([section,wrap(pool(p))],[section,wrap(pool(p))]),missing=jsav([0x1234,'{}']);
  for(const [b,args] of [[dupe,['--content-pools']],[missing,['--content-pools']],
      [valid,['--unidentified-only','--content-pools']],[valid,['--unidentified-only','--content-id','0020000000000001']],
      [valid,['--content-id','0020000000000001']],[valid,['--content-pools','--content-id','00200000']],
      [valid,['--content-pools','--content-id','0000000000000000']]]) {
    const r=cliRun(t,a,b,...args);assert.equal(r.status,2,r.stderr);assert.equal(r.stdout,'');
  }
});
