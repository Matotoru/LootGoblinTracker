'use strict';

// Offline cross-check only. Never assign an encounter by nearest position alone.
const fs = require('node:fs');
const precision = require('../server/place_precision.json');
const extras = require('../vendor/gta6-weapons-data/extra_pois.json');

const titles = {
  target_practice: ['shooting contest','iguana shooting contest','target practice with rednecks'],
  hunting_accident: ['helping hunters'],
  burning_car: ['sahara van crash'],
  suspicious_car: ['ufo abduction','ufo encounter','alien encounter'],
  broken_down_car: ['stranded race driver','lady with car trouble'],
  vr_gamer: ['man with vr glasses'],
  police_car_drunk: ['drunk guy on police car','man jumping on a police car'],
  gasoline_bath: ['man filling a bathtub with gasoline','tanken'],
  package_delivery: ['help the sahara delivery driver'],
  police_drug_bust: ['drug stop arrest'],
  roadside_arrest: ['woman arrested','arrested woman'],
  influencer_antenna: ['influencer'],
  drive_thru_argument: ['just cheese','lady asks for cheese'],
  haunted_road: ['ghost road'],
  scooter_robber: ['old lady on a mobility scooter','old lady robber','old lady mugger','tourist mugging'],
  car_dealership_theft: ['car theft at status auto imports'],
  police_raid: ['riot squad raid','swatted candle maker'],
  hold_up: ['store hold-up'],
  street_percussionist: ['golden street performer'],
  jimmy_sea_captain: ['jimmy the drunk'],
  bank_getaway: ['bank robbery'],
  banana_robbery: ['banana burglary'],
  stuck_van: ['van stuck in the mud','man stuck on a dirt road'],
  sobriety_test: ['drag queen sobriety test','dui stop','drunk driver pulled over','drunk driver steals the police car'],
  roadside_search: ['police search'],
  dirty_cops: ['crooked cops','corrupt cops stop a woman'],
  van_robbery: ['liquor van robbery'],
  bridge_jumpers: ['bridge jumping'],
  couch_trap: ['help a girl with a sofa','couch trap lady','lady loading a couch','sofa help'],
  polar_bear_protest: ['free the bear protest','animal services protest'],
  bear_encounter: ['bear attack'],
  overpass_vandals: ['throwing items off the bridge'],
  carjacking: ['carjacking women'],
  bridge_influencer: ['content creator on the bridge'],
  bud_alien_hunter: ['ufo believer','alien conspiracy ranter','bud','man obsessed with aliens','bud the ufo believer','bud: watching the sky','bud: something falls from the sky'],
  drive_by: ['m7 drive-by','drive-by shooting'],
  missing_wife: ['man looking for his wife'],
  armored_truck_robbery: ['armored truck attack'],
  tootsie_the_cow: ['capture tootsie the cow'],
  kolt_revenge: ['revenge on kolt associates'],
  former_ceo: ['ai ex-ceo','hippie ai-ceo']
};

function match(groups, source = extras, data = precision) {
  const points = groups.flatMap(group => group.markers.map(m => ({
    ...m, type: group.key.replace(/^random_encounter_/, '')
  })));
  const pins = source.filter(p => p.subcat === 'encounters' && p.replacesPlaces);
  const used = new Set(Object.values(data.links).map(a => a[1]));
  const sites = Object.entries({...data.places.encounters,...data.nativeEncounters});
  const result = {};
  const distance = (p,m) => Math.hypot(p.wx-m.x,p.wy-m.y);
  for (const p of pins) {
    if (Object.hasOwn(data.links,p.id) || !p.id || !p.name) continue;
    const nearby = points.filter(m => distance(p,m)<=25);
    if (nearby.length!==1) continue;
    const [m] = nearby;
    if (distance(p,m)>16 || pins.some(q=>q!==p && distance(q,m)<=25)) continue;
    const title = p.name.toLowerCase().replace(/ \([^()]*\)$/, '');
    if (title!==m.type.replaceAll('_',' ') && !titles[m.type]?.includes(title)) continue;
    const targets = sites.filter(([,a]) => Math.hypot(m.x-a[0],m.y-a[1],m.z-a[2])<0.001);
    if (targets.length!==1 || used.has(targets[0][0])) continue;
    const [id] = targets[0];
    result[p.id] = {link:['encounters',id,p.wx,p.wy],title:p.name,type:m.type,key:m.key,meters:+distance(p,m).toFixed(2)};
    used.add(id);
  }
  return result;
}

if (require.main === module) {
  const groups = JSON.parse(fs.readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,''));
  // A named native marker can exist without a corresponding Save Garage row.
  const nativeEncounters={...precision.nativeEncounters};
  const known=Object.values(precision.places.encounters);
  const markers=groups.flatMap(g=>g.markers);
  for(const {key,x,y,z} of markers) {
    if(!/^encounter_[0-9a-f]{8}$/.test(key) || ![x,y,z].every(Number.isFinite) ||
        markers.filter(m=>m.key===key).length!==1 ||
        known.some(a=>Math.hypot(x-a[0],y-a[1],z-a[2])<0.001)) continue;
    nativeEncounters[key]=[x,y,z];
  }
  const result = match(groups,extras,{...precision,nativeEncounters});
  for(const row of Object.values(result)) {
    if(nativeEncounters[row.link[1]]) row.xyz=nativeEncounters[row.link[1]];
  }
  fs.writeFileSync(process.argv[3],JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(Object.keys(result).length,'new matches');
}
module.exports = {match};
