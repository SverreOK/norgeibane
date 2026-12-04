// Interactive Launch & Orbital Insertion HUD overlay.
// Renders scrubbable mission timeline, clickable phase chips, live ascent
// telemetry (MET, altitude, velocity, Δv), and informative orbital-mechanics
// explanations explaining *how* the satellite reached orbit and *why* that
// orbit serves Norway.

import { t, getLanguage, onLanguageChange } from '../i18n.js';
import { displayName } from '../globe/satellites.js';

export class LaunchBar {
  constructor(launchViz, { onExit } = {}) {
    this.viz = launchViz;
    this.onExit = onExit;
    this.el = document.getElementById('launch-bar');
    this._lastSnap = null;
    this._lastPhaseIndex = -1;

    this.el.addEventListener('click', (e) => {
      if (e.target.closest('[data-launch-exit]')) {
        this.onExit?.();
        return;
      }
      if (e.target.closest('[data-launch-play]')) {
        this.viz.togglePlay();
        return;
      }
      const phaseBtn = e.target.closest('[data-phase-idx]');
      if (phaseBtn) {
        this.viz.jumpToPhase(Number(phaseBtn.dataset.phaseIdx));
      }
    });

    this.el.addEventListener('input', (e) => {
      if (e.target.matches('[data-launch-scrub]')) {
        this.viz.setProgress(Number(e.target.value) / 1000, { pause: true });
      }
    });

    onLanguageChange(() => {
      if (this._lastSnap && this.viz.active) {
        this._renderStructure(this._lastSnap.sim);
        this._lastPhaseIndex = -1;
        this.update(this._lastSnap);
      }
    });
  }

  open(sim) {
    this._lastPhaseIndex = -1;
    this._renderStructure(sim);
    this.el.classList.add('open');
  }

  close() {
    this.el.classList.remove('open');
    this._lastSnap = null;
    this._lastPhaseIndex = -1;
  }

  _renderStructure(sim) {
    const lang = getLanguage();
    const { record, info, site, phases } = sim;
    const siteName = site.name[lang] ?? site.name.en;
    const missionNote = info.mission ? ` · ${info.mission}` : '';

    this.el.innerHTML = `
      <div class="lb-top">
        <div class="lb-ident">
          <span class="lb-tag">🚀 ${t('launchReplayTag')}</span>
          <div class="lb-title-row">
            <strong>${esc(displayName(record.name))}</strong>
            <span class="lb-meta">${esc(info.vehicle)}${esc(missionNote)} · ${esc(siteName)} (${esc(record.launchDate || '—')})</span>
          </div>
        </div>
        <button class="lb-exit" data-launch-exit>${t('exitReplay')} ×</button>
      </div>

      <div class="lb-phases">
        ${phases.map((p, idx) => `
          <button class="lb-phase-btn" data-phase-idx="${idx}" style="--pcol:${p.color}">
            <span class="lb-phase-dot"></span>
            <span>${esc(p.shortLabel[lang] ?? p.shortLabel.en)}</span>
          </button>`).join('')}
      </div>

      <div class="lb-controls">
        <button class="lb-play" data-launch-play aria-label="${t('play')}">❚❚</button>
        <input class="lb-scrubber" type="range" min="0" max="1000" value="0" data-launch-scrub aria-label="Mission timeline" />
        <div class="lb-telem">
          <div class="lb-metric"><span class="lb-m-label">${t('metLabel')}</span><span class="lb-m-val" data-lb="met">T+00:00</span></div>
          <div class="lb-metric"><span class="lb-m-label">${t('altitude')}</span><span class="lb-m-val" data-lb="alt">0 km</span></div>
          <div class="lb-metric"><span class="lb-m-label">${t('velocity')}</span><span class="lb-m-val" data-lb="vel">0.00 km/s</span></div>
          <div class="lb-metric lb-dv-metric">
            <span class="lb-m-label">${t('deltaVLabel')}</span>
            <div class="lb-dv-bar"><div class="lb-dv-fill" data-lb="dv"></div></div>
          </div>
        </div>
      </div>

      <div class="lb-explain">
        <div class="lb-explain-main">
          <div class="lb-stage-pill" data-lb="stage"></div>
          <h4 class="lb-explain-title" data-lb="title"></h4>
          <p class="lb-explain-body" data-lb="body"></p>
        </div>
        <div class="lb-why">
          <span class="lb-why-kicker">${t('whyNorwayTitle')}</span>
          <p class="lb-why-text" data-lb="why"></p>
        </div>
      </div>
    `;
  }

  update(snap) {
    if (!snap || !snap.state || !this.el.classList.contains('open')) return;
    this._lastSnap = snap;
    const { state, progress, playing } = snap;
    const lang = getLanguage();

    const q = (k) => this.el.querySelector(`[data-lb="${k}"]`);
    const playBtn = this.el.querySelector('[data-launch-play]');
    if (playBtn) {
      playBtn.textContent = playing ? '❚❚' : '▶';
      playBtn.setAttribute('aria-label', playing ? t('pause') : t('play'));
    }
    const scrub = this.el.querySelector('[data-launch-scrub]');
    if (scrub && document.activeElement !== scrub) {
      scrub.value = String(Math.round(progress * 1000));
    }

    const metEl = q('met');
    if (metEl) metEl.textContent = state.metText;
    const altEl = q('alt');
    if (altEl) altEl.textContent = `${Math.round(state.altKm).toLocaleString(lang === 'no' ? 'nb-NO' : 'en-GB')} km`;
    const velEl = q('vel');
    if (velEl) velEl.textContent = `${state.velKmS.toFixed(2)} km/s`;
    const dvEl = q('dv');
    if (dvEl) dvEl.style.width = `${Math.round(state.deltaVPct)}%`;

    if (state.phaseIndex !== this._lastPhaseIndex) {
      this._lastPhaseIndex = state.phaseIndex;
      const ph = state.phase;
      for (const btn of this.el.querySelectorAll('.lb-phase-btn')) {
        const idx = Number(btn.dataset.phaseIdx);
        btn.classList.toggle('active', idx === state.phaseIndex);
        btn.classList.toggle('done', idx < state.phaseIndex);
      }
      const stEl = q('stage');
      if (stEl) {
        stEl.textContent = `${t('stageLabel')}: ${ph.stage[lang] ?? ph.stage.en}`;
        stEl.style.setProperty('--pcol', ph.color);
      }
      const titleEl = q('title');
      if (titleEl) titleEl.textContent = ph.title[lang] ?? ph.title.en;
      const bodyEl = q('body');
      if (bodyEl) bodyEl.textContent = ph.explanation[lang] ?? ph.explanation.en;
      const whyEl = q('why');
      if (whyEl) whyEl.textContent = ph.whyNorway[lang] ?? ph.whyNorway.en;
    }
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
