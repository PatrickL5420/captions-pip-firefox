// Runs on youtube.com. Shows the current caption in a floating window.
// - If the browser supports Document Picture-in-Picture (Zen, Chrome-likes),
//   the "Pop out" button opens a minimal always-on-top window with a
//   hover-to-reveal settings gear.
// - Otherwise the captions are painted onto a canvas that is streamed into a
//   <video>, which the browser's native video Picture-in-Picture can pop out.

(() => {
  const CANVAS_W = 1280;
  const CANVAS_SCALE = 1.4; // canvas px per setting px (the PiP window scales it down)
  const PAD = 28;

  let settings = { ...CPIP_DEFAULTS };
  const tracks = new Map(); // videoId -> { events, label }
  const ccClickedFor = new Set();

  let dock = null, canvas = null, ctx = null, outVideo = null, statusEl = null;
  let timer = null;
  let dirty = true;          // force the next tick to re-render
  let lastShown = null, lastStatus = null;
  let lastPaint = 0, lastHousekeeping = 0, lastDomRead = 0, domLines = [];
  let videoEl = null;
  const idCache = { href: null, id: null };

  // Lines whose caption has ended, kept so the window stays filled up to
  // "Max lines" instead of emptying between captions.
  const history = { lines: [], active: [], shown: [], vid: null, t: 0 };
  let pip = null; // { win, cap, panel, ... } for the Document PiP window

  // ---------- settings ----------
  cpipSettingsStore.load().then((s) => { settings = s; applySettings(); });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const [k, v] of Object.entries(changes)) if (k in CPIP_DEFAULTS) settings[k] = v.newValue ?? CPIP_DEFAULTS[k];
    applySettings();
  });

  function saveSetting(key, value) {
    if (key === null) return cpipSettingsStore.reset().then(() => pip && rebuildPipForm());
    return cpipSettingsStore.save({ [key]: value });
  }

  let karaokeShown = null;

  function applySettings() {
    document.documentElement.classList.toggle("cpip-hide-page", !!(dock && settings.hideOnPage));
    if (canvas) sizeCanvas();
    if (pip) stylePip();
    // Karaoke lines are built differently, so switching modes starts the lines afresh.
    if (karaokeShown !== null && karaokeShown !== settings.karaoke) {
      clearHistory();
      if (pip) { pip.cap.replaceChildren(); pip.lines = []; }
    }
    karaokeShown = settings.karaoke;
    dirty = true;
  }

  // ---------- caption tracks ----------
  function addTrack(track) {
    if (!track?.videoId) return;
    try {
      const events = Captions.parse(track.body);
      if (!events.length) return;
      const label = (track.tlang ? `${track.lang}→${track.tlang}` : track.lang || "") + (track.kind === "asr" ? " (auto)" : "");
      tracks.set(track.videoId, { events, timeline: Captions.timeline(events), label });
      dirty = true;
    } catch (e) {
      console.warn("[Captions PiP] could not parse caption track", e);
    }
  }

  browser.runtime.sendMessage({ type: "getTrack" }).then(addTrack).catch(() => {});

  browser.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "track") addTrack(msg.track);
    else if (msg?.type === "toggleDock") toggleDock();
    else if (msg?.type === "status") return Promise.resolve({ open: !!dock, hasDocPip: hasDocPip() });
  });

  function currentVideoId() {
    if (location.href === idCache.href) return idCache.id;
    const u = new URL(location.href);
    const m = u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{6,})/);
    idCache.href = location.href;
    idCache.id = u.searchParams.get("v") || (m ? m[1] : null);
    return idCache.id;
  }

  // The video's own events keep firing at full rate even when Firefox slows
  // down timers in a background tab, so they also drive updates.
  const VIDEO_EVENTS = ["timeupdate", "seeking", "seeked", "play", "pause", "ratechange"];
  const onVideoEvent = (e) => {
    if (e.type === "seeking") clearHistory();
    tick();
  };

  function bindVideo() {
    const v = document.querySelector("#movie_player video.html5-main-video") ||
      document.querySelector("video.html5-main-video") ||
      document.querySelector("#movie_player video");
    if (v === videoEl) return;
    unbindVideo();
    videoEl = v;
    if (dock) for (const e of VIDEO_EVENTS) videoEl?.addEventListener(e, onVideoEvent);
  }

  function unbindVideo() {
    for (const e of VIDEO_EVENTS) videoEl?.removeEventListener(e, onVideoEvent);
    videoEl = null;
  }

  function playerVideo() {
    if (!videoEl || !videoEl.isConnected) bindVideo();
    return videoEl;
  }

  function clearHistory() {
    history.lines = [];
    history.active = [];
    history.shown = [];
    dirty = true;
  }

  // Combines finished lines with the ones currently showing. Returns the same
  // array object until something changes, so unchanged frames cost nothing.
  function withHistory(active, vid, tMs) {
    if (!settings.keepHistory) return active;
    const spokenOf = (lines) => lines.spoken || [];
    // A new video, or a jump in time (seek, chapter skip), starts over.
    if (vid !== history.vid || tMs < history.t - 750 || tMs > history.t + 8000) {
      clearHistory();
      history.vid = vid;
    }
    history.t = tMs;
    if (active === history.active && !dirty) return history.shown;

    // Lines that were showing and aren't continued by a current line have finished.
    for (const old of history.active) {
      if (!active.some((l) => l.startsWith(old))) history.lines.push(old);
    }
    history.lines = history.lines.slice(-settings.maxLines);
    history.active = active;
    // Don't repeat a finished line if it is also among the current lines.
    const past = history.lines.filter((l) => !active.includes(l));
    const keep = settings.maxLines + 1;
    history.shown = [...past, ...active].slice(-keep);
    history.shown.spoken = [...past.map(() => Infinity), ...active.map((l, i) => spokenOf(active)[i] ?? Infinity)].slice(-keep);
    return history.shown;
  }

  // What YouTube is drawing on screen right now (fallback when we have no track).
  function domCaptionLines() {
    const lines = [...document.querySelectorAll(".ytp-caption-window-container .caption-visual-line")]
      .map((l) => l.textContent.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (lines.length) return lines;
    return [...document.querySelectorAll(".ytp-caption-segment")]
      .map((s) => s.textContent.trim())
      .filter(Boolean);
  }

  function maybeEnableCC(vid) {
    if (!settings.autoEnableCC || !vid || ccClickedFor.has(vid)) return;
    const btn = document.querySelector("#movie_player .ytp-subtitles-button");
    if (!btn || btn.offsetParent === null) return;
    ccClickedFor.add(vid);
    if (btn.getAttribute("aria-pressed") === "false") btn.click();
  }

  function fontStack() { return cpipFontStack(settings.fontFamily); }

  // ---------- canvas rendering (native video PiP) ----------
  function canvasFontPx() { return Math.round(settings.fontSize * CANVAS_SCALE); }
  function canvasLineH() { return Math.round(canvasFontPx() * settings.lineHeight); }

  function sizeCanvas() {
    canvas.width = CANVAS_W;
    canvas.height = PAD * 2 + canvasLineH() * settings.maxLines;
  }

  function wrap(line, maxW) {
    const out = [];
    let cur = "";
    const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ""; };
    for (const tok of line.split(/(\s+)/)) {
      if (ctx.measureText(cur + tok).width <= maxW) { cur += tok; continue; }
      if (ctx.measureText(tok).width <= maxW) { push(); cur = tok; continue; }
      for (const ch of tok) { // very long word or text without spaces (CJK)
        if (ctx.measureText(cur + ch).width > maxW) push();
        cur += ch;
      }
    }
    push();
    return out;
  }

  function paint(lines, status) {
    const W = canvas.width, H = canvas.height, lh = canvasLineH();
    ctx.fillStyle = settings.bgColor;
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = "middle";

    if (!lines.length && status) {
      ctx.textAlign = "center";
      ctx.font = `${Math.round(canvasFontPx() * 0.5)}px system-ui, sans-serif`;
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = settings.textColor;
      ctx.fillText(status, W / 2, H / 2);
      ctx.globalAlpha = 1;
      return;
    }

    ctx.font = `${settings.fontWeight} ${canvasFontPx()}px ${fontStack()}`;
    ctx.textAlign = settings.align;
    const x = settings.align === "left" ? PAD : settings.align === "right" ? W - PAD : W / 2;
    const wrapped = lines.flatMap((l) => wrap(l, W - PAD * 2)).slice(-settings.maxLines);
    const top = H - PAD - wrapped.length * lh; // bottom-aligned, like normal subtitles
    wrapped.forEach((l, i) => {
      const y = top + lh * i + lh / 2;
      const age = wrapped.length - 1 - i;
      ctx.globalAlpha = settings.fadeOld ? FADE_STEPS[Math.min(age, FADE_STEPS.length - 1)] : 1;
      if (settings.outline) {
        ctx.lineJoin = "round";
        ctx.lineWidth = Math.max(3, canvasFontPx() / 8);
        ctx.strokeStyle = settings.bgColor === "#000000" ? "#000" : "#000000cc";
        ctx.strokeText(l, x, y);
      }
      ctx.fillStyle = settings.textColor;
      ctx.fillText(l, x, y);
    });
    ctx.globalAlpha = 1;
  }

  // Called up to once per frame, so the common path does almost nothing:
  // the timeline returns the same array until the visible text changes.
  function tick() {
    if (!dock) return;
    const now = performance.now();
    const vid = currentVideoId();
    const housekeeping = now - lastHousekeeping > 500;
    if (housekeeping) {
      lastHousekeeping = now;
      bindVideo();
      maybeEnableCC(vid);
    }
    const video = playerVideo();
    const track = vid && tracks.get(vid);
    const tMs = video ? video.currentTime * 1000 : 0;

    let active, status = "", source;
    if (track && video) {
      active = track.timeline.at(tMs, settings.karaoke);
      source = `YouTube captions: ${track.label}`;
    } else {
      if (now - lastDomRead > 200) { // reading YouTube's caption DOM is slower; limit it
        lastDomRead = now;
        const read = domCaptionLines();
        if (read.join("\n") !== domLines.join("\n")) domLines = read;
      }
      active = domLines;
      source = active.length ? "Reading on-screen captions" : "";
    }
    const lines = withHistory(active, vid, tMs);
    if (!lines.length && !source) status = vid ? "Waiting for captions: turn on CC in the player" : "Open a YouTube video";

    const changed = dirty || lines !== lastShown || status !== lastStatus;
    if (changed || housekeeping) {
      if (statusEl) statusEl.textContent = source || status;
      if (pip && video) pip.controls.classList.toggle("paused", video.paused);
    }
    if (changed) {
      dirty = false;
      lastShown = lines;
      lastStatus = status;
      if (pip) renderPip(lines, status);
    }
    // The canvas is only needed for the native video PiP mode. Repaint it on
    // changes, and once a second so its video stream stays live.
    if (!pip && (changed || now - lastPaint > 1000)) {
      paint(lines, status);
      lastPaint = now;
    }
  }

  // While the pop-out window is open it drives updates with its own frames.
  // It is a visible window, so it isn't slowed down like a background tab.
  function pipLoop() {
    if (!pip) return;
    try { tick(); } catch (e) { console.warn("[Captions PiP]", e); }
    pip.win.requestAnimationFrame(pipLoop);
  }

  // ---------- the dock on the YouTube page ----------
  function toggleDock() { dock ? closeDock() : openDock(); }

  function openDock() {
    const docPip = hasDocPip();
    dock = document.createElement("div");
    dock.id = "cpip-dock";
    dock.innerHTML = `
      <div class="cpip-bar">
        <span class="cpip-title">Captions PiP</span>
        <button class="cpip-btn cpip-primary" data-act="pop" title="Open in an always-on-top window" hidden>Pop out</button>
        <button class="cpip-btn" data-act="min" title="Shrink">–</button>
        <button class="cpip-btn" data-act="close" title="Close">×</button>
      </div>
      <div class="cpip-hint" data-mode="doc">Click <b>Pop out</b> to open the captions in their own floating window.</div>
      <div class="cpip-hint" data-mode="video">Hover the captions below and click the browser's <b>Picture-in-Picture</b> button, or right-click them and choose <b>Watch in Picture-in-Picture</b>.</div>
      <video class="cpip-video" muted autoplay playsinline></video>
      <div class="cpip-status"></div>`;
    dock.querySelector(`.cpip-hint[data-mode="${docPip ? "video" : "doc"}"]`).remove();
    document.documentElement.appendChild(dock);

    canvas = document.createElement("canvas");
    ctx = canvas.getContext("2d");
    sizeCanvas();
    paint([], "Captions PiP");

    outVideo = dock.querySelector("video");
    outVideo.srcObject = canvas.captureStream(15);
    outVideo.play().catch(() => {});
    statusEl = dock.querySelector(".cpip-status");

    if (docPip) dock.querySelector('[data-act="pop"]').hidden = false;
    dock.addEventListener("click", onDockClick);
    makeDraggable(dock, dock.querySelector(".cpip-bar"));

    dirty = true;
    bindVideo();
    timer = setInterval(tick, 250); // backup; the video events and pop-out window do most of the work
    applySettings();
  }

  function closeDock() {
    clearInterval(timer);
    timer = null;
    unbindVideo();
    if (pip) pip.win.close();
    outVideo?.srcObject?.getTracks().forEach((t) => t.stop());
    dock?.remove();
    dock = canvas = ctx = outVideo = statusEl = null;
    applySettings();
  }

  function onDockClick(e) {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "close") closeDock();
    else if (act === "min") dock.classList.toggle("cpip-min");
    else if (act === "pop") pip ? pip.win.focus() : openPip();
  }

  function makeDraggable(el, handle) {
    handle.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      const r = el.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      handle.setPointerCapture(e.pointerId);
      const move = (ev) => {
        el.style.left = Math.max(0, Math.min(innerWidth - r.width, ev.clientX - dx)) + "px";
        el.style.top = Math.max(0, Math.min(innerHeight - 40, ev.clientY - dy)) + "px";
        el.style.right = el.style.bottom = "auto";
      };
      const up = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", up); };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
    });
  }

  // ---------- Document Picture-in-Picture window ----------
  function hasDocPip() { return "documentPictureInPicture" in window; }

  const PIP_CSS = `
    html, body { margin: 0; height: 100%; overflow: hidden; }
    body { display: flex; align-items: flex-end; box-sizing: border-box; padding: 8px 18px 12px;
           transition: background-color .2s; }
    #cap { width: 100%; position: relative; display: flex; flex-direction: column; justify-content: flex-end; overflow: hidden; }
    #cap .line { flex: none; transition: opacity .35s ease; }
    #cap .k { transition: opacity .18s ease; }
    #cap .k:not(.on) { opacity: .38; }
    #cap .line.exit { position: absolute; left: 0; right: 0; pointer-events: none; }
    #cap .inner { display: inline-block; max-width: 100%; transform-origin: 50% 100%; }
    #cap .w { display: inline-block; }
    #status { position: fixed; inset: 0; display: grid; place-items: center; opacity: .45;
              font: 15px system-ui, sans-serif; pointer-events: none; }

    #gear { position: fixed; top: 8px; right: 8px; width: 30px; height: 30px; padding: 0; border: 0;
            border-radius: 50%; background: rgba(40,40,46,.85); color: #eee; cursor: pointer;
            display: grid; place-items: center; opacity: 0; transition: opacity .25s; }
    #gear svg { width: 17px; height: 17px; }
    #gear:hover { background: rgba(70,70,78,.95); }
    body.ui #gear, body.ui #controls { opacity: 1; pointer-events: auto; }

    #controls { position: fixed; top: 8px; left: 50%; transform: translateX(-50%); display: flex; gap: 2px;
                padding: 3px; border-radius: 999px; background: rgba(40,40,46,.85);
                opacity: 0; pointer-events: none; transition: opacity .25s; }
    #controls button { width: 34px; height: 30px; padding: 0; border: 0; border-radius: 999px; background: none;
                       color: #eee; cursor: pointer; display: grid; place-items: center; }
    #controls button:hover { background: rgba(255,255,255,.14); }
    #controls svg { width: 19px; height: 19px; }
    #controls .play-icon, #controls.paused .pause-icon { display: none; }
    #controls.paused .play-icon { display: block; }
    body:not(.ui) { cursor: none; }

    #panel { position: fixed; inset: 0; background: #1f1f23f5; color: #eee; color-scheme: dark;
             overflow: auto; padding: 12px 16px 16px; box-sizing: border-box; }
    #panel[hidden] { display: none; }
    #panel header { display: flex; align-items: center; justify-content: space-between;
                    font: 600 14px system-ui, sans-serif; margin-bottom: 10px; }
    #panel header button { border: 0; background: none; color: inherit; font-size: 20px; cursor: pointer; line-height: 1; }
  ` + CPIP_FORM_CSS;


  function pipContentHeight() {
    return Math.round(settings.fontSize * settings.lineHeight * settings.maxLines + 24);
  }

  async function openPip() {
    let win;
    try {
      win = await window.documentPictureInPicture.requestWindow({ width: 720, height: pipContentHeight() });
    } catch (e) {
      console.warn("[Captions PiP]", e);
      return;
    }
    const d = win.document;
    d.title = "Captions";
    const style = d.createElement("style");
    style.textContent = PIP_CSS;
    d.head.appendChild(style);
    d.body.innerHTML = `<div id="cap"></div><div id="status"></div>
      <div id="controls">
        <button data-ctl="back" title="Back 5 seconds (←)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><text x="12" y="16.5" font-size="10.5" font-family="system-ui,sans-serif" font-weight="700" fill="currentColor" stroke="none" text-anchor="middle">5</text></svg></button>
        <button data-ctl="play" title="Play / pause (Space)"><svg class="pause-icon" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg><svg class="play-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg></button>
        <button data-ctl="fwd" title="Forward 5 seconds (→)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/><text x="12" y="16.5" font-size="10.5" font-family="system-ui,sans-serif" font-weight="700" fill="currentColor" stroke="none" text-anchor="middle">5</text></svg></button>
      </div>
      <button id="gear" title="Settings"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>
      <div id="panel" hidden><header><span>Captions settings</span><button id="done" title="Close settings">×</button></header><div id="form"></div></div>`;

    pip = { win, cap: d.getElementById("cap"), status: d.getElementById("status"), lines: [], panel: d.getElementById("panel"), gear: d.getElementById("gear"), restoreSize: null, hideTimer: 0 };

    // The gear only shows while the mouse is over the window.
    const showUi = () => {
      d.body.classList.add("ui");
      clearTimeout(pip.hideTimer);
      pip.hideTimer = setTimeout(() => {
        if (pip && pip.panel.hidden && !d.querySelector("#gear:hover, #controls:hover")) d.body.classList.remove("ui");
      }, 1800);
    };
    d.addEventListener("mousemove", showUi);
    d.documentElement.addEventListener("mouseleave", () => { if (pip?.panel.hidden) d.body.classList.remove("ui"); });

    pip.gear.addEventListener("click", () => openPanel());
    d.getElementById("done").addEventListener("click", () => closePanel());
    pip.controls = d.getElementById("controls");
    pip.controls.addEventListener("click", (e) => {
      const ctl = e.target.closest("[data-ctl]")?.dataset.ctl;
      if (ctl) control(ctl);
    });
    d.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { closePanel(); return; }
      if (!pip.panel.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
      const ctl = { " ": "play", k: "play", ArrowLeft: "back", j: "back", ArrowRight: "fwd", l: "fwd" }[e.key];
      if (ctl) { e.preventDefault(); control(ctl); }
    });

    rebuildPipForm();
    stylePip();
    win.addEventListener("pagehide", () => {
      pip = null;
      dirty = true;
      dock?.classList.remove("cpip-min");
    });
    dock?.classList.add("cpip-min");
    dirty = true;
    pipLoop();
  }

  // Playback controls act on YouTube's own <video>, so the player UI stays in sync.
  function control(ctl) {
    const v = playerVideo();
    if (!v) return;
    if (ctl === "play") {
      if (v.paused) v.play().catch(() => {}); else v.pause();
      pip?.controls.classList.toggle("paused", v.paused);
    } else {
      const end = Number.isFinite(v.duration) ? v.duration : Infinity;
      v.currentTime = Math.min(end, Math.max(0, v.currentTime + (ctl === "back" ? -5 : 5)));
    }
    dirty = true;
  }

  function rebuildPipForm() {
    const holder = pip.win.document.getElementById("form");
    holder.replaceChildren(cpipBuildSettingsForm(pip.win.document, settings, saveSetting));
  }

  function openPanel() {
    if (!pip || !pip.panel.hidden) return;
    pip.panel.hidden = false;
    const w = pip.win;
    // Grow a small window so the settings fit, then shrink back afterwards.
    if (w.innerHeight < 420 || w.innerWidth < 360) {
      pip.restoreSize = [w.outerWidth, w.outerHeight];
      try { w.resizeTo(Math.max(w.outerWidth, 380), Math.max(w.outerHeight, 480)); } catch {}
    }
  }

  function closePanel() {
    if (!pip || pip.panel.hidden) return;
    pip.panel.hidden = true;
    if (pip.restoreSize) {
      try { pip.win.resizeTo(...pip.restoreSize); } catch {}
      pip.restoreSize = null;
    }
  }

  function stylePip() {
    const { body } = pip.win.document;
    const s = settings;
    body.style.background = s.bgColor;
    pip.status.style.color = s.textColor;
    Object.assign(pip.cap.style, {
      color: s.textColor,
      fontFamily: fontStack(),
      fontSize: s.fontSize + "px",
      fontWeight: s.fontWeight,
      lineHeight: s.lineHeight,
      textAlign: s.align,
      maxHeight: s.fontSize * s.lineHeight * s.maxLines + "px",
      textShadow: s.outline
        ? "0 0 3px #000, 0 0 3px #000, 1px 1px 2px #000, -1px -1px 2px #000"
        : "none",
    });
    dirty = true;
  }

  const EASE = "cubic-bezier(.2, .7, .2, 1)";
  const FADE_STEPS = [1, 0.62, 0.4, 0.28];
  const APPEAR = {
    fade: [{ opacity: 0 }, { opacity: 1 }],
    blur: [{ opacity: 0, filter: "blur(10px)" }, { opacity: 1, filter: "blur(0)" }],
    blurrise: [{ opacity: 0, filter: "blur(10px)", transform: "translateY(.45em)" }, { opacity: 1, filter: "blur(0)", transform: "none" }],
    rise: [{ opacity: 0, transform: "translateY(.45em)" }, { opacity: 1, transform: "none" }],
    pop: [{ opacity: 0, transform: "scale(.8)" }, { opacity: 1, transform: "none" }],
    wipe: [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }],
  };

  function appearAnim() {
    return settings.animMs > 0 && APPEAR[settings.appearAnim] ? APPEAR[settings.appearAnim] : null;
  }

  // Add newly spoken words to a line that is still growing (auto-generated captions).
  function appendWords(line, suffix, animate = true) {
    const d = pip.win.document;
    const kf = animate ? appearAnim() : null;
    for (const tok of suffix.split(/(\s+)/)) {
      if (!tok) continue;
      const start = line.len;
      line.len += tok.length;
      if (/^\s+$/.test(tok)) { line.inner.appendChild(d.createTextNode(tok)); continue; }
      const w = d.createElement("span");
      w.className = line.words ? "w k" : "w";
      w.textContent = tok;
      line.inner.appendChild(w);
      line.words?.push({ el: w, start, on: false });
      if (kf) w.animate(kf, { duration: settings.animMs, easing: EASE, fill: "backwards" });
    }
  }

  // Karaoke: words that have started being spoken are lit, the rest are dimmed.
  function applySpoken(line, spoken) {
    if (!line.words || line.spoken === spoken) return;
    line.spoken = spoken;
    for (const w of line.words) {
      const on = w.start < spoken;
      if (on !== w.on) { w.on = on; w.el.classList.toggle("on", on); }
    }
  }

  // Updates the caption lines in place: lines that stay keep their element,
  // so they can slide smoothly when new lines push them up.
  function renderPip(texts, status) {
    const d = pip.win.document;
    const ms = settings.animMs;
    const smooth = settings.smoothScroll && ms > 0;
    pip.status.textContent = texts.length ? "" : status;

    const old = pip.lines;
    const capTop = pip.cap.getBoundingClientRect().top;
    const firstTop = new Map(old.map((l) => [l, l.el.getBoundingClientRect().top]));

    // Match each new line to an on-screen line it continues (same text, or more words).
    const next = [];
    const kept = new Set();
    let j = 0;
    for (const text of texts) {
      let match = null;
      for (let k = j; k < old.length; k++) {
        if (text.startsWith(old[k].text)) { match = old[k]; j = k + 1; break; }
      }
      if (match) {
        if (text.length > match.text.length) appendWords(match, text.slice(match.text.length));
        match.text = text;
        kept.add(match);
        next.push(match);
      } else {
        const el = d.createElement("div");
        el.className = "line";
        const inner = d.createElement("span");
        inner.className = "inner";
        el.appendChild(inner);
        const line = { el, inner, text, len: 0, isNew: true };
        if (settings.karaoke) {
          line.words = [];
          appendWords(line, text, false); // the whole line animates in, not each word
        } else {
          inner.textContent = text;
          line.len = text.length;
        }
        next.push(line);
      }
    }

    // Take leaving lines out of the flow (they fade out on top of the layout).
    const leaving = old.filter((l) => !kept.has(l)).map((l) => ({ l, top: firstTop.get(l) - capTop }));
    for (const { l } of leaving) l.el.remove();

    // Insert new lines without moving the kept ones (moving would restart their animations).
    let cursor = pip.cap.firstChild;
    const skipExits = () => { while (cursor && cursor.classList.contains("exit")) cursor = cursor.nextSibling; };
    for (const l of next) {
      skipExits();
      if (l.el === cursor) cursor = cursor.nextSibling;
      else pip.cap.insertBefore(l.el, cursor);
    }

    // Slide kept lines from where they were to where they are now.
    let shift = 0;
    for (const l of next) {
      if (l.isNew) continue;
      l.scroll?.cancel();
      l.scroll = null;
      const dy = firstTop.get(l) - l.el.getBoundingClientRect().top;
      if (Math.abs(dy) < 0.5) continue;
      if (!shift) shift = dy;
      if (smooth) l.scroll = l.el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: ms, easing: EASE });
    }

    for (const { l, top } of leaving) {
      if (ms <= 0) continue;
      l.scroll?.cancel();
      l.el.classList.add("exit");
      l.el.style.top = top + "px";
      pip.cap.appendChild(l.el);
      const from = parseFloat(l.el.style.opacity) || 1; // may already be faded ("Fade older lines")
      const a = l.el.animate(
        [{ opacity: from, transform: "none" }, { opacity: 0, transform: `translateY(${smooth ? -shift : 0}px)` }],
        { duration: ms, easing: EASE, fill: "forwards" });
      a.onfinish = () => l.el.remove();
    }

    const kf = appearAnim();
    for (const l of next) {
      if (!l.isNew) continue;
      delete l.isNew;
      if (kf) l.inner.animate(kf, { duration: ms, easing: EASE, fill: "backwards" });
    }

    const spoken = texts.spoken || [];
    next.forEach((l, i) => {
      applySpoken(l, spoken[i] ?? Infinity);
      // Newest line at full strength; each older line a step fainter.
      const age = next.length - 1 - i;
      l.el.style.opacity = settings.fadeOld ? String(FADE_STEPS[Math.min(age, FADE_STEPS.length - 1)]) : "";
    });
    pip.lines = next;
  }

  // YouTube is a single-page app: repaint when the video changes.
  document.addEventListener("yt-navigate-finish", () => { dirty = true; });
})();
