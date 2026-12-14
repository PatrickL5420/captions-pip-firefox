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
  autoEnableCC: true,
  hideOnPage: false,
};

const CPIP_FONTS = [
  "system-ui", "Arial", "Helvetica", "Verdana", "Tahoma", "Trebuchet MS", "Segoe UI",
  "Roboto", "Open Sans", "Georgia", "Times New Roman", "Courier New", "Consolas",
  "Comic Sans MS", "Impact",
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
  { key: "autoEnableCC", label: "Turn on CC automatically", type: "checkbox" },
  { key: "hideOnPage", label: "Hide captions on the video", type: "checkbox" },
];

// Builds the form inside `doc` (can be another window's document).
// onChange(key, value) is called whenever a field changes.
function cpipBuildSettingsForm(doc, values, onChange) {
  const form = doc.createElement("form");
  form.className = "cpip-form";
  form.addEventListener("submit", (e) => e.preventDefault());
  const fontListId = "cpip-fonts";

  for (const f of CPIP_FIELDS) {
    const row = doc.createElement("label");
    row.className = "cpip-row" + (f.type === "checkbox" ? " cpip-check" : "");
    const name = doc.createElement("span");
    name.textContent = f.label;
    row.appendChild(name);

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
      input.type = f.type === "font" ? "text" : f.type;
      if (f.type === "font") {
        // Any font installed on the computer works; the list is just suggestions.
        input.setAttribute("list", fontListId);
        input.placeholder = "Any installed font";
        input.spellcheck = false;
      }
      for (const a of ["min", "max", "step"]) if (f[a] != null) input[a] = f[a];
    }

    const current = values[f.key] ?? CPIP_DEFAULTS[f.key];
    if (f.type === "checkbox") input.checked = !!current;
    else input.value = current;

    let readout = null;
    if (f.type === "range") {
      readout = doc.createElement("output");
      readout.textContent = current + (f.unit || "");
    }

    const read = () => {
      if (f.type === "checkbox") return input.checked;
      if (f.type === "range" || f.type === "number" || typeof CPIP_DEFAULTS[f.key] === "number") {
        const n = parseFloat(input.value);
        return Number.isFinite(n) ? n : CPIP_DEFAULTS[f.key];
      }
      return input.value.trim() || CPIP_DEFAULTS[f.key];
    };
    input.addEventListener(f.type === "range" || f.type === "font" ? "input" : "change", () => {
      const v = read();
      if (readout) readout.textContent = v + (f.unit || "");
      onChange(f.key, v);
    });

    row.appendChild(input);
    if (readout) row.appendChild(readout);
    form.appendChild(row);
  }

  const list = doc.createElement("datalist");
  list.id = fontListId;
  for (const font of CPIP_FONTS) {
    const o = doc.createElement("option");
    o.value = font;
    list.appendChild(o);
  }
  form.appendChild(list);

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
.cpip-row input[type=text], .cpip-row select { width: 100%; box-sizing: border-box; padding: 3px 6px; font: inherit; }
.cpip-row input[type=range] { width: 100%; }
.cpip-row input[type=color] { width: 44px; height: 24px; padding: 0; border: 0; background: none; }
.cpip-row output { min-width: 38px; text-align: right; font-variant-numeric: tabular-nums; opacity: .7; }
.cpip-reset { justify-self: start; margin-top: 4px; font: inherit; padding: 4px 10px; cursor: pointer; }
`;

if (typeof module !== "undefined") module.exports = { CPIP_DEFAULTS, CPIP_FIELDS };
