// Captures the caption files YouTube's own player downloads (the official
// /api/timedtext responses), passes them through untouched, and hands a copy
// to the content script in that tab.

const TIMEDTEXT_URLS = [
  "*://www.youtube.com/api/timedtext*",
  "*://m.youtube.com/api/timedtext*",
];

const key = (tabId) => `track:${tabId}`;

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
      deliver(details, chunks);
    };
    filter.onerror = () => {};
  },
  { urls: TIMEDTEXT_URLS },
  ["blocking"]
);

async function deliver(details, chunks) {
  const decoder = new TextDecoder("utf-8");
  let body = "";
  for (const c of chunks) body += decoder.decode(c, { stream: true });
  body += decoder.decode();
  if (!body.trim()) return;

  const u = new URL(details.url);
  const track = {
    videoId: u.searchParams.get("v"),
    lang: u.searchParams.get("lang"),
    tlang: u.searchParams.get("tlang"),
    kind: u.searchParams.get("kind"), // "asr" = auto-generated
    body,
    receivedAt: Date.now(),
  };
  await browser.storage.session.set({ [key(details.tabId)]: track });
  browser.tabs.sendMessage(details.tabId, { type: "track", track }).catch(() => {});
}

browser.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === "getTrack" && sender.tab) {
    const k = key(sender.tab.id);
    return browser.storage.session.get(k).then((r) => r[k] || null);
  }
});

browser.tabs.onRemoved.addListener((tabId) => {
  browser.storage.session.remove(key(tabId));
});

browser.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-dock") return;
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab) browser.tabs.sendMessage(tab.id, { type: "toggleDock" }).catch(() => {});
});
