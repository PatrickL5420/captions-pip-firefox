// Shared settings: defaults and a form builder used by both the toolbar popup
// and the settings panel inside the pop-out captions window.

const CPIP_DEFAULTS = {
  displayMode: "app",
  autoOpen: true,
  fontFamily: "system-ui",
  fontSize: 40,
  fontWeight: 600,
  lineHeight: 1.3,
  maxLines: 3,
  align: "center",
  textColor: "#ffffff",
  bgColor: "#000000",
  bgOpacity: 0,
  outline: true,
  hlColor: "#000000",
  hlOpacity: 0,
  appearAnim: "fade",
  animMs: 250,
  smoothScroll: true,
  keepHistory: true,
  fadeOld: false,
  karaoke: false,
  autoEnableCC: true,
  hideOnPage: false,
  videoStyle: true,
  clickThrough: false,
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
  ["blurrise", "Blur + rise"],
  ["pop", "Pop"],
  ["wipe", "Wipe"],
];

// Settings, by tab. "hint" is shown under a field.
const CPIP_GROUPS = [["text", "Text"], ["look", "Look"], ["motion", "Motion"], ["general", "General"]];

const CPIP_FIELDS = [
  { group: "text", key: "fontFamily", label: "Font", type: "font" },
  { group: "text", key: "fontSize", label: "Size", type: "range", min: 12, max: 120, step: 1, unit: "px" },
  { group: "text", key: "fontWeight", label: "Weight", type: "select", options: [[300, "Light"], [400, "Regular"], [600, "Semibold"], [700, "Bold"], [900, "Black"]] },
  { group: "text", key: "align", label: "Align", type: "segmented", options: [["left", "Left"], ["center", "Center"], ["right", "Right"]] },
  { group: "text", key: "lineHeight", label: "Line spacing", type: "range", min: 1, max: 2, step: 0.05 },
  { group: "text", key: "maxLines", label: "Lines", type: "range", min: 1, max: 6, step: 1 },

  { group: "look", key: "videoStyle", label: "Use the video's own formatting", type: "checkbox", hint: "For captions made with colours, fonts and positions (e.g. Tom Scott's). Anything they don't set uses your settings." },
  { group: "look", key: "textColor", label: "Text colour", type: "color" },
  { group: "look", key: "outline", label: "Text outline", type: "checkbox" },
  { group: "look", key: "hlColor", label: "Text highlight", type: "color" },
  { group: "look", key: "hlOpacity", label: "Text highlight opacity", type: "range", min: 0, max: 100, step: 5, unit: "%", hint: "A box behind each line of text. 0% turns it off." },
  { group: "look", key: "bgColor", label: "Window background", type: "color" },
  { group: "look", key: "bgOpacity", label: "Background opacity", type: "range", min: 0, max: 100, step: 5, unit: "%", hint: "Desktop app only. 0% lets the desktop show through." },
  { group: "look", key: "fadeOld", label: "Fade older lines", type: "checkbox" },
  { group: "look", key: "karaoke", label: "Karaoke", type: "checkbox", hint: "Light up words as they're spoken." },

  { group: "motion", key: "appearAnim", label: "New lines", type: "select", options: CPIP_ANIMS },
  { group: "motion", key: "animMs", label: "Speed", type: "range", min: 0, max: 800, step: 10, unit: "ms" },
  { group: "motion", key: "smoothScroll", label: "Smoothly scroll lines up", type: "checkbox" },
  { group: "motion", key: "keepHistory", label: "Keep previous lines on screen", type: "checkbox" },

  { group: "general", key: "displayMode", label: "Show captions in", type: "segmented", options: [["app", "Desktop app"], ["browser", "Browser"]] },
  { group: "general", key: "autoOpen", label: "Open the app when a video plays", type: "checkbox" },
  { group: "general", key: "clickThrough", label: "Click-through window", type: "checkbox", hint: "Desktop app: clicks go to whatever is behind the captions. Hover the top-left corner for the button that turns it off." },
  { group: "general", key: "autoEnableCC", label: "Turn on CC automatically", type: "checkbox" },
  { group: "general", key: "hideOnPage", label: "Hide captions on the video", type: "checkbox" },
];

// Settings are saved in the add-on's local storage (on this computer only).
// Settings this add-on doesn't know yet (added by a newer desktop app) are kept
// too, as long as they look like settings: a short name and a simple value.
const cpipSettingsStore = {
  ok([k, v]) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(k)) return false;
    return typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && v.length <= 200);
  },
  pick(o) { return Object.fromEntries(Object.entries(o || {}).filter((e) => this.ok(e))); },
  async load() { return { ...CPIP_DEFAULTS, ...this.pick(await browser.storage.local.get(null)) }; },
  save(obj) { return browser.storage.local.set(this.pick(obj)); },
  async reset() { await browser.storage.local.clear(); return this.save(CPIP_DEFAULTS); },
};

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
  wrap.className = "cpip-fontpick";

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

// Builds the form inside `doc` (can be another window's document), one tab per group.
// onChange(key, value) is called whenever a field changes; onChange(null) resets.
// The open tab is remembered for the life of the page.
let cpipOpenTab = CPIP_GROUPS[0][0];
function cpipBuildSettingsForm(doc, values, onChange) {
  const form = doc.createElement("form");
  form.className = "cpip-form";
  form.addEventListener("submit", (e) => e.preventDefault());

  const tabs = doc.createElement("div");
  tabs.className = "cpip-tabs";
  tabs.setAttribute("role", "tablist");
  form.appendChild(tabs);
  const pages = {};
  const showTab = (g) => {
    cpipOpenTab = g;
    for (const t of tabs.children) t.setAttribute("aria-selected", String(t.dataset.group === g));
    for (const [k, p] of Object.entries(pages)) p.hidden = k !== g;
  };
  for (const [g, label] of CPIP_GROUPS) {
    const t = doc.createElement("button");
    t.type = "button";
    t.className = "cpip-tab";
    t.setAttribute("role", "tab");
    t.dataset.group = g;
    t.textContent = label;
    t.addEventListener("click", () => showTab(g));
    tabs.appendChild(t);
    const page = doc.createElement("div");
    page.className = "cpip-page";
    page.setAttribute("role", "tabpanel");
    pages[g] = page;
    form.appendChild(page);
  }

  for (const f of CPIP_FIELDS) {
    const row = doc.createElement(f.type === "font" || f.type === "segmented" ? "div" : "label");
    row.className = "cpip-row cpip-" + f.type;
    const head = doc.createElement("span");
    head.className = "cpip-label";
    head.textContent = f.label;
    row.appendChild(head);
    const current = values[f.key] ?? CPIP_DEFAULTS[f.key];
    pages[f.group].appendChild(row);
    const addHint = () => {
      if (!f.hint) return;
      const h = doc.createElement("small");
      h.className = "cpip-hint";
      h.textContent = f.hint;
      row.appendChild(h);
    };

    if (f.type === "font") {
      row.appendChild(cpipBuildFontPicker(doc, current, (v) => onChange(f.key, v)));
      addHint();
      continue;
    }
    if (f.type === "segmented") {
      const seg = doc.createElement("div");
      seg.className = "cpip-seg";
      seg.setAttribute("role", "radiogroup");
      for (const [v, text] of f.options) {
        const b = doc.createElement("button");
        b.type = "button";
        b.textContent = text;
        b.setAttribute("role", "radio");
        b.setAttribute("aria-checked", String(String(v) === String(current)));
        b.addEventListener("click", () => {
          for (const o of seg.children) o.setAttribute("aria-checked", String(o === b));
          onChange(f.key, v);
        });
        seg.appendChild(b);
      }
      row.appendChild(seg);
      addHint();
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
    if (f.type === "checkbox") {
      input.className = "cpip-switch";
      input.setAttribute("role", "switch");
      input.checked = !!current;
    } else input.value = current;

    let readout = null;
    const fill = () => {
      if (f.type !== "range") return;
      const pct = ((parseFloat(input.value) - f.min) / (f.max - f.min)) * 100;
      input.style.setProperty("--fill", pct + "%");
    };
    if (f.type === "range") {
      readout = doc.createElement("output");
      readout.textContent = current + (f.unit || "");
      fill();
    }
    if (f.type === "color") {
      readout = doc.createElement("output");
      readout.textContent = String(current).toUpperCase();
    }

    const read = () => {
      if (f.type === "checkbox") return input.checked;
      if (typeof CPIP_DEFAULTS[f.key] === "number") {
        const n = parseFloat(input.value);
        return Number.isFinite(n) ? n : CPIP_DEFAULTS[f.key];
      }
      return input.value.trim() || CPIP_DEFAULTS[f.key];
    };
    input.addEventListener(f.type === "range" || f.type === "color" ? "input" : "change", () => {
      const v = read();
      if (readout) readout.textContent = f.type === "color" ? String(v).toUpperCase() : v + (f.unit || "");
      fill();
      onChange(f.key, v);
    });

    if (readout) head.appendChild(readout);
    row.appendChild(input);
    addHint();
  }

  const reset = doc.createElement("button");
  reset.type = "button";
  reset.className = "cpip-reset";
  reset.textContent = "Reset all to defaults";
  reset.addEventListener("click", () => onChange(null, null));
  pages.general.appendChild(reset);

  showTab(pages[cpipOpenTab] ? cpipOpenTab : CPIP_GROUPS[0][0]);
  return form;
}

// CSS for the form, shared by the popup and the pop-out window.
// Colours follow the page's colour scheme; set --cpip-accent to change the accent.
const CPIP_FORM_CSS = `
.cpip-form { --acc: var(--cpip-accent, #4f8cff); --line: color-mix(in srgb, currentColor 16%, transparent);
  --soft: color-mix(in srgb, currentColor 7%, transparent);
  display: flex; flex-direction: column; gap: 4px; font: 13px/1.35 system-ui, sans-serif; }
.cpip-tabs { display: flex; gap: 2px; padding: 3px; border-radius: 10px; background: var(--soft); margin-bottom: 6px; }
.cpip-tab { flex: 1; border: 0; background: none; color: inherit; font: 600 12px system-ui, sans-serif;
  padding: 6px 4px; border-radius: 7px; cursor: pointer; opacity: .65; transition: background .15s, opacity .15s; }
.cpip-tab:hover { opacity: 1; }
.cpip-tab[aria-selected="true"] { opacity: 1; background: var(--acc); color: #fff; }
.cpip-page { display: flex; flex-direction: column; gap: 2px; animation: cpip-in .18s ease; }
.cpip-page[hidden] { display: none; }
@keyframes cpip-in { from { opacity: 0; transform: translateY(4px); } }

.cpip-row { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 6px 10px;
  padding: 8px 6px; border-radius: 8px; }
.cpip-row:hover { background: var(--soft); }
.cpip-label { display: flex; justify-content: space-between; gap: 8px; min-width: 0; }
.cpip-label output { opacity: .6; font-variant-numeric: tabular-nums; }
.cpip-hint { grid-column: 1 / -1; opacity: .55; font-size: 11.5px; margin-top: -2px; }
.cpip-row.cpip-range .cpip-label, .cpip-row.cpip-font .cpip-label, .cpip-row.cpip-segmented .cpip-label { grid-column: 1 / -1; }
.cpip-row.cpip-range input, .cpip-row > .cpip-fontpick, .cpip-seg { grid-column: 1 / -1; }

.cpip-row select { min-width: 130px; padding: 5px 8px; font: inherit; color: inherit; background: var(--soft);
  border: 1px solid var(--line); border-radius: 7px; }
.cpip-row select option { color: initial; }
.cpip-row input[type=color] { width: 34px; height: 26px; padding: 0; border: 1px solid var(--line);
  border-radius: 7px; background: none; cursor: pointer; }
.cpip-row input[type=color]::-webkit-color-swatch-wrapper { padding: 2px; }
.cpip-row input[type=color]::-webkit-color-swatch { border: 0; border-radius: 5px; }
.cpip-row input[type=color]::-moz-color-swatch { border: 0; border-radius: 5px; }

.cpip-range input { -webkit-appearance: none; appearance: none; width: 100%; height: 18px; margin: 0;
  background: transparent; cursor: pointer; }
.cpip-range input::-webkit-slider-runnable-track { height: 4px; border-radius: 2px;
  background: linear-gradient(to right, var(--acc) var(--fill, 0%), var(--line) var(--fill, 0%)); }
.cpip-range input::-moz-range-track { height: 4px; border-radius: 2px; background: var(--line); }
.cpip-range input::-moz-range-progress { height: 4px; border-radius: 2px; background: var(--acc); }
.cpip-range input::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; margin-top: -6px;
  border-radius: 50%; background: #fff; border: 0; box-shadow: 0 1px 4px #0007; transition: transform .1s; }
.cpip-range input::-moz-range-thumb { width: 16px; height: 16px; border-radius: 50%; background: #fff; border: 0;
  box-shadow: 0 1px 4px #0007; }
.cpip-range input:active::-webkit-slider-thumb { transform: scale(1.2); }

.cpip-switch { -webkit-appearance: none; appearance: none; position: relative; width: 36px; height: 20px; margin: 0;
  border-radius: 10px; background: var(--line); cursor: pointer; transition: background .18s; flex: none; }
.cpip-switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%;
  background: #fff; box-shadow: 0 1px 3px #0006; transition: transform .18s cubic-bezier(.2,.7,.2,1); }
.cpip-switch:checked { background: var(--acc); }
.cpip-switch:checked::after { transform: translateX(16px); }

.cpip-seg { display: flex; padding: 2px; gap: 2px; border-radius: 8px; background: var(--soft); }
.cpip-seg button { flex: 1; border: 0; background: none; color: inherit; font: inherit; padding: 5px 6px;
  border-radius: 6px; cursor: pointer; opacity: .7; }
.cpip-seg button:hover { opacity: 1; }
.cpip-seg button[aria-checked="true"] { opacity: 1; background: color-mix(in srgb, currentColor 18%, transparent); font-weight: 600; }

.cpip-reset { align-self: flex-start; margin: 8px 6px 2px; font: inherit; padding: 6px 12px; cursor: pointer;
  color: inherit; background: var(--soft); border: 1px solid var(--line); border-radius: 7px; }
.cpip-reset:hover { background: color-mix(in srgb, #e5484d 22%, transparent); }

.cpip-fontpick { position: relative; }
.cpip-font-btn { width: 100%; text-align: left; font-size: 16px; padding: 6px 28px 6px 10px; cursor: pointer;
  border: 1px solid var(--line); border-radius: 7px; background: var(--soft); color: inherit; position: relative;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cpip-font-btn::after { content: "▾"; position: absolute; right: 10px; top: 50%; transform: translateY(-50%);
  font: 12px system-ui, sans-serif; opacity: .7; }
.cpip-font-pop { position: absolute; z-index: 10; left: 0; right: 0; top: calc(100% + 4px);
  background: Canvas; color: CanvasText; border: 1px solid var(--line); border-radius: 8px;
  box-shadow: 0 10px 30px #0008; padding: 6px; }
.cpip-font-pop[hidden] { display: none; }
.cpip-font-pop input { width: 100%; box-sizing: border-box; padding: 6px 8px; font: 13px system-ui, sans-serif; margin-bottom: 4px;
  color: inherit; background: var(--soft, transparent); border: 1px solid #8886; border-radius: 6px; }
.cpip-font-list { max-height: 220px; overflow-y: auto; }
.cpip-font-opt { font-size: 17px; padding: 5px 8px; border-radius: 5px; cursor: pointer;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cpip-font-opt[aria-selected="true"] { font-weight: 700; }
.cpip-font-opt.cpip-active { background: var(--cpip-accent, Highlight); color: #fff; }
`;

if (typeof module !== "undefined") module.exports = { CPIP_DEFAULTS, CPIP_FIELDS, CPIP_GROUPS };
