// 3D Cesium renderer & playback controller for the interactive
// "How it reached orbit" Launch & Orbital Insertion Visualizer.

/* global Cesium */

import { buildLaunchSimulation } from '../orbit/launch.js';

const TAG_FONT = '700 10.5px ui-monospace, "SF Mono", Menlo, monospace';

function makeVehicleSprite(burning) {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 28);
  if (burning) {
    glow.addColorStop(0, 'rgba(255, 240, 180, 0.95)');
    glow.addColorStop(0.32, 'rgba(255, 118, 56, 0.75)');
    glow.addColorStop(0.68, 'rgba(255, 59, 61, 0.25)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
  } else {
    glow.addColorStop(0, 'rgba(238, 246, 252, 0.95)');
    glow.addColorStop(0.35, 'rgba(61, 255, 162, 0.55)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
  }
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, 28, 0, Math.PI * 2);
  ctx.fill();

  // Crisp spacecraft / upper stage diamond
  ctx.beginPath();
  ctx.arc(cx, cy, burning ? 6.5 : 5.5, 0, Math.PI * 2);
  ctx.fillStyle = burning ? '#fff4d4' : '#3dffa2';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#060c16';
  ctx.stroke();

  return c.toDataURL();
}

const SPRITE_BURN = makeVehicleSprite(true);
const SPRITE_COAST = makeVehicleSprite(false);

export class LaunchVisualizer {
  constructor(viewer, { onUpdate, onStop } = {}) {
    this.viewer = viewer;
    this.onUpdate = onUpdate;
    this.onStop = onStop;

    this.active = false;
    this.sim = null;
    this.playing = false;
    this.progress = 0; // 0..1
    this.durationSec = 26; // full replay duration at 1× playback
    this.speed = 1;

    this._entities = [];
    this._vehicleEntity = null;
    this._activeTrailEntity = null;
    this._rafId = null;
    this._lastFrame = 0;
    this._lastPhaseIndex = -1;
    this._lastBurning = null;
  }

  start(record, elements) {
    this.stop({ silent: true });
    this.sim = buildLaunchSimulation(record, elements);
    this.active = true;
    this.playing = true;
    this.progress = 0;
    this._lastPhaseIndex = -1;
    this._lastBurning = null;

    this._buildEntities();
    this._frameCameraForPhase(0);
    this._applyProgress(0);

    this._lastFrame = performance.now();
    const tick = (now) => {
      if (!this.active) return;
      const dt = Math.min(0.08, (now - this._lastFrame) / 1000);
      this._lastFrame = now;

      if (this.playing) {
        this.progress = Math.min(1, this.progress + (dt * this.speed) / this.durationSec);
        this._applyProgress(this.progress);
        if (this.progress >= 1) {
          this.playing = false;
          this.onUpdate?.(this._snapshot());
        }
      }
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
    return this.sim;
  }

  stop({ silent = false } = {}) {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._rafId = null;
    for (const e of this._entities) this.viewer.entities.remove(e);
    this._entities = [];
    this._vehicleEntity = null;
    this._activeTrailEntity = null;

    const wasActive = this.active;
    this.active = false;
    this.playing = false;
    this.sim = null;
    if (wasActive && !silent) this.onStop?.();
  }

  togglePlay() {
    if (!this.active) return;
    if (this.progress >= 1) this.progress = 0;
    this.playing = !this.playing;
    this._lastFrame = performance.now();
    this.onUpdate?.(this._snapshot());
  }

  setProgress(u, { pause = false, framePhase = false } = {}) {
    if (!this.active) return;
    this.progress = Math.max(0, Math.min(1, u));
    if (pause) this.playing = false;
    this._applyProgress(this.progress, framePhase);
  }

  jumpToPhase(phaseIndex) {
    if (!this.active || !this.sim) return;
    const ph = this.sim.phases[phaseIndex];
    if (!ph) return;
    this.progress = ph.startU + 0.004;
    this._applyProgress(this.progress, true);
    this._frameCameraForPhase(phaseIndex);
  }

  _buildEntities() {
    const { sim } = this;

    // 1. Preview ghost arcs for every phase segment (soft translucent guide)
    for (const seg of sim.segments) {
      const col = Cesium.Color.fromCssColorString(seg.color);
      const positions = seg.pts.map((p) => new Cesium.Cartesian3(p.x, p.y, p.z));
      const ent = this.viewer.entities.add({
        polyline: {
          positions,
          width: seg.width,
          material: new Cesium.PolylineDashMaterialProperty({
            color: col.withAlpha(0.32),
            dashLength: 14,
          }),
          arcType: Cesium.ArcType.NONE,
        },
      });
      this._entities.push(ent);
    }

    // 2. Active illuminated trajectory grown up to current `progress`
    this._activeTrailEntity = this.viewer.entities.add({
      polyline: {
        positions: [],
        width: 5.5,
        material: new Cesium.PolylineGlowMaterialProperty({
          color: Cesium.Color.fromCssColorString('#ff7849').withAlpha(0.95),
          glowPower: 0.25,
        }),
        arcType: Cesium.ArcType.NONE,
      },
    });
    this._entities.push(this._activeTrailEntity);

    // 3. Burn & mission event markers on the 3D path
    for (const ev of sim.events) {
      const p = ev.state.posMeters;
      const col = Cesium.Color.fromCssColorString(ev.color);
      const ent = this.viewer.entities.add({
        position: new Cesium.Cartesian3(p.x, p.y, p.z),
        point: {
          pixelSize: ev.u === 0 ? 10 : 7,
          color: col,
          outlineColor: Cesium.Color.fromCssColorString('#04070d'),
          outlineWidth: 2,
        },
        label: {
          text: ev.code,
          font: TAG_FONT,
          fillColor: col,
          outlineColor: Cesium.Color.fromCssColorString('#04070d'),
          outlineWidth: 3.2,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new Cesium.Cartesian2(12, -10),
          horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
          disableDepthTestDistance: 3e6,
        },
      });
      this._entities.push(ent);
    }

    // 4. Moving rocket / spacecraft marker
    this._vehicleEntity = this.viewer.entities.add({
      position: Cesium.Cartesian3.ZERO,
      billboard: {
        image: SPRITE_BURN,
        width: 38,
        height: 38,
        verticalOrigin: Cesium.VerticalOrigin.CENTER,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });
    this._entities.push(this._vehicleEntity);
  }

  _applyProgress(u, forceCamera = false) {
    if (!this.sim) return;
    const st = this.sim.sampleAt(u);
    const pos = new Cesium.Cartesian3(st.posMeters.x, st.posMeters.y, st.posMeters.z);
    this._vehicleEntity.position = pos;

    if (st.phase.burning !== this._lastBurning) {
      this._lastBurning = st.phase.burning;
      this._vehicleEntity.billboard.image = st.phase.burning ? SPRITE_BURN : SPRITE_COAST;
      this._activeTrailEntity.polyline.material = new Cesium.PolylineGlowMaterialProperty({
        color: Cesium.Color.fromCssColorString(st.phase.color).withAlpha(0.95),
        glowPower: 0.25,
      });
    }

    // Sample active flown trail up to u (up to 160 smooth points; empty at t=0 to avoid degenerate 0-length polyline)
    if (u < 0.003) {
      this._activeTrailEntity.polyline.positions = [];
    } else {
      const count = Math.max(4, Math.round(u * 160));
      const trailPts = [];
      for (let i = 0; i <= count; i++) {
        const p = this.sim.sampleAt((i / count) * u).posMeters;
        trailPts.push(new Cesium.Cartesian3(p.x, p.y, p.z));
      }
      this._activeTrailEntity.polyline.positions = trailPts;
    }

    if (st.phaseIndex !== this._lastPhaseIndex) {
      const prev = this._lastPhaseIndex;
      this._lastPhaseIndex = st.phaseIndex;
      // Smoothly pull camera back at key orbital milestones so user sees the whole transfer
      if (forceCamera || (prev >= 0 && (st.phaseIndex === 2 || st.phaseIndex === 4))) {
        this._frameCameraForPhase(st.phaseIndex);
      }
    }

    this.onUpdate?.(this._snapshot(st));
  }

  _frameCameraForPhase(phaseIndex) {
    if (!this.sim) return;
    const { site, profile } = this.sim;
    let lon = site.lon;
    let lat = site.lat;
    let alt = 4.2e6;

    if (phaseIndex === 0) {
      // Launchpad liftoff close-up
      alt = 3.8e6;
    } else if (phaseIndex === 1) {
      const st = this.sim.sampleAt(0.24);
      lon = st.lon;
      lat = st.lat;
      alt = 8.5e6;
    } else if (phaseIndex === 2 || phaseIndex === 3) {
      if (profile === 'geo') {
        const st = this.sim.sampleAt(0.5);
        lon = st.lon;
        lat = 10;
        alt = 9.5e7;
      } else if (profile === 'heo') {
        lon = 15;
        lat = 58;
        alt = 9.8e7;
      } else {
        lon = 12;
        lat = 66;
        alt = 1.9e7;
      }
    } else {
      // Operational final orbit framed with Norway in view!
      if (profile === 'geo') {
        lon = -1;
        lat = 18;
        alt = 9.2e7;
      } else if (profile === 'heo') {
        lon = 15;
        lat = 64;
        alt = 9.8e7;
      } else {
        lon = 14;
        lat = 68;
        alt = 2.0e7;
      }
    }

    this.viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(lon, lat, alt),
      duration: 1.5,
    });
  }

  _snapshot(state) {
    return {
      sim: this.sim,
      state: state ?? this.sim?.sampleAt(this.progress),
      progress: this.progress,
      playing: this.playing,
    };
  }
}
