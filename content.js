// Runs on youtube.com. Paints the current caption onto a canvas, streams that
// canvas into a <video> in a small floating dock, and lets Firefox's native
// Picture-in-Picture pop that video out as an always-on-top window.

(() => {
  const DEFAULTS = {
    fontSize: 56,
    maxLines: 3,
    textColor: "#ffffff",
    bgColor: "#000000",
    autoEnableCC: true,
    hideOnPage: false,
  };
  const CANVAS_W = 1280;
  const PAD = 28;

  let settings = { ...DEFAULTS };
  const tracks = new Map(); // videoId -> { events, label }
  const ccClickedFor = new Set();

  let dock = null, canvas = null, ctx = null, outVideo = null, statusEl = null;
  let timer = null;
  let lastKey = "";
  let lastPaint = 0;
  let docPip = null; // Document PiP window, if the browser supports it

  // ---------- settings ----------
  browser.storage.local.get(DEFAULTS).then((s) => { settings = s; applySettings(); });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const [k, v] of Object.entries(changes)) if (k in DEFAULTS) settings[k] = v.newValue;
    applySettings();
  });

  function applySettings() {
    document.documentElement.classList.toggle("cpip-hide-page", !!(dock && settings.hideOnPage));
    if (canvas) { sizeCanvas(); lastKey = ""; }
  }

  // ---------- caption tracks ----------
  function addTrack(track) {
    if (!track?.videoId) return;
    try {
      const events = Captions.parse(track.body);
      if (!events.length) return;
      const label = (track.tlang ? `${track.lang}→${track.tlang}` : track.lang || "") + (track.kind === "asr" ? " (auto)" : "");
      tracks.set(track.videoId, { events, label });
      lastKey = "";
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
    const u = new URL(location.href);
    if (u.searchParams.get("v")) return u.searchParams.get("v");
    const m = u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{6,})/);
    return m ? m[1] : null;
  }

  function playerVideo() {
    return document.querySelector("#movie_player video.html5-main-video") ||
      document.querySelector("video.html5-main-video") ||
      document.querySelector("#movie_player video");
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

  // ---------- rendering ----------
  function lineHeight() { return Math.round(settings.fontSize * 1.3); }

  function sizeCanvas() {
    canvas.width = CANVAS_W;
    canvas.height = PAD * 2 + lineHeight() * settings.maxLines;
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
    const W = canvas.width, H = canvas.height, lh = lineHeight();
    ctx.fillStyle = settings.bgColor;
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (!lines.length && status) {
      ctx.font = `${Math.round(settings.fontSize * 0.5)}px system-ui, sans-serif`;
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = settings.textColor;
      ctx.fillText(status, W / 2, H / 2);
      ctx.globalAlpha = 1;
      return;
    }

    ctx.font = `600 ${settings.fontSize}px system-ui, "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = settings.textColor;
    const wrapped = lines.flatMap((l) => wrap(l, W - PAD * 2)).slice(-settings.maxLines);
    const top = H - PAD - wrapped.length * lh; // bottom-aligned, like normal subtitles
    wrapped.forEach((l, i) => ctx.fillText(l, W / 2, top + lh * i + lh / 2));
  }

  function tick() {
    const vid = currentVideoId();
    maybeEnableCC(vid);
    const video = playerVideo();
    const track = vid && tracks.get(vid);

    let lines = [], status = "", source = "";
    if (track && video) {
      lines = Captions.linesAt(track.events, video.currentTime * 1000);
      source = `YouTube captions: ${track.label}`;
    } else {
      lines = domCaptionLines();
      source = lines.length ? "Reading on-screen captions" : "";
      if (!lines.length) status = vid ? "Waiting for captions: turn on CC in the player" : "Open a YouTube video";
    }

    if (statusEl) statusEl.textContent = source || status;
    const key = lines.join("\n") + "|" + status;
    const now = performance.now();
    // Repaint when the text changes, and at least every 500 ms so the stream stays live.
    if (key !== lastKey || now - lastPaint > 500) {
      paint(lines, status);
      lastKey = key;
      lastPaint = now;
      if (docPip) renderDocPip(lines, status);
    }
  }

  // ---------- the dock ----------
  function toggleDock() { dock ? closeDock() : openDock(); }

  function openDock() {
    dock = document.createElement("div");
    dock.id = "cpip-dock";
    dock.innerHTML = `
      <div class="cpip-bar">
        <span class="cpip-title">Captions PiP</span>
        <button class="cpip-btn" data-act="pop" title="Open in an always-on-top window" hidden>Pop out</button>
        <button class="cpip-btn" data-act="min" title="Shrink">–</button>
        <button class="cpip-btn" data-act="close" title="Close">×</button>
      </div>
      <div class="cpip-hint">Hover the captions below and click Firefox's
        <b>Picture-in-Picture</b> button, or right-click them and choose
        <b>Watch in Picture-in-Picture</b>.</div>
      <video class="cpip-video" muted autoplay playsinline></video>
      <div class="cpip-status"></div>`;
    document.documentElement.appendChild(dock);

    canvas = document.createElement("canvas");
    ctx = canvas.getContext("2d");
    sizeCanvas();
    paint([], "Captions PiP");

    outVideo = dock.querySelector("video");
    outVideo.srcObject = canvas.captureStream(15);
    outVideo.play().catch(() => {});
    statusEl = dock.querySelector(".cpip-status");

    if (hasDocPip()) dock.querySelector('[data-act="pop"]').hidden = false;
    dock.addEventListener("click", onDockClick);
    makeDraggable(dock, dock.querySelector(".cpip-bar"));

    lastKey = "";
    timer = setInterval(tick, 100);
    applySettings();
  }

  function closeDock() {
    clearInterval(timer);
    timer = null;
    if (docPip) docPip.close();
    outVideo?.srcObject?.getTracks().forEach((t) => t.stop());
    dock?.remove();
    dock = canvas = ctx = outVideo = statusEl = null;
    applySettings();
  }

  function onDockClick(e) {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "close") closeDock();
    else if (act === "min") dock.classList.toggle("cpip-min");
    else if (act === "pop") openDocPip();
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

  // ---------- Document Picture-in-Picture (used only if Firefox ever ships it) ----------
  function hasDocPip() { return "documentPictureInPicture" in window; }

  async function openDocPip() {
    try {
      docPip = await window.documentPictureInPicture.requestWindow({ width: 640, height: 160 });
    } catch (e) { console.warn("[Captions PiP]", e); return; }
    const d = docPip.document;
    const style = d.createElement("style");
    style.textContent = `html,body{margin:0;height:100%}body{display:flex;align-items:flex-end;justify-content:center;
      font:600 7vw/1.3 system-ui,sans-serif;text-align:center;padding:4vw;box-sizing:border-box;overflow:hidden}
      .s{opacity:.45;font-size:3.5vw;align-self:center}`;
    d.head.appendChild(style);
    d.body.appendChild(d.createElement("div"));
    docPip.addEventListener("pagehide", () => { docPip = null; });
    lastKey = "";
  }

  function renderDocPip(lines, status) {
    const d = docPip.document;
    d.body.style.background = settings.bgColor;
    d.body.style.color = settings.textColor;
    const div = d.body.firstElementChild;
    div.className = lines.length ? "" : "s";
    div.textContent = "";
    (lines.length ? lines.slice(-settings.maxLines) : [status]).forEach((l, i) => {
      if (i) div.appendChild(d.createElement("br"));
      div.appendChild(d.createTextNode(l));
    });
  }

  // YouTube is a single-page app: re-check auto-CC when the video changes.
  document.addEventListener("yt-navigate-finish", () => { lastKey = ""; });
})();
