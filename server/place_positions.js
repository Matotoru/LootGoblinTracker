'use strict';

// Reviewed CMapData placements: category, original XY, world XYZ, model64, archetype.
const placements = require('./world_placements.json');
const precision = require('./place_precision.json');
const manualPositions = require('./reviewed_manual_positions.json');

// Independent world/scene anchors only; these rows never establish completion.
function descriptorMatches(pin,row) {
  return !!pin && !!row && pin.subcat===row.category && pin.name===row.title &&
    pin.desc===row.description && Math.hypot(pin.wx-row.original[0],pin.wy-row.original[1])<0.01;
}
function reviewedManualAnchor(id,category,title) {
  const row=manualPositions.positions[id];
  return row && row.category===category && row.title===title ? row.xyz : undefined;
}
function isManualLocationId(id) { return Object.hasOwn(manualPositions.positions,id); }
function isReviewedSourceDuplicateId(id) { return Object.hasOwn(manualPositions.sourceDuplicates,id); }
function reviewedSourceDuplicate(pin,coordinates) {
  const row=manualPositions.sourceDuplicates[pin?.id];
  if (!descriptorMatches(pin,row)) return undefined;
  const targets=row.category==='yellow-loot-boxes' ? coordinates?.additional :
    row.category==='easter-eggs' ? coordinates?.extraEggs : undefined;
  const xyz=targets?.[row.targetId];
  return Array.isArray(xyz) && xyz.length===3 && xyz.every((v,i)=>v===row.xyz[i]) ? row.targetId : undefined;
}

// Reviewed exceptions beyond the rounding tolerance. The watch and Wyman
// part are inside Scoop containers 5uazsh and 1hmtzy7 respectively.
const millportWatch = [-946.433,7149.676,16.504];
const reynoldsPart = [-7754.923,3185.635,1.188];

// The bathroom fix is a measured interaction position, not an object height.
// Keep the original card available in bundles older than the Open map entry.
const bathroom = {
  id:'hidden-package-451', name:'Cash (toilet tank)', subcat:'hidden-packages',
  section:'COLLECTIBLES', catName:'Hidden packages', desc:'Open the toilet tank in the bathroom.',
  region:'', screenshotUrl:'https://raw.githubusercontent.com/fbritoferreira/gta6/main/public/screenshots/gta6-hidden-package-451.webp',
  wx:-1262.2042, wy:16.8273, wz:2.5292,
};

function precisePlaces(places) {
  if (!places?.pts) return places;
  const pts = {...places.pts};
  for (const [cat,bucket] of Object.entries(pts)) {
    const table = precision.places[cat];
    if (!table || !Array.isArray(bucket?.id) || !Array.isArray(bucket.p)) continue;
    const p = bucket.p.slice();
    bucket.id.forEach((id,i)=>{
      if (cat==='watches' && id==='har1no' && p[3*i]===-918 && p[3*i+1]===7115 && p[3*i+2]===10) {
        p.splice(3*i,3,...millportWatch);
        return;
      }
      const xyz = table[id];
      if (!Array.isArray(xyz) || !xyz.every((v,j)=>Number.isFinite(p[3*i+j]) && Math.abs(p[3*i+j]-v)<=0.501)) return;
      for (let j=0;j<3;j++) p[3*i+j]=xyz[j];
    });
    pts[cat]={...bucket,p};
  }
  return {...places,pts};
}

// GTAVIMap native-messages-in-bottles. Open map numbering differs from
// the game sequence. Match each reviewed original location explicitly.
const bottles = {
  'message-bottle-001': [-3747.2,-5865.6,-3739.716,-5873.161,1.201],
  'message-bottle-002': [-3142.4,-5961.6,-3141.052,-5948.25,0.418],
  'message-bottle-003': [-2867.2,-5635.2,-2869.355,-5641.655,2.234],
  'message-bottle-004': [-2835.2,-5472,-2839.948,-5462.921,0.263],
  'message-bottle-005': [-2537.6,-5100.8,-2547.746,-5092.007,0.623],
  'message-bottle-006': [-1974.4,-4659.2,-1976.985,-4652.972,1.929],
};

// Upstream removed these files. Only use the original photo for its original point.
const archivedPhotos = new Map([
  ['treasure-062', [869,5475,'75f3d97186e68e5213e32cbb45eff78b117a110c']],
  ['meteorite-311', [845,5512,'7e40c396017e826d903c42545771f74de8294ebf']],
]);
// Normalize cached and newly downloaded rows with identical rules.
function discoveryCategory(pin) {
  if (pin?.subcat !== 'new-discoveries') return pin;
  if (pin.catName === 'Cafe Takeout') return {...pin,previousCategory:'collectibles',subcat:'cafes',section:'FOOD & DRINK',catName:'Cafes & takeout'};
  if (pin.catName === 'Animal Spawn' || pin.catName === 'Target deck')
    return {...pin,previousCategory:'collectibles',subcat:'hunting',section:'ACTIVITIES'};
  return pin;
}

function linkedPosition(link) {
  if (!Array.isArray(link)) return;
  const [category,id]=link;
  return precision.places[category]?.[id] ||
    (category==='encounters' ? precision.nativeEncounters?.[id] : undefined);
}

function preciseExtra(pin) {
  pin = discoveryCategory(pin);
  if (!pin) return pin;
  const {id,subcat,wx,wy} = pin;
  const photo = archivedPhotos.get(id);
  if (photo && wx===photo[0] && wy===photo[1] &&
      pin.screenshotUrl==='https://raw.githubusercontent.com/fbritoferreira/gta6/main/public/screenshots/gta6-'+id+'.webp') {
    pin = {...pin,screenshotUrl:pin.screenshotUrl.replace('/main/', '/'+photo[2]+'/')};
  }
  if (id==='wyman-car-013' && subcat==='wyman' && wx===-7752.9 && wy===3167.4) {
    const [wx,wy,wz] = reynoldsPart;
    return {...pin,wx,wy,wz};
  }
  const manual = manualPositions.positions[id];
  if (descriptorMatches(pin,manual)) return {...pin,wx:manual.xyz[0],wy:manual.xyz[1],wz:manual.xyz[2],manualLocationOnly:true};
  const placement = placements[id];
  if (Array.isArray(placement) && placement[0] === subcat &&
      Math.hypot(wx-placement[1],wy-placement[2]) < 0.01) {
    return {...pin,wx:placement[3],wy:placement[4],wz:placement[5]};
  }
  const bottle = bottles[id];
  if (subcat==='bottles' && Array.isArray(bottle) && wx===bottle[0] && wy===bottle[1]) {
    return {...pin,wx:bottle[2],wy:bottle[3],wz:bottle[4]};
  }
  if (id===bathroom.id && subcat===bathroom.subcat &&
      (Math.hypot(wx+1260,wy-30)<0.1 || (wx===bathroom.wx && wy===bathroom.wy))) {
    return {...pin,wx:bathroom.wx,wy:bathroom.wy,wz:bathroom.wz};
  }
  const link = precision.links[id];
  if (!Array.isArray(link) || subcat!==link[0] || !pin.replacesPlaces) return pin;
  const [,,x,y,title] = link;
  if (title && title !== pin.name) return pin;
  // A changed upstream position needs fresh review. Never snap by distance at runtime.
  if (!(Math.hypot(wx-x,wy-y)<0.01)) return pin;
  const xyz=linkedPosition(link);
  if (!xyz) return pin;
  const [px,py,pz] = xyz;
  return {...pin,wx:px,wy:py,wz:pz};
}

function includeSurveyedCards(points) {
  if (!points.some(p=>p?.id==='yellow-loot-box-859' && p.subcat==='yellow-loot-boxes' &&
      Math.hypot(p.wx+1255.5,p.wy-14.2)<1) || points.some(p=>p?.id===bathroom.id)) return points;
  return [...points,{...bathroom}];
}

module.exports={linkedPosition,discoveryCategory,precisePlaces,preciseExtra,includeSurveyedCards,millportWatch,reynoldsPart,bottles,reviewedManualAnchor,isManualLocationId,isReviewedSourceDuplicateId,reviewedSourceDuplicate};
