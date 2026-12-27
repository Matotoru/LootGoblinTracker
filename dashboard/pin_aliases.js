'use strict';

// Shared by the map server and offline profile/backup reads. Only reviewed IDs
// are aliases. Nearby pins on different floors must remain independent.
(function () {
  const aliases = new Map([
    ['easter-egg-081','easter-egg-054'],
    ['easter-egg-085','native_vice_city_portal_reactor'],
    ['hidden-package-091','easter_egg_beached_whale'],
    ['easter-egg-036','hidden-package-018'],
    ['yellow-loot-box-274','yellow-loot-box-149'],
    ['yellow-loot-box-651','yellow-loot-box-607'],
    ['yellow-loot-box-717','yellow-loot-box-241'],
    // Only one telephone housing in each area, distinct from nearby chests.
    ['yellow-loot-box-273','yellow-loot-box-019'],
    ['yellow-loot-box-308','yellow_phone_b93a7550'],
    ['yellow-loot-box-476','yellow_phone_8a981537'],
    ['yellow-loot-box-301','yellow_box_fa623263'],
    ['yellow-loot-box-939','yellow_box_fa623263'],
    // Port Gellhorn: #172 is the wall phone. The second box is on the floor.
    ['yellow-loot-box-182','yellow_box_f0e74aa0'],
    // Match levels and storage bays, never just the nearest XY.
    ['yellow-loot-box-690','yellow_box_0f5c6a30'], // tower top, above the phone
    ['yellow-loot-box-739','yellow_box_6bf3d95a'], // quarry, between #741 and #740
    ['yellow-loot-box-822','yellow_box_338b45d9'], // third bay from right, beside #760
    ['yellow-loot-box-928','yellow_box_b81bed3c'], // garage below #927
    // Reviewed Open map additions, matched to isolated GTAVIMap placements.
    // Keep the existing GTAVIMap IDs so earlier progress and images survive.
    ['yellow-loot-box-1004','yellow_box_d3ac4c8a'],
    ['yellow-loot-box-1005','yellow_box_20a1a9c7'],
    ['yellow-loot-box-1006','yellow_box_ac0ff444'],
    ['yellow-loot-box-1009','yellow_phone_40b0fc82'],
    ['yellow-loot-box-1011','yellow_box_1095d570'],
    ['yellow-loot-box-1014','yellow_box_9a351ff5'],
    ['yellow-loot-box-1015','yellow_box_f4c88767'],
    ['yellow-loot-box-1017','yellow_box_a946509b'],
    ['yellow-loot-box-1019','yellow_box_b8b6ca25'],
    ['yellow-loot-box-1021','yellow_box_b98777ae'],
    ['yellow-loot-box-1027','yellow_box_971b266c'],
    ['yellow-loot-box-1028','yellow_box_d5f146fb'],
    ['yellow-loot-box-1035','yellow_box_29859f9e'],
    ['yellow-loot-box-1036','yellow_box_c7156fff'],
    ['yellow-loot-box-1039','yellow_box_438db3fb'],
    ['yellow-loot-box-1046','yellow_box_638f03fc'],
    ['yellow-loot-box-1049','yellow_box_f81e368f'],
    ['yellow-loot-box-1051','yellow_box_a87017e0'],
    ['yellow-loot-box-1053','yellow_box_a19812f5'],
    ['yellow-loot-box-1057','yellow_box_4c7ccb96'],
    ['yellow-loot-box-1062','yellow_box_82d5d1c3'],
    ['yellow-loot-box-1065','yellow_box_e9cbab58'],
    ['yellow-loot-box-1067','yellow_box_f1b681b8'],
    ['yellow-loot-box-1068','yellow_box_edb777f4'],
    ['yellow-loot-box-1069','yellow_box_9f044901'],
    ['yellow-loot-box-1071','yellow_box_f583f598'],
    ['yellow-loot-box-1077','yellow_box_69867983'],
  ]);
  const targets = new Set(aliases.values());
  const canonical = id => aliases.get(id) || id;

  // Source #293 retired duplicate treasure-062 in favor of treasure-009.
  // Never add this to canonical: old automatic/live evidence is not transferable.
  const retiredFrom='treasure-062', retiredTo='treasure-009';
  const retiredKey='collectibles:'+retiredFrom, successorKey='collectibles:'+retiredTo;
  function mergeRetiredManualMarks(marks) {
    if (typeof marks[retiredFrom]==='boolean' && !Object.hasOwn(marks,retiredTo))
      marks[retiredTo]=marks[retiredFrom];
    return marks; // historical source correction remains intact
  }

  function mergeMarks(marks) {
    for (const [from,to] of aliases) {
      if (!Object.hasOwn(marks,from)) continue;
      // Old server marks have no timestamps. Keep any positive mark once.
      marks[to] = marks[from] || marks[to] === true;
      delete marks[from];
    }
    return mergeRetiredManualMarks(marks);
  }

  function mergeRecords(rows) {
    const result = [], indices = new Map();
    for (const row of rows) {
      const match = typeof row?.itemKey === 'string' && /^(collectibles|missions):(.+)$/.exec(row.itemKey);
      const id = match && canonical(match[2]);
      if (!targets.has(id)) {
        result.push(row);
        continue;
      }
      const itemKey = match[1] + ':' + id;
      const record = {...row,itemKey,item_hash:id};
      const index = indices.get(itemKey);
      if (index === undefined) {
        indices.set(itemKey,result.length);
        result.push(record);
        continue;
      }
      const prev = result[index];
      const manual = record.source === 'manual';
      const newer = (Number(record.updatedAt)||0) - (Number(prev.updatedAt)||0);
      if (manual !== (prev.source === 'manual') ? manual :
          newer > 0 || (newer === 0 && record.collected)) result[index] = record;
    }
    const source=result.find(r=>r?.itemKey===retiredKey && r.item_hash===retiredFrom &&
      r.category==='collectibles' && r.source==='manual' && typeof r.collected==='boolean');
    if (source && !result.some(r=>r?.itemKey===successorKey && r.source==='manual')) {
      // Do not delete the retired record. A manual successor, including an explicit
      // false, wins. The clone is tagged so an imported backup cannot override an
      // already stored successor correction in a different payload.
      const clone={...source,itemKey:successorKey,item_hash:retiredTo,retiredManualFrom:retiredFrom};
      const index=result.findIndex(r=>r?.itemKey===successorKey);
      if(index===-1) result.push(clone); else result[index]=clone;
    }
    return result;
  }

  const api = {canonical,mergeMarks,mergeRecords};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.PinAliases = api;
})();
