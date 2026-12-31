'use strict';
// Experimental LMB Native is explicit capability negotiation, not a claim
// that the game ABI works. Unknown ordinary/older senders retain legacy
// behavior only when no restricted native session has been observed.
const CAP = Object.freeze({POSITION:1, PROGRESS:2, GPS:4, MAP:8, BLIPS:16});
const MASK = 31;
const profile = 'lmb_native';
const FRESH_MS = 10000;
// Plugin and tracker run on the same host. Uptime-based legacy samples
// have no UTC stamp and are handled separately by the receiver.
const freshStamp = (ts,now) => Number.isSafeInteger(ts) && ts>=1e12 &&
  ts<=now+1000 && now-ts<FRESH_MS;
const stamped = (id,seq,ts,address) => address==='127.0.0.1' &&
  typeof id==='string' && /^[a-f0-9]{32}$/.test(id) &&
  Number.isSafeInteger(seq) && seq>0 && Number.isSafeInteger(ts) && ts>=1e12;
function createRuntimeCapabilityTracker() {
  let active=null,positionOnly=false;
  function selectPosition(value,reset=false) {
    if (!reset && positionOnly===value) return;
    positionOnly=value;
    active=null;
  }
  function snapshot() {
    if (!active && !positionOnly) return null;
    const mask=positionOnly?CAP.POSITION:active.mask;
    return {profile,mask,position:!!(mask&CAP.POSITION),liveProgress:!!(mask&CAP.PROGRESS),
      gps:!!(mask&CAP.GPS),nativeMap:!!(mask&CAP.MAP),nativeBlips:!!(mask&CAP.BLIPS)};
  }
  function observe(msg,id,seq,address,now=Date.now()) {
    const tagged=Object.hasOwn(msg,'runtime_profile') || Object.hasOwn(msg,'runtime_capabilities');
    if (positionOnly && (!tagged || msg.runtime_capabilities!==CAP.POSITION)) return {valid:false,changed:false};
    if (tagged) {
      const mask=msg.runtime_capabilities;
      if (msg.source==='mock_player' || msg.runtime_profile!==profile ||
          !stamped(id,seq,msg.ts,address) || !freshStamp(msg.ts,now) ||
          !Number.isInteger(mask) || mask<1 || mask>MASK ||
          !(mask&CAP.POSITION) || ((mask&CAP.BLIPS) && !(mask&CAP.MAP))) return {valid:false,changed:false};
      if (active && ((id===active.id && seq<=active.seq) ||
          msg.ts<active.ts)) return {valid:false,changed:false};
      // A second live native source makes any action authority ambiguous.
      // Keep the selected position stream, force read-only, and require a
      // full quiet interval before its advertised capabilities can recover.
      if (active && id!==active.id && now-active.at<15000) {
        const changed=active.mask!==CAP.POSITION;
        active.mask=CAP.POSITION;
        active.conflictUntil=now+15000;
        return {valid:false,changed};
      }
      const conflictUntil=active && id===active.id ? active.conflictUntil : 0;
      const currentMask=conflictUntil>now ? CAP.POSITION : mask;
      const changed=!active || active.mask!==currentMask || active.id!==id;
      active={id,seq,ts:msg.ts,at:now,mask:currentMask,conflictUntil};
      return {valid:true,changed};
    }
    // Never let a demo packet, a legacy unsequenced packet, an old sender,
    // or a gap in telemetry silently lift restrictions. A new fresh regular
    // ASI stream after the native one has expired may resume normal operation.
    if (active && msg.source!=='mock_player' && id!==active.id &&
        stamped(id,seq,msg.ts,address) && now-active.at>=15000 &&
        msg.ts>active.ts && freshStamp(msg.ts,now)) {
      active=null;
      return {valid:true,changed:true};
    }
    // Ignore untagged real telemetry while a Native session is selected.
    // Mock/demo remains explicit but cannot restore any game capability.
    return {valid:!active || msg.source==='mock_player',changed:false};
  }
  function allows(cap) { return positionOnly ? cap===CAP.POSITION : !active || (active.mask&cap)===cap; }
  function allowsProgress(id,address) { return !positionOnly && (!active || (address==='127.0.0.1' && id===active.id && allows(CAP.PROGRESS))); }
  function allowsCommand(cmd) {
    if (positionOnly) return false;
    if (!active) return true;
    if (cmd==='set_waypoint'||cmd==='clear_waypoint') return allows(CAP.GPS);
    if (cmd==='set_overlay_blips'||cmd==='clear_overlay_blips') return allows(CAP.BLIPS);
    return false;
  }
  return {observe,snapshot,allows,allowsProgress,allowsCommand,selectPosition};
}
module.exports={CAP,FRESH_MS,freshStamp,createRuntimeCapabilityTracker};
