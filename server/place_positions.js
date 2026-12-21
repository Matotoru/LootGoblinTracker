'use strict';

const precision = require('./place_precision.json');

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

function preciseExtra(pin) {
  if (!pin) return pin;
  const {id,subcat,wx,wy} = pin;
  if (id==='wyman-car-013' && subcat==='wyman' && wx===-7752.9 && wy===3167.4) {
    const [wx,wy,wz] = reynoldsPart;
    return {...pin,wx,wy,wz};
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
  const [,place,x,y] = link;
  // A changed upstream position needs fresh review. Never snap by distance at runtime.
  if (!(Math.hypot(wx-x,wy-y)<0.01)) return pin;
  const [px,py,pz] = precision.places[subcat][place];
  return {...pin,wx:px,wy:py,wz:pz};
}

function includeSurveyedCards(points) {
  if (!points.some(p=>p?.id==='yellow-loot-box-859' && p.subcat==='yellow-loot-boxes' &&
      Math.hypot(p.wx+1255.5,p.wy-14.2)<1) || points.some(p=>p?.id===bathroom.id)) return points;
  return [...points,{...bathroom}];
}

module.exports={precisePlaces,preciseExtra,includeSurveyedCards,millportWatch,reynoldsPart,bottles};
