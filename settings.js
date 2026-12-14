// Shared settings: defaults and a form builder used by both the toolbar popup
// and the settings panel inside the pop-out captions window.

const CPIP_DEFAULTS = {
  fontFamily: "system-ui",
  fontSize: 40,
  fontWeight: 600,
  lineHeight: 1.3,
  maxLines: 3,
  align: "center",
  textColor: "#ffffff",
  bgColor: "#000000",
  outline: false,
  appearAnim: "fade",
  animMs: 250,
  smoothScroll: true,
  autoEnableCC: true,
  hideOnPage: false,
};

// Generic families are always available; the rest are shown only if installed.
const CPIP_GENERIC_FONTS = [
  ["system-ui", "System UI"],
  ["sans-serif", "Sans-serif"],
  ["serif", "Serif"],
  ["monospace", "Monospace"],
  ["cursive", "Cursive"],
];

const CPIP_FONT_CANDIDATES = [
  // Windows
  "Arial", "Arial Black", "Bahnschrift", "Calibri", "Cambria", "Candara", "Comic Sans MS",
  "Consolas", "Constantia", "Corbel", "Courier New", "Franklin Gothic Medium", "Gabriola",
  "Georgia", "Impact", "Ink Free", "Lucida Console", "Lucida Sans Unicode", "Palatino Linotype",
  "Segoe Print", "Segoe Script", "Segoe UI", "Segoe UI Variable Display", "Sitka Text", "Tahoma",
  "Times New Roman", "Trebuchet MS", "Verdana", "Yu Gothic", "Malgun Gothic", "Microsoft YaHei",
  // macOS
  "Helvetica", "Helvetica Neue", "Avenir", "Avenir Next", "Futura", "Gill Sans", "Optima",
  "Baskerville", "Didot", "Hoefler Text", "American Typewriter", "Menlo", "Monaco", "Rockwell",
  "Chalkboard", "Marker Felt", "Noteworthy", "SF Pro Display",
  // Linux and commonly installed
  "Inter", "Roboto", "Open Sans", "Lato", "Source Sans Pro", "Fira Sans", "Ubuntu", "Cantarell",
  "Noto Sans", "Noto Serif", "DejaVu Sans", "DejaVu Serif", "Liberation Sans", "Liberation Serif",
  "JetBrains Mono", "Fira Code", "Cascadia Code",
];

const CPIP_ANIMS = [
  ["none", "None"],
  ["fade", "Fade"],
  ["blur", "Blur"],
  ["rise", "Rise"],
  ["pop", "Pop"],
  ["wipe", "Wipe"],
];

const CPIP_FIELDS = [
  { key: "fontFamily", label: "Font", type: "font" },
  { key: "fontSize", label: "Size", type: "range", min: 12, max: 120, step: 1, unit: "px" },
  { key: "fontWeight", label: "Weight", type: "select", options: [[300, "Light"], [400, "Regular"], [600, "Semibold"], [700, "Bold"], [900, "Black"]] },
  { key: "lineHeight", label: "Line spacing", type: "range", min: 1, max: 2, step: 0.05 },
  { key: "maxLines", label: "Max lines", type: "range", min: 1, max: 6, step: 1 },
  { key: "align", label: "Align", type: "select", options: [["left", "Left"], ["center", "Center"], ["right", "Right"]] },
  { key: "textColor", label: "Text", type: "color" },
  { key: "bgColor", label: "Background", type: "color" },
  { key: "outline", label: "Text outline", type: "checkbox" },
  { key: "appearAnim", label: "Appear", type: "select", options: CPIP_ANIMS },
  { key: "animMs", label: "Anim. speed", type: "range", min: 0, max: 800, step: 10, unit: "ms" },
  { key: "smoothScroll", label: "Smoothly scroll lines up", type: "checkbox" },
  { key: "autoEnableCC", label: "Turn on CC automatically", type: "checkbox" },
  { key: "hideOnPage", label: "Hide captions on the video", type: "checkbox" },
];

// Settings are saved in storage.local (instant, drives live updates) and mirrored
// to storage.sync, so they survive a reinstall and follow Firefox Sync.
const cpipSettingsStore = (() => {
  const pick = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => k in CPIP_DEFAULTS));
  let pending = {};
  let timer = 0;
  const flushSync = () => {
    const data = pending;
    pending = {};
    try { browser.storage.sync.set(data).catch(() => {}); } catch {}
  };
  return {
    async load() {
      const local = pick(await browser.storage.local.get(null));
      if (Object.keys(local).length) return { ...CPIP_DEFAULTS, ...local };
      // Nothing saved locally (fresh install): restore from sync if available.
      let synced = {};
      try { synced = pick(await browser.storage.sync.get(null)); } catch {}
      if (Object.keys(synced).length) await browser.storage.local.set(synced);
      return { ...CPIP_DEFAULTS, ...synced };
    },
    save(obj) {
      const data = pick(obj);
      Object.assign(pending, data);
      clearTimeout(timer);
      timer = setTimeout(flushSync, 400); // sliders fire many changes; batch the sync writes
      return browser.storage.local.set(data);
    },
    reset() { return this.save(CPIP_DEFAULTS); },
  };
})();

function cpipFontStack(name) {
  const f = String(name || "system-ui").trim();
  const quoted = /^[\w-]+$/.test(f) ? f : `"${f.replace(/["\\]/g, "")}"`;
  return `${quoted}, system-ui, sans-serif`;
}

// Which candidate fonts are installed: text measured in the font must differ
// from text measured in a fallback family.
const cpipInstalledFonts = (() => {
  const cache = new WeakMap();
  return (doc) => {
    if (cache.has(doc)) return cache.get(doc);
    const ctx = doc.createElement("canvas").getContext("2d");
    const sample = "mmmmmmmmmlliWW@#0Oa";
    const width = (family) => { ctx.font = `72px ${family}`; return ctx.measureText(sample).width; };
    const bases = ["monospace", "serif", "sans-serif"].map((b) => [b, width(b)]);
    const found = CPIP_FONT_CANDIDATES.filter((f) =>
      bases.some(([b, w]) => width(`"${f}", ${b}`) !== w));
    cache.set(doc, found);
    return found;
  };
})();

// A dropdown that previews every font in its own typeface, with a search box
// that also accepts any other installed font name.
function cpipBuildFontPicker(doc, value, onPick) {
  const wrap = doc.createElement("div");
  wrap.className = "cpip-font";

  const button = doc.createElement("button");
  button.type = "button";
  button.className = "cpip-font-btn";
  wrap.appendChild(button);

  const pop = doc.createElement("div");
  pop.className = "cpip-font-pop";
  pop.hidden = true;
  const search = doc.createElement("input");
  search.type = "text";
  search.placeholder = "Search or type a font name";
  search.spellcheck = false;
  const list = doc.createElement("div");
  list.className = "cpip-font-list";
  list.setAttribute("role", "listbox");
  pop.append(search, list);
  wrap.appendChild(pop);

  const label = (v) => (CPIP_GENERIC_FONTS.find(([g]) => g === v) || [v, v])[1];
  const setButton = (v) => {
    button.textContent = label(v);
    button.style.fontFamily = cpipFontStack(v);
  };
  setButton(value);

  let options = [];
  let active = -1;

  function allFonts() {
    const fonts = [...CPIP_GENERIC_FONTS, ...cpipInstalledFonts(doc).map((f) => [f, f])];
    if (!fonts.some(([v]) => v === value)) fonts.splice(CPIP_GENERIC_FONTS.length, 0, [value, value]);
    return fonts;
  }

  function renderList() {
    const q = search.value.trim();
    const ql = q.toLowerCase();
    const fonts = allFonts().filter(([v, l]) => !ql || l.toLowerCase().includes(ql) || v.toLowerCase().includes(ql));
    if (q && !fonts.some(([v]) => v.toLowerCase() === ql)) fonts.push([q, `Use “${q}”`]);
    list.replaceChildren();
    options = fonts.map(([v, l]) => {
      const o = doc.createElement("div");
      o.className = "cpip-font-opt";
      o.setAttribute("role", "option");
      o.textContent = l;
      o.style.fontFamily = cpipFontStack(v);
      if (v === value) o.setAttribute("aria-selected", "true");
      o.addEventListener("mousedown", (e) => { e.preventDefault(); pick(v); });
      o.addEventListener("mousemove", () => highlight(options.indexOf(o)));
      list.appendChild(o);
      o._value = v;
      return o;
    });
    highlight(Math.max(0, fonts.findIndex(([v]) => v === value)));
  }

  function highlight(i) {
    options[active]?.classList.remove("cpip-active");
    active = Math.min(Math.max(i, 0), options.length - 1);
    const o = options[active];
    if (o) { o.classList.add("cpip-active"); o.scrollIntoView({ block: "nearest" }); }
  }

  function open() {
    pop.hidden = false;
    search.value = "";
    renderList();
    search.focus();
  }
  function close() { pop.hidden = true; }
  function pick(v) {
    value = v;
    setButton(v);
    close();
    onPick(v);
  }

  button.addEventListener("click", () => (pop.hidden ? open() : close()));
  search.addEventListener("input", renderList);
  search.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); highlight(active + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); highlight(active - 1); }
    else if (e.key === "Enter") { e.preventDefault(); if (options[active]) pick(options[active]._value); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); button.focus(); }
  });
  search.addEventListener("blur", () => setTimeout(close, 120));
  return wrap;
}

// Builds the form inside `doc` (can be another window's document).
// onChange(key, value) is called whenever a field changes; onChange(null) resets.
function cpipBuildSettingsForm(doc, values, onChange) {
  const form = doc.createElement("form");
  form.className = "cpip-form";
  form.addEventListener("submit", (e) => e.preventDefault());

  for (const f of CPIP_FIELDS) {
    const row = doc.createElement(f.type === "font" ? "div" : "label");
    row.className = "cpip-row" + (f.type === "checkbox" ? " cpip-check" : "");
    const name = doc.createElement("span");
    name.textContent = f.label;
    row.appendChild(name);
    const current = values[f.key] ?? CPIP_DEFAULTS[f.key];

    if (f.type === "font") {
      row.appendChild(cpipBuildFontPicker(doc, current, (v) => onChange(f.key, v)));
      form.appendChild(row);
      continue;
    }

    let input;
    if (f.type === "select") {
      input = doc.createElement("select");
      for (const [v, text] of f.options) {
        const o = doc.createElement("option");
        o.value = v;
        o.textContent = text;
        input.appendChild(o);
      }
    } else {
      input = doc.createElement("input");
      input.type = f.type;
      for (const a of ["min", "max", "step"]) if (f[a] != null) input[a] = f[a];
    }

    if (f.type === "checkbox") input.checked = !!current;
    else input.value = current;

    let readout = null;
    if (f.type === "range") {
      readout = doc.createElement("output");
      readout.textContent = current + (f.unit || "");
    }

    const read = () => {
      if (f.type === "checkbox") return input.checked;
      if (typeof CPIP_DEFAULTS[f.key] === "number") {
        const n = parseFloat(input.value);
        return Number.isFinite(n) ? n : CPIP_DEFAULTS[f.key];
      }
      return input.value.trim() || CPIP_DEFAULTS[f.key];
    };
    input.addEventListener(f.type === "range" ? "input" : "change", () => {
      const v = read();
      if (readout) readout.textContent = v + (f.unit || "");
      onChange(f.key, v);
    });

    row.appendChild(input);
    if (readout) row.appendChild(readout);
    form.appendChild(row);
  }

  const reset = doc.createElement("button");
  reset.type = "button";
  reset.className = "cpip-reset";
  reset.textContent = "Reset to defaults";
  reset.addEventListener("click", () => onChange(null, null));
  form.appendChild(reset);
  return form;
}

// CSS for the form, shared by the popup and the pop-out window.
const CPIP_FORM_CSS = `
.cpip-form { display: grid; gap: 8px; font: 13px/1.3 system-ui, sans-serif; }
.cpip-row { display: grid; grid-template-columns: 96px 1fr auto; align-items: center; gap: 8px; }
.cpip-row.cpip-check { grid-template-columns: 1fr auto; }
.cpip-row select { width: 100%; box-sizing: border-box; padding: 3px 6px; font: inherit; }
.cpip-row input[type=range] { width: 100%; }
.cpip-row input[type=color] { width: 44px; height: 24px; padding: 0; border: 0; background: none; }
.cpip-row output { min-width: 42px; text-align: right; font-variant-numeric: tabular-nums; opacity: .7; }
.cpip-reset { justify-self: start; margin-top: 4px; font: inherit; padding: 4px 10px; cursor: pointer; }

.cpip-font { position: relative; grid-column: 2 / 4; }
.cpip-font-btn { width: 100%; text-align: left; font-size: 16px; padding: 4px 26px 4px 8px; cursor: pointer;
  border: 1px solid #8886; border-radius: 4px; background: Field; color: FieldText; position: relative;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cpip-font-btn::after { content: "▾"; position: absolute; right: 8px; top: 50%; transform: translateY(-50%);
  font: 12px system-ui, sans-serif; opacity: .7; }
.cpip-font-pop { position: absolute; z-index: 10; left: 0; right: 0; top: calc(100% + 4px);
  background: Field; color: FieldText; border: 1px solid #8886; border-radius: 6px;
  box-shadow: 0 8px 24px #0006; padding: 6px; }
.cpip-font-pop[hidden] { display: none; }
.cpip-font-pop input { width: 100%; box-sizing: border-box; padding: 4px 6px; font: 13px system-ui, sans-serif; margin-bottom: 4px; }
.cpip-font-list { max-height: 220px; overflow-y: auto; }
.cpip-font-opt { font-size: 17px; padding: 5px 8px; border-radius: 4px; cursor: pointer;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cpip-font-opt[aria-selected="true"] { font-weight: 700; }
.cpip-font-opt.cpip-active { background: Highlight; color: HighlightText; }
`;

if (typeof module !== "undefined") module.exports = { CPIP_DEFAULTS, CPIP_FIELDS };
