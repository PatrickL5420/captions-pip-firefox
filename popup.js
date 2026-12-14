const toggle = document.getElementById("toggle");
const note = document.getElementById("note");
const holder = document.getElementById("settings");

const style = document.createElement("style");
style.textContent = CPIP_FORM_CSS;
document.head.appendChild(style);

async function renderForm() {
  const values = await browser.storage.local.get(CPIP_DEFAULTS);
  holder.replaceChildren(cpipBuildSettingsForm(document, values, async (key, value) => {
    if (key === null) {
      await browser.storage.local.set(CPIP_DEFAULTS);
      renderForm();
    } else {
      browser.storage.local.set({ [key]: value });
    }
  }));
}
renderForm();

async function activeTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab;
}

(async () => {
  const tab = await activeTab();
  try {
    const st = await browser.tabs.sendMessage(tab.id, { type: "status" });
    toggle.textContent = st.open ? "Hide captions window" : "Show captions window";
  } catch {
    toggle.disabled = true;
    note.textContent = "Open a YouTube video (reload the tab if the add-on was just installed).";
  }
})();

toggle.addEventListener("click", async () => {
  const tab = await activeTab();
  await browser.tabs.sendMessage(tab.id, { type: "toggleDock" }).catch(() => {});
  window.close();
});
