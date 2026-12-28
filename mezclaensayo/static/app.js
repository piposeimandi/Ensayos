(() => {
  "use strict";

  // ---------- constants ----------

  const STEMS = [
    { key: "drums", label: "Batería", color: "#ff9f43" },
    { key: "bass", label: "Bajo", color: "#7c9cff" },
    { key: "other", label: "Guitarras/otros", color: "#3ddc97" },
    { key: "vocals", label: "Voces", color: "#ff7eb6" },
  ];
  const STEM_KEYS = STEMS.map((s) => s.key);
  const STEM_BY_KEY = Object.fromEntries(STEMS.map((s) => [s.key, s]));
  const GAIN_MIN = -24;
  const GAIN_MAX = 12;
  const FADER_MIN = -24;
  const FADER_MAX = 12;
  const MASTER_GAIN_MIN = -12;
  const MASTER_GAIN_MAX = 12;

  // ---------- effects model ----------

  function defaultEq() {
    return {
      enabled: false,
      hp: 20,
      low: { freq: 100, gain: 0 },
      mid1: { freq: 500, gain: 0, q: 1 },
      mid2: { freq: 2500, gain: 0, q: 1 },
      high: { freq: 8000, gain: 0 },
    };
  }

  function defaultComp() {
    return {
      enabled: false,
      threshold: -18,
      ratio: 3,
      attack: 10,
      release: 120,
      knee: 6,
      makeup: 0,
    };
  }

  function defaultDelay() {
    return { enabled: false, time: 320, feedback: 0.35, mix: 0.25, pingpong: true };
  }

  function defaultReverb() {
    return { enabled: false, size: 1.8, predelay: 20, damping: 0.5, mix: 0.22, width: 1 };
  }

  function defaultStemFx() {
    return { eq: defaultEq(), comp: defaultComp(), delay: defaultDelay(), reverb: defaultReverb() };
  }

  function defaultMasterFx() {
    const comp = defaultComp();
    comp.threshold = -14;
    comp.ratio = 2;
    comp.attack = 30;
    comp.release = 200;
    comp.makeup = 0;
    return { eq: defaultEq(), comp, gain: 0 };
  }

  function defaultEffects() {
    return {
      stems: Object.fromEntries(STEM_KEYS.map((k) => [k, defaultStemFx()])),
      master: defaultMasterFx(),
    };
  }

  function moduleDefaults(kind, module) {
    if (module === "eq") return defaultEq();
    if (module === "comp") return kind === "master" ? defaultMasterFx().comp : defaultComp();
    if (module === "delay") return defaultDelay();
    if (module === "reverb") return defaultReverb();
    if (module === "out") return { gain: 0 };
    return {};
  }

  const MODULE_FIELDS = {
    eq: [
      { path: "hp", k: "HP", label: "Filtro pasa-altos", min: 20, max: 400, step: 1, unit: "hz" },
      { path: "low.freq", k: "FREC", label: "Graves · frecuencia", min: 30, max: 400, step: 5, unit: "hz" },
      { path: "low.gain", k: "GAN", label: "Graves · ganancia", min: -15, max: 15, step: 0.5, unit: "db" },
      { path: "mid1.freq", k: "FREC", label: "Medios 1 · frecuencia", min: 150, max: 2000, step: 10, unit: "hz" },
      { path: "mid1.gain", k: "GAN", label: "Medios 1 · ganancia", min: -15, max: 15, step: 0.5, unit: "db" },
      { path: "mid1.q", k: "Q", label: "Medios 1 · ancho (Q)", min: 0.4, max: 4, step: 0.05, unit: "q" },
      { path: "mid2.freq", k: "FREC", label: "Medios 2 · frecuencia", min: 800, max: 8000, step: 50, unit: "hz" },
      { path: "mid2.gain", k: "GAN", label: "Medios 2 · ganancia", min: -15, max: 15, step: 0.5, unit: "db" },
      { path: "mid2.q", k: "Q", label: "Medios 2 · ancho (Q)", min: 0.4, max: 4, step: 0.05, unit: "q" },
      { path: "high.freq", k: "FREC", label: "Agudos · frecuencia", min: 3000, max: 16000, step: 250, unit: "hz" },
      { path: "high.gain", k: "GAN", label: "Agudos · ganancia", min: -15, max: 15, step: 0.5, unit: "db" },
    ],
    comp: [
      { path: "threshold", k: "UMBRAL", label: "Umbral", min: -60, max: 0, step: 0.5, unit: "db" },
      { path: "ratio", k: "RATIO", label: "Relación", min: 1, max: 20, step: 0.1, unit: "ratio" },
      { path: "attack", k: "ATAQUE", label: "Ataque", min: 0.1, max: 100, step: 0.1, unit: "ms" },
      { path: "release", k: "RELEASE", label: "Liberación", min: 20, max: 1000, step: 10, unit: "ms" },
      { path: "knee", k: "KNEE", label: "Rodilla (knee)", min: 1, max: 8, step: 0.5, unit: "db" },
      { path: "makeup", k: "EXTRA", label: "Compensación extra", min: 0, max: 24, step: 0.5, unit: "db+" },
    ],
    delay: [
      { path: "time", k: "TIEMPO", label: "Tiempo entre ecos", min: 60, max: 1000, step: 5, unit: "ms" },
      { path: "feedback", k: "RETRO", label: "Repeticiones (feedback)", min: 0, max: 0.8, step: 0.01, unit: "pct" },
      { path: "mix", k: "MIX", label: "Efecto / seco", min: 0, max: 1, step: 0.01, unit: "pct" },
    ],
    reverb: [
      { path: "size", k: "COLA", label: "Tamaño (cola)", min: 0.2, max: 5, step: 0.1, unit: "s" },
      { path: "predelay", k: "PRE", label: "Pre-delay", min: 0, max: 120, step: 1, unit: "ms" },
      { path: "damping", k: "AMORT", label: "Oscurecimiento", min: 0, max: 1, step: 0.01, unit: "pct" },
      { path: "mix", k: "MIX", label: "Efecto / seco", min: 0, max: 1, step: 0.01, unit: "pct" },
      { path: "width", k: "ANCHO", label: "Ancho estéreo", min: 0, max: 1, step: 0.01, unit: "pct" },
    ],
    out: [
      { path: "gain", k: "GANANCIA", label: "Ganancia general del master", min: -12, max: 12, step: 0.5, unit: "db" },
    ],
  };

  const FX_LAYOUT = {
    eq: [
      { title: "Pasa-altos", fields: ["hp"] },
      { title: "Graves", fields: ["low.freq", "low.gain"] },
      { title: "Medios 1", fields: ["mid1.freq", "mid1.gain", "mid1.q"] },
      { title: "Medios 2", fields: ["mid2.freq", "mid2.gain", "mid2.q"] },
      { title: "Agudos", fields: ["high.freq", "high.gain"] },
    ],
    comp: [{ title: "Compresor", fields: ["threshold", "ratio", "attack", "release", "knee", "makeup"] }],
    delay: [{ title: "Delay", fields: ["time", "feedback", "mix"] }],
    reverb: [{ title: "Reverb", fields: ["size", "predelay", "damping", "mix", "width"] }],
    out: [{ title: "Salida", fields: ["gain"] }],
  };

  function fieldOf(module, path) {
    const fields = MODULE_FIELDS[module] || [];
    return fields.find((f) => f.path === path) || { label: path, path, min: 0, max: 1, step: 0.01, unit: "pct", k: path };
  }

  const PRESETS = {
    stem: {
      eq: [
        { name: "Plano", values: {} },
        {
          name: "Cuerpo",
          values: { hp: 35, "low.freq": 90, "low.gain": 3.5, "mid1.freq": 350, "mid1.gain": -1.5, "high.gain": 1 },
        },
        {
          name: "Voz",
          values: {
            hp: 90,
            "mid1.freq": 400,
            "mid1.gain": -2,
            "mid1.q": 1.2,
            "mid2.freq": 3000,
            "mid2.gain": 3,
            "mid2.q": 1.2,
            "high.freq": 9000,
            "high.gain": 2.5,
          },
        },
        {
          name: "Batería",
          values: {
            hp: 40,
            "low.freq": 80,
            "low.gain": 4,
            "mid1.freq": 500,
            "mid1.gain": -2.5,
            "high.freq": 8000,
            "high.gain": 3,
          },
        },
        {
          name: "Brillo",
          values: { hp: 30, "mid2.freq": 3500, "mid2.gain": 2, "high.freq": 10000, "high.gain": 4 },
        },
      ],
      comp: [
        { name: "Suave", values: { threshold: -18, ratio: 2, attack: 20, release: 180, knee: 6, makeup: 0 } },
        { name: "Parejo", values: { threshold: -22, ratio: 3, attack: 15, release: 150, knee: 6, makeup: 1 } },
        { name: "Voz", values: { threshold: -24, ratio: 4, attack: 5, release: 120, knee: 6, makeup: 1 } },
        { name: "Batería", values: { threshold: -16, ratio: 4, attack: 3, release: 80, knee: 4, makeup: 0 } },
        { name: "Pegada", values: { threshold: -20, ratio: 6, attack: 3, release: 100, knee: 4, makeup: 2 } },
      ],
      delay: [
        { name: "Slapback", values: { time: 110, feedback: 0.15, mix: 0.18, pingpong: false } },
        { name: "8vo ping-pong", values: { time: 280, feedback: 0.35, mix: 0.22, pingpong: true } },
        { name: "Eco largo", values: { time: 480, feedback: 0.45, mix: 0.25, pingpong: true } },
        { name: "Doblado", values: { time: 220, feedback: 0.3, mix: 0.2, pingpong: false } },
      ],
      reverb: [
        { name: "Ambiente", values: { size: 1.0, predelay: 10, damping: 0.6, mix: 0.15, width: 0.8 } },
        { name: "Sala", values: { size: 1.8, predelay: 20, damping: 0.5, mix: 0.22, width: 1 } },
        { name: "Placa", values: { size: 2.4, predelay: 5, damping: 0.35, mix: 0.25, width: 1 } },
        { name: "Hall", values: { size: 4.0, predelay: 40, damping: 0.45, mix: 0.3, width: 1 } },
      ],
    },
    master: {
      eq: [
        { name: "Plano", values: {} },
        { name: "Cálido", values: { "low.freq": 100, "low.gain": 1.5, "high.gain": -1.5 } },
        { name: "Brillante", values: { "high.freq": 9000, "high.gain": 2.5 } },
        { name: "Limpieza", values: { hp: 35, "mid1.freq": 300, "mid1.gain": -1.5, "mid1.q": 1 } },
      ],
      comp: [
        { name: "Glue suave", values: { threshold: -14, ratio: 2, attack: 30, release: 200, knee: 6, makeup: 0 } },
        { name: "Parejo", values: { threshold: -18, ratio: 2.5, attack: 20, release: 160, knee: 6, makeup: 0 } },
        { name: "Fuerte", values: { threshold: -22, ratio: 4, attack: 10, release: 120, knee: 4, makeup: 0 } },
      ],
      out: [],
    },
  };

  const FX_TABS = {
    stem: [
      { id: "eq", label: "EQ" },
      { id: "comp", label: "Compresor" },
      { id: "delay", label: "Delay" },
      { id: "reverb", label: "Reverb" },
    ],
    master: [
      { id: "eq", label: "EQ" },
      { id: "comp", label: "Compresor" },
      { id: "out", label: "Salida" },
    ],
  };

  function getPath(obj, path) {
    return path.split(".").reduce((o, k) => (o == null ? o : o[k]), obj);
  }

  function setPath(obj, path, value) {
    const parts = path.split(".");
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) cur = cur[parts[i]];
    cur[parts[parts.length - 1]] = value;
  }

  function fmtFieldValue(field, value) {
    const v = Number(value);
    switch (field.unit) {
      case "hz":
        return v >= 1000 ? `${+(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`;
      case "db":
      case "db+":
        return `${v > 0.0001 ? "+" : ""}${v.toFixed(1)} dB`;
      case "ratio":
        return `${v.toFixed(1)}:1`;
      case "ms":
        return `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`;
      case "s":
        return `${v.toFixed(1)} s`;
      case "q":
        return v.toFixed(2);
      case "pct":
        return `${Math.round(v * 100)} %`;
      default:
        return String(v);
    }
  }

  const $ = (id) => document.getElementById(id);

  const els = {
    dropScreen: $("dropScreen"),
    dropzone: $("dropzone"),
    pickBtn: $("pickBtn"),
    fileInput: $("fileInput"),
    uploadProgress: $("uploadProgress"),
    uploadFill: $("uploadFill"),
    uploadLabel: $("uploadLabel"),
    separatorWarning: $("separatorWarning"),
    changeSourceBtn: $("changeSourceBtn"),
    workspace: $("workspace"),
    metaName: $("metaName"),
    metaDuration: $("metaDuration"),
    metaKind: $("metaKind"),
    metaResolution: $("metaResolution"),
    metaAudio: $("metaAudio"),
    sepProgressBox: $("sepProgressBox"),
    sepStage: $("sepStage"),
    sepPercent: $("sepPercent"),
    sepFill: $("sepFill"),
    sepError: $("sepError"),
    sepErrorText: $("sepErrorText"),
    retrySepBtn: $("retrySepBtn"),
    playBtn: $("playBtn"),
    stopBtn: $("stopBtn"),
    currentTimeLabel: $("currentTimeLabel"),
    totalTimeLabel: $("totalTimeLabel"),
    stemsCanvas: $("stemsCanvas"),
    waveLoading: $("waveLoading"),
    wavePlaceholder: $("wavePlaceholder"),
    autoLevelBtn: $("autoLevelBtn"),
    resetMixBtn: $("resetMixBtn"),
    mixerStrips: $("mixerStrips"),
    fxPanel: $("fxPanel"),
    fxDot: $("fxDot"),
    fxTitle: $("fxTitle"),
    fxSubtitle: $("fxSubtitle"),
    fxTabs: $("fxTabs"),
    fxBody: $("fxBody"),
    fxCloseBtn: $("fxCloseBtn"),
    outputDir: $("outputDir"),
    changeFolderBtn: $("changeFolderBtn"),
    fmtWav: $("fmtWav"),
    fmtMp3: $("fmtMp3"),
    fmtMp4: $("fmtMp4"),
    fmtMp4Row: $("fmtMp4Row"),
    normalizeToggle: $("normalizeToggle"),
    targetField: $("targetField"),
    targetSelect: $("targetSelect"),
    exportBtn: $("exportBtn"),
    exportProgress: $("exportProgress"),
    progressFill: $("progressFill"),
    progressLabel: $("progressLabel"),
    exportDone: $("exportDone"),
    doneSummary: $("doneSummary"),
    doneList: $("doneList"),
    openFolderBtn: $("openFolderBtn"),
    toast: $("toast"),
  };

  const state = {
    session: null,
    stems: {},
    audioCtx: null,
    gains: { drums: 0, bass: 0, other: 0, vocals: 0 },
    muted: { drums: false, bass: false, other: false, vocals: false },
    solo: { drums: false, bass: false, other: false, vocals: false },
    playing: false,
    stemsLoaded: false,
    peaks: null,
    currentTime: 0,
    canvas: null,
    waveLayer: null,
    rafId: 0,
    syncTimer: null,
    pollTimer: null,
    draggingTime: false,
    exporting: false,
    jobId: null,
    exportJobId: null,
    outputDir: "",
    noCtxWarned: false,
    busyPick: false,
    toastTimer: null,
    effects: defaultEffects(),
    fxTarget: null,
    fxTab: "eq",
    masterNodes: null,
    meterRafId: 0,
    meterBuf: null,
  };

  // ---------- utils ----------

  function fmtTime(seconds) {
    const s = Math.max(0, Math.floor(seconds || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
    return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }

  function fmtDb(v) {
    const n = Math.abs(v) < 0.05 ? 0 : v;
    const sign = n > 0 ? "+" : "";
    return `${sign}${n.toFixed(1)} dB`;
  }

  function fmtBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    if (n >= 1024) return `${Math.round(n / 1024)} KB`;
    return `${n} B`;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function toast(message, type = "", ms = 4200) {
    els.toast.textContent = message;
    els.toast.className = "toast" + (type ? ` ${type}` : "");
    els.toast.classList.remove("hidden");
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      els.toast.classList.add("hidden");
    }, ms);
  }

  async function apiJson(url, options = {}) {
    const opts = { ...options, headers: { ...(options.headers || {}) } };
    if (opts.body && typeof opts.body !== "string") {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, opts);
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    if (!res.ok) {
      throw new Error((data && data.error) || `Error ${res.status}`);
    }
    return data;
  }

  function stemInfo(key) {
    if (!state.session) return null;
    return (state.session.stems || []).find((s) => s.key === key) || null;
  }

  function isStemsReady() {
    return !!(state.session && state.session.stems_ready && state.stemsLoaded);
  }

  // ---------- status / warnings ----------

  async function loadStatus() {
    try {
      const st = await apiJson("/api/status");
      if (!st.separator_ready) {
        els.separatorWarning.innerHTML = "";
        const strong = document.createElement("strong");
        strong.textContent = "Falta el separador de pistas. ";
        els.separatorWarning.append(strong, document.createTextNode(st.message || ""));
        els.separatorWarning.classList.remove("hidden");
      } else {
        els.separatorWarning.classList.add("hidden");
      }
    } catch (_) {
      /* ignore status errors on the drop screen */
    }
  }

  // ---------- upload / pick ----------

  function uploadFile(file) {
    if (!file || state.busyPick) return;
    state.busyPick = true;
    els.uploadProgress.classList.remove("hidden");
    els.uploadFill.style.width = "0%";
    els.uploadLabel.textContent = `Subiendo ${file.name}…`;
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload");
    xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name));
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      const pct = Math.round((e.loaded / e.total) * 100);
      els.uploadFill.style.width = `${pct}%`;
      els.uploadLabel.textContent =
        pct < 100 ? `Subiendo ${file.name}… ${pct}%` : "Preparando el audio…";
    };
    xhr.onload = () => {
      state.busyPick = false;
      els.uploadProgress.classList.add("hidden");
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch (_) {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && data && data.session) {
        openSession(data.session);
      } else {
        toast((data && data.error) || "No se pudo cargar el archivo.", "error", 7000);
      }
    };
    xhr.onerror = () => {
      state.busyPick = false;
      els.uploadProgress.classList.add("hidden");
      toast("Falló la subida del archivo.", "error", 6000);
    };
    xhr.send(file);
  }

  // ---------- session lifecycle ----------

  function cleanupPlayback() {
    if (state.rafId) cancelAnimationFrame(state.rafId);
    state.rafId = 0;
    if (state.meterRafId) cancelAnimationFrame(state.meterRafId);
    state.meterRafId = 0;
    state.meterBuf = null;
    if (state.syncTimer) {
      clearInterval(state.syncTimer);
      state.syncTimer = null;
    }
    for (const key of STEM_KEYS) {
      const st = state.stems[key];
      if (!st) continue;
      try {
        st.audio.pause();
      } catch (_) {}
      try {
        st.audio.removeAttribute("src");
        st.audio.load();
      } catch (_) {}
      try {
        if (st.source) st.source.disconnect();
        if (st.gain) st.gain.disconnect();
      } catch (_) {}
    }
    state.stems = {};
    state.masterNodes = null;
    if (state.audioCtx) {
      try {
        state.audioCtx.close();
      } catch (_) {}
      state.audioCtx = null;
    }
    state.playing = false;
    state.noCtxWarned = false;
  }

  function resetExportUI() {
    state.exporting = false;
    state.exportJobId = null;
    els.exportProgress.classList.add("hidden");
    els.exportDone.classList.add("hidden");
    els.doneSummary.textContent = "";
    els.doneList.innerHTML = "";
    els.progressFill.style.width = "0%";
    els.exportBtn.disabled = true;
  }

  async function openSession(session) {
    cleanupPlayback();
    state.session = session;
    state.stemsLoaded = false;
    state.peaks = null;
    state.currentTime = 0;
    state.playing = false;
    state.draggingTime = false;
    state.gains = Object.fromEntries(STEM_KEYS.map((k) => [k, 0]));
    state.muted = Object.fromEntries(STEM_KEYS.map((k) => [k, false]));
    state.solo = Object.fromEntries(STEM_KEYS.map((k) => [k, false]));
    state.effects = defaultEffects();
    state.fxTarget = null;
    state.fxTab = "eq";
    els.fxPanel.classList.add("hidden");
    state.outputDir = session.default_output_dir;
    state.exporting = false;

    els.dropScreen.classList.add("hidden");
    els.workspace.classList.remove("hidden");
    els.changeSourceBtn.classList.remove("hidden");

    renderMeta();
    els.outputDir.textContent = state.outputDir;
    els.outputDir.title = state.outputDir;
    els.totalTimeLabel.textContent = fmtTime(session.duration);
    els.currentTimeLabel.textContent = fmtTime(0);
    els.fmtMp4Row.classList.toggle("hidden", !session.has_video);
    els.fmtMp4.checked = !!session.has_video;
    els.fmtWav.checked = true;
    els.fmtMp3.checked = true;
    els.normalizeToggle.checked = true;
    els.targetField.classList.remove("hidden");

    resetExportUI();
    setTransportEnabled(false);
    els.autoLevelBtn.disabled = true;
    els.resetMixBtn.disabled = true;
    els.wavePlaceholder.classList.remove("hidden");
    els.waveLoading.classList.add("hidden");
    els.sepError.classList.add("hidden");
    els.sepProgressBox.classList.add("hidden");
    renderMixer();
    resizeCanvas();

    const lufsMissing = (session.stems || []).some((s) => s.lufs == null);
    if (session.stems_ready && !lufsMissing) {
      await loadStems();
    } else {
      // Cached stems may still need their loudness measured; the separate
      // endpoint returns immediately in that case.
      startSeparation();
    }
  }

  function resetToDrop() {
    cleanupPlayback();
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
    state.session = null;
    state.peaks = null;
    state.stemsLoaded = false;
    state.exporting = false;
    state.currentTime = 0;
    els.workspace.classList.add("hidden");
    els.changeSourceBtn.classList.add("hidden");
    els.dropScreen.classList.remove("hidden");
    resetExportUI();
    loadStatus();
  }

  function renderMeta() {
    const s = state.session;
    if (!s) return;
    els.metaName.textContent = s.name;
    els.metaName.title = s.name;
    els.metaDuration.textContent = fmtTime(s.duration);
    els.metaKind.textContent = s.has_video ? "Video" : "Audio";
    if (s.has_video && s.video_width) {
      els.metaResolution.textContent = `${s.video_width}×${s.video_height}`;
      els.metaResolution.classList.remove("hidden");
    } else {
      els.metaResolution.classList.add("hidden");
    }
    const rate = Number(s.audio_sample_rate);
    const rateText = rate ? ` · ${Number((rate / 1000).toFixed(1))} kHz` : "";
    els.metaAudio.textContent = `${(s.audio_codec || "audio").toUpperCase()}${rateText}`;
  }

  // ---------- separation ----------

  function setSepProgress(job) {
    const pct = Math.max(1, Math.min(100, Number(job.percent) || 0));
    els.sepStage.textContent = job.stage || "Separando pistas…";
    els.sepPercent.textContent = `${Math.round(pct)}%`;
    els.sepFill.style.width = `${pct}%`;
  }

  function showSepError(message) {
    els.sepProgressBox.classList.add("hidden");
    els.sepErrorText.textContent = message;
    els.sepError.classList.remove("hidden");
    toast(message, "error", 7000);
  }

  async function startSeparation() {
    const s = state.session;
    if (!s) return;
    els.sepError.classList.add("hidden");
    els.sepProgressBox.classList.remove("hidden");
    setSepProgress({ stage: "Preparando la separación", percent: 1 });
    els.wavePlaceholder.classList.remove("hidden");
    // Leer modelo elegido
    const modelSelect = els.modelSelector && !els.modelSelector.classList.contains("hidden") ?
      document.getElementById("modelSelect") : null;
    const chosenModel = modelSelect ? modelSelect.value : "htdemucs";

    try {
      const res = await apiJson(`/api/session/${s.id}/separate`, {
        method: "POST",
        body: { model: chosenModel }
      });
      if (res.ready) {
        state.session = res.session;
        await loadStems();
        return;
      }
      pollSeparate(res.job_id, s.id);
    } catch (err) {
      showSepError(err.message);
    }
  }

  function pollSeparate(jobId, sid) {
    const tick = async () => {
      if (!state.session || state.session.id !== sid) return;
      try {
        const job = await apiJson(`/api/jobs/${jobId}`);
        if (job.status === "running") {
          setSepProgress(job);
          state.pollTimer = setTimeout(tick, 600);
        } else if (job.status === "done") {
          setSepProgress(job);
          try {
            const data = await apiJson(`/api/session/${sid}`);
            if (!state.session || state.session.id !== sid) return;
            state.session = data.session;
            await loadStems();
            toast("Pistas listas. Ya podés escuchar y balancear.");
          } catch (err) {
            showSepError(err.message);
          }
        } else {
          showSepError(job.error || "No se pudieron separar las pistas.");
        }
      } catch (err) {
        showSepError(err.message);
      }
    };
    tick();
  }

  async function loadStems() {
    const s = state.session;
    if (!s) return;
    els.sepProgressBox.classList.add("hidden");
    els.sepError.classList.add("hidden");
    els.wavePlaceholder.classList.add("hidden");
    els.waveLoading.classList.remove("hidden");

    cleanupPlayback();
    setupAudio(s);

    try {
      state.peaks = await apiJson(`/api/session/${s.id}/peaks?bins=800`);
    } catch (err) {
      state.peaks = null;
      toast(`No se pudo dibujar la onda: ${err.message}`, "error", 6000);
    }
    els.waveLoading.classList.add("hidden");

    state.stemsLoaded = true;
    renderMixer();
    updateAllStrips(true);
    applyGains();
    setTransportEnabled(true);
    els.autoLevelBtn.disabled = false;
    els.resetMixBtn.disabled = false;
    els.exportBtn.disabled = false;
    resizeCanvas();
    updateTimeLabels();
    startMeterLoop();
  }

  // ---------- audio graph & playback ----------

  function makeBypassUnit(ctx) {
    const input = ctx.createGain();
    const output = ctx.createGain();
    const bypassGain = ctx.createGain();
    const activeGain = ctx.createGain();
    bypassGain.gain.value = 1;
    activeGain.gain.value = 0;
    input.connect(bypassGain);
    bypassGain.connect(output);
    activeGain.connect(output);
    let chainIn = null;
    let connected = false;
    let enabled = false;
    return {
      input,
      output,
      attach(nodeIn, nodeOut) {
        chainIn = nodeIn;
        nodeOut.connect(activeGain);
      },
      setEnabled(on) {
        on = !!on;
        if (on && !connected && chainIn) {
          input.connect(chainIn);
          connected = true;
        } else if (!on && connected) {
          try {
            input.disconnect(chainIn);
          } catch (_) {}
          connected = false;
        }
        enabled = on;
        const t = ctx.currentTime;
        const ramp = (param, value) => {
          try {
            param.setTargetAtTime(value, t, 0.01);
          } catch (_) {
            param.value = value;
          }
        };
        ramp(bypassGain.gain, on ? 0 : 1);
        ramp(activeGain.gain, on ? 1 : 0);
      },
      isEnabled() {
        return enabled;
      },
    };
  }

  function paramSetter(ctx, immediate) {
    return (param, value, tc = 0.015) => {
      try {
        if (immediate) param.value = value;
        else param.setTargetAtTime(value, ctx.currentTime, tc);
      } catch (_) {
        param.value = value;
      }
    };
  }

  function createEqUnit(ctx, params) {
    const unit = makeBypassUnit(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    // Web Audio interprets Q as dB resonance for highpass; -3.01 dB ≈ Butterworth Q 0.707
    hp.Q.value = -3.0103;
    const low = ctx.createBiquadFilter();
    low.type = "lowshelf";
    const mid1 = ctx.createBiquadFilter();
    mid1.type = "peaking";
    const mid2 = ctx.createBiquadFilter();
    mid2.type = "peaking";
    const high = ctx.createBiquadFilter();
    high.type = "highshelf";
    hp.connect(low);
    low.connect(mid1);
    mid1.connect(mid2);
    mid2.connect(high);
    unit.attach(hp, high);
    unit.update = (p, immediate = false) => {
      const set = paramSetter(ctx, immediate);
      set(hp.frequency, clamp(Number(p.hp) || 20, 20, 400));
      set(low.frequency, clamp(Number(p.low.freq) || 100, 30, 400));
      set(low.gain, clamp(Number(p.low.gain) || 0, -15, 15));
      set(mid1.frequency, clamp(Number(p.mid1.freq) || 500, 150, 2000));
      set(mid1.gain, clamp(Number(p.mid1.gain) || 0, -15, 15));
      set(mid1.Q, clamp(Number(p.mid1.q) || 1, 0.4, 4));
      set(mid2.frequency, clamp(Number(p.mid2.freq) || 2500, 800, 8000));
      set(mid2.gain, clamp(Number(p.mid2.gain) || 0, -15, 15));
      set(mid2.Q, clamp(Number(p.mid2.q) || 1, 0.4, 4));
      set(high.frequency, clamp(Number(p.high.freq) || 8000, 3000, 16000));
      set(high.gain, clamp(Number(p.high.gain) || 0, -15, 15));
    };
    unit.update(params, true);
    unit.setEnabled(params.enabled);
    return unit;
  }

  function createCompUnit(ctx, params) {
    const unit = makeBypassUnit(ctx);
    const comp = ctx.createDynamicsCompressor();
    const makeup = ctx.createGain();
    comp.connect(makeup);
    unit.attach(comp, makeup);
    unit.comp = comp;
    unit.update = (p, immediate = false) => {
      const set = paramSetter(ctx, immediate);
      set(comp.threshold, clamp(Number(p.threshold), -60, 0));
      set(comp.knee, clamp(Number(p.knee), 1, 8));
      set(comp.ratio, clamp(Number(p.ratio), 1, 20));
      set(comp.attack, clamp(Number(p.attack) / 1000, 0, 1));
      set(comp.release, clamp(Number(p.release) / 1000, 0, 1));
      set(makeup.gain, Math.pow(10, clamp(Number(p.makeup) || 0, 0, 24) / 20));
    };
    unit.update(params, true);
    unit.setEnabled(params.enabled);
    return unit;
  }

  function createDelayUnit(ctx, params) {
    const unit = makeBypassUnit(ctx);
    const chainIn = ctx.createGain();
    const chainOut = ctx.createGain();
    const dry = ctx.createGain();
    chainIn.connect(dry);
    dry.connect(chainOut);

    // Channel-wise stereo delay (non-ping-pong)
    const normalDelay = ctx.createDelay(1.1);
    const normalFb = ctx.createGain();
    const normalWet = ctx.createGain();
    chainIn.connect(normalDelay);
    normalDelay.connect(normalFb);
    normalFb.connect(normalDelay);
    normalDelay.connect(normalWet);
    normalWet.connect(chainOut);

    // Ping-pong: mono sum feeds alternating L/R taps
    const pingIn = ctx.createGain();
    pingIn.channelCount = 1;
    pingIn.channelCountMode = "explicit";
    pingIn.channelInterpretation = "speakers";
    const delayL = ctx.createDelay(1.1);
    const delayR = ctx.createDelay(1.1);
    const fbL = ctx.createGain();
    const fbR = ctx.createGain();
    const panL = ctx.createStereoPanner();
    const panR = ctx.createStereoPanner();
    panL.pan.value = -1;
    panR.pan.value = 1;
    const pingWet = ctx.createGain();
    chainIn.connect(pingIn);
    pingIn.connect(delayL);
    delayL.connect(panL);
    panL.connect(pingWet);
    delayL.connect(fbL);
    fbL.connect(delayR);
    delayR.connect(panR);
    panR.connect(pingWet);
    delayR.connect(fbR);
    fbR.connect(delayL);
    pingWet.connect(chainOut);

    unit.attach(chainIn, chainOut);
    unit.update = (p, immediate = false) => {
      const set = paramSetter(ctx, immediate);
      const timeS = clamp(Number(p.time) || 320, 60, 1000) / 1000;
      set(normalDelay.delayTime, timeS, 0.03);
      set(delayL.delayTime, timeS, 0.03);
      set(delayR.delayTime, timeS, 0.03);
      const fb = clamp(Number(p.feedback) || 0, 0, 0.8);
      set(normalFb.gain, fb, 0.02);
      set(fbL.gain, fb, 0.02);
      set(fbR.gain, fb, 0.02);
      const mix = clamp(Number(p.mix) || 0, 0, 1);
      set(dry.gain, 1 - mix, 0.02);
      const pp = !!p.pingpong;
      set(normalWet.gain, pp ? 0 : mix, 0.02);
      set(pingWet.gain, pp ? mix : 0, 0.02);
    };
    unit.update(params, true);
    unit.setEnabled(params.enabled);
    return unit;
  }

  function buildReverbImpulse(sr, params) {
    const size = clamp(Number(params.size) || 1.8, 0.2, 5);
    const predelay = clamp(Number(params.predelay) || 0, 0, 120);
    const damping = clamp(Number(params.damping), 0, 1);
    const width = clamp(Number(params.width), 0, 1);
    const pre = Math.round((predelay / 1000) * sr);
    const n = Math.max(1, Math.round(size * sr));
    const cutoff = 12000 * Math.pow(1500 / 12000, damping);
    const alpha = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
    const tmpL = new Float32Array(n);
    const tmpR = new Float32Array(n);
    let lcg = 0x9e3779b9;
    const rand = () => {
      lcg = (Math.imul(1664525, lcg) + 1013904223) >>> 0;
      return lcg / 2147483648 - 1;
    };
    let lpL = 0;
    let lpR = 0;
    let energy = 0;
    const decay = 6.907755278982137 / n;
    for (let i = 0; i < n; i++) {
      const a = rand();
      const b = rand();
      const mid = 0.5 * (a + b);
      const side = 0.5 * (a - b);
      const xl = mid + width * side;
      const xr = mid - width * side;
      lpL += alpha * (xl - lpL);
      lpR += alpha * (xr - lpR);
      const env = Math.exp(-decay * i);
      const vl = lpL * env;
      const vr = lpR * env;
      tmpL[i] = vl;
      tmpR[i] = vr;
      energy += vl * vl + vr * vr;
    }
    const norm = energy > 1e-12 ? 1 / Math.sqrt(energy) : 0;
    const buffer = new AudioBuffer({ numberOfChannels: 2, length: pre + n, sampleRate: sr });
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);
    for (let i = 0; i < n; i++) {
      left[pre + i] = tmpL[i] * norm;
      right[pre + i] = tmpR[i] * norm;
    }
    return buffer;
  }

  function createReverbUnit(ctx, params) {
    const unit = makeBypassUnit(ctx);
    const chainIn = ctx.createGain();
    const chainOut = ctx.createGain();
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    const conv = ctx.createConvolver();
    conv.normalize = false;
    chainIn.connect(dry);
    dry.connect(chainOut);
    chainIn.connect(conv);
    conv.connect(wet);
    wet.connect(chainOut);
    unit.attach(chainIn, chainOut);
    let lastShapeKey = "";
    let timer = 0;
    unit.update = (p, immediate = false) => {
      const set = paramSetter(ctx, immediate);
      const mix = clamp(Number(p.mix) || 0, 0, 1);
      set(dry.gain, 1 - mix, 0.02);
      set(wet.gain, mix, 0.02);
      const key = `${p.size}|${p.predelay}|${p.damping}|${p.width}`;
      if (key === lastShapeKey) return;
      const rebuild = () => {
        lastShapeKey = key;
        conv.buffer = buildReverbImpulse(ctx.sampleRate, p);
      };
      if (immediate || !lastShapeKey) {
        if (timer) {
          clearTimeout(timer);
          timer = 0;
        }
        rebuild();
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = 0;
        rebuild();
      }, 140);
    };
    unit.update(params, true);
    unit.setEnabled(params.enabled);
    return unit;
  }

  function buildLimiterCurve() {
    const n = 2049;
    const curve = new Float32Array(n);
    const knee = 0.85;
    const ceil = 0.891;
    const span = 0.041;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      const a = Math.abs(x);
      let y = a;
      if (a > knee) {
        y = Math.min(ceil, knee + (ceil - knee) * (1 - Math.exp(-(a - knee) / span)));
      }
      curve[i] = x < 0 ? -y : y;
    }
    return curve;
  }

  function getFx(target) {
    if (!target) return null;
    return target.kind === "master" ? state.effects.master : state.effects.stems[target.key];
  }

  function stemUnits(key) {
    const st = state.stems[key];
    return st ? st.units || null : null;
  }

  function applyMasterGain() {
    const m = state.masterNodes;
    if (!m || !state.audioCtx) return;
    const value = Math.pow(10, clamp(Number(state.effects.master.gain) || 0, -12, 12) / 20);
    try {
      m.gain.gain.setTargetAtTime(value, state.audioCtx.currentTime, 0.015);
    } catch (_) {
      m.gain.gain.value = value;
    }
  }

  function syncFxLive(target, module, opts = {}) {
    const fx = getFx(target);
    if (!fx || !state.audioCtx) return;
    const immediate = !!opts.immediate;
    if (target.kind === "master") {
      const m = state.masterNodes;
      if (!m) return;
      if (module === "eq") {
        m.eq.update(fx.eq, immediate);
        m.eq.setEnabled(fx.eq.enabled);
      } else if (module === "comp") {
        m.comp.update(fx.comp, immediate);
        m.comp.setEnabled(fx.comp.enabled);
      } else if (module === "out") {
        applyMasterGain();
      }
      return;
    }
    const units = stemUnits(target.key);
    if (!units) return;
    if (module === "eq") {
      units.eq.update(fx.eq, immediate);
      units.eq.setEnabled(fx.eq.enabled);
    } else if (module === "comp") {
      units.comp.update(fx.comp, immediate);
      units.comp.setEnabled(fx.comp.enabled);
    } else if (module === "delay") {
      units.delay.update(fx.delay, immediate);
      units.delay.setEnabled(fx.delay.enabled);
    } else if (module === "reverb") {
      units.reverb.update(fx.reverb, immediate);
      units.reverb.setEnabled(fx.reverb.enabled);
    }
  }

  function setupAudio(session) {
    state.stems = {};
    state.masterNodes = null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) {
      try {
        state.audioCtx = new Ctx();
      } catch (_) {
        state.audioCtx = null;
      }
    }
    const ctx = state.audioCtx;
    if (ctx) {
      const masterInput = ctx.createGain();
      const masterFx = state.effects.master;
      const mEq = createEqUnit(ctx, masterFx.eq);
      const mComp = createCompUnit(ctx, masterFx.comp);
      const mGain = ctx.createGain();
      mGain.gain.value = Math.pow(10, clamp(Number(masterFx.gain) || 0, -12, 12) / 20);
      const limiter = ctx.createWaveShaper();
      limiter.curve = buildLimiterCurve();
      limiter.oversample = "4x";
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.55;
      masterInput.connect(mEq.input);
      mEq.output.connect(mComp.input);
      mComp.output.connect(mGain);
      mGain.connect(limiter);
      limiter.connect(analyser);
      analyser.connect(ctx.destination);
      state.masterNodes = {
        input: masterInput,
        eq: mEq,
        comp: mComp,
        gain: mGain,
        limiter,
        analyser,
      };
    }
    for (const meta of STEMS) {
      const info = (session.stems || []).find((x) => x.key === meta.key);
      const audio = new Audio();
      audio.preload = "auto";
      audio.src = info.url;
      audio.dataset.key = meta.key;
      let source = null;
      let gain = null;
      let units = null;
      if (ctx) {
        source = ctx.createMediaElementSource(audio);
        const fx = state.effects.stems[meta.key];
        const eq = createEqUnit(ctx, fx.eq);
        const comp = createCompUnit(ctx, fx.comp);
        const delay = createDelayUnit(ctx, fx.delay);
        const reverb = createReverbUnit(ctx, fx.reverb);
        gain = ctx.createGain();
        gain.gain.value = 0;
        source.connect(eq.input);
        eq.output.connect(comp.input);
        comp.output.connect(delay.input);
        delay.output.connect(reverb.input);
        reverb.output.connect(gain);
        gain.connect(state.masterNodes.input);
        units = { eq, comp, delay, reverb };
      }
      audio.addEventListener("error", () => {
        if (!state.session || state.session.id !== session.id) return;
        toast(`No se pudo cargar la pista ${meta.label}.`, "error", 6000);
      });
      state.stems[meta.key] = { audio, source, gain, units };
    }
  }

  function audibleTarget(key) {
    const anySolo = STEM_KEYS.some((k) => state.solo[k]);
    if (state.muted[key] || (anySolo && !state.solo[key])) return 0;
    return Math.pow(10, state.gains[key] / 20);
  }

  function applyGains() {
    const ctx = state.audioCtx;
    for (const key of STEM_KEYS) {
      const st = state.stems[key];
      if (!st) continue;
      const target = audibleTarget(key);
      if (ctx && st.gain) {
        try {
          st.gain.gain.setTargetAtTime(target, ctx.currentTime, 0.015);
        } catch (_) {
          st.gain.gain.value = target;
        }
      } else {
        try {
          st.audio.volume = Math.max(0, Math.min(1, target));
        } catch (_) {}
      }
    }
    updateAllStrips();
  }

  async function startPlayback() {
    if (!state.stemsLoaded || state.playing) return;
    const ctx = state.audioCtx;
    if (ctx && ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch (_) {}
    }
    const duration = state.session.duration;
    if (state.currentTime >= duration - 0.05) state.currentTime = 0;
    const t = state.currentTime;
    for (const key of STEM_KEYS) {
      const st = state.stems[key];
      if (!st) continue;
      try {
        st.audio.currentTime = t;
      } catch (_) {}
    }
    await Promise.all(
      STEM_KEYS.map((key) => {
        const st = state.stems[key];
        if (!st) return Promise.resolve();
        return st.audio.play().catch(() => {});
      })
    );
    const master = state.stems[STEM_KEYS[0]] && state.stems[STEM_KEYS[0]].audio;
    if (!master || master.paused) {
      state.playing = false;
      updatePlayButton();
      return;
    }
    state.playing = true;
    updatePlayButton();
    startTicker();
    startSync();
  }

  function pausePlayback(reset = false) {
    for (const key of STEM_KEYS) {
      const st = state.stems[key];
      if (st) {
        try {
          st.audio.pause();
        } catch (_) {}
      }
    }
    state.playing = false;
    updatePlayButton();
    if (state.rafId) cancelAnimationFrame(state.rafId);
    state.rafId = 0;
    if (state.syncTimer) {
      clearInterval(state.syncTimer);
      state.syncTimer = null;
    }
    if (reset) seekTo(0);
  }

  async function togglePlay() {
    if (!state.stemsLoaded) return;
    if (state.playing) {
      pausePlayback(false);
    } else {
      await startPlayback();
    }
  }

  function updatePlayButton() {
    els.playBtn.textContent = state.playing ? "⏸ Pausar" : "▶ Reproducir";
    els.playBtn.setAttribute("aria-pressed", state.playing ? "true" : "false");
  }

  function setTransportEnabled(on) {
    els.playBtn.disabled = !on;
    els.stopBtn.disabled = !on;
    if (!on) {
      state.playing = false;
      updatePlayButton();
    }
  }

  function startTicker() {
    if (state.rafId) cancelAnimationFrame(state.rafId);
    const tick = () => {
      if (!state.playing) return;
      const master = state.stems[STEM_KEYS[0]]?.audio;
      if (master) {
        const dur = state.session ? state.session.duration : 0;
        const t = master.currentTime || 0;
        state.currentTime = Math.min(t, dur);
        updateTimeLabels();
        paintCanvas();
        if (master.ended || t >= dur - 0.03) {
          pausePlayback(true);
          return;
        }
      }
      state.rafId = requestAnimationFrame(tick);
    };
    state.rafId = requestAnimationFrame(tick);
  }

  function startSync() {
    if (state.syncTimer) clearInterval(state.syncTimer);
    state.syncTimer = setInterval(() => {
      if (!state.playing) return;
      const master = state.stems[STEM_KEYS[0]]?.audio;
      if (!master) return;
      for (let i = 1; i < STEM_KEYS.length; i++) {
        const st = state.stems[STEM_KEYS[i]];
        if (!st) continue;
        if (Math.abs(st.audio.currentTime - master.currentTime) > 0.09) {
          try {
            st.audio.currentTime = master.currentTime;
          } catch (_) {}
        }
      }
    }, 700);
  }

  function seekTo(time) {
    if (!state.session) return;
    const t = clamp(time, 0, state.session.duration);
    state.currentTime = t;
    for (const key of STEM_KEYS) {
      const st = state.stems[key];
      if (!st) continue;
      try {
        st.audio.currentTime = t;
      } catch (_) {}
    }
    updateTimeLabels();
    paintCanvas();
  }

  function updateTimeLabels() {
    els.currentTimeLabel.textContent = fmtTime(state.currentTime);
    if (state.session) els.totalTimeLabel.textContent = fmtTime(state.session.duration);
  }

  // ---------- mixer strips ----------

  function renderMixer() {
    els.mixerStrips.innerHTML = "";
    if (!state.session) return;
    const ready = isStemsReady();
    els.mixerStrips.classList.toggle("disabled", !ready);
    for (const meta of STEMS) {
      const info = stemInfo(meta.key) || {};
      const strip = document.createElement("div");
      strip.className = "stem-strip";
      strip.dataset.key = meta.key;
      strip.style.setProperty("--stem-color", meta.color);

      const head = document.createElement("div");
      head.className = "strip-head";
      const dot = document.createElement("span");
      dot.className = "stem-dot";
      const label = document.createElement("strong");
      label.textContent = meta.label;
      label.title = meta.label;
      const lufs = document.createElement("span");
      lufs.className = "stem-lufs";
      lufs.textContent = info.lufs != null ? `${Number(info.lufs).toFixed(1)} LUFS` : "Midiendo…";
      if (info.true_peak != null) lufs.title = `Pico: ${Number(info.true_peak).toFixed(1)} dBTP`;
      head.append(dot, label, lufs);

      const body = document.createElement("div");
      body.className = "strip-body";
      const soloBtn = document.createElement("button");
      soloBtn.type = "button";
      soloBtn.className = "solo-btn";
      soloBtn.textContent = "S";
      soloBtn.title = `Solo: escuchar solo ${meta.label}`;
      soloBtn.setAttribute("aria-label", `Solo ${meta.label}`);
      soloBtn.addEventListener("click", () => {
        state.solo[meta.key] = !state.solo[meta.key];
        applyGains();
      });

      const faderWrap = document.createElement("div");
      faderWrap.className = "fader-wrap";
      const fader = document.createElement("input");
      fader.type = "range";
      fader.className = "fader";
      fader.min = String(FADER_MIN);
      fader.max = String(FADER_MAX);
      fader.step = "0.5";
      fader.value = String(state.gains[meta.key]);
      fader.setAttribute("aria-label", `Volumen de ${meta.label}`);
      fader.addEventListener("input", () => {
        state.gains[meta.key] = Number(fader.value);
        updateStrip(meta.key);
        applyGains();
      });
      fader.addEventListener("dblclick", () => {
        state.gains[meta.key] = 0;
        updateStrip(meta.key);
        applyGains();
      });
      const scale = document.createElement("div");
      scale.className = "fader-scale";
      const sMin = document.createElement("span");
      sMin.textContent = `${FADER_MIN} dB`;
      const sMax = document.createElement("span");
      sMax.textContent = `+${FADER_MAX} dB`;
      scale.append(sMin, sMax);
      faderWrap.append(fader, scale);

      const muteBtn = document.createElement("button");
      muteBtn.type = "button";
      muteBtn.className = "mute-btn";
      muteBtn.textContent = "M";
      muteBtn.title = `Silenciar ${meta.label}`;
      muteBtn.setAttribute("aria-label", `Silenciar ${meta.label}`);
      muteBtn.addEventListener("click", () => {
        state.muted[meta.key] = !state.muted[meta.key];
        applyGains();
      });

      body.append(soloBtn, faderWrap, muteBtn);

      const readout = document.createElement("div");
      readout.className = "strip-readout";
      const gainValue = document.createElement("span");
      gainValue.className = "gain-value";
      gainValue.textContent = fmtDb(0);
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "mini-reset";
      resetBtn.textContent = "0 dB";
      resetBtn.title = `Volver ${meta.label} a 0 dB`;
      resetBtn.addEventListener("click", () => {
        state.gains[meta.key] = 0;
        updateStrip(meta.key);
        applyGains();
      });
      const fxBtn = document.createElement("button");
      fxBtn.type = "button";
      fxBtn.className = "fx-btn";
      fxBtn.textContent = "FX";
      fxBtn.title = `Abrir efectos de ${meta.label}`;
      fxBtn.setAttribute("aria-label", `Efectos de ${meta.label}`);
      fxBtn.addEventListener("click", () => openFx({ kind: "stem", key: meta.key }));
      readout.append(gainValue, fxBtn, resetBtn);

      strip.append(head, body, readout);
      els.mixerStrips.append(strip);
    }
    els.mixerStrips.append(buildMasterStrip());
    updateAllStrips(true);
  }

  function hasAnyFx(fx) {
    if (!fx) return false;
    return !!(
      (fx.eq && fx.eq.enabled) ||
      (fx.comp && fx.comp.enabled) ||
      (fx.delay && fx.delay.enabled) ||
      (fx.reverb && fx.reverb.enabled) ||
      (typeof fx.gain === "number" && Math.abs(fx.gain) > 0.05)
    );
  }

  function buildMasterStrip() {
    const strip = document.createElement("div");
    strip.className = "stem-strip master-strip";
    strip.dataset.key = "master";
    strip.style.setProperty("--stem-color", "#ffb454");

    const head = document.createElement("div");
    head.className = "strip-head";
    const dot = document.createElement("span");
    dot.className = "stem-dot";
    const label = document.createElement("strong");
    label.textContent = "Master";
    label.title = "Bus maestro: EQ → compresor → ganancia → limitador";
    const tag = document.createElement("span");
    tag.className = "stem-lufs";
    tag.textContent = "Salida";
    head.append(dot, label, tag);

    const meterRow = document.createElement("div");
    meterRow.className = "meter-row";
    const meterTrack = document.createElement("div");
    meterTrack.className = "meter-track";
    const meterFill = document.createElement("div");
    meterFill.className = "meter-fill";
    meterTrack.append(meterFill);
    const meterDb = document.createElement("span");
    meterDb.className = "meter-db";
    meterDb.textContent = "—";
    meterRow.append(meterTrack, meterDb);

    const body = document.createElement("div");
    body.className = "strip-body master-body";
    const faderWrap = document.createElement("div");
    faderWrap.className = "fader-wrap";
    const fader = document.createElement("input");
    fader.type = "range";
    fader.className = "fader";
    fader.min = String(MASTER_GAIN_MIN);
    fader.max = String(MASTER_GAIN_MAX);
    fader.step = "0.5";
    fader.value = String(state.effects.master.gain);
    fader.setAttribute("aria-label", "Ganancia general del master");
    fader.addEventListener("input", () => {
      state.effects.master.gain = Number(fader.value);
      syncFxLive({ kind: "master" }, "out");
      updateMasterStrip();
      if (state.fxTarget && state.fxTarget.kind === "master" && state.fxTab === "out") renderFxPanel();
    });
    fader.addEventListener("dblclick", () => {
      state.effects.master.gain = 0;
      applyMasterGain();
      updateMasterStrip();
      if (state.fxTarget && state.fxTarget.kind === "master" && state.fxTab === "out") renderFxPanel();
    });
    const scale = document.createElement("div");
    scale.className = "fader-scale";
    const sMin = document.createElement("span");
    sMin.textContent = `${MASTER_GAIN_MIN} dB`;
    const sMax = document.createElement("span");
    sMax.textContent = `+${MASTER_GAIN_MAX} dB`;
    scale.append(sMin, sMax);
    faderWrap.append(fader, scale);
    body.append(faderWrap);

    const readout = document.createElement("div");
    readout.className = "strip-readout";
    const gainValue = document.createElement("span");
    gainValue.className = "gain-value master-gain-value";
    gainValue.textContent = fmtDb(state.effects.master.gain);
    const fxBtn = document.createElement("button");
    fxBtn.type = "button";
    fxBtn.className = "fx-btn";
    fxBtn.textContent = "FX";
    fxBtn.title = "Efectos del bus maestro";
    fxBtn.setAttribute("aria-label", "Efectos del master");
    fxBtn.addEventListener("click", () => openFx({ kind: "master" }));
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "mini-reset";
    resetBtn.textContent = "0 dB";
    resetBtn.title = "Volver el master a 0 dB";
    resetBtn.addEventListener("click", () => {
      state.effects.master.gain = 0;
      applyMasterGain();
      updateMasterStrip();
      if (state.fxTarget && state.fxTarget.kind === "master" && state.fxTab === "out") renderFxPanel();
    });
    readout.append(gainValue, fxBtn, resetBtn);

    strip.append(head, meterRow, body, readout);
    return strip;
  }

  function updateStrip(key) {
    const strip = els.mixerStrips.querySelector(`.stem-strip[data-key="${key}"]`);
    if (!strip) return;
    const gain = state.gains[key];
    const anySolo = STEM_KEYS.some((k) => state.solo[k]);
    const audible = !state.muted[key] && (!anySolo || state.solo[key]);
    const fader = strip.querySelector(".fader");
    if (fader && document.activeElement !== fader) fader.value = String(gain);
    strip.classList.toggle("muted", !!state.muted[key]);
    strip.classList.toggle("soloed", !!state.solo[key]);
    strip.classList.toggle("active", audible && Math.abs(gain) >= 0.05);
    const soloBtn = strip.querySelector(".solo-btn");
    const muteBtn = strip.querySelector(".mute-btn");
    if (soloBtn) soloBtn.classList.toggle("on", !!state.solo[key]);
    if (muteBtn) muteBtn.classList.toggle("on", !!state.muted[key]);
    const fxBtn = strip.querySelector(".fx-btn");
    if (fxBtn) fxBtn.classList.toggle("on", hasAnyFx(state.effects.stems[key]));
    const gainValue = strip.querySelector(".gain-value");
    if (gainValue) {
      gainValue.classList.remove("positive", "negative", "off");
      if (state.muted[key]) {
        gainValue.textContent = "Silenciada";
        gainValue.classList.add("off");
      } else if (anySolo && !state.solo[key]) {
        gainValue.textContent = "Fuera por solo";
        gainValue.classList.add("off");
      } else {
        gainValue.textContent = fmtDb(gain);
        if (gain > 0.05) gainValue.classList.add("positive");
        else if (gain < -0.05) gainValue.classList.add("negative");
      }
    }
  }

  function updateMasterStrip(syncFader = false) {
    const strip = els.mixerStrips.querySelector(".master-strip");
    if (!strip) return;
    const gain = state.effects.master.gain;
    const fader = strip.querySelector(".fader");
    if (syncFader && fader && document.activeElement !== fader) fader.value = String(gain);
    const gainValue = strip.querySelector(".master-gain-value");
    if (gainValue) {
      gainValue.textContent = fmtDb(gain);
      gainValue.classList.toggle("positive", gain > 0.05);
      gainValue.classList.toggle("negative", gain < -0.05);
    }
    const fxBtn = strip.querySelector(".fx-btn");
    if (fxBtn) fxBtn.classList.toggle("on", hasAnyFx(state.effects.master));
  }

  function updateAllStrips(syncFaders = false) {
    for (const key of STEM_KEYS) {
      if (syncFaders) {
        const strip = els.mixerStrips.querySelector(`.stem-strip[data-key="${key}"]`);
        const fader = strip && strip.querySelector(".fader");
        if (fader && document.activeElement !== fader) fader.value = String(state.gains[key]);
      }
      updateStrip(key);
    }
    updateMasterStrip(syncFaders);
  }

  function autoLevel() {
    if (!state.session) return;
    const values = [];
    for (const meta of STEMS) {
      const info = stemInfo(meta.key);
      if (!info || info.lufs == null) {
        toast("Todavía se está midiendo el volumen de las pistas.", "error");
        return;
      }
      values.push([meta.key, Number(info.lufs)]);
    }
    const targetLufs = Math.min(...values.map(([, v]) => v));
    for (const [key, lufs] of values) {
      let g = targetLufs - lufs;
      g = Math.round(g * 2) / 2;
      state.gains[key] = clamp(g, GAIN_MIN, GAIN_MAX);
    }
    updateAllStrips(true);
    applyGains();
    toast(
      "Niveles igualados: las pistas más fuertes bajaron al nivel de la más suave. La normalización final sube toda la mezcla.",
      "",
      6000
    );
  }

  function resetMix() {
    for (const key of STEM_KEYS) {
      state.gains[key] = 0;
      state.muted[key] = false;
      state.solo[key] = false;
    }
    updateAllStrips(true);
    applyGains();
    toast("Mezcla restablecida: todas las pistas en 0 dB.");
  }

  // ---------- meters ----------

  function startMeterLoop() {
    if (state.meterRafId) cancelAnimationFrame(state.meterRafId);
    const tick = () => {
      updateMeters();
      state.meterRafId = requestAnimationFrame(tick);
    };
    state.meterRafId = requestAnimationFrame(tick);
  }

  function updateMeters() {
    const strip = els.mixerStrips.querySelector(".master-strip");
    const meterFill = strip && strip.querySelector(".meter-fill");
    const meterDb = strip && strip.querySelector(".meter-db");
    let peakDb = null;
    const m = state.masterNodes;
    if (m && state.playing) {
      const analyser = m.analyser;
      if (!state.meterBuf || state.meterBuf.length !== analyser.fftSize) {
        state.meterBuf = new Float32Array(analyser.fftSize);
      }
      analyser.getFloatTimeDomainData(state.meterBuf);
      let peak = 0;
      for (let i = 0; i < state.meterBuf.length; i++) {
        const a = Math.abs(state.meterBuf[i]);
        if (a > peak) peak = a;
      }
      if (peak > 1e-7) peakDb = 20 * Math.log10(peak);
    }
    if (meterFill) {
      const pct = peakDb == null ? 0 : clamp((peakDb + 60) / 60, 0, 1) * 100;
      meterFill.style.width = `${pct.toFixed(1)}%`;
      meterFill.classList.toggle("hot", peakDb != null && peakDb > -6);
      meterFill.classList.toggle("clip", peakDb != null && peakDb > -1.5);
    }
    if (meterDb) meterDb.textContent = peakDb == null ? "—" : `${peakDb.toFixed(1)} dB`;
    const redFill = document.getElementById("fxReductionFill");
    const redText = document.getElementById("fxReductionText");
    if (redFill && redText && state.fxTarget && state.fxTab === "comp") {
      let comp = null;
      if (state.fxTarget.kind === "master") {
        comp = m ? m.comp.comp : null;
      } else {
        const units = stemUnits(state.fxTarget.key);
        comp = units ? units.comp.comp : null;
      }
      let reduction = 0;
      if (comp && typeof comp.reduction === "number" && state.playing) {
        reduction = Math.min(0, comp.reduction);
      }
      const pct = clamp(-reduction / 24, 0, 1) * 100;
      redFill.style.width = `${pct.toFixed(1)}%`;
      redFill.classList.toggle("clip", reduction < -12);
      redFill.classList.toggle("hot", reduction < -6 && reduction >= -12);
      redText.textContent = reduction <= -0.05 ? `${reduction.toFixed(1)} dB` : "0.0 dB";
    }
  }

  // ---------- FX panel ----------

  function targetLabel(target) {
    if (target.kind === "master") return { label: "Master", color: "#ffb454" };
    const meta = STEM_BY_KEY[target.key];
    return { label: meta ? meta.label : target.key, color: meta ? meta.color : "#ffb454" };
  }

  function openFx(target, tab = "eq") {
    const tabs = FX_TABS[target.kind] || [];
    state.fxTarget = target;
    state.fxTab = tabs.some((t) => t.id === tab) ? tab : "eq";
    renderFxPanel();
    updateAllStrips();
    try {
      els.fxPanel.scrollIntoView({ block: "nearest", behavior: "smooth" });
    } catch (_) {}
  }

  function closeFx() {
    state.fxTarget = null;
    els.fxBody.innerHTML = "";
    els.fxTabs.innerHTML = "";
    els.fxPanel.classList.add("hidden");
    updateAllStrips();
  }

  function renderFxPanel() {
    const target = state.fxTarget;
    if (!target) {
      els.fxPanel.classList.add("hidden");
      return;
    }
    const info = targetLabel(target);
    els.fxPanel.classList.remove("hidden");
    els.fxDot.style.background = info.color;
    els.fxDot.style.boxShadow = `0 0 10px ${info.color}`;
    els.fxTitle.textContent = `Efectos · ${info.label}`;
    els.fxSubtitle.textContent =
      target.kind === "master"
        ? "Cadena: EQ → Compresor → Ganancia → Limitador"
        : "Cadena: EQ → Compresor → Delay → Reverb → Fader";
    const tabs = FX_TABS[target.kind] || [];
    if (!tabs.some((t) => t.id === state.fxTab)) state.fxTab = "eq";
    els.fxTabs.innerHTML = "";
    for (const tab of tabs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fx-tab" + (tab.id === state.fxTab ? " active" : "");
      btn.textContent = tab.label;
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", tab.id === state.fxTab ? "true" : "false");
      btn.addEventListener("click", () => {
        state.fxTab = tab.id;
        renderFxPanel();
      });
      els.fxTabs.append(btn);
    }
    renderFxBody(target, state.fxTab);
  }

  // ---------- perillas (estilo hardware) ----------

  const SVG_NS = "http://www.w3.org/2000/svg";

  function ensureKnobDefs() {
    if (document.getElementById("knobDefs")) return;
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.id = "knobDefs";
    svg.setAttribute("class", "knob-defs");
    svg.setAttribute("aria-hidden", "true");
    const defs = document.createElementNS(SVG_NS, "defs");
    const grad = document.createElementNS(SVG_NS, "radialGradient");
    grad.id = "knobGrad";
    grad.setAttribute("cx", "0.35");
    grad.setAttribute("cy", "0.3");
    grad.setAttribute("r", "0.9");
    for (const [offset, color] of [
      ["0", "#4d5468"],
      ["0.55", "#262c3a"],
      ["1", "#10141c"],
    ]) {
      const stop = document.createElementNS(SVG_NS, "stop");
      stop.setAttribute("offset", offset);
      stop.setAttribute("stop-color", color);
      grad.append(stop);
    }
    defs.append(grad);
    svg.append(defs);
    document.body.append(svg);
  }

  function knobArcPath(a1, a2) {
    const r = 33;
    const p = (a) => {
      const rad = (a * Math.PI) / 180;
      return `${(40 + r * Math.sin(rad)).toFixed(2)} ${(40 - r * Math.cos(rad)).toFixed(2)}`;
    };
    const large = Math.abs(a2 - a1) > 180 ? 1 : 0;
    return `M ${p(a1)} A ${r} ${r} 0 ${large} 1 ${p(a2)}`;
  }

  function makeKnob(opts) {
    ensureKnobDefs();
    const { label, title, min, max, step, value, format, bipolar = false, onChange, onReset } = opts;
    const range = max - min;
    const angleOf = (v) => -135 + ((v - min) / range) * 270;
    const clampVal = (v) => {
      v = Math.round((clamp(v, min, max) - min) / step) * step + min;
      return +v.toFixed(4);
    };
    let current = clampVal(value);

    const el = document.createElement("div");
    el.className = "knob";
    el.tabIndex = 0;
    el.setAttribute("role", "slider");
    el.setAttribute("aria-label", title || label);
    el.setAttribute("aria-valuemin", String(min));
    el.setAttribute("aria-valuemax", String(max));
    el.setAttribute("aria-orientation", "vertical");

    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 80 80");
    const track = document.createElementNS(SVG_NS, "path");
    track.setAttribute("class", "knob-track");
    track.setAttribute("d", knobArcPath(-135, 135));
    const arc = document.createElementNS(SVG_NS, "path");
    arc.setAttribute("class", "knob-arc");
    const body = document.createElementNS(SVG_NS, "circle");
    body.setAttribute("class", "knob-body");
    body.setAttribute("cx", "40");
    body.setAttribute("cy", "40");
    body.setAttribute("r", "23");
    const pointer = document.createElementNS(SVG_NS, "g");
    pointer.setAttribute("class", "knob-pointer-g");
    const line = document.createElementNS(SVG_NS, "line");
    line.setAttribute("class", "knob-pointer");
    line.setAttribute("x1", "40");
    line.setAttribute("y1", "19");
    line.setAttribute("x2", "40");
    line.setAttribute("y2", "28");
    pointer.append(line);
    svg.append(track, arc, body, pointer);

    const lab = document.createElement("span");
    lab.className = "knob-label";
    lab.textContent = label;
    const out = document.createElement("output");
    out.className = "knob-value";
    el.append(svg, lab, out);

    function draw() {
      const ang = angleOf(current);
      const zeroA = bipolar ? angleOf(clamp(0, min, max)) : -135;
      const a1 = Math.min(zeroA, ang);
      const a2 = Math.max(zeroA, ang);
      arc.setAttribute("d", a2 - a1 < 0.4 ? "" : knobArcPath(a1, a2));
      pointer.setAttribute("transform", `rotate(${ang.toFixed(2)} 40 40)`);
      out.textContent = format(current);
      el.setAttribute("aria-valuenow", String(current));
      el.setAttribute("aria-valuetext", format(current));
    }

    function commit(v) {
      current = clampVal(v);
      draw();
      if (onChange) onChange(current);
    }

    let dragging = false;
    let y0 = 0;
    let v0 = 0;
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      dragging = true;
      y0 = e.clientY;
      v0 = current;
      try {
        el.setPointerCapture(e.pointerId);
      } catch (_) {}
      el.classList.add("dragging");
      e.preventDefault();
    });
    el.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      let dv = ((y0 - e.clientY) / 150) * range;
      if (e.shiftKey) dv *= 0.2;
      commit(v0 + dv);
    });
    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove("dragging");
      try {
        el.releasePointerCapture(e.pointerId);
      } catch (_) {}
    };
    el.addEventListener("pointerup", endDrag);
    el.addEventListener("pointercancel", endDrag);
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        commit(current + (e.deltaY < 0 ? step : -step));
      },
      { passive: false }
    );
    el.addEventListener("keydown", (e) => {
      const deltas = {
        ArrowUp: step,
        ArrowRight: step,
        ArrowDown: -step,
        ArrowLeft: -step,
        PageUp: step * 10,
        PageDown: -step * 10,
      };
      if (Object.prototype.hasOwnProperty.call(deltas, e.key)) {
        e.preventDefault();
        commit(current + deltas[e.key]);
      } else if (e.key === "Home") {
        e.preventDefault();
        commit(min);
      } else if (e.key === "End") {
        e.preventDefault();
        commit(max);
      }
    });
    el.addEventListener("dblclick", () => {
      if (onReset) onReset();
    });

    draw();
    return {
      el,
      set(v) {
        current = clampVal(v);
        draw();
      },
      get value() {
        return current;
      },
    };
  }

  // ---------- curva de respuesta del EQ ----------

  let eqCurveCtx = null;

  function eqResponseBands(fx) {
    if (!eqCurveCtx) {
      const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      eqCurveCtx = new OC(1, 128, 44100);
    }
    const n = 140;
    const freqs = new Float32Array(n);
    for (let i = 0; i < n; i++) freqs[i] = 20 * Math.pow(1000, i / (n - 1));
    const mk = (type, f, gain, q) => {
      const b = eqCurveCtx.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      if (gain != null) b.gain.value = gain;
      if (q != null) b.Q.value = q;
      return b;
    };
    const nodes = [
      mk("highpass", clamp(Number(fx.hp) || 20, 20, 400), null, -3.0103),
      mk("lowshelf", clamp(Number(fx.low.freq) || 100, 30, 400), clamp(Number(fx.low.gain) || 0, -15, 15)),
      mk(
        "peaking",
        clamp(Number(fx.mid1.freq) || 500, 150, 2000),
        clamp(Number(fx.mid1.gain) || 0, -15, 15),
        clamp(Number(fx.mid1.q) || 1, 0.4, 4)
      ),
      mk(
        "peaking",
        clamp(Number(fx.mid2.freq) || 2500, 800, 8000),
        clamp(Number(fx.mid2.gain) || 0, -15, 15),
        clamp(Number(fx.mid2.q) || 1, 0.4, 4)
      ),
      mk("highshelf", clamp(Number(fx.high.freq) || 8000, 3000, 16000), clamp(Number(fx.high.gain) || 0, -15, 15)),
    ];
    return nodes.map((b) => {
      const mag = new Float32Array(n);
      const phase = new Float32Array(n);
      b.getFrequencyResponse(freqs, mag, phase);
      const dbs = new Float32Array(n);
      for (let i = 0; i < n; i++) dbs[i] = 20 * Math.log10(Math.max(mag[i], 1e-6));
      return dbs;
    });
  }

  function drawEqCurve(canvas, fx) {
    if (!canvas || !canvas.isConnected || !fx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const dbRange = 18;
    const xOf = (f) => (Math.log(f / 20) / Math.log(1000)) * w;
    const yOf = (db) => h / 2 - (db / dbRange) * (h / 2 - 7);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.setLineDash([3, 5]);
    for (const db of [-12, -6, 6, 12]) {
      ctx.beginPath();
      ctx.moveTo(0, yOf(db));
      ctx.lineTo(w, yOf(db));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.beginPath();
    ctx.moveTo(0, yOf(0));
    ctx.lineTo(w, yOf(0));
    ctx.stroke();
    ctx.font = "9px Inter, system-ui, sans-serif";
    ctx.fillStyle = "rgba(154,166,189,0.75)";
    for (const [f, text] of [
      [100, "100"],
      [1000, "1k"],
      [10000, "10k"],
    ]) {
      const x = xOf(f);
      ctx.strokeStyle = "rgba(255,255,255,0.05)";
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
      ctx.fillText(text, Math.min(x + 3, w - 18), h - 4);
    }
    const bands = eqResponseBands(fx);
    for (const dbs of bands) {
      let peak = 0;
      for (let i = 0; i < dbs.length; i++) peak = Math.max(peak, Math.abs(dbs[i]));
      if (peak < 0.08) continue;
      ctx.strokeStyle = "rgba(255,255,255,0.18)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < dbs.length; i++) {
        const x = xOf(20 * Math.pow(1000, i / (dbs.length - 1)));
        const y = clamp(yOf(dbs[i]), 2, h - 2);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    const total = new Float32Array(bands[0].length);
    for (const dbs of bands) for (let i = 0; i < dbs.length; i++) total[i] += dbs[i];
    ctx.strokeStyle = "#ffb454";
    ctx.lineWidth = 2;
    ctx.shadowColor = "rgba(255,180,84,0.55)";
    ctx.shadowBlur = 7;
    ctx.beginPath();
    for (let i = 0; i < total.length; i++) {
      const x = xOf(20 * Math.pow(1000, i / (total.length - 1)));
      const y = clamp(yOf(total[i]), 2, h - 2);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  function renderFxBody(target, module) {
    els.fxBody.innerHTML = "";
    const fx = getFx(target);
    const kind = target.kind;
    const isOut = module === "out";
    const mod = isOut ? fx : fx[module];

    const toolbar = document.createElement("div");
    toolbar.className = "fx-toolbar";
    if (!isOut) {
      const toggle = document.createElement("label");
      toggle.className = "fx-toggle";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "fx-switch";
      cb.id = "fxEnableToggle";
      cb.checked = !!mod.enabled;
      const span = document.createElement("span");
      span.textContent = "Módulo activo";
      cb.addEventListener("change", () => {
        mod.enabled = cb.checked;
        syncFxLive(target, module, { immediate: true });
        updateAllStrips();
      });
      toggle.append(cb, span);
      toolbar.append(toggle);
    } else {
      const info = document.createElement("span");
      info.className = "fx-subtitle";
      info.textContent = "EQ → Compresor → Ganancia → Limitador (−1 dBFS)";
      toolbar.append(info);
    }

    const presetWrap = document.createElement("div");
    presetWrap.className = "fx-presets";
    const presets = (PRESETS[kind] && PRESETS[kind][module]) || [];
    if (presets.length) {
      const lbl = document.createElement("span");
      lbl.className = "fx-presets-label";
      lbl.textContent = "Preajustes:";
      presetWrap.append(lbl);
      for (const preset of presets) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "fx-preset";
        btn.textContent = preset.name;
        btn.addEventListener("click", () => applyFxPreset(target, module, preset.values));
        presetWrap.append(btn);
      }
    }
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "fx-preset reset";
    resetBtn.textContent = "Restablecer";
    resetBtn.title = "Volver este módulo a sus valores iniciales";
    resetBtn.addEventListener("click", () => resetFxModule(target, module));
    presetWrap.append(resetBtn);
    toolbar.append(presetWrap);
    els.fxBody.append(toolbar);

    if (module === "comp") {
      const red = document.createElement("div");
      red.className = "fx-reduction";
      const redHead = document.createElement("div");
      redHead.className = "fx-reduction-head";
      const redLbl = document.createElement("span");
      redLbl.textContent = "Reducción de ganancia en vivo";
      const redVal = document.createElement("strong");
      redVal.id = "fxReductionText";
      redVal.textContent = "0.0 dB";
      redHead.append(redLbl, redVal);
      const track = document.createElement("div");
      track.className = "meter-track fx-led";
      const fill = document.createElement("div");
      fill.className = "meter-fill";
      fill.id = "fxReductionFill";
      track.append(fill);
      red.append(redHead, track);
      els.fxBody.append(red);
    }

    const rack = document.createElement("div");
    rack.className = "fx-rack";
    els.fxBody.append(rack);

    let curve = null;
    if (module === "eq") {
      curve = document.createElement("canvas");
      curve.id = "fxEqCurve";
      curve.className = "fx-curve";
      curve.setAttribute("role", "img");
      curve.setAttribute("aria-label", "Curva de respuesta del EQ en tiempo real");
      rack.append(curve);
    }

    const sections = document.createElement("div");
    sections.className = "fx-sections";
    const defaults = moduleDefaults(kind, module);
    for (const sec of FX_LAYOUT[module] || []) {
      const box = document.createElement("div");
      box.className = "fx-section";
      const st = document.createElement("div");
      st.className = "fx-section-title";
      st.textContent = sec.title;
      box.append(st);
      const row = document.createElement("div");
      row.className = "knob-row";
      for (const path of sec.fields) {
        const field = fieldOf(module, path);
        const knob = makeKnob({
          label: field.k,
          title: `${field.label} · ${targetLabel(target).label}`,
          min: field.min,
          max: field.max,
          step: field.step,
          value: Number(getPath(mod, field.path)),
          format: (v) => fmtFieldValue(field, v),
          bipolar: field.min < 0 && field.max > 0,
          onChange: (v) => {
            setPath(mod, field.path, v);
            syncFxLive(target, module);
            if (module === "out") updateMasterStrip(true);
            updateAllStrips();
            if (module === "eq") drawEqCurve(curve, fx.eq);
          },
          onReset: () => {
            const dv = getPath(defaults, path);
            setPath(mod, path, dv);
            knob.set(dv);
            syncFxLive(target, module, { immediate: true });
            updateAllStrips();
            if (module === "eq") drawEqCurve(curve, fx.eq);
          },
        });
        row.append(knob.el);
      }
      box.append(row);
      sections.append(box);
    }
    rack.append(sections);

    if (module === "delay") {
      const checkRow = document.createElement("label");
      checkRow.className = "fx-check fx-check-row";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "fx-switch";
      cb.id = "fxPingpong";
      cb.checked = !!mod.pingpong;
      const span = document.createElement("span");
      span.textContent = "Ping-pong: los ecos rebotan alternando izquierda y derecha";
      cb.addEventListener("change", () => {
        mod.pingpong = cb.checked;
        syncFxLive(target, "delay");
        updateAllStrips();
      });
      checkRow.append(cb, span);
      els.fxBody.append(checkRow);
    }

    const note = document.createElement("p");
    note.className = "fx-note";
    if (module === "eq") {
      note.textContent =
        "Cadena del EQ: pasa-altos → graves → medios 1 → medios 2 → agudos. Los cambios se escuchan al instante, sin cortar la reproducción.";
    } else if (module === "comp") {
      note.textContent =
        kind === "master"
          ? "Compresión de bus antes de la ganancia general y el limitador."
          : "El compresor de la vista previa aplica automáticamente una compensación de ganancia; usá “Compensación extra” si querés más nivel. La exportación replica la misma cadena.";
    } else if (module === "delay") {
      note.textContent =
        "El delay tiene su propia mezcla seco/efecto; el fader de la pista sigue funcionando después de todos los efectos. La cola se corta al final del tema.";
    } else if (module === "reverb") {
      note.textContent =
        "La reverb usa una respuesta al impulso generada localmente (la misma en la vista previa y en la exportación). La cola se corta al final del tema.";
    } else if (module === "out") {
      note.textContent =
        "El limitador trabaja siempre a −1 dBFS al final de la cadena. Si activás “Normalizar la mezcla final” en Exportar, el volumen se mide y ajusta recién al exportar: la vista previa no cambia.";
    }
    if (note.textContent) rack.append(note);
    if (module === "eq" && curve) {
      drawEqCurve(curve, fx.eq);
      if (renderFxBody._curveRo) renderFxBody._curveRo.disconnect();
      renderFxBody._curveRo = new ResizeObserver(() => {
        const f = getFx(target);
        if (f) drawEqCurve(curve, f.eq);
      });
      renderFxBody._curveRo.observe(curve);
    }
  }

  function applyFxPreset(target, module, values) {
    const fx = getFx(target);
    if (module === "out") {
      fx.gain = 0;
    } else {
      const next = { ...moduleDefaults(target.kind, module), enabled: true };
      for (const [key, value] of Object.entries(values)) setPath(next, key, value);
      fx[module] = next;
    }
    syncFxLive(target, module, { immediate: true });
    updateAllStrips();
    renderFxPanel();
  }

  function resetFxModule(target, module) {
    const fx = getFx(target);
    if (module === "out") fx.gain = 0;
    else fx[module] = moduleDefaults(target.kind, module);
    syncFxLive(target, module, { immediate: true });
    updateAllStrips();
    renderFxPanel();
  }

  // ---------- canvas ----------

  function resizeCanvas() {
    const canvas = els.stemsCanvas;
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(240, Math.round(rect.width));
    const H = 264;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.height = `${H}px`;
    state.canvas = { W, H, dpr };
    drawWaveform();
  }

  function roundRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function buildWaveLayer() {
    if (!state.canvas) return;
    const { W, H, dpr } = state.canvas;
    const layer = state.waveLayer || (state.waveLayer = document.createElement("canvas"));
    layer.width = Math.round(W * dpr);
    layer.height = Math.round(H * dpr);
    const ctx = layer.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#0c1018";
    ctx.fillRect(0, 0, W, H);

    const duration = state.session ? state.session.duration : 0;
    const TOP = 24;
    const BOTTOM = 8;
    const GAP = 8;
    const laneH = (H - TOP - BOTTOM - GAP * (STEMS.length - 1)) / STEMS.length;

    // time ruler
    ctx.font = "600 10px Inter, system-ui, sans-serif";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    if (duration > 0) {
      const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
      const step = steps.find((s) => (s / duration) * W >= 74) || 3600;
      for (let t = 0; t <= duration + 0.001; t += step) {
        const x = (t / duration) * W;
        ctx.fillStyle = "rgba(255,255,255,0.16)";
        ctx.fillRect(Math.round(x), 16, 1, 8);
        ctx.fillStyle = "#8794ac";
        const label = fmtTime(t);
        const tw = ctx.measureText(label).width;
        let tx = x + 4;
        if (tx + tw > W - 4) tx = x - tw - 4;
        ctx.fillText(label, Math.max(4, tx), 12);
      }
    }

    for (let i = 0; i < STEMS.length; i++) {
      const meta = STEMS[i];
      const y0 = TOP + i * (laneH + GAP);
      const cy = y0 + laneH / 2;

      ctx.fillStyle = "rgba(255,255,255,0.024)";
      roundRect(ctx, 0, y0, W, laneH, 8);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.05)";
      ctx.fillRect(0, cy, W, 1);

      const peaks = state.peaks && state.peaks.stems && state.peaks.stems[meta.key];
      if (peaks && peaks.length) {
        const n = peaks.length;
        const barW = W / n;
        const half = laneH / 2 - 4;
        ctx.fillStyle = meta.color;
        ctx.globalAlpha = 0.86;
        for (let b = 0; b < n; b++) {
          const v = peaks[b] || 0;
          const h = Math.max(1, v * half);
          ctx.fillRect(b * barW, cy - h, Math.max(1, barW - 0.5), h * 2);
        }
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        ctx.fillRect(0, cy, W, 1);
      }

      // lane label pill
      const label = meta.label;
      ctx.font = "700 10.5px Inter, system-ui, sans-serif";
      const tw = ctx.measureText(label).width;
      const pillW = tw + 22;
      ctx.fillStyle = "rgba(10,14,21,0.82)";
      roundRect(ctx, 6, y0 + 5, pillW, 18, 6);
      ctx.fill();
      ctx.fillStyle = meta.color;
      ctx.beginPath();
      ctx.arc(15, y0 + 14, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f4f6fb";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 22, y0 + 14.5);

      const info = stemInfo(meta.key);
      if (info && info.lufs != null) {
        ctx.font = "600 10px Inter, system-ui, sans-serif";
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        const lufsLabel = `${Number(info.lufs).toFixed(1)} LUFS`;
        const lw = ctx.measureText(lufsLabel).width;
        ctx.fillStyle = "rgba(10,14,21,0.78)";
        roundRect(ctx, W - 6 - lw - 12, y0 + 5, lw + 12, 18, 6);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.68)";
        ctx.fillText(lufsLabel, W - 12, y0 + 14.5);
        ctx.textAlign = "left";
      }
    }
  }

  function paintCanvas() {
    if (!state.canvas) return;
    const canvas = els.stemsCanvas;
    const ctx = canvas.getContext("2d");
    const { W, H, dpr } = state.canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (state.waveLayer) {
      ctx.drawImage(state.waveLayer, 0, 0);
    }
    const duration = state.session ? state.session.duration : 0;
    if (duration > 0) {
      const x = clamp((state.currentTime / duration) * W, 0, W);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.strokeStyle = "rgba(255,255,255,0.92)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(x - 6, 0);
      ctx.lineTo(x + 6, 0);
      ctx.lineTo(x, 8);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawWaveform() {
    if (!state.canvas) return;
    buildWaveLayer();
    paintCanvas();
  }

  function canvasTime(e) {
    const rect = els.stemsCanvas.getBoundingClientRect();
    const x = clamp(e.clientX - rect.left, 0, rect.width);
    return (x / rect.width) * (state.session ? state.session.duration : 0);
  }

  // ---------- export ----------

  async function startExport() {
    if (!state.session || state.exporting) return;
    if (!isStemsReady()) {
      toast("Esperá a que terminen de separarse las pistas.");
      return;
    }
    const formats = [];
    if (els.fmtWav.checked) formats.push("wav");
    if (els.fmtMp3.checked) formats.push("mp3");
    if (els.fmtMp4.checked && state.session.has_video) formats.push("mp4");
    if (!formats.length) {
      toast("Elegí al menos un formato (WAV, MP3 o MP4).", "error");
      return;
    }
    state.exporting = true;
    els.exportBtn.disabled = true;
    els.exportDone.classList.add("hidden");
    els.exportProgress.classList.remove("hidden");
    els.progressFill.style.width = "0%";
    els.progressLabel.textContent = "Preparando la mezcla…";
    try {
      const res = await apiJson("/api/export", {
        method: "POST",
        body: {
          session_id: state.session.id,
          gains: state.gains,
          muted: state.muted,
          solo: state.solo,
          normalize: els.normalizeToggle.checked,
          target: Number(els.targetSelect.value),
          formats,
          output_dir: state.outputDir,
          effects: state.effects,
        },
      });
      state.exportJobId = res.job_id;
      pollExport(res.job_id);
    } catch (err) {
      exportFailed(err.message);
    }
  }

  function pollExport(jobId) {
    const tick = async () => {
      try {
        const job = await apiJson(`/api/jobs/${jobId}`);
        if (job.status === "running") {
          const pct = Math.max(2, Number(job.percent) || 0);
          els.progressFill.style.width = `${pct}%`;
          els.progressLabel.textContent = `${job.stage || "Exportando"}… ${Math.round(pct)}%`;
          setTimeout(tick, 500);
        } else if (job.status === "done") {
          els.progressFill.style.width = "100%";
          finishExport(job);
        } else {
          exportFailed(job.error || "No se pudo exportar la mezcla.");
        }
      } catch (err) {
        exportFailed(err.message);
      }
    };
    tick();
  }

  const FORMAT_LABELS = {
    wav: "WAV 24 bits · 44.1 kHz",
    mp3: "MP3 320 kbps · 44.1 kHz",
    mp4: "MP4 con video original · AAC 192 kbps",
  };

  function finishExport(job) {
    state.exporting = false;
    state.exportJobId = null;
    els.exportProgress.classList.add("hidden");
    els.exportBtn.disabled = false;
    els.exportDone.classList.remove("hidden");
    state.lastExportDir = job.output_dir;
    els.doneSummary.textContent = `¡Listo! La mezcla se guardó en ${job.output_dir}`;
    els.doneList.innerHTML = "";
    for (const out of job.outputs || []) {
      const li = document.createElement("li");
      const strong = document.createElement("strong");
      strong.textContent = out.file;
      strong.title = out.path || out.file;
      const meta = document.createElement("span");
      const label = FORMAT_LABELS[out.format] || out.format.toUpperCase();
      meta.textContent = `${label}${out.size_bytes ? ` · ${fmtBytes(out.size_bytes)}` : ""}`;
      li.append(strong, meta);
      els.doneList.append(li);
    }
    let note = "Sin normalización final: se respetaron los faders tal cual.";
    if (job.target != null) {
      if (job.mix_lufs_before != null) {
        note = `Mezcla normalizada a ${job.target} LUFS (venía en ${Number(job.mix_lufs_before).toFixed(
          1
        )} LUFS, ajuste ${fmtDb(Number(job.master_gain_db) || 0)}).`;
      } else {
        note = `Mezcla normalizada a ${job.target} LUFS.`;
      }
    }
    const liNote = document.createElement("li");
    const noteSpan = document.createElement("span");
    noteSpan.textContent = note;
    liNote.append(noteSpan);
    els.doneList.append(liNote);
    toast("Mezcla exportada.");
  }

  function exportFailed(message) {
    state.exporting = false;
    state.exportJobId = null;
    els.exportProgress.classList.add("hidden");
    els.exportBtn.disabled = false;
    toast(message, "error", 7000);
  }

  async function openFolder() {
    const path = state.lastExportDir || state.outputDir;
    if (!path) return;
    try {
      await apiJson("/api/open-folder", { method: "POST", body: { path } });
    } catch (err) {
      toast(err.message, "error");
    }
  }

  async function changeFolder() {
    try {
      const res = await apiJson("/api/choose-folder", {
        method: "POST",
        body: { start: state.outputDir || state.session?.default_output_dir || "" },
      });
      if (res.path) {
        state.outputDir = res.path;
        els.outputDir.textContent = res.path;
        els.outputDir.title = res.path;
      }
    } catch (err) {
      toast(err.message, "error");
    }
  }

  // ---------- events ----------

  function bindEvents() {
    els.pickBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      els.fileInput.click();
    });
    els.dropzone.addEventListener("click", (e) => {
      if (e.target.closest("#pickBtn") || e.target.closest("input")) return;
      els.fileInput.click();
    });
    els.dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        els.fileInput.click();
      }
    });
    els.fileInput.addEventListener("change", () => {
      const file = els.fileInput.files && els.fileInput.files[0];
      els.fileInput.value = "";
      if (file) uploadFile(file);
    });
    els.dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      els.dropzone.classList.add("dragover");
    });
    els.dropzone.addEventListener("dragleave", () => {
      els.dropzone.classList.remove("dragover");
    });
    els.dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      els.dropzone.classList.remove("dragover");
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) uploadFile(file);
    });
    document.addEventListener("dragover", (e) => e.preventDefault());
    document.addEventListener("drop", (e) => {
      e.preventDefault();
      if (state.session) return;
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) {
        els.dropzone.classList.remove("dragover");
        uploadFile(file);
      }
    });

    els.changeSourceBtn.addEventListener("click", resetToDrop);
    els.retrySepBtn.addEventListener("click", () => {
      els.sepError.classList.add("hidden");
      if (state.session) startSeparation();
    });

    els.playBtn.addEventListener("click", togglePlay);
    els.stopBtn.addEventListener("click", () => pausePlayback(true));

    els.stemsCanvas.addEventListener("pointerdown", (e) => {
      if (!state.stemsLoaded) return;
      try {
        els.stemsCanvas.setPointerCapture(e.pointerId);
      } catch (_) {}
      state.draggingTime = true;
      seekTo(canvasTime(e));
    });
    els.stemsCanvas.addEventListener("pointermove", (e) => {
      if (!state.draggingTime || !state.stemsLoaded) return;
      seekTo(canvasTime(e));
    });
    const endDrag = (e) => {
      if (!state.draggingTime) return;
      state.draggingTime = false;
      try {
        els.stemsCanvas.releasePointerCapture(e.pointerId);
      } catch (_) {}
    };
    els.stemsCanvas.addEventListener("pointerup", endDrag);
    els.stemsCanvas.addEventListener("pointercancel", endDrag);

    els.autoLevelBtn.addEventListener("click", autoLevel);
    els.resetMixBtn.addEventListener("click", resetMix);
    els.fxCloseBtn.addEventListener("click", closeFx);

    els.changeFolderBtn.addEventListener("click", changeFolder);
    els.normalizeToggle.addEventListener("change", () => {
      els.targetField.classList.toggle("hidden", !els.normalizeToggle.checked);
    });
    els.exportBtn.addEventListener("click", startExport);
    els.openFolderBtn.addEventListener("click", openFolder);

    document.addEventListener("keydown", (e) => {
      if (e.code !== "Space") return;
      const target = e.target;
      const tag = (target && target.tagName) || "";
      if (["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(tag) || (target && target.isContentEditable)) {
        return;
      }
      if (els.workspace.classList.contains("hidden")) return;
      e.preventDefault();
      if (state.stemsLoaded) togglePlay();
    });

    let resizeRaf = 0;
    window.addEventListener("resize", () => {
      if (!state.session || els.workspace.classList.contains("hidden")) return;
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => resizeCanvas());
    });
  }

  // ---------- init ----------

  bindEvents();
  loadStatus();
})();
