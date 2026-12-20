'use strict';

const precision = require('./place_precision.json');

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
      const xyz = table[id];
      if (!Array.isArray(xyz) || !xyz.every((v,j)=>Number.isFinite(p[3*i+j]) && Math.abs(p[3*i+j]-v)<=0.501)) return;
      for (let j=0;j<3;j++) p[3*i+j]=xyz[j];
    });
    pts[cat]={...bucket,p};
  }
  return {...places,pts};
}

function preciseExtra(pin) {
  if (!pin) return pin;
  const {id,subcat,wx,wy} = pin;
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

module.exports={precisePlaces,preciseExtra,includeSurveyedCards};
