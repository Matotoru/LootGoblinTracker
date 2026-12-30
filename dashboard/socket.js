'use strict';

// The HTTP address can survive a restart while the WebSocket listener moves.
window.trackerSocketUrl = async function (port) {
  if (!port) {
    const response = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('Tracker health unavailable');
    port = (await response.json()).ports?.ws;
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid tracker port');
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return protocol + '//' + location.hostname + ':' + port;
};
