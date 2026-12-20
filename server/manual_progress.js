'use strict';

const {mergeMarks} = require('../dashboard/pin_aliases');
const fs = require('node:fs');
const path = require('node:path');

// Keep user corrections separate from game data. A failed write never replaces the last good state.
function createManualProgress(dir) {
  const file = path.join(dir, 'manual-progress.json');
  let data = { profile: 'default', gameSync: true, scopes: {} };
  let readError = false;
  try {
    if (fs.existsSync(file)) {
      const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!validProfile(loaded.profile) || typeof loaded.gameSync !== 'boolean' ||
          !loaded.scopes || typeof loaded.scopes !== 'object' || Array.isArray(loaded.scopes) ||
          Object.values(loaded.scopes).some(group => !group || typeof group !== 'object' ||
            Array.isArray(group) || Object.values(group).some(value => typeof value !== 'boolean'))) {
        throw new Error('Invalid manual progress format');
      }
      for (const marks of Object.values(loaded.scopes)) mergeMarks(marks);
      data = loaded;
    }
  } catch (error) {
    readError = true;
    console.error('[manual] Cannot load progress. Original file preserved.', error.message);
  }
  function validProfile(id) {
    return typeof id === 'string' && /^[a-z0-9_-]{1,256}$/i.test(id);
  }
  function scope(profile, slot, sync) {
    return JSON.stringify([profile, sync ? slot : 'offline']);
  }
  function current(slot) {
    return data.scopes[scope(data.profile, slot, data.gameSync)] || {};
  }
  function save(profile, slot, gameSync, marks, reset = false) {
    if (readError) throw new Error('Check manual-progress.json before saving');
    const key = scope(profile, slot, gameSync);
    const scopes = {...data.scopes};
    const resets = {...data.resets};
    if (reset) {
      for (const id of Object.keys(scopes)) {
        if (JSON.parse(id)[0] === profile) delete scopes[id];
      }
      resets[profile] = Date.now();
    }
    const next = { profile, gameSync, resets, scopes: { ...scopes, [key]: marks } };
    fs.mkdirSync(dir, {recursive:true});
    fs.writeFileSync(file + '.tmp', JSON.stringify(next));
    fs.renameSync(file + '.tmp', file);
    data = next;
  }
  return {
    validProfile, current, save,
    resetAt(profile) { return data.resets?.[profile] || 0; },
    get profile() { return data.profile; },
    get gameSync() { return data.gameSync; },
    has(profile,slot,sync) { return Object.hasOwn(data.scopes, scope(profile,slot,sync)); },
    read(profile,slot,sync) { return data.scopes[scope(profile,slot,sync)] || {}; },
  };
}

module.exports = { createManualProgress };
