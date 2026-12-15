// Parsing of YouTube timedtext responses (json3, srv3/srv1 XML, WebVTT) and
// lookup of the caption text that is on screen at a given time.
// Event shape: { start, end, segs: [{ t, text, st? }], pos?, ju? }, all times in ms;
// seg.t is an offset from the event's start (word timing in auto captions).
//
// Formatted captions (YouTube's "srv3"/json3 styling, e.g. Tom Scott's videos)
// also carry, where the author set them:
//   seg.st  pen: { b, i, u, fc, fo, bc, bo, ec, et, fs, sz, of }
//           (bold, italic, underline, text colour #rrggbb + alpha 0-255, background
//           colour + alpha, edge colour + type, font style, size %, sub/superscript)
//   e.pos   window position: { ap (anchor 0-8), ah, av (0-100 %) }
//   e.ju    justification: 0 left, 1 right, 2 centre
//   e.win   window id (events in one window stack together)

const Captions = (() => {
  function parse(body) {
    const s = body.trim().replace(/^\)\]\}'\s*/, "");
    let events = [];
    if (s.startsWith("{")) events = parseJson3(JSON.parse(s));
    else if (s.startsWith("WEBVTT")) events = parseVtt(s);
    else if (s.startsWith("<")) events = parseXml(s);
    return events.sort((a, b) => a.start - b.start);
  }

  const hex = (n) => "#" + (n >>> 0 & 0xffffff).toString(16).padStart(6, "0");
  // Keep only what the author actually set.
  function cleanPen(p) {
    if (!p) return null;
    const out = {};
    for (const [k, v] of Object.entries(p)) if (v != null && v !== "" && !Number.isNaN(v)) out[k] = v;
    return Object.keys(out).length ? out : null;
  }
  function penFromJson(p = {}) {
    return cleanPen({
      b: p.bAttr ? 1 : undefined, i: p.iAttr ? 1 : undefined, u: p.uAttr ? 1 : undefined,
      fc: p.fcForeColor != null ? hex(p.fcForeColor) : undefined, fo: p.foForeAlpha,
      bc: p.bcBackColor != null ? hex(p.bcBackColor) : undefined, bo: p.boBackAlpha,
      ec: p.ecEdgeColor != null ? hex(p.ecEdgeColor) : undefined, et: p.etEdgeType,
      fs: p.fsFontStyle, sz: p.szPenSize, of: p.ofOffset,
    });
  }
  const posFrom = (w) => (w && (w.apPoint != null || w.ahHorPos != null || w.avVerPos != null)
    ? { ap: w.apPoint ?? 7, ah: w.ahHorPos ?? 50, av: w.avVerPos ?? 100 } : null);

  function parseJson3(j) {
    const pens = (j.pens || []).map(penFromJson);
    const positions = (j.wpWinPositions || []).map(posFrom);
    const styles = j.wsWinStyles || [];
    const windows = new Map(); // window-definition events: id -> { wp, ws }
    const out = [];
    for (const e of j.events || []) {
      if (e.id != null && !e.segs) windows.set(e.id, { wp: e.wpWinPosId, ws: e.wsWinStyleId });
      if (!e.segs || e.dDurationMs == null) continue;
      const win = e.wWinId != null ? windows.get(e.wWinId) : null;
      const segs = e.segs.map((g) => {
        const seg = { t: g.tOffsetMs || 0, text: g.utf8 || "" };
        const pen = pens[g.pPenId ?? e.pPenId];
        if (pen) seg.st = pen;
        return seg;
      });
      if (!segs.some((g) => g.text.trim())) continue; // skip pure "\n" append events
      const start = e.tStartMs || 0;
      const ev = { start, end: start + e.dDurationMs, segs };
      const pos = positions[e.wpWinPosId ?? win?.wp];
      if (pos) ev.pos = pos;
      const ju = styles[e.wsWinStyleId ?? win?.ws]?.juJustifCode;
      if (ju != null) ev.ju = ju;
      if (e.wWinId != null) ev.win = e.wWinId;
      out.push(ev);
    }
    return out;
  }

  function decodeEntities(str) {
    if (!/&/.test(str)) return str;
    const doc = new DOMParser().parseFromString(`<!doctype html><body>${str}`, "text/html");
    return doc.body.textContent;
  }

  function penFromXml(el) {
    const n = (a) => (el.hasAttribute(a) ? +el.getAttribute(a) : undefined);
    const c = (a) => {
      const v = el.getAttribute(a);
      return v && /^#?[\da-f]{6}$/i.test(v) ? "#" + v.replace("#", "").toLowerCase() : undefined;
    };
    return cleanPen({
      b: n("b") ? 1 : undefined, i: n("i") ? 1 : undefined, u: n("u") ? 1 : undefined,
      fc: c("fc"), fo: n("fo"), bc: c("bc"), bo: n("bo"), ec: c("ec"), et: n("et"),
      fs: n("fs"), sz: n("sz"), of: n("of"),
    });
  }

  function parseXml(s) {
    const doc = new DOMParser().parseFromString(s, "text/xml");
    const out = [];
    // srv3: <head> defines pens, window styles and positions;
    // <p t="ms" d="ms" p= wp= ws= w=><s t="ms" p=>word</s></p>
    const byId = (sel, fn) => new Map([...doc.querySelectorAll(sel)].map((el) => [el.getAttribute("id"), fn(el)]));
    const pens = byId("head > pen", penFromXml);
    const positions = byId("head > wp", (el) => posFrom({
      apPoint: el.hasAttribute("ap") ? +el.getAttribute("ap") : undefined,
      ahHorPos: el.hasAttribute("ah") ? +el.getAttribute("ah") : undefined,
      avVerPos: el.hasAttribute("av") ? +el.getAttribute("av") : undefined,
    }));
    const styles = byId("head > ws", (el) => (el.hasAttribute("ju") ? +el.getAttribute("ju") : undefined));
    const windows = byId("body > w", (el) => ({ wp: el.getAttribute("wp"), ws: el.getAttribute("ws") }));
    for (const p of doc.querySelectorAll("body > p")) {
      const start = +p.getAttribute("t") || 0;
      const end = start + (+p.getAttribute("d") || 0);
      const pPen = pens.get(p.getAttribute("p"));
      const segs = [];
      for (const node of p.childNodes) {
        if (node.nodeType === 1 && node.nodeName === "br") { segs.push({ t: 0, text: "\n" }); continue; }
        const text = node.textContent;
        if (!text) continue;
        const seg = { t: node.nodeType === 1 ? +node.getAttribute("t") || 0 : 0, text };
        const pen = (node.nodeType === 1 && pens.get(node.getAttribute("p"))) || pPen;
        if (pen) seg.st = pen;
        segs.push(seg);
      }
      if (!segs.some((g) => g.text.trim())) continue;
      const ev = { start, end, segs };
      const w = windows.get(p.getAttribute("w"));
      const pos = positions.get(p.getAttribute("wp") ?? w?.wp);
      if (pos) ev.pos = pos;
      const ju = styles.get(p.getAttribute("ws") ?? w?.ws);
      if (ju != null) ev.ju = ju;
      if (p.hasAttribute("w")) ev.win = p.getAttribute("w");
      out.push(ev);
    }
    // srv1: <transcript><text start="s" dur="s">...</text></transcript>
    for (const t of doc.querySelectorAll("transcript > text")) {
      const start = Math.round(parseFloat(t.getAttribute("start")) * 1000) || 0;
      const end = start + Math.round(parseFloat(t.getAttribute("dur") || "0") * 1000);
      const text = decodeEntities(t.textContent);
      if (text.trim()) out.push({ start, end, segs: [{ t: 0, text }] });
    }
    return out;
  }

  function vttTime(ts) {
    const parts = ts.trim().split(":").map(parseFloat);
    while (parts.length < 3) parts.unshift(0);
    return Math.round((parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000);
  }

  function parseVtt(s) {
    const out = [];
    for (const block of s.split(/\r?\n\r?\n/)) {
      const lines = block.split(/\r?\n/);
      const i = lines.findIndex((l) => l.includes("-->"));
      if (i < 0) continue;
      const [a, b] = lines[i].split("-->");
      const text = lines.slice(i + 1).join("\n").replace(/<[^>]+>/g, "");
      if (text.trim()) {
        out.push({ start: vttTime(a), end: vttTime(b.trim().split(/\s+/)[0]), segs: [{ t: 0, text }] });
      }
    }
    return out;
  }

  // Text visible at time t (ms), as an array of non-empty lines.
  // With full = false, lines contain only the words spoken so far (how
  // YouTube shows auto captions). With full = true (karaoke), lines contain all
  // their words, and lines.spoken[i] says how many characters have been spoken.
  const norm = (l) => l.replace(/\s+/g, " ").trim();

  function linesAt(events, t, full = false) {
    const out = [];
    const spoken = [];
    for (const e of events) {
      if (e.start > t) break;
      if (t >= e.end) continue;
      const said = e.segs.filter((g) => e.start + g.t <= t).map((g) => g.text).join("");
      const text = full ? e.segs.map((g) => g.text).join("") : said;
      const saidLines = said.split("\n");
      text.split("\n").forEach((line, k) => {
        const n = norm(line);
        if (!n) return;
        out.push(n);
        spoken.push(Math.min(n.length, norm(saidLines[k] ?? "").length));
      });
    }
    out.spoken = spoken;
    return out;
  }

  // Fast lookup for playback: the visible text only changes at an event start,
  // an event end, or when a word appears. Between those moments the previous
  // result (the same array object) is returned without searching again.
  function timeline(events) {
    const starts = events.map((e) => e.start);
    const maxDur = events.reduce((m, e) => Math.max(m, e.end - e.start), 0);
    const pts = new Set([0]);
    for (const e of events) {
      pts.add(e.start);
      pts.add(e.end);
      for (const g of e.segs) pts.add(e.start + g.t);
    }
    const points = Float64Array.from(pts).sort();

    // First index whose value is > t.
    const upper = (arr, t) => {
      let lo = 0, hi = arr.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] <= t) lo = mid + 1; else hi = mid; }
      return lo;
    };

    let lo = Infinity, hi = -Infinity, cached = [], cachedFull = false;
    return {
      at(t, full = false) {
        if (t >= lo && t < hi && full === cachedFull) return cached;
        cachedFull = full;
        const i = upper(points, t);
        lo = i > 0 ? points[i - 1] : -Infinity;
        hi = i < points.length ? points[i] : Infinity;
        // Only events starting within maxDur before t can still be showing.
        const end = upper(starts, t);
        let begin = end;
        while (begin > 0 && starts[begin - 1] > t - maxDur - 1) begin--;
        cached = linesAt(events.slice(begin, end), t, full);
        return cached;
      },
    };
  }

  // Does this track carry its own formatting (colours, fonts, positions...)?
  // Plain and auto-generated captions only use YouTube's defaults.
  const PLAIN_PEN_KEYS = new Set(["fo", "of", "sz"]);
  function isStyled(events) {
    for (const e of events) {
      // Only a position away from the bottom counts (auto captions sit bottom-left).
      if (e.pos && e.pos.av < 90) return true;
      for (const g of e.segs) {
        if (!g.st) continue;
        for (const [k, v] of Object.entries(g.st)) {
          if (k === "fs" && (v === 0 || v === 4)) continue;
          if (k === "sz" && v !== 100) return true;
          if (k === "of" && v !== 1) return true;
          if (!PLAIN_PEN_KEYS.has(k)) return true;
        }
      }
    }
    return false;
  }

  // Formatted captions on screen at time t: blocks of events that share a window
  // (or a position), each with the segments shown so far. Cached between changes.
  function styledTimeline(events) {
    const starts = events.map((e) => e.start);
    const maxDur = events.reduce((m, e) => Math.max(m, e.end - e.start), 0);
    const pts = new Set([0]);
    for (const e of events) {
      pts.add(e.start);
      pts.add(e.end);
      for (const g of e.segs) pts.add(e.start + g.t);
    }
    const points = Float64Array.from(pts).sort();
    const upper = (arr, t) => {
      let lo = 0, hi = arr.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] <= t) lo = mid + 1; else hi = mid; }
      return lo;
    };
    let lo = Infinity, hi = -Infinity, cached = { key: "", blocks: [] };
    return {
      at(t) {
        if (t >= lo && t < hi) return cached;
        const i = upper(points, t);
        lo = i > 0 ? points[i - 1] : -Infinity;
        hi = i < points.length ? points[i] : Infinity;
        const end = upper(starts, t);
        let begin = end;
        while (begin > 0 && starts[begin - 1] > t - maxDur - 1) begin--;
        const blocks = new Map();
        let key = "";
        for (let k = begin; k < end; k++) {
          const e = events[k];
          if (t >= e.end) continue;
          const segs = e.segs.filter((g) => e.start + g.t <= t);
          if (!segs.some((g) => g.text.trim())) continue;
          const pos = e.pos || { ap: 7, ah: 50, av: 100 };
          const bk = e.win != null ? "w" + e.win : `p${pos.ap},${pos.ah},${pos.av}`;
          let b = blocks.get(bk);
          if (!b) blocks.set(bk, (b = { key: bk, pos, ju: e.ju, events: [] }));
          b.events.push({ id: k, segs });
          key += `${bk}:${k}:${segs.length};`;
        }
        if (key !== cached.key) cached = { key, blocks: [...blocks.values()] };
        return cached;
      },
    };
  }

  return { parse, linesAt, timeline, isStyled, styledTimeline };
})();

if (typeof module !== "undefined") module.exports = Captions;
