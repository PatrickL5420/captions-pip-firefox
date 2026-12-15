// The caption view: draws captions into a window and owns everything inside it
// (lines, animations, karaoke, history, the hover bar with settings, playback
// controls, seek bar and close button, and the settings drawer). Used by the desktop app and by the in-browser pop-out window.
// Depends on settings.js (CPIP_DEFAULTS, cpipBuildSettingsForm, cpipFontStack,
// CPIP_FORM_CSS) and captions.js (Captions.timeline).
//
// cpipCreateView(win, opts) -> view
//   opts.transparent      the window can show through (desktop app)
//   opts.onSetting(k, v)  a setting was changed in the panel (k = null: reset)
//   opts.onControl(ctl, at) "play" | "back" | "fwd" | "seek" (at = ms)
//   opts.onClose()        optional: shows an X button in the top right
//   opts.onTitle(title)   optional: the video's title changed
//   opts.onClickThrough(on) optional (desktop app): make the window click-through or not;
//                         while on, call view.setClickThroughHover(0 | 1 | 2) as the mouse
//                         moves away from / near / onto the unlock button (top left)
//   opts.clock()          optional: returns { time (ms), paused, duration (ms), title } live
//   opts.onPanel(open)    optional: the settings panel opened/closed (resize the window)
//   opts.panelButtons     optional: [{ label, onClick }] added under the settings
// view.setSettings(s), view.setTrack({ id, events, label } | null),
// view.setPlayback({ time, paused, rate, duration, title }), view.setFallback(lines),
// view.setStatus(text), view.destroy()

function cpipCreateView(win, opts = {}) {
  const d = win.document;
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

  let settings = { ...CPIP_DEFAULTS };
  let track = null;          // { id, label, timeline }
  let fallback = [];         // lines read from YouTube's own captions, when there is no track
  let hostStatus = "";
  let pb = null;             // last playback report { time, paused, rate, recv }
  let lastT = 0;
  let dirty = true;
  let lastShown = null, lastStatus = null;
  let lines = [];            // on-screen line records
  let karaokeShown = settings.karaoke;
  let alive = true;
  let hideTimer = 0;
  let restoreSize = null;
  const history = { lines: [], active: [], shown: [], key: null, t: 0 };

  // ---------- DOM ----------
  const PANEL_W = 340;
  const style = d.createElement("style");
  style.textContent = `
    html, body { margin: 0; height: 100%; overflow: hidden; }
    html { background: transparent; }
    body { display: flex; align-items: flex-end; box-sizing: border-box; padding: 8px 18px 12px;
           transition: background-color .2s; user-select: none; --pw: min(${PANEL_W}px, 100vw);
           font: 13px system-ui, sans-serif; color-scheme: dark; }
    body.transparent { border-radius: 12px; }
    body:not(.ui):not(.panel) { cursor: none; }
    #frame { position: fixed; inset: 0; border-radius: 12px; pointer-events: none; opacity: 0;
             background: rgba(16,16,20,.35); box-shadow: inset 0 0 0 1px rgba(255,255,255,.22);
             transition: opacity .25s; }
    body.transparent.ui #frame, body.transparent.panel #frame { opacity: 1; }

    #cap { width: 100%; position: relative; display: flex; flex-direction: column; justify-content: flex-end; overflow: hidden;
           transition: padding-left .28s cubic-bezier(.2,.7,.2,1); box-sizing: border-box; }
    /* room inside the clipped area for the text outline and shadow */
    /* (no room at the top: that would show the bottom of the line scrolled away above) */
    #cap { padding: 0 .3em .22em; --capl: .3em; }
    body.panel #cap { padding-left: calc(var(--pw) + var(--capl)); }
    #cap .line { flex: none; transition: opacity .35s ease; }
    #cap .line.exit { position: absolute; left: var(--capl); right: var(--capl); pointer-events: none; }
    body.panel #cap .line.exit { left: calc(var(--pw) + var(--capl)); }
    #cap .inner { display: inline-block; max-width: 100%; transform-origin: 50% 100%; box-sizing: border-box;
                  background: var(--hl, transparent); padding: 0 var(--hlpad, 0); border-radius: .12em; }
    #cap .w { display: inline-block; }
    #cap .k { transition: opacity .18s ease; }
    #cap .k:not(.on) { opacity: .38; }
    #status { position: fixed; inset: 0; display: grid; place-items: center; opacity: .55; padding: 0 16px; text-align: center;
              font: 15px system-ui, sans-serif; pointer-events: none; text-shadow: 0 0 3px #000, 0 0 3px #000; }

    /* top bar: settings on the left, playback in the middle, close on the right */
    #bar { position: fixed; top: 0; left: 0; right: 0; display: flex; align-items: center; gap: 6px;
           padding: 8px 8px 18px; color: #f2f2f4; pointer-events: none; opacity: 0; transform: translateY(-6px);
           background: linear-gradient(rgba(10,10,14,.72), rgba(10,10,14,.38) 60%, transparent);
           transition: opacity .2s, transform .25s cubic-bezier(.2,.7,.2,1), left .28s cubic-bezier(.2,.7,.2,1); }
    body.transparent #bar { border-radius: 12px 12px 0 0; }
    body.ui #bar, body.panel #bar { opacity: 1; transform: none; }
    body.ui #bar > *, body.panel #bar > * { pointer-events: auto; }
    body.panel #bar { left: var(--pw); }
    body.panel #gear { display: none; }
    .icon[hidden] { display: none; }
    .icon { flex: none; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 9px; background: rgba(255,255,255,.1);
            color: inherit; cursor: pointer; display: grid; place-items: center; transition: background .15s, transform .1s; }
    .icon:hover { background: rgba(255,255,255,.22); }
    .icon:active { transform: scale(.92); }
    .icon svg { width: 18px; height: 18px; }
    #close:hover { background: #e5484d; color: #fff; }
    #controls { display: flex; gap: 2px; padding: 2px; border-radius: 11px; background: rgba(255,255,255,.08); }
    #controls .icon { background: none; width: 34px; }
    #controls .icon:hover { background: rgba(255,255,255,.18); }
    #controls [data-ctl=play] svg { width: 20px; height: 20px; }
    #controls .play-icon, #controls.paused .pause-icon { display: none; }
    #controls.paused .play-icon { display: block; }
    #meta { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 10px; padding: 0 4px; pointer-events: none !important;
            text-shadow: 0 1px 2px #000a; }
    #title { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 600; opacity: .92; }
    #time { flex: none; margin-left: auto; font-variant-numeric: tabular-nums; opacity: .75; font-size: 12px; }

    /* seek bar along the bottom edge */
    #scrub { position: fixed; left: 14px; right: 14px; bottom: 0; height: 16px; cursor: pointer; opacity: 0; pointer-events: none;
             transition: opacity .2s; touch-action: none; }
    body.ui.seekable #scrub { opacity: 1; pointer-events: auto; }
    body.panel #scrub { left: calc(var(--pw) + 14px); }
    #scrub .track { position: absolute; left: 0; right: 0; bottom: 6px; height: 3px; border-radius: 2px;
                    background: rgba(255,255,255,.25); transition: height .15s, bottom .15s; overflow: hidden; }
    #scrub:hover .track, #scrub.drag .track { height: 6px; bottom: 5px; }
    #scrub .fill { position: absolute; inset: 0 auto 0 0; width: 0; background: var(--accent, #4f8cff); }
    #scrub .knob { position: absolute; bottom: 3px; width: 12px; height: 12px; margin-left: -6px; border-radius: 50%; background: #fff;
                   box-shadow: 0 1px 4px #000a; transform: scale(0); transition: transform .15s; }
    #scrub:hover .knob, #scrub.drag .knob { transform: none; bottom: 2px; }
    #scrub .tip { position: absolute; bottom: 16px; padding: 2px 6px; border-radius: 5px; background: rgba(10,10,14,.85); color: #fff;
                  font: 11.5px system-ui, sans-serif; font-variant-numeric: tabular-nums; transform: translateX(-50%);
                  opacity: 0; transition: opacity .12s; white-space: nowrap; pointer-events: none; }
    #scrub:hover .tip, #scrub.drag .tip { opacity: 1; }

    #toast { position: fixed; left: 50%; top: 50%; padding: 6px 12px; border-radius: 8px; background: rgba(10,10,14,.82); color: #fff;
             font: 600 13px system-ui, sans-serif; pointer-events: none; opacity: 0; transform: translate(-50%, -50%) scale(.94);
             transition: opacity .18s, transform .18s; }
    #toast.show { opacity: 1; transform: translate(-50%, -50%); }
    body.panel #toast { left: calc(var(--pw) + (100vw - var(--pw)) / 2); }

    /* settings drawer on the left */
    #panel { position: fixed; left: 0; top: 0; bottom: 0; width: var(--pw); box-sizing: border-box; display: flex; flex-direction: column;
             background: rgba(24,24,28,.97); color: #ececf0; box-shadow: 8px 0 30px rgba(0,0,0,.35);
             transform: translateX(-102%); transition: transform .28s cubic-bezier(.2,.7,.2,1), visibility 0s .28s; visibility: hidden;
             user-select: text; cursor: auto; --cpip-accent: var(--accent, #4f8cff); }
    body.transparent #panel { border-radius: 12px 0 0 12px; }
    body.panel #panel { transform: none; visibility: visible; transition: transform .28s cubic-bezier(.2,.7,.2,1); }
    #panel header { display: flex; align-items: center; gap: 8px; padding: 10px 10px 6px 14px; font: 600 15px system-ui, sans-serif; }
    #panel header span { flex: 1; }
    #panel .body { flex: 1; overflow: auto; padding: 0 8px 12px; overscroll-behavior: contain;
                   scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.2) transparent; }
    #panel .extra { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 14px 12px; border-top: 1px solid rgba(255,255,255,.08); }
    #panel .extra:empty { display: none; }
    #panel .extra button { flex: 1; font: 13px system-ui, sans-serif; padding: 7px 10px; cursor: pointer; color: inherit;
                           background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.12); border-radius: 8px; }
    #panel .extra button:hover { background: rgba(255,255,255,.16); }

    /* formatted captions (the video's own colours, fonts and positions) */
    #stage { position: fixed; inset: 10px 14px 14px; pointer-events: none; display: none;
             transition: left .28s cubic-bezier(.2,.7,.2,1); }
    body.styled #stage { display: block; }
    body.styled #cap { visibility: hidden; }
    body.panel #stage { left: calc(var(--pw) + 14px); }
    #stage .blk { position: absolute; width: max-content; max-width: 96%; white-space: pre-wrap; overflow-wrap: break-word; }
    #stage .ev { display: block; }
    #stage .sg { box-decoration-break: clone; -webkit-box-decoration-break: clone; }
    #stage .sg.bg { padding: 0 .22em; }

    /* click-through: only the unlock button (top left) reacts, and only when hovered */
    #unlock { position: fixed; top: 8px; left: 8px; display: none; opacity: 0; transform: scale(.85);
              background: rgba(20,20,26,.85); color: #fff; box-shadow: 0 0 0 1px rgba(255,255,255,.25);
              transition: opacity .15s, transform .15s; }
    body.clickthrough #unlock { display: grid; }
    body.clickthrough.ct-near #unlock { opacity: .4; transform: none; }
    body.clickthrough.ct-over #unlock { opacity: .8; transform: none; }
    body.clickthrough #bar, body.clickthrough #scrub, body.clickthrough #frame { display: none; }

    /* smaller windows */
    @media (max-width: 560px) { body.panel #cap, body.panel #scrub { visibility: hidden; } }
    @media (max-width: 520px) { #title { display: none; } }
    @media (max-width: 400px) { #controls [data-ctl=back], #controls [data-ctl=fwd] { display: none; } }
    @media (max-width: 300px) { #time { display: none; } }
    @media (max-height: 130px) {
      #bar { padding: 4px 6px 10px; gap: 4px; }
      .icon { width: 26px; height: 26px; border-radius: 7px; }
      .icon svg { width: 15px; height: 15px; }
      #controls .icon { width: 28px; }
    }
  ` + CPIP_FORM_CSS;
  d.head.appendChild(style);

  d.body.innerHTML = `<div id="frame"></div><div id="cap"></div><div id="status"></div>
    <div id="bar">
      <button id="gear" class="icon" title="Settings (S)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>
      <button id="ct" class="icon" title="Click-through: clicks go to what is behind the captions" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 9l5 12 1.8-5.2L21 14z"/><path d="M7.2 2.2L8 5.1M5.1 8l-2.9-.8M14 4.1L12 6.2M6.2 12l-2.1 2"/></svg></button>
      <div id="controls">
        <button class="icon" data-ctl="back" title="Back 5 seconds (←)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><text x="12" y="16.5" font-size="10.5" font-family="system-ui,sans-serif" font-weight="700" fill="currentColor" stroke="none" text-anchor="middle">5</text></svg></button>
        <button class="icon" data-ctl="play" title="Play / pause (Space)"><svg class="pause-icon" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg><svg class="play-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg></button>
        <button class="icon" data-ctl="fwd" title="Forward 5 seconds (→)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/><text x="12" y="16.5" font-size="10.5" font-family="system-ui,sans-serif" font-weight="700" fill="currentColor" stroke="none" text-anchor="middle">5</text></svg></button>
      </div>
      <div id="meta"><span id="title"></span><span id="time"></span></div>
      <button id="close" class="icon" title="Close" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </div>
    <div id="scrub"><div class="track"><div class="fill"></div></div><div class="knob"></div><div class="tip"></div></div>
    <div id="stage"></div>
    <button id="unlock" class="icon" title="Turn off click-through"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 9l5 12 1.8-5.2L21 14z"/><path d="M3 3l18 18"/></svg></button>
    <div id="toast"></div>
    <aside id="panel" inert><header><span>Settings</span><button id="done" class="icon" title="Close settings (Esc)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg></button></header>
      <div class="body"><div id="form"></div></div><div class="extra"></div></aside>`;
  if (opts.onClose) d.getElementById("close").hidden = false;
  if (opts.onClickThrough) d.getElementById("ct").hidden = false;

  const $ = (id) => d.getElementById(id);
  const cap = $("cap"), statusEl = $("status"), panel = $("panel"), controls = $("controls");
  const scrub = $("scrub"), titleEl = $("title"), timeEl = $("time"), toastEl = $("toast");
  const panelOpen = () => d.body.classList.contains("panel");
  d.body.classList.toggle("transparent", !!opts.transparent);
  d.addEventListener("contextmenu", (e) => { if (!e.target.closest("#panel")) e.preventDefault(); });

  for (const b of opts.panelButtons || []) {
    const el = d.createElement("button");
    el.type = "button";
    el.textContent = b.label;
    el.addEventListener("click", b.onClick);
    panel.querySelector(".extra").appendChild(el);
  }

  // The bar and seek bar only show while the mouse is over the window.
  const showUi = () => {
    d.body.classList.add("ui");
    win.clearTimeout(hideTimer);
    hideTimer = win.setTimeout(() => {
      if (!d.querySelector("#bar :hover, #scrub:hover, #scrub.drag")) d.body.classList.remove("ui");
    }, 2200);
  };
  d.addEventListener("mousemove", showUi);
  d.addEventListener("mousedown", showUi);
  d.documentElement.addEventListener("mouseleave", () => { if (!scrub.classList.contains("drag")) d.body.classList.remove("ui"); });

  $("gear").addEventListener("click", () => openPanel());
  $("done").addEventListener("click", () => closePanel());
  $("close")?.addEventListener("click", () => opts.onClose());
  const setClickThrough = (on) => {
    if (on && panelOpen()) closePanel();
    applySettings({ ...settings, clickThrough: on });
    opts.onSetting?.("clickThrough", on);
    if (on) toast("Click-through on. Hover the top-left corner to turn it off.");
  };
  $("ct").addEventListener("click", () => setClickThrough(true));
  $("unlock").addEventListener("click", () => setClickThrough(false));
  controls.addEventListener("click", (e) => {
    const ctl = e.target.closest("[data-ctl]")?.dataset.ctl;
    if (ctl) control(ctl);
  });
  d.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closePanel(); return; }
    if (e.target.closest?.("input, select, textarea")) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "s" || e.key === "S") { e.preventDefault(); panelOpen() ? closePanel() : openPanel(); return; }
    if (panelOpen() && e.target.closest?.("#panel")) return;
    const ctl = { " ": "play", k: "play", ArrowLeft: "back", j: "back", ArrowRight: "fwd", l: "fwd" }[e.key];
    if (ctl) { e.preventDefault(); control(ctl); showUi(); }
  });

  // Ctrl + mouse wheel changes the text size.
  d.addEventListener("wheel", (e) => {
    if (!e.ctrlKey || e.target.closest("#panel")) return;
    e.preventDefault();
    const size = Math.max(12, Math.min(120, Math.round(settings.fontSize + (e.deltaY < 0 ? 2 : -2))));
    if (size === settings.fontSize) return;
    applySettings({ ...settings, fontSize: size });
    if (panelOpen()) rebuildForm();
    toast(`Size ${size}px`);
    opts.onSetting?.("fontSize", size);
  }, { passive: false });

  let toastTimer = 0;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add("show");
    win.clearTimeout(toastTimer);
    toastTimer = win.setTimeout(() => toastEl.classList.remove("show"), 900);
  }

  // Seek bar: click or drag anywhere along it.
  const fmt = (ms) => {
    const t = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = String(t % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
  };
  const scrubAt = (e) => {
    const r = scrub.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (meta.duration || 0);
  };
  scrub.addEventListener("pointermove", (e) => {
    const tip = scrub.querySelector(".tip");
    const r = scrub.getBoundingClientRect();
    tip.textContent = fmt(scrubAt(e));
    tip.style.left = Math.max(18, Math.min(r.width - 18, e.clientX - r.left)) + "px";
    if (scrub.classList.contains("drag")) previewSeek(scrubAt(e));
  });
  scrub.addEventListener("pointerdown", (e) => {
    if (!meta.duration) return;
    e.preventDefault();
    scrub.setPointerCapture(e.pointerId);
    scrub.classList.add("drag");
    previewSeek(scrubAt(e));
  });
  const endDrag = (e) => {
    if (!scrub.classList.contains("drag")) return;
    scrub.classList.remove("drag");
    const at = scrubAt(e);
    seekPreview = null;
    seek(at);
  };
  scrub.addEventListener("pointerup", endDrag);
  scrub.addEventListener("pointercancel", () => { scrub.classList.remove("drag"); seekPreview = null; });

  let seekPreview = null;
  function previewSeek(ms) { seekPreview = ms; drawProgress(ms, true); }

  function seek(ms) {
    opts.onControl?.("seek", ms);
    clearHistory();
    if (pb && !opts.clock) { pb = { ...pb, time: ms, recv: performance.now() }; lastT = ms; }
    drawProgress(ms, true);
  }

  function control(ctl) {
    opts.onControl?.(ctl);
    // Show the result straight away; the next playback report confirms it.
    if (pb && !opts.clock) {
      const now = currentTime();
      if (ctl === "play") pb = { ...pb, time: now, paused: !pb.paused, recv: performance.now() };
      else pb = { ...pb, time: Math.max(0, now + (ctl === "back" ? -5000 : 5000)), recv: performance.now() };
      lastT = pb.time;
      controls.classList.toggle("paused", pb.paused);
    }
    if (ctl !== "play") toast(ctl === "back" ? "− 5 s" : "+ 5 s");
  }

  // Video title and length, for the bar.
  const meta = { title: "", duration: 0, shownSec: -1 };
  function setMeta(title, duration) {
    title = title || "";
    if (title !== meta.title) {
      meta.title = title;
      titleEl.textContent = title;
      titleEl.title = title;
      opts.onTitle?.(title);
    }
    duration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    if (duration !== meta.duration) {
      meta.duration = duration;
      meta.shownSec = -1;
      d.body.classList.toggle("seekable", duration > 0);
    }
  }

  function drawProgress(t, force) {
    if (t == null) { timeEl.textContent = ""; return; }
    const sec = Math.floor(t / 1000);
    if (sec === meta.shownSec && !force) return;
    meta.shownSec = sec;
    timeEl.textContent = meta.duration ? `${fmt(t)} / ${fmt(meta.duration)}` : fmt(t);
    if (meta.duration) {
      const pct = Math.min(100, (t / meta.duration) * 100) + "%";
      scrub.querySelector(".fill").style.width = pct;
      scrub.querySelector(".knob").style.left = pct;
    }
  }

  function applySettings(next) {
    const ct = !!(opts.onClickThrough && next.clickThrough);
    if (ct !== d.body.classList.contains("clickthrough")) {
      if (ct && panelOpen()) closePanel();
      d.body.classList.toggle("clickthrough", ct);
      d.body.classList.remove("ct-near", "ct-over");
      opts.onClickThrough(ct);
    }
    settings = next;
    if (settings.karaoke !== karaokeShown) {
      karaokeShown = settings.karaoke;
      resetLines(); // karaoke lines are built differently
    }
    restyle();
    dirty = true;
  }

  // Changes show straight away here, then go to the add-on to be saved.
  function rebuildForm() {
    const keepScroll = panel.querySelector(".body").scrollTop;
    $("form").replaceChildren(cpipBuildSettingsForm(d, settings, (k, v) => {
      if (k !== null) applySettings({ ...settings, [k]: v });
      opts.onSetting?.(k, v);
    }));
    panel.querySelector(".body").scrollTop = keepScroll;
  }

  function openPanel() {
    if (panelOpen()) return;
    rebuildForm();
    if (opts.onPanel) opts.onPanel(true);
    // Widen the window by the drawer so the captions keep their size, then shrink back afterwards.
    else {
      restoreSize = [win.outerWidth, win.outerHeight];
      try { win.resizeTo(win.outerWidth + PANEL_W, Math.max(win.outerHeight, 480)); } catch {}
    }
    panel.inert = false;
    d.body.classList.add("panel");
    dirty = true;
    win.setTimeout(() => panel.querySelector(".cpip-tab[aria-selected=true]")?.focus({ preventScroll: true }), 60);
  }

  function closePanel() {
    if (!panelOpen()) return;
    d.body.classList.remove("panel");
    panel.inert = true;
    dirty = true;
    if (opts.onPanel) { opts.onPanel(false); return; }
    if (restoreSize) {
      try { win.resizeTo(...restoreSize); } catch {}
      restoreSize = null;
    }
  }

  // ---------- styling ----------
  function hexToRgba(hex, alpha) {
    const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex) || [0, "00", "00", "00"];
    return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${alpha})`;
  }

  function restyle() {
    const s = settings;
    const alpha = opts.transparent ? Math.max(0, Math.min(100, s.bgOpacity)) / 100 : 1;
    d.body.style.background = hexToRgba(s.bgColor, alpha);
    const hl = Math.max(0, Math.min(100, Number(s.hlOpacity) || 0)) / 100;
    cap.style.setProperty("--hl", hl ? hexToRgba(s.hlColor || "#000000", hl) : "transparent");
    cap.style.setProperty("--hlpad", hl ? ".25em" : "0");
    statusEl.style.color = s.textColor;
    Object.assign(cap.style, {
      color: s.textColor,
      fontFamily: cpipFontStack(s.fontFamily),
      fontSize: s.fontSize + "px",
      fontWeight: s.fontWeight,
      lineHeight: s.lineHeight,
      textAlign: s.align,
      maxHeight: s.fontSize * (s.lineHeight * s.maxLines + 0.22) + "px", // + the bottom padding
      textShadow: s.outline
        ? "0 0 3px #000, 0 0 3px #000, 1px 1px 2px #000, -1px -1px 2px #000"
        : "none",
    });
  }

  // ---------- time and text ----------
  function currentTime() {
    if (opts.clock) {
      const c = opts.clock();
      if (!c) return null;
      controls.classList.toggle("paused", c.paused);
      setMeta(c.title, c.duration);
      return c.time;
    }
    if (!pb) return null;
    let t = pb.paused ? pb.time : pb.time + (performance.now() - pb.recv) * pb.rate;
    // Reports arrive a few times a second; don't let small corrections step backwards.
    if (!pb.paused && t < lastT && lastT - t < 400) t = lastT;
    lastT = t;
    return t;
  }

  function clearHistory() {
    history.lines = [];
    history.active = [];
    history.shown = [];
    dirty = true;
  }

  // Combines finished lines with the ones showing now. Returns the same array
  // object until something changes, so unchanged frames cost nothing.
  function withHistory(active, key, tMs) {
    if (!settings.keepHistory) return active;
    if (key !== history.key || tMs < history.t - 750 || tMs > history.t + 8000) {
      clearHistory();
      history.key = key;
    }
    history.t = tMs;
    if (active === history.active && !dirty) return history.shown;

    // Lines that were showing and aren't continued by a current line have finished.
    for (const old of history.active) {
      if (!active.some((l) => l.startsWith(old))) history.lines.push(old);
    }
    history.lines = history.lines.slice(-settings.maxLines);
    history.active = active;
    const past = history.lines.filter((l) => !active.includes(l));
    const keep = settings.maxLines + 1;
    const spoken = active.spoken || [];
    history.shown = [...past, ...active].slice(-keep);
    history.shown.spoken = [...past.map(() => Infinity), ...active.map((_, i) => spoken[i] ?? Infinity)].slice(-keep);
    return history.shown;
  }

  function frame() {
    if (!alive) return;
    try {
      const t = currentTime();
      let active, key;
      if (track && t != null) {
        active = track.timeline.at(t, settings.karaoke);
        key = track.id;
      } else {
        active = fallback;
        key = "fallback";
      }
      if (seekPreview == null) drawProgress(t);
      const styled = !!(settings.videoStyle && track?.styled && t != null);
      if (styled !== d.body.classList.contains("styled")) {
        d.body.classList.toggle("styled", styled);
        if (styled) resetLines(); else clearStage();
        dirty = true;
      }
      if (styled) {
        renderStyled(track.styled.at(t));
        statusEl.textContent = "";
        win.requestAnimationFrame(frame);
        return;
      }
      const shown = withHistory(active, key, t ?? 0);
      const status = shown.length || track ? "" : hostStatus;
      if (dirty || shown !== lastShown || status !== lastStatus) {
        dirty = false;
        lastShown = shown;
        lastStatus = status;
        render(shown, status);
      }
    } catch (e) {
      console.warn("[Captions PiP]", e);
    }
    win.requestAnimationFrame(frame);
  }

  // ---------- rendering ----------
  function appearAnim() {
    return settings.animMs > 0 && APPEAR[settings.appearAnim] ? APPEAR[settings.appearAnim] : null;
  }

  // Add newly spoken words to a line that is still growing (auto-generated captions).
  function appendWords(line, suffix, animate = true) {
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

  // Updates the lines in place: lines that stay keep their element, so they
  // can slide smoothly when new lines push them up.
  function render(texts, status) {
    const ms = settings.animMs;
    const smooth = settings.smoothScroll && ms > 0;
    statusEl.textContent = texts.length ? "" : status;

    const old = lines;
    const capTop = cap.getBoundingClientRect().top;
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

    // Insert new lines without moving kept ones (moving would restart their animations).
    let cursor = cap.firstChild;
    const skipExits = () => { while (cursor && cursor.classList.contains("exit")) cursor = cursor.nextSibling; };
    for (const l of next) {
      skipExits();
      if (l.el === cursor) cursor = cursor.nextSibling;
      else cap.insertBefore(l.el, cursor);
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
      cap.appendChild(l.el);
      const from = parseFloat(l.el.style.opacity) || 1;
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
      const age = next.length - 1 - i; // newest line at full strength
      l.el.style.opacity = settings.fadeOld ? String(FADE_STEPS[Math.min(age, FADE_STEPS.length - 1)]) : "";
    });
    lines = next;
  }

  // ---------- formatted captions ----------
  // Shown exactly as made: no animations or scrolling, lines appear and go at once.
  // YouTube's own font choices for formatted captions.
  const STAGE_FONTS = {
    1: '"Courier New", Courier, "Nimbus Mono L", "Cutive Mono", monospace',
    2: '"Times New Roman", Times, Georgia, Cambria, "PT Serif Caption", serif',
    3: '"Lucida Console", "DejaVu Sans Mono", Monaco, Consolas, "PT Mono", monospace',
    4: 'Roboto, "Arial Unicode Ms", Arial, Helvetica, Verdana, "PT Sans Caption", sans-serif',
    5: '"Comic Sans MS", Impact, Handlee, fantasy',
    6: '"Monotype Corsiva", "URW Chancery L", "Apple Chancery", "Dancing Script", cursive',
    7: '"Carrois Gothic SC", Arial, Helvetica, Verdana, sans-serif',
  };
  const stage = $("stage");
  let stageBlocks = new Map(); // block key -> { el, events: Map(event id -> { el, n }) }
  let stageKey = null;

  function clearStage() {
    stage.replaceChildren();
    stageBlocks = new Map();
    stageKey = null;
  }

  const rgba = (hex, a) => hexToRgba(hex, Math.max(0, Math.min(255, a)) / 255);

  // CSS for one pen; whatever the author didn't set comes from the user's settings.
  function penStyle(st) {
    const s = settings;
    const css = {};
    st = st || {};
    css.color = st.fc || st.fo != null ? rgba(st.fc || s.textColor, st.fo ?? 255) : s.textColor;
    if (STAGE_FONTS[st.fs]) css.fontFamily = STAGE_FONTS[st.fs];
    if (st.fs === 7) css.fontVariant = "small-caps";
    if (st.b) css.fontWeight = Math.max(700, s.fontWeight);
    if (st.i) css.fontStyle = "italic";
    if (st.u) css.textDecoration = "underline";
    // YouTube scales pen sizes gently: 200% shows at 1.25x.
    if (st.sz && st.sz !== 100) css.fontSize = (1 + (st.sz / 100 - 1) / 4) + "em";
    if (st.of === 0) { css.verticalAlign = "sub"; css.fontSize = ".7em"; }
    if (st.of === 2) { css.verticalAlign = "super"; css.fontSize = ".7em"; }
    const authorBg = !!(st.bc || st.bo != null);
    const hl = Math.max(0, Math.min(100, Number(s.hlOpacity) || 0)) / 100;
    if (authorBg) css.backgroundColor = rgba(st.bc || "#080808", st.bo ?? 191);
    else if (hl) css.backgroundColor = hexToRgba(s.hlColor || "#000000", hl); // the user's highlight
    const ec = st.ec || "#000000";
    switch (st.et) {
      case 1: css.textShadow = `.06em .06em 0 ${ec}, .03em .03em 0 ${ec}`; break; // hard shadow
      case 2: css.textShadow = `-.03em -.03em 0 ${ec}, .03em .03em 0 #ffffff88`; break; // bevel
      case 3: css.textShadow = `0 0 .06em ${ec}, 0 0 .06em ${ec}, 0 0 .06em ${ec}, 0 0 .06em ${ec}`; break; // outline
      case 4: css.textShadow = `.04em .04em .12em ${ec}, .02em .02em .08em ${ec}`; break; // soft shadow
      default: css.textShadow = s.outline && !authorBg
        ? "0 0 3px #000, 0 0 3px #000, 1px 1px 2px #000, -1px -1px 2px #000" : "none";
    }
    return css;
  }

  // Positions are percentages of the picture, with YouTube's 2% safe margin.
  function placeBlock(el, b) {
    const { ap, ah, av } = b.pos;
    const col = ap % 3, row = Math.floor(ap / 3);
    el.style.left = `${2 + ah * 0.96}%`;
    el.style.top = `${2 + av * 0.96}%`;
    el.style.transform = `translate(${-col * 50}%, ${-row * 50}%)`;
    el.style.textAlign = b.ju === 0 ? "left" : b.ju === 1 ? "right" : b.ju === 2 ? "center" : ["left", "center", "right"][col];
    Object.assign(el.style, {
      fontSize: settings.fontSize + "px", lineHeight: settings.lineHeight,
      fontFamily: cpipFontStack(settings.fontFamily), fontWeight: settings.fontWeight,
    });
  }

  function buildEvent(segs, from = 0, el = null) {
    el = el || d.createElement("span");
    el.className = "ev";
    for (const g of segs.slice(from)) {
      const span = d.createElement("span");
      span.className = "sg";
      span.textContent = g.text;
      const css = penStyle(g.st);
      if (css.backgroundColor) span.classList.add("bg");
      Object.assign(span.style, css);
      el.appendChild(span);
    }
    return el;
  }

  function renderStyled(view) {
    if (view.key === stageKey && !dirty) return;
    if (dirty) { clearStage(); dirty = false; } // settings changed: rebuild with the new defaults
    stageKey = view.key;
    const next = new Map();
    for (const b of view.blocks) {
      let blk = stageBlocks.get(b.key);
      const isNew = !blk;
      if (isNew) {
        blk = { el: d.createElement("div"), events: new Map() };
        blk.el.className = "blk";
        stage.appendChild(blk.el);
      }
      placeBlock(blk.el, b);
      const evs = new Map();
      let cursor = blk.el.firstChild;
      for (const e of b.events) {
        let rec = blk.events.get(e.id);
        if (rec && rec.n !== e.segs.length) {
          buildEvent(e.segs, rec.n, rec.el); // more words appeared
          rec.n = e.segs.length;
        }
        if (!rec) rec = { el: buildEvent(e.segs), n: e.segs.length };
        if (rec.el !== cursor) blk.el.insertBefore(rec.el, cursor);
        else cursor = cursor.nextSibling;
        evs.set(e.id, rec);
      }
      for (const [id, rec] of blk.events) if (!evs.has(id)) rec.el.remove();
      blk.events = evs;
      next.set(b.key, blk);
    }
    for (const [k, blk] of stageBlocks) if (!next.has(k)) blk.el.remove();
    stageBlocks = next;
  }

  function resetLines() {
    cap.replaceChildren();
    lines = [];
    clearHistory();
  }

  restyle();
  win.requestAnimationFrame(frame);

  return {
    setSettings(s) {
      const next = { ...CPIP_DEFAULTS, ...s };
      // Changes made in this window are already applied; only rebuild the form for
      // changes made elsewhere (so a slider being dragged isn't replaced).
      const changed = Object.keys(next).some((k) => next[k] !== settings[k]);
      applySettings(next);
      if (changed && panelOpen()) rebuildForm();
    },
    setTrack(t) {
      const id = t ? t.id : null;
      if ((track ? track.id : null) === id && t?.events === track?.events) return;
      clearStage();
      dirty = true;
      if (!t) { track = null; return; }
      // Read the original file when there is one: it carries the formatting.
      let events = t.events;
      if (t.raw) { try { const e = Captions.parse(t.raw); if (e.length) events = e; } catch {} }
      const styled = t.kind !== "asr" && Captions.isStyled(events);
      track = { id, label: t.label, timeline: Captions.timeline(events), styled: styled ? Captions.styledTimeline(events) : null };
    },
    setPlayback(p) {
      pb = { time: p.time, paused: !!p.paused, rate: p.rate || 1, recv: performance.now() };
      if (p.paused || Math.abs(p.time - lastT) > 400) lastT = p.time; // seeks and pauses jump directly
      controls.classList.toggle("paused", pb.paused);
      setMeta(p.title, p.duration);
    },
    setFallback(l) {
      if (l.join("\n") !== fallback.join("\n")) { fallback = l; dirty = true; }
    },
    setStatus(text) {
      if (text !== hostStatus) { hostStatus = text || ""; dirty = true; }
    },
    clearHistory,
    // 0: the mouse is away, 1: near the unlock button, 2: on it.
    setClickThroughHover(level) {
      d.body.classList.toggle("ct-near", level >= 1);
      d.body.classList.toggle("ct-over", level >= 2);
    },
    destroy() { alive = false; },
  };
}

if (typeof module !== "undefined") module.exports = { cpipCreateView };
