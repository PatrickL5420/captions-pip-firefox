// Glue between the desktop window (Rust, via window.ipc) and the caption view.
(() => {
  const ipc = (s) => window.ipc.postMessage(s);
  const send = (obj) => ipc(JSON.stringify(obj));

  const view = cpipCreateView(window, {
    transparent: true,
    onSetting: (key, value) => send(key === null ? { type: "reset" } : { type: "setting", key, value }),
    onControl: (ctl, at) => send(at == null ? { type: "control", ctl } : { type: "control", ctl, at: Math.round(at) }),
    onPanel: (open) => ipc(open ? "panel:open" : "panel:close"),
    onClose: () => ipc("quit"),
    onTitle: (title) => ipc("title:" + title),
    onClickThrough: (on) => ipc(on ? "clickthrough:1" : "clickthrough:0"),
  });
  view.setStatus("Waiting for a YouTube video…");

  // While click-through is on, the app watches the mouse and says when it is over the window.
  window.__ctHover = (on) => view.setClickThroughHover(on);

  // Messages from the extension.
  window.__host = (m) => {
    switch (m.type) {
      case "settings": view.setSettings(m.settings); break;
      case "track": view.setTrack(m.track); break;
      case "playback": view.setPlayback(m); break;
      case "fallback": view.setFallback(m.lines || []); break;
      case "status": view.setStatus(m.text || ""); break;
    }
  };

  // Borderless window: drag it from anywhere, resize it from its edges.
  const EDGE = 8;
  const edgeAt = (e) => {
    const w = window.innerWidth, h = window.innerHeight;
    const v = e.clientY < EDGE ? "n" : e.clientY > h - EDGE ? "s" : "";
    const hz = e.clientX < EDGE ? "w" : e.clientX > w - EDGE ? "e" : "";
    return v + hz;
  };
  const CURSORS = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize" };
  const interactive = (el) => el.closest("button, input, select, label, #panel, #scrub");

  document.addEventListener("mousemove", (e) => {
    const dir = interactive(e.target) ? "" : edgeAt(e);
    document.body.style.cursor = dir ? CURSORS[dir] : document.body.classList.contains("ui") ? "move" : "";
  });
  document.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || interactive(e.target)) return;
    const dir = edgeAt(e);
    ipc(dir ? "resize:" + dir : "drag");
  });

  ipc("ready");
})();
