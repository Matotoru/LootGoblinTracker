'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  CalibrationError,
  solveAffineCalibration,
  gameToMap,
  mapToGame,
  saveCalibration,
  loadCalibration,
} = require('../calibration');

test('exact 3-point 2D affine calibration solves with zero RMSE', () => {
  // Ground-truth affine transform with rotation, non-uniform scale, and offset:
  // u =  0.00012 * x + 0.00003 * y + 0.45
  // v = -0.00002 * x - 0.00011 * y + 0.52
  const trueFn = (x, y) => ({
    u: 0.00012 * x + 0.00003 * y + 0.45,
    v: -0.00002 * x - 0.00011 * y + 0.52,
  });

  const gamePts = [
    { x: -2400, y: 1800 },
    { x: 3100, y: 900 },
    { x: 400, y: -3200 },
  ];

  const points = gamePts.map((g) => ({ game: g, map: trueFn(g.x, g.y) }));
  const cal = solveAffineCalibration(points);

  assert.equal(cal.calibrated, true);
  assert.equal(cal.pointCount, 3);
  assert.ok(cal.rmse < 1e-12, `Expected near-zero RMSE, got ${cal.rmse}`);

  // Test arbitrary out-of-sample point
  const testPt = { x: 1234.5, y: -678.25 };
  const expected = trueFn(testPt.x, testPt.y);
  const mapped = gameToMap(cal, testPt.x, testPt.y);
  assert.ok(Math.abs(mapped.u - expected.u) < 1e-12);
  assert.ok(Math.abs(mapped.v - expected.v) < 1e-12);
});

test('overdetermined 5-point least-squares computes accurate fit and RMSE', () => {
  const trueFn = (x, y) => ({
    u: x / 12000 + 0.5,
    v: 0.5 - y / 12000,
  });

  const noise = [
    { du: 0.002, dv: -0.001 },
    { du: -0.002, dv: 0.001 },
    { du: 0.001, dv: 0.002 },
    { du: -0.001, dv: -0.002 },
    { du: 0.0, dv: 0.0 },
  ];

  const gamePts = [
    { x: -3000, y: 3000 },
    { x: 3000, y: 3000 },
    { x: 3000, y: -3000 },
    { x: -3000, y: -3000 },
    { x: 0, y: 0 },
  ];

  const points = gamePts.map((g, i) => {
    const m = trueFn(g.x, g.y);
    return {
      game: g,
      map: { u: m.u + noise[i].du, v: m.v + noise[i].dv },
    };
  });

  const cal = solveAffineCalibration(points);
  assert.equal(cal.pointCount, 5);
  assert.ok(cal.rmse > 0 && cal.rmse < 0.003, `Unexpected RMSE: ${cal.rmse}`);
  assert.equal(cal.residuals.length, 5);

  // Verify RMSE equals sqrt(mean(du^2 + dv^2))
  const manualRmse = Math.sqrt(
    cal.residuals.reduce((acc, r) => acc + r.du * r.du + r.dv * r.dv, 0) / 5
  );
  assert.ok(Math.abs(cal.rmse - manualRmse) < 1e-15);

  // Check fitted origin is still very close to (0.5, 0.5)
  const origin = gameToMap(cal, 0, 0);
  assert.ok(Math.abs(origin.u - 0.5) < 1e-6);
  assert.ok(Math.abs(origin.v - 0.5) < 1e-6);
});

test('inverse mapping round-trips (x, y) -> (u, v) -> (x, y)', () => {
  const points = [
    { game: { x: 2250, y: 122.4 }, map: { u: 0.6875, v: 0.4898 } },
    { game: { x: -1125.6, y: 3738 }, map: { u: 0.4062, v: 0.1885 } },
    { game: { x: -3004.8, y: 465.6 }, map: { u: 0.2496, v: 0.4612 } },
    { game: { x: 1020, y: -3420 }, map: { u: 0.585, v: 0.785 } },
  ];

  const cal = solveAffineCalibration(points);
  const sample = { x: 1450.75, y: -920.25 };
  const uv = gameToMap(cal, sample.x, sample.y);
  const back = mapToGame(cal, uv.u, uv.v);

  assert.ok(Math.abs(back.x - sample.x) < 1e-9, `x mismatch: ${back.x} vs ${sample.x}`);
  assert.ok(Math.abs(back.y - sample.y) < 1e-9, `y mismatch: ${back.y} vs ${sample.y}`);
});

test('collinearity guard rejects collinear game points and collinear map points', () => {
  // All game points lie on y = 2x + 10
  const collinearGame = [
    { game: { x: 0, y: 10 }, map: { u: 0.1, v: 0.2 } },
    { game: { x: 100, y: 210 }, map: { u: 0.5, v: 0.4 } },
    { game: { x: 250, y: 510 }, map: { u: 0.8, v: 0.9 } },
  ];

  assert.throws(
    () => solveAffineCalibration(collinearGame),
    (err) => err instanceof CalibrationError && err.code === 'COLLINEAR_POINTS'
  );

  // Non-collinear game points, but all map points lie on v = u
  const collinearMap = [
    { game: { x: 0, y: 0 }, map: { u: 0.1, v: 0.1 } },
    { game: { x: 1000, y: 0 }, map: { u: 0.5, v: 0.5 } },
    { game: { x: 0, y: 1000 }, map: { u: 0.8, v: 0.8 } },
  ];

  assert.throws(
    () => solveAffineCalibration(collinearMap),
    (err) => err instanceof CalibrationError && err.code === 'DEGENERATE_TRANSFORM'
  );

  // Fewer than 3 points
  assert.throws(
    () => solveAffineCalibration(collinearGame.slice(0, 2)),
    (err) => err instanceof CalibrationError && err.code === 'INSUFFICIENT_POINTS'
  );
});

test('calibration persistence save/load round-trip', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-test-'));
  const filePath = path.join(tmpDir, 'calibration.json');
  try {
    const points = [
      { label: 'A', game: { x: 0, y: 0 }, map: { u: 0.5, v: 0.5 } },
      { label: 'B', game: { x: 1000, y: 0 }, map: { u: 0.6, v: 0.5 } },
      { label: 'C', game: { x: 0, y: 1000 }, map: { u: 0.5, v: 0.4 } },
    ];
    const solved = solveAffineCalibration(points);
    saveCalibration(solved, filePath);

    const loaded = loadCalibration(filePath);
    assert.equal(loaded.calibrated, true);
    assert.equal(loaded.pointCount, 3);
    assert.ok(Math.abs(loaded.matrix.a0 - solved.matrix.a0) < 1e-15);
    assert.ok(Math.abs(loaded.matrix.b1 - solved.matrix.b1) < 1e-15);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
