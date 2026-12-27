'use strict';
// Deliberately validate the actual Lite pin catalogue against the reviewed
// physical identity table; a stale position or an ambiguous ID remains manual.
const {rows}=require('../server/reviewed_completion_links.json');
const {rows:ordinaryRaces,requiredUnlocks}=require('../server/reviewed_race_pool_links.json');
const lastRaceDescriptor=require('../server/reviewed_race_last_result_links.json');
const {rows:ordinaryLastRaces,requiredFirstPlace}=lastRaceDescriptor;
const statRaceDescriptor=require('../server/reviewed_race_stat_links.json');
const {rows:ordinaryStatRaces}=statRaceDescriptor;
const basicStat={base:'2984a514',qualifier:'968b33a9',owner:'5b5eeffe',type:'u32'};
// Independent code-pinned identities: a changed/reordered source descriptor
// or stale pins.json cannot silently switch two route content IDs.
const ordinaryAnchors=new Map([
  ['race-055',['Gellhorn Raceway - Rallycross Loop','bfaffcf7','f7949ba031801858',-6703.9,2337.6]],
  ['race-033',['Gellhorn Raceway - Long Loop CCW','1f34d7c2','b4c5250b56b188b5',-6819.2,2240]],
  ['race-040',["Hit 'N' Run VC - Mural Tour",'84f50707','073db72cc4be67cf',-627.2,1942.4]],
  ['race-041',["Hit 'N' Run VC - Beach Blast",'84f50707','51ea731d0b863717',1430.4,1324.8]],
  ['race-047',["Hit 'N' Run VC - Port Cruise",'84f50707','217d11ce3ac927da',681.6,-1840]],
  ["race-028",["Gellhorn Raceway - Intermediate Loop CCW","bfaffcf7","fbd7277e06c18012",-6729.6,2348.8]],
  ["race-012",["Thrillbilly Mud Club - Figure 8 Blitz","9ec1083f","f43f3021e0dbc8bf",-3923.2,4995.2]],
  ["race-022",["Thrillbilly Mud Club - Sludge Rush","9ec1083f","42c6ae00df2569c1",-4041.6,4694.4]],
  ["race-052",["Boone Speedway - Oval","1db1d389","d2181c3f37b3643d",-3193.6,-3481.6]],
  ["race-053",["Boone Speedway - Figure 8","1db1d389","f6e91b256883cd3b",-3187.2,-3484.8]]
]);
const ordinaryLastAnchors=new Map([
  ["race-042",["Hit 'N' Run VC - Rialto Run","b4c441aa","da4f7892",1427.2,1324.8]],
  ["race-046",["Hit 'N' Run VC - The Tunnel","6fcc02f7","000f1bce",681.6,-1836.8]],
  ["race-044",["Hit 'N' Run VC - Freeway Run","19875667","2c20f3e9",-1318.4,-422.4]],
  ["race-043",["Hit 'N' Run VC - Airport Run","a798728b","d98ecec6",-1315.2,-422.4]],
  ["race-039",["Hit 'N' Run VC - Little Cuba Run","7a5097fc","84e42572",-633.6,1945.6]],
  ["race-030",["Gellhorn Raceway - Basic Loop","998aaf1c","6cd1fe6e",-6732.8,2342.4]],
  ["race-029",["Gellhorn Raceway - Short Loop","857486f0","e0e6e696",-6729.6,2345.6]],
  ["race-027",["Gellhorn Raceway - Long Loop","6a5650b4","3b901beb",-6726.4,2348.8]],
  ["race-034",["Gellhorn Raceway - Short Loop CCW","cfc91b9c","d77653bd",-6822.4,2236.8]],
  ["race-032",["Gellhorn Raceway - Full Loop CCW","eb50d2ab","7a0c18ea",-6816,2246.4]],
  ["race-037",["Gellhorn Raceway - Intermediate Loop","b3206247","d228c91a",-6848,2211.2]],
  ["race-035",["Gellhorn Raceway - Full Loop","a2d1c1aa","8497adf9",-6844.8,2214.4]],
  ["race-021",["Thrillbilly Mud Club - Dirt Slam","e19ad6f9","f9a64e09",-4038.4,4694.4]],
  ["race-020",["Thrillbilly Mud Club - Muck Scramble","fd7c8ebc","2933ad1b",-4038.4,4697.6]],
  ["race-019",["Thrillbilly Mud Club - Hog Hustle","2cc46d4b","16608775",-4038.4,4700.8]],
  ["race-018",["Thrillbilly Mud Club - Big Mud","c5ef1fa2","ed3bb534",-4035.2,4704]],
  ["race-011",["Thrillbilly Mud Club - Skid Loop","0e56e76a","63411b5d",-3926.4,4995.2]],
  ["race-004",["Animal Crackers - Red Canyon Run","76ead056","40269e2d",-5766.4,6601.6]],
  ["race-005",["Animal Crackers - Farm Tour","553e0d01","f1d3963f",-5763.2,6601.6]],
  ["race-003",["Animal Crackers - Strip Mine","e8c6312b","43f75d30",-3132.8,6995.2]],
  ["race-002",["Animal Crackers - Mountainside","a9118e7d","87f8c287",-3126.4,7001.6]],
  ["race-007",["Animal Crackers - Golf Tour","e20aa69c","5425fbec",-1443.2,6528]],
  ["race-006",["Animal Crackers - Log Jam","8eb4ffea","5f0711b2",-1436.8,6528]],
  ["race-048",["Animal Crackers - Wetlands Circuit","b560d7e6","4d136c41",-4700.8,-2460.8]],
  ["race-049",["Animal Crackers - Landfill","aff8c279","29ffa7a0",-4694.4,-2464]],
  ["race-016",["Ambrosia Raceway - Oval","af734146","042f3891",-2896,4828.8]],
  ["race-017",["Ambrosia Raceway - Figure 8","d72fc000","90bb8f51",-2889.6,4825.6]],
  ["race-045",["Hit 'N' Run VC - Shoreline","4e240f35","1773e809",-1321.6,-425.6]],
  ["race-023",["Thrillbilly Mud Club - Trash Dash","f3b0fb25","0853eb64",-4041.6,4691.2]]
]);
const ordinaryFallbackAnchors=new Map([
  ["race-042","d88ca927"],
  ["race-046","45ed32eb"],
  ["race-045","c85c8052"],
  ["race-044","ba1e9b50"],
  ["race-043","3cb1207f"],
  ["race-039","62fc6d09"],
  ["race-030","cd8a21a6"],
  ["race-029","bf54853b"],
  ["race-027","e2b74c00"],
  ["race-034","39ef7a77"],
  ["race-032","1759b54c"],
  ["race-037","40500734"],
  ["race-035","b9dffa52"],
  ["race-023","ff7f818a"],
  ["race-021","1545ad16"],
  ["race-020","7a88f79b"],
  ["race-019","4849131c"],
  ["race-018","3bc1fa0e"],
  ["race-011","e9bf7da0"],
  ["race-004","3a97b294"],
  ["race-005","520f3da1"],
  ["race-003","f2f6f630"],
  ["race-002","959544ac"],
  ["race-007","063f3aef"],
  ["race-006","a9710164"],
  ["race-048","2df90ee6"],
  ["race-049","dc4de70d"],
  ["race-016","ecd5c9f9"],
  ["race-017","fc237a04"]
]);
const ordinaryLastById=new Map(ordinaryLastRaces.map(r=>[r.id,r]));
const ordinaryById=new Map(ordinaryRaces.map(r=>[r.id,r]));
const {hoopSupplementById,validHoopSupplement}=require('../server/hoop_supplement');
const {rows:rangeRows}=require('../server/reviewed_shooting_range_links.json');
const {rows:kentonRows}=require('../server/reviewed_kenton_links.json');
const {rows:flamingoMeteoriteRows}=require('../server/reviewed_flamingo_meteorite_links.json');
const {rows:cardRows}=require('../server/reviewed_card_links.json');
const {rows:bottleRows}=require('../server/reviewed_bottle_links.json');
const collectionDetails=require('../server/collection_details.json');
const {rows:watchRows}=require('../server/reviewed_watch_supplement.json');
const {rows:stuntRows}=require('../server/reviewed_stunt_links.json');
const strictFamilyRows=[...kentonRows,...flamingoMeteoriteRows,...cardRows,...bottleRows,...watchRows,...stuntRows];
const {rows:droneSupplement,observed:droneObserved}=require('../server/reviewed_drone_route_supplement.json');
const {isDeepStrictEqual}=require('node:util');
const {joaat32Hex}=require('../server/live_action_matcher');
const {scoopId}=require('../server/coordinate_feed');
const precision=require('../server/place_precision.json');
const categories={
  collection:new Set(['reading','murals','playlists','book-swaps','street-art','tattoo-magazines','style-magazines','sculptures','landmarks','curiosities','billboards','no-flusher','underwater','doubloons','watches','kenton','flamingos','meteorites']),
  stunt:new Set(['base-jumps','stunt-jumps','under-bridges','knife-flights']), meditation:new Set(['meditations']), hoop:new Set(['hoops']),
  raceTrial:new Set(['races']), drone:new Set(['drone-races']), shootingRange:new Set(['shooting-ranges']), bottle:new Set(['bottles'])
};
const hash=h=>typeof h==='string'&&/^[0-9a-f]{8}$/.test(h)&&h!=='00000000';
const hoopKeys=new Set(Array.from({length:100},(_,i)=>joaat32Hex('basketballhoop'+i)));
const routeLevels=['routea','routeb','routec'].map(joaat32Hex);
const routes=new Set(routeLevels);
const droneById=new Map(droneSupplement.map(r=>[r.id,r]));
const droneJoin='venue-native-mission-and-unique-exact-par-time-gameplay';
const rangeById=new Map(rangeRows.map(r=>[r.id,r]));
const strictFamilyById=new Map(strictFamilyRows.map(r=>[r.id,r]));
const strictCategories=new Set(['kenton','flamingos','meteorites','stunt-jumps','under-bridges','knife-flights']);
const watchIds=new Set(watchRows.map(r=>r.id));
const stuntIds=new Set(stuntRows.map(r=>r.id));
const isCardCategory=c=>typeof c==='string'&&c.startsWith('cardset:');
const validCard=(r,p,gh)=>isDeepStrictEqual(strictFamilyById.get(r.id),r)&&
  gh===r.hashes[0]&&p.name===r.title&&typeof r.nativeKey==='string'&&scoopId(r.nativeKey)===r.id&&
  r.scope==='title'&&r.coordinateDriftMeters!==null&&r.coordinateDriftMeters<.01&&
  r.rule==='infinite-card-state-5-or-7-positive-foundCount-valid-turnedInCount'&&
  r.join==='exact-native-key-fnv-and-card-save-index';
const validBottle=(r,p)=>isDeepStrictEqual(strictFamilyById.get(r.id),r)&&r.title===p.name&&
  r.ownerHash==='5b5eeffe'&&r.baseHash==='66593d26'&&r.rule==='story000-found-bool-exact-true'&&
  r.join==='exact-note-model-object-key-and-native-marker';
function validStrictFamily(r,p,originalHash){
  const h=r.hashes[0],ref=strictFamilyById.get(r.id),previous=r.preExistingIdentity;
  const group=r.category==='meteorites'?'rocks':r.category,detail=collectionDetails[group]?.items?.[h];
  if(!ref||!isDeepStrictEqual(ref,r)||!previous||!detail||!Array.isArray(detail.pins)||
     originalHash!==h||r.title!==p.name||(detail.title||r.id)!==r.title||r.scope!=='unique'||r.coordinateDriftMeters===null||
     r.coordinateDriftMeters>1)return false;
  const matches=detail.pins.filter(x=>x[4]===r.id);
  if(matches.length!==1)return false;
  const [detailPinId,wx,wy,,stableMapId,wz]=matches[0];
  if(!isDeepStrictEqual([wx,wy,wz],r.xyz)||
     !isDeepStrictEqual(previous,{group,hash:h,detailPinId,stableMapId,image:detail.image||null}))return false;
  if(r.category==='kenton')return detail.title===r.title&&detail.pins.length===1&&
    r.rule==='unique-collectible-state-5-or-7'&&r.join==='explicit-collection-detail-hash-pin-and-native-save-index'&&
    r.sourceAliases.filter(a=>a.distanceMeters<=1).length===1;
  if(r.category==='flamingos')return r.rule==='unique-collectible-exact-state-5'&&
    r.join==='explicit-collection-detail-hash-pin-and-native-save-index';
  if(r.category==='meteorites')return h!=='bb37d528'&&r.rule==='infinite-collectible-exact-state-5-positive-foundCount'&&
    r.join==='exact-native-key-fnv-and-precision-save-index'&&scoopId(r.nativeKey)===r.id&&
    isDeepStrictEqual(precision.places.meteorites[r.id],r.sourceXYZ);
  return false;
}
const tiers=new Set(['beginner','intermediate','advanced','master']);
function reviewedCatalog(pins,data=rows,raceData=ordinaryRaces,lastData=ordinaryLastRaces,statData=ordinaryStatRaces){
  const byId=new Map(), byRow=new Map(), duplicate=new Set(), strictOriginal=new Map();
  for(const p of pins){
    if(byId.has(p.id))duplicate.add(p.id);
    byId.set(p.id,p);
    if(p.c==='shooting-ranges')p.gh='';
    if(strictCategories.has(p.c)||isCardCategory(p.c)||p.c==='bottles'||watchIds.has(p.id)){strictOriginal.set(p.id,p.gh);p.gh='';}
  }
  for(const r of data){if(byRow.has(r.id))duplicate.add(r.id);byRow.set(r.id,r);}
  const reserved=[],links=[],claims=new Map();
  for(const [id,r] of byRow){
    const p=byId.get(id);
    if(!p)continue;
    reserved.push(id);
    // Erase stale generic bindings even for manual/candidate records.
    p.gh='';
    const {kind,category,hashes,xyz,ownerHash}=r;
    if(duplicate.has(id)||r.status!=='verified'||p.c!==category||!(categories[kind]?.has(category)||(kind==='collection'&&isCardCategory(category)))||
       !Array.isArray(xyz)||xyz.length!==3||![p.wx,p.wy,p.wz].every((v,i)=>Number.isFinite(v)&&Number.isFinite(xyz[i])&&Math.abs(v-xyz[i])<0.01)||
       !Array.isArray(hashes)||!hashes.length||hashes.length>(kind==='shootingRange'?4:kind==='meditation'?2:1)||new Set(hashes).size!==hashes.length||!hashes.every(hash))continue;
    if(kind==='hoop'&&(!hoopKeys.has(hashes[0])||(hoopSupplementById.has(id)&&!validHoopSupplement(r,p))))continue;
    if(kind==='drone'){
      const title=p.name.replace(/^Top Fun Drones - /i,'').trim().toLowerCase();
      if(!hash(ownerHash)||!routes.has(hashes[0])||r.rule!=='owner-and-route-completionstate-exactly-1-or-3'||
         typeof r.venueKey!=='string'||ownerHash!==joaat32Hex(r.venueKey.replace(/^top_fun_/,'').replace(/_/g,''))||
         typeof r.routeTitle!=='string'||title!==r.routeTitle.trim().toLowerCase())continue;
      const ref=droneById.get(id);
      // The exact independent venue/mission/par audit supersedes the former
      // localization-title join for these eight IDs (including swapped Draper).
      // Never permit a stale row for a supplemented ID to fall back to the old join.
      if(ref){
        const observations=droneObserved[r.venueKey]||[];
        if(r.join!==droneJoin||!isDeepStrictEqual(ref,r)||!Number.isInteger(r.level)||
           routeLevels[r.level-1]!==hashes[0]||typeof r.nativeKey!=='string'||
           !/^native_race_[0-9]+$/.test(r.nativeKey)||r.parKey!=='drone_par_'+r.nativeKey.slice('native_race_'.length)||
           !Number.isInteger(r.parTimeMs)||r.parTimeMs<=0||
           observations.filter(([name,time])=>name===r.observedTitle&&time===r.parTimeMs).length!==1||
           observations.filter(([,time])=>time===r.parTimeMs).length!==1)continue;
      }else if(r.join!=='unique-route-title-and-native-venue-mission-key')continue;
    }else if(isCardCategory(category)){
      if(!validCard(r,p,strictOriginal.get(id)))continue;
    }else if(kind==='bottle'){
      if(!validBottle(r,p))continue;
    }else if(watchIds.has(id)){
      if(!isDeepStrictEqual(strictFamilyById.get(id),r)||r.title!==p.name||strictOriginal.get(id)!==hashes[0]||
         typeof r.nativeKey!=='string'||scoopId(r.nativeKey)!==id||r.scope!=='title'||r.coordinateDriftMeters>1||
         r.rule!=='unique-collectible-exact-state-5'||r.join!=='exact-native-key-fnv-and-watch-save-index')continue;
    }else if(stuntIds.has(id)){
      if(!isDeepStrictEqual(strictFamilyById.get(id),r)||r.title!==p.name||strictOriginal.get(id)!==hashes[0]||
         typeof r.nativeKey!=='string'||scoopId(r.nativeKey)!==id||r.ownerHash!=='5b5eeffe'||r.baseHash!=='9164bfef'||
         r.rule!==(category==='stunt-jumps'?'story000-completionstate-exactly-1-or-3':'story000-completionstate-exactly-1'))continue;
    }else if(strictCategories.has(category)){
      // Exact historic hash-keyed collection-detail entry and independent
      // native save-index identity. Distances only corroborate that already
      // proven identity and must not be used to assign an unknown hash.
      if(!validStrictFamily(r,p,strictOriginal.get(id)))continue;
    }else if(kind==='shootingRange'){
      const ref=rangeById.get(id);
      if(!ref||r.nativeKey!==ref.nativeKey||scoopId(r.nativeKey)!==id||
         r.owner!==ref.owner||!hash(ownerHash)||ownerHash!==joaat32Hex(r.owner)||ownerHash!==ref.ownerHash||
         r.title!==ref.title||p.name!==ref.title||
         ![3,4].includes(hashes.length)||hashes.length!==ref.hashes.length||
         !Array.isArray(r.tiers)||r.tiers.length!==hashes.length||r.tiers.some((tier,i)=>
           !tiers.has(tier)||joaat32Hex(tier)!==hashes[i]||tier!==ref.tiers[i]||hashes[i]!==ref.hashes[i])||
         r.rule!=='owner-and-all-tiers-highestmedal-2-3-4-only'||r.join!=='exact-native-key-fnv-title-and-tier-list')continue;
    }else{
      if(typeof r.nativeKey!=='string')continue;
      const place=scoopId(r.nativeKey);
      if(id!==place&&(precision.links[id]?.[0]!==category||precision.links[id]?.[1]!==place))continue;
    }
    const link={id,kind,category,xyz,hashes,...(r.scope==='title'?{scope:'title'}:{}),...(['drone','shootingRange'].includes(kind)?{owner:ownerHash}:{})};
    links.push(link);
    if(kind==='collection')p.gh=hashes[0]; // metadata only; runtime excludes reserved pins from generic maps
    for(const q of hashes){
      const k=kind+':'+(ownerHash||'')+':'+q;
      const group=claims.get(k)||[]; group.push(link);claims.set(k,group);
    }
  }
  // The full categories are reserved even if stale descriptors omit rows.
  // No generic fallback may mark candidate-only or unknown identities.
  for(const id of strictOriginal.keys())if(!reserved.includes(id))reserved.push(id);
  // These are logical routes, not collectible hashes or surveyed GPS fixes.
  const ordinarySeen=new Map();
  for(const r of raceData) ordinarySeen.set(r.id,(ordinarySeen.get(r.id)||0)+1);
  for(const [id,anchor] of ordinaryAnchors){
    const ref=ordinaryById.get(id);
    const pin=byId.get(id);
    if(!pin)continue;
    if(!reserved.includes(id))reserved.push(id);
    pin.gh='';
    const r=raceData.find(x=>x.id===id);
    if(!r||duplicate.has(id)||ordinarySeen.get(id)!==1||!isDeepStrictEqual(ref,r)||
       !isDeepStrictEqual([r.title,r.pool,r.contentId,...(r.legacyXY||[])],anchor)||r.status!=='verified'||
       r.category!=='races'||r.gpsVerified!==false||r.title!==pin.name||pin.c!=='races'||
       r.rule!=='exact-race-content-first-and-cumulative-results'||r.identityScope!=='race-title-series'||
       !r.legacyXY.every((v,i)=>Number.isFinite(v)&&Math.abs(v-[pin.wx,pin.wy][i])<.01)||
       !hash(r.pool)||!/^[a-f0-9]{16}$/.test(r.contentId)||r.contentId==='0000000000000000'||
       !isDeepStrictEqual(requiredUnlocks,['5bf7f75e','afe8c284','7437b693','6d65fff1'])||
       (id==='race-033'&&!isDeepStrictEqual(r.requiredStat,{base:'2984a514',qualifier:'aad55c3d',owner:'5b5eeffe',type:'u32'}))||
       (id!=='race-033'&&r.requiredStat!==undefined))continue;
    links.push({id,kind:'ordinaryRace',category:'races',legacyXY:r.legacyXY,pool:r.pool,contentId:r.contentId,...(r.requiredStat?{requiredStat:r.requiredStat}:{})});
  }
  const lastSeen=new Map();
  for(const r of lastData)lastSeen.set(r.id,(lastSeen.get(r.id)||0)+1);
  for(const [id,anchor] of ordinaryLastAnchors){
    const pin=byId.get(id);
    if(!pin)continue;
    if(!reserved.includes(id))reserved.push(id);
    pin.gh='';
    const r=lastData.find(x=>x.id===id);
    const qualifier=ordinaryFallbackAnchors.get(id);
    if(!r||duplicate.has(id)||lastSeen.get(id)!==1||ordinarySeen.has(id)||
       !isDeepStrictEqual(ordinaryLastById.get(id),r)||
       !isDeepStrictEqual([r.title,r.resultKey,r.authoredCourseId,...(r.legacyXY||[])],anchor)||r.status!=='verified'||
       r.category!=='races'||r.gpsVerified!==false||r.title!==pin.name||pin.c!=='races'||
       r.rule!=='exact-race-last-result-first'||r.identityScope!=='race-title-series'||
       !r.legacyXY.every((v,i)=>Number.isFinite(v)&&Math.abs(v-[pin.wx,pin.wy][i])<.01)||
       !hash(r.resultKey)||!hash(r.authoredCourseId)||requiredFirstPlace!=='6d65fff1'||
       lastRaceDescriptor.version!==1||lastRaceDescriptor.section!=='c5c89169'||lastRaceDescriptor.wrapper!=='45a134ec'||
       lastRaceDescriptor.list!=='0924889d'||lastRaceDescriptor.typedKey!=='6098a50e'||lastRaceDescriptor.typedValue!=='f4e53011'||
       !isDeepStrictEqual(lastRaceDescriptor.fallbackResultEnums,['6d65fff1','7437b693','afe8c284','5bf7f75e','d56f86b2'])||
       !hash(qualifier)||!isDeepStrictEqual(r.fallbackStat,{base:'2984a514',qualifier,owner:'5b5eeffe',type:'u32'})||
       r.fallbackSwitchCase?.courseId!==(id==='race-045'?'a1b63459':r.authoredCourseId)||r.fallbackSwitchCase?.qualifier!==qualifier||
       r.pool!==undefined||r.contentId!==undefined||r.requiredStat!==undefined)continue;
    links.push({id,kind:'ordinaryRace',category:'races',legacyXY:r.legacyXY,resultKey:r.resultKey,fallbackStat:r.fallbackStat});
  }
  // Basic Loop CCW stores a time, not a result placement. A typed unique
  // positive win statistic and exact positive time are required in one save.
  const basic=byId.get('race-038');
  if(basic){
    const id=basic.id;
    if(!reserved.includes(id))reserved.push(id);
    basic.gh='';
    const r=statData[0];
    if(statData.length===1&&r&&r.id===id&&!duplicate.has(id)&&!ordinarySeen.has(id)&&!lastSeen.has(id)&&
       isDeepStrictEqual(ordinaryStatRaces,r?[r]:[])&&
       isDeepStrictEqual([r.title,r.resultKey,r.authoredCourseId,...(r.legacyXY||[])],
           ['Gellhorn Raceway - Basic Loop CCW','e1ecbfe3','b4b70e3f',-6851.2,2204.8])&&
       r.category==='races'&&r.status==='verified'&&r.gpsVerified===false&&r.title===basic.name&&basic.c==='races'&&
       r.identityScope==='race-title-series'&&r.rule==='exact-race-positive-stat-and-time'&&
       r.legacyXY.every((v,i)=>Number.isFinite(v)&&Math.abs(v-[basic.wx,basic.wy][i])<.01)&&
       isDeepStrictEqual(r.requiredStat,basicStat)&&r.pool===undefined&&r.contentId===undefined&&
       statRaceDescriptor.version===1&&statRaceDescriptor.section==='c5c89169'&&statRaceDescriptor.wrapper==='45a134ec'&&
       statRaceDescriptor.list==='0924889d'&&statRaceDescriptor.typedKey==='6098a50e'&&statRaceDescriptor.typedValue==='f4e53011')
      links.push({id,kind:'ordinaryRace',category:'races',legacyXY:r.legacyXY,resultKey:r.resultKey,requiredStat:r.requiredStat});
  }
  const conflicts=new Set([...claims.values()].filter(g=>g.length>1&&
    !(g.every(r=>r.kind==='collection'&&r.scope==='title'&&r.category===g[0].category)))
    .flat().map(r=>r.id));
  for(const id of conflicts)byId.get(id).gh='';
  return {reserved,links:links.filter(r=>!conflicts.has(r.id))};
}
module.exports={reviewedCatalog};
