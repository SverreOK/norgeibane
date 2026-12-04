// High-definition satellite rendering: crisp HiDPI sprites, frame-synchronized
// adaptive SGP4 directional trails (custom WebGL gradient shader), true
// Earth-fixed antimeridian-safe ground tracks, nadir drop-line, real horizon
// footprint rings, and apogee/perigee markers.

/* global Cesium, satellite */

import { SatelliteOrbit, visibilityRadiusKm } from '../orbit/propagator.js';
import { classify, CLASSES } from '../data/classify.js';

const COLOR_SELECTED = Cesium.Color.fromCssColorString('#ff3b3d'); // Norwegian flag red
const COLOR_FUTURE_SEL = Cesium.Color.fromCssColorString('#eef6fc');
const LABEL_FONT = '600 12.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Inter, sans-serif';
const TAG_FONT = '600 10.5px ui-monospace, "SF Mono", Menlo, monospace';

// ── Custom WebGL Fabric shader for smooth tapered directional orbit trails ──
const ORBIT_TRAIL_TYPE = 'NorgeOrbitTrail';

function registerOrbitMaterial() {
  if (Cesium.Material._materialCache.getMaterial(ORBIT_TRAIL_TYPE)) return;
  Cesium.Material._materialCache.addMaterial(ORBIT_TRAIL_TYPE, {
    fabric: {
      type: ORBIT_TRAIL_TYPE,
      uniforms: {
        color: new Cesium.Color(0.35, 0.85, 1.0, 0.9),
        tailAlpha: 0.0,
        headAlpha: 1.0,
        reverse: 0.0, // 0 = past (fade 0→1), 1 = future (fade 1→0)
        dashCount: 0.0, // 0 = solid, >0 = crisp anti-aliased dashes
        coreSharpness: 1.8,
      },
      source: `
        uniform vec4 color;
        uniform float tailAlpha;
        uniform float headAlpha;
        uniform float reverse;
        uniform float dashCount;
        uniform float coreSharpness;

        czm_material czm_getMaterial(czm_materialInput materialInput)
        {
          czm_material material = czm_getDefaultMaterial(materialInput);
          vec2 st = materialInput.st;

          // Smooth anti-aliased cross-section (bright thin core + soft halo)
          float d = abs(st.t - 0.5) * 2.0;
          float core = pow(max(0.0001, 1.0 - d), coreSharpness);
          float halo = exp(-d * d * 4.5) * 0.45;
          float profile = clamp(core + halo, 0.0, 1.0);

          // Directional longitudinal taper
          float s = reverse > 0.5 ? (1.0 - st.s) : st.s;
          float longitudinal = mix(tailAlpha, headAlpha, pow(max(0.0001, clamp(s, 0.0, 1.0)), 1.45));

          // Optional crisp dashes for predicted future arcs
          float dashMask = 1.0;
          if (dashCount > 0.5) {
            float cyc = fract(st.s * dashCount);
            dashMask = smoothstep(0.0, 0.08, cyc) * (1.0 - smoothstep(0.56, 0.64, cyc));
          }

          float alpha = profile * longitudinal * dashMask * color.a;
          vec3 rgb = mix(color.rgb, vec3(1.0), core * 0.35 * longitudinal);
          vec4 outColor = czm_gammaCorrect(vec4(rgb, alpha));

          material.diffuse = outColor.rgb;
          material.emission = outColor.rgb * (0.75 + 0.55 * core);
          material.alpha = outColor.a;
          return material;
        }
      `,
    },
    translucent: () => true,
  });
}

class OrbitTrailMaterialProperty {
  constructor({
    color,
    tailAlpha = 0.0,
    headAlpha = 1.0,
    reverse = false,
    dashCount = 0,
    coreSharpness = 1.8,
  }) {
    this._definitionChanged = new Cesium.Event();
    this.color = color;
    this.tailAlpha = tailAlpha;
    this.headAlpha = headAlpha;
    this.reverse = reverse ? 1.0 : 0.0;
    this.dashCount = dashCount;
    this.coreSharpness = coreSharpness;
  }

  get isConstant() { return false; }
  get definitionChanged() { return this._definitionChanged; }
  getType() { return ORBIT_TRAIL_TYPE; }

  getValue(_time, result) {
    const r = result ?? {};
    r.color = Cesium.Color.clone(this.color, r.color);
    r.tailAlpha = this.tailAlpha;
    r.headAlpha = this.headAlpha;
    r.reverse = this.reverse;
    r.dashCount = this.dashCount;
    r.coreSharpness = this.coreSharpness;
    return r;
  }

  equals(other) {
    return (
      this === other ||
      (other instanceof OrbitTrailMaterialProperty &&
        Cesium.Color.equals(this.color, other.color) &&
        this.tailAlpha === other.tailAlpha &&
        this.headAlpha === other.headAlpha &&
        this.reverse === other.reverse &&
        this.dashCount === other.dashCount)
    );
  }
}

// ── Crisp HiDPI satellite sprite generator (cached by color & selected state) ─
const spriteCache = new Map();

function satelliteSprite(hexColor, selected = false) {
  const key = `${hexColor}:${selected ? 1 : 0}`;
  if (spriteCache.has(key)) return spriteCache.get(key);

  const size = selected ? 76 : 56;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  // Soft outer luminous glow
  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, size * 0.46);
  glow.addColorStop(0, selected ? 'rgba(255, 75, 77, 0.72)' : hexToRgba(hexColor, 0.55));
  glow.addColorStop(0.42, selected ? 'rgba(255, 59, 61, 0.22)' : hexToRgba(hexColor, 0.16));
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.46, 0, Math.PI * 2);
  ctx.fill();

  // Selected targeting reticle brackets
  if (selected) {
    ctx.strokeStyle = 'rgba(255, 110, 112, 0.92)';
    ctx.lineWidth = 2.2;
    const r = size * 0.34;
    for (let q = 0; q < 4; q++) {
      const a0 = q * (Math.PI / 2) + 0.28;
      const a1 = (q + 1) * (Math.PI / 2) - 0.28;
      ctx.beginPath();
      ctx.arc(cx, cy, r, a0, a1);
      ctx.stroke();
    }
  }

  // Stylized satellite solar wings (subtle, crisp, readable at HD zoom)
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-Math.PI / 6);
  const wingW = selected ? 10 : 7.5;
  const wingH = selected ? 4.4 : 3.4;
  const gap = selected ? 5.5 : 4.2;
  ctx.fillStyle = selected ? '#ffd3d4' : '#d8eeff';
  ctx.strokeStyle = 'rgba(4, 10, 20, 0.75)';
  ctx.lineWidth = 1.2;
  // Left & right solar arrays
  for (const side of [-1, 1]) {
    const x = side > 0 ? gap : -(gap + wingW);
    ctx.fillRect(x, -wingH / 2, wingW, wingH);
    ctx.strokeRect(x, -wingH / 2, wingW, wingH);
  }
  ctx.restore();

  // Satellite core bus (crisp luminous beacon)
  ctx.beginPath();
  ctx.arc(cx, cy, selected ? 6.2 : 4.6, 0, Math.PI * 2);
  ctx.fillStyle = selected ? '#ff3b3d' : hexColor;
  ctx.fill();
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = '#060c16';
  ctx.stroke();

  // Specular bright inner pinpoint
  ctx.beginPath();
  ctx.arc(cx, cy, selected ? 2.5 : 1.9, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  const url = c.toDataURL();
  spriteCache.set(key, url);
  return url;
}

function hexToRgba(hex, alpha) {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Generate a closed surface circle (Cartesian3[]) around (latDeg, lonDeg) of radiusKm. */
function surfaceCirclePositions(latDeg, lonDeg, radiusKm, segments = 96, altM = 1500) {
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
    pts.push(Cesium.Cartesian3.fromRadians(lon2, lat2, altM));
  }
  return pts;
}

function rotateEciArrayToFixed(eciPts, cos, sin, pinEndpoint = null, pinStart = false) {
  const out = new Array(eciPts.length);
  for (let i = 0; i < eciPts.length; i++) {
    const p = eciPts[i];
    out[i] = new Cesium.Cartesian3(
      p.x * cos + p.y * sin,
      -p.x * sin + p.y * cos,
      p.z,
    );
  }
  if (pinEndpoint && out.length > 0) {
    if (pinStart) out[0] = pinEndpoint;
    else out[out.length - 1] = pinEndpoint;
  }
  return out;
}

export class SatelliteLayer {
  constructor(viewer, { onSelect, onSelectStation } = {}) {
    registerOrbitMaterial();
    this.viewer = viewer;
    this.onSelect = onSelect;
    this.onSelectStation = onSelectStation;
    this.sats = new Map(); // noradId → sat entry
    this.selectedId = null;
    this.hoveredId = null;
    this.showAllOrbits = true;
    this.showGroundTrack = true;
    this.dimmedForLaunch = false;

    this._lastUpdateWallMs = 0;
    this._lastSimMs = 0;

    // Selected-satellite precision overlays (ground track, nadir, footprint, apsides)
    this._groundTrackEntities = [];
    this._groundTrackSampledAt = 0;
    this._groundTrackForId = null;
    this._apsides = { apogee: null, perigee: null, forId: null, sampledAt: 0 };

    this._createSelectionOverlays();
    this._installPicking();
    this._preRenderRemove = this.viewer.scene.preRender.addEventListener(() => this._onPreRender());
  }

  get count() {
    return this.sats.size;
  }

  /** The globe's current (possibly time-warped) clock as a JS Date. */
  now() {
    return Cesium.JulianDate.toDate(this.viewer.clock.currentTime);
  }

  /** Temporarily dim live satellites during Launch & Orbit Insertion replay. */
  setLaunchMode(active) {
    this.dimmedForLaunch = active;
    for (const sat of this.sats.values()) {
      const show = !active;
      sat.entity.show = show;
      sat.pastEntity.show = show && (this.showAllOrbits || sat.record.noradId === this.selectedId);
      sat.futureEntity.show = show && (this.showAllOrbits || sat.record.noradId === this.selectedId);
    }
    this._nadirEntity.show = !active && this.selectedId != null;
    this._subSatEntity.show = !active && this.selectedId != null;
    this._footprintOuter.show = !active && this.selectedId != null;
    this._footprintInner.show = !active && this.selectedId != null;
    this._apogeeEntity.show = false;
    this._perigeeEntity.show = false;
    for (const e of this._groundTrackEntities) e.show = !active && this.showGroundTrack;
  }

  addSatellite(record) {
    if (this.sats.has(record.noradId)) return false;
    let orbit;
    try {
      orbit = new SatelliteOrbit(record);
    } catch (err) {
      console.warn('Skipping satellite with unusable TLE:', record.name, err);
      return false;
    }

    const elements = orbit.elements();
    const classKey = classify(record, elements);
    const classHex = CLASSES[classKey].color;
    const classColor = Cesium.Color.fromCssColorString(classHex);
    const isGeo = elements.orbitRegime === 'GEO';

    const position = new Cesium.CallbackPositionProperty(
      (time) => {
        const p = orbit.positionEcf(Cesium.JulianDate.toDate(time));
        return p ? new Cesium.Cartesian3(p.x, p.y, p.z) : undefined;
      },
      false,
      Cesium.ReferenceFrame.FIXED,
    );

    const entity = this.viewer.entities.add({
      id: `sat-${record.noradId}`,
      show: !this.dimmedForLaunch,
      position,
      billboard: {
        image: satelliteSprite(classHex, false),
        width: 28,
        height: 28,
        verticalOrigin: Cesium.VerticalOrigin.CENTER,
        horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
        scaleByDistance: new Cesium.NearFarScalar(1.5e6, 1.15, 7e7, 0.72),
        disableDepthTestDistance: 1.5e6,
      },
      label: {
        text: displayName(record.name),
        font: LABEL_FONT,
        fillColor: Cesium.Color.fromCssColorString('#f4f9fd'),
        outlineColor: Cesium.Color.fromCssColorString('#050b16'),
        outlineWidth: 3.5,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        pixelOffset: new Cesium.Cartesian2(15, -14),
        horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
        show: false,
      },
    });
    entity._noradId = record.noradId;

    const pastMat = new OrbitTrailMaterialProperty({
      color: classColor.withAlpha(isGeo ? 0.25 : 0.62),
      tailAlpha: 0.0,
      headAlpha: 1.0,
      reverse: false,
      dashCount: 0,
      coreSharpness: 1.9,
    });
    const futureMat = new OrbitTrailMaterialProperty({
      color: classColor.withAlpha(isGeo ? 0.14 : 0.28),
      tailAlpha: 0.0,
      headAlpha: 0.85,
      reverse: true,
      dashCount: isGeo ? 18 : 34,
      coreSharpness: 2.0,
    });

    const showTrail = !this.dimmedForLaunch && this.showAllOrbits;
    const pastEntity = this.viewer.entities.add({
      id: `orbit-past-${record.noradId}`,
      show: showTrail,
      polyline: {
        positions: [],
        width: isGeo ? 1.8 : 2.6,
        material: pastMat,
        arcType: Cesium.ArcType.NONE,
      },
    });
    pastEntity._noradId = record.noradId;

    const futureEntity = this.viewer.entities.add({
      id: `orbit-future-${record.noradId}`,
      show: showTrail,
      polyline: {
        positions: [],
        width: isGeo ? 1.4 : 1.9,
        material: futureMat,
        arcType: Cesium.ArcType.NONE,
      },
    });
    futureEntity._noradId = record.noradId;

    const sat = {
      record,
      orbit,
      elements,
      isGeo,
      entity,
      pastEntity,
      futureEntity,
      pastMat,
      futureMat,
      classKey,
      classHex,
      classColor,
      trail: null,
      sampledAt: 0,
    };
    this.sats.set(record.noradId, sat);
    this._resample(sat, this.now());
    this._rotateSatTrail(sat, this.now());
    return true;
  }

  removeSatellite(noradId) {
    const sat = this.sats.get(noradId);
    if (!sat) return;
    if (this.selectedId === noradId) this.select(null);
    if (this.hoveredId === noradId) this._setHovered(null);
    this.viewer.entities.remove(sat.entity);
    this.viewer.entities.remove(sat.pastEntity);
    this.viewer.entities.remove(sat.futureEntity);
    this.sats.delete(noradId);
  }

  /** Hot-swap a satellite's TLE after a live refresh. */
  updateTle(record) {
    const sat = this.sats.get(record.noradId);
    if (!sat) return;
    try {
      sat.orbit.setTle(record.tle1, record.tle2);
      sat.elements = sat.orbit.elements();
      sat.sampledAt = 0;
      if (this.selectedId === record.noradId) {
        this._groundTrackSampledAt = 0;
        this._apsides.sampledAt = 0;
      }
    } catch (err) {
      console.warn('Rejected refreshed TLE for', record.name, err);
    }
  }

  getOrbit(noradId) {
    return this.sats.get(noradId)?.orbit ?? null;
  }

  getRecord(noradId) {
    return this.sats.get(noradId)?.record ?? null;
  }

  getClass(noradId) {
    return this.sats.get(noradId)?.classKey ?? 'other';
  }

  /** All tracked satellites, for list & station telemetry UIs. */
  all() {
    return [...this.sats.values()].map((s) => ({
      record: s.record,
      classKey: s.classKey,
      orbit: s.orbit,
      elements: s.elements,
    }));
  }

  setShowAllOrbits(show) {
    this.showAllOrbits = show;
    if (this.dimmedForLaunch) return;
    for (const sat of this.sats.values()) {
      const visible = show || sat.record.noradId === this.selectedId;
      sat.pastEntity.show = visible;
      sat.futureEntity.show = visible;
    }
  }

  setShowGroundTrack(show) {
    this.showGroundTrack = show;
    if (this.dimmedForLaunch) return;
    for (const e of this._groundTrackEntities) e.show = show && this.selectedId != null;
    if (show && this.selectedId != null) {
      this._groundTrackSampledAt = 0;
      this._refreshGroundTrack(this.now());
    }
  }

  select(noradId) {
    if (this.selectedId === noradId) return;
    const prev = this.sats.get(this.selectedId);
    if (prev) this._styleSat(prev, false);
    this.selectedId = noradId;
    const sat = this.sats.get(noradId);
    if (sat) {
      this._styleSat(sat, true);
      sat.sampledAt = 0; // immediately resample at full selected fidelity
      this._resample(sat, this.now());
      this._rotateSatTrail(sat, this.now());
    }
    this._groundTrackSampledAt = 0;
    this._groundTrackForId = null;
    this._apsides.sampledAt = 0;
    this._updateSelectionVisuals(this.now(), true);
    this.onSelect?.(noradId ?? null);
  }

  deselect() {
    this.select(null);
  }

  flyTo(noradId) {
    const sat = this.sats.get(noradId);
    if (!sat) return;
    const p = sat.orbit.positionEcf(this.now());
    if (!p) return;
    const carto = Cesium.Cartographic.fromCartesian(new Cesium.Cartesian3(p.x, p.y, p.z));
    const camAlt = sat.isGeo
      ? 5.8e7
      : Math.min(5.2e7, Math.max(carto.height * 3.4, 3.8e6));
    this.viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromRadians(carto.longitude, carto.latitude, camAlt),
      duration: 1.5,
    });
  }

  _styleSat(sat, selected) {
    sat.entity.billboard.image = satelliteSprite(sat.classHex, selected);
    sat.entity.billboard.width = selected ? 38 : 28;
    sat.entity.billboard.height = selected ? 38 : 28;
    sat.entity.label.show = selected || sat.record.noradId === this.hoveredId;

    if (selected) {
      sat.pastMat.color = COLOR_SELECTED.withAlpha(0.96);
      sat.pastMat.tailAlpha = 0.06;
      sat.pastMat.headAlpha = 1.0;
      sat.pastEntity.polyline.width = 4.4;

      sat.futureMat.color = COLOR_FUTURE_SEL.withAlpha(0.55);
      sat.futureMat.tailAlpha = 0.04;
      sat.futureMat.headAlpha = 0.85;
      sat.futureMat.dashCount = 46;
      sat.futureEntity.polyline.width = 2.6;
    } else {
      sat.pastMat.color = sat.classColor.withAlpha(sat.isGeo ? 0.25 : 0.62);
      sat.pastMat.tailAlpha = 0.0;
      sat.pastMat.headAlpha = 1.0;
      sat.pastEntity.polyline.width = sat.isGeo ? 1.8 : 2.6;

      sat.futureMat.color = sat.classColor.withAlpha(sat.isGeo ? 0.14 : 0.28);
      sat.futureMat.tailAlpha = 0.0;
      sat.futureMat.headAlpha = 0.85;
      sat.futureMat.dashCount = sat.isGeo ? 18 : 34;
      sat.futureEntity.polyline.width = sat.isGeo ? 1.4 : 1.9;
    }

    const visible = !this.dimmedForLaunch && (this.showAllOrbits || selected);
    sat.pastEntity.show = visible;
    sat.futureEntity.show = visible;
  }

  _setHovered(noradId) {
    if (this.hoveredId === noradId) return;
    const prev = this.sats.get(this.hoveredId);
    if (prev) prev.entity.label.show = prev.record.noradId === this.selectedId;
    this.hoveredId = noradId;
    const sat = this.sats.get(noradId);
    if (sat) sat.entity.label.show = true;
    this.viewer.container.style.cursor = sat ? 'pointer' : 'default';
  }

  _installPicking() {
    const handler = new Cesium.ScreenSpaceEventHandler(this.viewer.scene.canvas);
    handler.setInputAction(({ position }) => {
      const picked = this.viewer.scene.pick(position);
      const stationId = picked?.id?._stationId;
      if (stationId) {
        this.onSelectStation?.(stationId);
        return;
      }
      const id = picked?.id?._noradId;
      if (id != null && this.sats.has(id)) {
        this.select(id);
      } else {
        this.select(null);
        this.onSelectStation?.(null);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    handler.setInputAction(({ endPosition }) => {
      const picked = this.viewer.scene.pick(endPosition);
      const satId = picked?.id?._noradId;
      const stationId = picked?.id?._stationId;
      if (satId != null && this.sats.has(satId)) {
        this._setHovered(satId);
      } else {
        this._setHovered(null);
        if (stationId) this.viewer.container.style.cursor = 'pointer';
      }
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
  }

  // ── Selected-satellite precision overlays (nadir, footprint, apsides, ground track) ──
  _createSelectionOverlays() {
    this._nadirEntity = this.viewer.entities.add({
      id: 'sel-nadir',
      show: false,
      polyline: {
        positions: [],
        width: 1.6,
        material: new Cesium.PolylineDashMaterialProperty({
          color: COLOR_SELECTED.withAlpha(0.75),
          dashLength: 10,
        }),
        arcType: Cesium.ArcType.NONE,
      },
    });

    this._subSatEntity = this.viewer.entities.add({
      id: 'sel-subsat',
      show: false,
      position: Cesium.Cartesian3.ZERO,
      point: {
        pixelSize: 6,
        color: COLOR_SELECTED,
        outlineColor: Cesium.Color.WHITE.withAlpha(0.9),
        outlineWidth: 1.5,
      },
    });

    // Outer 0° geometric horizon footprint ring
    this._footprintOuter = this.viewer.entities.add({
      id: 'sel-footprint-outer',
      show: false,
      polyline: {
        positions: [],
        width: 1.8,
        material: COLOR_SELECTED.withAlpha(0.45),
        arcType: Cesium.ArcType.GEODESIC,
      },
    });

    // Inner 5° operational comms elevation mask ring
    this._footprintInner = this.viewer.entities.add({
      id: 'sel-footprint-inner',
      show: false,
      polyline: {
        positions: [],
        width: 1.3,
        material: new Cesium.PolylineDashMaterialProperty({
          color: Cesium.Color.fromCssColorString('#3dffa2').withAlpha(0.48),
          dashLength: 12,
        }),
        arcType: Cesium.ArcType.GEODESIC,
      },
    });

    const apsideMarker = (id, colorHex) =>
      this.viewer.entities.add({
        id,
        show: false,
        position: Cesium.Cartesian3.ZERO,
        point: {
          pixelSize: 6,
          color: Cesium.Color.fromCssColorString(colorHex),
          outlineColor: Cesium.Color.fromCssColorString('#04070d'),
          outlineWidth: 2,
        },
        label: {
          text: '',
          font: TAG_FONT,
          fillColor: Cesium.Color.fromCssColorString(colorHex),
          outlineColor: Cesium.Color.fromCssColorString('#04070d'),
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new Cesium.Cartesian2(10, -8),
          horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
        },
      });

    this._apogeeEntity = apsideMarker('sel-apogee', '#b18bff');
    this._perigeeEntity = apsideMarker('sel-perigee', '#ffc46b');
  }

  _clearGroundTrack() {
    for (const e of this._groundTrackEntities) this.viewer.entities.remove(e);
    this._groundTrackEntities = [];
  }

  _refreshGroundTrack(now) {
    this._clearGroundTrack();
    if (this.dimmedForLaunch || !this.showGroundTrack || this.selectedId == null) return;
    const sat = this.sats.get(this.selectedId);
    if (!sat || sat.isGeo) return; // GEO sits at one sub-satellite point (~1°W)

    const { pastSegments, futureSegments } = sat.orbit.sampleGroundTrack(now, {
      pastPeriods: 0.6,
      futurePeriods: 1.35,
      pointsPerOrbit: 170,
    });

    const addSeg = (seg, isFuture) => {
      if (seg.length < 2) return;
      const positions = seg.map((p) => Cesium.Cartesian3.fromDegrees(p.lon, p.lat, 2500));
      const ent = this.viewer.entities.add({
        show: !this.dimmedForLaunch && this.showGroundTrack,
        polyline: {
          positions,
          width: isFuture ? 1.8 : 2.1,
          material: isFuture
            ? new Cesium.PolylineDashMaterialProperty({
                color: Cesium.Color.fromCssColorString('#59d7ff').withAlpha(0.55),
                dashLength: 14,
              })
            : new OrbitTrailMaterialProperty({
                color: COLOR_SELECTED.withAlpha(0.45),
                tailAlpha: 0.05,
                headAlpha: 0.85,
                reverse: false,
                dashCount: 0,
                coreSharpness: 1.4,
              }),
          arcType: Cesium.ArcType.NONE,
        },
      });
      this._groundTrackEntities.push(ent);
    };

    for (const seg of pastSegments) addSeg(seg, false);
    for (const seg of futureSegments) addSeg(seg, true);
    this._groundTrackSampledAt = now.getTime();
    this._groundTrackForId = this.selectedId;
  }

  _updateSelectionVisuals(now, force = false) {
    if (this.dimmedForLaunch || this.selectedId == null) {
      this._nadirEntity.show = false;
      this._subSatEntity.show = false;
      this._footprintOuter.show = false;
      this._footprintInner.show = false;
      this._apogeeEntity.show = false;
      this._perigeeEntity.show = false;
      this._clearGroundTrack();
      return;
    }

    const sat = this.sats.get(this.selectedId);
    if (!sat) return;
    const p = sat.orbit.positionEcf(now);
    const st = sat.orbit.state(now);
    if (!p || !st) return;

    const satPos = new Cesium.Cartesian3(p.x, p.y, p.z);
    const groundPos = Cesium.Cartesian3.fromDegrees(st.longitude, st.latitude, 1500);

    // Nadir drop-line & sub-satellite point
    this._nadirEntity.polyline.positions = [satPos, groundPos];
    this._nadirEntity.show = true;
    this._subSatEntity.position = groundPos;
    this._subSatEntity.show = true;

    // Live horizon & 5° comms visibility footprints
    const r0 = visibilityRadiusKm(st.altitudeKm, 0);
    const r5 = visibilityRadiusKm(st.altitudeKm, 5);
    if (r0 > 40) {
      this._footprintOuter.polyline.positions = surfaceCirclePositions(st.latitude, st.longitude, r0, 96, 2000);
      this._footprintOuter.show = true;
    } else {
      this._footprintOuter.show = false;
    }
    if (r5 > 40) {
      this._footprintInner.polyline.positions = surfaceCirclePositions(st.latitude, st.longitude, r5, 84, 2200);
      this._footprintInner.show = true;
    } else {
      this._footprintInner.show = false;
    }

    // Ground track refresh (every ~2.5% of orbit period or on selection/time jump)
    const periodMs = sat.elements.periodMin * 60 * 1000;
    if (
      force ||
      this._groundTrackForId !== this.selectedId ||
      Math.abs(now.getTime() - this._groundTrackSampledAt) > Math.max(25000, periodMs * 0.025)
    ) {
      this._refreshGroundTrack(now);
    }

    // Apogee & perigee 3D markers for elliptical orbits (e > 0.02, e.g. ASBM-1/2)
    if (sat.elements.eccentricity > 0.02) {
      if (
        force ||
        this._apsides.forId !== this.selectedId ||
        Math.abs(now.getTime() - this._apsides.sampledAt) > periodMs * 0.1
      ) {
        const prof = sat.orbit.sampleOrbitProfile(now, 140);
        this._apsides = {
          apogee: prof.apogee,
          perigee: prof.perigee,
          forId: this.selectedId,
          sampledAt: now.getTime(),
        };
      }
      const gmst = satellite.gstime(now);
      const cos = Math.cos(gmst);
      const sin = Math.sin(gmst);
      const toFixed = (eci) => new Cesium.Cartesian3(
        eci.x * cos + eci.y * sin,
        -eci.x * sin + eci.y * cos,
        eci.z,
      );
      if (this._apsides.apogee) {
        this._apogeeEntity.position = toFixed(this._apsides.apogee.eci);
        this._apogeeEntity.label.text = `APO ${Math.round(this._apsides.apogee.altKm).toLocaleString('en-US')} km`;
        this._apogeeEntity.show = true;
      }
      if (this._apsides.perigee) {
        this._perigeeEntity.position = toFixed(this._apsides.perigee.eci);
        this._perigeeEntity.label.text = `PER ${Math.round(this._apsides.perigee.altKm).toLocaleString('en-US')} km`;
        this._perigeeEntity.show = true;
      }
    } else {
      this._apogeeEntity.show = false;
      this._perigeeEntity.show = false;
    }
  }

  // ── Frame-synchronized trail updates (zero stutter / zero detachment) ─────
  _onPreRender() {
    if (this.dimmedForLaunch) return;

    const wallNow = performance.now();
    const simNow = this.now();
    const simMs = simNow.getTime();
    const simDelta = Math.abs(simMs - this._lastSimMs);

    // Update at ~30 fps when time-warped or selected, ~4 fps at 1× idle for low CPU
    const minWallStep = this.viewer.clock.multiplier > 1 ? 28 : (this.selectedId != null ? 55 : 220);
    if (wallNow - this._lastUpdateWallMs < minWallStep && simDelta < 2500) return;

    this._lastUpdateWallMs = wallNow;
    this._lastSimMs = simMs;

    const gmst = satellite.gstime(simNow);
    const cos = Math.cos(gmst);
    const sin = Math.sin(gmst);

    for (const sat of this.sats.values()) {
      const isSelected = sat.record.noradId === this.selectedId;
      if (!isSelected && !this.showAllOrbits) continue;

      const periodMs = sat.elements.periodMin * 60 * 1000;
      const maxStaleMs = isSelected
        ? Math.min(20000, periodMs * 0.012)
        : Math.min(45000, periodMs * 0.025);

      if (!sat.trail || Math.abs(simMs - sat.sampledAt) > maxStaleMs) {
        this._resample(sat, simNow);
      }
      if (!sat.trail) continue;

      this._rotateSatTrail(sat, simNow, cos, sin);
    }

    if (this.selectedId != null) {
      this._updateSelectionVisuals(simNow, false);
    }
  }

  _rotateSatTrail(sat, now, cosIn, sinIn) {
    if (!sat.trail) return;
    let cos = cosIn;
    let sin = sinIn;
    if (cos == null) {
      const gmst = satellite.gstime(now);
      cos = Math.cos(gmst);
      sin = Math.sin(gmst);
    }
    // Weld the trail junction exactly to the satellite's live ECEF position!
    const live = sat.orbit.positionEcf(now);
    const livePt = live ? new Cesium.Cartesian3(live.x, live.y, live.z) : null;

    if (sat.trail.past.length >= 2) {
      sat.pastEntity.polyline.positions = rotateEciArrayToFixed(sat.trail.past, cos, sin, livePt, false);
    }
    if (sat.trail.future.length >= 2) {
      sat.futureEntity.polyline.positions = rotateEciArrayToFixed(sat.trail.future, cos, sin, livePt, true);
    }
  }

  _resample(sat, now = new Date()) {
    try {
      const isSelected = sat.record.noradId === this.selectedId;
      if (sat.isGeo && !isSelected) {
        // Subtle short ±12% equatorial belt arc for unselected GEOs so they don't stack 3 giant full rings
        sat.trail = sat.orbit.sampleSpaceTrail(now, {
          pastPeriods: 0.12,
          futurePeriods: 0.12,
          pointsPerOrbit: 140,
        });
      } else {
        sat.trail = sat.orbit.sampleSpaceTrail(now, {
          pastPeriods: isSelected ? 0.65 : 0.45,
          futurePeriods: isSelected ? 0.85 : 0.45,
          pointsPerOrbit: isSelected ? 260 : 180,
        });
      }
      sat.sampledAt = now.getTime();
    } catch {
      sat.trail = null;
    }
  }
}

/** "ARCTIC WEATHER SATELLITE" → "Arctic Weather Satellite" for labels. */
export function displayName(name) {
  return name
    .toLowerCase()
    .replace(/(^|[\s-])\S/g, (c) => c.toUpperCase())
    .replace(/\bAissat\b/g, 'AISSat')
    .replace(/\bNorsat\b/g, 'NorSat')
    .replace(/\bArcsat\b/g, 'ArcSat')
    .replace(/\bHincube\b/g, 'HiNCube')
    .replace(/\bAsbm\b/g, 'ASBM')
    .replace(/\bHypso\b/g, 'HYPSO')
    .replace(/\bMimir\b/g, 'MIMIR')
    .replace(/\bCicero\b/g, 'CICERO');
}
