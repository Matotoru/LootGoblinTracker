'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {review}=require('../../scripts/audit-map-positions');
const {coordinates}=require('../coordinate_feed');
const {mapExtras}=require('../live_action_matcher');

test('offline review keeps crowded locations distinct and checks actual coordinates',()=>{
  const table={boxes:{one:['source',1,2,3]},additional:{two:[3,2,3]}};
  const pin={id:'one',subcat:'yellow-loot-boxes',wx:1,wy:2,wz:3};
  const other={...pin,id:'two',wx:3};
  const unknown={...pin,id:'new',wx:4};
  assert.deepEqual(review([pin,other,unknown],table).map(p=>[p.id,p.nearest,p.distance]),[['new','two',1]]);
  assert.equal(review([{...pin,wy:12}],table)[0].reason,'position mismatch');
  assert.equal(review([unknown],table)[0].reason,'multiple references');
  assert.equal(review([{...unknown,wx:22}],table)[0].reason,'verify identity');
  assert.equal(review([{...unknown,wx:40}],table)[0].reason,'no reference within 20 m');
  assert.throws(()=>review([pin,pin],table),/duplicate/);
  assert.throws(()=>review([{...pin,wx:NaN}],table),/Invalid position/);
});

test('verified bedroom crate stays out of the survey queue while nearby ambiguous boxes remain',()=>{
  const points=mapExtras(require('../../vendor/gta6-weapons-data/extra_pois.json'));
  const ids=new Set(review(points,coordinates).map(p=>p.id));
  assert.ok(!ids.has('yellow-loot-box-859'));
  const floor=points.find(p=>p.id==='yellow_box_f0e74aa0');
  const wall=points.find(p=>p.id==='yellow-loot-box-172');
  assert.ok(floor.wz<wall.wz);
  assert.match(floor.desc,/roller shutters/i);
  assert.ok(!ids.has('yellow-loot-box-182'));
  for(const n of [219,387,437,888,220]) assert.ok(ids.has('yellow-loot-box-'+n));
});

test('Audit covers every Collectibles filter, card sets and the two reported GPS categories',()=>{
  const {audit}=require('../../scripts/audit-collectibles');
  const results=audit(require('node:path').resolve(__dirname,'../..'));
  const byCategory=new Map(results.map(row=>[row.category,row]));
  assert.equal(byCategory.size,29);
  for (const row of results) {
    assert.equal(row.linked+row.pending,row.total);
    assert.equal(row.pending,row.missing.length);
  }
  assert.equal(byCategory.get('bottles').liveXY,6);
  assert.equal(byCategory.get('bottles').pending,0);
  assert.equal(byCategory.get('watches').pending,0);
  assert.equal(byCategory.get('wyman').pending,0);
  assert.equal(byCategory.get('cards').linked,482);
  assert.ok(byCategory.get('encounters').linked>=80);
  assert.ok(byCategory.get('easter-eggs').linked>=70);
});

test('every collectible ID attached to a map pin is polled by the plugin', () => {
  const rows=require('../../scripts/audit-collectibles').audit(require('node:path').resolve(__dirname,'../..'));
  for(const row of rows.filter(r=>!['easter-eggs','encounters'].includes(r.category))) {
    assert.deepEqual(row.notScanned,[],row.category);
    assert.equal(row.byHash+row.actionOnly+row.unboundIds.length,row.total,row.category);
  }
});
