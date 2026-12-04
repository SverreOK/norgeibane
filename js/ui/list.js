// Sidebar explorer with two tabs: Satellites (grouped by mission class) and
// Ground Stations (Norwegian hubs/spaceport/teleports + KSAT global network).

import { t, getLanguage, onLanguageChange } from '../i18n.js';
import { CLASSES, iconSvg } from '../data/classify.js';
import { STATION_CATEGORIES } from '../data/stations-data.js';
import { displayName } from '../globe/satellites.js';

const CLASS_ORDER = ['maritime', 'science', 'geo', 'heo', 'other'];

export class SatelliteList {
  constructor(layer, stations, { onPickSat, onPickStation } = {}) {
    this.layer = layer;
    this.stations = stations;
    this.onPickSat = onPickSat;
    this.onPickStation = onPickStation;
    this.activeTab = 'satellites'; // 'satellites' | 'stations'

    this.el = document.getElementById('sat-list');
    this.bodyEl = this.el.querySelector('.list-body');
    this.toggleBtn = document.getElementById('list-toggle');
    this.tabBtns = this.el.querySelectorAll('.list-tab');

    this.toggleBtn.addEventListener('click', () => {
      this.el.classList.toggle('open');
      this.toggleBtn.classList.toggle('active', this.el.classList.contains('open'));
    });
    if (window.matchMedia('(min-width: 900px)').matches) {
      this.el.classList.add('open');
      this.toggleBtn.classList.add('active');
    }

    for (const btn of this.tabBtns) {
      btn.addEventListener('click', () => {
        this.activeTab = btn.dataset.tab;
        for (const b of this.tabBtns) b.classList.toggle('active', b === btn);
        this.render();
      });
    }

    this.bodyEl.addEventListener('click', (e) => {
      const satRow = e.target.closest('[data-norad]');
      if (satRow) {
        this.onPickSat?.(Number(satRow.dataset.norad));
        return;
      }
      const stRow = e.target.closest('[data-station]');
      if (stRow) {
        this.onPickStation?.(stRow.dataset.station);
      }
    });

    onLanguageChange(() => this.render());
  }

  render() {
    for (const b of this.tabBtns) {
      b.textContent = b.dataset.tab === 'satellites' ? t('tabSatellites') : t('tabStations');
      b.classList.toggle('active', b.dataset.tab === this.activeTab);
    }

    if (this.activeTab === 'stations') {
      this._renderStations();
    } else {
      this._renderSatellites();
    }
  }

  _renderSatellites() {
    const lang = getLanguage();
    const groups = new Map(CLASS_ORDER.map((k) => [k, []]));
    for (const sat of this.layer.all()) {
      (groups.get(sat.classKey) ?? groups.get('other')).push(sat);
    }

    let html = '';
    for (const [key, sats] of groups) {
      if (!sats.length) continue;
      sats.sort((a, b) => a.record.name.localeCompare(b.record.name));
      const cls = CLASSES[key];
      html += `
        <div class="list-group" style="--type-color: ${cls.color}">
          <div class="list-group-header">${iconSvg(key, 14)}<span>${cls.label[lang]}</span><em>${sats.length}</em></div>
          ${sats.map(({ record, elements }) => `
            <button class="list-row ${record.noradId === this.layer.selectedId ? 'active' : ''}"
                    data-norad="${record.noradId}">
              <span class="list-dot"></span>
              <span class="list-name">${displayName(record.name)}</span>
              <span class="list-id">${elements?.orbitRegime ?? record.noradId}</span>
            </button>`).join('')}
        </div>`;
    }
    this.bodyEl.innerHTML = html;
  }

  _renderStations() {
    const allStations = this.stations?.all() ?? [];
    const norwegian = allStations.filter((s) => s.cat !== 'global');
    const global = allStations.filter((s) => s.cat === 'global');

    const rowHtml = (st) => {
      const style = STATION_CATEGORIES[st.cat] ?? STATION_CATEGORIES.global;
      const inView = this.stations.satellitesInView(st.id).filter((x) => x.inMask).length;
      const active = st.id === this.stations.selectedStationId;
      return `
        <button class="list-row ${active ? 'active' : ''}" data-station="${st.id}" style="--type-color:${style.accent}">
          <span class="list-dot"></span>
          <span class="list-name">${st.name}</span>
          <span class="list-id ${inView > 0 ? 'list-live-cnt' : ''}">${inView > 0 ? `${inView} ●` : `${st.lat.toFixed(0)}°`}</span>
        </button>`;
    };

    this.bodyEl.innerHTML = `
      <div class="list-group" style="--type-color:#3dffa2">
        <div class="list-group-header"><span>${t('norwegianStations')}</span><em>${norwegian.length}</em></div>
        ${norwegian.map(rowHtml).join('')}
      </div>
      <div class="list-group" style="--type-color:#59d7ff">
        <div class="list-group-header"><span>${t('globalStations')}</span><em>${global.length}</em></div>
        ${global.map(rowHtml).join('')}
      </div>
    `;
  }

  setActiveSatellite(noradId) {
    if (this.activeTab === 'satellites') {
      for (const row of this.bodyEl.querySelectorAll('.list-row')) {
        row.classList.toggle('active', Number(row.dataset.norad) === noradId);
      }
    }
  }

  setActiveStation(stationId) {
    if (stationId != null && this.activeTab === 'stations') {
      this._renderStations();
    } else if (this.activeTab === 'stations') {
      for (const row of this.bodyEl.querySelectorAll('.list-row')) {
        row.classList.toggle('active', row.dataset.station === stationId);
      }
    }
  }
}
