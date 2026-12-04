// Accuracy self-test for the SGP4 propagation pipeline. Runs the REAL app
// module (js/orbit/propagator.js) in Node with the vendored satellite.js.
//
//   node scripts/test-accuracy.mjs
//
// Checks, per satellite in the bundled snapshot:
//   1. propagation succeeds and geodetic values are physical
//   2. derived elements match the independent SATCAT catalog values
//   3. GEO sats (Thor) are stationary in the fixed frame near 1°W / 0°N
//   4. LEO ground speed and altitude are in the physically correct range

import { readFile } from 'node:fs/promises';
import satellitejs from 'satellite.js';

globalThis.satellite = satellitejs; // the browser gets this from the UMD bundle
const { SatelliteOrbit, visibilityRadiusKm } = await import('../js/orbit/propagator.js');
const { buildLaunchSimulation } = await import('../js/orbit/launch.js');

const snapshot = JSON.parse(await readFile(new URL('../data/fallback-satellites.json', import.meta.url)));
const res = await fetch('https://celestrak.org/satcat/records.php?GROUP=active&FORMAT=JSON');
const satcat = res.ok ? await res.json() : [];
const catalog = new Map(satcat.map((r) => [r.NORAD_CAT_ID, r]));

let failures = 0;
const check = (name, cond, detail) => {
  if (!cond) {
    failures++;
    console.log(`  FAIL ${name}: ${detail}`);
  }
};

const now = new Date();
for (const rec of snapshot.satellites) {
  console.log(`${rec.name} (${rec.noradId})`);
  const orbit = new SatelliteOrbit(rec);
  const s = orbit.state(now);
  const el = orbit.elements();

  check('propagates', s !== null, 'SGP4 returned null');
  if (!s) continue;

  check('lat range', Math.abs(s.latitude) <= 90, s.latitude);
  check('lon range', Math.abs(s.longitude) <= 180, s.longitude);
  check(
    'alt vs TLE-derived perigee/apogee',
    s.altitudeKm > el.perigeeKm - 80 && s.altitudeKm < el.apogeeKm + 80,
    `alt ${s.altitudeKm.toFixed(0)} outside [${el.perigeeKm.toFixed(0)}, ${el.apogeeKm.toFixed(0)}]`,
  );

  // Compare TLE-derived elements against the independent SATCAT record.
  const cat = catalog.get(rec.noradId);
  if (cat) {
    check('period vs SATCAT', Math.abs(el.periodMin - cat.PERIOD) < 1.5, `${el.periodMin.toFixed(1)} vs ${cat.PERIOD}`);
    check('inclination vs SATCAT', Math.abs(el.inclinationDeg - cat.INCLINATION) < 0.3, `${el.inclinationDeg.toFixed(2)} vs ${cat.INCLINATION}`);
    check('apogee vs SATCAT', Math.abs(el.apogeeKm - cat.APOGEE) < 25, `${el.apogeeKm.toFixed(0)} vs ${cat.APOGEE}`);
    check('perigee vs SATCAT', Math.abs(el.perigeeKm - cat.PERIGEE) < 25, `${el.perigeeKm.toFixed(0)} vs ${cat.PERIGEE}`);
  }

  if (rec.name.startsWith('THOR')) {
    // Telenor GEO fleet: ~1°W, equatorial, and fixed-frame stationary.
    check('GEO longitude ≈ 1°W', Math.abs(s.longitude - -0.8) < 1.2, s.longitude);
    check('GEO latitude ≈ 0', Math.abs(s.latitude) < 0.2, s.latitude);
    check('GEO altitude ≈ 35786 km', Math.abs(s.altitudeKm - 35786) < 120, s.altitudeKm);
    const p1 = orbit.positionEcf(now);
    const p2 = orbit.positionEcf(new Date(now.getTime() + 3600e3));
    const driftKm = Math.hypot(p2.x - p1.x, p2.y - p1.y, p2.z - p1.z) / 1000;
    check('GEO stationary in ECEF', driftKm < 120, `${driftKm.toFixed(1)} km drift/hour`);
  } else if (el.periodMin < 130) {
    // LEO: orbital speed ~7.5 km/s.
    check('LEO velocity', s.velocityKmS > 7.2 && s.velocityKmS < 8.0, s.velocityKmS);
  }

  const state = `    → ${s.latitude.toFixed(2)}°, ${s.longitude.toFixed(2)}°, ${s.altitudeKm.toFixed(0)} km, ${s.velocityKmS.toFixed(2)} km/s, ${s.illumination}, ${el.orbitRegime}, Norway: ${s.norway}`;
  console.log(state);

  // Verify new telemetry fields & adaptive space trail continuity
  check('footprint > 0', s.footprintRadiusKm > 500, s.footprintRadiusKm);
  check('visibilityRadius 5° < 0°', visibilityRadiusKm(s.altitudeKm, 5) < visibilityRadiusKm(s.altitudeKm, 0), s.altitudeKm);
  check('illumination valid', ['sunlit', 'penumbra', 'umbra'].includes(s.illumination), s.illumination);
  const trail = orbit.sampleSpaceTrail(now);
  check('trail past/future present', trail.past.length >= 20 && trail.future.length >= 20, `${trail.past.length}/${trail.future.length}`);
  const lastPast = trail.past[trail.past.length - 1];
  const firstFut = trail.future[0];
  check(
    'trail anchored at exact now',
    Math.hypot(lastPast.x - firstFut.x, lastPast.y - firstFut.y, lastPast.z - firstFut.z) < 1,
    'junction mismatch',
  );

  // Verify antimeridian ground track never jumps > 180° inside a segment
  if (el.orbitRegime !== 'GEO') {
    const gt = orbit.sampleGroundTrack(now);
    let maxJump = 0;
    for (const seg of [...gt.pastSegments, ...gt.futureSegments]) {
      for (let i = 1; i < seg.length; i++) {
        maxJump = Math.max(maxJump, Math.abs(seg[i].lon - seg[i - 1].lon));
      }
    }
    check('ground track antimeridian split', maxJump <= 180.01, `max dLon ${maxJump.toFixed(1)}°`);
  }

  // Verify launch simulation builds clean finite 3D trajectory for every satellite
  const sim = buildLaunchSimulation(rec, el);
  const s0 = sim.sampleAt(0);
  const sMid = sim.sampleAt(0.5);
  const sEnd = sim.sampleAt(1);
  check('launch sim finite & rising', Number.isFinite(s0.altKm) && Number.isFinite(sMid.altKm) && sEnd.altKm > 200, `${s0.altKm}→${sEnd.altKm}`);
  check('launch sim starts at launch site', Math.abs(s0.lat - sim.site.lat) < 0.2, `${s0.lat.toFixed(2)} vs ${sim.site.lat}`);
}

// Verify pass predictor over SvalSat (78.23°N, 15.39°E) for a polar satellite
const polarRec = snapshot.satellites.find((r) => r.name.includes('NORSAT'));
if (polarRec) {
  const svalsatGd = { longitude: (15.39 * Math.PI) / 180, latitude: (78.23 * Math.PI) / 180, height: 0.45 };
  const pred = new SatelliteOrbit(polarRec).predictPasses(svalsatGd, now, { hours: 12, minElevDeg: 5, maxPasses: 3 });
  check('SvalSat polar pass predictor finds passes', pred.passes.length >= 1, `found ${pred.passes.length}`);
  if (pred.passes.length) {
    console.log(`\nNext SvalSat pass for ${polarRec.name}: AOS ${pred.passes[0].aos.toISOString()}, maxEl ${pred.passes[0].maxElevDeg.toFixed(1)}°`);
  }
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
