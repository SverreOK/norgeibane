// Interactive Norwegian ground infrastructure & KSAT global network:
// clickable stations, live LEO horizon coverage circle, bi-directional RF
// sight-lines (station→all visible satellites when a station is selected, or
// all seeing stations→selected satellite when a satellite is selected), plus
// real-time look-angle and pass-prediction telemetry queries.

/* global Cesium, satellite */

import { STATIONS, STATION_CATEGORIES } from '../data/stations-data.js';
import { visibilityRadiusKm } from '../orbit/propagator.js';

export const MIN_ELEVATION_DEG = 5;
const LINK_COLOR = Cesium.Color.fromCssColorString('#3dffa2');
const STATION_LINK_COLOR = Cesium.Color.fromCssColorString('#59d7ff');

const iconCache = new Map();

function stationBillboard(cat, selected = false) {
  const key = `${cat}:${selected ? 1 : 0}`;
  if (iconCache.has(key)) return iconCache.get(key);

  const style = STATION_CATEGORIES[cat] ?? STATION_CATEGORIES.global;
  const size = selected ? 56 : 40;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  // Soft radar halo
  const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, size * 0.45);
  grad.addColorStop(0, selected ? 'rgba(61, 255, 162, 0.5)' : 'rgba(61, 255, 162, 0.16)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.45, 0, Math.PI * 2);
  ctx.fill();

  // Outer radar ring
  ctx.beginPath();
  ctx.arc(cx, cy, selected ? 18 : 13, 0, Math.PI * 2);
  ctx.strokeStyle = selected ? '#3dffa2' : style.ring;
  ctx.globalAlpha = selected ? 0.95 : 0.65;
  ctx.lineWidth = selected ? 2.4 : 1.6;
  ctx.stroke();

  if (selected) {
    // Inner radar ring
    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.strokeStyle = '#eef6fc';
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // Crisp dish / pad core dot
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, selected ? 5.6 : 4.2, 0, Math.PI * 2);
  ctx.fillStyle = style.accent;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#04070d';
  ctx.stroke();

  const url = c.toDataURL();
  iconCache.set(key, url);
  return url;
}

function surfaceCirclePositions(latDeg, lonDeg, radiusKm, segments = 96) {
  const R = 6371.0;
  const ang = Math.min(Math.PI - 0.02, radiusKm / R);
  const lat1 = (latDeg * Math.PI) / 180;
  const lon1 = (lonDeg * Math.PI) / 180;
  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinAng = Math.sin(ang);
  const cosAng = Math.cos(ang);

  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const brng = (i / segments) * Math.PI * 2;
    const lat2 = Math.asin(
      Math.max(-1, Math.min(1, sinLat1 * cosAng + cosLat1 * sinAng * Math.cos(brng))),
    );
    const lon2 = lon1 + Math.atan2(
      Math.sin(brng) * sinAng * cosLat1,
      cosAng - sinLat1 * Math.sin(lat2),
    );
    pts.push(Cesium.Cartesian3.fromRadians(lon2, lat2, 2000));
  }
  return pts;
}

export class GroundStations {
  constructor(viewer, layer, { onSelectStation } = {}) {
    this.viewer = viewer;
    this.layer = layer;
    this.onSelectStation = onSelectStation;
    this.targetSatId = null;
    this.selectedStationId = null;
    this.visible = true;
    this.launchMode = false;

    this.stations = new Map(); // id → entry
    this._stationLinkPool = []; // reusable beam entities when a station is selected

    for (const st of STATIONS) this._addStation(st);

    // Selected station's LEO (600 km, 5° mask) visibility footprint ring
    this._coverageRing = this.viewer.entities.add({
      id: 'station-coverage-ring',
      show: false,
      polyline: {
        positions: [],
        width: 2.0,
        material: new Cesium.PolylineDashMaterialProperty({
          color: LINK_COLOR.withAlpha(0.62),
          dashLength: 14,
        }),
        arcType: Cesium.ArcType.GEODESIC,
      },
    });

    // Pool of up to 16 live beams from a selected station to all visible satellites
    for (let i = 0; i < 16; i++) {
      const idx = i;
      const beam = this.viewer.entities.add({
        polyline: {
          positions: new Cesium.CallbackProperty(() => this._stationBeamPositions(idx), false),
          width: 4.5,
          material: new Cesium.PolylineGlowMaterialProperty({
            color: STATION_LINK_COLOR.withAlpha(0.75),
            glowPower: 0.28,
          }),
          arcType: Cesium.ArcType.NONE,
        },
      });
      this._stationLinkPool.push(beam);
    }

    // Cache visible beams per frame to avoid recalculating 16 times per frame
    this._beamCacheMs = -1;
    this._beamCacheList = [];
  }

  _addStation(st) {
    const style = STATION_CATEGORIES[st.cat] ?? STATION_CATEGORIES.global;
    const position = Cesium.Cartesian3.fromDegrees(st.lon, st.lat, st.altM);
    const observerGd = {
      longitude: (st.lon * Math.PI) / 180,
      latitude: (st.lat * Math.PI) / 180,
      height: st.altM / 1000,
    };

    const marker = this.viewer.entities.add({
      id: `station-${st.id}`,
      position,
      billboard: {
        image: stationBillboard(st.cat, false),
        width: Math.round(22 * style.scale),
        height: Math.round(22 * style.scale),
        verticalOrigin: Cesium.VerticalOrigin.CENTER,
        scaleByDistance: new Cesium.NearFarScalar(2e6, 1.1, 4e7, 0.58),
      },
      label: {
        text: st.name,
        font: '600 11px ui-monospace, "SF Mono", Menlo, monospace',
        fillColor: Cesium.Color.fromCssColorString('#d4e6f4').withAlpha(style.labelAlpha),
        outlineColor: Cesium.Color.fromCssColorString('#04070d'),
        outlineWidth: 3.2,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new Cesium.Cartesian2(0, 15),
        verticalOrigin: Cesium.VerticalOrigin.TOP,
        scaleByDistance: new Cesium.NearFarScalar(2e6, 1.0, 4e7, 0.65),
        distanceDisplayCondition: st.cat === 'global'
          ? new Cesium.DistanceDisplayCondition(0, 2.4e7)
          : undefined,
      },
    });
    marker._stationId = st.id;

    // Station → selected-satellite sight line
    const link = this.viewer.entities.add({
      polyline: {
        positions: new Cesium.CallbackProperty(
          () => this._satLinkPositions(observerGd, position),
          false,
        ),
        width: 4.8,
        material: new Cesium.PolylineGlowMaterialProperty({
          color: LINK_COLOR.withAlpha(0.78),
          glowPower: 0.28,
        }),
        arcType: Cesium.ArcType.NONE,
      },
    });

    this.stations.set(st.id, { data: st, style, position, observerGd, marker, link });
  }

  all() {
    return [...this.stations.values()].map((s) => s.data);
  }

  get(stationId) {
    return this.stations.get(stationId)?.data ?? null;
  }

  getEntry(stationId) {
    return this.stations.get(stationId) ?? null;
  }

  /** noradId or null — which satellite the sight lines point at. */
  setTarget(noradId) {
    this.targetSatId = noradId;
  }

  /** Select a ground station (or null to deselect). */
  select(stationId) {
    if (this.selectedStationId === stationId) return;

    const prev = this.stations.get(this.selectedStationId);
    if (prev) this._styleStation(prev, false);

    this.selectedStationId = stationId ?? null;
    const entry = this.stations.get(this.selectedStationId);

    if (entry) {
      this._styleStation(entry, true);
      const radiusKm = visibilityRadiusKm(600, MIN_ELEVATION_DEG);
      this._coverageRing.polyline.positions = surfaceCirclePositions(entry.data.lat, entry.data.lon, radiusKm, 96);
      this._coverageRing.show = this.visible && !this.launchMode;
    } else {
      this._coverageRing.show = false;
    }

    this._beamCacheMs = -1;
    this.onSelectStation?.(this.selectedStationId);
  }

  flyTo(stationId) {
    const entry = this.stations.get(stationId);
    if (!entry) return;
    this.viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(entry.data.lon, entry.data.lat, 3.6e6),
      duration: 1.4,
    });
  }

  setVisible(visible) {
    this.visible = visible;
    for (const entry of this.stations.values()) {
      entry.marker.show = visible && !this.launchMode;
    }
    this._coverageRing.show = visible && !this.launchMode && this.selectedStationId != null;
  }

  setLaunchMode(active) {
    this.launchMode = active;
    for (const entry of this.stations.values()) {
      entry.marker.show = this.visible && !active;
    }
    this._coverageRing.show = this.visible && !active && this.selectedStationId != null;
  }

  _styleStation(entry, selected) {
    const baseSize = Math.round(22 * entry.style.scale);
    entry.marker.billboard.image = stationBillboard(entry.data.cat, selected);
    entry.marker.billboard.width = selected ? 34 : baseSize;
    entry.marker.billboard.height = selected ? 34 : baseSize;
    entry.marker.label.fillColor = selected
      ? Cesium.Color.fromCssColorString('#3dffa2')
      : Cesium.Color.fromCssColorString('#d4e6f4').withAlpha(entry.style.labelAlpha);
    entry.marker.label.distanceDisplayCondition = selected
      ? undefined
      : (entry.data.cat === 'global' ? new Cesium.DistanceDisplayCondition(0, 2.4e7) : undefined);
  }

  _satLinkPositions(observerGd, stationPos) {
    if (!this.visible || this.launchMode || this.targetSatId == null) return [];
    const orbit = this.layer.getOrbit(this.targetSatId);
    if (!orbit) return [];
    const p = orbit.positionEcf(this.layer.now());
    if (!p) return [];
    const look = satellite.ecfToLookAngles(observerGd, {
      x: p.x / 1000, y: p.y / 1000, z: p.z / 1000,
    });
    if ((look.elevation * 180) / Math.PI < MIN_ELEVATION_DEG) return [];
    return [stationPos, new Cesium.Cartesian3(p.x, p.y, p.z)];
  }

  _stationBeamPositions(poolIndex) {
    if (!this.visible || this.launchMode || this.selectedStationId == null) return [];
    const now = this.layer.now();
    const nowMs = now.getTime();
    if (Math.abs(nowMs - this._beamCacheMs) > 120) {
      this._beamCacheMs = nowMs;
      const entry = this.stations.get(this.selectedStationId);
      const beams = [];
      if (entry) {
        for (const sat of this.layer.all()) {
          const p = sat.orbit.positionEcf(now);
          if (!p) continue;
          const look = satellite.ecfToLookAngles(entry.observerGd, {
            x: p.x / 1000, y: p.y / 1000, z: p.z / 1000,
          });
          if ((look.elevation * 180) / Math.PI >= MIN_ELEVATION_DEG) {
            beams.push([entry.position, new Cesium.Cartesian3(p.x, p.y, p.z)]);
          }
        }
      }
      this._beamCacheList = beams;
    }
    return this._beamCacheList[poolIndex] ?? [];
  }

  // ── Live Telemetry Query APIs ────────────────────────────────────────────

  /** All stations currently seeing `noradId` above MIN_ELEVATION_DEG. */
  stationsSeeing(noradId, date = this.layer.now()) {
    const orbit = this.layer.getOrbit(noradId);
    if (!orbit) return [];
    const results = [];
    for (const entry of this.stations.values()) {
      const look = orbit.lookAngles(entry.observerGd, date);
      if (look && look.elevationDeg >= MIN_ELEVATION_DEG) {
        results.push({ station: entry.data, ...look });
      }
    }
    results.sort((a, b) => b.elevationDeg - a.elevationDeg);
    return results;
  }

  /** All tracked Norwegian satellites currently above the horizon (0°+) at `stationId`. */
  satellitesInView(stationId, date = this.layer.now()) {
    const entry = this.stations.get(stationId);
    if (!entry) return [];
    const results = [];
    for (const sat of this.layer.all()) {
      const look = sat.orbit.lookAngles(entry.observerGd, date);
      if (look && look.elevationDeg >= 0) {
        results.push({
          record: sat.record,
          classKey: sat.classKey,
          inMask: look.elevationDeg >= MIN_ELEVATION_DEG,
          ...look,
        });
      }
    }
    results.sort((a, b) => b.elevationDeg - a.elevationDeg);
    return results;
  }

  /** Next upcoming passes of Norwegian satellites over `stationId`. */
  upcomingPassesForStation(stationId, date = this.layer.now(), maxPasses = 6) {
    const entry = this.stations.get(stationId);
    if (!entry) return [];
    const allPasses = [];
    for (const sat of this.layer.all()) {
      const pred = sat.orbit.predictPasses(entry.observerGd, date, {
        hours: 12,
        minElevDeg: MIN_ELEVATION_DEG,
        maxPasses: 2,
      });
      if (pred.continuous) continue;
      for (const p of pred.passes) {
        if (p.los.getTime() <= date.getTime()) continue;
        allPasses.push({
          record: sat.record,
          classKey: sat.classKey,
          ...p,
        });
      }
    }
    allPasses.sort((a, b) => a.aos.getTime() - b.aos.getTime());
    return allPasses.slice(0, maxPasses);
  }

  /** Next pass over key Norwegian stations (SvalSat & Tromsø) for a satellite. */
  nextNorwayPasses(noradId, date = this.layer.now()) {
    const orbit = this.layer.getOrbit(noradId);
    if (!orbit) return [];
    const hubs = ['svalsat', 'tromso'];
    return hubs
      .map((id) => {
        const entry = this.stations.get(id);
        if (!entry) return null;
        const pred = orbit.predictPasses(entry.observerGd, date, {
          hours: 24,
          minElevDeg: MIN_ELEVATION_DEG,
          maxPasses: 1,
        });
        return { station: entry.data, ...pred };
      })
      .filter(Boolean);
  }
}
