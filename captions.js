// Parsing of YouTube timedtext responses (json3, srv3/srv1 XML, WebVTT) and
// lookup of the caption text that is on screen at a given time.
// Event shape: { start, end, segs: [{ t, text }] }, all times in ms;
// seg.t is an offset from the event's start (word timing in auto captions).

const Captions = (() => {
  function parse(body) {
    const s = body.trim().replace(/^\)\]\}'\s*/, "");
    let events = [];
    if (s.startsWith("{")) events = parseJson3(JSON.parse(s));
    else if (s.startsWith("WEBVTT")) events = parseVtt(s);
    else if (s.startsWith("<")) events = parseXml(s);
    return events.sort((a, b) => a.start - b.start);
  }

  function parseJson3(j) {
    const out = [];
    for (const e of j.events || []) {
      if (!e.segs || e.dDurationMs == null) continue;
      const segs = e.segs.map((g) => ({ t: g.tOffsetMs || 0, text: g.utf8 || "" }));
      if (!segs.some((g) => g.text.trim())) continue; // skip pure "\n" append events
      const start = e.tStartMs || 0;
      out.push({ start, end: start + e.dDurationMs, segs });
    }
    return out;
  }

  function decodeEntities(str) {
    if (!/&/.test(str)) return str;
    const doc = new DOMParser().parseFromString(`<!doctype html><body>${str}`, "text/html");
    return doc.body.textContent;
  }

  function parseXml(s) {
    const doc = new DOMParser().parseFromString(s, "text/xml");
    const out = [];
    // srv3: <p t="ms" d="ms"><s t="ms">word</s></p>
    for (const p of doc.querySelectorAll("body > p")) {
      const start = +p.getAttribute("t") || 0;
      const end = start + (+p.getAttribute("d") || 0);
      const sNodes = p.querySelectorAll("s");
      const segs = sNodes.length
        ? [...sNodes].map((n) => ({ t: +n.getAttribute("t") || 0, text: n.textContent }))
        : [{ t: 0, text: p.textContent }];
      if (segs.some((g) => g.text.trim())) out.push({ start, end, segs });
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

  return { parse, linesAt, timeline };
})();

if (typeof module !== "undefined") module.exports = Captions;
