// HUD: header (title, UTC clock, satellite count), settings toggles, HD map
// layer switcher, time-travel controls, and language switcher.

import { t, getLanguage, setLanguage, onLanguageChange } from '../i18n.js';

export class Hud {
  constructor({
    onToggleOrbits,
    onToggleGroundTrack,
    onToggleInactive,
    onToggleStations,
    onToggleBorders,
    onMapStyle,
    onSpeed,
    onNow,
    getTime,
    initialOrbits,
    initialGroundTrack = true,
    initialInactive,
    initialStations = true,
  }) {
    this.count = 0;
    this.statusKey = null;
    this.getTime = getTime ?? (() => new Date());
    this.warped = false;

    const bindToggle = (id, initial, handler) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.checked = Boolean(initial);
      el.addEventListener('change', (e) => handler?.(e.target.checked));
    };

    bindToggle('toggle-orbits', initialOrbits, onToggleOrbits);
    bindToggle('toggle-groundtrack', initialGroundTrack, onToggleGroundTrack);
    bindToggle('toggle-inactive', initialInactive, onToggleInactive);
    bindToggle('toggle-stations', initialStations, onToggleStations);
    bindToggle('toggle-borders', false, onToggleBorders);

    // Map style segmented pill (HD Aerial vs Sentinel-2 cloudless)
    const mapBtns = document.querySelectorAll('.map-btn[data-map]');
    for (const btn of mapBtns) {
      btn.addEventListener('click', () => {
        for (const b of mapBtns) b.classList.toggle('active', b === btn);
        onMapStyle?.(btn.dataset.map);
      });
    }

    for (const btn of document.querySelectorAll('.lang-btn')) {
      btn.addEventListener('click', () => setLanguage(btn.dataset.lang));
    }

    // Time-travel control: speed buttons + "now" re-sync.
    const speedBtns = document.querySelectorAll('.time-btn[data-speed]');
    const setActive = (speed) => {
      this.warped = speed !== 1;
      document.getElementById('utc-clock').classList.toggle('warped', this.warped);
      for (const b of speedBtns) b.classList.toggle('active', Number(b.dataset.speed) === speed);
    };
    for (const btn of speedBtns) {
      btn.addEventListener('click', () => {
        onSpeed?.(Number(btn.dataset.speed));
        setActive(Number(btn.dataset.speed));
      });
    }
    document.querySelector('[data-now]').addEventListener('click', () => {
      onNow?.();
      setActive(1);
    });

    onLanguageChange(() => this.renderText());
    this.renderText();
    this._clock();
    setInterval(() => this._clock(), 250);
  }

  renderText() {
    document.querySelector('.hud-subtitle').textContent = t('subtitle');
    const setLbl = (sel, key) => {
      const el = document.querySelector(sel);
      if (el) el.textContent = t(key);
    };
    setLbl('[for="toggle-orbits"] span', 'showOrbits');
    setLbl('[for="toggle-groundtrack"] span', 'showGroundTrack');
    setLbl('[for="toggle-inactive"] span', 'showInactive');
    setLbl('[for="toggle-stations"] span', 'showStations');
    setLbl('[for="toggle-borders"] span', 'showBorders');
    setLbl('[data-map="hd"]', 'mapHd');
    setLbl('[data-map="sentinel"]', 'mapSentinel');
    setLbl('.time-now', 'now');
    const coffeeText = document.querySelector('#coffee .coffee-text');
    if (coffeeText) coffeeText.textContent = t('coffee');
    for (const btn of document.querySelectorAll('.lang-btn')) {
      btn.classList.toggle('active', btn.dataset.lang === getLanguage());
    }
    this.setCount(this.count);
    this._renderStatus();
  }

  setCount(n) {
    this.count = n;
    document.getElementById('sat-count').textContent = `${n} ${t('satellites')}`;
  }

  /** Show a persistent status notice (i18n key), or null to clear. */
  setStatus(key) {
    this.statusKey = key;
    this._renderStatus();
  }

  _renderStatus() {
    const el = document.getElementById('hud-status');
    el.textContent = this.statusKey ? t(this.statusKey) : '';
    el.style.display = this.statusKey ? '' : 'none';
  }

  _clock() {
    const now = this.getTime();
    const el = document.getElementById('utc-clock');
    el.textContent = this.warped
      ? `${now.toISOString().slice(0, 19).replace('T', ' ')} ${t('utc')}`
      : `${now.toISOString().slice(11, 19)} ${t('utc')}`;
  }
}

/** Loading overlay control. */
export const loading = {
  setText(key) {
    const el = document.querySelector('#loading .loading-text');
    if (el) el.textContent = t(key);
  },
  hide() {
    const el = document.getElementById('loading');
    el.classList.add('done');
    setTimeout(() => el.remove(), 700);
  },
};
