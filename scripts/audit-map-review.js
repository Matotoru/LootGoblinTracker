'use strict';

// Offline cross-check. The public locations and Git tree files must come
// from one revision. A source agreement is not an in-game measurement.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {audit}=require('./audit-collectibles');
const {loadOverlayPinsCatalog}=require('../server/live_action_matcher');
const {preciseExtra}=require('../server/place_positions');
const local=require('../vendor/gta6-weapons-data/locations.json');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const [dir]=process.argv.slice(2);
assert.ok(dir,'Usage: node scripts/audit-map-review.js snapshot-directory');
const snapshot=file=>read(path.join(dir,file));
const tree=snapshot('public-tree.json');
assert.equal(tree.truncated,false);
const images=new Set(tree.tree.filter(p=>p.size>0).map(p=>p.path));
const remote=new Map(snapshot('photo-index.json').map(row=>[row.id,row]));
const catalog=snapshot('catalog.json');
const pins=loadOverlayPinsCatalog(catalog);
const byId=new Map(pins.map(p=>[p.id,p]));
const original=new Map(local.map(p=>[p.id,p]));
const photos=new Map();
for(const p of local) {
  if(!p.screenshot) continue;
  const url='https://raw.githubusercontent.com/fbritoferreira/gta6/main/public/'+p.screenshot;
  const pin=preciseExtra({id:p.id,wx:(p.x-512)*32,wy:(512-p.y)*32,screenshotUrl:url});
  const status=images.has('public/'+p.screenshot)?'в списке файлов':pin.screenshotUrl!==url?'архив':'файл отсутствует';
  photos.set(p.id,{url:pin.screenshotUrl,status});
}
function csv(name,headers,rows) {
  const cell=v=>typeof v==='number'?v:'"'+String(v??'').replace(/^\s*[=+@-]/,"'$&").replaceAll('"','""')+'"';
  const lines=[headers,...rows].map(row=>row.map(cell).join(';'));
  fs.writeFileSync(path.join(dir,name),'\uFEFF'+lines.join('\r\n'));
}
const rows=[];
const groups=audit(path.resolve(__dirname,'..'));
// Reclassifying a discovery does not verify its coordinates.
const unresolved=new Set(require('../server/location_report').pendingLocations(pins).map(p=>p.id));
for(const category of ['hunting','cafes']) {
  const missing=local.filter(p=>['Animal Spawn','Target deck','Cafe Takeout'].includes(p.type) &&
    byId.get(p.id)?.c===category && unresolved.has(p.id)).map(p=>p.id);
  groups.push({category,missing});
}
for(const group of groups) {
  for(const id of group.missing) {
    const p=byId.get(id);
    assert.ok(p,id);
    const old=original.get(id), source=remote.get(id);
    const delta=source?Math.hypot((source.x-512)*32-p.wx,(512-source.y)*32-p.wy):null;
    const peers=pins.filter(q=>q.c===p.c && q.id!==id)
      .map(q=>[q.id,Math.hypot(q.wx-p.wx,q.wy-p.wy)]).sort((a,b)=>a[1]-b[1]);
    const [neighbor,d]=peers[0]||[];
    rows.push([group.category,id,p.name,p.wx,p.wy,neighbor,d==null?null:+d.toFixed(3),
      source?'Open Leonida Map '+tree.sha.slice(0,8):'локальная копия',
      delta==null?null:+delta.toFixed(3),source&&old?.description===source.description?'совпадает':'проверить',
      photos.get(id)?.status||'нет фото',photos.get(id)?.url,old?.description,'нужен замер в игре']);
  }
}
rows.sort((a,b)=>(a[6]??Infinity)-(b[6]??Infinity));
const headings=['Категория','ID','Название','X','Y','Сосед','Расстояние XY, м','Источник','Расхождение XY, м','Описание','Фото','Ссылка','Подсказка','Статус'];
assert.deepEqual(new Set(rows.map(row=>row[1])),unresolved);
csv('review.csv',headings,rows);
csv('neighbors.csv',headings,rows.filter(r=>r[6]!=null&&r[6]<=5));
const variants=[];
for(const [kind,items] of [['standouts',catalog.standouts],['unique-weapons',catalog.weapons.unique]]) {
  const seen=new Set();
  for(const item of items) {
    const hash=item.id.replace(/^0x/,'').toLowerCase();
    assert.ok(!seen.has(hash),hash);
    seen.add(hash);
    const hits=pins.filter(p=>p.c===kind&&p.gh===hash);
    assert.equal(hits.length,new Set(hits.map(p=>p.id)).size);
    variants.push([kind,hash,item.label,hits.length,hits.map(p=>p.id).join(', ')]);
  }
  console.log(kind,items.length,variants.filter(r=>r[0]===kind&&r[3]>0).length,'with locations');
}
csv('variants.csv',['Группа','Ключ','Название','Мест на карте','ID точек'],variants);
console.log('Photos',photos.size,'missing',[...photos.values()].filter(p=>p.status==='файл отсутствует').length);
console.log('Review',rows.length,'within 5m',rows.filter(r=>r[6]!=null&&r[6]<=5).length);
