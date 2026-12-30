'use strict';

const {mergeMarks} = require('../dashboard/pin_aliases');
const fs = require('node:fs');
const path = require('node:path');

// Keep user corrections separate from game data. A failed write never replaces the last good state.
function createManualProgress(dir) {
  const file = path.join(dir, 'manual-progress.json');
  let data = { profile: 'default', gameSync: true, scopes: {}, encounterScopes: {} };
  const validStatus = status => Number.isInteger(status) && status >= 0 && status <= 2;
  const validEncounterId = id => typeof id === 'string' && /^random-event-\d{3,}$/.test(id);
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
      if (loaded.encounterScopes !== undefined && (!loaded.encounterScopes ||
          typeof loaded.encounterScopes !== 'object' || Array.isArray(loaded.encounterScopes) ||
          Object.values(loaded.encounterScopes).some(group => !group || typeof group !== 'object' ||
            Array.isArray(group) || Object.entries(group).some(([id,status]) =>
              !validEncounterId(id) || !validStatus(status))))) throw new Error('Invalid encounter progress format');
      for (const marks of Object.values(loaded.scopes)) mergeMarks(marks);
      data = { ...loaded, encounterScopes:loaded.encounterScopes || {} };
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
  function readEncounters(profile, slot, sync) {
    return data.encounterScopes[scope(profile, slot, sync)] || {};
  }
  function save(profile, slot, gameSync, marks, reset = false, encounterStatuses = readEncounters(profile,slot,gameSync)) {
    if (readError) throw new Error('Check manual-progress.json before saving');
    const key = scope(profile, slot, gameSync);
    const scopes = {...data.scopes};
    const encounterScopes = {...data.encounterScopes};
    const resets = {...data.resets};
    if (reset) {
      for (const id of Object.keys(scopes)) {
        if (JSON.parse(id)[0] === profile) delete scopes[id];
      }
      for (const id of Object.keys(encounterScopes)) {
        if (JSON.parse(id)[0] === profile) delete encounterScopes[id];
      }
      resets[profile] = Date.now();
    }
    const next = { profile, gameSync, resets, scopes: { ...scopes, [key]: marks },
      encounterScopes: { ...encounterScopes, [key]: reset ? {} : encounterStatuses } };
    fs.mkdirSync(dir, {recursive:true});
    fs.writeFileSync(file + '.tmp', JSON.stringify(next));
    fs.renameSync(file + '.tmp', file);
    data = next;
  }
  function backup(profile) {
    if(readError)throw new Error('Check manual-progress.json before exporting');
    const scopes=[];
    for(const id of new Set([...Object.keys(data.scopes),...Object.keys(data.encounterScopes)])){
      const key=JSON.parse(id);
      if(!Array.isArray(key)||key.length!==2||!validProfile(key[0])||(key[1]!==null&&typeof key[1]!=='string'))
        throw new Error('Invalid manual progress scope');
      if(key[0]!==profile)continue;
      scopes.push({slotId:key[1],marks:{...data.scopes[id]},encounterStatuses:{...data.encounterScopes[id]}});
    }
    return {scopes,resetAt:data.resets?.[profile]||0};
  }
  return {
    validProfile, validStatus, validEncounterId, current, save, readEncounters, backup,
    currentEncounters(slot) { return readEncounters(data.profile,slot,data.gameSync); },
    resetAt(profile) { return data.resets?.[profile] || 0; },
    get profile() { return data.profile; },
    get gameSync() { return data.gameSync; },
    has(profile,slot,sync) { return Object.hasOwn(data.scopes, scope(profile,slot,sync)); },
    read(profile,slot,sync) { return data.scopes[scope(profile,slot,sync)] || {}; },
  };
}

module.exports = { createManualProgress };
