const DEFAULTS = {
  fontSize: 56,
  maxLines: 3,
  textColor: "#ffffff",
  bgColor: "#000000",
  autoEnableCC: true,
  hideOnPage: false,
};

const toggle = document.getElementById("toggle");
const note = document.getElementById("note");

browser.storage.local.get(DEFAULTS).then((s) => {
  for (const [k, v] of Object.entries(s)) {
    const el = document.getElementById(k);
    if (el.type === "checkbox") el.checked = v;
    else el.value = v;
    el.addEventListener("change", () => {
      let val = el.type === "checkbox" ? el.checked : el.type === "number" ? +el.value : el.value;
      if (el.type === "number") val = Math.min(+el.max, Math.max(+el.min, val || DEFAULTS[k]));
      browser.storage.local.set({ [k]: val });
    });
  }
});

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
