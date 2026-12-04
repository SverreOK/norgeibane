// SGP4 propagation & astrodynamics via satellite.js (v6 UMD, global `satellite`).
//
// Frames — the part that must be right for positions to be geographically
// correct: satellite.js propagates TLEs in TEME (true equator, mean equinox).
// CesiumJS renders entity positions in the Earth-FIXED frame (ECEF), and its
// INERTIAL frame is ICRF — *not* TEME — so we never hand ECI to Cesium.
// Instead: TEME --(rotate by GMST via eciToEcf)--> ECEF. That conversion
// ignores polar motion/nutation refinements, which amounts to tens of meters
// — far below anything visible at globe scale, and well inside the inherent
// ~1 km accuracy of TLEs themselves.

/* global satellite */

export const MU = 398600.4418; // km^3/s^2
export const EARTH_RADIUS_EQ = 6378.137; // km (WGS-84 equatorial)
export const EARTH_RADIUS_MEAN = 6371.0; // km (mean volumetric)
const SUN_RADIUS_KM = 696000.0;
const AU_KM = 149597870.7;
const SPEED_OF_LIGHT_KMS = 299792.458;
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

// Norway bounding boxes (mainland + Svalbard + Jan Mayen), degrees.
const NORWAY_BOXES = [
  { latMin: 57.5, latMax: 72.5, lonMin: 4, lonMax: 31.5 },
  { latMin: 74, latMax: 81, lonMin: 10, lonMax: 35 },
  { latMin: 70.5, latMax: 71.3, lonMin: -9.5, lonMax: -7.5 },
];
const NEAR_MARGIN = 6; // degrees

/**
 * Low-precision solar ECI position (Astronomical Almanac, ~0.01° accuracy).
 * Returns { x, y, z, distKm, unit: {x, y, z} } in km.
 */
export function sunPositionEci(date) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = ((280.460 + 0.9856474 * n) % 360 + 360) % 360;
  const g = (((357.528 + 0.9856003 * n) % 360 + 360) % 360) * DEG;
  const lambda = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * DEG;
  const eps = (23.439 - 0.0000004 * n) * DEG;
  const distKm = (1.00014 - 0.01671 * Math.cos(g) - 0.00014 * Math.cos(2 * g)) * AU_KM;

  const ux = Math.cos(lambda);
  const uy = Math.cos(eps) * Math.sin(lambda);
  const uz = Math.sin(eps) * Math.sin(lambda);
  return {
    x: ux * distKm,
    y: uy * distKm,
    z: uz * distKm,
    distKm,
    unit: { x: ux, y: uy, z: uz },
  };
}

/**
 * Conical Earth-shadow test (Vallado).
 * @param {{x:number,y:number,z:number}} posEciKm
 * @param {Date} date
 * @returns {'sunlit' | 'penumbra' | 'umbra'}
 */
export function eclipseState(posEciKm, date) {
  const sun = sunPositionEci(date);
  const dot =
    posEciKm.x * sun.unit.x +
    posEciKm.y * sun.unit.y +
    posEciKm.z * sun.unit.z;
  if (dot >= 0) return 'sunlit';

  const r2 = posEciKm.x * posEciKm.x + posEciKm.y * posEciKm.y + posEciKm.z * posEciKm.z;
  const dPerp = Math.sqrt(Math.max(0, r2 - dot * dot));
  const x = -dot;

  const sinPen = (SUN_RADIUS_KM + EARTH_RADIUS_MEAN) / sun.distKm;
  const sinUmb = (SUN_RADIUS_KM - EARTH_RADIUS_MEAN) / sun.distKm;
  const tanPen = sinPen / Math.sqrt(1 - sinPen * sinPen);
  const tanUmb = sinUmb / Math.sqrt(1 - sinUmb * sinUmb);

  const rPen = EARTH_RADIUS_MEAN + x * tanPen;
  const rUmb = EARTH_RADIUS_MEAN - x * tanUmb;

  if (dPerp < rUmb) return 'umbra';
  if (dPerp < rPen) return 'penumbra';
  return 'sunlit';
}

/**
 * Spherical-Earth ground visibility radius (km) for a satellite at `altKm`
 * seen above `minElevDeg` elevation mask.
 */
export function visibilityRadiusKm(altKm, minElevDeg = 0) {
  if (altKm <= 0) return 0;
  const elev = minElevDeg * DEG;
  const ratio = (EARTH_RADIUS_MEAN / (EARTH_RADIUS_MEAN + altKm)) * Math.cos(elev);
  const centralAngle = Math.acos(Math.min(1, Math.max(-1, ratio))) - elev;
  return Math.max(0, EARTH_RADIUS_MEAN * centralAngle);
}

/** Format Local Solar Time (HH:MM) at a given longitude and UTC Date. */
export function localSolarTime(lonDeg, date) {
  const utcH =
    date.getUTCHours() +
    date.getUTCMinutes() / 60 +
    date.getUTCSeconds() / 3600;
  const lst = ((utcH + lonDeg / 15) % 24 + 24) % 24;
  const h = Math.floor(lst);
  const m = Math.floor((lst - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Solar elevation angle (deg) for a ground observer at (latDeg, lonDeg). */
export function solarElevationDeg(latDeg, lonDeg, date) {
  const sun = sunPositionEci(date);
  const gmst = satellite.gstime(date);
  const sunEcf = satellite.eciToEcf(sun, gmst);
  const obs = { latitude: latDeg * DEG, longitude: lonDeg * DEG, height: 0 };
  const look = satellite.ecfToLookAngles(obs, sunEcf);
  return look.elevation * RAD;
}

export class SatelliteOrbit {
  constructor(record) {
    this.record = record;
    this.setTle(record.tle1, record.tle2);
  }

  setTle(tle1, tle2) {
    this.satrec = satellite.twoline2satrec(tle1, tle2);
    if (this.satrec.error !== 0) {
      throw new Error(`Bad TLE for ${this.record.name} (error ${this.satrec.error})`);
    }
    this._tle2 = tle2;
  }

  /** ECEF position in meters at the given JS Date, or null if SGP4 fails. */
  positionEcf(date) {
    const pv = satellite.propagate(this.satrec, date);
    if (!pv?.position) return null;
    const ecf = satellite.eciToEcf(pv.position, satellite.gstime(date));
    return { x: ecf.x * 1000, y: ecf.y * 1000, z: ecf.z * 1000 };
  }

  /** Full live state: geodetic position, velocity, dynamics, eclipse, footprint, Norway proximity. */
  state(date) {
    const pv = satellite.propagate(this.satrec, date);
    if (!pv?.position) return null;
    const gmst = satellite.gstime(date);
    const geo = satellite.eciToGeodetic(pv.position, gmst);
    const lat = satellite.degreesLat(geo.latitude);
    const lon = satellite.degreesLong(geo.longitude);
    const altKm = geo.height;
    const v = pv.velocity;
    const velocityKmS = Math.hypot(v.x, v.y, v.z);

    // Finite-difference 1 s ahead for vertical speed, heading, ground speed, ascending/descending.
    const nextDate = new Date(date.getTime() + 1000);
    const pv2 = satellite.propagate(this.satrec, nextDate);
    let verticalSpeedMS = 0;
    let groundSpeedKmS = 0;
    let headingDeg = 0;
    let ascending = true;

    if (pv2?.position) {
      const geo2 = satellite.eciToGeodetic(pv2.position, satellite.gstime(nextDate));
      const lat2 = satellite.degreesLat(geo2.latitude);
      const lon2 = satellite.degreesLong(geo2.longitude);
      verticalSpeedMS = (geo2.height - altKm) * 1000;
      ascending = lat2 >= lat;
      headingDeg = initialBearingDeg(lat, lon, lat2, lon2);
      groundSpeedKmS = haversineKm(lat, lon, lat2, lon2);
    }

    const r = EARTH_RADIUS_MEAN + Math.max(0, altKm);
    const cosLambda = Math.min(1, EARTH_RADIUS_MEAN / r);
    const footprintRadiusKm = EARTH_RADIUS_MEAN * Math.acos(cosLambda);
    const horizonRangeKm = Math.sqrt(Math.max(0, r * r - EARTH_RADIUS_MEAN * EARTH_RADIUS_MEAN));
    const earthCoveragePct = 50 * (1 - cosLambda);

    return {
      latitude: lat,
      longitude: lon,
      altitudeKm: altKm,
      velocityKmS,
      groundSpeedKmS,
      verticalSpeedMS,
      headingDeg,
      ascending,
      footprintRadiusKm,
      horizonRangeKm,
      earthCoveragePct,
      illumination: eclipseState(pv.position, date),
      localSolarTime: localSolarTime(lon, date),
      norway: norwayProximity(lat, lon),
    };
  }

  /** Orbital elements derived from the TLE itself (not time-varying). */
  elements() {
    const s = this.satrec;
    const nRadS = s.no / 60; // mean motion: rad/min → rad/s
    const a = Math.cbrt(MU / (nRadS * nRadS)); // semi-major axis, km
    const inclinationDeg = s.inclo * RAD;
    const periodMin = (2 * Math.PI) / s.no;
    const apogeeKm = a * (1 + s.ecco) - EARTH_RADIUS_EQ;
    const perigeeKm = a * (1 - s.ecco) - EARTH_RADIUS_EQ;
    const meanMotionRevDay = (s.no * 1440) / (2 * Math.PI);

    // Revolution number at epoch (columns 64-68 of TLE line 2).
    const revStr = this._tle2 ? this._tle2.slice(63, 68).trim() : '';
    const revNumber = revStr ? Number(revStr) : null;

    let orbitRegime = 'LEO';
    if (periodMin > 1300 && s.ecco < 0.05 && inclinationDeg < 5) orbitRegime = 'GEO';
    else if (s.ecco > 0.25) orbitRegime = 'HEO';
    else if (perigeeKm > 2000) orbitRegime = 'MEO';
    else if (inclinationDeg >= 95.5 && inclinationDeg <= 101.5) orbitRegime = 'SSO';
    else if (inclinationDeg >= 80) orbitRegime = 'POLAR';

    return {
      inclinationDeg,
      eccentricity: s.ecco,
      periodMin,
      apogeeKm,
      perigeeKm,
      semiMajorAxisKm: a,
      raanDeg: ((s.nodeo * RAD) % 360 + 360) % 360,
      argPerigeeDeg: ((s.argpo * RAD) % 360 + 360) % 360,
      meanAnomalyDeg: ((s.mo * RAD) % 360 + 360) % 360,
      meanMotionRevDay,
      revNumber: Number.isFinite(revNumber) ? revNumber : null,
      bstar: s.bstar,
      epoch: sgp4EpochToDate(s),
      orbitRegime,
    };
  }

  /**
   * Look angles & RF link telemetry from a ground observer to this satellite.
   * @param {{longitude:number, latitude:number, height:number}} observerGd rad/rad/km
   * @param {Date} date
   */
  lookAngles(observerGd, date) {
    const pv = satellite.propagate(this.satrec, date);
    if (!pv?.position) return null;
    const ecf = satellite.eciToEcf(pv.position, satellite.gstime(date));
    const look = satellite.ecfToLookAngles(observerGd, ecf);

    // Range rate via 1-second forward difference (negative = approaching).
    let rangeRateKmS = 0;
    const d2 = new Date(date.getTime() + 1000);
    const pv2 = satellite.propagate(this.satrec, d2);
    if (pv2?.position) {
      const ecf2 = satellite.eciToEcf(pv2.position, satellite.gstime(d2));
      const look2 = satellite.ecfToLookAngles(observerGd, ecf2);
      rangeRateKmS = look2.rangeSat - look.rangeSat;
    }

    return {
      elevationDeg: look.elevation * RAD,
      azimuthDeg: ((look.azimuth * RAD) % 360 + 360) % 360,
      rangeKm: look.rangeSat,
      rangeRateKmS,
      lightTimeMs: (look.rangeSat / SPEED_OF_LIGHT_KMS) * 1000,
    };
  }

  /**
   * Adaptive angular-step SGP4 sampling in TEME (ECI) split cleanly at `now`.
   *
   * Stepping by equal orbital angle `dθ` (instead of equal time) automatically
   * puts high vertex density through sharp perigee curves on highly eccentric
   * orbits (like ASBM-1/2 with e ≈ 0.56) while keeping circular LEO orbits
   * light and uniform. Both `past` (ending at exact `now`) and `future`
   * (starting at exact `now`) meet at the satellite's exact live position with
   * zero closure distortion.
   */
  sampleSpaceTrail(now, { pastPeriods = 0.5, futurePeriods = 0.55, pointsPerOrbit = 220 } = {}) {
    const periodMs = ((2 * Math.PI) / this.satrec.no) * 60 * 1000;
    const targetDTheta = (2 * Math.PI) / pointsPerOrbit;
    const minStepMs = Math.max(2000, periodMs / 1800);
    const maxStepMs = periodMs / 140;

    const march = (direction, spanMs) => {
      const pts = [];
      let elapsed = 0;
      const t0 = now.getTime();
      let guard = 0;

      while (elapsed <= spanMs && guard++ < 900) {
        const t = t0 + direction * elapsed;
        const pv = satellite.propagate(this.satrec, new Date(t));
        if (!pv?.position || !pv?.velocity) break;

        const p = pv.position;
        const v = pv.velocity;
        pts.push({ x: p.x * 1000, y: p.y * 1000, z: p.z * 1000, t });

        if (elapsed >= spanMs) break;

        // Instantaneous angular velocity ω = |r × v| / |r|² (rad/s)
        const r2 = p.x * p.x + p.y * p.y + p.z * p.z;
        const cx = p.y * v.z - p.z * v.y;
        const cy = p.z * v.x - p.x * v.z;
        const cz = p.x * v.y - p.y * v.x;
        const omega = Math.hypot(cx, cy, cz) / Math.max(1, r2);
        const dtMs = omega > 1e-8
          ? Math.min(maxStepMs, Math.max(minStepMs, (targetDTheta / omega) * 1000))
          : maxStepMs;

        elapsed = Math.min(spanMs, elapsed + dtMs);
      }
      return pts;
    };

    const pastRev = march(-1, pastPeriods * periodMs);
    const past = pastRev.reverse();
    const future = march(1, futurePeriods * periodMs);

    return { past, future, periodMs };
  }

  /**
   * Backwards-compatible wrapper (single closed-ish ECI array).
   */
  samplePath(now, samples = 240) {
    const { past, future } = this.sampleSpaceTrail(now, {
      pastPeriods: 0.5,
      futurePeriods: 0.5,
      pointsPerOrbit: samples,
    });
    return { eci: [...past, ...future.slice(1)] };
  }

  /**
   * True Earth-fixed ground track (sub-satellite latitude/longitude including
   * Earth's rotation at each sample timestamp), split cleanly at ±180° so
   * there are never horizontal wrap-around streaks across the globe.
   */
  sampleGroundTrack(now, { pastPeriods = 0.65, futurePeriods = 1.25, pointsPerOrbit = 180 } = {}) {
    const periodMs = ((2 * Math.PI) / this.satrec.no) * 60 * 1000;
    const targetDTheta = (2 * Math.PI) / pointsPerOrbit;
    const minStepMs = Math.max(3000, periodMs / 1200);
    const maxStepMs = periodMs / 110;

    const marchGeo = (direction, spanMs) => {
      const pts = [];
      let elapsed = 0;
      const t0 = now.getTime();
      let guard = 0;

      while (elapsed <= spanMs && guard++ < 800) {
        const t = t0 + direction * elapsed;
        const d = new Date(t);
        const pv = satellite.propagate(this.satrec, d);
        if (!pv?.position || !pv?.velocity) break;

        const geo = satellite.eciToGeodetic(pv.position, satellite.gstime(d));
        pts.push({
          lat: satellite.degreesLat(geo.latitude),
          lon: satellite.degreesLong(geo.longitude),
          t,
        });

        if (elapsed >= spanMs) break;
        const p = pv.position;
        const v = pv.velocity;
        const r2 = p.x * p.x + p.y * p.y + p.z * p.z;
        const cx = p.y * v.z - p.z * v.y;
        const cy = p.z * v.x - p.x * v.z;
        const cz = p.x * v.y - p.y * v.x;
        const omega = Math.hypot(cx, cy, cz) / Math.max(1, r2);
        const dtMs = omega > 1e-8
          ? Math.min(maxStepMs, Math.max(minStepMs, (targetDTheta / omega) * 1000))
          : maxStepMs;
        elapsed = Math.min(spanMs, elapsed + dtMs);
      }
      return pts;
    };

    const pastRaw = marchGeo(-1, pastPeriods * periodMs).reverse();
    const futureRaw = marchGeo(1, futurePeriods * periodMs);

    return {
      pastSegments: splitAntimeridian(pastRaw),
      futureSegments: splitAntimeridian(futureRaw),
    };
  }

  /**
   * Sample altitude over one full orbit centered on `now` for telemetry sparklines,
   * plus locate instantaneous apogee & perigee points in ECI (meters).
   */
  sampleOrbitProfile(now, samples = 120) {
    const periodMs = ((2 * Math.PI) / this.satrec.no) * 60 * 1000;
    const points = [];
    let apogee = null;
    let perigee = null;

    for (let i = 0; i <= samples; i++) {
      const frac = i / samples; // 0..1, 0.5 = now
      const t = now.getTime() + (frac - 0.5) * periodMs;
      const d = new Date(t);
      const pv = satellite.propagate(this.satrec, d);
      if (!pv?.position) continue;
      const geo = satellite.eciToGeodetic(pv.position, satellite.gstime(d));
      const altKm = geo.height;
      const eci = {
        x: pv.position.x * 1000,
        y: pv.position.y * 1000,
        z: pv.position.z * 1000,
      };
      points.push({ frac, altKm, t });

      if (!apogee || altKm > apogee.altKm) apogee = { altKm, eci, t };
      if (!perigee || altKm < perigee.altKm) perigee = { altKm, eci, t };
    }
    return { points, apogee, perigee, periodMs };
  }

  /**
   * Predict upcoming passes over an observer above `minElevDeg`.
   * For GEO satellites returns `{ continuous: true/false, ... }`.
   */
  predictPasses(observerGd, startDate, { hours = 24, minElevDeg = 5, maxPasses = 4 } = {}) {
    const el = this.elements();
    if (el.orbitRegime === 'GEO') {
      const look = this.lookAngles(observerGd, startDate);
      if (!look) return { continuous: false, passes: [] };
      return {
        continuous: look.elevationDeg >= minElevDeg,
        currentLook: look,
        passes: [],
      };
    }

    const periodSec = el.periodMin * 60;
    const stepMs = Math.round(Math.max(20, Math.min(180, periodSec / 65)) * 1000);
    const tStart = startDate.getTime();
    const tEnd = tStart + hours * 3600 * 1000;

    const elevAt = (tMs) => {
      const d = new Date(tMs);
      const pv = satellite.propagate(this.satrec, d);
      if (!pv?.position) return -90;
      const ecf = satellite.eciToEcf(pv.position, satellite.gstime(d));
      return satellite.ecfToLookAngles(observerGd, ecf).elevation * RAD;
    };

    const refineCrossing = (tA, tB, rising) => {
      let lo = tA;
      let hi = tB;
      for (let i = 0; i < 10; i++) {
        const mid = (lo + hi) / 2;
        const above = elevAt(mid) >= minElevDeg;
        if (rising ? above : !above) hi = mid;
        else lo = mid;
      }
      return (lo + hi) / 2;
    };

    const passes = [];
    let prevT = tStart;
    let prevE = elevAt(prevT);
    let inPass = prevE >= minElevDeg;
    let passAos = inPass ? tStart : null;
    let passMaxE = inPass ? prevE : -90;
    let passMaxT = inPass ? tStart : null;

    for (let t = tStart + stepMs; t <= tEnd && passes.length < maxPasses; t += stepMs) {
      const e = elevAt(t);

      if (!inPass && e >= minElevDeg) {
        inPass = true;
        passAos = refineCrossing(prevT, t, true);
        passMaxE = e;
        passMaxT = t;
      } else if (inPass) {
        if (e > passMaxE) {
          passMaxE = e;
          passMaxT = t;
        }
        if (e < minElevDeg) {
          const los = refineCrossing(prevT, t, false);
          // Refine peak elevation around passMaxT
          let lo = Math.max(passAos, passMaxT - stepMs);
          let hi = Math.min(los, passMaxT + stepMs);
          for (let i = 0; i < 8; i++) {
            const m1 = lo + (hi - lo) / 3;
            const m2 = hi - (hi - lo) / 3;
            if (elevAt(m1) < elevAt(m2)) lo = m1;
            else hi = m2;
          }
          const tca = (lo + hi) / 2;
          const maxElevDeg = elevAt(tca);

          passes.push({
            aos: new Date(passAos),
            tca: new Date(tca),
            los: new Date(los),
            maxElevDeg,
            durationSec: Math.max(0, (los - passAos) / 1000),
            inProgress: passAos === tStart && prevE >= minElevDeg && passes.length === 0 && (tStart === passAos),
          });
          inPass = false;
        }
      }

      prevT = t;
      prevE = e;
    }

    // If still in a pass at window end (e.g. long HEO pass), close it cleanly.
    if (inPass && passes.length < maxPasses) {
      passes.push({
        aos: new Date(passAos),
        tca: new Date(passMaxT),
        los: new Date(tEnd),
        maxElevDeg: passMaxE,
        durationSec: (tEnd - passAos) / 1000,
        inProgress: passAos === tStart,
      });
    }

    return { continuous: false, passes };
  }
}

/**
 * Split a sequence of `{lat, lon}` points into clean segments wherever the
 * track crosses the ±180° antimeridian, interpolating the exact crossing latitude.
 */
export function splitAntimeridian(pts) {
  if (!pts.length) return [];
  const segments = [];
  let current = [pts[0]];

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dLon = b.lon - a.lon;

    if (Math.abs(dLon) > 180) {
      // Crossing the date line
      const signA = a.lon >= 0 ? 180 : -180;
      const signB = -signA;
      const wrappedDelta = dLon > 0 ? dLon - 360 : dLon + 360;
      const distToEdge = signA - a.lon;
      const frac = Math.abs(wrappedDelta) > 1e-9
        ? Math.min(1, Math.max(0, distToEdge / wrappedDelta))
        : 0.5;
      const crossLat = a.lat + (b.lat - a.lat) * frac;

      current.push({ lat: crossLat, lon: signA });
      if (current.length >= 2) segments.push(current);
      current = [{ lat: crossLat, lon: signB }, b];
    } else {
      current.push(b);
    }
  }

  if (current.length >= 2) segments.push(current);
  return segments;
}

function initialBearingDeg(lat1Deg, lon1Deg, lat2Deg, lon2Deg) {
  const φ1 = lat1Deg * DEG;
  const φ2 = lat2Deg * DEG;
  const Δλ = (lon2Deg - lon1Deg) * DEG;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * RAD) % 360 + 360) % 360;
}

function haversineKm(lat1Deg, lon1Deg, lat2Deg, lon2Deg) {
  const φ1 = lat1Deg * DEG;
  const φ2 = lat2Deg * DEG;
  const dφ = (lat2Deg - lat1Deg) * DEG;
  const dλ = (lon2Deg - lon1Deg) * DEG;
  const a =
    Math.sin(dφ / 2) ** 2 +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(dλ / 2) ** 2;
  return 2 * EARTH_RADIUS_MEAN * Math.asin(Math.min(1, Math.sqrt(a)));
}

function inBox(lat, lon, box, margin = 0) {
  return (
    lat >= box.latMin - margin && lat <= box.latMax + margin &&
    lon >= box.lonMin - margin && lon <= box.lonMax + margin
  );
}

/** 'over' | 'near' | 'no' relative to Norwegian territory. */
export function norwayProximity(lat, lon) {
  if (NORWAY_BOXES.some((b) => inBox(lat, lon, b))) return 'over';
  if (NORWAY_BOXES.some((b) => inBox(lat, lon, b, NEAR_MARGIN))) return 'near';
  return 'no';
}

function sgp4EpochToDate(satrec) {
  // jdsatepoch(+F) is the TLE epoch as a Julian date (UTC).
  const jd = satrec.jdsatepoch + (satrec.jdsatepochF ?? 0);
  return new Date((jd - 2440587.5) * 86400 * 1000);
}
