'use strict';

// GTAVIMap by jeanropke. Only read data from the three public marker feeds.
const fs = require('node:fs');
const path = require('node:path');
const seed = require('./map_coordinates.json');
const cachePath = path.join(__dirname, 'map_coordinates_cache.json');
const feeds = ['yellow-loot-boxes','scoop-containers','easter-eggs'];
const limit = 2 * 1024 * 1024;

function scoopId(key) {
  let hash = 0x811c9dc5;
  for (const byte of Buffer.from(key)) hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0).toString(36);
}

function parseFeed(name, groups) {
  const pattern = name === feeds[0] ? /^yellow_(box|phone)_[a-f0-9]{8}$/ :
    name === feeds[1] ? /^scoop_[a-f0-9]{8}$/ : /^[a-z][a-z0-9_]{2,79}$/;
  if (!Array.isArray(groups)) throw Error('Invalid marker groups');
  const entries = Object.create(null);
  for (const group of groups) {
    if (!Array.isArray(group?.markers)) throw Error('Missing markers');
    for (const {key,x,y,z} of group.markers) {
      if (typeof key !== 'string' || !pattern.test(key) || entries[key] ||
          ![x,y,z].every(v => Number.isFinite(v) && Math.abs(v)<16384)) {
        throw Error('Invalid or duplicate marker');
      }
      entries[key] = [x,y,z].map(v=>Number(v.toFixed(3)));
    }
  }
  return entries;
}

function buildCoordinates(raw) {
  const result = structuredClone(seed);
  for (const name of feeds) {
    const data = parseFeed(name,raw[name]);
    const keys = Object.keys(data);
    const scoop = name === feeds[1];
    const table = scoop ? result.scoops : name === feeds[0] ? result.boxes : result.eggs;
    const extras = scoop ? {} : name === feeds[0] ? result.additional : result.extraEggs;
    const ids = new Map(Object.entries(table).map(([id,[key]])=>[key,id]));
    const baseline = ids.size + Object.keys(extras).length;
    if (keys.length < baseline*0.9 || keys.length > baseline*3 ||
        keys.filter(k=>ids.has(k) || Object.hasOwn(extras,k)).length < baseline*0.9) {
      throw Error('Unrecognized or incomplete '+name);
    }
    for (const key of keys) {
      // A new feed ID must not duplicate a measured object or replace its progress ID.
      if (scoop && !ids.has(key)) {
        const [x,y,z] = data[key];
        if (Object.values(result.observedScoops).some(([a,b,c])=>Math.hypot(x-a,y-b,z-c)<0.1)) continue;
      }
      const id = ids.get(key) || (scoop ? scoopId(key) : null);
      const old = id ? table[id]?.slice(1) : extras[key];
      if (old && Math.hypot(data[key][0]-old[0],data[key][1]-old[1])>30) continue;
      if (id) {
        if (table[id] && table[id][0] !== key) throw Error('Duplicate Scoop ID');
        table[id]=[key,...data[key]];
      } else extras[key]=data[key];
    }
  }
  return result;
}

function readCache() {
  try {
    if (fs.existsSync(cachePath) && fs.statSync(cachePath).size <= limit*3)
      return buildCoordinates(JSON.parse(fs.readFileSync(cachePath,'utf8')));
  } catch (e) { console.warn('[map] Using bundled coordinates:',e.message); }
  return structuredClone(seed);
}
const coordinates = readCache();

async function updateCoordinates(write, request=fetch) {
  const raw = {};
  for (const name of feeds) {
    const res = await request('https://jeanropke.github.io/GTAVIMap/data/gtavi/native-'+name+'.json',
      {signal:AbortSignal.timeout(12000),redirect:'error'});
    if (!res.ok) throw Error(name+' HTTP '+res.status);
    let bytes = 0;
    const chunks = [];
    for await (const chunk of res.body) {
      if ((bytes+=chunk.length)>limit) throw Error('Marker feed too large');
      chunks.push(chunk);
    }
    raw[name] = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  const next = buildCoordinates(raw);
  if (JSON.stringify(next) === JSON.stringify(coordinates)) return false;
  write(cachePath,JSON.stringify(raw));
  Object.assign(coordinates,next);
  return true;
}
module.exports = { coordinates, updateCoordinates, buildCoordinates, parseFeed, scoopId };
