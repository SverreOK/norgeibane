// Application entry point. Boot order is chosen for resilience:
//   1. bundled snapshot → globe renders immediately, even offline
//   2. live CelesTrak refresh in the background (fresh TLEs + discovery of
//      newly launched Norwegian satellites)

import { config } from './config-loader.js';
import { initLanguage, t } from './i18n.js';
import { loadSnapshot, refreshLive, isOperational } from './data/catalog.js';
import { createViewer } from './globe/viewer.js';
import { SatelliteLayer, displayName } from './globe/satellites.js';
import { GroundStations } from './globe/stations.js';
import { LaunchVisualizer } from './globe/launch-viz.js';
import { InfoPanel } from './ui/panel.js';
import { SatelliteList } from './ui/list.js';
import { LaunchBar } from './ui/launch-bar.js';
import { Hud, loading } from './ui/hud.js';

const TLE_REFRESH_MS = 30 * 60 * 1000; // re-check caches every 30 min

async function boot() {
  initLanguage(config.defaultLanguage);
  loading.setText('loading');

  let includeInactive = config.includeInactive;
  let sats = [];
  let stations;
  let panel;
  let list;
  let launchViz;
  let launchBar;

  const viewer = await createViewer('globe');

  const layer = new SatelliteLayer(viewer, {
    onSelect: (noradId) => {
      if (noradId != null) {
        stations.select(null);
        panel.show(noradId);
      } else if (stations.selectedStationId == null) {
        panel.hide();
      }
      list.setActiveSatellite(noradId);
      stations.setTarget(noradId);
      if (noradId != null || stations.selectedStationId == null) {
        syncHash(noradId != null ? { sat: noradId } : null);
      }
    },
    onSelectStation: (stationId) => {
      if (stationId != null) {
        layer.deselect();
        stations.select(stationId);
      } else {
        stations.select(null);
      }
    },
  });
  layer.setShowAllOrbits(config.showAllOrbits);

  stations = new GroundStations(viewer, layer, {
    onSelectStation: (stationId) => {
      if (stationId != null) {
        panel.showStation(stationId);
        syncHash({ station: stationId });
      } else if (layer.selectedId == null) {
        panel.hide();
        syncHash(null);
      }
      list.setActiveStation(stationId);
    },
  });

  // ── Launch & Orbit Insertion 3D Simulator ──────────────────────────────
  function enterLaunchReplay(noradId) {
    const record = layer.getRecord(noradId);
    const orbit = layer.getOrbit(noradId);
    if (!record || !orbit) return;

    document.body.classList.add('launch-mode');
    panel.hide();
    layer.setLaunchMode(true);
    stations.setLaunchMode(true);
    const sim = launchViz.start(record, orbit.elements());
    launchBar.open(sim);
  }

  function exitLaunchReplay() {
    const returnSat = launchViz.sim?.record?.noradId ?? null;
    launchViz.stop({ silent: true });
    launchBar.close();
    document.body.classList.remove('launch-mode');
    layer.setLaunchMode(false);
    stations.setLaunchMode(false);
    if (returnSat != null) {
      layer.select(returnSat);
      panel.show(returnSat);
      layer.flyTo(returnSat);
    }
  }

  launchViz = new LaunchVisualizer(viewer, {
    onUpdate: (snap) => launchBar.update(snap),
    onStop: () => exitLaunchReplay(),
  });
  launchBar = new LaunchBar(launchViz, { onExit: () => exitLaunchReplay() });

  // ── Dual-mode Telemetry Panel & Tabbed Explorer ────────────────────────
  panel = new InfoPanel(layer, stations, {
    onClose: () => {
      layer.deselect();
      stations.select(null);
    },
    onSelectSat: (noradId) => {
      stations.select(null);
      layer.select(noradId);
      layer.flyTo(noradId);
    },
    onSelectStation: (stationId) => {
      layer.deselect();
      stations.select(stationId);
      stations.flyTo(stationId);
    },
    onLaunchReplay: (noradId) => enterLaunchReplay(noradId),
  });

  list = new SatelliteList(layer, stations, {
    onPickSat: (noradId) => {
      if (launchViz.active) exitLaunchReplay();
      stations.select(null);
      layer.select(noradId);
      layer.flyTo(noradId);
    },
    onPickStation: (stationId) => {
      if (launchViz.active) exitLaunchReplay();
      layer.deselect();
      stations.select(stationId);
      stations.flyTo(stationId);
    },
  });

  const coffee = document.getElementById('coffee');
  if (config.coffeeUrl) coffee.href = config.coffeeUrl;
  else coffee.remove();

  // Debug handle (console / tests)
  window.norgeibane = {
    viewer, layer, stations, launchViz, config,
    refresh: (...a) => refresh(...a),
  };

  const hud = new Hud({
    initialOrbits: config.showAllOrbits,
    initialGroundTrack: true,
    initialInactive: includeInactive,
    initialStations: true,
    onToggleOrbits: (v) => layer.setShowAllOrbits(v),
    onToggleGroundTrack: (v) => layer.setShowGroundTrack(v),
    onToggleInactive: (v) => {
      includeInactive = v;
      if (v) {
        refresh();
      } else {
        for (const { record } of layer.all()) {
          if (!isOperational(record)) layer.removeSatellite(record.noradId);
        }
        hud.setCount(layer.count);
        list.render();
      }
    },
    onToggleStations: (v) => stations.setVisible(v),
    onToggleBorders: (v) => viewer._imageryControl?.setBorders(v),
    onMapStyle: (style) => viewer._imageryControl?.setStyle(style),
    onSpeed: (mult) => { viewer.clock.multiplier = mult; },
    onNow: () => {
      viewer.clock.multiplier = 1;
      viewer.clock.currentTime = Cesium.JulianDate.now();
    },
    getTime: () => layer.now(),
  });

  // Escape key cleanly closes Launch Replay or Info Panel
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (launchViz.active) exitLaunchReplay();
      else {
        layer.deselect();
        stations.select(null);
      }
    }
  });

  // ── Deep links: #hypso-1, #51053, or #station:svalsat ──────────────────
  const slugOf = (record) => displayName(record.name).toLowerCase().replace(/\s+/g, '-');
  let applyingHash = false;

  function syncHash(target) {
    if (applyingHash) return;
    if (target?.station) {
      history.replaceState(null, '', `#station:${target.station}`);
    } else if (target?.sat != null) {
      const record = layer.getRecord(target.sat);
      history.replaceState(null, '', record
        ? `#${slugOf(record)}`
        : window.location.pathname + window.location.search);
    } else {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }

  function applyHash(fly) {
    const hash = decodeURIComponent(window.location.hash.slice(1)).toLowerCase();
    if (!hash) return;
    if (hash.startsWith('station:')) {
      const stId = hash.slice('station:'.length);
      if (stations.get(stId)) {
        applyingHash = true;
        layer.deselect();
        stations.select(stId);
        applyingHash = false;
        if (fly) stations.flyTo(stId);
      }
      return;
    }
    const sat = layer.all().find(
      (s) => slugOf(s.record) === hash || String(s.record.noradId) === hash,
    );
    if (!sat || layer.selectedId === sat.record.noradId) return;
    applyingHash = true;
    stations.select(null);
    layer.select(sat.record.noradId);
    applyingHash = false;
    if (fly) layer.flyTo(sat.record.noradId);
  }
  window.addEventListener('hashchange', () => applyHash(true));

  loading.setText('loadingTle');
  try {
    sats = await loadSnapshot();
  } catch (err) {
    console.error('Snapshot failed, relying on live data only:', err);
  }
  addAll();
  loading.hide();
  applyHash(true);

  async function addAll() {
    let added = 0;
    for (const sat of sats) {
      if (!sat.tle1) continue;
      if (!includeInactive && !isOperational(sat)) continue;
      if (layer.addSatellite(sat)) added++;
    }
    if (added) {
      hud.setCount(layer.count);
      list.render();
    }
  }

  let refreshChain = Promise.resolve();
  function refresh() {
    refreshChain = refreshChain.then(doRefresh, doRefresh);
    return refreshChain;
  }

  async function doRefresh() {
    const { ok } = await refreshLive(
      sats,
      includeInactive,
      (rec) => {
        if (includeInactive || isOperational(rec)) {
          layer.addSatellite(rec);
          hud.setCount(layer.count);
          list.render();
        }
      },
      (rec) => layer.updateTle(rec),
    );
    hud.setStatus(ok ? null : 'offline');
    addAll();
  }

  await refresh();
  setInterval(refresh, TLE_REFRESH_MS);
}

boot().catch((err) => {
  console.error(err);
  const el = document.querySelector('#loading .loading-text');
  if (el) el.textContent = `${t('loading')} — ${err.message}`;
});
