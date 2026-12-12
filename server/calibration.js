'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_CALIBRATION_PATH = path.join(__dirname, 'calibration.json');

class CalibrationError extends Error {
  constructor(message, code = 'CALIBRATION_ERROR') {
    super(message);
    this.name = 'CalibrationError';
    this.code = code;
  }
}

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * Validate and normalize input control points:
 * [{ game: { x, y }, map: { u, v }, label?: string }, ...]
 */
function validatePoints(points) {
  if (!Array.isArray(points) || points.length < 3) {
    throw new CalibrationError(
      'At least 3 control points are required for 2D affine calibration.',
      'INSUFFICIENT_POINTS'
    );
  }

  return points.map((pt, idx) => {
    if (!pt || typeof pt !== 'object' || !pt.game || !pt.map) {
      throw new CalibrationError(
        `Control point ${idx} must have { game: { x, y }, map: { u, v } }.`,
        'INVALID_POINT'
      );
    }
    const { x, y } = pt.game;
    const { u, v } = pt.map;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(u) || !isFiniteNumber(v)) {
      throw new CalibrationError(
        `Control point ${idx} contains non-finite coordinates.`,
        'INVALID_COORDINATES'
      );
    }
    const normalized = {
      game: { x, y },
      map: { u, v },
    };
    if (typeof pt.label === 'string' && pt.label.length > 0) {
      normalized.label = pt.label;
    }
    return normalized;
  });
}

/**
 * Solve least-squares 2D affine transform:
 *   u = a0 * x + a1 * y + a2
 *   v = b0 * x + b1 * y + b2
 *
 * Uses centroid-shifted normal equations for numerical stability on large game
 * coordinates and guards against collinear or degenerate control points.
 */
function solveAffineCalibration(rawPoints) {
  const points = validatePoints(rawPoints);
  const n = points.length;

  let meanX = 0;
  let meanY = 0;
  let meanU = 0;
  let meanV = 0;

  for (const pt of points) {
    meanX += pt.game.x;
    meanY += pt.game.y;
    meanU += pt.map.u;
    meanV += pt.map.v;
  }
  meanX /= n;
  meanY /= n;
  meanU /= n;
  meanV /= n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let sxu = 0;
  let syu = 0;
  let sxv = 0;
  let syv = 0;

  for (const pt of points) {
    const dx = pt.game.x - meanX;
    const dy = pt.game.y - meanY;
    const du = pt.map.u - meanU;
    const dv = pt.map.v - meanV;

    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
    sxu += dx * du;
    syu += dy * du;
    sxv += dx * dv;
    syv += dy * dv;
  }

  const detGame = sxx * syy - sxy * sxy;
  const scaleGame = sxx * syy;
  if (sxx <= 0 || syy <= 0 || scaleGame <= 0 || detGame <= 1e-12 * scaleGame) {
    throw new CalibrationError(
      'Game control points are collinear or degenerate; pick 3+ non-collinear landmarks.',
      'COLLINEAR_POINTS'
    );
  }

  const a0 = (syy * sxu - sxy * syu) / detGame;
  const a1 = (-sxy * sxu + sxx * syu) / detGame;
  const a2 = meanU - a0 * meanX - a1 * meanY;

  const b0 = (syy * sxv - sxy * syv) / detGame;
  const b1 = (-sxy * sxv + sxx * syv) / detGame;
  const b2 = meanV - b0 * meanX - b1 * meanY;

  const detAffine = a0 * b1 - a1 * b0;
  const normA = Math.hypot(a0, a1);
  const normB = Math.hypot(b0, b1);
  if (normA === 0 || normB === 0 || Math.abs(detAffine) <= 1e-12 * normA * normB) {
    throw new CalibrationError(
      'Map control points are collinear or degenerate; transform is not invertible.',
      'DEGENERATE_TRANSFORM'
    );
  }

  const matrix = { a0, a1, a2, b0, b1, b2 };
  const inverse = {
    a0: b1 / detAffine,
    a1: -a1 / detAffine,
    a2: (a1 * b2 - b1 * a2) / detAffine,
    b0: -b0 / detAffine,
    b1: a0 / detAffine,
    b2: (b0 * a2 - a0 * b2) / detAffine,
  };

  let sumSqU = 0;
  let sumSqV = 0;
  let maxError = 0;
  const residuals = points.map((pt) => {
    const predU = a0 * pt.game.x + a1 * pt.game.y + a2;
    const predV = b0 * pt.game.x + b1 * pt.game.y + b2;
    const du = predU - pt.map.u;
    const dv = predV - pt.map.v;
    const dist = Math.hypot(du, dv);
    sumSqU += du * du;
    sumSqV += dv * dv;
    if (dist > maxError) maxError = dist;
    return { du, dv, error: dist };
  });

  const rmseU = Math.sqrt(sumSqU / n);
  const rmseV = Math.sqrt(sumSqV / n);
  const rmse = Math.sqrt((sumSqU + sumSqV) / n);

  return {
    calibrated: true,
    updatedAt: new Date().toISOString(),
    pointCount: n,
    points,
    matrix,
    inverse,
    determinant: detAffine,
    rmse,
    rmseU,
    rmseV,
    maxError,
    residuals,
  };
}

/**
 * Forward transform: game world (x, y) -> normalized map (u, v).
 */
function gameToMap(calibration, x, y) {
  if (!calibration || !calibration.calibrated || !calibration.matrix) {
    return null;
  }
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
    return null;
  }
  const { a0, a1, a2, b0, b1, b2 } = calibration.matrix;
  return {
    u: a0 * x + a1 * y + a2,
    v: b0 * x + b1 * y + b2,
  };
}

/**
 * Inverse transform: normalized map (u, v) -> game world (x, y).
 */
function mapToGame(calibration, u, v) {
  if (!calibration || !calibration.calibrated || !calibration.inverse) {
    return null;
  }
  if (!isFiniteNumber(u) || !isFiniteNumber(v)) {
    return null;
  }
  const { a0, a1, a2, b0, b1, b2 } = calibration.inverse;
  return {
    x: a0 * u + a1 * v + a2,
    y: b0 * u + b1 * v + b2,
  };
}

function loadCalibration(filePath = DEFAULT_CALIBRATION_PATH) {
  try {
    if (!fs.existsSync(filePath)) {
      return { calibrated: false, points: [], matrix: null, inverse: null, rmse: null };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.points) && parsed.points.length >= 3) {
      // Recompute to guarantee consistency of matrix, inverse, and RMSE
      const solved = solveAffineCalibration(parsed.points);
      if (parsed.updatedAt) solved.updatedAt = parsed.updatedAt;
      return solved;
    }
  } catch (err) {
    console.warn(`[calibration] Failed to load ${filePath}: ${err.message}`);
  }
  return { calibrated: false, points: [], matrix: null, inverse: null, rmse: null };
}

function saveCalibration(calibration, filePath = DEFAULT_CALIBRATION_PATH) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(calibration, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

module.exports = {
  DEFAULT_CALIBRATION_PATH,
  CalibrationError,
  solveAffineCalibration,
  gameToMap,
  mapToGame,
  loadCalibration,
  saveCalibration,
};
