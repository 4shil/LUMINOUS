(function () {
  'use strict';

  // ====================================================================
  // 1. CONSTANTS, PALETTES & SHARED STATE
  // ====================================================================
  const PALETTES = {
    sunset: { name: 'sunset', colors: ['#ff2d6f', '#ff6a3d', '#9333ea', '#fbbf24'] },
    cyber: { name: 'cyber', colors: ['#06b6d4', '#3b82f6', '#d946ef', '#22d3ee'] },
    inferno: { name: 'inferno', colors: ['#ef4444', '#f97316', '#facc15', '#dc2626'] },
    arctic: { name: 'arctic', colors: ['#e0f2fe', '#6ca0ff', '#6366f1', '#38bdf8'] },
    emerald: { name: 'emerald', colors: ['#10b981', '#14b8a6', '#84cc16', '#34d399'] },
    violet: { name: 'violet', colors: ['#a855f7', '#6366f1', '#ec4899', '#818cf8'] },
    amber: { name: 'amber', colors: ['#f59e0b', '#fbbf24', '#fb923c', '#fde68a'] },
  };

  const KIND_COLORS = {
    head: '#fb923c',
    wash: '#34d399',
    par: '#a78bfa',
    bar: '#facc15',
    strobe: '#f43f5e',
    blinder: '#fbbf24',
    laser: '#22d3ee',
    dimmer: '#94a3b8',
    smoke: '#64748b',
    effect: '#c084fc',
  };

  const SECTION_META = {
    intro: { label: 'intro', color: '#64748b', bg: 'rgba(100,116,139,0.32)' },
    verse: { label: 'verse', color: '#38bdf8', bg: 'rgba(56,189,248,0.26)' },
    groove: { label: 'groove', color: '#10b981', bg: 'rgba(16,185,129,0.28)' },
    chorus: { label: 'chorus', color: '#f97316', bg: 'rgba(249,115,22,0.30)' },
    buildup: { label: 'buildup', color: '#f59e0b', bg: 'rgba(245,158,11,0.32)' },
    build: { label: 'build', color: '#f59e0b', bg: 'rgba(245,158,11,0.32)' },
    drop: { label: 'drop', color: '#f43f5e', bg: 'rgba(244,63,94,0.36)' },
    breakdown: { label: 'breakdown', color: '#8b5cf6', bg: 'rgba(139,92,246,0.32)' },
    break: { label: 'break', color: '#8b5cf6', bg: 'rgba(139,92,246,0.32)' },
    peak: { label: 'peak', color: '#ec4899', bg: 'rgba(236,72,153,0.34)' },
    outro: { label: 'outro', color: '#475569', bg: 'rgba(71,85,105,0.30)' },
  };

  const CAMERA_PRESETS = {
    foh: { theta: 0.0, phi: 1.34, radius: 17.5, lookY: 2.6 },
    crowd: { theta: 0.24, phi: 1.47, radius: 11.2, lookY: 3.1 },
    side: { theta: 1.05, phi: 1.28, radius: 16.2, lookY: 2.8 },
    aerial: { theta: -0.35, phi: 0.68, radius: 21.0, lookY: 1.5 },
  };

  const state = {
    view: 'overview',
    overviewMode: 'energy',
    wsConnected: false,
    ws: null,

    // Live show feed (from WebSocket)
    show: null,          // hello payload
    frame: null,         // latest frame payload
    duration: 0,
    playheadSec: 0,
    bpm: 0,
    trackName: 'No track playing',
    isPlaying: true,
    shownPhrase: -1,
    paletteOverride: null,
    paletteKey: 'sunset',

    // Visualiser & safety controls
    blackout: false,
    haze: 0.85,
    beamGain: 1.0,
    showLabels: false,
    cameraPreset: 'foh',
    autoOrbit: true,
    moveMode: false,
    spaceHeld: false,
    selectedFixtureId: null,
    overrides: {},       // { [fixtureId]: { dim, pan, tilt, color } }
    stageExpanded: false,
    identifyingId: null,
    brightnessLimiter: 100,
    masterBrightness: 100,
    showPromptJson: false,
    activeBarIndex: 0,

    // Real backend data (from REST API)
    library: [],         // GET /api/library
    libraryByKey: {},
    sets: [],            // GET /api/sets
    rigs: [],
    activeSet: '',
    activeRig: '',
    rigDoc: null,        // GET /api/rig (full combined dict saved back via POST /api/rig)
    savedRigSnapshot: '',
    fixtures: [],        // rigDoc.fixtures
    directors: [],       // GET /api/directors
    directorId: 'rules',
    outputsInfo: null,   // GET /api/outputs
    dmxProtocol: 'artnet',
    dmxIp: '127.0.0.1',
    dmxPort: 6454,
    dmxFps: 40,
    stageWidth: 12,
    ceiling: 8,
    roomDepth: 20,
    outdoor: false,
    limit4Hz: false,
    strobeFree: false,
    dirty: false,

    // Live 5-band spectrum
    spectrum: [0.12, 0.10, 0.08, 0.08, 0.06],
    energyBars: [],
  };
  window.state = state;

  let identifyTimeout = null;
  let hoveredFixture = null;
  let limiterDebounce = null;

  // ====================================================================
  // 2. HELPERS, API & NOTIFICATIONS
  // ====================================================================
  function $(id) {
    return document.getElementById(id);
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  async function apiGet(url) {
    const res = await fetch(url);
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }

  async function apiPost(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }

  function wsSend(payload) {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  function showToast(msg, tone) {
    const box = $('toast-box');
    if (!box) return;
    const el = document.createElement('div');
    const accent =
      tone === 'amber'
        ? 'border-amber-400/40 text-amber-200'
        : tone === 'success'
        ? 'border-emerald-400/40 text-emerald-200'
        : tone === 'error'
        ? 'border-rose-400/45 text-rose-200'
        : 'border-white/[0.12] text-zinc-100';
    el.className = 'pointer-events-auto px-4 py-2.5 rounded-full bg-[#16161c]/95 backdrop-blur-xl border ' + accent + ' shadow-2xl text-xs font-medium flex items-center gap-2 transition-all duration-300';
    el.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-[#6ca0ff]"></span><span>' + esc(msg) + '</span>';
    box.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transform = 'translateY(-6px)';
      setTimeout(function () { el.remove(); }, 260);
    }, 2800);
  }
  window.showToast = showToast;

  function markDirty() {
    state.dirty = true;
    const bar = $('floating-save-bar');
    const dot = $('nav-dirty-dot');
    if (bar) bar.classList.remove('hidden');
    if (dot) dot.classList.remove('hidden');
  }
  window.markDirty = markDirty;

  function clearDirty() {
    state.dirty = false;
    const bar = $('floating-save-bar');
    const dot = $('nav-dirty-dot');
    if (bar) bar.classList.add('hidden');
    if (dot) dot.classList.add('hidden');
  }

  function getDefn(key) {
    return state.libraryByKey[key] || null;
  }

  function getFixtureChannels(f) {
    if (!f) return 0;
    const def = getDefn(f.fixture);
    if (!def || !Array.isArray(def.modes)) return f.channels || 0;
    const m = def.modes.find(function (x) { return x.name === f.mode; }) || def.modes[0];
    return m ? (m.channels || 0) : 0;
  }

  function getFixtureModelName(f) {
    const def = getDefn(f.fixture);
    if (def) return def.model || (def.brand ? def.brand + ' ' + def.name : f.fixture);
    return f.fixture || 'Unknown fixture';
  }

  function getFixtureCategory(f) {
    const def = getDefn(f.fixture);
    const k = ((def && def.kind) || f.kind || 'effect').toLowerCase();
    return {
      key: k,
      label: k.charAt(0).toUpperCase() + k.slice(1),
      color: KIND_COLORS[k] || '#94a3b8',
    };
  }

  function getFixturePos01(f) {
    if (typeof f.x === 'number' && isFinite(f.x)) {
      return Math.max(0.02, Math.min(0.98, f.x));
    }
    if (typeof f.pos_x === 'number' && state.stageWidth > 0) {
      return Math.max(0.02, Math.min(0.98, f.pos_x / state.stageWidth));
    }
    return 0.5;
  }

  function analyzeCollisions() {
    const map = {};
    const colliding = new Set();
    state.fixtures.forEach(function (f) {
      const u = Math.max(1, Number(f.universe) || 1);
      const start = Math.max(1, Number(f.address) || 1);
      const len = Math.max(1, getFixtureChannels(f) || 1);
      for (let ch = start; ch < start + len; ch++) {
        if (ch > 512) {
          colliding.add(f.id);
          continue;
        }
        const k = u + ':' + ch;
        if (map[k]) {
          colliding.add(f.id);
          colliding.add(map[k]);
        } else {
          map[k] = f.id;
        }
      }
    });
    return colliding;
  }

  function currentDecision() {
    if (state.show && Array.isArray(state.show.plan) && state.show.plan.length) {
      const idx = Math.max(0, Math.min(state.show.plan.length - 1, state.frame ? (state.frame.phrase || 0) : 0));
      return state.show.plan[idx];
    }
    return null;
  }

  function activePaletteKey() {
    if (state.paletteOverride && PALETTES[state.paletteOverride]) return state.paletteOverride;
    const d = currentDecision();
    if (d && d.palette && PALETTES[d.palette]) return d.palette;
    return state.paletteKey || 'sunset';
  }

  function activePaletteColors() {
    return (PALETTES[activePaletteKey()] || PALETTES.sunset).colors;
  }

  function intensityLabel(level) {
    if (level >= 4) return 'Impact';
    if (level === 3) return 'High';
    if (level === 2) return 'Medium';
    if (level === 1) return 'Low';
    return 'Calm';
  }

  // ====================================================================
  // 3. BACKEND REST DATA LOADING
  // ====================================================================
  async function loadBackendData() {
    try {
      const [libRes, setsRes, rigRes, dirsRes, outRes, limRes] = await Promise.all([
        apiGet('/api/library').catch(function () { return []; }),
        apiGet('/api/sets').catch(function () { return null; }),
        apiGet('/api/rig').catch(function () { return null; }),
        apiGet('/api/directors').catch(function () { return []; }),
        apiGet('/api/outputs').catch(function () { return null; }),
        apiGet('/api/limiter').catch(function () { return { level: 1 }; }),
      ]);

      // Normalize library (may be list or dict)
      state.library = Array.isArray(libRes)
        ? libRes
        : Object.keys(libRes || {}).map(function (k) { return Object.assign({ key: k }, libRes[k]); });
      state.libraryByKey = {};
      state.library.forEach(function (item) {
        const k = item.key || item.id;
        if (k) state.libraryByKey[k] = item;
      });

      if (setsRes) {
        state.sets = setsRes.sets || [];
        state.rigs = setsRes.rigs || [];
        state.activeSet = (setsRes.active && setsRes.active.set) || '';
        state.activeRig = (setsRes.active && setsRes.active.rig) || '';
        populateSetAndRigSelectors();
      }

      if (rigRes) {
        applyRigDoc(rigRes);
      }

      if (Array.isArray(dirsRes)) {
        state.directors = dirsRes;
      }

      if (outRes) {
        state.outputsInfo = outRes;
        applyOutputsInfo(outRes);
      }

      if (limRes && typeof limRes.level === 'number') {
        state.brightnessLimiter = Math.round(limRes.level * 100);
        syncLimiterUI();
      }

      populateAddModelSelect();
      renderAll();
      sync3DFixtures();
    } catch (err) {
      console.error('Failed to load backend data:', err);
      showToast('Could not reach backend API: ' + err.message, 'error');
    }
  }

  function applyRigDoc(doc) {
    state.rigDoc = doc;
    state.fixtures = Array.isArray(doc.fixtures) ? doc.fixtures : [];
    state.savedRigSnapshot = JSON.stringify(doc);
    clearDirty();

    state.directorId = doc.director || state.directorId || 'rules';

    const st = doc.stage || {};
    state.stageWidth = Number(st.width_m ?? 12);
    state.ceiling = Number(st.ceiling_m ?? st.height_m ?? 8);
    state.roomDepth = Number(st.room_depth_m ?? st.depth_m ?? 20);
    state.outdoor = Boolean(st.outdoor);

    const art = doc.artnet || {};
    state.dmxIp = art.ip || '127.0.0.1';
    state.dmxPort = Number(art.port || 6454);
    state.dmxFps = Number(art.fps || 40);

    const out = doc.output || {};
    if (out.type === 'sacn' || out.type === 'e131') state.dmxProtocol = 'sacn';
    else if (out.type === 'usb' || out.type === 'enttec' || out.type === 'ftdi') state.dmxProtocol = 'usb';
    else state.dmxProtocol = 'artnet';

    const safe = doc.safety || {};
    state.limit4Hz = Boolean(safe.limit_flashes);
    state.strobeFree = Boolean(safe.strobe_free);

    // Sync form controls
    if ($('stage-w-input')) $('stage-w-input').value = state.stageWidth;
    if ($('stage-c-input')) {
      $('stage-c-input').value = state.ceiling;
      $('stage-c-input').disabled = state.outdoor;
      $('stage-c-input').classList.toggle('opacity-40', state.outdoor);
    }
    if ($('stage-d-input')) $('stage-d-input').value = state.roomDepth;
    if ($('stage-outdoor-input')) $('stage-outdoor-input').checked = state.outdoor;
    if ($('safety-4hz')) $('safety-4hz').checked = state.limit4Hz;
    if ($('safety-strobe-free')) $('safety-strobe-free').checked = state.strobeFree;
    if ($('dmx-ip-input')) $('dmx-ip-input').value = state.dmxIp;
    if ($('dmx-port-input')) $('dmx-port-input').value = state.dmxPort;
    if ($('dmx-fps-input')) $('dmx-fps-input').value = state.dmxFps;

    const headerRig = $('header-rig-name');
    if (headerRig) {
      headerRig.textContent = (state.activeRig || state.activeSet || 'active rig') + ' (' + state.stageWidth + 'm)';
    }

    setDmxProtocol(state.dmxProtocol, true);
    updateDmxMeta();
  }

  function applyOutputsInfo(out) {
    const desc = $('dmx-current-desc');
    if (desc && out.current) desc.textContent = out.current;
    const usbSel = $('dmx-usb-select');
    if (usbSel && Array.isArray(out.usb)) {
      const opts = ['<option value="">first one found</option>'];
      out.usb.forEach(function (p) {
        const val = typeof p === 'string' ? p : (p.port || p.device || p.name || '');
        const label = typeof p === 'string' ? p : (p.description || p.name || val);
        opts.push('<option value="' + esc(val) + '">' + esc(label) + '</option>');
      });
      usbSel.innerHTML = opts.join('');
    }
  }

  function populateSetAndRigSelectors() {
    const setSel = $('set-select');
    if (setSel) {
      setSel.innerHTML = state.sets.map(function (s) {
        const name = typeof s === 'string' ? s : s.name;
        const extra = (typeof s === 'object' && s.fixtures != null) ? ' (' + s.fixtures + ' fixtures)' : '';
        return '<option value="' + esc(name) + '"' + (name === state.activeSet ? ' selected' : '') + '>' + esc(name + extra) + '</option>';
      }).join('');
    }
    const rigSel = $('rig-select');
    if (rigSel) {
      rigSel.innerHTML = state.rigs.map(function (r) {
        const name = typeof r === 'string' ? r : r.name;
        const extra = (typeof r === 'object' && r.width_m != null) ? ' (' + r.width_m + ' m)' : '';
        return '<option value="' + esc(name) + '"' + (name === state.activeRig ? ' selected' : '') + '>' + esc(name + extra) + '</option>';
      }).join('');
    }
  }

  // ====================================================================
  // 4. WEBSOCKET LIVE FEED CONNECTION
  // ====================================================================
  function connectWebSocket() {
    const defaultWs = location.port === '8090' ? 8775 : 8765;
    const wsPort = new URLSearchParams(location.search).get('ws') || defaultWs;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = proto + '://' + (location.hostname || 'localhost') + ':' + wsPort;

    let ws;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      setConnectionStatus(false);
      setTimeout(connectWebSocket, 2000);
      return;
    }
    state.ws = ws;

    ws.onopen = function () {
      setConnectionStatus(true);
    };

    ws.onmessage = function (ev) {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.type === 'hello') onHello(msg);
      else if (msg.type === 'frame') onFrame(msg);
    };

    ws.onclose = function () {
      state.ws = null;
      setConnectionStatus(false);
      setTimeout(connectWebSocket, 1500);
    };

    ws.onerror = function () {
      try { ws.close(); } catch (e) { /* ignore */ }
    };
  }

  function setConnectionStatus(live) {
    state.wsConnected = live;
    const dot = $('header-ws-dot');
    const visDot = $('vis-status-dot');
    const visTxt = $('vis-status-text');
    if (dot) {
      dot.className = live
        ? 'w-2 h-2 rounded-full bg-emerald-400 live-dot'
        : 'w-2 h-2 rounded-full bg-amber-400';
    }
    if (visDot) {
      visDot.className = live
        ? 'w-1.5 h-1.5 rounded-full bg-emerald-400 live-dot'
        : 'w-1.5 h-1.5 rounded-full bg-amber-400';
    }
    if (visTxt && !state.blackout) {
      visTxt.textContent = live ? (state.isPlaying ? 'LIVE 3D WEBGL' : 'PAUSED') : 'STANDBY';
    }
    if (!live && $('header-track-name') && !state.show) {
      $('header-track-name').textContent = 'Setup / Standby';
    }
  }

  function onHello(msg) {
    state.show = msg;
    state.trackName = msg.track || 'Live Show';
    state.duration = Number(msg.duration || 0);
    state.bpm = Number(msg.bpm || 0);
    state.shownPhrase = -1;

    if ($('header-track-name')) $('header-track-name').textContent = state.trackName;
    if ($('header-bpm')) $('header-bpm').textContent = state.bpm ? (state.bpm + ' BPM') : '— BPM';
    if ($('ov-main-metric')) $('ov-main-metric').textContent = state.bpm ? (state.bpm + ' BPM') : 'LIVE';

    buildEnergyBarsFromShow(msg);
    sync3DFixtures();
    renderOverviewAll();
    renderVisualiserSidebar();
    renderTimeline('vis-timeline-track', 'vis-timeline-legend');
    renderTimeline('ov-timeline-track', 'ov-timeline-legend');
    updateTimecodeUI();
  }

  function onFrame(msg) {
    state.frame = msg;
    if (typeof msg.t === 'number') state.playheadSec = msg.t;
    if (Array.isArray(msg.bands)) {
      for (let i = 0; i < 5; i++) {
        state.spectrum[i] = Math.max(0, Math.min(1, Number(msg.bands[i] || 0)));
      }
    }

    if (typeof msg.paused === 'boolean' && msg.paused === state.isPlaying) {
      state.isPlaying = !msg.paused;
      syncPlayButtonUI();
    }
    if (typeof msg.blackout === 'boolean' && msg.blackout !== state.blackout) {
      state.blackout = msg.blackout;
      syncBlackoutUI();
    }
    if (typeof msg.master === 'number') {
      const mPct = Math.round(msg.master * 100);
      if (Math.abs(mPct - state.masterBrightness) > 1) {
        state.masterBrightness = mPct;
        if ($('master-bright-slider')) $('master-bright-slider').value = mPct;
        if ($('master-bright-label')) $('master-bright-label').textContent = mPct + '%';
      }
    }
    if (typeof msg.limit === 'number') {
      const lPct = Math.round(msg.limit * 100);
      if (lPct !== state.brightnessLimiter) {
        state.brightnessLimiter = lPct;
        syncLimiterUI();
      }
    } else if (state.brightnessLimiter < 100 && msg.limit === undefined) {
      // limit omitted means 100%
    }

    if (msg.phrase !== state.shownPhrase) {
      state.shownPhrase = msg.phrase;
      updateActiveEnergyBar();
      updateSectionSummaries();
      renderVisualiserSidebar();
    }

    updateTimecodeUI();
  }

  function buildEnergyBarsFromShow(msg) {
    const energy = Array.isArray(msg.energy) ? msg.energy : [];
    const plan = Array.isArray(msg.plan) ? msg.plan : [];
    const bars = [];
    const count = 11;

    if (energy.length > 0 && state.duration > 0) {
      for (let i = 0; i < count; i++) {
        const s0 = Math.floor((i / count) * energy.length);
        const s1 = Math.max(s0 + 1, Math.floor(((i + 1) / count) * energy.length));
        let sum = 0;
        for (let j = s0; j < s1; j++) sum += energy[j];
        const avg = sum / (s1 - s0);
        const sec = ((i + 0.5) / count) * state.duration;
        const p = plan.find(function (d) { return sec >= d.start && sec <= d.end; });
        const lbl = p ? String(p.section || '').slice(0, 5) : formatTime(sec);
        const pct = Math.round(Math.max(18, Math.min(100, avg * 100)));
        bars.push({
          label: lbl.charAt(0).toUpperCase() + lbl.slice(1),
          val: pct,
          sec: sec,
          tag: p && p.drop_score >= 0.6 ? 'DROP' : (pct + '%'),
        });
      }
    }
    state.energyBars = bars;
    updateActiveEnergyBar();
  }

  function updateActiveEnergyBar() {
    if (!state.energyBars.length || !state.duration) return;
    const frac = Math.max(0, Math.min(0.999, state.playheadSec / state.duration));
    state.activeBarIndex = Math.floor(frac * state.energyBars.length);
    if (state.view === 'overview' && state.overviewMode === 'energy') {
      renderEnergyBars();
    }
  }

  // ====================================================================
  // 5. VIEW NAVIGATION & OVERVIEW BENTO RENDERERS
  // ====================================================================
  const VIEW_TITLES = {
    overview: 'Overview',
    visualiser: '3D Live Visualiser',
    fixtures: 'Fixture Setup',
    dmx: 'DMX & AI Director',
    safety: 'Stage & Safety',
  };

  function switchView(viewId) {
    state.view = viewId;
    const titleEl = $('page-title');
    if (titleEl) titleEl.textContent = VIEW_TITLES[viewId] || 'Overview';

    ['overview', 'visualiser', 'fixtures', 'dmx', 'safety'].forEach(function (id) {
      const sec = $('view-' + id);
      if (!sec) return;
      sec.classList.toggle('hidden', id !== viewId);
      sec.classList.toggle('flex', id === viewId);
    });

    document.querySelectorAll('.rail-nav-btn').forEach(function (btn) {
      const active = btn.getAttribute('data-nav') === viewId;
      btn.classList.toggle('rail-btn-active', active);
      btn.classList.toggle('text-zinc-400', !active);
      btn.classList.toggle('hover:text-white', !active);
      btn.classList.toggle('hover:bg-white/[0.06]', !active);
    });

    if (viewId === 'overview') {
      renderOverviewAll();
      setTimeout(mount3DStageToActiveHost, 30);
    } else if (viewId === 'visualiser') {
      renderVisualiserSidebar();
      renderTimeline('vis-timeline-track', 'vis-timeline-legend');
      setTimeout(mount3DStageToActiveHost, 30);
    } else if (viewId === 'fixtures') {
      renderSetupAll();
    } else if (viewId === 'dmx') {
      renderDirectorCards();
    }
  }
  window.switchView = switchView;

  function setOverviewMode(mode) {
    state.overviewMode = mode;
    document.querySelectorAll('.ov-mode-btn').forEach(function (btn) {
      const active = btn.getAttribute('data-ovmode') === mode;
      btn.className = active
        ? 'ov-mode-btn px-3.5 py-1.5 rounded-full text-xs font-medium bg-white text-[#0b0b0d] shadow transition-all'
        : 'ov-mode-btn px-3.5 py-1.5 rounded-full text-xs font-medium text-zinc-400 hover:text-white transition-all';
    });

    ['energy', 'stage', 'spectrum', 'timeline'].forEach(function (m) {
      const panel = $('ov-panel-' + m);
      if (panel) panel.classList.toggle('hidden', m !== mode);
    });

    if (mode === 'stage') setTimeout(mount3DStageToActiveHost, 30);
    if (mode === 'spectrum') renderOverviewSpectrum();
    if (mode === 'timeline') renderTimeline('ov-timeline-track', 'ov-timeline-legend');
    if (mode === 'energy') renderEnergyBars();
  }
  window.setOverviewMode = setOverviewMode;

  function renderEnergyBars() {
    const grid = $('energy-bars-grid');
    if (!grid) return;

    const bars = state.energyBars.length
      ? state.energyBars
      : [
          { label: '1', val: 38, sec: 0, tag: '—' },
          { label: '2', val: 48, sec: 0, tag: '—' },
          { label: '3', val: 62, sec: 0, tag: '—' },
          { label: '4', val: 72, sec: 0, tag: '—' },
          { label: '5', val: 56, sec: 0, tag: '—' },
          { label: '6', val: 84, sec: 0, tag: '—' },
          { label: '7', val: 90, sec: 0, tag: '—' },
          { label: '8', val: 74, sec: 0, tag: '—' },
          { label: '9', val: 64, sec: 0, tag: '—' },
          { label: '10', val: 52, sec: 0, tag: '—' },
          { label: '11', val: 34, sec: 0, tag: '—' },
        ];

    grid.innerHTML = bars.map(function (bar, idx) {
      const isActive = idx === state.activeBarIndex;
      const heightPct = Math.max(24, Math.min(96, bar.val));
      return (
        '<button type="button" onclick="selectEnergyBar(' + idx + ')" class="flex flex-col items-center h-full group focus:outline-none min-w-0" title="' + esc(bar.label) + (state.duration ? ' — Jump to ' + formatTime(bar.sec) : '') + '">' +
          '<div class="w-full flex-1 flex items-end justify-center pb-2.5 pt-1 min-h-0">' +
            '<div class="bar-capsule relative w-full max-w-[46px] rounded-[14px] flex flex-col items-center justify-between py-2 ' +
              (isActive
                ? 'active-blue-bar border border-white/25'
                : 'bg-hatch border border-white/[0.06] group-hover:border-white/[0.16]') +
              '" style="height:' + heightPct + '%">' +
              (isActive
                ? '<span class="px-1.5 py-0.5 rounded-full bg-white/25 backdrop-blur-sm text-[9px] font-semibold text-white whitespace-nowrap leading-none">' + esc(bar.tag) + '</span>' +
                  '<span class="text-[10px] font-mono font-semibold text-white/95">' + bar.val + '%</span>'
                : '<span class="w-4 h-[2.5px] rounded-full bg-white/55 group-hover:bg-white transition-colors"></span><span></span>') +
            '</div>' +
          '</div>' +
          '<span class="text-[10px] sm:text-[11px] font-medium shrink-0 truncate max-w-full ' + (isActive ? 'text-white' : 'text-zinc-500 group-hover:text-zinc-300') + ' transition-colors">' +
            esc(bar.label) +
          '</span>' +
        '</button>'
      );
    }).join('');
  }

  function selectEnergyBar(idx) {
    const bar = state.energyBars[idx];
    if (!bar) return;
    state.activeBarIndex = idx;
    state.playheadSec = bar.sec;
    wsSend({ cmd: 'seek', t: bar.sec });
    renderEnergyBars();
    updateTimecodeUI();
  }
  window.selectEnergyBar = selectEnergyBar;

  function renderRigMatrix() {
    const grid = $('rig-matrix-grid');
    if (!grid) return;

    const titleEl = $('rig-matrix-title');
    if (titleEl) titleEl.textContent = (state.activeRig || 'Fixture Rig') + ' · ' + state.fixtures.length + ' Units';

    const universes = new Set();
    const totalCh = state.fixtures.reduce(function (sum, f) {
      universes.add(Number(f.universe) || 1);
      return sum + getFixtureChannels(f);
    }, 0);
    const cap = Math.max(1, universes.size) * 512;

    if ($('rig-total-ch')) $('rig-total-ch').textContent = totalCh + ' ch';
    if ($('rig-util-pct')) $('rig-util-pct').textContent = '▲ ' + Math.min(100, (totalCh / cap) * 100).toFixed(1) + '%';

    const cols = $('rig-matrix-cols');
    if (cols) {
      const cells = [];
      for (let c = 0; c < 7; c++) {
        const f = state.fixtures[c];
        cells.push('<span>' + (f ? ('U' + (f.universe || 1)) : '·') + '</span>');
      }
      cols.innerHTML = cells.join('');
    }

    const totalTiles = Math.max(35, Math.ceil(state.fixtures.length / 7) * 7);
    const tiles = [];
    for (let i = 0; i < Math.min(totalTiles, 35); i++) {
      const f = state.fixtures[i];
      if (!f) {
        tiles.push('<div class="h-9 rounded-[11px] bg-hatch border border-white/[0.03] opacity-55"></div>');
      } else {
        const isActive = state.identifyingId === f.id;
        tiles.push(
          '<button type="button" onclick="identifyFixture(\'' + esc(f.id) + '\')" title="' + esc(f.id + ' (' + getFixtureModelName(f) + ') · U' + (f.universe || 1) + ':' + (f.address || 1)) + '" class="h-9 rounded-[11px] flex flex-col items-center justify-center text-xs font-medium transition-all ' +
            (isActive
              ? 'active-blue-bar text-white font-semibold'
              : 'bg-[#17171b] hover:bg-[#232329] text-zinc-300 border border-white/[0.05]') +
          '">' +
            '<span>' + (i + 1) + '</span>' +
            (isActive ? '<span class="w-1 h-1 rounded-full bg-white mt-0.5"></span>' : '') +
          '</button>'
        );
      }
    }
    grid.innerHTML = tiles.join('');
  }

  function renderDonutChart() {
    const svg = $('dmx-donut-svg');
    const legend = $('donut-legend');
    const filterEl = $('donut-universe-select');
    if (!svg || !legend || !filterEl) return;

    // Populate universe filter options dynamically
    const univs = Array.from(new Set(state.fixtures.map(function (f) { return Number(f.universe) || 1; }))).sort(function (a, b) { return a - b; });
    const prevVal = filterEl.value || 'all';
    const wantOpts = ['<option value="all">All Universes</option>'].concat(
      univs.map(function (u) { return '<option value="' + u + '">Universe ' + u + '</option>'; })
    ).join('');
    if (filterEl.innerHTML !== wantOpts) {
      filterEl.innerHTML = wantOpts;
      filterEl.value = (prevVal === 'all' || univs.indexOf(Number(prevVal)) !== -1) ? prevVal : 'all';
    }
    const filterVal = filterEl.value;

    const filtered = state.fixtures.filter(function (f) {
      return filterVal === 'all' || String(f.universe || 1) === filterVal;
    });

    const byCat = {};
    filtered.forEach(function (f) {
      const cat = getFixtureCategory(f);
      if (!byCat[cat.key]) byCat[cat.key] = { name: cat.label, value: 0, color: cat.color };
      byCat[cat.key].value += getFixtureChannels(f);
    });

    const items = Object.keys(byCat)
      .map(function (k) { return byCat[k]; })
      .sort(function (a, b) { return b.value - a.value; });

    const totalUsed = items.reduce(function (a, b) { return a + b.value; }, 0);
    const cap = filterVal === 'all' ? (Math.max(1, univs.length) * 512) : 512;
    const headroom = Math.max(0, cap - totalUsed);
    items.push({ name: 'Headroom', value: headroom, color: '#27272d' });

    const sumAll = items.reduce(function (a, b) { return a + b.value; }, 0) || 1;
    const r = 60;
    const circ = 2 * Math.PI * r;
    let offset = 0;

    svg.innerHTML = items.map(function (it) {
      const frac = it.value / sumAll;
      const dash = Math.max(0, frac * circ - 4);
      const circle =
        '<circle cx="80" cy="80" r="' + r + '" fill="none" stroke="' + it.color + '" stroke-width="17" stroke-linecap="round" stroke-dasharray="' + dash.toFixed(1) + ' ' + circ.toFixed(1) + '" stroke-dashoffset="' + (-offset).toFixed(1) + '" class="transition-all duration-500 cursor-pointer hover:opacity-85">' +
          '<title>' + esc(it.name) + ': ' + it.value + ' ch</title>' +
        '</circle>';
      offset += frac * circ;
      return circle;
    }).join('');

    if ($('donut-center-val')) $('donut-center-val').textContent = totalUsed + ' ch';
    if ($('donut-center-lbl')) $('donut-center-lbl').textContent = filterVal === 'all' ? 'Total' : 'Univ ' + filterVal;

    legend.innerHTML = items.slice(0, 6).map(function (it) {
      return (
        '<div class="flex items-center justify-between gap-2">' +
          '<div class="flex items-center gap-2 min-w-0">' +
            '<span class="w-2 h-2 rounded-full shrink-0" style="background:' + it.color + '"></span>' +
            '<span class="text-zinc-300 truncate">' + esc(it.name) + '</span>' +
          '</div>' +
          '<span class="font-mono text-[11px] text-zinc-500">' + it.value + '</span>' +
        '</div>'
      );
    }).join('');

    const collisions = analyzeCollisions();
    const foot = $('donut-footnote');
    if (foot) {
      if (collisions.size > 0) {
        foot.textContent = 'Detected ' + collisions.size + ' DMX address overlap(s). Use Repack DMX addresses in Setup to fix.';
      } else if (items.length > 1) {
        foot.textContent = 'Largest DMX footprint is ' + items[0].name + ' (' + items[0].value + ' ch), with 0 channel overlaps.';
      } else {
        foot.textContent = 'No fixtures patched in the active set yet.';
      }
    }
  }
  window.renderDonutChart = renderDonutChart;

  function renderOverviewFixturesCard() {
    const ticksEl = $('patch-health-ticks');
    const scoreEl = $('patch-health-score');
    const listEl = $('ov-fixtures-list');
    if (!ticksEl || !listEl) return;

    const collisions = analyzeCollisions();
    const score = Math.max(20, 100 - collisions.size * 18);
    if (scoreEl) scoreEl.textContent = String(score);

    const totalTicks = 28;
    const litTicks = Math.round((score / 100) * totalTicks);
    let ticksHtml = '';
    for (let i = 0; i < totalTicks; i++) {
      const isLit = i < litTicks;
      const col = i < 10 ? '#facc15' : i < 20 ? '#eab308' : '#34d399';
      ticksHtml += '<span class="w-[2.5px] h-3.5 rounded-full transition-colors" style="background:' + (isLit ? col : 'rgba(255,255,255,0.12)') + '"></span>';
    }
    ticksEl.innerHTML = ticksHtml;

    if (!state.fixtures.length) {
      listEl.innerHTML = '<div class="py-6 text-center text-zinc-500">No fixtures in this set.</div>';
      return;
    }

    listEl.innerHTML = state.fixtures.slice(0, 3).map(function (f) {
      const ch = getFixtureChannels(f);
      const addr = Number(f.address) || 1;
      const endCh = addr + Math.max(1, ch) - 1;
      const isId = state.identifyingId === f.id;
      const isHang = f.mount === 'hang';
      const badge = isId
        ? '<span class="px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-300 text-[10px] font-medium">● Flashing</span>'
        : isHang
        ? '<span class="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[10px] font-medium">● Hang</span>'
        : '<span class="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 text-[10px] font-medium">● ' + esc(f.mount || 'stand') + '</span>';

      return (
        '<div onclick="identifyFixture(\'' + esc(f.id) + '\')" class="py-3 flex items-center justify-between gap-2 cursor-pointer hover:bg-white/[0.02] -mx-2 px-2 rounded-xl transition-colors">' +
          '<div class="min-w-0">' +
            '<div class="font-mono font-medium text-zinc-100">' + esc(f.id) + '</div>' +
            '<div class="text-[10px] text-zinc-500">U' + (f.universe || 1) + ' · ' + addr + '–' + endCh + '</div>' +
          '</div>' +
          badge +
          '<div class="text-zinc-400 truncate hidden sm:block max-w-[110px]">' + esc(getFixtureModelName(f)) + '</div>' +
          '<div class="font-mono text-zinc-200 font-medium">' + ch + ' ch</div>' +
        '</div>'
      );
    }).join('');
  }

  function updateSectionSummaries() {
    const d = currentDecision();
    const pal = activePaletteKey();
    const sub = $('ov-sub-metric');
    const delta = $('ov-delta-pill');
    const aiSum = $('ai-summary-text');
    const aiInt = $('ai-intensity-num');
    const aiTag = $('ai-intensity-tag');
    const aiFix = $('ai-fixture-num');
    const miniPal = $('mini-palette-badge');

    if (d) {
      if (sub) {
        sub.innerHTML = 'Section: <strong class="text-zinc-200 font-medium">' + esc(d.section || '—') + '</strong> · palette <span class="font-mono text-zinc-300">' + esc(pal) + '</span>';
      }
      if (delta) {
        delta.textContent = d.drop_score >= 0.6 ? '⚡ DROP' : ('● ' + String(d.section || 'LIVE').toUpperCase());
      }
      if (aiSum) {
        aiSum.innerHTML =
          'Active section is <strong class="text-zinc-200">' + esc(d.section || '—') + '</strong> on <span class="font-mono text-zinc-200">' + esc(pal) + '</span> palette (' + esc(d.source || state.directorId) + '). ' +
          'Heads: ' + esc(d.heads_path || d.path || 'auto') + ', ' + esc(d.heads_formation || d.formation || 'auto') + '. ' +
          '<button type="button" onclick="switchView(\'visualiser\')" class="text-[#7db0ff] hover:underline ml-1">Read more</button>';
      }
      if (aiInt) aiInt.textContent = String(d.intensity ?? '—');
      if (aiTag) aiTag.textContent = intensityLabel(Number(d.intensity || 0));
    } else {
      if (sub) sub.textContent = state.wsConnected ? 'Waiting for track hello…' : 'Standby mode — run `luminous play <track>` for live sync';
      if (delta) delta.textContent = state.wsConnected ? '● LIVE' : '○ STANDBY';
      if (aiSum) {
        aiSum.innerHTML = 'Active director: <strong class="text-zinc-200">' + esc(state.directorId) + '</strong>. ' + state.fixtures.length + ' fixtures loaded from <span class="font-mono text-zinc-200">' + esc(state.activeSet || 'active set') + '</span>.';
      }
      if (aiInt) aiInt.textContent = '—';
      if (aiTag) aiTag.textContent = 'Idle';
    }
    if (aiFix) aiFix.textContent = String(state.fixtures.length);
    if (miniPal) miniPal.textContent = pal;
  }

  function renderOverviewSpectrum() {
    const host = $('ov-spectrum-bars');
    if (!host) return;
    const labels = ['sub', 'bass', 'mid', 'high', 'air'];
    host.innerHTML = labels.map(function (lbl, i) {
      return (
        '<div class="flex flex-col items-center gap-2 h-full justify-end">' +
          '<div class="w-full h-44 rounded-2xl bg-[#111114] border border-white/[0.07] p-1.5 flex items-end overflow-hidden">' +
            '<div id="ov-spec-fill-' + i + '" class="w-full rounded-xl transition-all duration-75" style="height:' + Math.round(state.spectrum[i] * 100) + '%;background:linear-gradient(to top,#34d399,#facc15,#fb923c)"></div>' +
          '</div>' +
          '<span class="text-xs font-mono text-zinc-400">' + lbl + '</span>' +
        '</div>'
      );
    }).join('');
  }

  function renderOverviewAll() {
    renderEnergyBars();
    renderRigMatrix();
    renderDonutChart();
    renderOverviewFixturesCard();
    updateSectionSummaries();
    renderOverviewSpectrum();
  }

  function renderAll() {
    renderOverviewAll();
    renderVisualiserSidebar();
    renderSetupAll();
    renderDirectorCards();
  }

  // ====================================================================
  // 6. THREE.JS 3D VOLUMETRIC CONCERT STAGE ENGINE
  // ====================================================================
  const stage3D = {
    initialized: false,
    renderer: null,
    scene: null,
    camera: null,
    fixtureGroup: null,
    gizmoGroup: null,
    gizmoHitMeshes: [],
    gizmoAxes: {},
    fixtureRigs: [],
    hitMeshes: [],
    eqBars: [],
    hazePoints: null,
    hazeBasePos: null,
    deckWashLightL: null,
    deckWashLightR: null,
    centerWashLight: null,
    raycaster: null,
    pointer: null,
    glowTexture: null,
    currentHost: null,
    orbit: {
      theta: 0.0,
      phi: 1.34,
      radius: 17.5,
      targetTheta: 0.0,
      targetPhi: 1.34,
      targetRadius: 17.5,
      lookAt: null,
      targetLookAt: null,
      isDragging: false,
      lastX: 0,
      lastY: 0,
      dragDist: 0,
    },
  };

  function createGlowTexture() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.22, 'rgba(255,255,255,0.75)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.2)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.needsUpdate = true;
    return tex;
  }

  function createVolumetricBeamMaterial(hexColor) {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(hexColor) },
        uOpacity: { value: 0.42 },
        uTime: { value: 0 },
        uHaze: { value: 0.85 },
      },
      vertexShader: [
        'varying vec2 vUv;',
        'varying vec3 vNormal;',
        'varying vec3 vViewDir;',
        'void main() {',
        '  vUv = uv;',
        '  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);',
        '  vNormal = normalize(normalMatrix * normal);',
        '  vViewDir = normalize(-mvPos.xyz);',
        '  gl_Position = projectionMatrix * mvPos;',
        '}',
      ].join('\n'),
      fragmentShader: [
        'uniform vec3 uColor;',
        'uniform float uOpacity;',
        'uniform float uTime;',
        'uniform float uHaze;',
        'varying vec2 vUv;',
        'varying vec3 vNormal;',
        'varying vec3 vViewDir;',
        'void main() {',
        '  float edge = abs(dot(normalize(vNormal), normalize(vViewDir)));',
        '  float softEdge = pow(edge, 1.55);',
        '  float lengthFade = pow(smoothstep(0.0, 1.0, vUv.y), 1.35);',
        '  float hotEmitter = smoothstep(0.75, 1.0, vUv.y) * 0.55;',
        '  float hazeNoise = 0.86 + 0.14 * sin(vUv.y * 18.0 - uTime * 2.4 + vUv.x * 6.2831);',
        '  float alpha = softEdge * lengthFade * uOpacity * (0.45 + uHaze * 0.65) * hazeNoise;',
        '  vec3 finalCol = mix(uColor, vec3(1.0), hotEmitter * softEdge);',
        '  gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 0.92));',
        '}',
      ].join('\n'),
    });
  }

  function buildTrussSpan(length, size, material) {
    const group = new THREE.Group();
    const half = size / 2;
    const chordGeo = new THREE.CylinderGeometry(0.032, 0.032, length, 8);
    chordGeo.rotateZ(Math.PI / 2);
    [[-half, -half], [-half, half], [half, -half], [half, half]].forEach(function (pair) {
      const chord = new THREE.Mesh(chordGeo, material);
      chord.position.set(0, pair[0], pair[1]);
      group.add(chord);
    });
    const bays = Math.max(4, Math.floor(length / 0.85));
    const bayLen = length / bays;
    const diagLen = Math.hypot(bayLen, size);
    const braceGeo = new THREE.CylinderGeometry(0.015, 0.015, diagLen, 6);
    const angle = Math.atan2(bayLen, size);
    for (let i = 0; i < bays; i++) {
      const x = -length / 2 + (i + 0.5) * bayLen;
      const dir = i % 2 === 0 ? 1 : -1;
      [-half, half].forEach(function (z) {
        const strut = new THREE.Mesh(braceGeo, material);
        strut.position.set(x, 0, z);
        strut.rotation.z = dir * angle;
        group.add(strut);
      });
    }
    return group;
  }

  function init3DStage() {
    if (stage3D.initialized || typeof THREE === 'undefined') return;
    try {
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.setClearColor(0x040407, 1);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';

      const scene = new THREE.Scene();
      scene.fog = new THREE.FogExp2(0x05060a, 0.026);
      const camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.1, 120);
      stage3D.orbit.lookAt = new THREE.Vector3(0, 2.6, 0);
      stage3D.orbit.targetLookAt = new THREE.Vector3(0, 2.6, 0);

      stage3D.renderer = renderer;
      stage3D.scene = scene;
      stage3D.camera = camera;
      stage3D.raycaster = new THREE.Raycaster();
      stage3D.pointer = new THREE.Vector2(-99, -99);
      stage3D.glowTexture = createGlowTexture();

      scene.add(new THREE.HemisphereLight(0x4b6399, 0x0b0c12, 0.55));
      const rimDir = new THREE.DirectionalLight(0x88b4ff, 0.45);
      rimDir.position.set(6, 12, 10);
      scene.add(rimDir);

      stage3D.deckWashLightL = new THREE.PointLight(0xff2d6f, 2.2, 24, 1.5);
      stage3D.deckWashLightL.position.set(-5.5, 4.2, 1.2);
      scene.add(stage3D.deckWashLightL);

      stage3D.deckWashLightR = new THREE.PointLight(0xff6a3d, 2.2, 24, 1.5);
      stage3D.deckWashLightR.position.set(5.5, 4.2, 1.2);
      scene.add(stage3D.deckWashLightR);

      stage3D.centerWashLight = new THREE.PointLight(0x9333ea, 1.8, 22, 1.6);
      stage3D.centerWashLight.position.set(0, 3.5, -2.5);
      scene.add(stage3D.centerWashLight);

      const venueFloor = new THREE.Mesh(
        new THREE.PlaneGeometry(80, 80),
        new THREE.MeshStandardMaterial({ color: 0x06070b, roughness: 0.72, metalness: 0.25 })
      );
      venueFloor.rotation.x = -Math.PI / 2;
      venueFloor.position.y = -0.02;
      scene.add(venueFloor);

      scene.add(new THREE.GridHelper(44, 44, 0x1e2538, 0x10131d));

      const stageDeck = new THREE.Mesh(
        new THREE.BoxGeometry(14.8, 0.72, 7.6),
        new THREE.MeshStandardMaterial({ color: 0x101219, roughness: 0.3, metalness: 0.68 })
      );
      stageDeck.position.set(0, 0.36, -0.8);
      scene.add(stageDeck);

      // Side step risers + glossy floor apron
      [-7.85, 7.85].forEach(function (rx) {
        const wing = new THREE.Mesh(
          new THREE.BoxGeometry(1.1, 0.48, 3.6),
          new THREE.MeshStandardMaterial({ color: 0x0d0f16, roughness: 0.42, metalness: 0.55 })
        );
        wing.position.set(rx, 0.24, -1.6);
        scene.add(wing);
      });

      const edgeTrim = new THREE.Mesh(
        new THREE.BoxGeometry(14.84, 0.04, 0.05),
        new THREE.MeshBasicMaterial({ color: 0x6ca0ff })
      );
      edgeTrim.position.set(0, 0.72, 3.01);
      scene.add(edgeTrim);

      // Realistic concert truss rig: front, mid, and back trusses + roof side rails + PA stacks
      const trussMat = new THREE.MeshStandardMaterial({ color: 0x8e99ad, roughness: 0.34, metalness: 0.88 });
      const mainTruss = buildTrussSpan(14.6, 0.42, trussMat);
      mainTruss.position.set(0, 6.2, -0.4);
      scene.add(mainTruss);
      const midTruss = buildTrussSpan(13.8, 0.34, trussMat);
      midTruss.position.set(0, 5.85, -1.9);
      scene.add(midTruss);
      const backTruss = buildTrussSpan(13.2, 0.34, trussMat);
      backTruss.position.set(0, 5.45, -3.4);
      scene.add(backTruss);

      // Roof canopy rails connecting front & back towers
      [-6.8, 6.8].forEach(function (rx) {
        const rail = buildTrussSpan(3.3, 0.24, trussMat);
        rail.rotation.y = Math.PI / 2;
        rail.position.set(rx, 6.0, -1.9);
        scene.add(rail);
      });

      [-7.1, 7.1].forEach(function (tx) {
        const tower = buildTrussSpan(6.2, 0.42, trussMat);
        tower.rotation.z = Math.PI / 2;
        tower.position.set(tx, 3.1, -0.4);
        scene.add(tower);
        const backTower = buildTrussSpan(5.45, 0.3, trussMat);
        backTower.rotation.z = Math.PI / 2;
        backTower.position.set(tx * 0.92, 2.72, -3.4);
        scene.add(backTower);
        const basePlate = new THREE.Mesh(
          new THREE.BoxGeometry(0.95, 0.08, 0.95),
          new THREE.MeshStandardMaterial({ color: 0x1e222d, roughness: 0.5, metalness: 0.7 })
        );
        basePlate.position.set(tx, 0.04, -0.4);
        scene.add(basePlate);
      });

      // Left & Right PA Line-Array hangs + floor subwoofer stacks
      const cabMat = new THREE.MeshStandardMaterial({ color: 0x0c0d13, roughness: 0.55, metalness: 0.45 });
      const grillMat = new THREE.MeshStandardMaterial({ color: 0x181b25, roughness: 0.7, metalness: 0.3 });
      [-7.95, 7.95].forEach(function (px) {
        const dir = px < 0 ? 1 : -1;
        for (let i = 0; i < 6; i++) {
          const box = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.28, 0.52), cabMat);
          box.position.set(px, 5.2 - i * 0.31, 0.2 + i * 0.06);
          box.rotation.x = i * 0.07;
          box.rotation.y = dir * 0.12;
          scene.add(box);
        }
        // Floor subwoofer stack
        for (let s = 0; s < 2; s++) {
          const sub = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.62, 0.85), cabMat);
          sub.position.set(px, 0.31 + s * 0.64, 2.2);
          scene.add(sub);
          const grill = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.5, 0.04), grillMat);
          grill.position.set(px, 0.31 + s * 0.64, 2.63);
          scene.add(grill);
        }
      });

      // Rear LED video wall frame behind the EQ bars
      const wallFrame = new THREE.Mesh(
        new THREE.BoxGeometry(9.2, 3.85, 0.16),
        new THREE.MeshStandardMaterial({ color: 0x090a10, roughness: 0.35, metalness: 0.75 })
      );
      wallFrame.position.set(0, 2.65, -3.86);
      scene.add(wallFrame);
      const wallGlow = new THREE.Mesh(
        new THREE.BoxGeometry(9.28, 3.92, 0.04),
        new THREE.MeshBasicMaterial({ color: 0x26324d, transparent: true, opacity: 0.45 })
      );
      wallGlow.position.set(0, 2.65, -3.9);
      scene.add(wallGlow);

      const booth = new THREE.Mesh(
        new THREE.BoxGeometry(3.2, 1.12, 1.35),
        new THREE.MeshStandardMaterial({ color: 0x0d0f17, roughness: 0.4, metalness: 0.6 })
      );
      booth.position.set(0, 1.28, -0.5);
      scene.add(booth);

      stage3D.eqBars = [];
      for (let i = 0; i < 15; i++) {
        const frac = i / 14 - 0.5;
        const barMesh = new THREE.Mesh(
          new THREE.BoxGeometry(0.24, 1.0, 0.06),
          new THREE.MeshBasicMaterial({ color: 0xff2d6f, transparent: true, opacity: 0.82 })
        );
        barMesh.position.set(frac * 7.8, 1.8, -3.7);
        scene.add(barMesh);
        stage3D.eqBars.push(barMesh);
      }

      const crowdMat = new THREE.MeshStandardMaterial({ color: 0x0c0d14, emissive: 0x1e1b2e, emissiveIntensity: 0.45, roughness: 0.7 });
      for (let i = 0; i < 18; i++) {
        const x = (i / 17 - 0.5) * 11.5 + Math.sin(i * 3.1) * 0.25;
        const z = 4.4 + (i % 3) * 0.95;
        const person = new THREE.Group();
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 1.15, 8), crowdMat);
        body.position.y = 0.58;
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 10), crowdMat);
        head.position.y = 1.3;
        person.add(body);
        person.add(head);
        person.position.set(x, 0, z);
        scene.add(person);
      }

      const pCount = 380;
      const pPositions = new Float32Array(pCount * 3);
      for (let i = 0; i < pCount; i++) {
        pPositions[i * 3] = (Math.random() - 0.5) * 20;
        pPositions[i * 3 + 1] = 0.6 + Math.random() * 6.8;
        pPositions[i * 3 + 2] = (Math.random() - 0.5) * 12;
      }
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
      stage3D.hazePoints = new THREE.Points(pGeo, new THREE.PointsMaterial({
        size: 0.17,
        map: stage3D.glowTexture,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        color: 0xbcd4ff,
      }));
      stage3D.hazeBasePos = new Float32Array(pPositions);
      scene.add(stage3D.hazePoints);

      stage3D.fixtureGroup = new THREE.Group();
      scene.add(stage3D.fixtureGroup);

      buildTransformGizmo();

      bind3DOrbitAndRaycast(renderer.domElement);
      stage3D.initialized = true;
      sync3DFixtures();
    } catch (err) {
      console.error('Three.js initialization failed:', err);
    }
  }

  function sync3DFixtures() {
    if (!stage3D.initialized || !stage3D.fixtureGroup) return;
    while (stage3D.fixtureGroup.children.length > 0) {
      stage3D.fixtureGroup.remove(stage3D.fixtureGroup.children[0]);
    }
    stage3D.fixtureRigs = [];
    stage3D.hitMeshes = [];

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1a1c24, roughness: 0.38, metalness: 0.78 });

    // Prefer live hello fixtures (exact world positions); fall back to rigDoc.fixtures
    const useLive = state.show && Array.isArray(state.show.fixtures) && state.show.fixtures.length > 0;
    const list = useLive ? state.show.fixtures : state.fixtures;
    const stageW = (useLive && state.show.stage && state.show.stage.width_m) || state.stageWidth || 12;
    const cx = useLive ? stageW / 2 : 0;

    list.forEach(function (f, idx) {
      const fxId = f.fixture || f.id;
      const isHang = f.mount === 'hang';
      const kind = (f.kind || (getDefn(f.fixture) && getDefn(f.fixture).kind) || 'head').toLowerCase();
      if (kind === 'smoke' || kind === 'inert') return;

      let x, y, z, pos01;
      if (useLive && Array.isArray(f.pos)) {
        // Amadeus coordinates: X left->right [0..width], Y stage(-)->crowd(+), Z height up
        // Three.js coordinates: X left->right, Y height up, Z back(-)->front(+)
        const scale = 12.8 / Math.max(4, stageW);
        x = (f.pos[0] - cx) * scale;
        y = Math.max(0.86, Math.min(6.4, f.pos[2] * 0.92));
        z = Math.max(-3.6, Math.min(2.6, f.pos[1] * 0.65 - 0.5));
        pos01 = Math.max(0.02, Math.min(0.98, f.pos[0] / Math.max(1, stageW)));
      } else {
        pos01 = getFixturePos01(f);
        const onBack = f.truss === 'back';
        x = (pos01 - 0.5) * 12.8;
        y = isHang ? (onBack ? 5.18 : 5.92) : 0.86;
        z = isHang ? (onBack ? -3.4 : -0.4) : (kind === 'bar' ? -2.2 : 1.85);
      }

      const isWash = kind === 'par' || kind === 'wash' || kind === 'bar' || kind === 'blinder';
      const root = new THREE.Group();
      root.position.set(x, y, z);

      const housingGeo = isWash ? new THREE.BoxGeometry(0.42, 0.18, 0.22) : new THREE.BoxGeometry(0.3, 0.24, 0.26);
      const housing = new THREE.Mesh(housingGeo, bodyMat);
      housing.userData = { fixtureId: fxId, elementId: f.id };
      root.add(housing);
      stage3D.hitMeshes.push(housing);

      const headPivot = new THREE.Group();
      headPivot.position.set(0, isHang ? -0.14 : 0.12, 0);
      root.add(headPivot);

      const flareMat = new THREE.SpriteMaterial({
        map: stage3D.glowTexture,
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flare = new THREE.Sprite(flareMat);
      flare.scale.set(isWash ? 0.68 : 0.82, isWash ? 0.68 : 0.82, 1);
      headPivot.add(flare);

      const beamLen = isWash ? 7.8 : 12.2;
      const topR = isWash ? 0.15 : 0.07;
      const botR = isWash ? 2.15 : 0.95;
      const coneGeo = new THREE.CylinderGeometry(topR, botR, beamLen, 20, 1, true);
      coneGeo.translate(0, -beamLen / 2, 0);

      const beamMat = createVolumetricBeamMaterial('#ff2d6f');
      headPivot.add(new THREE.Mesh(coneGeo, beamMat));

      let coreMat = null;
      if (!isWash) {
        const coreGeo = new THREE.CylinderGeometry(0.03, botR * 0.3, beamLen * 0.9, 12, 1, true);
        coreGeo.translate(0, -(beamLen * 0.9) / 2, 0);
        coreMat = createVolumetricBeamMaterial('#ffffff');
        headPivot.add(new THREE.Mesh(coreGeo, coreMat));
      }

      let spillMesh = null;
      if (isHang && list.length <= 40) {
        spillMesh = new THREE.Mesh(
          new THREE.PlaneGeometry(isWash ? 2.8 : 1.9, isWash ? 2.8 : 1.9),
          new THREE.MeshBasicMaterial({
            map: stage3D.glowTexture,
            color: 0xff2d6f,
            transparent: true,
            opacity: 0.35,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        spillMesh.rotation.x = -Math.PI / 2;
        spillMesh.position.set(x, 0.74, 0.2);
        stage3D.fixtureGroup.add(spillMesh);
      }

      stage3D.fixtureGroup.add(root);
      stage3D.fixtureRigs.push({
        elementIndex: idx,
        fixtureId: fxId,
        elementId: f.id,
        label: f.label || fxId,
        root: root,
        headPivot: headPivot,
        beamMat: beamMat,
        coreMat: coreMat,
        flareMat: flareMat,
        flare: flare,
        spillMesh: spillMesh,
        isHang: isHang,
        isWash: isWash,
        pos01: pos01,
      });
    });

    if ($('vis-fixture-count')) $('vis-fixture-count').textContent = state.fixtures.length + ' FIXTURES';
  }

  function mount3DStageToActiveHost() {
    if (!stage3D.initialized) init3DStage();
    if (!stage3D.initialized) return;
    let targetHost = null;
    if (state.view === 'visualiser') targetHost = $('full-stage-host');
    else if (state.view === 'overview' && state.overviewMode === 'stage') targetHost = $('mini-stage-host');
    if (!targetHost) return;
    if (stage3D.currentHost !== targetHost) {
      targetHost.innerHTML = '';
      targetHost.appendChild(stage3D.renderer.domElement);
      stage3D.currentHost = targetHost;
    }
    resize3DStage();
  }

  function resize3DStage() {
    if (!stage3D.initialized || !stage3D.currentHost) return;
    const rect = stage3D.currentHost.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    stage3D.renderer.setSize(rect.width, rect.height, false);
    stage3D.camera.aspect = rect.width / rect.height;
    stage3D.camera.updateProjectionMatrix();
  }

  function makeAxisLabelSprite(letter, color) {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const ctx = c.getContext('2d');
    ctx.font = 'bold 42px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(letter, 32, 34);
    const tex = new THREE.CanvasTexture(c);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: false, depthWrite: false,
    }));
    sp.scale.set(0.45, 0.45, 1);
    sp.renderOrder = 1001;
    return sp;
  }

  function buildTransformGizmo() {
    const group = new THREE.Group();
    group.visible = false;
    group.renderOrder = 999;

    const specs = [
      { axis: 'x', dir: new THREE.Vector3(1, 0, 0), color: 0xff3b3b, label: 'X', labelColor: '#ff5252' },
      { axis: 'y', dir: new THREE.Vector3(0, 1, 0), color: 0x2ecc40, label: 'Y', labelColor: '#4ade80' },
      { axis: 'z', dir: new THREE.Vector3(0, 0, 1), color: 0x2e86ff, label: 'Z', labelColor: '#60a5fa' },
    ];

    const up = new THREE.Vector3(0, 1, 0);
    const halfLen = 1.25;
    stage3D.gizmoHitMeshes = [];
    stage3D.gizmoAxes = {};

    specs.forEach(function (sp) {
      const mat = new THREE.MeshBasicMaterial({
        color: sp.color, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95,
      });
      const holder = new THREE.Group();
      const quat = new THREE.Quaternion().setFromUnitVectors(up, sp.dir);
      holder.quaternion.copy(quat);

      // Bidirectional shaft
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, halfLen * 2, 10), mat);
      shaft.renderOrder = 999;
      holder.add(shaft);

      // Positive & negative arrowheads
      const conePos = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.28, 12), mat);
      conePos.position.y = halfLen + 0.12;
      conePos.renderOrder = 1000;
      holder.add(conePos);

      const coneNeg = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.28, 12), mat);
      coneNeg.rotation.z = Math.PI;
      coneNeg.position.y = -(halfLen + 0.12);
      coneNeg.renderOrder = 1000;
      holder.add(coneNeg);

      // Invisible wider hit cylinder for easy grabbing
      const hitGeo = new THREE.CylinderGeometry(0.22, 0.22, halfLen * 2 + 0.7, 8);
      const hitMesh = new THREE.Mesh(hitGeo, new THREE.MeshBasicMaterial({ visible: false }));
      hitMesh.userData = { gizmoAxis: sp.axis };
      holder.add(hitMesh);
      stage3D.gizmoHitMeshes.push(hitMesh);

      // Axis letter label
      const lbl = makeAxisLabelSprite(sp.label, sp.labelColor);
      lbl.position.copy(sp.dir).multiplyScalar(halfLen + 0.55);
      group.add(lbl);

      group.add(holder);
      stage3D.gizmoAxes[sp.axis] = { mat: mat, baseColor: sp.color };
    });

    // Small center origin cube
    const centerCube = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.14, 0.14),
      new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, depthWrite: false })
    );
    centerCube.renderOrder = 1001;
    group.add(centerCube);

    stage3D.gizmoGroup = group;
    stage3D.scene.add(group);
  }

  function updateGizmoTransform() {
    if (!stage3D.gizmoGroup) return;
    const id = state.selectedFixtureId;
    if (!id) {
      stage3D.gizmoGroup.visible = false;
      return;
    }
    const rig = stage3D.fixtureRigs.find(function (r) { return r.fixtureId === id; });
    if (!rig) {
      stage3D.gizmoGroup.visible = false;
      return;
    }
    stage3D.gizmoGroup.visible = true;
    stage3D.gizmoGroup.position.copy(rig.root.position);
  }

  function bind3DOrbitAndRaycast(domEl) {
    let draggingGroup = null;  // { fixtureId, axis, anchor, startHit, items: [...] }
    const dragPlane = typeof THREE !== 'undefined' ? new THREE.Plane(new THREE.Vector3(0, 0, 1), 0) : null;
    const dragHit = typeof THREE !== 'undefined' ? new THREE.Vector3() : null;

    function highlightGizmoAxis(axis) {
      Object.keys(stage3D.gizmoAxes).forEach(function (k) {
        const entry = stage3D.gizmoAxes[k];
        entry.mat.color.setHex(k === axis ? 0xfde047 : entry.baseColor);
      });
    }

    function pickGizmoAxis() {
      if (!stage3D.gizmoGroup || !stage3D.gizmoGroup.visible || !stage3D.gizmoHitMeshes.length) return null;
      stage3D.raycaster.setFromCamera(stage3D.pointer, stage3D.camera);
      const hits = stage3D.raycaster.intersectObjects(stage3D.gizmoHitMeshes, false);
      return hits.length ? hits[0].object.userData.gizmoAxis : null;
    }

    function pickFixtureRig() {
      if (!stage3D.initialized || !stage3D.hitMeshes.length) return null;
      stage3D.raycaster.setFromCamera(stage3D.pointer, stage3D.camera);
      const hits = stage3D.raycaster.intersectObjects(stage3D.hitMeshes, false);
      if (!hits.length) return null;
      const elId = hits[0].object.userData.elementId;
      const fxId = hits[0].object.userData.fixtureId;
      return stage3D.fixtureRigs.find(function (r) { return r.elementId === elId; }) ||
             stage3D.fixtureRigs.find(function (r) { return r.fixtureId === fxId; }) || null;
    }

    function makeDragGroup(picked, axis) {
      const anchor = picked.root.position.clone();
      const groupRigs = stage3D.fixtureRigs.filter(function (r) { return r.fixtureId === picked.fixtureId; });
      // Pick best drag plane containing the locked axis facing the camera
      const camDir = new THREE.Vector3();
      stage3D.camera.getWorldDirection(camDir);
      if (axis === 'y') {
        camDir.y = 0;
        if (camDir.lengthSq() < 0.001) camDir.set(0, 0, -1);
        dragPlane.setFromNormalAndCoplanarPoint(camDir.normalize(), anchor);
      } else if (axis === 'x') {
        dragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 0, 1), anchor);
      } else if (axis === 'z') {
        dragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), anchor);
      } else {
        camDir.y = 0;
        if (camDir.lengthSq() < 0.001) camDir.set(0, 0, -1);
        dragPlane.setFromNormalAndCoplanarPoint(camDir.normalize(), anchor);
      }
      const startHit = new THREE.Vector3();
      stage3D.raycaster.setFromCamera(stage3D.pointer, stage3D.camera);
      stage3D.raycaster.ray.intersectPlane(dragPlane, startHit);
      return {
        fixtureId: picked.fixtureId,
        axis: axis || null,
        anchor: anchor,
        startHit: startHit,
        items: groupRigs.map(function (r) {
          return {
            rig: r,
            origX: r.root.position.x,
            origY: r.root.position.y,
            origZ: r.root.position.z,
            origSpillX: r.spillMesh ? r.spillMesh.position.x : 0,
            origSpillZ: r.spillMesh ? r.spillMesh.position.z : 0,
          };
        }),
      };
    }

    function startDrag(cx, cy) {
      const rect = domEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        stage3D.pointer.x = ((cx - rect.left) / rect.width) * 2 - 1;
        stage3D.pointer.y = -((cy - rect.top) / rect.height) * 2 + 1;
      }
      stage3D.orbit.lastX = cx;
      stage3D.orbit.lastY = cy;
      stage3D.orbit.dragDist = 0;

      // 1) Grabbing an X / Y / Z gizmo arrow always drags strictly along that axis
      const axis = pickGizmoAxis();
      if (axis && state.selectedFixtureId) {
        const picked = stage3D.fixtureRigs.find(function (r) { return r.fixtureId === state.selectedFixtureId; });
        if (picked) {
          draggingGroup = makeDragGroup(picked, axis);
          highlightGizmoAxis(axis);
          domEl.style.cursor = 'grabbing';
          return;
        }
      }

      // 2) Space or MOVE:ON free-drags any fixture (X/Y, or Shift for Z)
      if (state.moveMode || state.spaceHeld) {
        const picked = pickFixtureRig();
        if (picked && dragPlane) {
          openInspector(picked.fixtureId);
          draggingGroup = makeDragGroup(picked, null);
          domEl.style.cursor = 'grabbing';
          return;
        }
      }
      stage3D.orbit.isDragging = true;
    }

    function moveDrag(cx, cy, shiftKey) {
      const rect = domEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        stage3D.pointer.x = ((cx - rect.left) / rect.width) * 2 - 1;
        stage3D.pointer.y = -((cy - rect.top) / rect.height) * 2 + 1;
      }
      if (draggingGroup && dragPlane && dragHit) {
        const axis = draggingGroup.axis;
        stage3D.raycaster.setFromCamera(stage3D.pointer, stage3D.camera);
        if (stage3D.raycaster.ray.intersectPlane(dragPlane, dragHit)) {
          const dx = dragHit.x - draggingGroup.startHit.x;
          const dy = dragHit.y - draggingGroup.startHit.y;
          const dz = dragHit.z - draggingGroup.startHit.z;
          const stageW = (state.show && state.show.stage && state.show.stage.width_m) || state.stageWidth || 12;

          draggingGroup.items.forEach(function (it) {
            if (axis === 'x' || !axis) {
              const nx = Math.max(-7.2, Math.min(7.2, it.origX + dx));
              it.rig.root.position.x = nx;
              if (it.rig.spillMesh) it.rig.spillMesh.position.x = Math.max(-7.2, Math.min(7.2, it.origSpillX + dx));
              it.rig.pos01 = Math.max(0.02, Math.min(0.98, (nx / 12.8) + 0.5));
            }
            if (axis === 'y' || (!axis && !shiftKey)) {
              it.rig.root.position.y = Math.max(0.86, Math.min(6.4, it.origY + dy));
            }
            if (axis === 'z' || (!axis && shiftKey)) {
              const nz = Math.max(-3.6, Math.min(2.8, it.origZ + dz));
              it.rig.root.position.z = nz;
              if (it.rig.spillMesh) it.rig.spillMesh.position.z = nz;
            }
            if (state.show && Array.isArray(state.show.fixtures) && state.show.fixtures[it.rig.elementIndex]) {
              const lf = state.show.fixtures[it.rig.elementIndex];
              if (Array.isArray(lf.pos)) {
                lf.pos[0] = it.rig.pos01 * stageW;
                lf.pos[1] = (it.rig.root.position.z + 0.5) / 0.65;
                lf.pos[2] = it.rig.root.position.y / 0.92;
              }
            }
          });
          const fx = state.fixtures.find(function (f) { return f.id === draggingGroup.fixtureId; });
          if (fx && draggingGroup.items.length) {
            fx.x = Number(draggingGroup.items[0].rig.pos01.toFixed(4));
            markDirty();
          }
          updateGizmoTransform();
        }
        return;
      }

      if (stage3D.orbit.isDragging) {
        const dx = cx - stage3D.orbit.lastX;
        const dy = cy - stage3D.orbit.lastY;
        stage3D.orbit.lastX = cx;
        stage3D.orbit.lastY = cy;
        stage3D.orbit.dragDist += Math.hypot(dx, dy);
        stage3D.orbit.targetTheta -= dx * 0.0075;
        stage3D.orbit.targetPhi = Math.max(0.35, Math.min(1.52, stage3D.orbit.targetPhi - dy * 0.006));
        if (state.autoOrbit && stage3D.orbit.dragDist > 6) {
          state.autoOrbit = false;
          if ($('vis-orbit-btn')) $('vis-orbit-btn').textContent = 'ORBIT: OFF';
        }
      } else if (state.view === 'visualiser') {
        const hovAxis = pickGizmoAxis();
        highlightGizmoAxis(hovAxis);
        if (hovAxis) {
          domEl.style.cursor = 'pointer';
        } else {
          domEl.style.cursor = (state.moveMode || state.spaceHeld) ? 'move' : 'grab';
          update3DHoverTooltip(cx - rect.left, cy - rect.top, rect.width);
        }
      }
    }

    function endDrag() {
      if (draggingGroup) {
        const id = draggingGroup.fixtureId;
        const ax = draggingGroup.axis ? (' (' + draggingGroup.axis.toUpperCase() + ' axis)') : '';
        draggingGroup = null;
        highlightGizmoAxis(null);
        domEl.style.cursor = (state.moveMode || state.spaceHeld) ? 'move' : 'grab';
        renderSpatialRigPlot();
        renderFixturesTable();
        showToast('Moved ' + id + ax + ' (click Save to persist)', 'success');
        return;
      }
      if (stage3D.orbit.isDragging && stage3D.orbit.dragDist < 6 && hoveredFixture) {
        openInspector(hoveredFixture.id);
        identifyFixture(hoveredFixture.id);
      }
      stage3D.orbit.isDragging = false;
    }

    domEl.addEventListener('mousedown', function (e) { startDrag(e.clientX, e.clientY); });
    window.addEventListener('mousemove', function (e) { moveDrag(e.clientX, e.clientY, e.shiftKey); });
    window.addEventListener('mouseup', endDrag);
    domEl.addEventListener('wheel', function (e) {
      e.preventDefault();
      stage3D.orbit.targetRadius = Math.max(7.5, Math.min(28, stage3D.orbit.targetRadius + e.deltaY * 0.012));
    }, { passive: false });
    domEl.addEventListener('mouseleave', function () {
      hoveredFixture = null;
      if ($('vis-hover-tooltip')) $('vis-hover-tooltip').classList.add('hidden');
    });
  }

  function update3DHoverTooltip(localX, localY, hostW) {
    if (!stage3D.initialized || !stage3D.hitMeshes.length) return;
    stage3D.raycaster.setFromCamera(stage3D.pointer, stage3D.camera);
    const hits = stage3D.raycaster.intersectObjects(stage3D.hitMeshes, false);
    const tip = $('vis-hover-tooltip');
    if (hits.length > 0) {
      const fxId = hits[0].object.userData.fixtureId;
      const found = state.fixtures.find(function (f) { return f.id === fxId; }) || { id: fxId };
      hoveredFixture = found;
      if (tip) {
        tip.innerHTML =
          '<div class="flex items-center justify-between gap-2">' +
            '<span class="font-mono font-semibold text-white">' + esc(found.id) + '</span>' +
            '<span class="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#6ca0ff]/20 text-[#7db0ff]">U' + (found.universe || 1) + ':' + (found.address || 1) + '</span>' +
          '</div>' +
          '<div class="text-[11px] text-zinc-400 mt-0.5">' + esc(getFixtureModelName(found)) + '</div>' +
          '<div class="text-[10px] text-[#7db0ff] mt-1">Click fixture to Identify (2s)</div>';
        tip.style.left = Math.min(Math.max(12, localX + 14), hostW - 200) + 'px';
        tip.style.top = Math.max(12, localY + 14) + 'px';
        tip.classList.remove('hidden');
      }
    } else {
      hoveredFixture = null;
      if (tip) tip.classList.add('hidden');
    }
  }

  const downVec = typeof THREE !== 'undefined' ? new THREE.Vector3(0, -1, 0) : null;
  const dirVec = typeof THREE !== 'undefined' ? new THREE.Vector3() : null;
  const tempColor = typeof THREE !== 'undefined' ? new THREE.Color() : null;

  function update3DStageFrame(t, dt) {
    if (!stage3D.initialized || !stage3D.currentHost) return;

    const liveFx = state.frame && Array.isArray(state.frame.fx) ? state.frame.fx : null;
    const liveDirs = state.frame && Array.isArray(state.frame.dirs) ? state.frame.dirs : null;
    const colors = activePaletteColors();
    const brightness = state.blackout ? 0 : (state.brightnessLimiter / 100) * (state.masterBrightness / 100);
    const kick = state.spectrum[0] || 0.1;

    if (state.autoOrbit && !stage3D.orbit.isDragging) {
      stage3D.orbit.targetTheta += dt * 0.12;
    }
    const damp = Math.min(1, dt * 6.5);
    stage3D.orbit.theta += (stage3D.orbit.targetTheta - stage3D.orbit.theta) * damp;
    stage3D.orbit.phi += (stage3D.orbit.targetPhi - stage3D.orbit.phi) * damp;
    stage3D.orbit.radius += (stage3D.orbit.targetRadius - stage3D.orbit.radius) * damp;
    stage3D.orbit.lookAt.lerp(stage3D.orbit.targetLookAt, damp);

    const r = stage3D.orbit.radius;
    const sinPhi = Math.sin(stage3D.orbit.phi);
    stage3D.camera.position.set(
      r * sinPhi * Math.sin(stage3D.orbit.theta),
      Math.max(1.0, r * Math.cos(stage3D.orbit.phi) + 1.8),
      r * sinPhi * Math.cos(stage3D.orbit.theta)
    );
    stage3D.camera.lookAt(stage3D.orbit.lookAt);

    stage3D.deckWashLightL.color.set(colors[0]);
    stage3D.deckWashLightR.color.set(colors[1]);
    stage3D.centerWashLight.color.set(colors[2]);
    const washPow = brightness * (1.2 + kick * 2.4);
    stage3D.deckWashLightL.intensity = washPow;
    stage3D.deckWashLightR.intensity = washPow;
    stage3D.centerWashLight.intensity = washPow * 0.85;

    stage3D.eqBars.forEach(function (bar, i) {
      const band = state.spectrum[i % 5] || 0.1;
      const wave = Math.max(0.12, band * (0.7 + 0.4 * Math.sin(t * 4.5 + i * 0.6))) * (brightness > 0.01 ? 1 : 0.05);
      const h = 0.25 + wave * 3.1;
      bar.scale.y = h;
      bar.position.y = 0.85 + h / 2;
      bar.material.color.set(colors[i % colors.length]);
      bar.material.opacity = brightness > 0.01 ? 0.32 + wave * 0.58 : 0.05;
    });

    if (stage3D.hazePoints && stage3D.hazeBasePos) {
      const arr = stage3D.hazePoints.geometry.attributes.position.array;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] = stage3D.hazeBasePos[i] + Math.sin(t * 0.35 + i) * 0.45;
        arr[i + 1] = stage3D.hazeBasePos[i + 1] + Math.cos(t * 0.28 + i) * 0.22;
      }
      stage3D.hazePoints.geometry.attributes.position.needsUpdate = true;
      stage3D.hazePoints.material.opacity = brightness > 0.01 ? 0.12 + state.haze * 0.3 : 0.03;
      stage3D.hazePoints.material.color.set(colors[0]).lerp(new THREE.Color('#ffffff'), 0.45);
    }

    const labelOverlay = state.view === 'visualiser' && state.showLabels ? $('vis-3d-labels') : null;
    let labelsHtml = '';
    const hostW = stage3D.currentHost.clientWidth;
    const hostH = stage3D.currentHost.clientHeight;
    const projVec = new THREE.Vector3();

    stage3D.fixtureRigs.forEach(function (rig) {
      const isId = state.identifyingId === rig.fixtureId;
      const ov = state.overrides[rig.fixtureId] || null;
      let dim, colHex;

      const fxState = liveFx && liveFx[rig.elementIndex];
      if (isId) {
        dim = 1.2;
        colHex = '#ffffff';
        tempColor.set(colHex);
      } else if (ov) {
        dim = (ov.dim != null ? ov.dim : 1.0) * (state.blackout ? 0 : 1);
        tempColor.set(ov.color || colors[rig.elementIndex % colors.length]);
      } else if (fxState) {
        const [fDim, fr, fg, fb, fw] = fxState;
        dim = fDim * (state.blackout ? 0 : 1);
        tempColor.setRGB(
          Math.min(1, fr + fw * 0.85),
          Math.min(1, fg + fw * 0.85),
          Math.min(1, fb + fw * 0.85)
        );
        if (state.paletteOverride && dim > 0.02) {
          tempColor.set(colors[rig.elementIndex % colors.length]);
        }
      } else {
        // Standby ambient look when player is stopped
        const mirror = rig.pos01 < 0.5 ? 1 : -1;
        dim = brightness * (0.34 + 0.18 * Math.sin(t * 1.2 + rig.elementIndex));
        tempColor.set(colors[rig.elementIndex % colors.length]);
        const spd = 0.65;
        const symPhase = (rig.pos01 < 0.5 ? rig.pos01 : 1 - rig.pos01) * 4.2;
        if (rig.isHang) {
          rig.headPivot.rotation.set(0.28 + Math.sin(t * spd + symPhase) * 0.35, 0, mirror * (0.22 + Math.cos(t * spd * 0.7 + symPhase) * 0.25));
        } else {
          rig.headPivot.rotation.set(Math.PI - (0.25 + Math.sin(t * 0.9 + rig.elementIndex) * 0.2), 0, mirror * 0.18);
        }
      }

      // Manual Pan/Tilt override or real beam direction vector from engine
      if (ov && (ov.pan != null || ov.tilt != null)) {
        const p = (ov.pan != null ? ov.pan : 0.5) * 2 - 1;
        const tl = (ov.tilt != null ? ov.tilt : 0.5);
        rig.headPivot.rotation.set(rig.isHang ? (tl * 1.3 - 0.35) : (Math.PI - tl * 1.1), 0, p * 0.95);
      } else if (liveDirs && liveDirs[rig.elementIndex]) {
        const d = liveDirs[rig.elementIndex];
        dirVec.set(d[0], d[2], d[1]).normalize();
        rig.headPivot.quaternion.setFromUnitVectors(downVec, dirVec);
      }

      const baseAlpha = (isId ? 0.92 : rig.isWash ? 0.3 : 0.48) * dim * state.beamGain;
      rig.beamMat.uniforms.uColor.value.copy(tempColor);
      rig.beamMat.uniforms.uOpacity.value = Math.max(0, Math.min(0.95, baseAlpha));
      rig.beamMat.uniforms.uTime.value = t;
      rig.beamMat.uniforms.uHaze.value = state.haze;

      if (rig.coreMat) {
        rig.coreMat.uniforms.uOpacity.value = Math.max(0, Math.min(0.85, baseAlpha * 0.9));
        rig.coreMat.uniforms.uTime.value = t;
        rig.coreMat.uniforms.uHaze.value = state.haze;
      }

      rig.flareMat.color.copy(tempColor);
      rig.flareMat.opacity = Math.min(1, dim * 0.95);
      const fScale = (isId ? 1.55 : rig.isWash ? 0.68 : 0.85) * (0.85 + dim * 0.3);
      rig.flare.scale.set(fScale, fScale, 1);

      if (rig.spillMesh) {
        rig.spillMesh.material.color.copy(tempColor);
        rig.spillMesh.material.opacity = Math.min(0.7, dim * 0.42 * state.beamGain);
      }

      if (labelOverlay) {
        projVec.copy(rig.root.position);
        projVec.y += rig.isHang ? 0.42 : -0.35;
        projVec.project(stage3D.camera);
        if (projVec.z < 1) {
          const sx = (projVec.x * 0.5 + 0.5) * hostW;
          const sy = (-projVec.y * 0.5 + 0.5) * hostH;
          labelsHtml += '<span style="left:' + sx.toFixed(1) + 'px;top:' + sy.toFixed(1) + 'px" class="absolute -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-black/80 border border-white/15 font-mono text-[9px] ' + (isId ? 'text-amber-300 border-amber-300/60' : 'text-zinc-200') + '">' + esc(rig.fixtureId) + '</span>';
        }
      }
    });

    const lblContainer = $('vis-3d-labels');
    if (lblContainer) lblContainer.innerHTML = labelOverlay ? labelsHtml : '';

    updateGizmoTransform();
    stage3D.renderer.render(stage3D.scene, stage3D.camera);
  }

  function setCameraPreset(preset) {
    const cfg = CAMERA_PRESETS[preset];
    if (!cfg) return;
    state.cameraPreset = preset;
    stage3D.orbit.targetTheta = cfg.theta;
    stage3D.orbit.targetPhi = cfg.phi;
    stage3D.orbit.targetRadius = cfg.radius;
    if (stage3D.orbit.targetLookAt) stage3D.orbit.targetLookAt.set(0, cfg.lookY, 0);
    document.querySelectorAll('.cam-preset-btn').forEach(function (btn) {
      const active = btn.getAttribute('data-cam') === preset;
      btn.className = active
        ? 'cam-preset-btn px-2.5 py-1 rounded-full text-[10px] font-mono font-semibold bg-white text-[#0b0b0d] transition-all'
        : 'cam-preset-btn px-2.5 py-1 rounded-full text-[10px] font-mono text-zinc-400 hover:text-white transition-all';
    });
  }
  window.setCameraPreset = setCameraPreset;

  function toggleAutoOrbit() {
    state.autoOrbit = !state.autoOrbit;
    if ($('vis-orbit-btn')) $('vis-orbit-btn').textContent = 'ORBIT: ' + (state.autoOrbit ? 'ON' : 'OFF');
  }
  window.toggleAutoOrbit = toggleAutoOrbit;

  // ====================================================================
  // 6B. DRAGGABLE MOVE MODE, FIXTURE INSPECTOR, AUTO SYNC & MUSIC UPLOAD
  // ====================================================================
  function syncMoveCursorUI() {
    const active = state.moveMode || state.spaceHeld;
    const btn = $('vis-move-btn');
    if (btn) {
      btn.textContent = state.spaceHeld ? 'MOVE: SPACE' : ('MOVE: ' + (state.moveMode ? 'ON' : 'OFF'));
      btn.classList.toggle('text-amber-300', active);
      btn.classList.toggle('border-amber-400/50', active);
    }
    if (stage3D.renderer) stage3D.renderer.domElement.style.cursor = active ? 'move' : 'grab';
  }

  window.toggleMoveMode = function () {
    state.moveMode = !state.moveMode;
    syncMoveCursorUI();
    showToast(state.moveMode ? 'Move mode ON — drag any fixture on the stage (Shift for height)' : 'Move mode OFF — hold Space to drag fixtures');
  };

  function syncAutoSyncUI() {
    const manual = Object.keys(state.overrides).length > 0 || Boolean(state.paletteOverride);
    const btn = $('header-autosync-btn');
    const dot = $('header-autosync-dot');
    if (btn) {
      btn.className = manual
        ? 'h-11 px-3.5 rounded-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 flex items-center gap-1.5 text-xs font-mono font-semibold text-amber-300 transition-all active:scale-95'
        : 'h-11 px-3.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 flex items-center gap-1.5 text-xs font-mono font-semibold text-emerald-300 transition-all active:scale-95';
    }
    if (dot) dot.className = manual ? 'w-1.5 h-1.5 rounded-full bg-amber-400' : 'w-1.5 h-1.5 rounded-full bg-emerald-400 live-dot';
  }

  window.triggerAutoSync = function () {
    state.overrides = {};
    state.paletteOverride = null;
    state.blackout = false;
    state.masterBrightness = 100;
    if ($('master-bright-slider')) $('master-bright-slider').value = 100;
    if ($('master-bright-label')) $('master-bright-label').textContent = '100%';
    wsSend({ cmd: 'auto_sync' });
    syncBlackoutUI();
    syncAutoSyncUI();
    renderVisualiserSidebar();
    updateSectionSummaries();
    showToast('Auto Sync active — all lights locked to live music', 'success');
  };

  function openInspector(id) {
    const fx = state.fixtures.find(function (f) { return f.id === id; });
    if (!fx || !$('vis-inspector')) return;
    state.selectedFixtureId = id;
    const ov = state.overrides[id] || {};
    $('insp-title').textContent = id;
    $('insp-sub').textContent = 'U' + (fx.universe || 1) + ':' + (fx.address || 1) + ' · ' + (fx.mount || 'hang');
    const dim = Math.round((ov.dim != null ? ov.dim : 1) * 100);
    const pan = Math.round((ov.pan != null ? ov.pan : 0.5) * 100);
    const tilt = Math.round((ov.tilt != null ? ov.tilt : 0.5) * 100);
    $('insp-dim').value = dim; $('insp-dim-val').textContent = dim + '%';
    $('insp-pan').value = pan; $('insp-pan-val').textContent = pan + '%';
    $('insp-tilt').value = tilt; $('insp-tilt-val').textContent = tilt + '%';
    $('insp-color').value = ov.color || activePaletteColors()[0] || '#6ca0ff';
    $('insp-mount-btn').textContent = fx.mount || 'hang';
    $('vis-inspector').classList.remove('hidden');
  }
  window.openInspector = openInspector;

  window.closeInspector = function () {
    state.selectedFixtureId = null;
    if ($('vis-inspector')) $('vis-inspector').classList.add('hidden');
    updateGizmoTransform();
  };

  function hexToRgb01(hex) {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || '');
    if (!m) return [1, 1, 1];
    return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
  }

  window.onInspectorChange = function (field, val) {
    const id = state.selectedFixtureId;
    if (!id) return;
    const f01 = Math.max(0, Math.min(1, Number(val) / 100));
    if (!state.overrides[id]) state.overrides[id] = {};
    state.overrides[id][field] = f01;
    if ($('insp-' + field + '-val')) $('insp-' + field + '-val').textContent = Math.round(f01 * 100) + '%';
    const msg = { cmd: 'override', fixture: id };
    msg[field] = f01;
    wsSend(msg);
    syncAutoSyncUI();
  };

  window.onInspectorColor = function (hex) {
    const id = state.selectedFixtureId;
    if (!id) return;
    if (!state.overrides[id]) state.overrides[id] = {};
    state.overrides[id].color = hex;
    const [r, g, b] = hexToRgb01(hex);
    wsSend({ cmd: 'override', fixture: id, r: r, g: g, b: b });
    syncAutoSyncUI();
  };

  window.toggleInspectorMount = function () {
    const id = state.selectedFixtureId;
    const fx = state.fixtures.find(function (f) { return f.id === id; });
    if (!fx) return;
    fx.mount = fx.mount === 'hang' ? 'floor' : 'hang';
    if ($('insp-mount-btn')) $('insp-mount-btn').textContent = fx.mount;
    if ($('insp-sub')) $('insp-sub').textContent = 'U' + (fx.universe || 1) + ':' + (fx.address || 1) + ' · ' + fx.mount;
    markDirty();
    sync3DFixtures();
    renderSetupAll();
  };

  window.resetSelectedFixture = function () {
    const id = state.selectedFixtureId;
    if (!id) return;
    delete state.overrides[id];
    wsSend({ cmd: 'clear_override', fixture: id });
    syncAutoSyncUI();
    showToast(id + ' returned to live auto sync', 'success');
  };

  // Music Track Upload & Switcher
  let trackPollTimer = null;
  window.toggleTrackMenu = function () {
    const menu = $('track-menu');
    if (!menu) return;
    const opening = menu.classList.contains('hidden');
    menu.classList.toggle('hidden', !opening);
    if (opening) loadTrackList();
  };

  async function loadTrackList() {
    try {
      const res = await apiGet('/api/tracks');
      const host = $('track-list');
      if (!host) return;
      const items = res.tracks || [];
      host.innerHTML = items.length
        ? items.map(function (t) {
            return '<button type="button" onclick="playSavedTrack(\'' + esc(t.path).replace(/\\/g, '\\\\') + '\',\'' + esc(t.name) + '\')" class="w-full px-2.5 py-2 rounded-xl bg-[#111114] hover:bg-white/[0.08] flex items-center justify-between gap-2 text-left text-xs transition-colors"><span class="truncate text-zinc-200">' + esc(t.name) + '</span><span class="text-[10px] font-mono text-zinc-500 shrink-0">' + t.size_mb + 'MB</span></button>';
          }).join('')
        : '<div class="text-[11px] text-zinc-500 text-center py-2">No uploaded tracks yet</div>';
      if (res.status && res.status.loading) pollTrackStatus();
    } catch (err) {
      console.warn('Tracks API:', err.message);
    }
  }

  function pollTrackStatus() {
    clearTimeout(trackPollTimer);
    apiGet('/api/tracks/status').then(function (st) {
      const el = $('track-upload-status');
      if (!el) return;
      if (st.loading) {
        el.classList.remove('hidden');
        el.textContent = 'Analysing ' + (st.name || 'track') + '…';
        trackPollTimer = setTimeout(pollTrackStatus, 1000);
      } else if (st.error) {
        el.classList.remove('hidden');
        el.textContent = 'Error: ' + st.error;
        showToast('Track error: ' + st.error, 'error');
      } else {
        el.classList.add('hidden');
        if (st.name) showToast('Now playing: ' + st.name, 'success');
      }
    }).catch(function () {});
  }

  window.playSavedTrack = async function (path, name) {
    try {
      await apiPost('/api/tracks/play', { path: path });
      showToast('Switching to ' + name + '…', 'amber');
      if ($('track-upload-status')) {
        $('track-upload-status').classList.remove('hidden');
        $('track-upload-status').textContent = 'Analysing ' + name + '…';
      }
      pollTrackStatus();
    } catch (err) {
      showToast('Could not play track: ' + err.message, 'error');
    }
  };

  window.handleTrackFileSelect = async function (files) {
    if (!files || !files.length) return;
    const file = files[0];
    const stEl = $('track-upload-status');
    if (stEl) {
      stEl.classList.remove('hidden');
      stEl.textContent = 'Uploading ' + file.name + '…';
    }
    showToast('Uploading ' + file.name + '…');
    try {
      const res = await fetch('/api/tracks/upload?play=1', {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-Filename': encodeURIComponent(file.name),
        },
        body: file,
      });
      const data = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      loadTrackList();
      if (data.switching) {
        showToast('Analysing & syncing lights to ' + data.name + '…', 'amber');
        pollTrackStatus();
      } else {
        showToast('Uploaded ' + data.name + ' (start `luminous play` to sync live)', 'success');
        if (stEl) stEl.classList.add('hidden');
      }
    } catch (err) {
      if (stEl) stEl.textContent = 'Upload failed: ' + err.message;
      showToast('Upload failed: ' + err.message, 'error');
    } finally {
      if ($('track-file-input')) $('track-file-input').value = '';
    }
  };

  // Global drag-and-drop music overlay
  let dragDepth = 0;
  window.addEventListener('dragenter', function (e) {
    if (e.dataTransfer && Array.from(e.dataTransfer.types).indexOf('Files') !== -1) {
      e.preventDefault();
      dragDepth++;
      if ($('music-drop-overlay')) $('music-drop-overlay').classList.remove('hidden');
    }
  });
  window.addEventListener('dragover', function (e) {
    if (e.dataTransfer && Array.from(e.dataTransfer.types).indexOf('Files') !== -1) e.preventDefault();
  });
  window.addEventListener('dragleave', function () {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 && $('music-drop-overlay')) $('music-drop-overlay').classList.add('hidden');
  });
  window.addEventListener('drop', function (e) {
    e.preventDefault();
    dragDepth = 0;
    if ($('music-drop-overlay')) $('music-drop-overlay').classList.add('hidden');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
      window.handleTrackFileSelect(e.dataTransfer.files);
    }
  });
  window.setBeamGain = function (v) { state.beamGain = Number(v) / 100; };
  window.setHaze = function (v) { state.haze = Number(v) / 100; };
  window.toggleStageLabels = function () {
    state.showLabels = !state.showLabels;
    if ($('vis-labels-btn')) $('vis-labels-btn').textContent = 'IDs: ' + (state.showLabels ? 'ON' : 'OFF');
  };

  function toggleBrowserFullscreen() {
    try {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
      else document.exitFullscreen?.();
    } catch (e) { /* ignore */ }
  }
  window.toggleBrowserFullscreen = toggleBrowserFullscreen;

  function toggleStageFullscreen() {
    state.stageExpanded = !state.stageExpanded;
    if ($('vis-stage-wrapper')) $('vis-stage-wrapper').classList.toggle('stage-expanded', state.stageExpanded);
    setTimeout(resize3DStage, 30);
  }
  window.toggleStageFullscreen = toggleStageFullscreen;

  // ====================================================================
  // 7. VISUALISER SIDEBAR, PALETTES & SHOW TIMELINE
  // ====================================================================
  function renderVisualiserSidebar() {
    const d = currentDecision();
    const palKey = activePaletteKey();
    const colors = activePaletteColors();

    if ($('vis-fixture-count')) $('vis-fixture-count').textContent = state.fixtures.length + ' FIXTURES';

    const badge = $('vis-section-badge');
    if (badge) {
      if (d) {
        const meta = SECTION_META[d.section] || SECTION_META.drop;
        badge.textContent = '● ' + (d.section || 'live');
        badge.style.color = meta.color;
        badge.style.backgroundColor = meta.bg;
        badge.style.borderColor = meta.color + '55';
      } else {
        badge.textContent = state.wsConnected ? '● live' : '● standby';
      }
    }

    const palHost = $('vis-palette-buttons');
    if (palHost) {
      palHost.innerHTML = Object.keys(PALETTES).slice(0, 5).map(function (key) {
        const p = PALETTES[key];
        const active = key === palKey;
        const dots = p.colors.slice(0, 3).map(function (c) {
          return '<span class="w-2.5 h-2.5 rounded-full border border-black/50" style="background:' + c + '"></span>';
        }).join('');
        return (
          '<button type="button" onclick="setPalette(\'' + key + '\')" class="px-3 py-1.5 rounded-full text-xs font-mono flex items-center gap-1.5 border transition-all ' +
            (active
              ? 'bg-white text-[#0b0b0d] border-white font-semibold'
              : 'bg-[#1a1a1f] text-zinc-300 border-white/[0.08] hover:border-white/[0.2]') +
          '">' +
            '<span class="flex -space-x-1">' + dots + '</span><span>' + p.name + '</span>' +
          '</button>'
        );
      }).join('');
    }

    const rowsHost = $('vis-director-rows');
    if (rowsHost) {
      const swatches = colors.map(function (c) {
        return '<span class="w-2.5 h-2.5 rounded-[3px] inline-block" style="background:' + c + '"></span>';
      }).join('');
      const rows = d ? [
        ['Palette', '<span class="inline-flex items-center gap-1.5"><span class="font-mono text-zinc-100">' + esc(palKey) + '</span><span class="inline-flex gap-1">' + swatches + '</span></span>'],
        ['Intensity', '<span class="font-mono text-zinc-100">' + esc(d.intensity ?? '—') + ' (' + intensityLabel(Number(d.intensity || 0)) + ')</span>'],
        ['Heads path', '<span class="font-mono text-zinc-100">' + esc(d.heads_path || d.path || '—') + '</span>'],
        ['Formation', '<span class="font-mono text-zinc-100">' + esc(d.heads_formation || d.formation || '—') + '</span>'],
        ['Aim', '<span class="font-mono text-zinc-100">' + esc(d.heads_aim || d.aim || '—') + '</span>'],
        ['Beam', '<span class="font-mono text-zinc-100">' + esc(d.heads_beam || d.beam || '—') + '</span>'],
        ['Gobo', '<span class="font-mono text-zinc-100">' + esc(d.gobo_style || d.gobo || '—') + '</span>'],
        ['Source', '<span class="font-mono text-[#7db0ff]">' + esc(d.source || state.directorId) + '</span>'],
      ] : [
        ['Palette', '<span class="inline-flex items-center gap-1.5"><span class="font-mono text-zinc-100">' + esc(palKey) + '</span><span class="inline-flex gap-1">' + swatches + '</span></span>'],
        ['Director', '<span class="font-mono text-[#7db0ff]">' + esc(state.directorId) + '</span>'],
        ['Status', '<span class="font-mono text-zinc-400">No active track</span>'],
      ];
      rowsHost.innerHTML = rows.map(function (r) {
        return '<div class="py-1.5 flex items-center justify-between"><span class="text-zinc-400">' + r[0] + '</span>' + r[1] + '</div>';
      }).join('');
    }

    const jsonEl = $('vis-model-json');
    if (jsonEl) {
      jsonEl.textContent = JSON.stringify(d || { status: 'standby', director: state.directorId, fixtures: state.fixtures.length }, null, 2);
    }

    const specHost = $('vis-spectrum-bars');
    if (specHost) {
      const bands = ['sub', 'bass', 'mid', 'high', 'air'];
      specHost.innerHTML = bands.map(function (lbl, i) {
        return (
          '<div class="flex flex-col items-center gap-1.5 h-full justify-end">' +
            '<div class="w-full h-16 rounded-lg bg-[#111114] border border-white/[0.07] p-0.5 flex items-end overflow-hidden">' +
              '<div id="vis-spec-fill-' + i + '" class="w-full rounded-[5px] transition-all duration-75" style="height:' + Math.round(state.spectrum[i] * 100) + '%;background:linear-gradient(to top,#34d399,#facc15,#fb923c)"></div>' +
            '</div>' +
            '<span class="text-[10px] font-mono text-zinc-400">' + lbl + '</span>' +
          '</div>'
        );
      }).join('');
    }
  }

  window.toggleModelPrompt = function () {
    state.showPromptJson = !state.showPromptJson;
    if ($('vis-model-json')) $('vis-model-json').classList.toggle('hidden', !state.showPromptJson);
    if ($('prompt-chevron')) $('prompt-chevron').textContent = state.showPromptJson ? '▾' : '▸';
  };

  function setPalette(key) {
    if (!PALETTES[key]) return;
    state.paletteKey = key;
    state.paletteOverride = key;
    wsSend({ cmd: 'palette', palette: key });
    renderVisualiserSidebar();
    updateSectionSummaries();
    showToast('Palette set to ' + key);
  }
  window.setPalette = setPalette;

  window.cyclePalette = function () {
    const keys = Object.keys(PALETTES).slice(0, 5);
    const idx = keys.indexOf(activePaletteKey());
    setPalette(keys[(idx + 1) % keys.length]);
  };

  function renderTimeline(trackId, legendId) {
    const track = $(trackId);
    const legend = $(legendId);
    if (!track) return;

    const plan = (state.show && Array.isArray(state.show.plan)) ? state.show.plan : [];
    const energy = (state.show && Array.isArray(state.show.energy)) ? state.show.energy : [];
    const dur = Math.max(1, state.duration || 1);

    const segsHtml = plan.map(function (seg) {
      const left = (seg.start / dur) * 100;
      const width = ((seg.end - seg.start) / dur) * 100;
      const meta = SECTION_META[seg.section] || SECTION_META.intro;
      return (
        '<div style="left:' + left + '%;width:' + width + '%;background:' + meta.bg + ';border-color:' + meta.color + '66" class="absolute top-0 bottom-0 border-r">' +
          '<span class="absolute top-1.5 left-1.5 text-[9px] font-mono uppercase text-white/80 truncate max-w-[90%]">' + esc(seg.section || '') + '</span>' +
        '</div>'
      );
    }).join('');

    let waveHtml = '';
    if (energy.length > 1) {
      const pts = energy.map(function (v, i) {
        const x = (i / (energy.length - 1)) * 1000;
        const y = 94 - v * 78;
        return x.toFixed(1) + ',' + y.toFixed(1);
      });
      waveHtml = '<svg class="pointer-events-none absolute inset-0 w-full h-full z-10" viewBox="0 0 1000 100" preserveAspectRatio="none"><polyline fill="none" stroke="rgba(255,255,255,0.62)" stroke-width="1.5" points="' + pts.join(' ') + '"/></svg>';
    }

    const pct = state.duration > 0 ? (state.playheadSec / state.duration) * 100 : 0;
    track.innerHTML = segsHtml + waveHtml + '<div id="' + trackId + '-needle" class="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-white shadow-[0_0_12px_#ffffff] z-20" style="left:' + pct + '%"></div>';

    if (legend) {
      const seen = new Set(plan.map(function (p) { return p.section; }));
      const keys = seen.size ? Array.from(seen) : ['intro', 'groove', 'buildup', 'drop', 'breakdown', 'outro'];
      legend.innerHTML = keys.map(function (k) {
        const m = SECTION_META[k] || SECTION_META.intro;
        return '<span class="inline-flex items-center gap-1.5"><span class="w-2 h-2 rounded-[3px]" style="background:' + m.color + '"></span>' + esc(k) + '</span>';
      }).join('');
    }
  }

  function seekTimeline(e) {
    if (!state.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const target = frac * state.duration;
    state.playheadSec = target;
    wsSend({ cmd: 'seek', t: target });
    updateTimecodeUI();
  }
  window.seekTimeline = seekTimeline;

  // ====================================================================
  // 8. FIXTURE SETUP, PATCH TABLE, DMX, DIRECTOR & SAFETY (REAL APIs)
  // ====================================================================
  function renderSetupAll() {
    populateAddModelSelect();
    renderSpatialRigPlot();
    renderUniverseBars();
    renderFixturesTable();
  }

  function populateAddModelSelect() {
    const sel = $('add-fixture-model');
    if (!sel || !state.library.length) return;
    const opts = state.library.slice(0, 250).map(function (lib) {
      const k = lib.key || lib.id;
      const mode0 = (lib.modes && lib.modes[0]) ? (' (' + lib.modes[0].channels + ' ch)') : '';
      const name = lib.model || (lib.brand ? lib.brand + ' ' + lib.name : k);
      return '<option value="' + esc(k) + '">' + esc(name + mode0) + '</option>';
    }).join('');
    if (sel.innerHTML !== opts) sel.innerHTML = opts;
  }

  function renderSpatialRigPlot() {
    const host = $('spatial-rig-plot');
    if (!host) return;
    const colliding = analyzeCollisions();
    let html =
      '<div class="absolute left-4 right-4 top-6 h-[2px] bg-white/15"></div>' +
      '<span class="absolute left-3 top-1.5 text-[9px] font-mono text-zinc-500">HANG / TRUSS</span>' +
      '<div class="absolute left-4 right-4 bottom-6 h-[2px] bg-amber-400/30"></div>' +
      '<span class="absolute left-3 bottom-1 text-[9px] font-mono text-zinc-500">FLOOR / STAND</span>' +
      '<div class="absolute top-0 bottom-0 left-1/2 border-l border-dashed border-white/10"></div>';

    state.fixtures.forEach(function (f) {
      const left = Math.max(4, Math.min(96, getFixturePos01(f) * 100));
      const isHang = f.mount === 'hang';
      const isCol = colliding.has(f.id);
      const isId = state.identifyingId === f.id;
      const col = isId ? '#ffffff' : isCol ? '#f43f5e' : getFixtureCategory(f).color;
      const posStyle = isHang ? 'top:24px;' : 'bottom:14px;';
      html += '<button type="button" onclick="identifyFixture(\'' + esc(f.id) + '\')" title="' + esc(f.id + ' (' + getFixtureModelName(f) + ')') + '" style="left:' + left + '%;' + posStyle + 'background:' + col + ';box-shadow:0 0 12px ' + col + '" class="absolute -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full border border-black/70 hover:scale-150 transition-transform z-10"></button>';
    });
    host.innerHTML = html;
  }

  function renderUniverseBars() {
    const host = $('universe-bars');
    const pill = $('dmx-collision-pill');
    if (!host) return;

    const colliding = analyzeCollisions();
    if (pill) {
      if (colliding.size > 0) {
        pill.textContent = colliding.size + ' Overlap(s)';
        pill.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-mono bg-rose-500/20 text-rose-300';
      } else {
        pill.textContent = 'Patch Clean';
        pill.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/15 text-emerald-400';
      }
    }

    const univs = Array.from(new Set(state.fixtures.map(function (f) { return Number(f.universe) || 1; })));
    if (!univs.length) univs.push(1);
    univs.sort(function (a, b) { return a - b; });

    host.innerHTML = univs.map(function (u) {
      const list = state.fixtures.filter(function (f) { return (Number(f.universe) || 1) === u; });
      const used = list.reduce(function (s, f) { return s + getFixtureChannels(f); }, 0);
      const pct = Math.min(100, Math.round((used / 512) * 100));
      const blocks = list.map(function (f) {
        const ch = Math.max(1, getFixtureChannels(f));
        const addr = Math.max(1, Number(f.address) || 1);
        const left = ((addr - 1) / 512) * 100;
        const width = Math.max(1, (ch / 512) * 100);
        const col = colliding.has(f.id) ? '#f43f5e' : getFixtureCategory(f).color;
        return '<div title="' + esc(f.id + ': ch ' + addr + '–' + (addr + ch - 1)) + '" style="left:' + left + '%;width:' + Math.min(100 - left, width) + '%;background:' + col + '" class="absolute top-0 bottom-0 border-r border-black/50 opacity-90"></div>';
      }).join('');
      return (
        '<div>' +
          '<div class="flex justify-between text-[11px] font-mono mb-1"><span class="text-zinc-300">Universe ' + u + '</span><span class="text-zinc-500">' + used + ' / 512 ch (' + pct + '%)</span></div>' +
          '<div class="relative h-3 rounded-full bg-[#101014] border border-white/[0.06] overflow-hidden">' + blocks + '</div>' +
        '</div>'
      );
    }).join('');
  }

  function renderFixturesTable() {
    const tbody = $('fixtures-table-body');
    if (!tbody) return;

    const uSel = $('setup-univ-filter');
    if (uSel) {
      const univs = Array.from(new Set(state.fixtures.map(function (f) { return Number(f.universe) || 1; }))).sort(function (a, b) { return a - b; });
      const prev = uSel.value || 'all';
      const opts = ['<option value="all">All Universes</option>'].concat(univs.map(function (u) { return '<option value="' + u + '">Universe ' + u + '</option>'; })).join('');
      if (uSel.innerHTML !== opts) {
        uSel.innerHTML = opts;
        uSel.value = (prev === 'all' || univs.indexOf(Number(prev)) !== -1) ? prev : 'all';
      }
    }

    const q = ($('setup-search') ? $('setup-search').value : '').trim().toLowerCase();
    const uFilter = uSel ? uSel.value : 'all';
    const colliding = analyzeCollisions();

    const rows = [];
    state.fixtures.forEach(function (f, idx) {
      const u = Number(f.universe) || 1;
      if (uFilter !== 'all' && String(u) !== uFilter) return;
      const modelName = getFixtureModelName(f);
      if (q && f.id.toLowerCase().indexOf(q) === -1 && modelName.toLowerCase().indexOf(q) === -1 && String(f.address || '').indexOf(q) === -1) return;

      const def = getDefn(f.fixture);
      const ch = getFixtureChannels(f);
      const addr = Number(f.address) || 1;
      const endCh = addr + Math.max(1, ch) - 1;
      const isCol = colliding.has(f.id);
      const isId = state.identifyingId === f.id;
      const cat = getFixtureCategory(f);
      const posPct = Math.round(getFixturePos01(f) * 100);

      const modeOpts = (def && Array.isArray(def.modes) ? def.modes : [{ name: f.mode || 'default', channels: ch }]).map(function (m) {
        return '<option value="' + esc(m.name) + '"' + (m.name === f.mode ? ' selected' : '') + '>' + esc(m.name + ' (' + m.channels + ' ch)') + '</option>';
      }).join('');

      rows.push(
        '<tr class="' + (isId ? 'bg-amber-400/10' : isCol ? 'bg-rose-500/[0.07]' : 'hover:bg-white/[0.02]') + ' transition-colors">' +
          '<td class="py-2.5 px-2"><input type="text" value="' + esc(f.id) + '" onchange="updateFixtureField(' + idx + ',\'id\',this.value)" class="w-full h-8 px-2.5 rounded-lg bg-[#111114] border border-white/[0.08] font-mono text-xs text-white focus:outline-none focus:border-[#6ca0ff]"/></td>' +
          '<td class="py-2.5 px-2"><div class="flex items-center gap-2"><span class="w-2 h-2 rounded-full shrink-0" style="background:' + cat.color + '"></span><span class="text-zinc-200 truncate max-w-[190px]" title="' + esc(modelName) + '">' + esc(modelName) + '</span></div></td>' +
          '<td class="py-2.5 px-2"><select onchange="updateFixtureField(' + idx + ',\'mode\',this.value)" class="studio-select w-full h-8 px-2 text-xs">' + modeOpts + '</select></td>' +
          '<td class="py-2.5 px-2"><input type="number" min="1" max="16" value="' + u + '" onchange="updateFixtureField(' + idx + ',\'universe\',Math.max(1,Number(this.value)||1))" class="w-full h-8 px-2 rounded-lg bg-[#111114] border border-white/[0.08] font-mono text-xs text-center text-white"/></td>' +
          '<td class="py-2.5 px-2"><input type="number" min="1" max="512" value="' + addr + '" onchange="updateFixtureField(' + idx + ',\'address\',Math.max(1,Math.min(512,Number(this.value)||1)))" class="w-full h-8 px-2 rounded-lg bg-[#111114] border ' + (isCol ? 'border-rose-500/70 text-rose-200' : 'border-white/[0.08] text-white') + ' font-mono text-xs text-center"/></td>' +
          '<td class="py-2.5 px-2 font-mono text-[11px] ' + (isCol ? 'text-rose-400 font-semibold' : 'text-zinc-400') + '">' + addr + '–' + endCh + '</td>' +
          '<td class="py-2.5 px-2">' +
            '<div class="inline-flex p-0.5 rounded-lg bg-[#111114] border border-white/[0.07]">' +
              '<button type="button" onclick="updateFixtureField(' + idx + ',\'mount\',\'hang\')" class="px-2 py-1 rounded-md text-[10px] font-mono ' + (f.mount === 'hang' ? 'bg-[#6ca0ff]/25 text-[#8eb9ff]' : 'text-zinc-500') + '">hang</button>' +
              '<button type="button" onclick="updateFixtureField(' + idx + ',\'mount\',\'floor\')" class="px-2 py-1 rounded-md text-[10px] font-mono ' + (f.mount !== 'hang' ? 'bg-amber-400/20 text-amber-300' : 'text-zinc-500') + '">floor</button>' +
            '</div>' +
          '</td>' +
          '<td class="py-2.5 px-2"><div class="flex items-center gap-2"><input type="range" min="0" max="100" value="' + posPct + '" oninput="updateFixturePos(' + idx + ',this.value)" class="studio-range"/><span class="font-mono text-[10px] text-zinc-500 w-7 text-right">' + posPct + '%</span></div></td>' +
          '<td class="py-2.5 px-2 text-right">' +
            '<div class="inline-flex items-center gap-1.5">' +
              '<button type="button" onclick="identifyFixture(\'' + esc(f.id) + '\')" class="h-7 px-2.5 rounded-full text-[11px] font-medium ' + (isId ? 'bg-amber-400 text-black font-semibold' : 'bg-white/[0.06] hover:bg-white/[0.14] text-zinc-200') + ' transition-colors">Identify</button>' +
              '<button type="button" onclick="removeFixture(' + idx + ')" class="h-7 px-2.5 rounded-full bg-white/[0.04] hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 text-[11px] transition-colors">Del</button>' +
            '</div>' +
          '</td>' +
        '</tr>'
      );
    });

    tbody.innerHTML = rows.length
      ? rows.join('')
      : '<tr><td colspan="9" class="py-8 text-center font-mono text-zinc-500">No fixtures match your filter.</td></tr>';
  }
  window.renderFixturesTable = renderFixturesTable;

  window.updateFixtureField = function (idx, field, val) {
    if (!state.fixtures[idx]) return;
    state.fixtures[idx][field] = val;
    markDirty();
    sync3DFixtures();
    renderSetupAll();
    renderOverviewAll();
  };

  window.updateFixturePos = function (idx, pctVal) {
    if (!state.fixtures[idx]) return;
    state.fixtures[idx].x = Number((Number(pctVal) / 100).toFixed(4));
    markDirty();
    sync3DFixtures();
    renderSpatialRigPlot();
  };

  window.removeFixture = function (idx) {
    const removed = state.fixtures.splice(idx, 1)[0];
    markDirty();
    sync3DFixtures();
    renderSetupAll();
    renderOverviewAll();
    if (removed) showToast('Removed fixture "' + removed.id + '"');
  };

  window.addNewFixtures = async function () {
    const key = $('add-fixture-model') ? $('add-fixture-model').value : '';
    const qty = Math.max(1, Math.min(24, Number($('add-fixture-qty') ? $('add-fixture-qty').value : 1) || 1));
    const def = getDefn(key);
    if (!def) return;
    const mode = (def.modes && def.modes[0]) ? def.modes[0].name : 'default';
    const ch = (def.modes && def.modes[0]) ? def.modes[0].channels : 1;

    let maxU = 1, maxEnd = 0;
    state.fixtures.forEach(function (f) {
      const u = Number(f.universe) || 1;
      const end = (Number(f.address) || 1) + getFixtureChannels(f) - 1;
      if (u > maxU) { maxU = u; maxEnd = end; }
      else if (u === maxU) maxEnd = Math.max(maxEnd, end);
    });
    let curU = maxU, curAddr = maxEnd + 1;
    const prefix = (def.kind || 'fx').toLowerCase().replace(/[^a-z0-9]/g, '');

    for (let i = 0; i < qty; i++) {
      if (curAddr + ch - 1 > 512) { curU++; curAddr = 1; }
      let num = state.fixtures.length + 1;
      let id = prefix + num;
      while (state.fixtures.some(function (x) { return x.id === id; })) { num++; id = prefix + num; }
      state.fixtures.push({
        id: id,
        fixture: key,
        mode: mode,
        universe: curU,
        address: curAddr,
        mount: (def.kind === 'par' || def.kind === 'bar') ? 'floor' : 'hang',
        x: Number(((i + 1) / (qty + 1)).toFixed(4)),
      });
      curAddr += ch;
    }
    markDirty();
    sync3DFixtures();
    renderSetupAll();
    renderOverviewAll();
    showToast('Added ' + qty + ' × ' + (def.model || key) + ' (click Save rig to persist)', 'success');
  };

  window.autoAddressAndLayout = async function () {
    if (!state.fixtures.length) return;
    try {
      const res = await apiPost('/api/autopatch', { fixtures: state.fixtures, addresses: true });
      if (Array.isArray(res.fixtures)) {
        state.fixtures = res.fixtures;
        if (state.rigDoc) state.rigDoc.fixtures = state.fixtures;
        markDirty();
        sync3DFixtures();
        renderSetupAll();
        renderOverviewAll();
        showToast('Auto-addressed & laid out ' + state.fixtures.length + ' fixtures', 'success');
      }
    } catch (err) {
      showToast('Auto-patch failed: ' + err.message, 'error');
    }
  };

  window.autoMountCurrent = async function () {
    try {
      const res = await apiPost('/api/automount', { all: true });
      if (res.rig) {
        applyRigDoc(res.rig);
        sync3DFixtures();
        renderAll();
      }
      showToast('Auto-mounted fixtures onto ' + (state.activeRig || 'rig'), 'success');
    } catch (err) {
      showToast('Auto-mount failed: ' + err.message, 'error');
    }
  };

  async function identifyFixture(id) {
    state.identifyingId = id;
    if ($('vis-identify-pill')) {
      $('vis-identify-pill').textContent = 'IDENTIFYING ' + id.toUpperCase();
      $('vis-identify-pill').classList.remove('hidden');
    }
    renderRigMatrix();
    renderOverviewFixturesCard();
    renderSpatialRigPlot();
    renderFixturesTable();
    showToast('Identifying ' + id + ' — white output (2.0s)', 'amber');

    // Call real backend identify API
    if (state.rigDoc) {
      apiPost('/api/identify', { fixture: id, rig: state.rigDoc }).catch(function (err) {
        console.warn('Identify API:', err.message);
      });
    }

    if (identifyTimeout) clearTimeout(identifyTimeout);
    identifyTimeout = setTimeout(function () {
      state.identifyingId = null;
      if ($('vis-identify-pill')) $('vis-identify-pill').classList.add('hidden');
      renderRigMatrix();
      renderOverviewFixturesCard();
      renderSpatialRigPlot();
      renderFixturesTable();
    }, 2000);
  }
  window.identifyFixture = identifyFixture;

  async function saveRig() {
    if (!state.rigDoc) return;
    const payload = Object.assign({}, state.rigDoc, {
      fixtures: state.fixtures,
      director: state.directorId,
      stage: Object.assign({}, state.rigDoc.stage || {}, {
        width_m: state.stageWidth,
        ceiling_m: state.ceiling,
        room_depth_m: state.roomDepth,
        outdoor: state.outdoor,
      }),
      artnet: Object.assign({}, state.rigDoc.artnet || {}, {
        ip: state.dmxIp,
        port: Number($('dmx-port-input') ? $('dmx-port-input').value : state.dmxPort) || 6454,
        fps: Number($('dmx-fps-input') ? $('dmx-fps-input').value : state.dmxFps) || 40,
      }),
      safety: Object.assign({}, state.rigDoc.safety || {}, {
        limit_flashes: state.limit4Hz,
        max_flash_hz: state.limit4Hz ? 4 : undefined,
        strobe_free: state.strobeFree,
      }),
    });
    if (state.dmxProtocol === 'sacn') payload.output = { type: 'sacn' };
    else if (state.dmxProtocol === 'usb') {
      payload.output = {
        type: 'usb',
        port: ($('dmx-usb-select') && $('dmx-usb-select').value) || null,
        universe: Number($('dmx-usb-univ') ? $('dmx-usb-univ').value : 1) || 1,
      };
    } else {
      payload.output = { type: 'artnet' };
    }

    try {
      const res = await apiPost('/api/rig', payload);
      if (res.saved) {
        const fresh = await apiGet('/api/rig');
        applyRigDoc(fresh);
        renderAll();
        sync3DFixtures();
        const warn = (res.warnings && res.warnings.length) ? (' (' + res.warnings.length + ' warning(s))') : '';
        showToast('Saved "' + (state.activeSet || 'rig') + '"' + warn, 'success');
      } else {
        showToast('Not saved: ' + ((res.problems || []).join('; ') || 'validation error'), 'error');
      }
    } catch (err) {
      showToast('Save failed: ' + err.message, 'error');
    }
  }
  window.saveRig = saveRig;

  window.discardChanges = function () {
    if (!state.savedRigSnapshot) return;
    applyRigDoc(JSON.parse(state.savedRigSnapshot));
    renderAll();
    sync3DFixtures();
    showToast('Reverted unsaved changes');
  };

  window.switchActiveSet = async function (name) {
    try {
      const res = await apiPost('/api/sets', { active: name });
      state.sets = res.sets || state.sets;
      state.activeSet = (res.active && res.active.set) || name;
      const rig = await apiGet('/api/rig');
      applyRigDoc(rig);
      renderAll();
      sync3DFixtures();
      showToast('Switched to set "' + name + '"', 'success');
    } catch (err) {
      showToast('Set switch failed: ' + err.message, 'error');
    }
  };

  window.selectRigById = async function (name) {
    try {
      const res = await apiPost('/api/rigs', { active: name });
      state.rigs = res.rigs || state.rigs;
      state.activeRig = (res.active && res.active.rig) || name;
      const rig = await apiGet('/api/rig');
      applyRigDoc(rig);
      populateSetAndRigSelectors();
      renderAll();
      sync3DFixtures();
      showToast('Switched to rig "' + name + '"', 'success');
    } catch (err) {
      showToast('Rig switch failed: ' + err.message, 'error');
    }
  };

  window.cycleRigPreset = function (dir) {
    if (!state.rigs.length) return;
    const names = state.rigs.map(function (r) { return typeof r === 'string' ? r : r.name; });
    const idx = Math.max(0, names.indexOf(state.activeRig));
    const next = names[(idx + dir + names.length) % names.length];
    window.selectRigById(next);
  };

  function renderDirectorCards() {
    const host = $('director-cards');
    if (!host) return;
    const list = state.directors.length
      ? state.directors
      : [{ value: 'rules', label: 'Rules (no AI)', available: true, note: 'instant, offline' }];
    host.innerHTML = list.map(function (m) {
      const active = state.directorId === m.value;
      return (
        '<button type="button" onclick="selectDirector(\'' + esc(m.value) + '\')" class="w-full text-left p-4 rounded-2xl border transition-all ' +
          (active ? 'bg-[#6ca0ff]/12 border-[#6ca0ff]/55' : 'bg-[#111114] border-white/[0.06] hover:border-white/[0.15]') +
        '">' +
          '<div class="flex items-center justify-between gap-2">' +
            '<span class="text-sm font-medium text-white">' + esc(m.label) + '</span>' +
            '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono ' + (m.available ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-300') + '">' + (m.available ? 'Available' : 'Unavailable') + '</span>' +
          '</div>' +
          '<p class="text-xs text-zinc-400 mt-1.5 leading-relaxed">' + esc(m.note || '') + '</p>' +
        '</button>'
      );
    }).join('');
  }

  window.selectDirector = async function (id) {
    try {
      await apiPost('/api/director', { director: id });
      state.directorId = id;
      if (state.rigDoc) state.rigDoc.director = id;
      renderDirectorCards();
      updateSectionSummaries();
      renderVisualiserSidebar();
      showToast('AI Director switched to ' + id, 'success');
    } catch (err) {
      showToast('Could not switch director: ' + err.message, 'error');
    }
  };

  function setDmxProtocol(proto, quiet) {
    state.dmxProtocol = proto;
    document.querySelectorAll('.proto-btn').forEach(function (btn) {
      const active = btn.getAttribute('data-proto') === proto;
      btn.className = active
        ? 'proto-btn px-3 py-1 rounded-full text-xs bg-white text-black font-medium'
        : 'proto-btn px-3 py-1 rounded-full text-xs text-zinc-400 hover:text-white';
    });
    if ($('dmx-net-fields')) $('dmx-net-fields').classList.toggle('hidden', proto === 'usb');
    if ($('dmx-usb-fields')) $('dmx-usb-fields').classList.toggle('hidden', proto !== 'usb');
    updateDmxMeta();
    if (!quiet) markDirty();
  }
  window.setDmxProtocol = setDmxProtocol;

  function updateDmxMeta() {
    state.dmxIp = $('dmx-ip-input') ? $('dmx-ip-input').value : state.dmxIp;
    const headerDmx = $('header-dmx-ip');
    if (headerDmx) {
      headerDmx.textContent = state.dmxProtocol === 'usb'
        ? 'USB-DMX'
        : (state.dmxProtocol === 'sacn' ? 'sACN' : 'Art-Net') + ' · ' + state.dmxIp;
    }
  }
  window.updateDmxMeta = updateDmxMeta;

  window.scanDmxNodes = async function () {
    const list = $('discovered-nodes-list');
    showToast('Scanning network for Art-Net nodes…');
    try {
      const res = await apiPost('/api/discover', {});
      const nodes = Array.isArray(res) ? res : (res.nodes || []);
      if (!list) return;
      if (!nodes.length) {
        list.innerHTML = '<span class="text-xs text-zinc-500">No Art-Net nodes answered on the local network.</span>';
      } else {
        list.innerHTML = nodes.map(function (n) {
          const ip = n.ip || n.address || '';
          const name = n.name || n.short_name || ip;
          return '<button type="button" onclick="pickDmxNode(\'' + esc(ip) + '\',\'' + esc(name) + '\')" class="px-3 py-1.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-mono text-emerald-300 transition-colors">' + esc(name + ' · ' + ip) + '</button>';
        }).join('');
      }
      list.classList.remove('hidden');
      showToast('Found ' + nodes.length + ' node(s)', nodes.length ? 'success' : 'amber');
    } catch (err) {
      showToast('Discovery failed: ' + err.message, 'error');
    }
  };

  window.pickDmxNode = function (ip, name) {
    if ($('dmx-ip-input')) $('dmx-ip-input').value = ip;
    updateDmxMeta();
    markDirty();
    showToast('Selected DMX node ' + name + ' (' + ip + ')', 'success');
  };

  // ====================================================================
  // 9. SAFETY, TRANSPORT & AI COMMAND BAR
  // ====================================================================
  window.toggleOutdoor = function (checked) {
    state.outdoor = checked;
    if ($('stage-c-input')) {
      $('stage-c-input').disabled = checked;
      $('stage-c-input').classList.toggle('opacity-40', checked);
    }
    markDirty();
  };

  window.setMasterBrightness = function (val) {
    state.masterBrightness = Number(val);
    if ($('master-bright-label')) $('master-bright-label').textContent = val + '%';
    wsSend({ cmd: 'master', value: state.masterBrightness / 100 });
  };

  function syncLimiterUI() {
    if ($('limiter-slider')) $('limiter-slider').value = state.brightnessLimiter;
    if ($('limiter-label')) $('limiter-label').textContent = state.brightnessLimiter + '%';
    const badge = $('header-limiter-badge');
    if (badge) {
      badge.classList.toggle('hidden', state.brightnessLimiter >= 100);
      if ($('header-limiter-pct')) $('header-limiter-pct').textContent = state.brightnessLimiter + '%';
    }
  }

  window.setBrightnessLimiter = function (val) {
    state.brightnessLimiter = Number(val);
    syncLimiterUI();
    clearTimeout(limiterDebounce);
    limiterDebounce = setTimeout(function () {
      apiPost('/api/limiter', { level: Math.max(0.05, Math.min(1, state.brightnessLimiter / 100)) }).catch(function (err) {
        showToast('Limiter error: ' + err.message, 'error');
      });
    }, 80);
  };

  window.toggle4Hz = function (checked) {
    state.limit4Hz = checked;
    if (checked) {
      state.strobeFree = false;
      if ($('safety-strobe-free')) $('safety-strobe-free').checked = false;
    }
    markDirty();
    showToast(checked ? 'Flash limit set to 4 Hz (save rig to apply)' : '4 Hz cap disabled');
  };

  window.toggleStrobeFree = function (checked) {
    state.strobeFree = checked;
    if (checked) {
      state.limit4Hz = false;
      if ($('safety-4hz')) $('safety-4hz').checked = false;
    }
    markDirty();
    showToast(checked ? 'Strobe-free mode enabled (save rig to apply)' : 'Strobe-free disabled');
  };

  function syncPlayButtonUI() {
    const icon = $('header-play-icon');
    if (icon) {
      icon.innerHTML = state.isPlaying
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
    }
    const st = $('vis-status-text');
    if (st && !state.blackout && state.wsConnected) {
      st.textContent = state.isPlaying ? 'LIVE 3D WEBGL' : 'PAUSED';
    }
  }

  window.togglePlay = function () {
    state.isPlaying = !state.isPlaying;
    syncPlayButtonUI();
    const sent = wsSend({ cmd: state.isPlaying ? 'play' : 'pause' });
    showToast(sent ? (state.isPlaying ? 'Playback resumed' : 'Playback paused') : 'No live player connected', sent ? undefined : 'amber');
  };

  function syncBlackoutUI() {
    if ($('rail-blackout-btn')) $('rail-blackout-btn').style.color = state.blackout ? '#f43f5e' : '';
    const visBtn = $('vis-blackout-btn');
    if (visBtn) {
      visBtn.textContent = state.blackout ? 'BLACKOUT ON' : 'BLACKOUT';
      visBtn.classList.toggle('bg-rose-500/25', state.blackout);
      visBtn.classList.toggle('text-rose-200', state.blackout);
    }
    if ($('vis-blackout-overlay')) $('vis-blackout-overlay').classList.toggle('hidden', !state.blackout);
    const st = $('vis-status-text');
    if (st) st.textContent = state.blackout ? 'BLACKOUT' : (state.wsConnected ? (state.isPlaying ? 'LIVE 3D WEBGL' : 'PAUSED') : 'STANDBY');
  }

  window.toggleBlackout = function () {
    state.blackout = !state.blackout;
    syncBlackoutUI();
    wsSend({ cmd: 'blackout', on: state.blackout });
    showToast(state.blackout ? 'BLACKOUT engaged — all DMX channels zeroed' : 'Blackout released', state.blackout ? 'amber' : 'success');
  };

  window.handleAiPrompt = function (e) {
    e.preventDefault();
    const input = $('ai-prompt-input');
    if (!input) return;
    const q = input.value.trim().toLowerCase();
    if (!q) return;
    input.value = '';

    if (q.indexOf('cyber') !== -1) setPalette('cyber');
    else if (q.indexOf('inferno') !== -1 || q.indexOf('fire') !== -1) setPalette('inferno');
    else if (q.indexOf('arctic') !== -1 || q.indexOf('ice') !== -1) setPalette('arctic');
    else if (q.indexOf('emerald') !== -1 || q.indexOf('green') !== -1) setPalette('emerald');
    else if (q.indexOf('sunset') !== -1) setPalette('sunset');
    else if (q.indexOf('auto') !== -1 && (q.indexOf('reset') !== -1 || q.indexOf('clear') !== -1)) {
      state.paletteOverride = null;
      wsSend({ cmd: 'palette', palette: null });
      renderVisualiserSidebar();
      showToast('Returned palette control to AI director');
    } else if (q.indexOf('blackout') !== -1) window.toggleBlackout();
    else if (q.indexOf('pause') !== -1 || q.indexOf('play') !== -1) window.togglePlay();
    else if (q.indexOf('patch') !== -1 || q.indexOf('address') !== -1) window.autoAddressAndLayout();
    else if (q.indexOf('mount') !== -1) window.autoMountCurrent();
    else if (q.indexOf('aerial') !== -1) { switchView('visualiser'); setCameraPreset('aerial'); }
    else if (q.indexOf('crowd') !== -1) { switchView('visualiser'); setCameraPreset('crowd'); }
    else if (q.indexOf('foh') !== -1) { switchView('visualiser'); setCameraPreset('foh'); }
    else if (q.indexOf('stage') !== -1 || q.indexOf('3d') !== -1) setOverviewMode('stage');
    else showToast('Try: cyber, sunset, blackout, aerial, patch, or pause', 'amber');
  };

  window.handleGlobalSearch = function (query) {
    const box = $('search-results');
    if (!box) return;
    const q = query.trim().toLowerCase();
    if (!q) { box.classList.add('hidden'); return; }
    const matches = state.fixtures.filter(function (f) {
      return f.id.toLowerCase().indexOf(q) !== -1 || getFixtureModelName(f).toLowerCase().indexOf(q) !== -1;
    }).slice(0, 6);

    box.innerHTML = matches.length
      ? matches.map(function (f) {
          return '<button type="button" onclick="identifyFixture(\'' + esc(f.id) + '\'); document.getElementById(\'search-results\').classList.add(\'hidden\');" class="w-full px-3 py-2 rounded-xl hover:bg-white/[0.06] flex items-center justify-between text-xs text-left transition-colors"><span class="font-mono text-white">' + esc(f.id) + '</span><span class="text-zinc-400 truncate max-w-[130px]">' + esc(getFixtureModelName(f)) + '</span></button>';
        }).join('')
      : '<div class="px-3 py-2 text-xs text-zinc-500">No fixtures found</div>';
    box.classList.remove('hidden');
  };

  window.openSetModal = function (type) {
    const modal = $('custom-modal');
    if (!modal) return;
    $('modal-title').textContent = type === 'new-set' ? 'Create New Empty Set' : 'Copy Current Set';
    $('modal-body').innerHTML =
      '<label class="text-[11px] font-mono text-zinc-400">Set Name</label>' +
      '<input id="modal-name-input" type="text" value="' + esc(type === 'new-set' ? 'custom-set' : (state.activeSet || 'set') + '-copy') + '" class="w-full h-10 px-3.5 rounded-xl bg-[#111114] border border-white/[0.12] text-sm text-white focus:outline-none focus:border-[#6ca0ff]"/>';
    $('modal-confirm-btn').onclick = async function () {
      const val = ($('modal-name-input').value || '').trim();
      if (!val) return;
      try {
        const body = type === 'new-set' ? { name: val } : { name: val, copy: state.activeSet };
        const res = await apiPost('/api/sets', body);
        state.sets = res.sets || state.sets;
        state.activeSet = (res.active && res.active.set) || val;
        populateSetAndRigSelectors();
        applyRigDoc(await apiGet('/api/rig'));
        renderAll();
        sync3DFixtures();
        closeModal();
        showToast('Created set "' + val + '"', 'success');
      } catch (err) {
        showToast('Failed to create set: ' + err.message, 'error');
      }
    };
    modal.classList.remove('hidden');
  };

  function closeModal() {
    if ($('custom-modal')) $('custom-modal').classList.add('hidden');
  }
  window.closeModal = closeModal;

  // ====================================================================
  // 10. TIMECODE SYNC & ANIMATION LOOP
  // ====================================================================
  function updateTimecodeUI() {
    const str = formatTime(state.playheadSec) + ' / ' + formatTime(state.duration);
    if ($('header-timecode')) $('header-timecode').textContent = str;
    if ($('ov-timeline-time')) $('ov-timeline-time').textContent = str;
    if ($('vis-timeline-time')) $('vis-timeline-time').textContent = str;
    const pct = state.duration > 0 ? Math.max(0, Math.min(100, (state.playheadSec / state.duration) * 100)) : 0;
    if ($('ov-timeline-track-needle')) $('ov-timeline-track-needle').style.left = pct + '%';
    if ($('vis-timeline-track-needle')) $('vis-timeline-track-needle').style.left = pct + '%';
  }

  let animTime = 0, lastTs = 0, frameCount = 0, fpsAccum = 0;

  function mainAnimationLoop(now) {
    if (!lastTs) lastTs = now;
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    animTime += dt;

    frameCount++;
    fpsAccum += dt;
    if (fpsAccum >= 0.7) {
      if ($('vis-fps-badge')) $('vis-fps-badge').textContent = Math.round(frameCount / fpsAccum) + ' FPS';
      frameCount = 0;
      fpsAccum = 0;
    }

    for (let i = 0; i < 5; i++) {
      const pct = Math.max(6, Math.round(state.spectrum[i] * 100)) + '%';
      if ($('vis-spec-fill-' + i)) $('vis-spec-fill-' + i).style.height = pct;
      if ($('ov-spec-fill-' + i)) $('ov-spec-fill-' + i).style.height = pct;
    }

    if (state.view === 'visualiser' || (state.view === 'overview' && state.overviewMode === 'stage')) {
      update3DStageFrame(animTime, dt);
    }

    requestAnimationFrame(mainAnimationLoop);
  }

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.stageExpanded) toggleStageFullscreen();
    if (e.code === 'Space' && !isTypingTarget(e.target)) {
      if (state.view === 'visualiser' || (state.view === 'overview' && state.overviewMode === 'stage')) {
        e.preventDefault();
        if (!state.spaceHeld) {
          state.spaceHeld = true;
          syncMoveCursorUI();
        }
      }
    }
  });

  document.addEventListener('keyup', function (e) {
    if (e.code === 'Space' && state.spaceHeld) {
      state.spaceHeld = false;
      syncMoveCursorUI();
    }
  });

  window.addEventListener('blur', function () {
    if (state.spaceHeld) {
      state.spaceHeld = false;
      syncMoveCursorUI();
    }
  });

  document.addEventListener('click', function (e) {
    const search = $('global-search');
    const box = $('search-results');
    if (box && search && !box.contains(e.target) && e.target !== search) box.classList.add('hidden');
  });

  window.addEventListener('resize', resize3DStage);

  window.addEventListener('DOMContentLoaded', function () {
    init3DStage();
    renderAll();
    loadBackendData();
    connectWebSocket();
    requestAnimationFrame(mainAnimationLoop);
  });
})();
