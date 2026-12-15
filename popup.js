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

const NOT_INSTALLED = "The desktop app isn't installed. Unzip CaptionsPiP-windows.zip and double-click CaptionsPiP.exe once, then try again.";

async function refresh() {
  const app = await browser.runtime.sendMessage({ type: "appStatus" });
  toggle.disabled = false;
  note.textContent = "";
  if (app.mode === "app") {
    toggle.textContent = app.open ? "Close captions window" : "Open captions window";
    if (app.error === "notInstalled") note.textContent = NOT_INSTALLED;
    else if (app.error) note.textContent = "The desktop app stopped: " + app.error;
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
