// Dual-mode telemetry panel:
//   1. Satellite Telemetry Mode: live dynamics (altitude + climb rate, orbital
//      & ground speed, eclipse state, heading, LST, footprint), live altitude
//      profile SVG, active ground-station RF links, next passes over Norway,
//      launch & spacecraft specs, full orbital elements, raw TLE, and a button
//      to trigger the 3D "How it reached orbit" launch simulator.
//   2. Ground Station Telemetry Mode: operator/specs, local solar time &
//      day/night state, live polar Az/El skyplot radar SVG, real-time list of
//      visible Norwegian satellites (elevation, azimuth, slant range, signal
//      latency, Doppler trend), and upcoming pass predictions.

import { t, getLanguage, onLanguageChange } from '../i18n.js';
import { missionFor } from '../data/missions.js';
import { launchInfoFor } from '../data/launches.js';
import { CLASSES, iconSvg } from '../data/classify.js';
import { STATION_CATEGORIES } from '../data/stations-data.js';
import { localSolarTime, solarElevationDeg } from '../orbit/propagator.js';
import { displayName } from '../globe/satellites.js';

export class InfoPanel {
  constructor(layer, stations, { onClose, onSelectSat, onSelectStation, onLaunchReplay } = {}) {
    this.layer = layer;
    this.stations = stations;
    this.onClose = onClose;
    this.onSelectSat = onSelectSat;
    this.onSelectStation = onSelectStation;
    this.onLaunchReplay = onLaunchReplay;

    this.mode = null; // 'satellite' | 'station' | null
    this.noradId = null;
    this.stationId = null;
    this._cachedPasses = null;
    this._cachedPassesAt = 0;

    this.el = document.getElementById('info-panel');
    this.el.querySelector('.panel-close').addEventListener('click', () => {
      this.onClose?.();
    });

    // Delegated clicks inside the panel (launch replay, jump to station/satellite)
    this.el.addEventListener('click', (e) => {
      const launchBtn = e.target.closest('[data-launch-replay]');
      if (launchBtn && this.noradId != null) {
        this.onLaunchReplay?.(this.noradId);
        return;
      }
      const stLink = e.target.closest('[data-jump-station]');
      if (stLink) {
        this.onSelectStation?.(stLink.dataset.jumpStation);
        return;
      }
      const satLink = e.target.closest('[data-jump-sat]');
      if (satLink) {
        this.onSelectSat?.(Number(satLink.dataset.jumpSat));
      }
    });

    this._timer = null;
    onLanguageChange(() => {
      if (this.mode === 'satellite' && this.noradId != null) this.show(this.noradId);
      else if (this.mode === 'station' && this.stationId != null) this.showStation(this.stationId);
    });
  }

  // ── Mode 1: Satellite Telemetry ──────────────────────────────────────────
  show(noradId) {
    const record = this.layer.getRecord(noradId);
    const orbit = this.layer.getOrbit(noradId);
    if (!record || !orbit) return this.hide();

    this.mode = 'satellite';
    this.noradId = noradId;
    this.stationId = null;

    const lang = getLanguage();
    const mission = missionFor(noradId, lang);
    const el = orbit.elements();
    const launch = launchInfoFor(record, el);
    const classKey = this.layer.getClass(noradId);
    const cls = CLASSES[classKey];
    const operational = ['+', 'P', 'B', 'S', 'X'].includes(record.opsStatus);
    const covers = classKey === 'geo' ? false : el.inclinationDeg > 57;

    const now = this.layer.now();
    const ageHrs = (now.getTime() - el.epoch.getTime()) / 3600000;
    const ageLabel = formatTleAge(ageHrs, lang);
    const profileSvg = buildAltitudeSparkline(orbit.sampleOrbitProfile(now, 96), el, cls.color);
    const norwayPasses = this.stations.nextNorwayPasses(noradId, now);
    this._cachedPasses = norwayPasses;
    this._cachedPassesAt = now.getTime();

    this.el.style.setProperty('--type-color', cls.color);
    this.el.querySelector('.panel-type').innerHTML =
      `${iconSvg(classKey, 13)}<span>${cls.label[lang]}</span>`;
    this.el.querySelector('.panel-title').textContent = displayName(record.name);
    this.el.querySelector('.panel-subtitle').textContent =
      `${t('noradId')} ${record.noradId} · ${record.intlDes} · ${el.orbitRegime}`;

    this.el.querySelector('.panel-static').innerHTML = `
      <div class="fact-grid">
        ${fact(t('operator'), esc(mission?.operator ?? record.owner))}
        ${fact(t('status'), `<span class="badge ${operational ? 'badge-active' : 'badge-inactive'}">${operational ? t('active') : t('inactive')}</span>`)}
        ${fact(t('orbitRegime'), esc(t(`regime${el.orbitRegime}`) || el.orbitRegime), 'fact-wide')}
      </div>
      <p class="mission">${esc(mission?.description ?? t('unknownMission'))}</p>

      <button class="launch-cta" data-launch-replay>
        <span class="launch-cta-icon" aria-hidden="true">🚀</span>
        <span class="launch-cta-text">
          <strong>${t('launchReplayBtn')}</strong>
          <small>${esc(launch.vehicle)} · ${esc(launch.site.name[lang] ?? launch.site.name.en)}</small>
        </span>
        <span class="launch-cta-arrow" aria-hidden="true">→</span>
      </button>

      <h3>${t('liveOrbit')}<span class="live-dot" aria-hidden="true"></span></h3>
      <div class="status-pills">
        <span class="mini-pill" data-hero="illum">—</span>
        <span class="mini-pill" data-hero="dir">—</span>
        <span class="mini-pill" data-hero="lst">LST --:--</span>
      </div>
      <div class="hero-grid">
        <div class="hero">
          <span class="hero-value" data-hero="alt">—</span>
          <span class="hero-label">${t('altitude')} · <em class="hero-sub" data-hero="vspeed">—</em></span>
        </div>
        <div class="hero">
          <span class="hero-value" data-hero="vel">—</span>
          <span class="hero-label">${t('velocity')} · <em class="hero-sub" data-hero="gspeed">—</em></span>
        </div>
      </div>
      <div class="norway-row">
        <span class="norway-coords" data-hero="coords">—</span>
        <span class="badge" data-hero="norway">—</span>
      </div>
      <div class="fact-grid coverage-grid">
        ${fact(t('footprint'), '<span data-hero="foot">—</span>')}
        ${fact(t('earthVisible'), '<span data-hero="earthpct">—</span>')}
        ${fact(t('horizonRange'), '<span data-hero="horiz">—</span>')}
        ${fact(t('heading'), '<span data-hero="head">—</span>')}
        ${fact(t('coverage'), covers
          ? `<span class="cover-yes">${t('coversYes')}</span>`
          : `<span class="cover-no">${t('coversNo')}</span>`, 'fact-wide')}
      </div>

      ${profileSvg ? `<h3>${t('orbitProfile')}</h3><div class="sparkline-wrap">${profileSvg}</div>` : ''}

      <h3>${t('activeLinks')}</h3>
      <div class="link-list" data-hero="links"></div>

      <h3>${t('nextNorwayPasses')}</h3>
      <div class="pass-list" data-hero="norway-passes"></div>

      <h3>${t('spacecraftSpecs')}</h3>
      <div class="fact-grid">
        ${fact(t('launchDate'), esc(record.launchDate || '—'))}
        ${fact(t('launchVehicle'), esc(launch.vehicle))}
        ${fact(t('launchSite'), esc(`${launch.site.name[lang] ?? launch.site.name.en} (${launch.site.code})`), 'fact-wide')}
        ${launch.mission ? fact(t('launchMission'), esc(launch.mission), 'fact-wide') : ''}
        ${launch.massKg ? fact(t('launchMass'), `${fmt(launch.massKg, launch.massKg < 20 ? 1 : 0)} kg`) : ''}
        ${launch.bus ? fact(t('spacecraftBus'), esc(launch.bus)) : ''}
        ${launch.bands ? fact(t('rfBands'), esc(launch.bands), 'fact-wide') : ''}
      </div>

      <h3>${t('elements')}</h3>
      <div class="fact-grid">
        ${fact(t('inclination'), `${fmt(el.inclinationDeg, 2)}°`)}
        ${fact(t('period'), `${fmt(el.periodMin, 1)} ${t('minutes')}`)}
        ${fact(t('apogee'), `${fmt(el.apogeeKm, 0)} km`)}
        ${fact(t('perigee'), `${fmt(el.perigeeKm, 0)} km`)}
        ${fact(t('eccentricity'), el.eccentricity.toFixed(5))}
        ${fact(t('meanMotion'), `${fmt(el.meanMotionRevDay, 3)}`)}
        ${fact(t('raan'), `${fmt(el.raanDeg, 2)}°`)}
        ${fact(t('argPerigee'), `${fmt(el.argPerigeeDeg, 2)}°`)}
        ${el.revNumber != null ? fact(t('revNumber'), fmt(el.revNumber, 0)) : ''}
        ${fact(t('bstarDrag'), el.bstar.toExponential(2))}
        ${fact(t('dataUpdated'), `${esc(el.epoch.toISOString().slice(0, 16).replace('T', ' '))} UTC (${esc(ageLabel)})`, 'fact-wide')}
      </div>

      <h3>${t('rawTle')}</h3>
      <pre class="tle">${esc(record.name)}\n${esc(record.tle1)}\n${esc(record.tle2)}</pre>
    `;

    this.el.classList.add('open');
    this._tickLive();
    clearInterval(this._timer);
    this._timer = setInterval(() => this._tickLive(), 1000);
  }

  // ── Mode 2: Ground Station Telemetry ─────────────────────────────────────
  showStation(stationId) {
    const st = this.stations.get(stationId);
    if (!st) return this.hide();

    this.mode = 'station';
    this.stationId = stationId;
    this.noradId = null;

    const lang = getLanguage();
    const style = STATION_CATEGORIES[st.cat] ?? STATION_CATEGORIES.global;
    const now = this.layer.now();
    this._cachedPasses = this.stations.upcomingPassesForStation(stationId, now, 6);
    this._cachedPassesAt = now.getTime();

    this.el.style.setProperty('--type-color', style.accent);
    this.el.querySelector('.panel-type').innerHTML =
      `<span class="station-dot-badge" style="background:${style.accent}"></span><span>${esc(style.label[lang] ?? style.label.en)}</span>`;
    this.el.querySelector('.panel-title').textContent = st.name;
    this.el.querySelector('.panel-subtitle').textContent =
      `${st.location[lang] ?? st.location.en} · ${fmtLat(st.lat)} ${fmtLon(st.lon)}`;

    this.el.querySelector('.panel-static').innerHTML = `
      <div class="fact-grid">
        ${fact(t('operator'), esc(st.operator), 'fact-wide')}
        ${fact(t('stationElevation'), `${fmt(st.altM, 0)} m`)}
        ${fact(t('localSolarTime'), '<span data-st="lst">—</span>')}
        ${fact(t('stationAntennas'), esc(st.antennas || '—'))}
        ${fact(t('stationBands'), esc(st.bands || '—'))}
      </div>
      <p class="mission">${esc(st.desc[lang] ?? st.desc.en)}</p>
      <p class="station-note">${t('leoMaskNote')}</p>

      <h3>${t('skyplotTitle')}<span class="live-dot" aria-hidden="true"></span></h3>
      <div class="skyplot-wrap" data-st="skyplot"></div>

      <h3>${t('inViewNow')} (<span data-st="view-cnt">0</span>)</h3>
      <div class="link-list" data-st="in-view"></div>

      <h3>${t('upcomingPasses')}</h3>
      <div class="pass-list" data-st="passes"></div>
    `;

    this.el.classList.add('open');
    this._tickLive();
    clearInterval(this._timer);
    this._timer = setInterval(() => this._tickLive(), 1000);
  }

  hide() {
    this.mode = null;
    this.noradId = null;
    this.stationId = null;
    clearInterval(this._timer);
    this._timer = null;
    this.el.classList.remove('open');
  }

  _tickLive() {
    if (this.mode === 'satellite') this._tickSatellite();
    else if (this.mode === 'station') this._tickStation();
  }

  _tickSatellite() {
    if (this.noradId == null) return;
    const orbit = this.layer.getOrbit(this.noradId);
    if (!orbit) return;
    const now = this.layer.now();
    const s = orbit.state(now);
    if (!s) return;

    const q = (name) => this.el.querySelector(`[data-hero="${name}"]`);
    q('alt').textContent = `${fmt(s.altitudeKm, 1)} km`;
    const sign = s.verticalSpeedMS >= 0 ? '+' : '';
    q('vspeed').textContent = `${sign}${fmt(s.verticalSpeedMS, 0)} m/s`;
    q('vel').textContent = `${fmt(s.velocityKmS, 2)} km/s`;
    q('gspeed').textContent = `${t('groundSpeed').toLowerCase()} ${fmt(s.groundSpeedKmS, 2)}`;
    q('coords').textContent = `${fmtLat(s.latitude)}  ·  ${fmtLon(s.longitude)}`;
    q('foot').textContent = `${fmt(s.footprintRadiusKm, 0)} km`;
    q('horiz').textContent = `${fmt(s.horizonRangeKm, 0)} km`;
    q('earthpct').textContent = `${fmt(s.earthCoveragePct, 1)}%`;
    q('head').textContent = `${Math.round(s.headingDeg)}° ${compassDir(s.headingDeg)}`;

    const illumEl = q('illum');
    const illumMap = {
      sunlit: { icon: '☀', text: t('sunlit'), cls: 'pill-sun' },
      penumbra: { icon: '◐', text: t('penumbra'), cls: 'pill-pen' },
      umbra: { icon: '●', text: t('umbra'), cls: 'pill-umb' },
    };
    const im = illumMap[s.illumination] ?? illumMap.sunlit;
    illumEl.textContent = `${im.icon} ${im.text}`;
    illumEl.className = `mini-pill ${im.cls}`;

    q('dir').textContent = s.ascending ? `↗ ${t('ascending')}` : `↘ ${t('descending')}`;
    q('lst').textContent = `LST ${s.localSolarTime}`;

    const badge = q('norway');
    const key = s.norway === 'over' ? 'overNorway' : s.norway === 'near' ? 'nearNorway' : 'notOverNorway';
    badge.textContent = t(key);
    badge.className = `badge ${s.norway === 'over' ? 'badge-norway' : s.norway === 'near' ? 'badge-near' : 'badge-plain'}`;

    // Live ground station RF links
    const linksEl = q('links');
    const links = this.stations.stationsSeeing(this.noradId, now);
    if (!links.length) {
      linksEl.innerHTML = `<div class="empty-note">${t('noActiveLinks')}</div>`;
    } else {
      linksEl.innerHTML = links.slice(0, 6).map((lk) => {
        const trend = lk.rangeRateKmS < -0.05 ? '↑' : lk.rangeRateKmS > 0.05 ? '↓' : '•';
        return `
          <button class="link-row" data-jump-station="${esc(lk.station.id)}">
            <span class="link-name">
              <span class="link-dot"></span>
              ${esc(lk.station.name)}
            </span>
            <span class="link-metrics">
              <em>${t('elevShort')} ${lk.elevationDeg.toFixed(1)}°</em>
              <span>${t('azShort')} ${Math.round(lk.azimuthDeg)}°</span>
              <span>${fmt(lk.rangeKm, 0)} km ${trend}</span>
              <span>${lk.lightTimeMs.toFixed(1)} ms</span>
            </span>
          </button>`;
      }).join('');
    }

    // Refresh cached Norway passes if time jumped significantly
    if (!this._cachedPasses || Math.abs(now.getTime() - this._cachedPassesAt) > 120000) {
      this._cachedPasses = this.stations.nextNorwayPasses(this.noradId, now);
      this._cachedPassesAt = now.getTime();
    }
    const passEl = q('norway-passes');
    if (passEl && this._cachedPasses) {
      passEl.innerHTML = this._cachedPasses.map((item) => {
        if (item.continuous) {
          return `
            <div class="pass-row">
              <button class="pass-target" data-jump-station="${esc(item.station.id)}">${esc(item.station.name)}</button>
              <span class="badge badge-active">${t('continuousVis')} (${item.currentLook.elevationDeg.toFixed(1)}°)</span>
            </div>`;
        }
        const next = item.passes[0];
        if (!next) {
          return `
            <div class="pass-row">
              <button class="pass-target" data-jump-station="${esc(item.station.id)}">${esc(item.station.name)}</button>
              <span class="pass-meta">${t('belowHorizon')}</span>
            </div>`;
        }
        const deltaSec = (next.aos.getTime() - now.getTime()) / 1000;
        const when = deltaSec <= 0
          ? `<span class="badge badge-active">${t('inProgress')}</span>`
          : `<span class="pass-countdown">T-${formatCountdown(deltaSec)}</span>`;
        return `
          <div class="pass-row">
            <button class="pass-target" data-jump-station="${esc(item.station.id)}">${esc(item.station.name)}</button>
            <span class="pass-right">
              ${when}
              <span class="pass-meta">${t('maxElev')} ${next.maxElevDeg.toFixed(0)}° · ${Math.round(next.durationSec / 60)}m</span>
            </span>
          </div>`;
      }).join('');
    }
  }

  _tickStation() {
    if (!this.stationId) return;
    const st = this.stations.get(this.stationId);
    if (!st) return;
    const now = this.layer.now();
    const q = (k) => this.el.querySelector(`[data-st="${k}"]`);

    // Local solar time & day/twilight/night indicator
    const sunEl = solarElevationDeg(st.lat, st.lon, now);
    const sunTag = sunEl > 0
      ? `☀ ${t('stationDay')}`
      : sunEl > -12
        ? `◐ ${t('stationTwilight')}`
        : `☾ ${t('stationNight')}`;
    const lstEl = q('lst');
    if (lstEl) lstEl.textContent = `${localSolarTime(st.lon, now)} · ${sunTag}`;

    // Visible Norwegian satellites
    const visible = this.stations.satellitesInView(this.stationId, now);
    const cntEl = q('view-cnt');
    if (cntEl) cntEl.textContent = String(visible.length);

    // Live polar skyplot SVG
    const skyEl = q('skyplot');
    if (skyEl) skyEl.innerHTML = buildSkyplotSvg(visible);

    // Satellites in view table
    const viewEl = q('in-view');
    if (viewEl) {
      if (!visible.length) {
        viewEl.innerHTML = `<div class="empty-note">${t('noSatsInView')}</div>`;
      } else {
        viewEl.innerHTML = visible.map((v) => {
          const col = (CLASSES[v.classKey] ?? CLASSES.other).color;
          const trend = v.rangeRateKmS < -0.05
            ? `<span class="trend-up" title="${t('approaching')}">↑</span>`
            : v.rangeRateKmS > 0.05
              ? `<span class="trend-dn" title="${t('receding')}">↓</span>`
              : '•';
          return `
            <button class="link-row ${v.inMask ? '' : 'link-low'}" data-jump-sat="${v.record.noradId}">
              <span class="link-name">
                <span class="link-dot" style="background:${col};box-shadow:0 0 7px ${col}"></span>
                ${esc(displayName(v.record.name))}
              </span>
              <span class="link-metrics">
                <em>${t('elevShort')} ${v.elevationDeg.toFixed(1)}°</em>
                <span>${t('azShort')} ${Math.round(v.azimuthDeg)}° ${compassDir(v.azimuthDeg)}</span>
                <span>${fmt(v.rangeKm, 0)} km ${trend}</span>
                <span>${v.lightTimeMs.toFixed(1)} ms</span>
              </span>
            </button>`;
        }).join('');
      }
    }

    // Upcoming passes (recompute every 2 min or on time warp jump)
    if (!this._cachedPasses || Math.abs(now.getTime() - this._cachedPassesAt) > 120000) {
      this._cachedPasses = this.stations.upcomingPassesForStation(this.stationId, now, 6);
      this._cachedPassesAt = now.getTime();
    }
    const passesEl = q('passes');
    if (passesEl) {
      if (!this._cachedPasses.length) {
        passesEl.innerHTML = `<div class="empty-note">${t('noUpcomingPasses')}</div>`;
      } else {
        passesEl.innerHTML = this._cachedPasses.map((p) => {
          const col = (CLASSES[p.classKey] ?? CLASSES.other).color;
          const deltaSec = (p.aos.getTime() - now.getTime()) / 1000;
          const when = deltaSec <= 0
            ? `<span class="badge badge-active">${t('inProgress')}</span>`
            : `<span class="pass-countdown">T-${formatCountdown(deltaSec)}</span>`;
          return `
            <div class="pass-row">
              <button class="pass-target" data-jump-sat="${p.record.noradId}">
                <span class="link-dot" style="background:${col}"></span>
                ${esc(displayName(p.record.name))}
              </button>
              <span class="pass-right">
                ${when}
                <span class="pass-meta">${t('maxElev')} ${p.maxElevDeg.toFixed(0)}° · ${Math.round(p.durationSec / 60)}m</span>
              </span>
            </div>`;
        }).join('');
      }
    }
  }
}

// ── Inline SVG Telemetry Visualizations ────────────────────────────────────

function buildAltitudeSparkline(profile, el, color) {
  if (!profile?.points?.length || el.orbitRegime === 'GEO') return '';
  const pts = profile.points;
  const minAlt = Math.min(...pts.map((p) => p.altKm));
  const maxAlt = Math.max(...pts.map((p) => p.altKm));
  const span = Math.max(5, maxAlt - minAlt);
  const w = 310;
  const h = 68;
  const padX = 8;
  const padY = 12;

  const xy = pts.map((p) => {
    const x = padX + p.frac * (w - padX * 2);
    const y = h - padY - ((p.altKm - minAlt) / span) * (h - padY * 2);
    return [x, y];
  });
  const lineD = xy.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${(w - padX).toFixed(1)},${(h - padY).toFixed(1)} L${padX},${(h - padY).toFixed(1)} Z`;
  const midPt = xy[Math.floor(xy.length / 2)];

  return `
    <svg class="sparkline" viewBox="0 0 ${w} ${h}" role="img" aria-label="Altitude profile">
      <defs>
        <linearGradient id="altGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${color}" stop-opacity="0.32"/>
          <stop offset="100%" stop-color="${color}" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      <path d="${areaD}" fill="url(#altGrad)"/>
      <path d="${lineD}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round"/>
      <line x1="${midPt[0].toFixed(1)}" y1="${padY - 4}" x2="${midPt[0].toFixed(1)}" y2="${h - padY}" stroke="rgba(255,255,255,0.22)" stroke-dasharray="2 2"/>
      <circle cx="${midPt[0].toFixed(1)}" cy="${midPt[1].toFixed(1)}" r="4" fill="#ff3b3d" stroke="#fff" stroke-width="1.4"/>
      <text x="${padX}" y="9" fill="rgba(222,236,248,0.62)" font-size="8.5" font-family="ui-monospace, monospace">MAX ${Math.round(maxAlt).toLocaleString('en-US')} km</text>
      <text x="${w - padX}" y="${h - 1}" text-anchor="end" fill="rgba(222,236,248,0.52)" font-size="8.5" font-family="ui-monospace, monospace">MIN ${Math.round(minAlt).toLocaleString('en-US')} km</text>
    </svg>`;
}

function buildSkyplotSvg(visibleSats) {
  const size = 186;
  const cx = size / 2;
  const cy = size / 2;
  const R = 74;

  const rings = [
    { deg: 0, r: R, dash: '' },
    { deg: 30, r: R * (2 / 3), dash: '3 3' },
    { deg: 60, r: R * (1 / 3), dash: '3 3' },
  ];

  const dots = visibleSats.map((s) => {
    const rad = R * (1 - Math.max(0, Math.min(90, s.elevationDeg)) / 90);
    const azRad = (s.azimuthDeg * Math.PI) / 180;
    const x = cx + rad * Math.sin(azRad);
    const y = cy - rad * Math.cos(azRad);
    const col = (CLASSES[s.classKey] ?? CLASSES.other).color;
    const shortName = displayName(s.record.name).replace(/^Arctic Weather Satellite$/i, 'AWS');
    return `
      <g class="sky-sat">
        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${s.inMask ? 5.5 : 3.8}" fill="${col}" opacity="0.24"/>
        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${s.inMask ? 3.2 : 2.3}" fill="${col}" stroke="#04070d" stroke-width="1"/>
        <text x="${(x + 5).toFixed(1)}" y="${(y + 3).toFixed(1)}" fill="#eef6fc" font-size="8.5" font-family="ui-monospace, monospace">${esc(shortName)}</text>
      </g>`;
  }).join('');

  return `
    <svg class="skyplot" viewBox="0 0 ${size} ${size}" role="img" aria-label="Polar skyplot">
      <circle cx="${cx}" cy="${cy}" r="${R}" fill="rgba(6, 16, 30, 0.55)"/>
      ${rings.map((rg) => `<circle cx="${cx}" cy="${cy}" r="${rg.r.toFixed(1)}" fill="none" stroke="rgba(160,210,245,0.22)" stroke-width="1" ${rg.dash ? `stroke-dasharray="${rg.dash}"` : ''}/>`).join('')}
      <line x1="${cx}" y1="${cy - R}" x2="${cx}" y2="${cy + R}" stroke="rgba(160,210,245,0.14)"/>
      <line x1="${cx - R}" y1="${cy}" x2="${cx + R}" y2="${cy}" stroke="rgba(160,210,245,0.14)"/>
      <text x="${cx}" y="12" text-anchor="middle" fill="#3dffa2" font-size="9.5" font-weight="700" font-family="ui-monospace, monospace">N</text>
      <text x="${size - 8}" y="${cy + 3}" text-anchor="middle" fill="rgba(222,236,248,0.55)" font-size="9" font-family="ui-monospace, monospace">E</text>
      <text x="${cx}" y="${size - 4}" text-anchor="middle" fill="rgba(222,236,248,0.55)" font-size="9" font-family="ui-monospace, monospace">S</text>
      <text x="9" y="${cy + 3}" text-anchor="middle" fill="rgba(222,236,248,0.55)" font-size="9" font-family="ui-monospace, monospace">W</text>
      <text x="${cx + 3}" y="${(cy - R * (2 / 3) + 9).toFixed(1)}" fill="rgba(222,236,248,0.38)" font-size="7.5" font-family="ui-monospace, monospace">30°</text>
      <text x="${cx + 3}" y="${(cy - R * (1 / 3) + 9).toFixed(1)}" fill="rgba(222,236,248,0.38)" font-size="7.5" font-family="ui-monospace, monospace">60°</text>
      ${dots}
    </svg>`;
}

// ── Formatting helpers ─────────────────────────────────────────────────────

function fact(label, valueHtml, extraClass = '') {
  return `<div class="fact ${extraClass}"><span class="fact-label">${label}</span><span class="fact-value">${valueHtml}</span></div>`;
}

function fmt(n, digits) {
  return Number(n).toLocaleString(getLanguage() === 'no' ? 'nb-NO' : 'en-GB', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtLat(lat) {
  return `${Math.abs(lat).toFixed(3)}°${lat >= 0 ? 'N' : 'S'}`;
}

function fmtLon(lon) {
  return `${Math.abs(lon).toFixed(3)}°${lon >= 0 ? 'E' : 'W'}`;
}

function compassDir(deg) {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
}

function formatCountdown(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function formatTleAge(hours, lang) {
  const absH = Math.abs(hours);
  if (absH < 1) return lang === 'no' ? '<1t gammel' : '<1h old';
  if (absH < 48) return lang === 'no' ? `${Math.round(absH)}t gammel` : `${Math.round(absH)}h old`;
  const days = Math.round(absH / 24);
  return lang === 'no' ? `${days}d gammel` : `${days}d old`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
