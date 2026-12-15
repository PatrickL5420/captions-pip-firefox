const toggle = document.getElementById("toggle");
const note = document.getElementById("note");
const holder = document.getElementById("settings");

const style = document.createElement("style");
style.textContent = CPIP_FORM_CSS;
document.head.appendChild(style);

async function renderForm() {
  const values = await cpipSettingsStore.load();
  holder.replaceChildren(cpipBuildSettingsForm(document, values, async (key, value) => {
    if (key === null) {
      await cpipSettingsStore.reset();
      renderForm();
    } else {
      cpipSettingsStore.save({ [key]: value });
    }
  }));
}
renderForm();

async function activeTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab;
}

const INSTALL_PAGE = "https://patrickl5420.github.io/captions-pip-firefox/";
const APP_DOWNLOAD = "https://github.com/PatrickL5420/captions-pip-firefox/releases/latest/download/CaptionsPiP.exe";
const APP_DOWNLOAD_PORTABLE = "https://github.com/PatrickL5420/captions-pip-firefox/releases/latest/download/CaptionsPiP-Portable.exe";

// "1.2.10" > "1.2.9"
function newer(a, b) {
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

// A note with a link that opens in a new tab.
function setNote(text, linkText, url) {
  note.textContent = text + (linkText ? " " : "");
  if (linkText) {
    const a = document.createElement("a");
    a.href = url;
    a.textContent = linkText;
    a.addEventListener("click", (e) => { e.preventDefault(); browser.tabs.create({ url }); window.close(); });
    note.appendChild(a);
  }
}

async function refresh() {
  const app = await browser.runtime.sendMessage({ type: "appStatus" });
  toggle.disabled = false;
  note.textContent = "";
  if (app.mode === "app") {
    toggle.textContent = app.open ? "Close captions window" : "Open captions window";
    if (app.error === "notInstalled") setNote("The desktop app isn't installed.", "Get it here", INSTALL_PAGE);
    else if (app.error) setNote("The desktop app stopped: " + app.error);
    else if (app.appVersion && app.latestAppVersion && newer(app.latestAppVersion, app.appVersion)) {
      setNote(app.appPortable
        ? `A newer desktop app is available (${app.latestAppVersion}). Download it and replace your portable copy.`
        : `A newer desktop app is available (${app.latestAppVersion}). Download it and run it once to update.`,
        "Download", app.appPortable ? APP_DOWNLOAD_PORTABLE : APP_DOWNLOAD);
    }
    return;
  }
  const tab = await activeTab();
  try {
    const st = await browser.tabs.sendMessage(tab.id, { type: "status" });
    toggle.textContent = st.open ? "Hide captions panel" : "Show captions panel";
  } catch {
    toggle.disabled = true;
    note.textContent = "Open a YouTube video (reload the tab if the add-on was just installed).";
  }
}
refresh();
browser.storage.onChanged.addListener(() => setTimeout(refresh, 50)); // "Show in" may have changed

toggle.addEventListener("click", async () => {
  const app = await browser.runtime.sendMessage({ type: "appStatus" });
  if (app.mode === "app") {
    await browser.runtime.sendMessage({ type: app.open ? "closeApp" : "openApp" });
    if (app.open) { window.close(); return; }
    // A missing app is only reported a moment after connecting, so check before closing.
    toggle.disabled = true;
    await new Promise((r) => setTimeout(r, 700));
    const now = await browser.runtime.sendMessage({ type: "appStatus" });
    if (now.open) window.close();
    else refresh();
    return;
  }
  const tab = await activeTab();
  await browser.tabs.sendMessage(tab.id, { type: "toggleDock" }).catch(() => {});
  window.close();
});
