// Runs on youtube.com.
// - Reports the video's playback position to the background page, which feeds
//   the desktop app (the default). Nothing is drawn on the page in that mode.
// - Carries out the play/pause/seek buttons pressed in the captions window.
// - In "Browser pop-out" mode, opens a Document Picture-in-Picture window and
//   draws the captions there with the shared renderer.

(() => {
  let settings = { ...CPIP_DEFAULTS };
  let track = null;       // latest caption track for this tab: { id, videoId, label, events }
  let videoEl = null;
  const idCache = { href: null, id: null };
  const ccClickedFor = new Set();
  let sentFallback = "";
  let dock = null, view = null, pipWin = null;

  // ---------- settings ----------
  cpipSettingsStore.load().then((s) => { settings = s; applySettings(); });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const [k, v] of Object.entries(changes)) {
    if (v.newValue !== undefined) settings[k] = v.newValue;
    else if (k in CPIP_DEFAULTS) settings[k] = CPIP_DEFAULTS[k];
    else delete settings[k];
  }
    applySettings();
  });

  function applySettings() {
    // In app mode the captions are always shown elsewhere, so the page's own can be hidden.
    const showingElsewhere = settings.displayMode === "app" || !!dock;
    document.documentElement.classList.toggle("cpip-hide-page", settings.hideOnPage && showingElsewhere);
    if (settings.displayMode === "app" && dock) closeDock();
    view?.setSettings(settings);
  }

  function saveSetting(key, value) {
    return key === null ? cpipSettingsStore.reset() : cpipSettingsStore.save({ [key]: value });
  }

  // ---------- caption tracks ----------
  browser.runtime.sendMessage({ type: "getTrack" }).then((t) => { if (t) setTrack(t); }).catch(() => {});

  function setTrack(t) {
    track = t;
    syncView();
  }

  function trackForCurrentVideo() {
    return track && track.videoId === currentVideoId() ? track : null;
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "track") setTrack(msg.track);
    else if (msg?.type === "control") control(msg.ctl, msg.at);
    else if (msg?.type === "toggleDock") toggleDock();
    else if (msg?.type === "status") return Promise.resolve({ open: !!dock, hasDocPip: hasDocPip() });
  });

  // ---------- the video ----------
  function currentVideoId() {
    if (location.href === idCache.href) return idCache.id;
    const u = new URL(location.href);
    const m = u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{6,})/);
    idCache.href = location.href;
    idCache.id = u.searchParams.get("v") || (m ? m[1] : null);
    return idCache.id;
  }

  // The video's own events keep firing at full rate even when Firefox slows
  // down timers in a background tab, so they drive the reports.
  const VIDEO_EVENTS = ["timeupdate", "seeking", "seeked", "play", "pause", "ratechange", "loadedmetadata", "emptied"];
  const onVideoEvent = (e) => {
    if (e.type === "seeking") view?.clearHistory();
    report();
  };

  function bindVideo() {
    const v = document.querySelector("#movie_player video.html5-main-video") ||
      document.querySelector("video.html5-main-video") ||
      document.querySelector("#movie_player video");
    if (v === videoEl) return;
    for (const e of VIDEO_EVENTS) videoEl?.removeEventListener(e, onVideoEvent);
    videoEl = v;
    for (const e of VIDEO_EVENTS) videoEl?.addEventListener(e, onVideoEvent);
  }

  function getVideo() {
    if (!videoEl || !videoEl.isConnected) bindVideo();
    return videoEl;
  }

  function report() {
    const v = getVideo();
    browser.runtime.sendMessage({
      type: "playback",
      videoId: currentVideoId(),
      time: v ? v.currentTime * 1000 : 0,
      paused: v ? v.paused : true,
      rate: v ? v.playbackRate || 1 : 1,
      duration: v && Number.isFinite(v.duration) ? v.duration * 1000 : 0,
      title: videoTitle(),
    }).catch(() => {});
  }

  function videoTitle() {
    const t = document.querySelector("#movie_player .ytp-title-link")?.textContent?.trim() ||
      document.title.replace(/^\(\d+\)\s*/, "").replace(/\s*-\s*YouTube\s*$/, "");
    return t === "YouTube" ? "" : t;
  }

  // What YouTube is drawing on screen (used when no caption file was captured).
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

  // Playback buttons act on YouTube's own <video>, so the player UI stays in sync.
  function control(ctl, at) {
    const v = getVideo();
    if (!v) return;
    if (ctl === "seek" && Number.isFinite(at)) {
      v.currentTime = Math.max(0, at / 1000);
    } else if (ctl === "play") {
      if (v.paused) v.play().catch(() => {}); else v.pause();
    } else if (ctl === "back" || ctl === "fwd") {
      const end = Number.isFinite(v.duration) ? v.duration : Infinity;
      v.currentTime = Math.min(end, Math.max(0, v.currentTime + (ctl === "back" ? -5 : 5)));
    }
    report();
  }

  // Light housekeeping: find the video, turn CC on, read YouTube's own captions
  // if needed, and send a report in case no video event fired.
  let lastVid = null;
  function housekeeping() {
    bindVideo();
    const vid = currentVideoId();
    maybeEnableCC(vid);
    if (vid !== lastVid) { lastVid = vid; syncView(); }
    const lines = vid && !trackForCurrentVideo() ? domCaptionLines() : [];
    const joined = lines.join("\n");
    if (joined !== sentFallback) {
      sentFallback = joined;
      browser.runtime.sendMessage({ type: "fallback", lines }).catch(() => {});
      view?.setFallback(lines);
    }
  }
  setInterval(housekeeping, 500);
  setInterval(report, 2000);
  document.addEventListener("yt-navigate-finish", () => { housekeeping(); report(); });

  // ---------- browser pop-out mode ----------
  function hasDocPip() { return "documentPictureInPicture" in window; }

  function syncView() {
    if (!view) return;
    const t = trackForCurrentVideo();
    view.setTrack(t && { id: t.id, label: t.label, kind: t.kind, events: t.events, raw: t.raw });
    view.setStatus(currentVideoId() ? "Waiting for captions: turn on CC in the player" : "Open a YouTube video");
  }

  function toggleDock() { dock ? closeDock() : openDock(); }

  function openDock() {
    dock = document.createElement("div");
    dock.id = "cpip-dock";
    dock.innerHTML = `
      <div class="cpip-bar">
        <span class="cpip-title">Captions PiP</span>
        <button class="cpip-btn cpip-primary" data-act="pop" title="Open in an always-on-top window">Pop out</button>
        <button class="cpip-btn" data-act="close" title="Close">×</button>
      </div>
      <div class="cpip-hint" data-mode="doc">Click <b>Pop out</b> to open the captions in their own floating window.</div>
      <div class="cpip-hint" data-mode="none">This browser can't open pop-out windows. Switch <b>Show in</b> to <b>Desktop app</b> in the add-on's settings.</div>`;
    dock.querySelector(`.cpip-hint[data-mode="${hasDocPip() ? "none" : "doc"}"]`).remove();
    if (!hasDocPip()) dock.querySelector('[data-act="pop"]').remove();
    document.documentElement.appendChild(dock);
    dock.addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (act === "close") closeDock();
      else if (act === "pop") pipWin ? pipWin.focus() : openPip();
    });
    applySettings();
  }

  function closeDock() {
    pipWin?.close();
    dock?.remove();
    dock = null;
    applySettings();
  }

  async function openPip() {
    const height = Math.round(settings.fontSize * settings.lineHeight * settings.maxLines + 24);
    try {
      pipWin = await window.documentPictureInPicture.requestWindow({ width: 720, height });
    } catch (e) {
      console.warn("[Captions PiP]", e);
      return;
    }
    pipWin.document.title = "Captions";
    view = cpipCreateView(pipWin, {
      onSetting: saveSetting,
      onControl: control,
      onClose: () => pipWin?.close(),
      clock: () => {
        const v = getVideo();
        return v ? {
          time: v.currentTime * 1000, paused: v.paused,
          duration: Number.isFinite(v.duration) ? v.duration * 1000 : 0, title: videoTitle(),
        } : null;
      },
    });
    view.setSettings(settings);
    syncView();
    pipWin.addEventListener("pagehide", () => {
      view?.destroy();
      view = null;
      pipWin = null;
      dock?.classList.remove("cpip-min");
    });
    dock?.classList.add("cpip-min");
  }
})();
