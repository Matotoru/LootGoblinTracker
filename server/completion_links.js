'use strict';

const {rows} = require('./reviewed_completion_links.json');
const {rows:ordinaryRacePoolRows}=require('./reviewed_race_pool_links.json');
const {rows:ordinaryRaceLastRows}=require('./reviewed_race_last_result_links.json');
const {rows:ordinaryRaceStatRows}=require("./reviewed_race_stat_links.json");
const ordinaryRaceRows=[...ordinaryRacePoolRows,...ordinaryRaceLastRows,...ordinaryRaceStatRows];
const ordinaryRaceIdentity={"race-055":["Gellhorn Raceway - Rallycross Loop",[-6703.9,2337.6],"bfaffcf7:f7949ba031801858"],"race-033":["Gellhorn Raceway - Long Loop CCW",[-6819.2,2240],"1f34d7c2:b4c5250b56b188b5"],"race-040":["Hit 'N' Run VC - Mural Tour",[-627.2,1942.4],"84f50707:073db72cc4be67cf"],"race-041":["Hit 'N' Run VC - Beach Blast",[1430.4,1324.8],"84f50707:51ea731d0b863717"],"race-047":["Hit 'N' Run VC - Port Cruise",[681.6,-1840],"84f50707:217d11ce3ac927da"],"race-028":["Gellhorn Raceway - Intermediate Loop CCW",[-6729.6,2348.8],"bfaffcf7:fbd7277e06c18012"],"race-012":["Thrillbilly Mud Club - Figure 8 Blitz",[-3923.2,4995.2],"9ec1083f:f43f3021e0dbc8bf"],"race-022":["Thrillbilly Mud Club - Sludge Rush",[-4041.6,4694.4],"9ec1083f:42c6ae00df2569c1"],"race-052":["Boone Speedway - Oval",[-3193.6,-3481.6],"1db1d389:d2181c3f37b3643d"],"race-053":["Boone Speedway - Figure 8",[-3187.2,-3484.8],"1db1d389:f6e91b256883cd3b"],"race-042":["Hit 'N' Run VC - Rialto Run",[1427.2,1324.8],"b4c441aa:da4f7892"],"race-046":["Hit 'N' Run VC - The Tunnel",[681.6,-1836.8],"6fcc02f7:000f1bce"],"race-044":["Hit 'N' Run VC - Freeway Run",[-1318.4,-422.4],"19875667:2c20f3e9"],"race-043":["Hit 'N' Run VC - Airport Run",[-1315.2,-422.4],"a798728b:d98ecec6"],"race-039":["Hit 'N' Run VC - Little Cuba Run",[-633.6,1945.6],"7a5097fc:84e42572"],"race-030":["Gellhorn Raceway - Basic Loop",[-6732.8,2342.4],"998aaf1c:6cd1fe6e"],"race-029":["Gellhorn Raceway - Short Loop",[-6729.6,2345.6],"857486f0:e0e6e696"],"race-027":["Gellhorn Raceway - Long Loop",[-6726.4,2348.8],"6a5650b4:3b901beb"],"race-034":["Gellhorn Raceway - Short Loop CCW",[-6822.4,2236.8],"cfc91b9c:d77653bd"],"race-032":["Gellhorn Raceway - Full Loop CCW",[-6816,2246.4],"eb50d2ab:7a0c18ea"],"race-037":["Gellhorn Raceway - Intermediate Loop",[-6848,2211.2],"b3206247:d228c91a"],"race-035":["Gellhorn Raceway - Full Loop",[-6844.8,2214.4],"a2d1c1aa:8497adf9"],"race-021":["Thrillbilly Mud Club - Dirt Slam",[-4038.4,4694.4],"e19ad6f9:f9a64e09"],"race-020":["Thrillbilly Mud Club - Muck Scramble",[-4038.4,4697.6],"fd7c8ebc:2933ad1b"],"race-019":["Thrillbilly Mud Club - Hog Hustle",[-4038.4,4700.8],"2cc46d4b:16608775"],"race-018":["Thrillbilly Mud Club - Big Mud",[-4035.2,4704],"c5ef1fa2:ed3bb534"],"race-011":["Thrillbilly Mud Club - Skid Loop",[-3926.4,4995.2],"0e56e76a:63411b5d"],"race-004":["Animal Crackers - Red Canyon Run",[-5766.4,6601.6],"76ead056:40269e2d"],"race-005":["Animal Crackers - Farm Tour",[-5763.2,6601.6],"553e0d01:f1d3963f"],"race-003":["Animal Crackers - Strip Mine",[-3132.8,6995.2],"e8c6312b:43f75d30"],"race-002":["Animal Crackers - Mountainside",[-3126.4,7001.6],"a9118e7d:87f8c287"],"race-007":["Animal Crackers - Golf Tour",[-1443.2,6528],"e20aa69c:5425fbec"],"race-006":["Animal Crackers - Log Jam",[-1436.8,6528],"8eb4ffea:5f0711b2"],"race-048":["Animal Crackers - Wetlands Circuit",[-4700.8,-2460.8],"b560d7e6:4d136c41"],"race-049":["Animal Crackers - Landfill",[-4694.4,-2464],"aff8c279:29ffa7a0"],"race-016":["Ambrosia Raceway - Oval",[-2896,4828.8],"af734146:042f3891"],"race-017":["Ambrosia Raceway - Figure 8",[-2889.6,4825.6],"d72fc000:90bb8f51"],"race-045":["Hit 'N' Run VC - Shoreline",[-1321.6,-425.6],"4e240f35:1773e809"],"race-023":["Thrillbilly Mud Club - Trash Dash",[-4041.6,4691.2],"f3b0fb25:0853eb64"],"race-038":["Gellhorn Raceway - Basic Loop CCW",[-6851.2,2204.8],"e1ecbfe3:b4b70e3f"]};
const ordinaryRaceFallback={"race-042":"d88ca927","race-046":"45ed32eb","race-044":"ba1e9b50","race-043":"3cb1207f","race-039":"62fc6d09","race-030":"cd8a21a6","race-029":"bf54853b","race-027":"e2b74c00","race-034":"39ef7a77","race-032":"1759b54c","race-037":"40500734","race-035":"b9dffa52","race-021":"1545ad16","race-020":"7a88f79b","race-019":"4849131c","race-018":"3bc1fa0e","race-011":"e9bf7da0","race-004":"3a97b294","race-005":"520f3da1","race-003":"f2f6f630","race-002":"959544ac","race-007":"063f3aef","race-006":"a9710164","race-048":"2df90ee6","race-049":"dc4de70d","race-016":"ecd5c9f9","race-017":"fc237a04","race-045":"c85c8052","race-023":"ff7f818a"};
const ordinaryRaceKeys=new Set(ordinaryRaceRows.map(row=>'race:'+row.id));
const {hoopSupplementById,validHoopSupplement}=require('./hoop_supplement');
const {joaat32Hex} = require('./live_action_matcher');
const {scoopId} = require('./coordinate_feed');
const {rows:rangeProofRows}=require('./reviewed_shooting_range_links.json');
const {rows:droneProofRows}=require('./reviewed_drone_route_supplement.json');
const {rows:kentonProofRows}=require('./reviewed_kenton_links.json');
const kentonProof=new Map(kentonProofRows.map(r=>[r.id,r]));
const kentonDetails=require('./collection_details.json').kenton.items;
const {rows:flamingoMeteoriteRows}=require('./reviewed_flamingo_meteorite_links.json');
const flamingoMeteoriteProof=new Map(flamingoMeteoriteRows.map(r=>[r.id,r]));
const {rows:cardRows}=require('./reviewed_card_links.json');
const cardProof=new Map(cardRows.map(r=>[r.id,r]));
const {rows:watchSupplementRows}=require('./reviewed_watch_supplement.json');
const watchSupplementProof=new Map(watchSupplementRows.map(r=>[r.id,r]));
const {rows:bottleRows}=require('./reviewed_bottle_links.json');
const bottleProof=new Map(bottleRows.map(r=>[r.id,r]));
const {rows:stuntRows}=require('./reviewed_stunt_links.json');
const stuntProof=new Map(stuntRows.map(r=>[r.id,r]));
const aerialStuntHashes=new Set(stuntRows.filter(r=>r.category!=='stunt-jumps').flatMap(r=>r.hashes));
const isCardCategory=category=>typeof category==='string'&&category.startsWith('cardset:');
const physicalDetails=require('./collection_details.json');
const rangeProof=new Map(rangeProofRows.map(r=>[r.id,r]));
const droneProof=new Map(droneProofRows.map(r=>[r.id,r]));
const matchFields=(a,b,fields)=>fields.every(k=>JSON.stringify(a[k])===JSON.stringify(b[k]));
const scores = new Map(Array.from({length:100}, (_,n)=>[joaat32Hex('basketballhoop'+n),n]));
const categories = {
  collection: new Set(['reading','murals','playlists','book-swaps','street-art','tattoo-magazines',
    'style-magazines','sculptures','landmarks','curiosities','billboards','no-flusher','underwater','doubloons','watches','kenton','flamingos','meteorites']),
  stunt:new Set(['base-jumps','stunt-jumps','knife-flights','under-bridges']), meditation:new Set(['meditations']), hoop:new Set(['hoops']),
  raceTrial:new Set(['race-challenges','time-trials','races']), drone:new Set(['drone-races']), shootingRange:new Set(['shooting-ranges']), bottle:new Set(['bottles'])
};
const types = {collection:'collectibles',stunt:'stunts',meditation:'meditations',raceTrial:'raceTrials',drone:'droneTrials',shootingRange:'shootingRanges',bottle:'bottles',ordinaryRace:'ordinaryRaces'};
const natives = {collection:'b2c37e9607c2c225',stunt:'37fd10c1898043d5',meditation:'518c0b70ee4a192d',raceTrial:'37fd10c1898043d5'};
const families = new Map(rows.filter(r=>r.kind!=='drone'&&r.kind!=='shootingRange').flatMap(r=>r.hashes.map(h=>[h,r.kind])));
const singleMeditation=new Set(rows.filter(r=>r.kind==='meditation'&&r.status==='verified'&&r.hashes.length===1).map(r=>r.hashes[0]));
const droneIds=new Set(rows.filter(r=>r.kind==='drone'&&r.status==='verified').map(r=>r.id));
const rangeKeys=new Set(rows.filter(r=>r.kind==='shootingRange'&&r.status==='verified').map(r=>'range:'+r.id));
const tierNames=['beginner','intermediate','advanced','master'];
const rangeOwners=new Map([
  ...['3point','hook','loop'].map(n=>['griffin'+n+'range',tierNames.slice(0,3)]),
  ...['compound','maze','villa'].map(n=>['griffin'+n+'range',tierNames.slice(1)]),
  ...['alien','copsandrobbers','hunting','market','saloon','undead'].map(n=>['rodgers'+n+'range',tierNames]),
]);
function validRange(row,p){
  const expected=rangeOwners.get(row.owner), proof=rangeProof.get(row.id);
  return !!expected && !!proof && matchFields(row,proof,['nativeKey','owner','ownerHash','title','tiers','hashes','xyz']) && row.ownerHash===joaat32Hex(row.owner) &&
    row.rule==='owner-and-all-tiers-highestmedal-2-3-4-only' && row.join==='exact-native-key-fnv-title-and-tier-list' &&
    typeof row.nativeKey==='string' && scoopId(row.nativeKey)===p.id && row.title===p.name &&
    Array.isArray(row.tiers) && row.tiers.length===expected.length && expected.every(t=>row.tiers.includes(t)) &&
    row.hashes.length===row.tiers.length && row.tiers.every((t,i)=>joaat32Hex(t)===row.hashes[i]);
}
function validKenton(row,p){
  const proof=kentonProof.get(row.id), detail=kentonDetails[row.hashes[0]], pin=detail?.pins?.[0];
  return !!proof&&proof.status==='verified'&&row.status==='verified'&&row.kind==='collection'&&
    row.join==='explicit-collection-detail-hash-pin-and-native-save-index'&&row.rule==='unique-collectible-state-5-or-7'&&
    matchFields(row,proof,['nativeKey','hashes','xyz','title','scope','preExistingIdentity','identityEvidence','sourceAliases','coordinateDriftMeters'])&&
    p.gh===row.hashes[0]&&p.name===row.title&&(detail?.title||row.id)===row.title&&detail?.pins?.length===1&&
    pin[4]===row.id&&pin[0]===row.preExistingIdentity.detailPinId&&
    [pin[1],pin[2],pin[5]].every((v,i)=>Number.isFinite(v)&&Math.abs(v-row.xyz[i])<0.01);
}
function validFlamingoMeteorite(row,p){
  const proof=flamingoMeteoriteProof.get(row.id), group=row.category==='flamingos'?'flamingos':'rocks';
  const detail=physicalDetails[group].items[row.hashes[0]], pin=detail?.pins?.[0];
  const rule=row.category==='flamingos'?'unique-collectible-exact-state-5':'infinite-collectible-exact-state-5-positive-foundCount';
  return !!proof&&proof.status==='verified'&&row.status==='verified'&&row.kind==='collection'&&row.rule===rule&&
    row.category===proof.category&&matchFields(row,proof,['nativeKey','hashes','xyz','title','scope','preExistingIdentity','identityEvidence','sourceXYZ','coordinateDriftMeters','join'])&&
    p.gh===row.hashes[0]&&p.name===row.title&&(detail?.title||row.id)===row.title&&detail?.pins?.length===1&&
    pin[4]===row.id&&pin[0]===row.preExistingIdentity.detailPinId&&
    [pin[1],pin[2],pin[5]].every((v,i)=>Number.isFinite(v)&&Math.abs(v-row.xyz[i])<0.01)&&
    (row.category==='flamingos'||scoopId(row.nativeKey)===p.id);
}
function validWatchSupplement(row,p){
  const proof=watchSupplementProof.get(row.id);
  return !!proof&&proof.status==='verified'&&row.status==='verified'&&row.kind==='collection'&&
    row.category==='watches'&&row.scope==='title'&&row.rule==='unique-collectible-exact-state-5'&&
    row.join==='exact-native-key-fnv-and-watch-save-index'&&
    matchFields(row,proof,['nativeKey','hashes','xyz','title','scope','gameKey','sourceXYZ','coordinateDriftMeters','join'])&&
    p.gh===row.hashes[0]&&p.name===row.title&&typeof row.nativeKey==='string'&&scoopId(row.nativeKey)===p.id&&
    joaat32Hex(row.gameKey)===row.hashes[0];
}
function validCard(row,p){
  const proof=cardProof.get(row.id);
  return !!proof&&proof.status==='verified'&&row.status==='verified'&&row.kind==='collection'&&
    row.category===proof.category&&row.scope==='title'&&
    row.rule==='infinite-card-state-5-or-7-positive-foundCount-valid-turnedInCount'&&
    row.join==='exact-native-key-fnv-and-card-save-index'&&
    matchFields(row,proof,['nativeKey','sourceGroup','hashes','xyz','title','scope','cardVariant','sourceXYZ','coordinateDriftMeters','join'])&&
    p.gh===row.hashes[0]&&p.name===row.title&&typeof row.nativeKey==='string'&&scoopId(row.nativeKey)===p.id;
}
function validStunt(row,p){
  const proof=stuntProof.get(row.id);
  return !!proof&&proof.status==='verified'&&row.status==='verified'&&row.kind==='stunt'&&
    row.baseHash===joaat32Hex('completionstate')&&row.ownerHash===joaat32Hex('story000')&&
    row.rule===(row.category==='stunt-jumps'?'story000-completionstate-exactly-1-or-3':'story000-completionstate-exactly-1')&&
    row.join==='native-stunt-key-fnv-and-independent-save-qualifier'&&p.gh===row.hashes[0]&&p.name===row.title&&
    typeof row.nativeKey==='string'&&scoopId(row.nativeKey)===p.id&&matchFields(row,proof,['kind','category','nativeKey','hashes','title','xyz',
      'baseHash','ownerHash','rule','join','sourceGroup']);
}
function validBottle(row,p){
  const proof=bottleProof.get(row.id);
  return !!proof&&proof.status==='verified'&&row.status==='verified'&&row.kind==='bottle'&&
    row.category==='bottles'&&row.baseHash===joaat32Hex('found')&&row.ownerHash===joaat32Hex('story000')&&
    row.rule==='story000-found-bool-exact-true'&&row.join==='exact-note-model-object-key-and-native-marker'&&
    /^bottle_message_0[1-6]$/.test(row.nativeKey)&&p.name===row.title&&
    matchFields(row,proof,['nativeKey','model','objectKey','constructor','constructorChunk','scriptXYZ',
      'hashes','xyz','title','baseHash','ownerHash','rule','join']);
}
function validDrone(row,p){
  if(typeof row.venueKey!=='string' || row.ownerHash!==joaat32Hex(row.venueKey.replace(/^top_fun_/,'').replace(/_/g,'')) ||
    row.rule!=='owner-and-route-completionstate-exactly-1-or-3'|| !['routea','routeb','routec'].map(joaat32Hex).includes(row.hashes[0]) ||
    typeof row.routeTitle!=='string'||p.name.replace(/^Top Fun Drones - /i,'').trim().toLowerCase()!==row.routeTitle.trim().toLowerCase())return false;
  const proof=droneProof.get(row.id);
  return proof ? row.join==='venue-native-mission-and-unique-exact-par-time-gameplay'&&
    matchFields(row,proof,['nativeKey','ownerHash','hashes','routeTitle','venueKey','xyz','venueXYZ','observedTitle','sourceTitle','parTimeMs','level','parKey']) :
    row.join==='unique-route-title-and-native-venue-mission-key';
}
const saveKey=row=>row.kind==='drone'?row.id:row.kind==='shootingRange'?'range:'+row.id:row.kind==='ordinaryRace'?'race:'+row.id:null;


// Keep a raw stat, a discovery and a collectible with the same numeric key distinct.
function acceptsProgress(hash, item, source, fromSave) {
  if(ordinaryRaceKeys.has(hash)||item.category==='ordinaryRaces')return ordinaryRaceKeys.has(hash)&&fromSave&&item.category==='ordinaryRaces';
  if(rangeKeys.has(hash)||item.category==='shootingRanges')return rangeKeys.has(hash)&&fromSave&&item.category==='shootingRanges';
  if(droneIds.has(hash)||item.category==='droneTrials')return droneIds.has(hash)&&fromSave&&item.category==='droneTrials';
  const kind=families.get(hash);
  if(kind==='bottle'||item.category==='bottles')return kind==='bottle'&&item.category==='bottles'&&fromSave;
  if(kind==='stunt'&&!fromSave){
    // Historical sender only emitted a generic positive state. Aerial 3 has
    // no game-written evidence; its actual typed state must be explicit now.
    if(aerialStuntHashes.has(hash)&&item.completion_state!==1)return false;
    if(!aerialStuntHashes.has(hash)&&Object.hasOwn(item,'completion_state')&&
       item.completion_state!==1&&item.completion_state!==3)return false;
  }
  if(item.category==='stunts'&&kind!=='stunt')return false;
  if (!kind) return true;
  if (!types[kind] || item.category!==types[kind]) return false;
  if (fromSave) return true;
  // Without an explicit active loaded-slot ID, live meditation positives must
  // not be combined into a two-character site across sessions.
  if(kind==='meditation'&&!singleMeditation.has(hash))return false;
  if (source!=='runtime_hook' && !(kind==='collection' && source==='collectible_pickup')) return false;
  return !!natives[kind] && typeof item.native_id==='string' &&
    item.native_id.toLowerCase().replace(/^0x/,'')===natives[kind];
}

function bindReviewed(pins, data=rows) {
  const byId=new Map(), identities=new Map(), duplicate=new Set();
  for (const p of pins) {
    if(byId.has(p.id)) duplicate.add(p.id);
    byId.set(p.id,p);
  }
  for (const row of data) {
    if(identities.has(row.id)) duplicate.add(row.id);
    identities.set(row.id,row);
  }
  const claims=new Map();
  const identity=(r,h)=>['drone','shootingRange'].includes(r.kind)?r.ownerHash+':'+h:h;
  for(const row of data)if(row.status==='verified'&&Array.isArray(row.hashes))for(const h of row.hashes){
    const k=identity(row,h);if(!claims.has(k))claims.set(k,[]);claims.get(k).push(row);
  }
  const unique=(row,h)=>{const a=claims.get(identity(row,h))||[];return a.length===1||
    (row.kind==='collection'&&row.scope==='title'&&a.every(r=>r.scope==='title'&&r.kind===row.kind&&r.category===row.category));};
  const links=[], byHash=new Map(), bindings=Object.create(null), legacyBindings=Object.create(null), hoops=[];
  for(const [id,row] of identities) {
    const p=byId.get(id);
    if(!p) continue;
    // Reserve the identity even when a catalog update invalidates its old binding.
    bindings[id]='';
    legacyBindings[id]='';
    const {kind,category,hashes,xyz}=row;
    if(duplicate.has(id)||row.status!=='verified'||p.c!==category||!(categories[kind]?.has(category)||(kind==='collection'&&isCardCategory(category)))||
       !Array.isArray(xyz)||xyz.length!==3||![p.wx,p.wy,p.wz].every((v,i)=>
         Number.isFinite(v)&&Number.isFinite(xyz[i])&&Math.abs(v-xyz[i])<0.01)||
       !Array.isArray(hashes)||!hashes.length||hashes.length>(kind==='shootingRange'?4:kind==='meditation'?2:1)||
       new Set(hashes).size!==hashes.length||!hashes.every(h=>/^[a-f0-9]{8}$/.test(h)&&h!=='00000000'&&unique(row,h))||
       (kind==='drone'&&(!/^[a-f0-9]{8}$/.test(row.ownerHash)||!/^drone-race-\d{3}$/.test(id)||!validDrone(row,p)))||
       (kind==='shootingRange'&&!validRange(row,p))||
       (category==='kenton'&&!validKenton(row,p))||
       (['flamingos','meteorites'].includes(category)&&!validFlamingoMeteorite(row,p))||
       (isCardCategory(category)&&!validCard(row,p))||
       ((watchSupplementProof.has(id)||category==='watches'&&row.join==='exact-native-key-fnv-and-watch-save-index')&&!validWatchSupplement(row,p))||
       (kind==='bottle'&&!validBottle(row,p))||
       (kind==='stunt'&&category!=='base-jumps'&&!validStunt(row,p)))continue;
    // Only a validated explicit old physical correction or a reviewed
    // title/variant alias may inherit a pre-review hash-keyed manual record.
    if(kind==='collection')
      legacyBindings[id]=row.previousHash||(row.scope==='title'?p.gh||hashes[0]:'');
    if(kind==='hoop'){
      if(hoopSupplementById.has(id)&&!validHoopSupplement(row,p))continue;
      const n=scores.get(hashes[0]);
      if(n!==undefined)hoops.push({id,n,name:p.name,qualifier:hashes[0]});
      continue;
    }
    if(kind==='collection')bindings[id]=hashes[0];
    links.push(row);
    for (const h of (saveKey(row)?[saveKey(row)]:hashes)) {
      if(!byHash.has(h))byHash.set(h,[]);
      byHash.get(h).push(row);
    }
  }
  // Ordinary races are logical named routes, not surveyed GPS or 32-bit collectible hashes.
  // Reserve every reviewed ID even if the current data changes; do not infer a nearby route.
  if(data===rows){
    const titleCounts=new Map(), idCounts=new Map(), contentCounts=new Map();
    for(const p of pins)if(p.c==='races')titleCounts.set(p.name,(titleCounts.get(p.name)||0)+1);
    for(const row of ordinaryRaceRows){
      idCounts.set(row.id,(idCounts.get(row.id)||0)+1);
      const key=row.resultKey?'result:'+row.resultKey:'pool:'+row.pool+':'+row.contentId;contentCounts.set(key,(contentCounts.get(key)||0)+1);
      if(byId.has(row.id)) {bindings[row.id]='';legacyBindings[row.id]='';}
    }
    for(const row of ordinaryRaceRows){
      const p=byId.get(row.id);
      const frozen=ordinaryRaceIdentity[row.id];
      if(!frozen||frozen[0]!==row.title||JSON.stringify(frozen[1])!==JSON.stringify(row.legacyXY)||
         frozen[2]!==(row.resultKey?row.resultKey+':'+row.authoredCourseId:row.pool+':'+row.contentId))continue;
      const fallback=ordinaryRaceFallback[row.id];
      if(fallback ? (row.rule!=='exact-race-last-result-first'||row.fallbackStat?.base!=='2984a514'||row.fallbackStat?.qualifier!==fallback||row.fallbackStat?.owner!=='5b5eeffe'||row.fallbackStat?.type!=='u32') : !!row.fallbackStat)continue;
      if(!p||duplicate.has(row.id)||idCounts.get(row.id)!==1||titleCounts.get(row.title)!==1||
         contentCounts.get(row.resultKey?'result:'+row.resultKey:'pool:'+row.pool+':'+row.contentId)!==1||p.c!=='races'||p.name!==row.title||
         !/^race-\d{3}$/.test(row.id)|| row.status!=='verified'||row.category!=='races'||
         row.identityScope!=='race-title-series'||row.gpsVerified!==false||
         !(row.rule==='exact-race-content-first-and-cumulative-results'&&/^[a-f0-9]{8}$/.test(row.pool)&&/^[a-f0-9]{16}$/.test(row.contentId)&&!row.resultKey||
           (row.rule==='exact-race-last-result-first'||row.rule==='exact-race-positive-stat-and-time'&&row.id==='race-038'&&row.requiredStat?.base==='2984a514'&&row.requiredStat?.qualifier==='968b33a9'&&row.requiredStat?.owner==='5b5eeffe'&&row.requiredStat?.type==='u32')&&/^[a-f0-9]{8}$/.test(row.resultKey)&&/^[a-f0-9]{8}$/.test(row.authoredCourseId)&&!row.pool&&!row.contentId)||
         !Array.isArray(row.legacyXY)||row.legacyXY.length!==2||
         ![p.wx,p.wy].every((v,i)=>Number.isFinite(v)&&Number.isFinite(row.legacyXY[i])&&Math.abs(v-row.legacyXY[i])<0.01))continue;
      const link={...row,kind:'ordinaryRace',hashes:[]};
      links.push(link);
      byHash.set(saveKey(link),[link]);
    }
  }
  // An unreviewed physical lookalike or legacy duplicate cannot inherit exact
  // game progress merely by sharing a raw hash with a reviewed acquisition.
  const protectedHashes=new Set(rows.filter(r=>r.kind==='collection'&&r.status==='verified').flatMap(r=>r.hashes));
  for (const p of pins) {
    if (!Object.hasOwn(bindings,p.id)&&(isCardCategory(p.c)||p.c==='effigies'||protectedHashes.has(p.gh)||(p.c==='watches'&&p.gh==='567a773d'))) {
      bindings[p.id]='';
      legacyBindings[p.id]='';
    }
  }
  function complete(row, progress) {
    return (saveKey(row)?[saveKey(row)]:row.hashes).every(h=>{
      const item=progress.get(h);
      return item?.collected===true && item.category===types[row.kind] &&
        ((!saveKey(row)&&row.kind!=='bottle'&&(row.kind!=='meditation'||row.hashes.length===1))||item.source==='save_parser');
    });
  }
  function updates(progress,items) {
    const changes=Object.create(null);
    for(const entry of items)for(const row of byHash.get(entry.hash)||[])changes[row.id]=complete(row,progress);
    return changes;
  }
  function snapshot(progress,scored) {
    const found=links.filter(row=>complete(row,progress)).map(row=>row.id);
    for(const h of hoops)if(scored.has(h.n))found.push(h.id);
    return {bindings,legacyBindings,found};
  }
  return {links,hoops,bindings,legacyBindings,byHash,complete,updates,snapshot};
}

function hoopScoreIndex(message) {
  const normalized=v=>typeof v==='string' ? v.toLowerCase().replace(/^0x/,'').replace(/^0+(?=[0-9a-f]{8}$)/,'') : '';
  if (typeof message?.scored!=='boolean'||normalized(message.owner_hash)!==joaat32Hex('story000')||
      normalized(message.native_id)!=='518c0b70ee4a192d') return undefined;
  return scores.get(normalized(message.qualifier));
}
module.exports={bindReviewed,acceptsProgress,hoopScoreIndex,isReviewedRangeKey:hash=>rangeKeys.has(hash),isReviewedOrdinaryRaceKey:hash=>ordinaryRaceKeys.has(hash),isReviewedHash:hash=>families.has(hash)||droneIds.has(hash)||rangeKeys.has(hash)||ordinaryRaceKeys.has(hash)};
