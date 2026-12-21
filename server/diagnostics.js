'use strict';

// Only fixed status codes belong in the shareable summary. Never attach raw
// errors, paths, log excerpts, network addresses, save names or coordinates.
function diagnosticSummary({checksOk, detected, pluginSync, lastPacket, now=Date.now(), save, update}) {
  const installation = detected.proxyConflict || detected.bridgeConflict || detected.customPlugins ? 'conflict'
    : pluginSync==='locked' ? 'locked'
    : !checksOk || pluginSync==='error' ? 'failed'
    : detected.pluginPaused ? 'paused'
    : detected.pluginOutdated ? 'outdated'
    : detected.asiInstalled || detected.viseInstalled ? 'installed' : 'missing';
  const connection = !lastPacket ? 'waiting' : now-lastPacket>=10000 ? 'stale' : 'live';
  const dirs=save.watchedDirs || [];
  const slot = !dirs.length ? 'unconfigured' : !dirs.some(d=>d.exists) ? 'missing'
    : ['waiting','needs_keys','decode_error','header_only','partial','ready'].includes(save.importStatus)
      ? save.importStatus : 'error';
  const updater = ['idle','downloading','verifying','extracting','applying','restarting','error'].includes(update.state)
    ? update.state : 'unknown';
  return {installation,connection,slot,updater};
}

module.exports={diagnosticSummary};
