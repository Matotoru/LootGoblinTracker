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
    ['yellow-loot-box-939','yellow_box_fa623263']
  ]);
  const targets = new Set(aliases.values());
  const canonical = id => aliases.get(id) || id;

  function mergeMarks(marks) {
    for (const [from,to] of aliases) {
      if (!Object.hasOwn(marks,from)) continue;
      // Old server marks have no timestamps. Keep any positive mark once.
      marks[to] = marks[from] || marks[to] === true;
      delete marks[from];
    }
    return marks;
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
    return result;
  }

  const api = {canonical,mergeMarks,mergeRecords};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.PinAliases = api;
})();
