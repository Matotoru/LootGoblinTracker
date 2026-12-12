'use strict';

const dgram = require('dgram');

// Real Leonida game-world bounds from vendor/save-garage/ui/map/leonida.json (land layer 1927x2612)
const LAND_BOUNDS = {
  xMin: -11344,
  xMax: 4072,
  yMin: -9680,
  yMax: 11216,
};
const WORLD_SCALE = 12000;

function mapToMockGame(u, v) {
  return {
    x: LAND_BOUNDS.xMin + u * (LAND_BOUNDS.xMax - LAND_BOUNDS.xMin),
    y: LAND_BOUNDS.yMax - v * (LAND_BOUNDS.yMax - LAND_BOUNDS.yMin),
  };
}

// Smooth loop of real Leonida landmark coordinates from vendor/gta6-leonida-map-data/data/gta-6-markers.json
const LEONIDA_WAYPOINTS = [
  { name: 'Ocean Beach', region: 'vice-city', u: 0.6875, v: 0.4898, z: 12.5 },
  { name: 'Vice City Downtown', region: 'vice-city', u: 0.6735, v: 0.4896, z: 18.2 },
  { name: 'Ambrosia', region: 'ambrosia', u: 0.5203, v: 0.34, z: 24.0 },
  { name: 'Mount Kalaga (Lummox County)', region: 'mount-kalaga', u: 0.4062, v: 0.1885, z: 145.0 },
  { name: 'Port Gellhorn', region: 'port-gellhorn', u: 0.2496, v: 0.4612, z: 14.0 },
  { name: 'Grassrivers', region: 'grassrivers', u: 0.425, v: 0.62, z: 6.5 },
  { name: 'Leonida Keys', region: 'leonida-keys', u: 0.585, v: 0.785, z: 4.2 },
].map((wp) => ({
  ...wp,
  ...mapToMockGame(wp.u, wp.v),
}));

// Default 4-point calibration matching the mock world coordinate space
const DEFAULT_CALIBRATION_POINTS = [
  { label: 'Ocean Beach', game: mapToMockGame(0.6875, 0.4898), map: { u: 0.6875, v: 0.4898 } },
  { label: 'Mount Kalaga', game: mapToMockGame(0.4062, 0.1885), map: { u: 0.4062, v: 0.1885 } },
  { label: 'Port Gellhorn', game: mapToMockGame(0.2496, 0.4612), map: { u: 0.2496, v: 0.4612 } },
  { label: 'Leonida Keys', game: mapToMockGame(0.585, 0.785), map: { u: 0.585, v: 0.785 } },
];

// Real hashes from vendor/gta6-hash-database/data/save/
const SIMULATED_PICKUPS = [
  { hash: 'fde58ff0', name: 'streetartaholtrashloc001', category: 'collectibles' },
  { hash: '03aa7058', name: 'ShoreFront - Ocean Beach', category: 'robberies' },
  { hash: '865ff13b', name: 'Ocean Beach Lab', category: 'gang_operations' },
  { hash: 'aae49679', name: 'crake', category: 'vehicles' },
  { hash: '2a396897', name: 'streetartaholtrashloc002', category: 'collectibles' },
  { hash: '0c2f516b', name: 'Fleeca - Peacock Bay', category: 'robberies' },
];

function startMockPlayer(options = {}) {
  const host = options.host || '127.0.0.1';
  const udpPort = options.udpPort || Number(process.env.UDP_PORT || 8766);
  const intervalMs = options.intervalMs || 150;
  const pickupEveryTicks = options.pickupEveryTicks || 15;
  const stepsPerSegment = options.stepsPerSegment || 40;

  const socket = dgram.createSocket('udp4');
  let segmentIdx = 0;
  let stepInSegment = 0;
  let tick = 0;
  let pickupIdx = 0;
  let stopped = false;

  function sendPacket(obj) {
    if (stopped) return;
    const buf = Buffer.from(JSON.stringify(obj), 'utf8');
    socket.send(buf, udpPort, host);
  }

  function emitTick() {
    const a = LEONIDA_WAYPOINTS[segmentIdx];
    const b = LEONIDA_WAYPOINTS[(segmentIdx + 1) % LEONIDA_WAYPOINTS.length];
    const t = stepInSegment / stepsPerSegment;

    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const z = a.z + (b.z - a.z) * t;

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const headingRad = Math.atan2(dx, dy);
    const heading = ((headingRad * 180) / Math.PI + 360) % 360;

    const pos = {
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
      z: Number(z.toFixed(2)),
    };

    sendPacket({
      type: 'telemetry',
      source: 'mock_player',
      ts: Date.now(),
      pos,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      heading_rad: Number(headingRad.toFixed(4)),
      heading: Number(heading.toFixed(1)),
      speed: 28.4,
      in_vehicle: true,
      zone_hash: '0x1A2B3C4D',
      region: t < 0.5 ? a.region : b.region,
    });

    tick += 1;
    stepInSegment += 1;
    if (stepInSegment >= stepsPerSegment) {
      stepInSegment = 0;
      segmentIdx = (segmentIdx + 1) % LEONIDA_WAYPOINTS.length;
    }

    if (tick % pickupEveryTicks === 0) {
      const pickup = SIMULATED_PICKUPS[pickupIdx % SIMULATED_PICKUPS.length];
      pickupIdx += 1;
      sendPacket({
        type: 'progress_update',
        source: 'runtime_hook',
        category: pickup.category,
        item_hash: `0x${pickup.hash}`,
        hash: pickup.hash,
        item_name: pickup.name,
        name: pickup.name,
        pos,
        collected: true,
        forceBroadcast: true,
        ts: Date.now(),
      });
    }
  }

  emitTick();
  const timer = setInterval(emitTick, intervalMs);

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      try {
        socket.close();
      } catch {
        // ignore
      }
    },
  };
}

if (require.main === module) {
  const port = Number(process.env.UDP_PORT || 8766);
  const interval = Number(process.env.MOCK_INTERVAL_MS || 150);
  console.log(`[mock_player] Streaming Leonida telemetry to udp://127.0.0.1:${port} every ${interval}ms`);
  const runner = startMockPlayer({ udpPort: port, intervalMs: interval });

  const shutdown = () => {
    runner.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = {
  WORLD_SCALE,
  LEONIDA_WAYPOINTS,
  DEFAULT_CALIBRATION_POINTS,
  SIMULATED_PICKUPS,
  mapToMockGame,
  startMockPlayer,
};
