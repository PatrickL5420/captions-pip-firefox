// Background page: captures the caption files YouTube's player downloads,
// keeps track of what every YouTube tab is playing, and feeds the desktop app
// (connected through native messaging) from the tab that is playing.

const TIMEDTEXT_URLS = [
  "*://www.youtube.com/api/timedtext*",
  "*://m.youtube.com/api/timedtext*",
];
const HOST = "captions_pip";

const tabs = new Map(); // tabId -> { videoId, time, paused, rate, track, fallback }
let settings = { ...CPIP_DEFAULTS };
let port = null;        // connection to the desktop app
let source = null;      // the tab whose captions the app shows
let suppressed = false; // the user closed the app; don't reopen it until they ask
let lastError = "";     // "notInstalled" or an error message
let appVersion = null;  // reported by the app when it starts
let appPortable = false;
let sent = { trackId: undefined, status: undefined, fallback: undefined };

cpipSettingsStore.load().then((s) => { settings = s; });

function tabState(tabId) {
  let s = tabs.get(tabId);
  if (!s) tabs.set(tabId, (s = { videoId: null, time: 0, paused: true, rate: 1, track: null, fallback: [] }));
  return s;
}

// ---------- caption files ----------
browser.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId < 0) return;
    const filter = browser.webRequest.filterResponseData(details.requestId);
    const chunks = [];
    filter.ondata = (e) => {
      chunks.push(e.data);
      filter.write(e.data); // pass through unchanged so the player still works
    };
    filter.onstop = () => {
      filter.close();
      onCaptionFile(details, chunks);
    };
    filter.onerror = () => {};
  },
  { urls: TIMEDTEXT_URLS },
  ["blocking"]
);

function onCaptionFile(details, chunks) {
  const decoder = new TextDecoder("utf-8");
  let body = "";
  for (const c of chunks) body += decoder.decode(c, { stream: true });
  body += decoder.decode();
  if (!body.trim()) return;

  const u = new URL(details.url);
  const p = (k) => u.searchParams.get(k);
  let events;
  try { events = Captions.parse(body); } catch (e) { console.warn("[Captions PiP] unreadable caption file", e); return; }
  if (!events.length || !p("v")) return;

  const track = {
    id: [p("v"), p("lang"), p("tlang"), p("kind"), Date.now()].join("|"),
    videoId: p("v"),
    label: (p("tlang") ? `${p("lang")}→${p("tlang")}` : p("lang") || "") + (p("kind") === "asr" ? " (auto)" : ""),
    kind: p("kind") || "",
    events,
    raw: body, // the original file: newer apps read it themselves (e.g. its formatting)
  };
  tabState(details.tabId).track = track;
  browser.tabs.sendMessage(details.tabId, { type: "track", track }).catch(() => {});
  if (details.tabId === source) pushAll();
}

// ---------- the desktop app ----------
function post(msg) {
  try { port?.postMessage(msg); } catch (e) { console.warn("[Captions PiP]", e); }
}

function currentTrack() {
  const st = source != null && tabs.get(source);
  return st && st.track && st.track.videoId === st.videoId ? st.track : null;
}

function pushAll() {
  if (!port) return;
  const st = source != null ? tabs.get(source) : null;
  const track = currentTrack();
  if ((track?.id ?? null) !== sent.trackId) {
    sent.trackId = track?.id ?? null;
    post({ type: "track", track: track && { id: track.id, label: track.label, kind: track.kind, events: track.events, raw: track.raw } });
  }
  const fallback = st && !track ? st.fallback : [];
  const fb = fallback.join("\n");
  if (fb !== sent.fallback) { sent.fallback = fb; post({ type: "fallback", lines: fallback }); }
  const status = !st || !st.videoId ? "Play a YouTube video" : track ? "" : "Waiting for captions: turn on CC in the player";
  if (status !== sent.status) { sent.status = status; post({ type: "status", text: status }); }
  if (st) post({ type: "playback", time: st.time, paused: st.paused, rate: st.rate, duration: st.duration, title: st.title });
}

function openApp() {
  if (port || settings.displayMode !== "app") return;
  try {
    port = browser.runtime.connectNative(HOST);
  } catch (e) {
    lastError = e.message;
    return;
  }
  lastError = "";
  sent = { trackId: undefined, status: undefined, fallback: undefined };
  const thisPort = port;
  port.onMessage.addListener(onAppMessage);
  port.onDisconnect.addListener((p) => {
    if (port !== thisPort) return;
    port = null;
    const err = p.error?.message || "";
    if (/no such native application|not found|manifest/i.test(err)) lastError = "notInstalled";
    else if (err && !/exited/i.test(err)) lastError = err;
    // Either way, the window is gone: don't pop it straight back up.
    suppressed = true;
  });
  post({ type: "settings", settings });
  pushAll();
}

function closeApp() {
  suppressed = true;
  const p = port;
  port = null;
  p?.disconnect(); // the browser ends the app when the connection closes
}

function onAppMessage(m) {
  if (m?.type === "hello") { appVersion = String(m.version || ""); appPortable = !!m.portable; }
  else if (m?.type === "setting" && typeof m.key === "string") cpipSettingsStore.save({ [m.key]: m.value });
  else if (m?.type === "reset") cpipSettingsStore.reset();
  else if (m?.type === "control" && source != null) browser.tabs.sendMessage(source, { type: "control", ctl: m.ctl, at: m.at }).catch(() => {});
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  for (const [k, v] of Object.entries(changes)) {
    if (v.newValue !== undefined) settings[k] = v.newValue;
    else if (k in CPIP_DEFAULTS) settings[k] = CPIP_DEFAULTS[k];
    else delete settings[k];
  }
  if (settings.displayMode !== "app" && port) closeApp();
  post({ type: "settings", settings });
});

// The newest desktop app, as published on the install page. Checked at most every
// few hours, and only when the toolbar popup asks.
const APP_INFO_URL = "https://patrickl5420.github.io/captions-pip-firefox/app.json";
let appInfo = { at: 0, value: null };
async function latestApp() {
  if (Date.now() - appInfo.at < 6 * 3600e3) return appInfo.value;
  try {
    const r = await fetch(APP_INFO_URL, { cache: "no-cache", signal: AbortSignal.timeout(4000) });
    if (r.ok) appInfo = { at: Date.now(), value: await r.json() };
  } catch {}
  return appInfo.value;
}

// ---------- YouTube tabs ----------
browser.runtime.onMessage.addListener((msg, sender) => {
  const tabId = sender.tab?.id;
  switch (msg?.type) {
    case "playback": {
      if (tabId == null) return;
      const st = tabState(tabId);
      const videoChanged = st.videoId !== msg.videoId;
      Object.assign(st, { videoId: msg.videoId, time: msg.time, paused: msg.paused, rate: msg.rate, duration: msg.duration || 0, title: msg.title || "" });
      if (videoChanged) st.fallback = [];
      // The app follows whichever tab started playing most recently.
      if (source == null || (!msg.paused && source !== tabId)) source = tabId;
      if (!msg.paused && msg.videoId && settings.displayMode === "app" && settings.autoOpen && !suppressed) openApp();
      if (tabId === source) pushAll();
      return;
    }
    case "fallback": {
      if (tabId == null) return;
      tabState(tabId).fallback = msg.lines || [];
      if (tabId === source) pushAll();
      return;
    }
    case "getTrack":
      return Promise.resolve(tabId != null ? tabs.get(tabId)?.track || null : null);
    case "appStatus":
      return latestApp().then((latest) => ({
        open: !!port, error: lastError, mode: settings.displayMode,
        appVersion, appPortable, latestAppVersion: latest?.version || null,
        addonVersion: browser.runtime.getManifest().version,
      }));
    case "openApp":
      suppressed = false;
      openApp();
      return Promise.resolve({ open: !!port, error: lastError });
    case "closeApp":
      closeApp();
      return Promise.resolve({ open: false });
  }
});

browser.tabs.onRemoved.addListener((tabId) => {
  tabs.delete(tabId);
  if (source === tabId) {
    source = null;
    // Hand over to another YouTube tab if there is one.
    for (const [id, st] of tabs) if (st.videoId) { source = id; break; }
    pushAll();
  }
});

browser.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-dock") return;
  if (settings.displayMode === "app") {
    if (port) closeApp();
    else { suppressed = false; openApp(); }
    return;
  }
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab) browser.tabs.sendMessage(tab.id, { type: "toggleDock" }).catch(() => {});
});
