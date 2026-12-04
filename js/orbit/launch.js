// Physics-grounded 3D Launch & Orbital Insertion trajectory model.
//
// Builds a continuous, multi-phase 3D trajectory starting from a satellite's
// real SATCAT launch site (Vandenberg, Cape Canaveral, Kourou, Baikonur,
// Sriharikota, Andøya …) and inserting into its actual orbital regime:
//   - 'sso' : Polar / Sun-Synchronous LEO (~97.5° inclination, ~500-600 km)
//   - 'geo' : Geostationary Transfer Orbit (GTO) -> Apogee kick & plane change -> GEO (35,786 km, ~1°W)
//   - 'heo' : Critical-inclination (63.4°) ascent -> HEO Transfer -> 16h Three-Apogee Arctic orbit (ASBM)
//
// Pure math (no DOM / Cesium dependency) so it can be unit-tested in Node.

import { EARTH_RADIUS_MEAN, MU } from './propagator.js';
import { launchInfoFor } from '../data/launches.js';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const R_E = EARTH_RADIUS_MEAN; // km

// ── 3D Vector helpers (km) ─────────────────────────────────────────────────
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const norm = (a) => Math.hypot(a.x, a.y, a.z);
const unit = (a) => {
  const n = norm(a) || 1;
  return { x: a.x / n, y: a.y / n, z: a.z / n };
};

function geodeticToUnit(latDeg, lonDeg) {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  return {
    x: Math.cos(lat) * Math.cos(lon),
    y: Math.cos(lat) * Math.sin(lon),
    z: Math.sin(lat),
  };
}

function ecfKmToGeo(p) {
  const r = norm(p);
  const lat = Math.asin(Math.max(-1, Math.min(1, p.z / r))) * RAD;
  const lon = Math.atan2(p.y, p.x) * RAD;
  return { lat, lon, altKm: Math.max(0, r - R_E) };
}

/** Local East/North unit basis at (latDeg, lonDeg), returning launch tangent at azimuthDeg. */
function launchBasis(latDeg, lonDeg, azimuthDeg) {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const az = azimuthDeg * DEG;
  const uR = geodeticToUnit(latDeg, lonDeg);
  const uE = { x: -Math.sin(lon), y: Math.cos(lon), z: 0 };
  const uN = {
    x: -Math.sin(lat) * Math.cos(lon),
    y: -Math.sin(lat) * Math.sin(lon),
    z: Math.cos(lat),
  };
  const uT = unit(add(scale(uE, Math.sin(az)), scale(uN, Math.cos(az))));
  const uH = unit(cross(uR, uT)); // orbital angular momentum normal
  return { uR, uT, uH };
}

/** Keplerian radius (km) at true anomaly nu for perigee rp & apogee ra (km from Earth center). */
function keplerR(rp, ra, nu) {
  const a = 0.5 * (rp + ra);
  const e = (ra - rp) / (ra + rp);
  return (a * (1 - e * e)) / (1 + e * Math.cos(nu));
}

/** Vis-viva orbital speed (km/s) at radius r (km) on orbit (rp, ra). */
function visViva(r, rp, ra) {
  const a = 0.5 * (rp + ra);
  return Math.sqrt(Math.max(0, MU * (2 / r - 1 / a)));
}

/** Smoothstep easing 0..1. */
function smoothstep(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

/** Format Mission Elapsed Time cleanly (T+02:34 or T+14h 20m). */
export function formatMet(sec) {
  if (sec < 7200) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `T+${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `T+${h}h ${String(m).padStart(2, '0')}m`;
}

/**
 * Compute launch azimuth from pad latitude `latDeg` to achieve target `inclDeg`.
 * For polar/SSO launches from Vandenberg or Cape Canaveral, picks the real southward corridor.
 */
function launchAzimuthDeg(latDeg, inclDeg, preferSouth) {
  const cosI = Math.cos(inclDeg * DEG);
  const cosLat = Math.max(0.05, Math.cos(latDeg * DEG));
  const sinAz = Math.max(-0.995, Math.min(0.995, cosI / cosLat));
  const azNorth = Math.asin(sinAz) * RAD; // -90..+90
  if (preferSouth) return ((180 - azNorth) % 360 + 360) % 360;
  return ((azNorth) % 360 + 360) % 360;
}

/**
 * Build a complete Launch & Orbit Insertion mission simulation for a satellite.
 */
export function buildLaunchSimulation(record, elements) {
  const info = launchInfoFor(record, elements);
  const site = info.site;
  const profile = info.profile; // 'sso' | 'geo' | 'heo'

  if (profile === 'geo') return buildGeoProfile(record, elements, info, site);
  if (profile === 'heo') return buildHeoProfile(record, elements, info, site);
  return buildSsoProfile(record, elements, info, site);
}

// ── Profile A: Polar / Sun-Synchronous LEO (NorSat, HYPSO, Arvaker, AISSat, AWS) ──
function buildSsoProfile(record, elements, info, site) {
  const targetAlt = Math.max(320, Math.min(1200, (elements.apogeeKm + elements.perigeeKm) / 2));
  const parkPerigee = Math.min(210, targetAlt * 0.45);
  const incl = elements.inclinationDeg;
  // Vandenberg & Cape launch south for polar/SSO; Kourou & Baikonur launch north!
  const preferSouth = site.code === 'AFWTR' || site.code === 'AFETR';
  const az = launchAzimuthDeg(site.lat, incl, preferSouth);
  const { uR, uT } = launchBasis(site.lat, site.lon, az);

  const rpPark = R_E + parkPerigee;
  const raTarget = R_E + targetAlt;

  // Parametric timeline u ∈ [0, 1] across 5 mission phases:
  //   0.00–0.16 : Stage 1 Ascent (Liftoff → MECO at ~72 km, θ: 0° → 3.2°)
  //   0.16–0.34 : Stage 2 Burn to Parking/Transfer Orbit (SECO-1 at perigee, θ: 3.2° → 20°)
  //   0.34–0.62 : Ballistic Coast to Target Apogee over Polar Region (θ: 20° → 200°)
  //   0.62–0.74 : Circularization Burn (SECO-2 at apogee, θ: 200° → 220°)
  //   0.74–1.00 : Payload Deployment & Operational SSO Orbit (θ: 220° → 580°)
  const phases = [
    {
      id: 'ascent',
      startU: 0.0,
      endU: 0.16,
      burning: true,
      color: '#ff6b4a',
      shortLabel: { no: '1. Oppskytning', en: '1. Liftoff' },
      stage: { no: '1. trinn (booster)', en: 'Stage 1 Booster' },
      title: {
        no: `Oppskytning fra ${site.name.no}`,
        en: `Liftoff from ${site.name.en}`,
      },
      explanation: {
        no: `Raketten (${info.vehicle}) letter vertikalt og legger seg raskt i en gravitasjonssving mot asimut ${az.toFixed(0)}° for å treffe ${incl.toFixed(1)}° banehelning. Ved ~70 km høyde og ~2,2 km/s slår førstetrinnet av (MECO) og separeres.`,
        en: `${info.vehicle} lifts off vertically and pitches into a gravity turn along azimuth ${az.toFixed(0)}° to match the ${incl.toFixed(1)}° orbital plane. Near 70 km altitude and ~2.2 km/s, Main Engine Cutoff (MECO) and stage separation occur.`,
      },
      whyNorway: {
        no: `For å nå ${incl.toFixed(1)}° solsynkron bane skytes raketten nesten rett over polene — da passerer satellitten over hele Norge og Svalbard hver eneste dag.`,
        en: `Reaching a ${incl.toFixed(1)}° sun-synchronous inclination requires launching nearly pole-to-pole, ensuring daily passes across Norway and Svalbard.`,
      },
    },
    {
      id: 'seco1',
      startU: 0.16,
      endU: 0.34,
      burning: true,
      color: '#ff9d47',
      shortLabel: { no: '2. Andretrinn', en: '2. Stage 2 Burn' },
      stage: { no: '2. trinn (vakuummotor)', en: 'Stage 2 Vacuum Engine' },
      title: {
        no: 'Nyttelastkåpe av & akselerasjon til banefart',
        en: 'Fairing Jettison & Orbit Insertion Burn',
      },
      explanation: {
        no: `Over atmosfæren (~110 km) kastes nesekåpen. Andretrinnet brenner i ca. 6 minutter til horisontal fart overstiger 7,6 km/s — nok til at satellitten «faller rundt jorden» i en elliptisk parkeringsbane (${Math.round(parkPerigee)} × ${Math.round(targetAlt)} km).`,
        en: `Above the atmosphere (~110 km), the payload fairing jettisons. Stage 2 fires for ~6 minutes until horizontal speed passes 7.6 km/s, entering an elliptical transfer orbit (${Math.round(parkPerigee)} × ${Math.round(targetAlt)} km).`,
      },
      whyNorway: {
        no: 'Å nå bane handler først og fremst om sideveis fart (~27 500 km/t), ikke bare høyde — først da balanserer sentrifugalkraften tyngdekraften.',
        en: 'Reaching orbit is mostly about sideways velocity (~27,500 km/h), not just height — balancing centrifugal motion against Earth’s gravity.',
      },
    },
    {
      id: 'coast',
      startU: 0.34,
      endU: 0.62,
      burning: false,
      color: '#59d7ff',
      shortLabel: { no: '3. Kystfase', en: '3. Polar Coast' },
      stage: { no: 'Øvre trinn (motor av)', en: 'Upper Stage Coast' },
      title: {
        no: 'Ballistisk kystfase mot apogeum',
        en: 'Ballistic Coast to Target Apogee',
      },
      explanation: {
        no: `Med motoren avslått glir øvre trinn halvveis rundt kloden fra laveste punkt (${Math.round(parkPerigee)} km) opp til høyeste punkt (${Math.round(targetAlt)} km) — en Hohmann-overføring som sparer store mengder drivstoff.`,
        en: `With the engine off, the upper stage coasts halfway around Earth from perigee (${Math.round(parkPerigee)} km) up to target apogee (${Math.round(targetAlt)} km) — a fuel-efficient Hohmann transfer.`,
      },
      whyNorway: {
        no: 'På polare baner gir hvert eneste omløp kontakt med KSATs bakkestasjoner på SvalSat (78°N) og TrollSat i Antarktis (72°S).',
        en: 'Polar transfer arcs sweep directly over KSAT’s pole-to-pole ground stations at SvalSat (78°N) and TrollSat in Antarctica (72°S).',
      },
    },
    {
      id: 'circularize',
      startU: 0.62,
      endU: 0.74,
      burning: true,
      color: '#ffd166',
      shortLabel: { no: '4. Sirkularisering', en: '4. Circularization' },
      stage: { no: '2. trinn (SECO-2)', en: 'Upper Stage (SECO-2)' },
      title: {
        no: `Sirkulariseringsbrenning ved ${Math.round(targetAlt)} km`,
        en: `Circularization Burn at ${Math.round(targetAlt)} km`,
      },
      explanation: {
        no: `Ved apogeum tennes motoren kort igjen (SECO-2) for å løfte perigeum fra ${Math.round(parkPerigee)} km opp til ${Math.round(targetAlt)} km, slik at banen blir stabil og nesten sirkulær.`,
        en: `At apogee, a brief reignition (SECO-2) raises perigee from ${Math.round(parkPerigee)} km up to ${Math.round(targetAlt)} km, locking in a stable near-circular orbit.`,
      },
      whyNorway: {
        no: `Ved ${incl.toFixed(1)}° inklinasjon gjør jordens flate ekvator (J2-effekten) at baneplanet dreier nøyaktig 0,986° per dag — like fort som jorden går rundt solen!`,
        en: `At ${incl.toFixed(1)}° inclination, Earth’s equatorial bulge (J2) precesses the orbit plane by exactly 0.986°/day — matching Earth’s motion around the Sun!`,
      },
    },
    {
      id: 'deploy',
      startU: 0.74,
      endU: 1.0,
      burning: false,
      color: '#3dffa2',
      shortLabel: { no: '5. Operativ bane', en: '5. Operational Orbit' },
      stage: { no: 'Satellitt frigjort', en: 'Payload Deployed' },
      title: {
        no: `Frigjøring i ${elements.orbitRegime}-bane (~${Math.round(targetAlt)} km)`,
        en: `Deployment into ${elements.orbitRegime} Orbit (~${Math.round(targetAlt)} km)`,
      },
      explanation: {
        no: `Satellitten frigjøres fra raketten, folder ut solcellepaneler og etablerer første kontakt med bakkestasjon. Omløpstiden er ${elements.periodMin.toFixed(1)} min (~${elements.meanMotionRevDay.toFixed(1)} runder/døgn).`,
        en: `The spacecraft separates, deploys solar arrays, and establishes first ground contact. Orbital period is ${elements.periodMin.toFixed(1)} min (~${elements.meanMotionRevDay.toFixed(1)} orbits/day).`,
      },
      whyNorway: {
        no: 'Solsynkron bane gir lik solbelysning hver gang satellitten passerer norske havområder, og SvalSat på 78°N kan laste ned data på så å si hvert eneste omløp.',
        en: 'A sun-synchronous orbit gives consistent lighting over Norwegian waters, while SvalSat at 78°N can downlink data on virtually every revolution.',
      },
    },
  ];

  function evalState(uRaw) {
    const u = Math.max(0, Math.min(1, uRaw));
    let thetaDeg;
    let altKm;
    let velKmS;
    let metSec;
    let deltaVPct;
    let phaseIndex;

    if (u <= 0.16) {
      phaseIndex = 0;
      const f = u / 0.16;
      thetaDeg = 3.2 * Math.pow(f, 1.85);
      altKm = 72 * Math.pow(f, 1.55);
      velKmS = 0.05 + 2.25 * Math.pow(f, 1.3);
      metSec = f * 150; // T+02:30
      deltaVPct = f * 30;
    } else if (u <= 0.34) {
      phaseIndex = 1;
      const f = (u - 0.16) / 0.18;
      thetaDeg = 3.2 + 16.8 * f;
      altKm = 72 + (parkPerigee - 72) * Math.sin(f * Math.PI * 0.5);
      velKmS = 2.3 + (visViva(rpPark, rpPark, raTarget) - 2.3) * smoothstep(f);
      metSec = 150 + f * 370; // T+08:40
      deltaVPct = 30 + f * 64;
    } else if (u <= 0.62) {
      phaseIndex = 2;
      const f = (u - 0.34) / 0.28;
      const nu = f * Math.PI; // perigee (0) → apogee (π)
      thetaDeg = 20 + f * 180;
      const r = keplerR(rpPark, raTarget, nu);
      altKm = r - R_E;
      velKmS = visViva(r, rpPark, raTarget);
      metSec = 520 + f * 2280; // T+46:40
      deltaVPct = 94;
    } else if (u <= 0.74) {
      phaseIndex = 3;
      const f = (u - 0.62) / 0.12;
      thetaDeg = 200 + f * 20;
      altKm = targetAlt;
      const vApTransfer = visViva(raTarget, rpPark, raTarget);
      const vCirc = Math.sqrt(MU / raTarget);
      velKmS = vApTransfer + (vCirc - vApTransfer) * smoothstep(f);
      metSec = 2800 + f * 320; // T+52:00
      deltaVPct = 94 + f * 6;
    } else {
      phaseIndex = 4;
      const f = (u - 0.74) / 0.26;
      thetaDeg = 220 + f * 360;
      altKm = targetAlt;
      velKmS = Math.sqrt(MU / raTarget);
      metSec = 3120 + f * elements.periodMin * 60;
      deltaVPct = 100;
    }

    const th = thetaDeg * DEG;
    const r = R_E + altKm;
    const posKm = add(scale(uR, r * Math.cos(th)), scale(uT, r * Math.sin(th)));
    const geo = ecfKmToGeo(posKm);

    return {
      u,
      posMeters: { x: posKm.x * 1000, y: posKm.y * 1000, z: posKm.z * 1000 },
      lat: geo.lat,
      lon: geo.lon,
      altKm,
      velKmS,
      metSec,
      metText: formatMet(metSec),
      deltaVPct,
      phaseIndex,
      phase: phases[phaseIndex],
    };
  }

  return finalizeSimulation({
    record,
    elements,
    info,
    site,
    profile: 'sso',
    phases,
    evalState,
    eventMarkers: [
      { u: 0.0, code: 'LIFTOFF', color: '#ff3b3d' },
      { u: 0.16, code: 'MECO', color: '#ff6b4a' },
      { u: 0.34, code: 'SECO-1', color: '#ff9d47' },
      { u: 0.68, code: 'SECO-2 CIRC', color: '#ffd166' },
      { u: 0.76, code: 'DEPLOY', color: '#3dffa2' },
    ],
    segmentDefs: [
      { id: 'ascent', u0: 0.0, u1: 0.34, steps: 80, color: '#ff6b4a', width: 3.6 },
      { id: 'transfer', u0: 0.34, u1: 0.74, steps: 110, color: '#59d7ff', width: 2.8 },
      { id: 'final', u0: 0.74, u1: 1.0, steps: 160, color: '#3dffa2', width: 3.0 },
    ],
  });
}

// ── Profile B: Geostationary Transfer Orbit → GEO (Thor 5, Thor 6, Thor 7) ──
function buildGeoProfile(record, elements, info, site) {
  const rGeo = R_E + 35786;
  const rPerGto = R_E + 250;
  // Launch due east (90°) from Kourou (5.2°N) or Baikonur (46°N) to maximize Earth spin boost
  const { uR, uT } = launchBasis(site.lat, site.lon, 90);

  // Equatorial basis aligned with the GTO apogee node so plane change hinges smoothly at apogee!
  const apogeeDirGto = scale(uR, -1); // at θ = 180° from launchpad
  const eqApogeeDir = unit({ x: apogeeDirGto.x, y: apogeeDirGto.y, z: 0 });
  const eqTangent = unit(cross({ x: 0, y: 0, z: 1 }, eqApogeeDir)); // eastward in equatorial plane

  const phases = [
    {
      id: 'ascent',
      startU: 0.0,
      endU: 0.14,
      burning: true,
      color: '#ff6b4a',
      shortLabel: { no: '1. Østlig start', en: '1. Eastward Launch' },
      stage: { no: '1. trinn + hjelperaketter', en: 'Core + Boosters' },
      title: {
        no: `Østlig oppskytning fra ${site.name.no}`,
        en: `Eastward Liftoff from ${site.name.en}`,
      },
      explanation: {
        no: `${info.vehicle} skyter rett østover for å få gratis fartshjelp fra jordrotasjonen (opptil 463 m/s ved ekvator). Jo nærmere ekvator oppskytningsbasen ligger, desto mindre energi trengs for å flate ut banen senere.`,
        en: `${info.vehicle} launches due east to harvest Earth’s rotational speed boost (up to 463 m/s near the equator). Launching closer to the equator drastically reduces the fuel needed to flatten the orbit later.`,
      },
      whyNorway: {
        no: `Telenors Thor-satellitter skal stå stille 35 786 km rett over ekvator ved ca. 1°V, slik at parabolantenner i hele Norge kan peke mot ett fast punkt på sørhimmelen.`,
        en: `Telenor’s Thor satellites must hover 35,786 km directly above the equator at ~1°W so satellite dishes across Norway stay permanently locked onto one spot in the southern sky.`,
      },
    },
    {
      id: 'gto-burn',
      startU: 0.14,
      endU: 0.28,
      burning: true,
      color: '#ff9d47',
      shortLabel: { no: '2. GTO-innskytning', en: '2. GTO Injection' },
      stage: { no: 'Øvre trinn (GTO)', en: 'Upper Stage (GTO)' },
      title: {
        no: 'Innskytning i geostasjonær overføringsbane (GTO)',
        en: 'Geostationary Transfer Orbit (GTO) Injection',
      },
      explanation: {
        no: 'Øvre trinn akselererer satellitten helt opp til ~10,2 km/s i lav høyde (~250 km). Den enorme farten slenger satellitten ut i en sterkt elliptisk GTO-bane (250 × 35 786 km) som når helt ut til geostasjonær høyde.',
        en: 'The upper stage accelerates past ~10.2 km/s at low altitude (~250 km). That huge velocity flings the spacecraft into a highly elliptical GTO (250 × 35,786 km) reaching all the way out to geostationary altitude.',
      },
      whyNorway: {
        no: 'Raketter leverer sjelden satellitter rett i GEO — i stedet slippes de i GTO, og satellittens egen motor gjør resten av klatringen.',
        en: 'Rockets rarely fly directly to GEO — they drop satellites into GTO, and the satellite’s onboard apogee thruster completes the climb.',
      },
    },
    {
      id: 'gto-coast',
      startU: 0.28,
      endU: 0.56,
      burning: false,
      color: '#59d7ff',
      shortLabel: { no: '3. Klatring til 35 786 km', en: '3. Climb to 35,786 km' },
      stage: { no: 'Satellitt i GTO', en: 'Spacecraft in GTO' },
      title: {
        no: '5 timers klatring opp til geostasjonær høyde',
        en: '5-Hour Climb to Geostationary Apogee',
      },
      explanation: {
        no: 'Satellitten klatrer ut av jordens tyngdefelt i over 5 timer mens farten faller fra 10,2 km/s ved perigeum ned til bare ~1,6 km/s ved apogeum (35 786 km) — akkurat som en ball kastet rett opp.',
        en: 'The satellite climbs out of Earth’s gravity well for over 5 hours as speed drops from 10.2 km/s at perigee to just ~1.6 km/s at apogee (35,786 km).',
      },
      whyNorway: {
        no: 'Ved apogeum går satellitten på sitt sakteste — derfor er det her det koster minst drivstoff å både endre banehelning ned til 0° og sirkularisere banen!',
        en: 'Because velocity is lowest at apogee, firing there requires the least propellant to simultaneously flatten inclination to 0° and circularize the orbit!',
      },
    },
    {
      id: 'apogee-kick',
      startU: 0.56,
      endU: 0.72,
      burning: true,
      color: '#ffd166',
      shortLabel: { no: '4. Apogeum-brenning', en: '4. Apogee Kick' },
      stage: { no: 'Apogeummotor (LAE)', en: 'Liquid Apogee Engine' },
      title: {
        no: 'Sirkularisering & planendring til ekvator (0°)',
        en: 'Circularization & Equatorial Plane Change (0°)',
      },
      explanation: {
        no: `Over flere omløp (dag 1–7) tenner satellitten sin egen apogeummotor ved 35 786 km. Perigeum løftes fra 250 km til 35 786 km, farten økes til 3,07 km/s, og helningen flates ut fra ${Math.abs(site.lat).toFixed(1)}° til 0,0° rett over ekvator.`,
        en: `Across several orbits (days 1–7), the onboard apogee engine fires at 35,786 km: raising perigee from 250 km to 35,786 km, boosting speed to 3.07 km/s, and flattening inclination from ${Math.abs(site.lat).toFixed(1)}° down to 0.0° over the equator.`,
      },
      whyNorway: {
        no: 'Først når inklinasjonen er 0° og banen er sirkulær ved 35 786 km står satellitten dønn stille i forhold til bakken — omløpstiden blir nøyaktig 23 t 56 min (ett stjernedøgn).',
        en: 'Only when inclination hits 0° and the orbit circularizes at 35,786 km does orbital period equal one sidereal day (23h 56m), locking the satellite over one longitude.',
      },
    },
    {
      id: 'geo-slot',
      startU: 0.72,
      endU: 1.0,
      burning: false,
      color: '#ffc46b',
      shortLabel: { no: '5. Geostasjonær (1°V)', en: '5. GEO Station (~1°W)' },
      stage: { no: 'Operativ i GEO', en: 'Operational GEO' },
      title: {
        no: 'Posisjonert i GEO-beltet ved ~1°V',
        en: 'Station-Keeping in the GEO Belt at ~1°W',
      },
      explanation: {
        no: 'Satellitten driver inn i sin tildelte posisjon ved 0,8°V, styrt fra Nittedal teleport. Derfra dekker den hele Europa, Nordsjøen og Fastlands-Norge døgnet rundt.',
        en: 'The spacecraft drifts into its assigned 0.8°W slot, controlled from Nittedal teleport. From here it covers Norway, the North Sea, and Europe 24/7.',
      },
      whyNorway: {
        no: 'Begrensningen til GEO i nord: Fra Svalbard (78°N) ligger ekvator under horisonten — det er nettopp derfor Norge også trengte ASBM-satellittene i høyelliptisk bane!',
        en: 'GEO’s northern limit: From Svalbard (78°N), the equator sits below the horizon — which is why Norway also needed the ASBM pair in highly elliptical polar orbit!',
      },
    },
  ];

  function evalState(uRaw) {
    const u = Math.max(0, Math.min(1, uRaw));
    let posKm;
    let velKmS;
    let metSec;
    let deltaVPct;
    let phaseIndex;

    if (u <= 0.14) {
      phaseIndex = 0;
      const f = u / 0.14;
      const th = (4.5 * Math.pow(f, 1.8)) * DEG;
      const r = R_E + 95 * Math.pow(f, 1.5);
      posKm = add(scale(uR, r * Math.cos(th)), scale(uT, r * Math.sin(th)));
      velKmS = 0.05 + 2.8 * Math.pow(f, 1.25);
      metSec = f * 180;
      deltaVPct = f * 24;
    } else if (u <= 0.28) {
      phaseIndex = 1;
      const f = (u - 0.14) / 0.14;
      const th = (4.5 + 15.5 * f) * DEG;
      const r = R_E + 95 + (250 - 95) * Math.sin(f * Math.PI * 0.5);
      posKm = add(scale(uR, r * Math.cos(th)), scale(uT, r * Math.sin(th)));
      velKmS = 2.85 + (visViva(rPerGto, rPerGto, rGeo) - 2.85) * smoothstep(f);
      metSec = 180 + f * 1400; // T+26:20
      deltaVPct = 24 + f * 52;
    } else if (u <= 0.56) {
      phaseIndex = 2;
      const f = (u - 0.28) / 0.28;
      const nu = f * Math.PI; // 0 → π (perigee to apogee)
      const th = (20 + f * 160) * DEG;
      const r = keplerR(rPerGto, rGeo, nu);
      posKm = add(scale(uR, r * Math.cos(th)), scale(uT, r * Math.sin(th)));
      velKmS = visViva(r, rPerGto, rGeo);
      metSec = 1580 + f * 18900; // ~5.7 hours to apogee
      deltaVPct = 76;
    } else if (u <= 0.72) {
      phaseIndex = 3;
      const f = (u - 0.56) / 0.16;
      // Smoothly transition from inclined GTO apogee into equatorial GEO ring
      const thEq = f * 55 * DEG;
      const dirStart = unit(add(scale(uR, Math.cos(Math.PI)), scale(uT, Math.sin(Math.PI))));
      const blendDir = unit(add(scale(dirStart, 1 - smoothstep(f)), scale(eqApogeeDir, smoothstep(f))));
      const tangDir = unit(add(scale(uT, -(1 - smoothstep(f))), scale(eqTangent, smoothstep(f))));
      const posUnit = unit(add(scale(blendDir, Math.cos(thEq)), scale(tangDir, Math.sin(thEq))));
      posKm = scale(posUnit, rGeo);
      const vGtoAp = visViva(rGeo, rPerGto, rGeo);
      const vGeo = Math.sqrt(MU / rGeo);
      velKmS = vGtoAp + (vGeo - vGtoAp) * smoothstep(f);
      metSec = 20480 + f * 43200; // ~18h (multi-burn compressed)
      deltaVPct = 76 + f * 24;
    } else {
      phaseIndex = 4;
      const f = (u - 0.72) / 0.28;
      const thEq = (55 + f * 360) * DEG;
      posKm = add(scale(eqApogeeDir, rGeo * Math.cos(thEq)), scale(eqTangent, rGeo * Math.sin(thEq)));
      velKmS = Math.sqrt(MU / rGeo);
      metSec = 63680 + f * 86164;
      deltaVPct = 100;
    }

    const geo = ecfKmToGeo(posKm);
    return {
      u,
      posMeters: { x: posKm.x * 1000, y: posKm.y * 1000, z: posKm.z * 1000 },
      lat: geo.lat,
      lon: geo.lon,
      altKm: geo.altKm,
      velKmS,
      metSec,
      metText: formatMet(metSec),
      deltaVPct,
      phaseIndex,
      phase: phases[phaseIndex],
    };
  }

  return finalizeSimulation({
    record,
    elements,
    info,
    site,
    profile: 'geo',
    phases,
    evalState,
    eventMarkers: [
      { u: 0.0, code: 'LIFTOFF', color: '#ff3b3d' },
      { u: 0.14, code: 'STAGE SEP', color: '#ff6b4a' },
      { u: 0.28, code: 'GTO INJECT', color: '#ff9d47' },
      { u: 0.56, code: 'APOGEE KICK', color: '#ffd166' },
      { u: 0.74, code: 'GEO 35,786 km', color: '#ffc46b' },
    ],
    segmentDefs: [
      { id: 'ascent', u0: 0.0, u1: 0.28, steps: 70, color: '#ff6b4a', width: 3.6 },
      { id: 'transfer', u0: 0.28, u1: 0.72, steps: 140, color: '#59d7ff', width: 2.8 },
      { id: 'final', u0: 0.72, u1: 1.0, steps: 160, color: '#ffc46b', width: 3.0 },
    ],
  });
}

// ── Profile C: Highly Elliptical Three-Apogee Arctic Orbit (ASBM-1 & ASBM-2) ──
function buildHeoProfile(record, elements, info, site) {
  const incl = elements.inclinationDeg || 63.0;
  const targetPer = Math.max(2000, elements.perigeeKm || 7800);
  const targetApo = Math.max(20000, elements.apogeeKm || 43800);
  const rPark = R_E + 260;
  const rPerOp = R_E + targetPer;
  const rApoOp = R_E + targetApo;

  // Build exact 63°-inclination plane passing over Vandenberg AND peaking apogee over the Arctic!
  // Vandenberg launches SSE into 63.4° inclination; southern perigee puts apogee directly over the High North.
  const az = launchAzimuthDeg(site.lat, incl, true);
  const { uR, uT } = launchBasis(site.lat, site.lon, az);

  // Locate the northernmost point in this orbital plane (where z is maximal → Arctic apogee!)
  // z(θ) = uR.z cos(θ) + uT.z sin(θ) is maximized at θ_north = atan2(uT.z, uR.z)
  let thetaNorth = Math.atan2(uT.z, uR.z); // radians
  // Make sure thetaNorth lies ahead in our forward flight (around +200°..+380° after southern perigee)
  while (thetaNorth < Math.PI) thetaNorth += 2 * Math.PI;
  const thetaPerigee = thetaNorth - Math.PI; // Southern Hemisphere perigee!

  const phases = [
    {
      id: 'ascent',
      startU: 0.0,
      endU: 0.14,
      burning: true,
      color: '#ff6b4a',
      shortLabel: { no: '1. Kritisk 63,4° start', en: '1. 63.4° Launch' },
      stage: { no: '1. trinn (Falcon 9)', en: 'Stage 1 Booster' },
      title: {
        no: `Oppskytning til kritisk helning (${incl.toFixed(1)}°)`,
        en: `Launch to Critical Inclination (${incl.toFixed(1)}°)`,
      },
      explanation: {
        no: `${info.vehicle} letter fra ${site.name.no} langs en sørøstlig korridor for å treffe den berømte «kritiske inklinasjonen» rundt 63,4° — den eneste helningen der jordens buling ikke får apogeum til å drive bort fra Arktis!`,
        en: `${info.vehicle} lifts off from ${site.name.en} along a southeast corridor targeting the famous 63.4° "critical inclination" — the exact angle where Earth’s oblateness causes zero apsidal drift, keeping apogee permanently locked over the Arctic!`,
      },
      whyNorway: {
        no: 'Uten ~63° inklinasjon ville det høyeste banepunktet langsomt vandret sørover mot ekvator, og satellitten ville mistet dekningen over Nordpolen og Svalbard.',
        en: 'Without ~63° inclination, the high-altitude apogee would gradually drift southward toward the equator, losing continuous coverage over the North Pole and Svalbard.',
      },
    },
    {
      id: 'parking',
      startU: 0.14,
      endU: 0.28,
      burning: true,
      color: '#ff9d47',
      shortLabel: { no: '2. Parkeringsbane', en: '2. LEO Parking' },
      stage: { no: '2. trinn (SECO-1)', en: 'Stage 2 (SECO-1)' },
      title: {
        no: 'Lav parkeringsbane & kyst sørover',
        en: 'Low Parking Orbit & Southern Coast',
      },
      explanation: {
        no: 'Andretrinnet legger satellittene i en lav parkeringsbane (~260 km) og flyr helt ned mot sørlige halvkule. For å skyte apogeum høyt opp over Arktis i nord, MÅ hovedbrenningen skje stikk motsatt — over den sørlige halvkule!',
        en: 'Stage 2 enters a ~260 km parking orbit and coasts down to the Southern Hemisphere. To fling apogee high above the Arctic in the north, the main injection burn must happen on the exact opposite side of Earth!',
      },
      whyNorway: {
        no: 'I banemekanikk løfter en brenning alltid den motsatte siden av banen — derfor brennes det i sør for å få toppunktet rett over Norge og Nordpolen.',
        en: 'In orbital mechanics, burning at one point raises the exact opposite side of the orbit — so firing over the Southern Hemisphere raises apogee right over Norway and the North Pole.',
      },
    },
    {
      id: 'heo-burn',
      startU: 0.28,
      endU: 0.56,
      burning: true,
      color: '#b18bff',
      shortLabel: { no: '3. HEO-overføring', en: '3. HEO Injection' },
      stage: { no: '2. trinn (SECO-2 HEO)', en: 'Upper Stage (HEO Burn)' },
      title: {
        no: `Høyenergi-brenning mot ${Math.round(targetApo).toLocaleString('en-US')} km over Arktis`,
        en: `High-Energy Burn to ${Math.round(targetApo).toLocaleString('en-US')} km over the Arctic`,
      },
      explanation: {
        no: `Over sørlige breddegrader tenner andretrinnet igjen og øker farten over ~10,3 km/s! Satellitten slynges ut i en enorm ellipse som strekker seg helt opp til ~${Math.round(targetApo).toLocaleString('en-US')} km over Arktis.`,
        en: `Over southern latitudes, Stage 2 reignites past ~10.3 km/s, flinging the spacecraft into a giant ellipse stretching out to ~${Math.round(targetApo).toLocaleString('en-US')} km high above the Arctic.`,
      },
      whyNorway: {
        no: 'ASBM-1 og ASBM-2 er de første kommersielle bredbåndssatellittene i denne typen høyelliptisk arktisk bane — designet spesifikt for å gi dekning nord for 65°N.',
        en: 'ASBM-1 and ASBM-2 are the first commercial broadband satellites in this three-apogee Arctic HEO — engineered specifically to deliver coverage north of 65°N.',
      },
    },
    {
      id: 'perigee-raise',
      startU: 0.56,
      endU: 0.72,
      burning: true,
      color: '#ffd166',
      shortLabel: { no: '4. Perigeum-løft', en: '4. Perigee Raise' },
      stage: { no: 'Satellittens egen fremdrift', en: 'Spacecraft Propulsion' },
      title: {
        no: `Løfter perigeum til ${Math.round(targetPer).toLocaleString('en-US')} km (16 t bane)`,
        en: `Raising Perigee to ${Math.round(targetPer).toLocaleString('en-US')} km (16h Orbit)`,
      },
      explanation: {
        no: `Ved apogeum over Arktis bruker satellitten sine egne motorer til å løfte laveste punkt (perigeum) opp fra 260 km til ~${Math.round(targetPer).toLocaleString('en-US')} km. Det løfter satellitten ut av de verste Van Allen-strålingsbeltene og finjusterer omløpstiden til nøyaktig 16 timer.`,
        en: `At Arctic apogee, onboard thrusters raise perigee from 260 km up to ~${Math.round(targetPer).toLocaleString('en-US')} km — lifting the satellite clear of harsh Van Allen radiation belts and tuning the period to exactly 16 hours.`,
      },
      whyNorway: {
        no: 'En 16-timers bane gir tre gjentakende apogeer rundt kloden (derav «tre-apogeum-bane»), slik at ASBM-1 og ASBM-2 kan veksle sømløst over hele Arktis.',
        en: 'A 16-hour period creates three repeating northern apogees around the globe ("Three-Apogee Orbit"), allowing ASBM-1 and ASBM-2 to hand off seamlessly across the entire Arctic.',
      },
    },
    {
      id: 'heo-ops',
      startU: 0.72,
      endU: 1.0,
      burning: false,
      color: '#b18bff',
      shortLabel: { no: '5. Keplers 2. lov over Arktis', en: '5. Arctic Dwell (HEO)' },
      stage: { no: 'Operativ HEO-bane', en: 'Operational HEO' },
      title: {
        no: '«Henger» høyt over Norge i over 10 timer per runde',
        en: 'Loitering High Above Norway for 10+ Hours per Orbit',
      },
      explanation: {
        no: `Ifølge Keplers 2. lov suser satellitten raskt forbi perigeum i sør (~6 km/s), men bremser kraftig opp ved apogeum i nord (~1,9 km/s). Dermed tilbringer den mesteparten av hvert 16-timers omløp nesten rett over Nordpolen, Svalbard og Norge!`,
        en: `By Kepler’s 2nd Law, the spacecraft whips rapidly past southern perigee (~6 km/s) but slows dramatically near northern apogee (~1.9 km/s), spending most of every 16-hour orbit hovering high above Svalbard, Norway, and the North Pole!`,
      },
      whyNorway: {
        no: 'Med to satellitter (ASBM-1 & ASBM-2) forskjøvet med 8 timer er minst én alltid høyt på himmelen i Arktis — kontinuerlig bredbånd helt opp til 90°N!',
        en: 'With two satellites (ASBM-1 & ASBM-2) phased 8 hours apart, at least one is always high in the Arctic sky — continuous broadband all the way to 90°N!',
      },
    },
  ];

  function evalState(uRaw) {
    const u = Math.max(0, Math.min(1, uRaw));
    let th;
    let r;
    let velKmS;
    let metSec;
    let deltaVPct;
    let phaseIndex;

    if (u <= 0.14) {
      phaseIndex = 0;
      const f = u / 0.14;
      th = (3.5 * Math.pow(f, 1.8)) * DEG;
      r = R_E + 78 * Math.pow(f, 1.5);
      velKmS = 0.05 + 2.3 * Math.pow(f, 1.25);
      metSec = f * 155;
      deltaVPct = f * 25;
    } else if (u <= 0.28) {
      phaseIndex = 1;
      const f = (u - 0.14) / 0.14;
      th = 3.5 * DEG + f * (thetaPerigee - 3.5 * DEG);
      r = R_E + 78 + (260 - 78) * Math.min(1, f * 2.2);
      velKmS = 2.35 + (Math.sqrt(MU / rPark) - 2.35) * Math.min(1, f * 1.6);
      metSec = 155 + f * 1650; // T+30 min to southern perigee
      deltaVPct = 25 + f * 48;
    } else if (u <= 0.56) {
      phaseIndex = 2;
      const f = (u - 0.28) / 0.28;
      // Transfer from southern perigee (nu=0) up to northern Arctic apogee (nu=π)
      const nu = f * Math.PI;
      th = thetaPerigee + nu;
      r = keplerR(rPark, rApoOp, nu);
      velKmS = visViva(r, rPark, rApoOp);
      metSec = 1805 + f * 24000; // ~7h climb to 43,800 km apogee
      deltaVPct = 73 + Math.min(1, f * 5) * 15;
    } else if (u <= 0.72) {
      phaseIndex = 3;
      const f = (u - 0.56) / 0.16;
      // Apogee burn at northern peak smoothly morphs orbit to operational perigee
      const nu = Math.PI + f * 0.25 * Math.PI;
      th = thetaPerigee + nu;
      const currPer = rPark + (rPerOp - rPark) * smoothstep(f);
      r = keplerR(currPer, rApoOp, nu);
      velKmS = visViva(r, currPer, rApoOp);
      metSec = 25805 + f * 14400;
      deltaVPct = 88 + f * 12;
    } else {
      phaseIndex = 4;
      const f = (u - 0.72) / 0.28;
      // Full operational 16h HEO ellipse (showing southern perigee + northern Arctic apogee)
      const nu = 1.25 * Math.PI + f * 2 * Math.PI;
      th = thetaPerigee + nu;
      r = keplerR(rPerOp, rApoOp, nu);
      velKmS = visViva(r, rPerOp, rApoOp);
      metSec = 40205 + f * (elements.periodMin * 60);
      deltaVPct = 100;
    }

    const posKm = add(scale(uR, r * Math.cos(th)), scale(uT, r * Math.sin(th)));
    const geo = ecfKmToGeo(posKm);
    return {
      u,
      posMeters: { x: posKm.x * 1000, y: posKm.y * 1000, z: posKm.z * 1000 },
      lat: geo.lat,
      lon: geo.lon,
      altKm: geo.altKm,
      velKmS,
      metSec,
      metText: formatMet(metSec),
      deltaVPct,
      phaseIndex,
      phase: phases[phaseIndex],
    };
  }

  return finalizeSimulation({
    record,
    elements,
    info,
    site,
    profile: 'heo',
    phases,
    evalState,
    eventMarkers: [
      { u: 0.0, code: 'LIFTOFF', color: '#ff3b3d' },
      { u: 0.14, code: 'MECO', color: '#ff6b4a' },
      { u: 0.28, code: 'HEO BURN', color: '#b18bff' },
      { u: 0.56, code: 'ARCTIC APOGEE', color: '#ffd166' },
      { u: 0.72, code: '16H HEO LOCK', color: '#3dffa2' },
    ],
    segmentDefs: [
      { id: 'ascent', u0: 0.0, u1: 0.28, steps: 90, color: '#ff6b4a', width: 3.6 },
      { id: 'transfer', u0: 0.28, u1: 0.72, steps: 140, color: '#59d7ff', width: 2.8 },
      { id: 'final', u0: 0.72, u1: 1.0, steps: 180, color: '#b18bff', width: 3.2 },
    ],
  });
}

function finalizeSimulation({
  record, elements, info, site, profile, phases, evalState, eventMarkers, segmentDefs,
}) {
  const segments = segmentDefs.map((def) => {
    const pts = [];
    for (let i = 0; i <= def.steps; i++) {
      const u = def.u0 + (i / def.steps) * (def.u1 - def.u0);
      pts.push(evalState(u).posMeters);
    }
    return { ...def, pts };
  });

  const events = eventMarkers.map((ev) => ({
    ...ev,
    state: evalState(ev.u),
  }));

  return {
    record,
    elements,
    info,
    site,
    profile,
    phases,
    segments,
    events,
    sampleAt: evalState,
  };
}
