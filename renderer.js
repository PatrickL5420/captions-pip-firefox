// The caption view: draws captions into a window and owns everything inside it
// (lines, animations, karaoke, history, hover gear, settings panel, playback
// controls). Used by the desktop app and by the in-browser pop-out window.
// Depends on settings.js (CPIP_DEFAULTS, cpipBuildSettingsForm, cpipFontStack,
// CPIP_FORM_CSS) and captions.js (Captions.timeline).
//
// cpipCreateView(win, opts) -> view
//   opts.transparent      the window can show through (desktop app)
//   opts.onSetting(k, v)  a setting was changed in the panel (k = null: reset)
//   opts.onControl(ctl)   "play" | "back" | "fwd"
//   opts.clock()          optional: returns { time (ms), paused } live
//   opts.onPanel(open)    optional: the settings panel opened/closed (resize the window)
//   opts.panelButtons     optional: [{ label, onClick }] added under the settings
// view.setSettings(s), view.setTrack({ id, events, label } | null),
// view.setPlayback({ time, paused, rate }), view.setFallback(lines),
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
  const style = d.createElement("style");
  style.textContent = `
    html, body { margin: 0; height: 100%; overflow: hidden; }
    html { background: transparent; }
    body { display: flex; align-items: flex-end; box-sizing: border-box; padding: 8px 18px 12px;
           transition: background-color .2s; user-select: none; }
    body.transparent { border-radius: 12px; }
    #frame { position: fixed; inset: 0; border-radius: 12px; pointer-events: none; opacity: 0;
             background: rgba(16,16,20,.35); box-shadow: inset 0 0 0 1px rgba(255,255,255,.22);
             transition: opacity .25s; }
    body.transparent.ui #frame { opacity: 1; }

    #cap { width: 100%; position: relative; display: flex; flex-direction: column; justify-content: flex-end; overflow: hidden; }
    #cap .line { flex: none; transition: opacity .35s ease; }
    #cap .line.exit { position: absolute; left: 0; right: 0; pointer-events: none; }
    #cap .inner { display: inline-block; max-width: 100%; transform-origin: 50% 100%; }
    #cap .w { display: inline-block; }
    #cap .k { transition: opacity .18s ease; }
    #cap .k:not(.on) { opacity: .38; }
    #status { position: fixed; inset: 0; display: grid; place-items: center; opacity: .55;
              font: 15px system-ui, sans-serif; pointer-events: none; text-shadow: 0 0 3px #000, 0 0 3px #000; }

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

    #panel { position: fixed; inset: 0; background: #1f1f23; color: #eee; color-scheme: dark;
             overflow: auto; padding: 12px 16px 16px; box-sizing: border-box; user-select: text; cursor: auto; }
    body.transparent #panel { border-radius: 12px; }
    #panel[hidden] { display: none; }
    #panel header { display: flex; align-items: center; justify-content: space-between;
                    font: 600 14px system-ui, sans-serif; margin-bottom: 10px; }
    #panel header button { border: 0; background: none; color: inherit; font-size: 20px; cursor: pointer; line-height: 1; }
    #panel .extra { display: flex; gap: 8px; margin-top: 12px; }
    #panel .extra button { font: 13px system-ui, sans-serif; padding: 4px 10px; cursor: pointer; }
  ` + CPIP_FORM_CSS;
  d.head.appendChild(style);

  d.body.innerHTML = `<div id="frame"></div><div id="cap"></div><div id="status"></div>
    <div id="controls">
      <button data-ctl="back" title="Back 5 seconds (←)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><text x="12" y="16.5" font-size="10.5" font-family="system-ui,sans-serif" font-weight="700" fill="currentColor" stroke="none" text-anchor="middle">5</text></svg></button>
      <button data-ctl="play" title="Play / pause (Space)"><svg class="pause-icon" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg><svg class="play-icon" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg></button>
      <button data-ctl="fwd" title="Forward 5 seconds (→)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/><text x="12" y="16.5" font-size="10.5" font-family="system-ui,sans-serif" font-weight="700" fill="currentColor" stroke="none" text-anchor="middle">5</text></svg></button>
    </div>
    <button id="gear" title="Settings"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.830 2.830l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.820l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>
    <div id="panel" hidden><header><span>Captions settings</span><button id="done" title="Close settings">×</button></header><div id="form"></div><div class="extra"></div></div>`;

  const $ = (id) => d.getElementById(id);
  const cap = $("cap"), statusEl = $("status"), panel = $("panel"), controls = $("controls");
  d.body.classList.toggle("transparent", !!opts.transparent);
  d.addEventListener("contextmenu", (e) => { if (!e.target.closest("#panel")) e.preventDefault(); });

  for (const b of opts.panelButtons || []) {
    const el = d.createElement("button");
    el.type = "button";
    el.textContent = b.label;
    el.addEventListener("click", b.onClick);
    panel.querySelector(".extra").appendChild(el);
  }

  // The gear and controls only show while the mouse is over the window.
  const showUi = () => {
    d.body.classList.add("ui");
    win.clearTimeout(hideTimer);
    hideTimer = win.setTimeout(() => {
      if (panel.hidden && !d.querySelector("#gear:hover, #controls:hover")) d.body.classList.remove("ui");
    }, 1800);
  };
  d.addEventListener("mousemove", showUi);
  d.documentElement.addEventListener("mouseleave", () => { if (panel.hidden) d.body.classList.remove("ui"); });

  $("gear").addEventListener("click", () => openPanel());
  $("done").addEventListener("click", () => closePanel());
  controls.addEventListener("click", (e) => {
    const ctl = e.target.closest("[data-ctl]")?.dataset.ctl;
    if (ctl) control(ctl);
  });
  d.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closePanel(); return; }
    if (!panel.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    const ctl = { " ": "play", k: "play", ArrowLeft: "back", j: "back", ArrowRight: "fwd", l: "fwd" }[e.key];
    if (ctl) { e.preventDefault(); control(ctl); }
  });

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
  }

  function rebuildForm() {
    $("form").replaceChildren(cpipBuildSettingsForm(d, settings, (k, v) => opts.onSetting?.(k, v)));
  }

  function openPanel() {
    if (!panel.hidden) return;
    rebuildForm();
    panel.hidden = false;
    if (opts.onPanel) { opts.onPanel(true); return; }
    // Grow a small window so the settings fit, then shrink back afterwards.
    if (win.innerHeight < 420 || win.innerWidth < 360) {
      restoreSize = [win.outerWidth, win.outerHeight];
      try { win.resizeTo(Math.max(win.outerWidth, 380), Math.max(win.outerHeight, 480)); } catch {}
    }
  }

  function closePanel() {
    if (panel.hidden) return;
    panel.hidden = true;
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
    statusEl.style.color = s.textColor;
    Object.assign(cap.style, {
      color: s.textColor,
      fontFamily: cpipFontStack(s.fontFamily),
      fontSize: s.fontSize + "px",
      fontWeight: s.fontWeight,
      lineHeight: s.lineHeight,
      textAlign: s.align,
      maxHeight: s.fontSize * s.lineHeight * s.maxLines + "px",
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

  function resetLines() {
    cap.replaceChildren();
    lines = [];
    clearHistory();
  }

  restyle();
  win.requestAnimationFrame(frame);

  return {
    setSettings(s) {
      settings = { ...CPIP_DEFAULTS, ...s };
      if (settings.karaoke !== karaokeShown) {
        karaokeShown = settings.karaoke;
        resetLines(); // karaoke lines are built differently
      }
      restyle();
      if (!panel.hidden) rebuildForm();
      dirty = true;
    },
    setTrack(t) {
      const id = t ? t.id : null;
      if ((track ? track.id : null) === id && t?.events === track?.events) return;
      track = t ? { id, label: t.label, timeline: Captions.timeline(t.events) } : null;
      dirty = true;
    },
    setPlayback(p) {
      pb = { time: p.time, paused: !!p.paused, rate: p.rate || 1, recv: performance.now() };
      if (p.paused || Math.abs(p.time - lastT) > 400) lastT = p.time; // seeks and pauses jump directly
      controls.classList.toggle("paused", pb.paused);
    },
    setFallback(l) {
      if (l.join("\n") !== fallback.join("\n")) { fallback = l; dirty = true; }
    },
    setStatus(text) {
      if (text !== hostStatus) { hostStatus = text || ""; dirty = true; }
    },
    clearHistory,
    destroy() { alive = false; },
  };
}

if (typeof module !== "undefined") module.exports = { cpipCreateView };
