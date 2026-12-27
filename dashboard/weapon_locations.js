'use strict';

// Both maps must preserve the same marker IDs, including multi-spawn variants.
(function () {
  const positions = typeof module !== 'undefined' && module.exports
    ? require('./weapon_positions') : window.weaponPositions;

  function preciseWeapon(w, hash) {
    const row = positions[w.id];
    if (!Array.isArray(row) || row[1]!==hash || w.wx!==row[2] || w.wy!==row[3]) return w;
    return {...w, wx:row[4], wy:row[5], wz:row[6]};
  }

  // Upstream mission rewards are points of acquisition in the story, not physical pickups.
  // Match exact identity and reward narrative; the gallery already has the mission hints.
  const missionRewards = {
    'unique-weapon-100': ['65761b58', "Bae-Luxe's Bat", 'Cooties (Chapter 3)'],
    'unique-weapon-101': ['9b775a81', "Bae-Luxe's W-10", 'Photo/Shoot (Chapter 4)'],
    'unique-weapon-102': ['71500633', "Roxy's W-10", 'Photo/Shoot (Chapter 4)']
  };
  function missionReward(w,hash) {
    const r=missionRewards[w.id];
    return !!r && hash===r[0] && w.name===r[1] &&
      String(w.description||'').includes('reward for the main mission '+r[2]) &&
      /automatically at the end of the mission/i.test(w.description||'');
  }

  function weaponLocations(weapons, variants, details, normalize) {
    const byHash = new Map();
    for (const variant of variants) {
      const hash = normalize(variant.id);
      if (hash) byHash.set(hash, variant);
    }
    const kits = new Map();
    for (const w of Array.isArray(weapons) ? weapons : []) {
      if (!w?.isUnique || !Number.isFinite(w.wx) || !Number.isFinite(w.wy)) continue;
      const hash = normalize(w.kitHash);
      if (!hash) continue;
      if (!variants.length) byHash.set(hash, {name:w.name});
      if (missionReward(w,hash)) continue;
      if (!kits.has(hash)) kits.set(hash, []);
      kits.get(hash).push(w);
    }
    const rows = [];
    for (const [hash,variant] of byHash) {
      const kit = kits.get(hash) || [];
      const pins = details[hash]?.pins;
      const reused = new Set();
      const original = Array.isArray(pins) ? pins.map(([id,wx,wy,region])=>{
        const match = kit.find(w=>!reused.has(w.id) && Math.hypot(w.wx-wx,w.wy-wy)<60);
        if (match) reused.add(match.id);
        return {id:match?.id || 'unique-io-'+id,wx,wy,region:region || match?.region};
      }) : kit;
      const locations = original.map(w=>preciseWeapon(w,hash));
      // Independently matched secondary spawns that the collection omitted.
      // Keep the existing collection ID for Hunter's second location.
      for (const w of kit) {
        if (!['unique-weapon-041','unique-weapon-079','unique-weapon-097'].includes(w.id)) continue;
        const fixed = preciseWeapon(w,hash);
        if (fixed===w || locations.some(p=>p.id===w.id || Math.hypot(p.wx-fixed.wx,p.wy-fixed.wy)<1)) continue;
        if (w.id==='unique-weapon-079') {
          const prior = locations.find(p=>p.id==='unique-io-qaercnm7' && p.wx===-4607 && p.wy===-3693);
          if (prior) Object.assign(prior,{wx:fixed.wx,wy:fixed.wy,wz:fixed.wz});
        } else locations.push(fixed);
      }
      rows.push({hash,variant,locations});
    }
    return rows;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = weaponLocations;
  else window.weaponLocations = weaponLocations;
})();
