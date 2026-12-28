(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const els = {
    dropScreen: $("dropScreen"),
    dropzone: $("dropzone"),
    pickBtn: $("pickBtn"),
    fileInput: $("fileInput"),
    uploadProgress: $("uploadProgress"),
    uploadFill: $("uploadFill"),
    uploadLabel: $("uploadLabel"),
    workspace: $("workspace"),
    changeVideoBtn: $("changeVideoBtn"),
    player: $("player"),
    previewWarning: $("previewWarning"),
    metaName: $("metaName"),
    metaDuration: $("metaDuration"),
    metaResolution: $("metaResolution"),
    metaFps: $("metaFps"),
    metaAudio: $("metaAudio"),
    addCutBtn: $("addCutBtn"),
    detectBtn: $("detectBtn"),
    sensitivitySelect: $("sensitivitySelect"),
    deleteCutBtn: $("deleteCutBtn"),
    currentTimeLabel: $("currentTimeLabel"),
    totalTimeLabel: $("totalTimeLabel"),
    waveform: $("waveform"),
    waveLoading: $("waveLoading"),
    enhanceToggle: $("enhanceToggle"),
    audioControls: $("audioControls"),
    audioMode: $("audioMode"),
    targetSelect: $("targetSelect"),
    loudnessBox: $("loudnessBox"),
    exportWavToggle: $("exportWavToggle"),
    exportMp3Toggle: $("exportMp3Toggle"),
    pickAudioBtn: $("pickAudioBtn"),
    audioFileName: $("audioFileName"),
    audioCheckBox: $("audioCheckBox"),
    muxControls: $("muxControls"),
    muxSongSelect: $("muxSongSelect"),
    muxMatchNote: $("muxMatchNote"),
    muxBtn: $("muxBtn"),
    muxProgress: $("muxProgress"),
    muxFill: $("muxFill"),
    muxLabel: $("muxLabel"),
    muxDone: $("muxDone"),
    muxSummary: $("muxSummary"),
    muxOpenFolderBtn: $("muxOpenFolderBtn"),
    segmentCount: $("segmentCount"),
    songList: $("songList"),
    outputDir: $("outputDir"),
    changeFolderBtn: $("changeFolderBtn"),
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

  const WAVE_H = 250;
  const FILM_TOP = 8;
  const FILM_H = 64;
  const WAVE_TOP = 102;
  const WAVE_BOTTOM_PAD = 24;
  const SENSITIVITY = {
    sensible: { min_gap: 0.7, threshold_drop: 20 },
    normal: { min_gap: 1.2, threshold_drop: 25 },
    estricta: { min_gap: 2.0, threshold_drop: 32 },
  };

  const state = {
    video: null,
    duration: 0,
    cuts: [],
    names: [],
    discards: [],
    peaks: [],
    thumbs: [],
    hasAudio: false,
    selectedBoundary: null,
    draggingBoundary: null,
    dragTime: null,
    hoverBoundary: null,
    loudness: null,
    outputDir: "",
    exporting: false,
    jobId: null,
    pollTimer: null,
    lastOutputDir: "",
    dpr: 1,
    waveCache: null,
    activeSong: -1,
    rafActive: false,
    busyPick: false,
    toastTimer: null,
    peaksLoading: false,
    importedAudio: null,
    audioCheck: null,
    audioBusy: false,
    muxing: false,
    muxJobId: null,
    muxTimer: null,
    muxTarget: 0,
    muxCheckTimer: null,
    lastMuxDir: "",
  };

  // ---------- utils ----------

  function fmtTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
    const total = Math.floor(seconds + 0.0001);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function fmtDuration(seconds) {
    if (seconds >= 60) {
      const m = Math.floor(seconds / 60);
      const s = Math.round(seconds % 60);
      return `${m} min ${String(s).padStart(2, "0")} s`;
    }
    return `${seconds.toFixed(1)} s`;
  }

  function toast(message, type = "", ms = 4200) {
    els.toast.textContent = message;
    els.toast.className = "toast" + (type === "error" ? " error" : "");
    els.toast.classList.remove("hidden");
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => els.toast.classList.add("hidden"), ms);
  }

  async function apiJson(url, options = {}) {
    const opts = { ...options };
    if (opts.body && typeof opts.body === "object" && !(opts.body instanceof Blob)) {
      opts.body = JSON.stringify(opts.body);
      opts.headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
    }
    const res = await fetch(url, opts);
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    if (!res.ok) {
      throw new Error((data && data.error) || `Error del servidor (${res.status})`);
    }
    return data || {};
  }

  function boundaries() {
    return [0, ...state.cuts, state.duration];
  }

  function segmentCount() {
    return state.cuts.length + 1;
  }

  function ensureNames() {
    const count = segmentCount();
    while (state.names.length < count) {
      state.names.push(`Canción ${state.names.length + 1}`);
    }
    if (state.names.length > count) state.names.length = count;
    while (state.discards.length < count) {
      state.discards.push(false);
    }
    if (state.discards.length > count) state.discards.length = count;
  }

  function isAutoName(name) {
    const value = (name || "").trim();
    return !value || /^Canción\s+\d+$/i.test(value);
  }

  function getSegments() {
    ensureNames();
    const b = boundaries();
    const segments = [];
    for (let i = 0; i < b.length - 1; i++) {
      if (state.discards[i]) continue;
      segments.push({
        name: (state.names[i] || "").trim() || `Canción ${segments.length + 1}`,
        start: b[i],
        end: b[i + 1],
      });
    }
    return segments;
  }

  function renumberAutoNames() {
    ensureNames();
    let keptPos = 0;
    for (let i = 0; i < state.names.length; i++) {
      if (state.discards[i]) continue;
      keptPos++;
      if (isAutoName(state.names[i])) {
        state.names[i] = `Canción ${keptPos}`;
      }
    }
  }

  // ---------- open / reset ----------

  async function openVideo(video) {
    state.video = video;
    state.duration = Number(video.duration) || 0;
    state.cuts = [];
    state.names = ["Canción 1"];
    state.discards = [false];
    state.peaks = [];
    state.thumbs = [];
    state.hasAudio = !!video.has_audio;
    state.selectedBoundary = null;
    state.draggingBoundary = null;
    state.dragTime = null;
    state.loudness = null;
    state.outputDir = video.default_output_dir || "";
    state.jobId = null;
    state.exporting = false;
    state.lastOutputDir = "";
    state.waveCache = null;
    state.activeSong = -1;
    state.peaksLoading = false;
    if (state.pollTimer) clearTimeout(state.pollTimer);
    state.pollTimer = null;
    if (state.muxTimer) clearTimeout(state.muxTimer);
    state.muxTimer = null;
    state.muxJobId = null;
    state.muxing = false;
    state.importedAudio = null;
    state.audioCheck = null;
    state.audioBusy = false;
    state.muxTarget = 0;
    state.lastMuxDir = "";

    els.dropScreen.classList.add("hidden");
    els.workspace.classList.remove("hidden");
    els.changeVideoBtn.classList.remove("hidden");
    els.player.src = `/api/video/${video.id}/file`;
    els.player.load();
    els.previewWarning.classList.add("hidden");

    els.metaName.textContent = video.name;
    els.metaName.title = video.name;
    els.metaDuration.textContent = fmtTime(state.duration);
    els.metaResolution.textContent = `${video.width}×${video.height}`;
    els.metaFps.textContent = video.fps ? `${video.fps} fps` : "";
    els.metaFps.classList.toggle("hidden", !video.fps);
    els.metaAudio.textContent = video.has_audio
      ? `Audio ${video.audio_channels || "?"} can.`
      : "Sin audio";
    els.totalTimeLabel.textContent = fmtTime(state.duration);
    els.currentTimeLabel.textContent = "00:00";
    els.outputDir.textContent = state.outputDir;
    els.outputDir.title = state.outputDir;
    els.deleteCutBtn.classList.add("hidden");
    resetExportUI();
    resetExternalAudioUI();
    renderSongList();
    renderLoudnessBox();
    updateTimeLabels();

    // wait a frame so the canvas has its final size
    requestAnimationFrame(() => {
      setupCanvas();
      renderWaveform();
    });

    loadThumbs();
    if (!video.has_audio) {
      els.waveLoading.classList.add("hidden");
      toast("Este video no tiene pista de audio. Se puede cortar igual.");
    } else {
      loadPeaks();
      loadLoudness();
    }
  }

  function resetToDrop() {
    if (state.exporting || state.muxing) {
      toast("Esperá a que termine la exportación.");
      return;
    }
    if (state.pollTimer) clearTimeout(state.pollTimer);
    state.pollTimer = null;
    if (state.muxTimer) clearTimeout(state.muxTimer);
    state.muxTimer = null;
    state.muxJobId = null;
    state.muxing = false;
    state.importedAudio = null;
    state.audioCheck = null;
    state.audioBusy = false;
    state.lastMuxDir = "";
    state.video = null;
    state.duration = 0;
    state.cuts = [];
    state.names = [];
    state.discards = [];
    state.peaks = [];
    state.thumbs = [];
    state.loudness = null;
    state.selectedBoundary = null;
    state.draggingBoundary = null;
    state.dragTime = null;
    state.waveCache = null;
    state.jobId = null;
    state.exporting = false;
    els.player.pause();
    els.player.removeAttribute("src");
    els.player.load();
    els.workspace.classList.add("hidden");
    els.changeVideoBtn.classList.add("hidden");
    els.dropScreen.classList.remove("hidden");
  }

  async function loadPeaks() {
    if (!state.video) return;
    state.peaksLoading = true;
    els.waveLoading.classList.remove("hidden");
    const videoId = state.video.id;
    try {
      const data = await apiJson(`/api/video/${videoId}/peaks?bins=1600`);
      if (!state.video || state.video.id !== videoId) return;
      state.peaks = Array.isArray(data.peaks) ? data.peaks : [];
      state.hasAudio = data.has_audio !== false && state.peaks.length > 0;
    } catch (err) {
      if (!state.video || state.video.id !== videoId) return;
      state.peaks = [];
      toast(`No se pudo analizar el audio: ${err.message}`, "error", 6000);
    } finally {
      if (state.video && state.video.id === videoId) {
        state.peaksLoading = false;
        els.waveLoading.classList.add("hidden");
        renderWaveform();
      }
    }
  }

  async function loadThumbs() {
    if (!state.video) return;
    const videoId = state.video.id;
    try {
      const data = await apiJson(`/api/video/${videoId}/thumbs?count=16`);
      const urls = Array.isArray(data.thumbs) ? data.thumbs : [];
      const images = await Promise.all(
        urls.map(
          (url) =>
            new Promise((resolve) => {
              const img = new Image();
              img.onload = () => resolve(img);
              img.onerror = () => resolve(null);
              img.src = url;
            })
        )
      );
      if (!state.video || state.video.id !== videoId) return;
      state.thumbs = images.filter(Boolean);
      renderWaveform();
    } catch (_) {
      if (state.video && state.video.id === videoId) {
        state.thumbs = [];
        renderWaveform();
      }
    }
  }

  async function loadLoudness() {
    if (!state.video) return;
    const videoId = state.video.id;
    renderLoudnessBox();
    try {
      const data = await apiJson(`/api/video/${videoId}/loudness`);
      if (!state.video || state.video.id !== videoId) return;
      state.loudness = data;
    } catch (err) {
      if (!state.video || state.video.id !== videoId) return;
      state.loudness = { lufs: null, unavailable: true };
    }
    renderLoudnessBox();
  }

  // ---------- canvas / waveform ----------

  function setupCanvas() {
    if (!state.video) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(300, els.waveform.clientWidth || els.waveform.parentElement.clientWidth || 800);
    els.waveform.width = Math.round(width * dpr);
    els.waveform.height = Math.round(WAVE_H * dpr);
    state.dpr = dpr;
    state.waveCache = null;
  }

  function roundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function chooseTimeStep(duration) {
    const steps = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
    for (const s of steps) {
      if (duration / s <= 9) return s;
    }
    return 3600;
  }

  function buildWaveCache() {
    const dpr = state.dpr || 1;
    const W = els.waveform.width / dpr;
    const H = WAVE_H;
    const c = document.createElement("canvas");
    c.width = Math.round(W * dpr);
    c.height = Math.round(H * dpr);
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const top = WAVE_TOP;
    const bottom = H - WAVE_BOTTOM_PAD;
    const mid = (top + bottom) / 2;
    const waveHalf = (bottom - top) / 2;
    const duration = state.duration || 1;
    const b = boundaries();
    const count = b.length - 1;

    ctx.fillStyle = "#0b0f17";
    ctx.fillRect(0, 0, W, H);

    const filmBottom = FILM_TOP + FILM_H;

    // filmstrip preview of the video
    ctx.save();
    roundedRect(ctx, 0, FILM_TOP, W, FILM_H, 10);
    ctx.clip();
    ctx.fillStyle = "#0a0e15";
    ctx.fillRect(0, FILM_TOP, W, FILM_H);
    if (state.thumbs.length) {
      const n = state.thumbs.length;
      const slotW = W / n;
      for (let i = 0; i < n; i++) {
        const img = state.thumbs[i];
        const iw = img.naturalWidth || 320;
        const ih = img.naturalHeight || 180;
        const slotRatio = slotW / FILM_H;
        const imgRatio = iw / ih;
        let sx = 0;
        let sy = 0;
        let sw = iw;
        let sh = ih;
        if (imgRatio > slotRatio) {
          sw = ih * slotRatio;
          sx = (iw - sw) / 2;
        } else {
          sh = iw / slotRatio;
          sy = (ih - sh) / 2;
        }
        ctx.drawImage(img, sx, sy, sw, sh, i * slotW, FILM_TOP, slotW + 0.6, FILM_H);
      }
      const shade = ctx.createLinearGradient(0, FILM_TOP, 0, filmBottom);
      shade.addColorStop(0, "rgba(0,0,0,0.24)");
      shade.addColorStop(0.35, "rgba(0,0,0,0)");
      shade.addColorStop(1, "rgba(0,0,0,0.34)");
      ctx.fillStyle = shade;
      ctx.fillRect(0, FILM_TOP, W, FILM_H);
    } else {
      ctx.fillStyle = "rgba(154,166,189,0.62)";
      ctx.font = "600 12px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Cargando vistas previas del video…", W / 2, FILM_TOP + FILM_H / 2 + 1);
    }
    ctx.restore();
    ctx.strokeStyle = "rgba(255,255,255,0.10)";
    ctx.lineWidth = 1;
    roundedRect(ctx, 0.5, FILM_TOP + 0.5, W - 1, FILM_H - 1, 10);
    ctx.stroke();

    // segment backgrounds + numbered badges over the filmstrip
    let keptIndex = 0;
    for (let i = 0; i < count; i++) {
      const x0 = (b[i] / duration) * W;
      const x1 = (b[i + 1] / duration) * W;
      const segW = Math.max(0, x1 - x0);
      const discarded = !!state.discards[i];
      if (discarded) {
        ctx.fillStyle = "rgba(7,9,14,0.66)";
        ctx.fillRect(x0, 0, segW, H);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x0, FILM_TOP, segW, H - FILM_TOP - 4);
        ctx.clip();
        ctx.strokeStyle = "rgba(255,255,255,0.075)";
        ctx.lineWidth = 1;
        for (let hx = x0 - H; hx < x1 + H; hx += 11) {
          ctx.beginPath();
          ctx.moveTo(hx, H);
          ctx.lineTo(hx + H, 0);
          ctx.stroke();
        }
        ctx.restore();
        if (segW > 92) {
          ctx.font = "700 10px Inter, system-ui, sans-serif";
          ctx.fillStyle = "rgba(255,255,255,0.55)";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("TIEMPO MUERTO", (x0 + x1) / 2, (WAVE_TOP + bottom) / 2);
        }
      } else {
        keptIndex++;
        ctx.fillStyle = keptIndex % 2 === 0 ? "rgba(255,180,84,0.055)" : "rgba(124,199,255,0.04)";
        ctx.fillRect(x0, WAVE_TOP - 10, segW, bottom - WAVE_TOP + 20);
      }
      if (segW > 26) {
        const badge = discarded ? "✕" : String(keptIndex);
        ctx.font = "700 11px Inter, system-ui, sans-serif";
        const bw = Math.max(22, ctx.measureText(badge).width + 13);
        ctx.fillStyle = discarded ? "rgba(52,24,26,0.9)" : "rgba(10,14,21,0.78)";
        roundedRect(ctx, x0 + 6, FILM_TOP + 6, bw, 20, 6);
        ctx.fill();
        ctx.fillStyle = discarded ? "#ffb0a8" : "#f4f6fb";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(badge, x0 + 6 + bw / 2, FILM_TOP + 16.5);
      }
    }

    // time grid labels
    const step = chooseTimeStep(duration);
    ctx.font = "11px Inter, system-ui, sans-serif";
    ctx.textBaseline = "alphabetic";
    for (let t = 0; t <= duration + 0.001; t += step) {
      const x = Math.min(W, (t / duration) * W);
      ctx.strokeStyle = "rgba(255,255,255,0.055)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, top);
      ctx.lineTo(x + 0.5, bottom);
      ctx.stroke();
      ctx.fillStyle = "rgba(154,166,189,0.78)";
      if (t === 0) {
        ctx.textAlign = "left";
        ctx.fillText(fmtTime(t), 6, H - 6);
      } else if (t > duration - step * 0.25) {
        ctx.textAlign = "right";
        ctx.fillText(fmtTime(t), W - 6, H - 6);
      } else {
        ctx.textAlign = "center";
        ctx.fillText(fmtTime(t), x, H - 6);
      }
    }

    // baseline
    ctx.strokeStyle = "rgba(255,255,255,0.1)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, mid + 0.5);
    ctx.lineTo(W, mid + 0.5);
    ctx.stroke();

    const peaks = state.peaks;
    if (!state.hasAudio || !peaks.length) {
      ctx.fillStyle = "rgba(154,166,189,0.72)";
      ctx.font = "600 13px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        state.peaksLoading ? "Analizando audio…" : "Sin pista de audio",
        W / 2,
        mid + 4
      );
      return c;
    }

    // waveform bars, mirrored around the center line
    const barStep = W > 900 ? 3 : 2.5;
    const barW = Math.max(1.5, barStep - 1.2);
    const gradient = ctx.createLinearGradient(0, top, 0, bottom);
    gradient.addColorStop(0, "#ffd28f");
    gradient.addColorStop(0.5, "#ffb454");
    gradient.addColorStop(1, "#ff8a4c");

    const numBars = Math.max(1, Math.floor(W / barStep));
    for (let j = 0; j < numBars; j++) {
      const p0 = Math.floor((j / numBars) * peaks.length);
      const p1 = Math.max(p0 + 1, Math.floor(((j + 1) / numBars) * peaks.length));
      let val = 0;
      for (let k = p0; k < p1 && k < peaks.length; k++) {
        if (peaks[k] > val) val = peaks[k];
      }
      if (val <= 0) continue;
      const h = Math.max(1.4, Math.pow(val, 0.82) * waveHalf);
      const x = j * barStep;
      ctx.fillStyle = gradient;
      roundedRect(ctx, x, mid - h, barW, h * 2, Math.min(barW / 2, 1.2));
      ctx.fill();
    }
    return c;
  }

  function drawOverlay() {
    if (!state.video) return;
    const canvas = els.waveform;
    const dpr = state.dpr || 1;
    const W = canvas.width / dpr;
    const H = WAVE_H;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (state.waveCache) {
      ctx.drawImage(state.waveCache, 0, 0);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const duration = state.duration || 1;
    const top = WAVE_TOP;
    const bottom = H - WAVE_BOTTOM_PAD;
    const selected =
      state.draggingBoundary !== null ? state.draggingBoundary : state.selectedBoundary;

    // cut boundaries
    for (let i = 0; i < state.cuts.length; i++) {
      const isDragging = state.draggingBoundary === i;
      const isActive = i === selected;
      const t = isDragging && state.dragTime !== null ? state.dragTime : state.cuts[i];
      const x = Math.max(0, Math.min(W, (t / duration) * W));

      ctx.save();
      ctx.strokeStyle = isActive ? "#ffe0b3" : "#ff9a4c";
      ctx.lineWidth = isActive ? 2.4 : 1.6;
      if (isActive) {
        ctx.shadowColor = "rgba(255,180,84,0.8)";
        ctx.shadowBlur = 12;
      }
      ctx.beginPath();
      ctx.moveTo(x, FILM_TOP - 2);
      ctx.lineTo(x, bottom + 9);
      ctx.stroke();
      ctx.restore();

      // handle pill between the filmstrip and the waveform
      const hw = isActive ? 13 : 10;
      const hh = 18;
      const hy = FILM_TOP + FILM_H + 2;
      ctx.fillStyle = isActive ? "#ffe0b3" : "#ffb454";
      roundedRect(ctx, x - hw / 2, hy, hw, hh, 4);
      ctx.fill();
      ctx.strokeStyle = "rgba(45,28,8,0.8)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x - 2, hy + 5);
      ctx.lineTo(x - 2, hy + 13);
      ctx.moveTo(x + 2, hy + 5);
      ctx.lineTo(x + 2, hy + 13);
      ctx.stroke();

      if (isActive) {
        const label = fmtTime(t);
        ctx.font = "700 12px Inter, system-ui, sans-serif";
        const tw = ctx.measureText(label).width;
        const bx = Math.max(4, Math.min(W - tw - 16, x - tw / 2 - 8));
        const by = WAVE_TOP - 6;
        ctx.fillStyle = "rgba(24,31,46,0.96)";
        ctx.strokeStyle = "rgba(255,180,84,0.75)";
        ctx.lineWidth = 1;
        roundedRect(ctx, bx, by, tw + 16, 22, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#ffe0b3";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(label, bx + 8, by + 12);
      }
    }

    // playhead
    const t = els.player.currentTime || 0;
    const px = Math.max(0, Math.min(W, (t / duration) * W));
    ctx.save();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.6;
    ctx.shadowColor = "rgba(255,255,255,0.45)";
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.moveTo(px, FILM_TOP - 3);
    ctx.lineTo(px, bottom + 8);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.moveTo(px - 5, 2);
    ctx.lineTo(px + 5, 2);
    ctx.lineTo(px, 11);
    ctx.closePath();
    ctx.fill();
  }

  function renderWaveform() {
    if (!state.video) return;
    if (!els.waveform.width) setupCanvas();
    state.waveCache = buildWaveCache();
    drawOverlay();
  }

  function updateTimeLabels() {
    if (!state.video) return;
    els.currentTimeLabel.textContent = fmtTime(els.player.currentTime || 0);
    els.totalTimeLabel.textContent = fmtTime(state.duration);
  }

  function updateActiveSong() {
    if (!state.video) return;
    const b = boundaries();
    const t = els.player.currentTime || 0;
    let idx = 0;
    for (let i = 0; i < state.cuts.length; i++) {
      if (t >= state.cuts[i]) idx = i + 1;
    }
    if (idx >= b.length - 1) idx = b.length - 2;
    if (idx !== state.activeSong) {
      state.activeSong = idx;
      const items = els.songList.querySelectorAll(".song-item");
      items.forEach((item, i) => item.classList.toggle("playing", i === idx));
    }
  }

  function startPlayheadLoop() {
    if (state.rafActive) return;
    state.rafActive = true;
    const tick = () => {
      if (!state.video || els.player.paused || els.player.ended) {
        state.rafActive = false;
        updateTimeLabels();
        drawOverlay();
        updateActiveSong();
        return;
      }
      updateTimeLabels();
      drawOverlay();
      updateActiveSong();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // ---------- canvas interaction ----------

  function canvasCoords(clientX) {
    const rect = els.waveform.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
    return { x, width: rect.width || 1, time: (x / (rect.width || 1)) * state.duration };
  }

  function nearestBoundary(clientX) {
    if (!state.cuts.length || !state.duration) return null;
    const { x, width } = canvasCoords(clientX);
    let best = null;
    let bestDist = 11;
    for (let i = 0; i < state.cuts.length; i++) {
      const bx = (state.cuts[i] / state.duration) * width;
      const d = Math.abs(bx - x);
      if (d <= bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  function seekTo(time) {
    if (!state.video) return;
    const t = Math.max(0, Math.min(state.duration, time));
    els.player.currentTime = t;
    updateTimeLabels();
    drawOverlay();
    updateActiveSong();
  }

  function selectBoundary(index) {
    state.selectedBoundary = index;
    els.deleteCutBtn.classList.toggle("hidden", index === null);
  }

  els.waveform.addEventListener("pointerdown", (e) => {
    if (!state.video || !state.duration) return;
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    els.waveform.setPointerCapture(e.pointerId);
    const hit = nearestBoundary(e.clientX);
    if (hit !== null) {
      state.draggingBoundary = hit;
      state.dragTime = state.cuts[hit];
      selectBoundary(hit);
      drawOverlay();
    } else {
      selectBoundary(null);
      const { time } = canvasCoords(e.clientX);
      seekTo(time);
      drawOverlay();
    }
  });

  els.waveform.addEventListener("pointermove", (e) => {
    if (!state.video) return;
    if (state.draggingBoundary !== null) {
      const { time } = canvasCoords(e.clientX);
      const i = state.draggingBoundary;
      const prev = i > 0 ? state.cuts[i - 1] : 0;
      const next = i < state.cuts.length - 1 ? state.cuts[i + 1] : state.duration;
      const minTime = prev + 1.0;
      const maxTime = next - 1.0;
      if (maxTime < minTime) {
        state.dragTime = state.cuts[i];
      } else {
        state.dragTime = Math.max(minTime, Math.min(maxTime, time));
      }
      els.currentTimeLabel.textContent = fmtTime(state.dragTime);
      drawOverlay();
    } else {
      const hit = nearestBoundary(e.clientX);
      els.waveform.style.cursor = hit !== null ? "ew-resize" : "pointer";
    }
  });

  function finishBoundaryDrag(e) {
    if (state.draggingBoundary === null) return;
    const i = state.draggingBoundary;
    const newTime = state.dragTime;
    state.draggingBoundary = null;
    state.dragTime = null;
    if (newTime !== null && Math.abs(newTime - state.cuts[i]) > 0.005) {
      state.cuts[i] = Math.round(newTime * 100) / 100;
      renderSongList();
      invalidateExportDone();
    }
    drawOverlay();
    updateTimeLabels();
    updateActiveSong();
    if (e && els.waveform.hasPointerCapture && els.waveform.hasPointerCapture(e.pointerId)) {
      try {
        els.waveform.releasePointerCapture(e.pointerId);
      } catch (_) {}
    }
  }

  els.waveform.addEventListener("pointerup", finishBoundaryDrag);
  els.waveform.addEventListener("pointercancel", finishBoundaryDrag);
  els.waveform.addEventListener("contextmenu", (e) => e.preventDefault());

  // ---------- cuts and songs ----------

  function addCutAtPlayhead() {
    if (!state.video) return;
    const t = Math.round((els.player.currentTime || 0) * 100) / 100;
    if (t < 1.0 || t > state.duration - 1.0) {
      toast("Acercate al medio del video para agregar un corte.");
      return;
    }
    for (const c of state.cuts) {
      if (Math.abs(c - t) < 1.0) {
        toast("Ya hay un corte muy cerca de ese punto.");
        return;
      }
    }
    let insertIdx = 0;
    while (insertIdx < state.cuts.length && state.cuts[insertIdx] < t) insertIdx++;
    ensureNames();
    const wasDiscard = !!state.discards[insertIdx];
    state.cuts.splice(insertIdx, 0, t);
    state.names.splice(insertIdx + 1, 0, "");
    state.discards.splice(insertIdx + 1, 0, wasDiscard);
    renumberAutoNames();
    selectBoundary(insertIdx);
    renderSongList();
    renderWaveform();
    invalidateExportDone();
    updateActiveSong();
    toast(`Corte agregado en ${fmtTime(t)}`);
  }

  function removeBoundary(cutIndex) {
    if (cutIndex < 0 || cutIndex >= state.cuts.length) return;
    ensureNames();
    const leftDiscard = !!state.discards[cutIndex];
    const rightDiscard = !!state.discards[cutIndex + 1];
    const leftName = state.names[cutIndex];
    const rightName = state.names[cutIndex + 1];
    const mergedDiscard = leftDiscard && rightDiscard;
    let mergedName = leftName;
    if (!mergedDiscard && isAutoName(leftName) && !isAutoName(rightName)) {
      mergedName = rightName;
    }
    state.cuts.splice(cutIndex, 1);
    state.names.splice(cutIndex + 1, 1);
    state.names[cutIndex] = mergedName;
    state.discards.splice(cutIndex + 1, 1);
    state.discards[cutIndex] = mergedDiscard;
    renumberAutoNames();
    if (state.selectedBoundary === cutIndex) {
      selectBoundary(null);
    } else if (state.selectedBoundary !== null && state.selectedBoundary > cutIndex) {
      selectBoundary(state.selectedBoundary - 1);
    }
    state.activeSong = -1;
    renderSongList();
    renderWaveform();
    invalidateExportDone();
    updateActiveSong();
  }

  function setDiscard(index, value) {
    if (!state.video || index < 0 || index >= segmentCount()) return;
    ensureNames();
    state.discards[index] = !!value;
    if (!value) {
      const name = (state.names[index] || "").trim();
      if (!name || name === "Tiempo muerto") state.names[index] = "";
    }
    renumberAutoNames();
    renderSongList();
    renderWaveform();
    invalidateExportDone();
    updateActiveSong();
    toast(
      value
        ? "Tramo marcado como tiempo muerto: no se va a exportar."
        : "Tramo incluido de nuevo como canción."
    );
  }

  async function detectSongs() {
    if (!state.video) return;
    if (!state.video.has_audio) {
      toast("Este video no tiene audio para detectar pausas.");
      return;
    }
    if (state.cuts.length > 0) {
      const ok = window.confirm(
        "Esto reemplaza los cortes que ya tenés. ¿Querés detectar canciones de nuevo?"
      );
      if (!ok) return;
    }
    const preset = SENSITIVITY[els.sensitivitySelect.value] || SENSITIVITY.normal;
    els.detectBtn.disabled = true;
    const originalLabel = els.detectBtn.textContent;
    els.detectBtn.textContent = "Detectando…";
    try {
      const data = await apiJson(`/api/video/${state.video.id}/detect`, {
        method: "POST",
        body: preset,
      });
      const cuts = (data.cuts || []).map((c) => Math.round(c * 100) / 100);
      const gaps = Array.isArray(data.gaps)
        ? data.gaps.map((g) => [Math.round(g[0] * 100) / 100, Math.round(g[1] * 100) / 100])
        : [];
      state.cuts = cuts;
      const b = boundaries();
      const segCount = b.length - 1;
      state.names = [];
      state.discards = [];
      for (let i = 0; i < segCount; i++) {
        const mid = (b[i] + b[i + 1]) / 2;
        const discarded = gaps.some((g) => mid > g[0] && mid < g[1]);
        state.discards.push(discarded);
        state.names.push("");
      }
      renumberAutoNames();
      selectBoundary(null);
      state.activeSong = -1;
      renderSongList();
      renderWaveform();
      invalidateExportDone();
      updateActiveSong();
      const keptCount = state.discards.filter((d) => !d).length;
      const discardCount = state.discards.filter((d) => d).length;
      if (keptCount > 0 && (cuts.length > 0 || discardCount > 0)) {
        let msg = `Se detectaron ${keptCount} ${keptCount === 1 ? "canción" : "canciones"}.`;
        if (discardCount > 0) {
          msg += ` ${discardCount} ${discardCount === 1 ? "tramo" : "tramos"} de tiempo muerto quedaron descartados.`;
        }
        msg += " Revisá los cortes y ajustalos si hace falta.";
        toast(msg, "", 6000);
      } else {
        toast(
          "No se encontraron pausas claras. Probá con “Pausas cortas” o agregá cortes a mano con ＋.",
          "",
          6500
        );
      }
    } catch (err) {
      toast(`No se pudo detectar: ${err.message}`, "error", 6000);
    } finally {
      els.detectBtn.disabled = false;
      els.detectBtn.textContent = originalLabel;
    }
  }

  function renderSongList() {
    if (!state.video) return;
    ensureNames();
    const b = boundaries();
    const count = b.length - 1;
    const keptCount = state.discards.filter((d) => !d).length;
    const discardCount = state.discards.filter((d) => d).length;
    els.segmentCount.textContent =
      `${keptCount} ${keptCount === 1 ? "canción" : "canciones"}` +
      (discardCount ? ` · ${discardCount} descartado${discardCount === 1 ? "" : "s"}` : "");
    els.songList.innerHTML = "";
    let songNumber = 0;

    for (let i = 0; i < count; i++) {
      const start = b[i];
      const end = b[i + 1];
      const discarded = !!state.discards[i];
      if (!discarded) songNumber++;
      const item = document.createElement("div");
      item.className = "song-item" + (discarded ? " discarded" : "");
      item.dataset.index = String(i);

      const num = document.createElement("div");
      num.className = "song-number";
      num.textContent = discarded ? "✕" : String(songNumber).padStart(2, "0");

      const info = document.createElement("div");
      info.className = "song-info";
      const times = document.createElement("div");
      times.className = "song-times";
      times.textContent = `${fmtTime(start)} → ${fmtTime(end)} · ${fmtDuration(end - start)}`;

      if (discarded) {
        const label = document.createElement("div");
        label.className = "song-discard-label";
        label.textContent = "Tiempo muerto · no se exporta";
        info.append(label, times);
      } else {
        const input = document.createElement("input");
        input.className = "song-name";
        input.type = "text";
        input.value = state.names[i] || `Canción ${songNumber}`;
        input.placeholder = `Canción ${songNumber}`;
        input.setAttribute("aria-label", `Nombre de la canción ${songNumber}`);
        input.addEventListener("input", () => {
          state.names[i] = input.value;
          syncMuxSongs();
        });
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") input.blur();
        });
        info.append(input, times);
      }

      const actions = document.createElement("div");
      actions.className = "song-actions";
      const playBtn = document.createElement("button");
      playBtn.className = "icon-btn";
      playBtn.title = "Escuchar desde el comienzo";
      playBtn.textContent = "▶";
      playBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        seekTo(start);
        els.player.play().catch(() => {});
        startPlayheadLoop();
      });
      actions.append(playBtn);

      if (discarded) {
        const includeBtn = document.createElement("button");
        includeBtn.className = "icon-btn text-btn";
        includeBtn.title = "Volver a incluir este tramo como canción";
        includeBtn.setAttribute("aria-label", "Incluir tramo como canción");
        includeBtn.textContent = "Incluir";
        includeBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          setDiscard(i, false);
        });
        actions.append(includeBtn);
      } else {
        const discardBtn = document.createElement("button");
        discardBtn.className = "icon-btn text-btn";
        discardBtn.title = "No exportar este tramo (tiempo muerto)";
        discardBtn.setAttribute("aria-label", "Descartar tramo");
        discardBtn.textContent = "Descartar";
        discardBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          setDiscard(i, true);
        });
        actions.append(discardBtn);
      }

      if (i < count - 1) {
        const mergeBtn = document.createElement("button");
        mergeBtn.className = "icon-btn text-btn";
        mergeBtn.title = "Unir con la siguiente canción";
        mergeBtn.setAttribute("aria-label", "Unir con la siguiente canción");
        mergeBtn.textContent = "Unir";
        mergeBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          removeBoundary(i);
        });
        actions.append(mergeBtn);
      }

      item.addEventListener("click", (e) => {
        if (e.target.closest("input") || e.target.closest("button")) return;
        seekTo(start);
        els.player.play().catch(() => {});
        startPlayheadLoop();
      });

      item.append(num, info, actions);
      els.songList.append(item);
    }
    updateActiveSong();
    syncMuxSongs();
  }

  // ---------- audio panel ----------

  function renderLoudnessBox() {
    if (!state.video) return;
    const enhance = els.enhanceToggle.checked;
    els.audioControls.classList.toggle("disabled", !enhance);
    if (!state.video.has_audio) {
      els.loudnessBox.innerHTML = "Este video no tiene pista de audio.";
      return;
    }
    if (!state.loudness) {
      els.loudnessBox.textContent = "Midiendo volumen del video…";
      return;
    }
    if (state.loudness.unavailable || state.loudness.lufs === null || !Number.isFinite(state.loudness.lufs)) {
      els.loudnessBox.innerHTML =
        "No se pudo medir el volumen (el audio es muy bajo o silencioso). Igual se puede exportar.";
      return;
    }
    const lufs = state.loudness.lufs;
    const target = parseFloat(els.targetSelect.value);
    const mode = els.audioMode.value;
    let html = `Volumen detectado: <strong>${lufs.toFixed(1)} LUFS</strong>`;
    if (!enhance) {
      html += ' <span class="tag good">Mejora desactivada</span>';
    } else {
      let gain = target - lufs;
      if (mode === "equalize") {
        gain = Math.max(-12, Math.min(24, gain));
      } else {
        gain = Math.max(0, Math.min(24, gain));
      }
      if (Math.abs(gain) < 0.3) {
        html += ' <span class="tag good">Ya está bien de volumen</span>';
      } else if (gain > 0) {
        html += ` <span class="tag warn">Se subirá ~+${gain.toFixed(1)} dB</span>`;
      } else {
        html += ` <span class="tag warn">Se bajará ~${gain.toFixed(1)} dB</span>`;
      }
      html +=
        '<br><span class="fine">El ajuste exacto se mide canción por canción al exportar. Se aplica un limitador para que no sature.</span>';
    }
    els.loudnessBox.innerHTML = html;
  }

  // ---------- export ----------

  function resetExportUI() {
    els.exportBtn.disabled = false;
    els.exportProgress.classList.add("hidden");
    els.exportDone.classList.add("hidden");
    els.doneList.innerHTML = "";
    els.progressFill.style.width = "0%";
    els.progressLabel.textContent = "Exportando…";
    els.doneSummary.textContent = "";
  }

  function invalidateExportDone() {
    if (!state.exporting && !els.exportDone.classList.contains("hidden")) {
      els.exportDone.classList.add("hidden");
    }
    if (!state.muxing && !els.muxDone.classList.contains("hidden")) {
      els.muxDone.classList.add("hidden");
    }
    updateMuxMatchNote();
  }

  async function startExport() {
    if (!state.video || state.exporting) return;
    if (state.muxing) {
      toast("Esperá a que termine el video con audio mejorado.");
      return;
    }
    const segments = getSegments();
    if (!segments.length) {
      toast("No hay canciones para exportar: incluí al menos un tramo.", "error");
      return;
    }
    state.exporting = true;
    els.exportBtn.disabled = true;
    els.exportDone.classList.add("hidden");
    els.exportProgress.classList.remove("hidden");
    els.progressFill.style.width = "2%";
    els.progressLabel.textContent = "Preparando exportación…";
    try {
      const data = await apiJson("/api/export", {
        method: "POST",
        body: {
          video_id: state.video.id,
          segments,
          audio: {
            enhance: els.enhanceToggle.checked,
            mode: els.audioMode.value,
            target: parseFloat(els.targetSelect.value),
          },
          export_wav: els.exportWavToggle.checked,
          export_mp3: els.exportMp3Toggle.checked,
          output_dir: state.outputDir,
        },
      });
      state.jobId = data.job_id;
      pollJob();
    } catch (err) {
      exportFailed(err.message);
    }
  }

  async function pollJob() {
    if (!state.jobId) return;
    try {
      const job = await apiJson(`/api/jobs/${state.jobId}`);
      if (job.status === "running") {
        const pct = Math.max(2, Math.min(100, Number(job.percent) || 0));
        els.progressFill.style.width = `${pct}%`;
        const current = Math.min((job.current || 0) + 1, job.total || 1);
        const name = job.current_name ? `“${job.current_name}”` : "";
        els.progressLabel.textContent = `Exportando canción ${current} de ${job.total} ${name} · ${Math.round(pct)}%`;
        state.pollTimer = setTimeout(pollJob, 500);
      } else if (job.status === "done") {
        finishExport(job);
      } else {
        exportFailed(job.error || "Error desconocido al exportar.");
      }
    } catch (err) {
      exportFailed(err.message);
    }
  }

  function finishExport(job) {
    state.exporting = false;
    state.jobId = null;
    state.lastOutputDir = job.output_dir || state.outputDir;
    els.exportBtn.disabled = false;
    els.progressFill.style.width = "100%";
    els.progressLabel.textContent = "Exportación terminada.";
    els.exportProgress.classList.add("hidden");
    const outputs = job.outputs || [];
    els.doneSummary.textContent = `¡Listo! Se exportaron ${outputs.length} ${
      outputs.length === 1 ? "canción" : "canciones"
    } en ${job.output_dir || state.outputDir}`;
    els.doneList.innerHTML = "";
    for (const out of outputs) {
      const li = document.createElement("li");
      const strong = document.createElement("strong");
      strong.textContent = out.file;
      strong.title = out.file;
      const span = document.createElement("span");
      let detail = `${out.name} · ${fmtTime(out.duration)}`;
      if (out.gain_db && Math.abs(out.gain_db) >= 0.3) {
        const sign = out.gain_db > 0 ? "+" : "";
        detail += ` · volumen ${sign}${out.gain_db.toFixed(1)} dB`;
      } else if (!els.enhanceToggle.checked) {
        detail += " · audio original";
      }
      span.textContent = detail;
      li.append(strong, span);
      if (out.wav_file) {
        const wav = document.createElement("span");
        wav.textContent = `WAV original: ${out.wav_file}`;
        wav.title = out.wav_path || out.wav_file;
        li.append(wav);
      }
      if (out.mp3_file) {
        const mp3 = document.createElement("span");
        mp3.textContent = `MP3 normalizado: ${out.mp3_file}`;
        mp3.title = out.mp3_path || out.mp3_file;
        li.append(mp3);
      }
      els.doneList.append(li);
    }
    els.exportDone.classList.remove("hidden");
    toast("¡Exportación terminada!");
  }

  function exportFailed(message) {
    state.exporting = false;
    state.jobId = null;
    els.exportBtn.disabled = false;
    els.exportProgress.classList.add("hidden");
    toast(`Error al exportar: ${message}`, "error", 7000);
  }

  async function openFolder() {
    const path = state.lastOutputDir || state.outputDir;
    try {
      await apiJson("/api/open-folder", { method: "POST", body: { path } });
    } catch (err) {
      toast(`No se pudo abrir la carpeta: ${err.message}`, "error", 5000);
    }
  }

  // ---------- external audio (WAV export / reimport) ----------

  function resetExternalAudioUI() {
    els.audioFileName.textContent = "WAV, FLAC, MP3, M4A";
    els.audioFileName.title = "";
    els.audioFileName.classList.add("muted");
    els.audioCheckBox.classList.add("hidden", "ok", "bad");
    els.audioCheckBox.innerHTML = "";
    els.muxControls.classList.add("hidden");
    els.muxSongSelect.innerHTML = "";
    els.muxMatchNote.classList.add("hidden");
    els.muxProgress.classList.add("hidden");
    els.muxFill.style.width = "0%";
    els.muxLabel.textContent = "Exportando…";
    els.muxDone.classList.add("hidden");
    els.muxSummary.textContent = "";
    els.muxBtn.disabled = false;
    els.pickAudioBtn.disabled = false;
  }

  function renderAudioCheck() {
    const box = els.audioCheckBox;
    if (!state.importedAudio || !state.audioCheck) {
      box.classList.add("hidden");
      box.innerHTML = "";
      return;
    }
    const check = state.audioCheck;
    const audio = state.importedAudio;
    box.innerHTML = "";
    box.classList.remove("hidden", "ok", "bad");

    const main = document.createElement("div");
    main.className = "audio-check-main";
    const lufs = document.createElement("strong");
    if (check.lufs !== null && Number.isFinite(check.lufs)) {
      lufs.textContent = `${check.lufs.toFixed(1)} LUFS`;
    } else {
      lufs.textContent = "Sin medición";
    }
    main.append(lufs);
    if (check.true_peak !== null && Number.isFinite(check.true_peak)) {
      const tp = document.createElement("span");
      tp.textContent = `pico ${check.true_peak.toFixed(1)} dBTP`;
      main.append(tp);
    }
    const dur = document.createElement("span");
    dur.textContent = `${fmtDuration(Number(audio.duration) || 0)}`;
    main.append(dur);
    const tag = document.createElement("span");
    tag.className = "tag " + (check.in_range ? "good" : "warn");
    tag.textContent = check.in_range ? "En rango" : "Fuera de rango";
    main.append(tag);
    box.append(main);

    const verdict = document.createElement("div");
    verdict.className = "audio-check-verdict";
    verdict.textContent = check.verdict || "";
    box.append(verdict);

    if (!check.in_range) {
      const hint = document.createElement("div");
      hint.className = "fine";
      hint.textContent = `Objetivo actual: ${check.target} LUFS (±${check.tolerance}) y pico ≤ ${check.max_peak} dBTP. Podés corregirlo afuera y volver a importarlo, o pegarlo igual.`;
      box.append(hint);
    }
    box.classList.add(check.in_range ? "ok" : "bad");
  }

  function syncMuxSongs() {
    if (!state.video) return;
    const segments = getSegments();
    const select = els.muxSongSelect;
    select.innerHTML = "";
    segments.forEach((seg, i) => {
      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = `${String(i + 1).padStart(2, "0")} · ${seg.name}`;
      select.append(opt);
    });
    state.muxTarget = Math.max(0, Math.min(segments.length - 1, state.muxTarget));
    select.value = String(state.muxTarget);
    updateMuxMatchNote();
  }

  function updateMuxMatchNote() {
    if (!state.video || !state.importedAudio) {
      els.muxMatchNote.classList.add("hidden");
      return;
    }
    const segments = getSegments();
    const seg = segments[state.muxTarget];
    if (!seg) {
      els.muxMatchNote.classList.add("hidden");
      return;
    }
    const songDur = seg.end - seg.start;
    const audioDur = Number(state.importedAudio.duration) || 0;
    if (Math.abs(audioDur - songDur) > 1.5) {
      els.muxMatchNote.textContent = `Ojo: el audio dura ${fmtDuration(audioDur)} y esta canción ${fmtDuration(
        songDur
      )}. Si es más corto se completa con silencio; si es más largo se recorta al final del video.`;
      els.muxMatchNote.classList.remove("hidden");
    } else {
      els.muxMatchNote.classList.add("hidden");
    }
  }

  async function pickAudio() {
    if (state.audioBusy || state.muxing) return;
    state.audioBusy = true;
    els.pickAudioBtn.disabled = true;
    const original = els.pickAudioBtn.textContent;
    els.pickAudioBtn.textContent = "Abriendo selector…";
    try {
      const data = await apiJson("/api/pick-audio", { method: "POST", body: {} });
      if (data.audio) {
        state.importedAudio = data.audio;
        state.audioCheck = null;
        els.audioFileName.textContent = data.audio.name;
        els.audioFileName.title = data.audio.name;
        els.audioFileName.classList.remove("muted");
        els.muxDone.classList.add("hidden");
        els.muxProgress.classList.add("hidden");
        syncMuxSongs();
        els.muxControls.classList.remove("hidden");
        await checkImportedAudio();
      }
    } catch (err) {
      toast(err.message, "error", 6000);
    } finally {
      state.audioBusy = false;
      els.pickAudioBtn.disabled = false;
      els.pickAudioBtn.textContent = original;
    }
  }

  async function checkImportedAudio() {
    if (!state.importedAudio) return;
    const audioId = state.importedAudio.id;
    const target = parseFloat(els.targetSelect.value);
    els.audioCheckBox.classList.remove("hidden", "ok", "bad");
    els.audioCheckBox.innerHTML = "";
    const loading = document.createElement("div");
    loading.className = "audio-check-verdict";
    loading.textContent = "Midiendo volumen del audio importado…";
    els.audioCheckBox.append(loading);
    try {
      const data = await apiJson("/api/check-audio", {
        method: "POST",
        body: { audio_id: audioId, target },
      });
      if (!state.importedAudio || state.importedAudio.id !== audioId) return;
      state.audioCheck = data.check;
      if (data.audio) state.importedAudio = { ...state.importedAudio, ...data.audio };
      renderAudioCheck();
      updateMuxMatchNote();
    } catch (err) {
      if (!state.importedAudio || state.importedAudio.id !== audioId) return;
      state.audioCheck = null;
      els.audioCheckBox.classList.add("hidden");
      toast(`No se pudo medir el audio importado: ${err.message}`, "error", 6000);
    }
  }

  async function startMux() {
    if (!state.video || !state.importedAudio || state.muxing) return;
    if (state.exporting) {
      toast("Esperá a que termine la exportación actual.");
      return;
    }
    if (!state.audioCheck) {
      toast("Todavía se está midiendo el audio. Esperá un segundo.");
      return;
    }
    const segments = getSegments();
    if (!segments.length) {
      toast("No hay canciones activas: incluí al menos un tramo.", "error");
      return;
    }
    const idx = Math.max(0, Math.min(segments.length - 1, state.muxTarget));
    const seg = segments[idx];
    if (!state.audioCheck.in_range) {
      const ok = window.confirm(
        `El audio importado está fuera de rango:\n${state.audioCheck.verdict}\n\n¿Querés pegarlo igual en "${seg.name}"?`
      );
      if (!ok) return;
    }
    state.muxing = true;
    els.muxBtn.disabled = true;
    els.muxDone.classList.add("hidden");
    els.muxProgress.classList.remove("hidden");
    els.muxFill.style.width = "2%";
    els.muxLabel.textContent = "Preparando audio y video…";
    try {
      const data = await apiJson("/api/mux-audio", {
        method: "POST",
        body: {
          video_id: state.video.id,
          audio_id: state.importedAudio.id,
          segment: { name: seg.name, start: seg.start, end: seg.end, index: idx + 1 },
          output_dir: state.outputDir,
        },
      });
      state.muxJobId = data.job_id;
      pollMuxJob();
    } catch (err) {
      muxFailed(err.message);
    }
  }

  async function pollMuxJob() {
    if (!state.muxJobId) return;
    try {
      const job = await apiJson(`/api/jobs/${state.muxJobId}`);
      if (job.status === "running") {
        const pct = Math.max(2, Math.min(100, Number(job.percent) || 0));
        els.muxFill.style.width = `${pct}%`;
        els.muxLabel.textContent = `Pegando el audio a “${job.current_name || "la canción"}” · ${Math.round(pct)}%`;
        state.muxTimer = setTimeout(pollMuxJob, 500);
      } else if (job.status === "done") {
        finishMux(job);
      } else {
        muxFailed(job.error || "Error desconocido al pegar el audio.");
      }
    } catch (err) {
      muxFailed(err.message);
    }
  }

  function finishMux(job) {
    state.muxing = false;
    state.muxJobId = null;
    const out = (job.outputs || [])[0];
    if (!out) {
      muxFailed("No se generó el video.");
      return;
    }
    state.lastMuxDir = job.output_dir || state.outputDir;
    els.muxBtn.disabled = false;
    els.muxFill.style.width = "100%";
    els.muxProgress.classList.add("hidden");
    els.muxSummary.textContent = `¡Listo! Se guardó "${out.file}" en ${job.output_dir || state.outputDir}`;
    els.muxDone.classList.remove("hidden");
    toast("Audio pegado al video. ¡Listo!");
  }

  function muxFailed(message) {
    state.muxing = false;
    state.muxJobId = null;
    els.muxBtn.disabled = false;
    els.muxProgress.classList.add("hidden");
    toast(`Error al pegar el audio: ${message}`, "error", 7000);
  }

  async function openMuxFolder() {
    const path = state.lastMuxDir || state.outputDir;
    try {
      await apiJson("/api/open-folder", { method: "POST", body: { path } });
    } catch (err) {
      toast(`No se pudo abrir la carpeta: ${err.message}`, "error", 5000);
    }
  }

  // ---------- choose video / upload ----------

  async function pickVideo() {
    if (state.busyPick) return;
    state.busyPick = true;
    const original = els.pickBtn.textContent;
    els.pickBtn.disabled = true;
    els.pickBtn.textContent = "Abriendo selector…";
    try {
      const data = await apiJson("/api/pick-video", { method: "POST", body: "{}" });
      if (data.video) {
        await openVideo(data.video);
      }
    } catch (err) {
      toast(`${err.message}`, "error", 6000);
      try {
        els.fileInput.click();
      } catch (_) {}
    } finally {
      state.busyPick = false;
      els.pickBtn.disabled = false;
      els.pickBtn.textContent = original;
    }
  }

  function uploadFile(file) {
    if (!file) return;
    if (!file.type.startsWith("video/") && !/\.(mp4|mkv|mov|m4v|webm|avi)$/i.test(file.name)) {
      toast("Elegí un archivo de video.", "error");
      return;
    }
    els.uploadProgress.classList.remove("hidden");
    els.uploadFill.style.width = "0%";
    els.uploadLabel.textContent = `Subiendo ${file.name} · 0%`;
    els.pickBtn.disabled = true;

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload");
    xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name));
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      const pct = Math.round((e.loaded / e.total) * 100);
      els.uploadFill.style.width = `${pct}%`;
      els.uploadLabel.textContent = `Subiendo ${file.name} · ${pct}%`;
    };
    xhr.onload = () => {
      els.pickBtn.disabled = false;
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch (_) {}
      if (xhr.status >= 200 && xhr.status < 300 && data && data.video) {
        els.uploadProgress.classList.add("hidden");
        openVideo(data.video);
      } else {
        els.uploadProgress.classList.add("hidden");
        toast(`No se pudo cargar el video: ${(data && data.error) || xhr.status}`, "error", 6000);
      }
    };
    xhr.onerror = () => {
      els.pickBtn.disabled = false;
      els.uploadProgress.classList.add("hidden");
      toast("No se pudo subir el video.", "error", 6000);
    };
    xhr.send(file);
  }

  // ---------- events ----------

  els.pickBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    pickVideo();
  });

  els.dropzone.addEventListener("click", (e) => {
    if (e.target.closest("button") || e.target.closest("input")) return;
    if (els.uploadProgress.classList.contains("hidden")) pickVideo();
  });

  els.dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pickVideo();
    }
  });

  els.fileInput.addEventListener("change", () => {
    const file = els.fileInput.files && els.fileInput.files[0];
    els.fileInput.value = "";
    if (file) uploadFile(file);
  });

  let dragDepth = 0;
  els.dropzone.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    els.dropzone.classList.add("dragover");
  });
  els.dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    els.dropzone.classList.add("dragover");
  });
  els.dropzone.addEventListener("dragleave", (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropzone.classList.remove("dragover");
  });
  els.dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropzone.classList.remove("dragover");
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) uploadFile(file);
  });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => e.preventDefault());

  els.changeVideoBtn.addEventListener("click", resetToDrop);
  els.addCutBtn.addEventListener("click", addCutAtPlayhead);
  els.detectBtn.addEventListener("click", detectSongs);
  els.deleteCutBtn.addEventListener("click", () => {
    if (state.selectedBoundary !== null) removeBoundary(state.selectedBoundary);
  });
  els.enhanceToggle.addEventListener("change", renderLoudnessBox);
  els.audioMode.addEventListener("change", renderLoudnessBox);
  els.targetSelect.addEventListener("change", () => {
    renderLoudnessBox();
    if (state.importedAudio) checkImportedAudio();
  });
  els.exportBtn.addEventListener("click", startExport);
  els.openFolderBtn.addEventListener("click", openFolder);
  els.pickAudioBtn.addEventListener("click", pickAudio);
  els.muxBtn.addEventListener("click", startMux);
  els.muxOpenFolderBtn.addEventListener("click", openMuxFolder);
  els.muxSongSelect.addEventListener("change", () => {
    const value = parseInt(els.muxSongSelect.value, 10);
    state.muxTarget = Number.isFinite(value) ? value : 0;
    updateMuxMatchNote();
    if (!state.muxing && !els.muxDone.classList.contains("hidden")) {
      els.muxDone.classList.add("hidden");
    }
  });

  els.changeFolderBtn.addEventListener("click", async () => {
    try {
      const data = await apiJson("/api/choose-folder", {
        method: "POST",
        body: { start: state.outputDir },
      });
      if (data.path) {
        state.outputDir = data.path;
        els.outputDir.textContent = state.outputDir;
        els.outputDir.title = state.outputDir;
        invalidateExportDone();
      }
    } catch (err) {
      toast(err.message, "error", 5000);
    }
  });

  els.player.addEventListener("play", startPlayheadLoop);
  els.player.addEventListener("timeupdate", () => {
    updateTimeLabels();
    drawOverlay();
    updateActiveSong();
  });
  els.player.addEventListener("seeked", () => {
    updateTimeLabels();
    drawOverlay();
    updateActiveSong();
  });
  els.player.addEventListener("loadedmetadata", () => {
    if (state.video && Number.isFinite(els.player.duration) && els.player.duration > 0) {
      // keep API duration (more reliable with odd containers)
      updateTimeLabels();
    }
  });
  els.player.addEventListener("error", () => {
    if (state.video && !state.video.browser_playable) {
      els.previewWarning.classList.remove("hidden");
    } else if (state.video) {
      els.previewWarning.classList.remove("hidden");
    }
  });

  document.addEventListener("keydown", (e) => {
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (["INPUT", "SELECT", "TEXTAREA"].includes(tag)) return;
    if ((e.key === "Delete" || e.key === "Backspace") && state.selectedBoundary !== null) {
      e.preventDefault();
      removeBoundary(state.selectedBoundary);
    }
  });

  let resizeTimer = null;
  window.addEventListener("resize", () => {
    if (!state.video) return;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!state.video) return;
      setupCanvas();
      renderWaveform();
    }, 120);
  });

  if (typeof ResizeObserver !== "undefined") {
    let lastWidth = 0;
    const ro = new ResizeObserver(() => {
      if (!state.video) return;
      const width = els.waveform.clientWidth;
      if (width && Math.abs(width - lastWidth) > 2) {
        lastWidth = width;
        setupCanvas();
        renderWaveform();
      }
    });
    ro.observe(els.waveform);
  }
})();
