import { loadZonaHuniData } from "./data-source.js";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_PHOTO_BUCKET } from "./supabase-config.js";
import { animate, stagger } from "https://cdn.jsdelivr.net/npm/motion@11.11.13/+esm";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const FILES = {
  points: "Titik_Fasilitas.json",
  score: "Skoring_Kelayakan_Lingkungan.json",
  drainBuffer: "Buffer_Drainase.json",
  trashBuffer: "Buffer_TongSampah.json",
  roads: "Jaringan_Jalan.json",
  priority: "Zona_Prioritas_Fasilitas.json",
};
const CATS = {
  Pohon: {
    class: "tree",
    color: "#3f8a55",
    icon: '<svg viewBox="0 0 24 24"><path d="M12 21v-7m0 0c-5 0-7-3-7-6 0-2 2-4 4-4 1-3 6-3 7 0 3 0 5 2 5 5 0 3-3 5-9 5Z"/><path d="M8 11c1 1 2 1 4 1m4-4c-1 2-2 3-4 4"/></svg>',
  },
  Drainase: {
    class: "drain",
    color: "#2f6f9f",
    icon: '<svg viewBox="0 0 24 24"><path d="M3 7h18M3 12h18M3 17h18"/><path d="M7 5v14m10-14v14"/></svg>',
  },
  "Tempat Sampah": {
    class: "trash",
    color: "#c9432f",
    icon: '<svg viewBox="0 0 24 24"><path d="M4 7h16m-13 0 1 14h8l1-14M9 7V4h6v3m-4 4v6m3-6v6"/></svg>',
  },
};
let DATA = {},
  maps = {},
  charts = [];
const fmt = (n, d = 2) =>
  Number(n || 0).toLocaleString("id-ID", {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  });
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
async function load() {
  const result = await loadZonaHuniData();
  DATA = result.data;
  document.documentElement.dataset.spatialSource = result.source;
}
function toast(t) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = t;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2500);
}
function areas() {
  return DATA.score.features;
}
function regionByName(n) {
  return areas().find((f) => f.properties.Name === n);
}
function pointsIn(region) {
  return DATA.points.features.filter((f) =>
    turf.booleanPointInPolygon(f, region),
  );
}
function counts(points) {
  return Object.fromEntries(
    Object.keys(CATS).map((k) => [
      k,
      points.filter((p) => p.properties.Name === k).length,
    ]),
  );
}
function areaKm2(f) {
  return turf.area(f) / 1e6;
}
function clippedBufferCoverage(buffers, region) {
  const clipped = [];
  let hit = 0;
  for (const b of buffers) {
    try {
      if (!turf.booleanIntersects(b, region)) continue;
      hit++;
      const x = turf.intersect(turf.featureCollection([b, region]));
      if (x && turf.area(x) > 0) clipped.push(x);
    } catch (e) {
      console.warn("Buffer geometry skipped", e);
    }
  }
  let merged = null;
  if (clipped.length) {
    try {
      merged =
        clipped.length === 1
          ? clipped[0]
          : turf.union(turf.featureCollection(clipped));
    } catch (e) {
      console.warn("Union batch failed; retry pairwise", e);
      try {
        merged = clipped[0];
        for (let i = 1; i < clipped.length; i++)
          merged = turf.union(turf.featureCollection([merged, clipped[i]]));
      } catch (err) {
        console.error("Buffer union could not be calculated", err);
        return {
          area: null,
          pct: null,
          intersections: hit,
          calculationError: true,
        };
      }
    }
  }
  const area = merged ? turf.area(merged) : 0;
  const total = turf.area(region);
  return {
    area,
    pct: total ? Math.min(100, (area / total) * 100) : 0,
    intersections: hit,
    calculationError: false,
  };
}
function countRoadFeaturesInRegion(region) {
  let features = 0;

  for (const road of DATA.roads.features) {
    if (!road.geometry) continue;

    try {
      if (turf.booleanIntersects(road, region)) {
        features += 1;
      }
    } catch (error) {
      console.warn(
        "Road feature intersection could not be checked",
        road?.properties?.Name,
        error,
      );
    }
  }

  return features;
}
function nearest(region, category) {
  const pts = DATA.points.features.filter(
    (p) => p.properties.Name === category,
  );
  if (!pts.length) return null;
  const center =
    typeof turf.centerOfMass === "function"
      ? turf.centerOfMass(region)
      : turf.centroid(region);
  let best = null,
    bestKm = Infinity;
  for (const p of pts) {
    const d = turf.distance(center, p, { units: "kilometers" });
    if (Number.isFinite(d) && d < bestKm) {
      bestKm = d;
      best = p;
    }
  }
  return best ? { feature: best, km: bestKm, category } : null;
}
function clippedZoneArea(zone, region) {
  try {
    const clipped = turf.intersect(turf.featureCollection([zone, region]));
    return clipped ? turf.area(clipped) : 0;
  } catch (e) {
    console.warn(
      "Zone intersection could not be calculated",
      zone?.properties?.Name,
      e,
    );
    return null;
  }
}
function zoneIntersections(region) {
  return DATA.priority.features
    .filter((f) => {
      try {
        return turf.booleanIntersects(f, region);
      } catch (e) {
        console.warn("Zone intersection test failed", f?.properties?.Name, e);
        return false;
      }
    })
    .map((f) => ({ feature: f, area: clippedZoneArea(f, region) }))
    .filter((x) => x.area === null || x.area > 0);
}
/* ====================== Gerak ======================
   GSAP + ScrollTrigger : urutan masuk, scroll, hitung angka, gambar SVG
   Motion               : mikro-interaksi (magnet tombol, panel, bar hasil)
   Lenis                : scroll halus (hanya Beranda; peta memakai scroll asli) */
const REDUCE = matchMedia("(prefers-reduced-motion: reduce)").matches;
const CAN_HOVER = matchMedia("(hover: hover) and (pointer: fine)").matches;
const HH = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hh")) || 60;

function splitWords(el) {
  if (el.dataset.splitDone) return [];
  el.dataset.splitDone = "1";
  el.setAttribute("aria-label", el.textContent.trim());
  const out = [];
  const walk = (node) => {
    [...node.childNodes].forEach((n) => {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        n.textContent.split(/(\s+)/).forEach((t) => {
          if (!t) return;
          if (/^\s+$/.test(t)) return frag.append(document.createTextNode(" "));
          const w = document.createElement("span");
          w.className = "w";
          w.setAttribute("aria-hidden", "true");
          const i = document.createElement("span");
          i.className = "wi";
          i.textContent = t;
          w.append(i);
          frag.append(w);
          out.push(i);
        });
        n.replaceWith(frag);
      } else if (n.nodeType === 1) walk(n);
    });
  };
  walk(el);
  return out;
}

function countUp(el, duration = 1.1) {
  const raw = el.textContent.trim();
  if (!/^[\d.,]+$/.test(raw)) return;
  const dec = raw.includes(",") ? raw.split(",")[1].length : 0;
  const target = parseFloat(raw.replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(target)) return;
  if (REDUCE) return;
  animate(0, target, {
    duration,
    ease: [0.16, 1, 0.3, 1],
    onUpdate: (v) => (el.textContent = fmt(v, dec)),
    onComplete: () => (el.textContent = raw),
  });
}

function revealAll() {
  $$("[data-split],[data-hero]").forEach((e) => (e.style.visibility = "visible"));
}

/* =====================================================================
   ZonaHuni v37 — peringkat, temuan, sebelum/sesudah, perbandingan,
   kartu hover, marker foto, skeleton. Semua angka dihitung dari DATA.
   ===================================================================== */
const STATUS_COLOR = { Layak: "#2867B2", "Cukup Layak": "#E3A72F", "Prioritas Perbaikan": "#E34F55" };
const validScore = (f) => f.properties.Skor_IKLP !== null && f.properties.Skor_IKLP !== "" && Number.isFinite(Number(f.properties.Skor_IKLP));
const rankedAll = () => areas().filter(validScore).sort((a, b) => Number(b.properties.Skor_IKLP) - Number(a.properties.Skor_IKLP));
const mapLink = (name) => `peta.html?kawasan=${encodeURIComponent(name)}`;
const nextTick = () => new Promise((r) => setTimeout(r, 0));
const AN_CACHE = new Map();
function analysisCached(f) {
  const k = f.properties.Name;
  if (!AN_CACHE.has(k)) AN_CACHE.set(k, analysis(f));
  return AN_CACHE.get(k);
}
function onceVisible(el, fn, rootMargin = "0px 0px -8% 0px") {
  if (!el) return;
  if (!("IntersectionObserver" in window)) return fn();
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { io.disconnect(); fn(); }
  }, { rootMargin });
  io.observe(el);
}
const countNums = (root) => $$("[data-num]", root).forEach((el) => countUp(el, 1.2));
const refreshScroll = () => { try { window.ScrollTrigger?.refresh(); } catch {} };

/* Gagal memuat: ganti skeleton dengan pesan + tombol coba lagi (bukan layar kosong) */
function showLoadError() {
  $$("[data-skeleton]").forEach((host) => {
    host.removeAttribute("data-skeleton");
    host.innerHTML = '<div class="zx-error" role="alert"><b>Data belum bisa dimuat</b><p>Periksa koneksi internet, lalu coba lagi.</p><button type="button" class="zx-retry">Coba lagi</button></div>';
  });
  $$(".zx-retry").forEach((b) => b.addEventListener("click", () => location.reload()));
  $$(".chart-area.is-loading").forEach((c) => c.classList.remove("is-loading"));
}

/* ---------- Beranda: peringkat 10 perumahan ---------- */
function initHomeRanking() {
  const host = $("#homeRanking");
  if (!host) return;
  const list = rankedAll();
  host.removeAttribute("data-skeleton");
  host.innerHTML = list.map((f, i) => {
    const p = f.properties, score = Number(p.Skor_IKLP);
    const c = STATUS_COLOR[p.Status_IKL] || "#94A3B8";
    return `<li><a class="zx-rank-row" href="${mapLink(p.Name)}" style="--c:${c};--w:${Math.max(1.5, Math.min(100, score * 100)).toFixed(1)}%" aria-label="Peringkat ${i + 1}: ${esc(p.Name)}, skor ${fmt(score, 3)}, ${esc(p.Status_IKL || "belum dinilai")}. Buka di peta">
      <span class="zx-rank-n">${i + 1}</span>
      <span class="zx-rank-name">${esc(p.Name)}<small>${esc(p.Status_IKL || "Belum dinilai")}</small></span>
      <span class="zx-rank-track" aria-hidden="true"><i></i></span>
      <b class="zx-rank-score" data-num>${fmt(score, 3)}</b></a></li>`;
  }).join("");
  const rows = $$(".zx-rank-row", host);
  onceVisible(host, () => {
    rows.forEach((r, i) => setTimeout(() => r.classList.add("is-in"), REDUCE ? 0 : i * 70));
    countNums(host);
  });
  refreshScroll();
}

/* ---------- Beranda: temuan utama (dihitung dari data) ---------- */
async function initHomeFindings() {
  const host = $("#homeFindings");
  if (!host) return;
  const rows = [];
  for (const f of areas()) { rows.push([f, analysisCached(f)]); await nextTick(); }
  const total = rows.length, cards = [];
  const names = (arr, n = 3) => { const s = arr.slice(0, n).map((x) => x.properties.Name); return s.join(", ") + (arr.length > n ? ` dan ${arr.length - n} lainnya` : ""); };
  const noTrash = rows.filter(([, a]) => a.c["Tempat Sampah"] === 0).map(([f]) => f);
  if (noTrash.length) {
    cards.push({ k: "Belum ada tempat sampah", n: fmt(noTrash.length, 0), u: `dari ${total} perumahan`, t: `Tidak ada titik tempat sampah di dalam batas ${names(noTrash)}.`, link: noTrash[0].properties.Name });
  } else {
    const fewest = [...rows].sort((x, y) => x[1].c["Tempat Sampah"] - y[1].c["Tempat Sampah"])[0];
    cards.push({ k: "Tempat sampah paling sedikit", n: fmt(fewest[1].c["Tempat Sampah"], 0), u: "titik", t: `${fewest[0].properties.Name} punya titik tempat sampah paling sedikit di antara ${total} perumahan.`, link: fewest[0].properties.Name });
  }
  const lowest = (key) => rows.filter(([, a]) => a[key] && Number.isFinite(a[key].pct) && !a[key].calculationError).sort((x, y) => x[1][key].pct - y[1][key].pct)[0];
  const ld = lowest("dr"), lt = lowest("tr");
  if (ld) cards.push({ k: "Jangkauan drainase terendah", n: fmt(ld[1].dr.pct, 1), u: "% luas kawasan", t: `${ld[0].properties.Name}: hanya sebagian kecil wilayahnya berada dalam radius 50 m dari drainase.`, link: ld[0].properties.Name });
  if (lt) cards.push({ k: "Jangkauan tempat sampah terendah", n: fmt(lt[1].tr.pct, 1), u: "% luas kawasan", t: `${lt[0].properties.Name}: wilayah di luar radius 50 m dari tempat sampah paling luas.`, link: lt[0].properties.Name });
  const prio = areas().filter((f) => f.properties.Status_IKL === "Prioritas Perbaikan");
  cards.push({ k: "Berstatus prioritas perbaikan", n: fmt(prio.length, 0), u: `dari ${total} perumahan`, t: prio.length ? `${names(prio)}.` : "Tidak ada perumahan yang berstatus prioritas perbaikan.", link: prio[0]?.properties.Name });
  const zones = DATA.priority.features.filter((z) => Number.isFinite(Number(z.properties.Luas_Zon_H)));
  if (zones.length) {
    const z = [...zones].sort((a, b) => Number(b.properties.Luas_Zon_H) - Number(a.properties.Luas_Zon_H))[0];
    let where = null;
    try { const pt = turf.pointOnFeature(z); where = areas().find((r) => turf.booleanPointInPolygon(pt, r)); } catch {}
    cards.push({ k: "Zona kebutuhan terluas", n: fmt(z.properties.Luas_Zon_H, 2), u: "hektare", t: `${z.properties.Prioritas || z.properties.Name || "Zona kebutuhan"}${where ? `, di ${where.properties.Name}` : ""}.`, link: where?.properties.Name });
  }
  const rk = rankedAll();
  if (rk.length > 1) {
    const hi = rk[0], lo = rk[rk.length - 1], gap = Number(hi.properties.Skor_IKLP) - Number(lo.properties.Skor_IKLP);
    cards.push({ k: "Selisih skor tertinggi dan terendah", n: fmt(gap, 3), u: "poin skor", t: `${hi.properties.Name} (${fmt(hi.properties.Skor_IKLP, 3)}) dibanding ${lo.properties.Name} (${fmt(lo.properties.Skor_IKLP, 3)}).`, link: hi.properties.Name });
  }
  host.removeAttribute("data-skeleton");
  host.innerHTML = cards.map((c) => {
    const inner = `<span class="zx-find-k">${esc(c.k)}</span><b class="zx-find-n"><span data-num>${esc(c.n)}</span><small>${esc(c.u)}</small></b><p>${esc(c.t)}</p>${c.link ? '<span class="zx-find-go">Lihat di peta <i aria-hidden="true">→</i></span>' : ""}`;
    return c.link ? `<a class="zx-find-card" href="${mapLink(c.link)}">${inner}</a>` : `<div class="zx-find-card">${inner}</div>`;
  }).join("");
  onceVisible(host, () => countNums(host));
  refreshScroll();
}

/* ---------- Beranda: slider sebelum/sesudah jangkauan ---------- */
function initBeforeAfter() {
  const stage = $("#baStage");
  if (!stage || !window.L) return;
  const range = $("#baRange"), grip = $("#baGrip"), sel = $("#baRegion");
  const baseOpts = { zoomControl: false, attributionControl: false, scrollWheelZoom: false, doubleClickZoom: true, zoomSnap: 0.25, zoomDelta: 0.5, dragging: !L.Browser.mobile, keyboard: true };
  const base = L.map("baMapBase", baseOpts);
  const over = L.map("baMapOver", { zoomControl: false, attributionControl: false, scrollWheelZoom: false, dragging: false, touchZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, zoomSnap: 0.25, zoomDelta: 0.5 });
  const bounds = L.geoJSON(DATA.score).getBounds();
  /* Leaflet butuh tampilan awal sebelum layer vektor ditambahkan */
  base.fitBounds(bounds.pad(0.06), { animate: false });
  over.setView(base.getCenter(), base.getZoom(), { animate: false });
  const tiles = satLayer().addTo(base);
  satLayer().addTo(over);
  const outline = { color: "#ffffff", weight: 1.6, fillOpacity: 0, opacity: 0.9, interactive: false };
  [base, over].forEach((m) => {
    L.geoJSON(DATA.score, { style: outline, interactive: false }).addTo(m);
    DATA.points.features.forEach((f) => {
      const [lng, lat] = f.geometry.coordinates;
      const col = (CATS[f.properties.Name] || CATS.Pohon).color;
      L.circleMarker([lat, lng], { radius: 3.4, color: "#fff", weight: 1, fillColor: col, fillOpacity: 1, interactive: false }).addTo(m);
    });
  });
  const sty = (c, o = 0.34) => ({ color: c, weight: 1, fillColor: c, fillOpacity: o, interactive: false });
  L.geoJSON(DATA.drainBuffer, { style: sty("#2f6f9f") }).addTo(over);
  L.geoJSON(DATA.trashBuffer, { style: sty("#c9432f") }).addTo(over);
  L.geoJSON(DATA.priority, { style: { color: "#e08a1e", weight: 1.5, dashArray: "5 4", fillColor: "#f0a43a", fillOpacity: 0.45, interactive: false } }).addTo(over);
  const sync = () => over.setView(base.getCenter(), base.getZoom(), { animate: false });
  base.on("move zoom viewreset", sync);
  const fit = (b, animate = false) => { base.fitBounds(b, { animate: animate && !REDUCE, padding: [14, 14] }); if (!animate || REDUCE) sync(); };
  fit(bounds.pad(0.06));
  setTimeout(() => { base.invalidateSize(); over.invalidateSize(); fit(bounds.pad(0.06)); }, 350);
  tiles.once("load", () => stage.classList.remove("is-loading"));
  setTimeout(() => stage.classList.remove("is-loading"), 6000);
  /* pilih kawasan */
  const byName = {};
  areas().forEach((f) => {
    byName[f.properties.Name] = f;
    sel.insertAdjacentHTML("beforeend", `<option value="${esc(f.properties.Name)}">${esc(f.properties.Name)}</option>`);
  });
  sel.addEventListener("change", () => {
    const f = byName[sel.value];
    fit(f ? L.geoJSON(f).getBounds().pad(0.35) : bounds.pad(0.06), true);
  });
  /* tombol zoom (peta bawah ada di bawah lapisan atas, jadi kontrol dibuat sendiri) */
  stage.querySelector("[data-ba-zoom='in']")?.addEventListener("click", () => base.zoomIn());
  stage.querySelector("[data-ba-zoom='out']")?.addEventListener("click", () => base.zoomOut());
  /* slider */
  const setCut = (v) => {
    v = Math.max(0, Math.min(100, v));
    stage.style.setProperty("--cut", v + "%");
    range.value = String(v);
  };
  range.addEventListener("input", () => setCut(Number(range.value)));
  let drag = false;
  const pos = (e) => { const r = stage.getBoundingClientRect(); setCut(((e.clientX - r.left) / r.width) * 100); };
  grip.addEventListener("pointerdown", (e) => { drag = true; grip.setPointerCapture(e.pointerId); e.preventDefault(); });
  grip.addEventListener("pointermove", (e) => { if (drag) pos(e); });
  grip.addEventListener("pointerup", () => { drag = false; });
  grip.addEventListener("pointercancel", () => { drag = false; });
  setCut(50);
  maps.beforeAfter = base;
}

/* ---------- Peta: bandingkan dua perumahan ---------- */
function initCompareTwo() {
  const A = $("#cmpA"), B = $("#cmpB"), out = $("#cmpResult");
  if (!A || !B || !out) return;
  const ranked = rankedAll();
  if (ranked.length < 2) { out.innerHTML = '<p class="zx-cmp-note">Data belum cukup untuk membandingkan.</p>'; return; }
  const opts = ranked.map((f) => `<option value="${esc(f.properties.Name)}">${esc(f.properties.Name)}</option>`).join("");
  A.innerHTML = opts; B.innerHTML = opts;
  A.value = ranked[0].properties.Name;
  B.value = ranked[ranked.length - 1].properties.Name;
  let token = 0;
  async function render() {
    const t = ++token;
    const fa = regionByName(A.value), fb = regionByName(B.value);
    if (!fa || !fb) return;
    if (fa === fb) { out.innerHTML = '<p class="zx-cmp-note">Pilih dua perumahan yang berbeda untuk dibandingkan.</p>'; return; }
    out.innerHTML = '<div class="zx-skel zx-skel-card"></div>';
    await nextTick(); await nextTick();
    const a = analysisCached(fa), b = analysisCached(fb);
    if (t !== token) return;
    const pct = (x) => (x && Number.isFinite(x.pct) && !x.calculationError ? x.pct : null);
    const defs = [
      { k: "Skor kualitas lingkungan", a: Number(a.p.Skor_IKLP), b: Number(b.p.Skor_IKLP), f: (v) => fmt(v, 3), max: 1, win: true },
      { k: "Total fasilitas", a: a.pts.length, b: b.pts.length, f: (v) => fmt(v, 0), win: true },
      { k: "Pohon", a: a.c.Pohon, b: b.c.Pohon, f: (v) => fmt(v, 0), win: true },
      { k: "Drainase", a: a.c.Drainase, b: b.c.Drainase, f: (v) => fmt(v, 0), win: true },
      { k: "Tempat sampah", a: a.c["Tempat Sampah"], b: b.c["Tempat Sampah"], f: (v) => fmt(v, 0), win: true },
      { k: "Jangkauan drainase", a: pct(a.dr), b: pct(b.dr), f: (v) => fmt(v, 1) + "%", max: 100, win: true },
      { k: "Jangkauan tempat sampah", a: pct(a.tr), b: pct(b.tr), f: (v) => fmt(v, 1) + "%", max: 100, win: true },
      { k: "Luas kawasan", a: a.area / 10000, b: b.area / 10000, f: (v) => fmt(v, 2) + " ha", win: false },
    ];
    let wa = 0, wb = 0;
    const rowsHtml = defs.map((d) => {
      const has = Number.isFinite(d.a) && Number.isFinite(d.b);
      const mx = d.max || Math.max(d.a || 0, d.b || 0, 1e-9);
      const better = d.win && has && d.a !== d.b ? (d.a > d.b ? "a" : "b") : "";
      if (better === "a") wa++; if (better === "b") wb++;
      const side = (who, v) => `<div class="zx-cmp-side is-${who}${better === who ? " is-better" : ""}" data-name="${esc(who === "a" ? fa.properties.Name : fb.properties.Name)}"><b>${Number.isFinite(v) ? d.f(v) : "—"}</b><span class="zx-cmp-bar" aria-hidden="true"><i style="--w:${Number.isFinite(v) ? Math.max(1.5, Math.min(100, (v / mx) * 100)).toFixed(1) : 0}%"></i></span>${better === who ? '<em class="zx-cmp-tag">lebih baik</em>' : ""}</div>`;
      return `<div class="zx-cmp-row"><div class="zx-cmp-k">${d.k}</div>${side("a", d.a)}${side("b", d.b)}</div>`;
    }).join("");
    const head = (f, who) => `<div class="zx-cmp-head is-${who}"><b>${esc(f.properties.Name)}</b><span class="zx-chip" style="--c:${STATUS_COLOR[f.properties.Status_IKL] || "#94A3B8"}">${esc(f.properties.Status_IKL || "Belum dinilai")}</span><button type="button" class="text-button" data-cmp-open="${esc(f.properties.Name)}">Lihat di peta</button></div>`;
    const total = wa + wb;
    const sum = !total ? "Kedua perumahan imbang pada indikator yang dibandingkan."
      : `${esc(fa.properties.Name)} lebih baik di ${wa} indikator, ${esc(fb.properties.Name)} di ${wb} indikator${defs.filter((d) => d.win).length > total ? ", sisanya imbang atau belum tersedia" : ""}.`;
    out.innerHTML = `<p class="zx-cmp-sum">${sum}</p><div class="zx-cmp-table"><div class="zx-cmp-row is-head"><div class="zx-cmp-k" aria-hidden="true"></div>${head(fa, "a")}${head(fb, "b")}</div>${rowsHtml}</div>`;
    requestAnimationFrame(() => requestAnimationFrame(() => $(".zx-cmp-table", out)?.classList.add("is-in")));
  }
  A.addEventListener("change", render);
  B.addEventListener("change", render);
  $("#cmpSwap")?.addEventListener("click", () => { const t = A.value; A.value = B.value; B.value = t; render(); });
  out.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cmp-open]");
    if (!btn) return;
    const f = regionByName(btn.dataset.cmpOpen);
    if (!f) return;
    $("#mapRegion").value = f.properties.Name;
    $("#mapRegion").dispatchEvent(new Event("change"));
    $(".map-app-shell")?.scrollIntoView({ behavior: REDUCE ? "auto" : "smooth", block: "start" });
  });
  onceVisible(out, render, "0px 0px 200px 0px");
}

function initMotion() {
  const page = document.body.dataset.page;
  const hasGsap = !!(window.gsap && window.ScrollTrigger);
  if (!hasGsap || REDUCE) {
    initStoryScroll(false);
    revealAll();
    $$(".split-bar .seg").forEach((s) => (s.style.width = s.dataset.w + "%"));
    initMagnetic();
    return;
  }
  gsap.registerPlugin(ScrollTrigger);
  gsap.defaults({ ease: "power3.out" });

  /* --- Lenis (Beranda saja) --- */
  let lenis = null;
  if (window.Lenis && page !== "map") {
    lenis = new Lenis({
      duration: 1.1,
      easing: (t) => 1 - Math.pow(1 - t, 4),
      prevent: (node) => !!node?.closest?.("[data-lenis-prevent]"),
    });
    lenis.on("scroll", ScrollTrigger.update);
    gsap.ticker.add((t) => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
    $$('a[href^="#"]').forEach((a) =>
      a.addEventListener("click", (e) => {
        const t = document.querySelector(a.getAttribute("href"));
        if (!t) return;
        e.preventDefault();
        lenis.scrollTo(t, { offset: -HH() - 8, duration: 1.4 });
      }),
    );
  }

  /* --- Garis kemajuan + header yang menepi saat scroll turun --- */
  const header = $(".site-header");
  gsap.to(".scroll-progress", {
    scaleX: 1,
    ease: "none",
    scrollTrigger: { start: 0, end: "max", scrub: 0.3 },
  });
  if (page === "home" && header) {
    ScrollTrigger.create({
      start: 120,
      end: "max",
      onUpdate: (self) => header.classList.toggle("is-hidden", self.direction === 1 && self.scroll() > 240),
    });
  }

  /* --- Scrollytelling: dibuat sebelum trigger lain agar urutan pin benar --- */
  initStoryScroll(true);

  /* --- Judul terbelah per kata, tampil saat masuk viewport --- */
  $$("[data-split]").forEach((el) => {
    const words = splitWords(el);
    el.style.visibility = "visible";
    gsap.set(words, { yPercent: 115 });
    const run = () => gsap.to(words, { yPercent: 0, duration: 0.95, ease: "power4.out", stagger: 0.045 });
    if (el.closest(".hero")) return (el._run = run);
    ScrollTrigger.create({ trigger: el, start: "top 88%", once: true, onEnter: run });
  });

  /* --- Hero --- */
  const heroTitle = $(".hero-title");
  if (heroTitle) {
    const fades = $$('[data-hero="fade"]');
    const mapEl = $('[data-hero="map"]');
    gsap.set(fades, { y: 18, opacity: 0 });
    mapEl.style.visibility = "visible";
    gsap.set(mapEl, { clipPath: "inset(0 0 100% 0 round 8px)" });
    gsap.set(".home-map", { scale: 1.18, transformOrigin: "50% 100%" });
    gsap.set(".home-map .facility-marker", { scale: 0, opacity: 0 });
    const tl = gsap.timeline({ delay: 0.15 });
    tl.add(() => heroTitle._run && heroTitle._run(), 0)
      .to(fades, { y: 0, opacity: 1, duration: 0.8, stagger: 0.1 }, 0.35)
      .to(mapEl, { clipPath: "inset(0 0 0% 0 round 8px)", duration: 1.3, ease: "power4.inOut" }, 0.2)
      .to(".home-map", { scale: 1, duration: 1.6, ease: "power3.out" }, 0.2)
      .to(".home-map .facility-marker", { scale: 1, opacity: 1, duration: 0.5, ease: "back.out(2.2)", stagger: { amount: 0.9, from: "random" }, clearProps: "opacity" }, 1.0);
  }

  /* --- Angka berhitung & bar proporsi --- */
  $$("[data-count]").forEach((el) => {
    ScrollTrigger.create({ trigger: el, start: "top 92%", once: true, onEnter: () => countUp(el, 1.4) });
  });
  const bar = $(".split-bar");
  if (bar) {
    $$(".seg", bar).forEach((seg) => {
      const w = seg.dataset.w + "%";
      seg.style.width = "0%";
      ScrollTrigger.create({ trigger: bar, start: "top 94%", once: true, onEnter: () => gsap.to(seg, { width: w, duration: 1.3, ease: "power3.inOut", delay: seg.dataset.i * 0.1 }) });
    });
  }

  /* --- Daftar isi --- */
  const items = $$(".reads-list li");
  if (items.length) {
    gsap.set(items, { y: 28, opacity: 0 });
    ScrollTrigger.batch(items, { start: "top 90%", once: true, onEnter: (b) => gsap.to(b, { y: 0, opacity: 1, duration: 0.8, stagger: 0.1 }) });
  }
  $$(".method dl > div").forEach((row, i) => {
    gsap.from(row, { y: 22, opacity: 0, duration: 0.8, scrollTrigger: { trigger: row, start: "top 90%", once: true } });
  });

  /* --- Ilustrasi metode: gambar batas, lalu buffer, lalu titik --- */
  const svg = $("#methodSvg");
  if (svg) {
    const tl = gsap.timeline({ scrollTrigger: { trigger: svg, start: "top 75%", once: true } });
    gsap.set(".m-buf", { scale: 0, transformOrigin: "50% 50%" });
    gsap.set(".m-dot", { scale: 0, transformOrigin: "50% 50%" });
    gsap.set(".m-center", { opacity: 0 });
    gsap.set(".m-note", { opacity: 0 });
    tl.fromTo(".m-edge", { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 1.6, ease: "power2.inOut" })
      .to(".m-dot", { scale: 1, duration: 0.5, ease: "back.out(3)", stagger: 0.12 }, "-=0.5")
      .to(".m-buf", { scale: 1, duration: 1, ease: "power3.out", stagger: 0.14 }, "-=0.3")
      .to(".m-center", { opacity: 1, duration: 0.5 }, "-=0.3")
      .to(".m-note", { opacity: 1, duration: 0.6 }, "<");
  }

  /* --- Halaman peta: bagian analisis --- */
  const cards = $$(".analysis-card");
  if (cards.length) {
    gsap.set(cards, { y: 30, opacity: 0 });
    ScrollTrigger.batch(cards, { start: "top 92%", once: true, onEnter: (b) => gsap.to(b, { y: 0, opacity: 1, duration: 0.8, stagger: 0.08, clearProps: "transform" }) });
    const stats = $$(".overview-stat");
    if (stats.length) {
      gsap.set(stats, { y: 20, opacity: 0 });
      ScrollTrigger.create({ trigger: ".overview-stats", start: "top 90%", once: true, onEnter: () => {
        gsap.to(stats, { y: 0, opacity: 1, duration: 0.8, stagger: 0.1 });
        $$(".overview-stat b").forEach((b) => countUp(b, 1.2));
      } });
    }
  }


  /* --- Parallax: data-speed (px = speed x 100). Nilai besar bergeser lebih jauh;
         negatif bergerak berlawanan arah. data-from="0" untuk elemen yang sudah di layar saat dibuka. --- */
  $$("[data-speed]").forEach((el) => {
    const amp = parseFloat(el.dataset.speed) * 100;
    const host = el.closest("section") || el.parentElement;
    const fromTop = el.dataset.from === "0" || el.classList.contains("contours-hero");
    const small = innerWidth < 860 ? 0.55 : 1;
    gsap.fromTo(el, { y: fromTop ? 0 : -amp * small }, { y: amp * small, ease: "none", scrollTrigger: { trigger: host, start: fromTop ? "top top" : "top bottom", end: "bottom top", scrub: 0.6 } });
  });
  if ($(".hero-map")) gsap.fromTo(".hero-map", { opacity: 1 }, { opacity: 0.35, ease: "none", scrollTrigger: { trigger: ".hero", start: "60% top", end: "bottom top", scrub: true } });

  revealAll();
  initMagnetic();
  window.addEventListener("load", () => ScrollTrigger.refresh());
}

/* Tombol “magnet” + angkat saat hover: Motion */
function initMagnetic() {
  if (!CAN_HOVER || REDUCE) return;
  $$("[data-magnetic]").forEach((el) => {
    const spring = { type: "spring", stiffness: 320, damping: 18, mass: 0.6 };
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      const x = (e.clientX - (r.left + r.width / 2)) * 0.28;
      const y = (e.clientY - (r.top + r.height / 2)) * 0.4;
      animate(el, { x, y }, spring);
    });
    el.addEventListener("pointerleave", () => animate(el, { x: 0, y: 0 }, spring));
  });
}

/* Animasi isi panel/hasil setelah kawasan dipilih (Motion) */
function animateSelection() {
  if (REDUCE) return;
  const panelKids = $$("#analysisPanel .map-right-scroll > *");
  animate(panelKids, { opacity: [0, 1], transform: ["translateY(14px)", "translateY(0px)"] }, { delay: stagger(0.06, { startDelay: 0.12 }), duration: 0.6, ease: [0.22, 1, 0.36, 1] });
  $$("#regionMetrics .region-metric b").forEach((b) => countUp(b, 0.9));
  $$(".coverage-track i").forEach((i) => {
    const w = i.style.width || "0%";
    animate(i, { width: ["0%", w] }, { duration: 1, delay: 0.15, ease: [0.22, 1, 0.36, 1] });
  });
  const rows = $$("#coverageResults .coverage-line, #nearestResults .facility-count-row, #roadResults .facility-count-row, #priorityResults .priority-result, #gapFindings .gap-item, #facilityBreakdown .facility-count-row");
  animate(rows, { opacity: [0, 1], transform: ["translateY(8px)", "translateY(0px)"] }, { delay: stagger(0.04), duration: 0.5, ease: "easeOut" });
  const lbl = $("#bottomRegionLabel");
  if (lbl) animate(lbl, { transform: ["scale(0.92)", "scale(1)"] }, { type: "spring", stiffness: 400, damping: 18 });
}


/* ====================== Animasi jangkauan 50 m ======================
   Lingkaran 50 m mengembang dari setiap drainase dan tempat sampah di dalam
   kawasan. Ini hanya ilustrasi; angka jangkauan tetap dari clippedBufferCoverage. */
const cssVar = (n, fb) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || fb;

function stopBufferPulse(map) {
  const st = map && map._pulse;
  if (!st) return;
  st.tl?.kill();
  st.call?.kill();
  st.group?.remove();
  map._pulse = null;
}

function playBufferPulse(map, region, { delay = 0.4, hold = 2.2, onDone } = {}) {
  if (!map || !window.L || !region) return;
  stopBufferPulse(map);
  const pts = pointsIn(region).filter((p) => p.properties.Name === "Drainase" || p.properties.Name === "Tempat Sampah");
  if (!pts.length) return;
  const group = L.layerGroup().addTo(map);
  const state = { group, tl: null, call: null };
  map._pulse = state;
  const col = { Drainase: cssVar("--drain", "#2867B2"), "Tempat Sampah": cssVar("--trash", "#E34F55") };
  const items = pts.map((f) => {
    const [lng, lat] = f.geometry.coordinates;
    const color = col[f.properties.Name];
    const fill = L.circle([lat, lng], { pane: "bufferPane", radius: 0.01, color, weight: 1.5, fillColor: color, fillOpacity: 0.26, interactive: false }).addTo(group);
    const ring = L.circle([lat, lng], { pane: "bufferPane", radius: 0.01, color, weight: 2.5, fillOpacity: 0, opacity: 0.9, interactive: false }).addTo(group);
    return { fill, ring, r: { v: 0 }, w: { v: 0 } };
  });
  const apply = () => items.forEach((it) => { it.fill.setRadius(Math.max(0.01, it.r.v)); it.ring.setRadius(Math.max(0.01, it.w.v)); });
  const finish = () => {
    if (map._pulse !== state) return;
    const fade = { o: 1 };
    state.tl = gsap.to(fade, { o: 0, duration: 0.7, onUpdate: () => items.forEach((it) => { it.fill.setStyle({ fillOpacity: 0.26 * fade.o, opacity: fade.o }); }), onComplete: () => { stopBufferPulse(map); onDone?.(); } });
  };
  if (REDUCE || !window.gsap) {
    items.forEach((it) => it.fill.setRadius(50));
    if (Number.isFinite(hold)) setTimeout(() => stopBufferPulse(map), hold * 1000);
    return;
  }
  state.call = gsap.delayedCall(delay, () => {
    const tl = gsap.timeline({ onComplete: () => { if (Number.isFinite(hold)) state.call = gsap.delayedCall(hold, finish); else onDone?.(); } });
    items.forEach((it, i) => {
      const t = i * 0.05;
      tl.to(it.r, { v: 50, duration: 1.1, ease: "power3.out", onUpdate: apply }, t);
      tl.fromTo(it.w, { v: 0 }, { v: 50, duration: 0.9, ease: "power1.out", onUpdate: apply }, t);
    });
    // ring gelombang memudar di akhir
    tl.add(() => items.forEach((it) => it.ring.setStyle({ opacity: 0 })), ">-0.15");
    state.tl = tl;
  });
}


/* ====================== Scrollytelling Beranda ======================
   Peta ditahan di layar; tiap langkah scroll memindahkan kamera dan
   menampilkan angka dari data yang sama dengan halaman peta. */
function initStoryContent() {
  const host = $("#storySteps");
  if (!host) return;
  const ranked = [...areas()]
    .filter((f) => Number.isFinite(Number(f.properties.Skor_IKLP)) && f.properties.Skor_IKLP !== null && f.properties.Skor_IKLP !== "")
    .sort((a, b) => Number(b.properties.Skor_IKLP) - Number(a.properties.Skor_IKLP));
  if (ranked.length < 2) return;
  const A = ranked[ranked.length - 1], B = ranked[0];
  const ax = analysis(A), bx = analysis(B);
  const pct = (v) => (v.calculationError || v.pct == null ? null : v.pct);
  const f1 = (v) => (v === null ? "tidak tersedia" : fmt(v, 1) + "%");
  const rankA = ranked.length, rankB = 1;
  const nameA = esc(A.properties.Name), nameB = esc(B.properties.Name);
  const total = DATA.points.features.length;
  const info = [
    { h: `Satu titik, satu <em>fasilitas</em>.`, p: `${total} titik hasil survei tersebar di ${areas().length} perumahan. Tiap penanda adalah satu pohon, drainase, atau tempat sampah. Warna batas perumahan mengikuti kategori skor kualitas lingkungannya.` },
    { h: `Zoom ke ${nameA}.`, p: `${nameA} ada di peringkat ${rankA} dari ${ranked.length}, skor ${fmt(A.properties.Skor_IKLP, 3)}${A.properties.Status_IKL ? " (" + esc(A.properties.Status_IKL) + ")" : ""}. Di dalam batasnya tercatat ${ax.pts.length} fasilitas: ${ax.c.Pohon} pohon, ${ax.c.Drainase} drainase, ${ax.c["Tempat Sampah"]} tempat sampah.`, ctx: "A" },
    { h: `Seberapa jauh <em>50 meter</em> menjangkau?`, p: `Dari tiap drainase dan tempat sampah ditarik lingkaran 50 m, digabung, lalu dipotong batas kawasan. Untuk ${nameA}, drainase menjangkau ${f1(pct(ax.dr))} dan tempat sampah ${f1(pct(ax.tr))} dari luas kawasan.`, ctx: "A" },
    { h: `Bandingkan dengan ${nameB}.`, p: `${nameB} di peringkat ${rankB}, skor ${fmt(B.properties.Skor_IKLP, 3)}. Drainase menjangkau ${f1(pct(bx.dr))} dan tempat sampah ${f1(pct(bx.tr))}. Perbedaan seperti ini yang bisa dibaca per kawasan di halaman peta.`, ctx: "B", cta: true },
  ];
  host.innerHTML = info
    .map((x, i) => `<article class="story-step${i === 0 ? " is-active" : ""}" data-step="${i}"><h2>${x.h}</h2><p>${x.p}</p>${x.cta ? '<a class="btn btn-solid" href="peta.html"><span>Buka peta dan coba sendiri</span><svg class="ic"><use href="#i-arrow"/></svg></a>' : ""}</article>`)
    .join("");
  const m = makeMap("storyMap", true);
  if (!m) return;
  m.map.dragging.disable();
  m.map.touchZoom.disable();
  m.map.doubleClickZoom.disable();
  m.map.keyboard.disable();
  $("#jelajah")._ctx = { A, B, ax, bx, pct };
}

function initStoryScroll(hasGsap) {
  const sec = $("#jelajah");
  const m = maps.storyMap;
  if (!sec || !sec._ctx || !m) return;
  const { A, B, ax, bx, pct } = sec._ctx;
  const { map, layers } = m;
  const steps = $$(".story-step", sec), dots = $$("#storyDots li");
  const readout = $("#storyReadout");
  const all = layers.regions.getBounds();
  const fly = (f, maxZoom = 17) => {
    const b = L.geoJSON(f).getBounds();
    const o = { padding: [40, 40], maxZoom };
    if (REDUCE) map.fitBounds(b, o); else map.flyToBounds(b, { ...o, duration: 1.5, easeLinearity: 0.2 });
  };
  const focus = (f) => layers.regions.eachLayer((l) => {
    if (!f) return layers.regions.resetStyle(l);
    const on = l.feature.properties.Name === f.properties.Name;
    l.setStyle({ fillOpacity: on ? 0.5 : 0.07, opacity: on ? 1 : 0.3, weight: on ? 3 : 1 });
    if (on) l.bringToFront();
  });
  const setReadout = (f, x) => {
    if (!f) return readout.classList.remove("is-on");
    $("#roName").textContent = f.properties.Name;
    const d = pct(x.dr) ?? 0, t = pct(x.tr) ?? 0;
    $("#roD").textContent = pct(x.dr) === null ? "—" : fmt(d, 1) + "%";
    $("#roT").textContent = pct(x.tr) === null ? "—" : fmt(t, 1) + "%";
    readout.classList.add("is-on");
    $("#roDbar").style.width = "0%"; $("#roTbar").style.width = "0%";
    requestAnimationFrame(() => requestAnimationFrame(() => { $("#roDbar").style.width = Math.min(100, d) + "%"; $("#roTbar").style.width = Math.min(100, t) + "%"; }));
  };
  let cur = -1;
  const show = (i) => {
    if (i === cur) return;
    cur = i;
    sec.classList.toggle("is-last", i === steps.length - 1);
    steps.forEach((s, k) => { s.classList.toggle("is-active", k === i); s.classList.toggle("is-past", k < i); });
    dots.forEach((d, k) => d.classList.toggle("is-on", k === i));
    stopBufferPulse(map);
    if (i === 0) { focus(null); setReadout(null); REDUCE ? map.fitBounds(all.pad(0.12)) : map.flyToBounds(all.pad(0.12), { duration: 1.4 }); }
    if (i === 1) { focus(A); setReadout(null); fly(A); }
    if (i === 2) { focus(A); fly(A); playBufferPulse(map, A, { delay: 0.9, hold: Infinity }); setReadout(A, ax); }
    if (i === 3) { focus(B); fly(B, 18); playBufferPulse(map, B, { delay: 1.1, hold: Infinity }); setReadout(B, bx); }
  };
  dots[0]?.classList.add("is-on");
  cur = 0;
  setTimeout(() => map.invalidateSize(), 200);
  if (!hasGsap) { sec.classList.add("story-static"); steps.forEach((s) => s.classList.add("is-active")); return; }
  ScrollTrigger.create({
    trigger: sec,
    start: "top top",
    end: () => `+=${Math.round(innerHeight * 0.8 * steps.length)}`,
    pin: true,
    anticipatePin: 1,
    invalidateOnRefresh: true,
    onUpdate: (self) => show(Math.min(steps.length - 1, Math.floor(self.progress * steps.length * 0.999))),
    onRefresh: () => map.invalidateSize(),
  });
}

function initNav() {
  const btn = $("#menuToggle"),
    nav = $(".main-nav");
  btn?.addEventListener("click", () => btn.setAttribute("aria-expanded", nav.classList.toggle("open")));
  $$(".main-nav a").forEach((a) =>
    a.addEventListener("click", () => nav.classList.remove("open")),
  );
  const date = $("#dateLabel");
  if (date)
    date.textContent = new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "long",
      year: "numeric",
    })
      .format(new Date())
      .toUpperCase();
}
function markerIcon(category, hasPhoto = false) {
  const c = CATS[category] || CATS.Pohon;
  return L.divIcon({
    className: "",
    html: `<div class="facility-marker ${c.class}${hasPhoto ? " has-photo" : ""}">${c.icon}</div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -14],
  });
}
function satLayer() {
  return L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    {
      attribution: "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics",
      maxZoom: 19,
    },
  );
}
function streetLayer() {
  return L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "© OpenStreetMap contributors",
    maxZoom: 19,
  });
}
function addFacilityLayer(map, features, category) {
  return L.geoJSON(
    features.filter((f) => f.properties.Name === category),
    {
      pointToLayer: (f, ll) => L.marker(ll, { icon: markerIcon(category) }),
      onEachFeature: (f, l) =>
        l
          .bindPopup(
            `<b>${esc(f.properties.Name)}</b><br><span>Jenis fasilitas: ${esc(f.properties.Name)}</span><br><small>Objek survei</small>`,
          )
          .on("click", () => {
            const el = $("#mapSelection");
            if (el)
              el.innerHTML = `<b>${esc(f.properties.Name)}</b> · Lokasi fasilitas dipilih. Data koordinat berasal dari file survei.`;
          }),
    },
  );
}
function makeMap(elId, mini = false) {
  const el = document.getElementById(elId);
  if (!el || !window.L) return null;
  const map = L.map(elId, {
    scrollWheelZoom: !mini,
    zoomControl: !mini,
    attributionControl: !mini,
  }).setView([0.51, 101.43], mini ? 12 : 12);
  const sat = satLayer(),
    street = streetLayer();
  // Urutan pane ditetapkan eksplisit agar seluruh GeoJSON selalu berada
  // di atas tile satelit, tidak tertutup oleh basemap.
  map.createPane("zonePane");
  map.getPane("zonePane").style.zIndex = 420;
  map.createPane("bufferPane");
  map.getPane("bufferPane").style.zIndex = 430;
  map.createPane("roadPane");
  map.getPane("roadPane").style.zIndex = 460;
  map.createPane("priorityPane");
  map.getPane("priorityPane").style.zIndex = 470;
  map.createPane("facilityPane");
  map.getPane("facilityPane").style.zIndex = 650;
  map.createPane("zoneTooltipPane");
  map.getPane("zoneTooltipPane").style.zIndex = 680;
  sat.addTo(map);
  sat.on("tileerror", (event) => {
    console.error("[ZonaHuni] Tile satelit gagal dimuat:", event.tile?.src || event);
  });
  sat.on("tileload", () => {
    if (!map._zonaTileLoaded) {
      map._zonaTileLoaded = true;
      console.info("[ZonaHuni] Citra satelit berhasil dimuat.");
    }
  });
  const layers = {
    regions: L.geoJSON(DATA.score, {
      style: (f) => {
        const palette = {
          "Layak": "#2867B2",
          "Cukup Layak": "#E3A72F",
          "Prioritas Perbaikan": "#E34F55",
        };
        const color = palette[f?.properties?.Status_IKL] || "#94A3B8";
        return {
          color,
          weight: 1.5,
          fillColor: color,
          fillOpacity: 0.24,
        };
      },
      onEachFeature: (f, l) =>
        l
          .bindPopup(
            `<b>${esc(f.properties.Name)}</b><br>Skor kualitas lingkungan: ${fmt(f.properties.Skor_IKLP, 3)}<br>Kategori: ${esc(f.properties.Status_IKL)}`,
          )
          .on("click", () => {
            const e = $("#mapSelection");
            if (e)
              e.innerHTML = `<b>${esc(f.properties.Name)}</b> · Skor kualitas lingkungan ${fmt(f.properties.Skor_IKLP, 3)} · ${esc(f.properties.Status_IKL)}`;
          }),
    }),
    trees: addFacilityLayer(map, DATA.points.features, "Pohon"),
    drains: addFacilityLayer(map, DATA.points.features, "Drainase"),
    trash: addFacilityLayer(map, DATA.points.features, "Tempat Sampah"),
    drainBuffer: L.geoJSON(DATA.drainBuffer, {
      style: {
        color: "#2f6f9f",
        weight: 1,
        fillColor: "#2f6f9f",
        fillOpacity: 0.16,
      },
    }),
    trashBuffer: L.geoJSON(DATA.trashBuffer, {
      style: {
        color: "#c9432f",
        weight: 1,
        fillColor: "#c9432f",
        fillOpacity: 0.14,
      },
    }),
    priority: L.geoJSON(DATA.priority, {
      style: (f) => ({
        color: "#b87520",
        weight: 1.5,
        fillColor: "#f0b85d",
        fillOpacity: 0.35,
      }),
      onEachFeature: (f, l) =>
        l.bindPopup(
          `<b>${esc(f.properties.Name)}</b><br>${esc(f.properties.Prioritas)}`,
        ),
    }),
    roads: L.geoJSON(DATA.roads, {
      style: { color: "#f2b544", weight: 3, opacity: 0.9 },
    }),
  };
  if (mini) {
    layers.regions.addTo(map);
    layers.trees.addTo(map);
    layers.drains.addTo(map);
    layers.trash.addTo(map);
    const all = L.featureGroup([
      layers.regions,
      layers.trees,
      layers.drains,
      layers.trash,
    ]);
    if (all.getBounds().isValid()) map.fitBounds(all.getBounds().pad(0.12));
  }
  maps[elId] = { map, layers, sat, street };
  return maps[elId];
}
function initHome() {
  const p = DATA.points.features.length,
    r = areas().length,
    b = DATA.drainBuffer.features.length + DATA.trashBuffer.features.length,
    z = DATA.priority.features.length;
  [
    ["homePoints", p],
    ["homeRegions", r],
    ["homeBuffers", b],
    ["homePriority", z],
  ].forEach(([id, v]) => {
    const e = $("#" + id);
    if (e) e.textContent = v;
  });
  const cs = counts(DATA.points.features),
    total = DATA.points.features.length;
  [
    ["homeTrees", cs.Pohon],
    ["homeDrains", cs.Drainase],
    ["homeTrash", cs["Tempat Sampah"]],
  ].forEach(([id, v]) => {
    const e = $("#" + id);
    if (e) e.textContent = v;
  });
  [
    ["segTree", cs.Pohon],
    ["segDrain", cs.Drainase],
    ["segTrash", cs["Tempat Sampah"]],
  ].forEach(([id, v], i) => {
    const e = $("#" + id);
    if (!e) return;
    const w = ((v / total) * 100).toFixed(2);
    e.dataset.w = w;
    e.dataset.i = i;
    e.style.width = w + "%";
  });
  makeMap("homeMap", true);
  initStoryContent();
  /* tiap fitur baru diisolasi: satu galat tidak boleh mematikan fitur lain */
  const safe = (fn) => { try { fn(); } catch (e) { console.error("[ZonaHuni]", fn.name, e); } };
  safe(initHomeRanking);
  safe(initBeforeAfter);
  initHomeFindings().catch((e) => { console.error("[ZonaHuni] initHomeFindings", e); });
}
function initMapComparison() {
  if (window.Chart) {
    Chart.defaults.font.family = '"Hanken Grotesk", system-ui, sans-serif';
    Chart.defaults.color = "#44554b";
    Chart.defaults.animation = { duration: 1100, easing: "easeOutQuart" };
  }
  const fs = [...areas()].sort(
      (a, b) => a.properties.Skor_IKLP - b.properties.Skor_IKLP,
    ),
    labels = fs.map((f) => f.properties.Name),
    cs = fs.map((f) => counts(pointsIn(f)));
  const statuses = {};
  areas().forEach((f) => {
    const k = f.properties.Status_IKL || "Belum dinilai";
    statuses[k] = (statuses[k] || 0) + 1;
  });
  const total = DATA.points.features.length,
    lowest = fs[0],
    highest = fs[fs.length - 1];
  $("#mapOverviewStats").innerHTML =
    `<div class="overview-stat"><small>Jumlah kawasan</small><b>${areas().length}</b><span>perumahan terdata</span></div><div class="overview-stat"><small>Total fasilitas</small><b>${total}</b><span>seluruh titik survei</span></div><div class="overview-stat"><small>Skor terendah</small><b>${fmt(lowest.properties.Skor_IKLP, 3)}</b><span>${esc(lowest.properties.Name)}</span></div><div class="overview-stat"><small>Skor tertinggi</small><b>${fmt(highest.properties.Skor_IKLP, 3)}</b><span>${esc(highest.properties.Name)}</span></div>`;
  onceVisible($("#mapOverviewStats"), () => $$("#mapOverviewStats b").forEach((b) => countUp(b, 1.1)));
  $$(".chart-area.is-loading").forEach((c) => c.classList.remove("is-loading"));
  const scoreCtx = $("#mapScoreChart"),
    facilityCtx = $("#mapFacilityChart");
  if (window.Chart && scoreCtx) {
    window.mapScoreChart = new Chart(scoreCtx, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Skor kualitas lingkungan",
            data: fs.map((f) => Number(f.properties.Skor_IKLP) || 0),
            backgroundColor: fs.map(() => "#24543f"),
            borderRadius: 5,
          },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (c) => " Skor: " + fmt(c.raw, 3) } },
        },
        scales: {
          x: { beginAtZero: true, grid: { color: "rgba(20,35,28,.08)" } },
          y: { grid: { display: false } },
        },
      },
    });
  }
  if (window.Chart && facilityCtx) {
    window.mapFacilityChart = new Chart(facilityCtx, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Pohon",
            data: cs.map((c) => c.Pohon),
            backgroundColor: "#3f8a55",
            borderRadius: 3,
          },
          {
            label: "Drainase",
            data: cs.map((c) => c.Drainase),
            backgroundColor: "#2f6f9f",
            borderRadius: 3,
          },
          {
            label: "Tempat sampah",
            data: cs.map((c) => c["Tempat Sampah"]),
            backgroundColor: "#c9432f",
            borderRadius: 3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: "bottom",
            labels: { boxWidth: 10, font: { size: 10 } },
          },
        },
        scales: {
          x: { stacked: true, grid: { display: false } },
          y: { stacked: true, beginAtZero: true, grid: { color: "rgba(20,35,28,.08)" } },
        },
      },
    });
  }
  $("#mapComparisonTable").innerHTML =
    `<table class="comparison-table"><thead><tr><th>Perumahan</th><th>Skor kualitas lingkungan</th><th>Status</th><th>Pohon</th><th>Drainase</th><th>Tempat sampah</th></tr></thead><tbody>${fs
      .map((f) => {
        const c = counts(pointsIn(f));
        return `<tr data-compare-region="${esc(f.properties.Name)}"><td><button class="table-region-link" data-open-region="${esc(f.properties.Name)}">${esc(f.properties.Name)}</button></td><td>${fmt(f.properties.Skor_IKLP, 3)}</td><td>${esc(f.properties.Status_IKL || "—")}</td><td>${c.Pohon}</td><td>${c.Drainase}</td><td>${c["Tempat Sampah"]}</td></tr>`;
      })
      .join("")}</tbody></table>`;
  try { initCompareTwo(); } catch (e) { console.error("[ZonaHuni] initCompareTwo", e); }
  $$("#mapComparisonTable [data-open-region]").forEach((b) =>
    b.addEventListener("click", () => {
      const f = regionByName(b.dataset.openRegion);
      if (f) {
        $("#mapRegion").value = f.properties.Name;
        $("#mapRegion").dispatchEvent(new Event("change"));
        $(".map-app-shell").scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }
    }),
  );
}
function initMapPage() {
  const el = $("#mainMap");
  if (!el) return;
  const mapStage = $("#mapStage");
  const sidebarToggle = $("#toggleMapSidebar");
  sidebarToggle?.addEventListener("click", () => {
    const collapsed = mapStage.classList.toggle("sidebar-collapsed");
    sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
    sidebarToggle.setAttribute("aria-label", collapsed ? "Buka panel layer peta" : "Tutup panel layer peta");
    sidebarToggle.setAttribute("title", collapsed ? "Buka panel layer peta" : "Tutup panel layer peta");
    const label = sidebarToggle.querySelector("span");
    if (label) label.textContent = collapsed ? "Buka layer" : "Panel layer";
    window.setTimeout(() => map.invalidateSize(), 320);
  });
  const map = L.map("mainMap", {
    zoomControl: false,
    scrollWheelZoom: true,
  }).setView([0.51, 101.43], 12);
  const sat = satLayer(),
    street = streetLayer();

  // Semua pane dibuat sebelum L.geoJSON dipanggil.
  // Tanpa pane ini Leaflet melempar "No such pane" dan layer berikutnya gagal dibuat.
  [
    ["zonePane", 420],
    ["bufferPane", 430],
    ["roadPane", 460],
    ["priorityPane", 470],
    ["facilityPane", 650],
    ["zoneTooltipPane", 680],
  ].forEach(([name, zIndex]) => {
    if (!map.getPane(name)) map.createPane(name);
    map.getPane(name).style.zIndex = String(zIndex);
  });

  sat.addTo(map);
  const regionSelect = $("#mapRegion");
  areas().forEach((f) =>
    regionSelect?.insertAdjacentHTML(
      "beforeend",
      `<option value="${esc(f.properties.Name)}">${esc(f.properties.Name)}</option>`,
    ),
  );
  const mapTotalPoints = $("#mapTotalPoints");
  const mapTotalRegions = $("#mapTotalRegions");
  if (mapTotalPoints) mapTotalPoints.textContent = DATA.points.features.length;
  if (mapTotalRegions) mapTotalRegions.textContent = areas().length;
  $("#treeCount").textContent =
    DATA.points.features.filter((f) => f.properties.Name === "Pohon").length +
    " lokasi";
  $("#drainCount").textContent =
    DATA.points.features.filter((f) => f.properties.Name === "Drainase")
      .length + " lokasi";
  $("#trashCount").textContent =
    DATA.points.features.filter((f) => f.properties.Name === "Tempat Sampah")
      .length + " lokasi";
  const markerRefs = [];
  let selectedName = null,
    regionLayer = null,
    isStreet = false,
    activeStatusFilter = null;
  const STATUS_COLORS = {
    "Layak": "#2867B2",
    "Cukup Layak": "#E3A72F",
    "Prioritas Perbaikan": "#E34F55",
  };
  const STATUS_ORDER = ["Layak", "Cukup Layak", "Prioritas Perbaikan"];
  const RANK_LABELS = [
    "Kawasan Unggulan",
    "Kawasan Berkualitas",
    "Kawasan Berkembang",
    "Kawasan Perlu Pembenahan",
    "Kawasan Prioritas Evaluasi",
  ];
  const validScoreAreas = () => areas().filter((f) =>
    Number.isFinite(Number(f.properties.Skor_IKLP)) &&
    f.properties.Skor_IKLP !== null && f.properties.Skor_IKLP !== ""
  );
  const rankedAreas = () => [...validScoreAreas()].sort((a, b) =>
    Number(b.properties.Skor_IKLP) - Number(a.properties.Skor_IKLP)
  );
  const rankOf = (f) => {
    const score = Number(f.properties.Skor_IKLP);
    return 1 + rankedAreas().filter((x) => Number(x.properties.Skor_IKLP) > score).length;
  };
  const rankLabelOf = (f) => {
    const rank = rankOf(f);
    const total = rankedAreas().length;
    if (!rank || !total) return "Peringkat belum tersedia";
    const bucket = Math.min(4, Math.floor((rank - 1) * 5 / total));
    return RANK_LABELS[bucket];
  };
  const regionStyle = (f) => {
    const p = f?.properties || {};
    const status = STATUS_ORDER.includes(p.Status_IKL) ? p.Status_IKL : null;
    const base = status ? STATUS_COLORS[status] : "#94A3B8";
    const selected = p.Name === selectedName;
    const filteredOut = activeStatusFilter && p.Status_IKL !== activeStatusFilter;
    return {
      color: selected ? "#243447" : (status ? base : "#64748B"),
      weight: selected ? 3.5 : 1.35,
      opacity: filteredOut ? 0.28 : 0.95,
      fillColor: base,
      fillOpacity: selected ? 0.48 : (filteredOut ? 0.07 : 0.22),
    };
  };
  const roadStyle = () => (isStreet ? { color: "#b4531f", weight: 4.5, opacity: 1 } : { color: "#8fe3ff", weight: 4.5, opacity: 1 });
  const refreshStyles = () => {
    regionLayer.eachLayer((l) => l.setStyle(regionStyle(l.feature)));
    layers.roads?.setStyle(roadStyle());
    el.classList.toggle("map-street", isStreet);
  };
  const layers = {};
  const contextPanel = $("#analysisPanel");
  let publicPhotoClient = null;
  let publicPhotoRowsPromise = null;
  let publicPhotoRenderToken = 0;
  const publicPhotoUrl = (path) => publicPhotoClient.storage.from(SUPABASE_PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
  function initPublicPhotoGallery() {
    const host = $("#publicPhotoContent");
    const count = $("#publicPhotoCount");
    const dialog = $("#photoLightbox");
    if (!host) return;
    if (!SUPABASE_URL?.trim() || !SUPABASE_ANON_KEY?.trim()) {
      host.innerHTML = '<p class="empty-copy">Foto kondisi objek belum dikonfigurasi.</p>';
      return;
    }
    publicPhotoClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    publicPhotoRowsPromise = publicPhotoClient.from("photos")
      .select("object_type,object_id,storage_path,updated_at")
      .order("updated_at", { ascending: false })
      .then(({ data, error }) => {
        if (error) throw error;
        return data || [];
      });
    dialog?.querySelector(".photo-lightbox-close")?.addEventListener("click", () => dialog.close());
    dialog?.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
    host.addEventListener("click", (event) => {
      const button = event.target.closest("[data-photo-url]");
      if (!button) return;
      const image = $("#photoLightboxImage");
      const caption = $("#photoLightboxCaption");
      if (!dialog || !image) return;
      image.src = button.dataset.photoUrl;
      image.alt = button.dataset.photoLabel || "Foto kondisi objek ZonaHuni";
      if (caption) caption.textContent = button.dataset.photoLabel || "";
      dialog.showModal();
    });
    count.textContent = "Memuat…";
  }
  function renderPublicPhotoGallery(context) {
    const host = $("#publicPhotoContent");
    const count = $("#publicPhotoCount");
    const gallery = $("#publicPhotoGallery");
    if (!host || !publicPhotoRowsPromise) return;

    // Foto titik/jalan memakai kartu lebar; foto polygon tetap berupa thumbnail.
    gallery?.classList.toggle("is-object-photo", context.kind !== "region");
    gallery?.classList.toggle("is-region-photo", context.kind === "region");
    const token = ++publicPhotoRenderToken;
    host.innerHTML = '<p class="empty-copy">Memuat foto kondisi objek…</p>';
    Promise.all([publicPhotoRowsPromise]).then(([rows]) => {
      if (token !== publicPhotoRenderToken) return;
      const byKey = new Map(rows.map((row) => [`${row.object_type}:${String(row.object_id)}`, row]));
      let objects = [];
      if (context.kind === "region") {
        const region = context.feature;
        const facilities = (DATA.points?.features || []).filter((feature) => {
          try { return turf.booleanPointInPolygon(feature, region); } catch { return false; }
        }).map((feature) => ({
          type: "facility", id: feature.properties?.FID,
          label: feature.properties?.Name || "Fasilitas",
          category: feature.properties?.Name || "Fasilitas",
        }));
        const roads = (DATA.roads?.features || []).filter((feature) => {
          try { return turf.booleanIntersects(feature, region); } catch { return false; }
        }).map((feature) => ({
          type: "road", id: feature.properties?.FID,
          label: feature.properties?.Name || `Ruas jalan ${feature.properties?.FID ?? ""}`,
          category: "Jaringan jalan",
        }));
        objects = [...facilities, ...roads];
      } else {
        objects = [context.object];
      }
      const matched = objects.filter((object) => object && object.id !== undefined && object.id !== null)
        .map((object) => ({ ...object, photo: byKey.get(`${object.type}:${String(object.id)}`) }))
        .filter((object) => object.photo?.storage_path);
      count.textContent = `${matched.length} foto`;
      if (!matched.length) {
        host.innerHTML = '<p class="empty-copy">Foto kondisi untuk pilihan ini belum tersedia.</p>';
        return;
      }
      const groups = context.kind === "region"
        ? [
            ["Fasilitas", matched.filter((item) => item.type === "facility")],
            ["Jaringan jalan", matched.filter((item) => item.type === "road")],
          ]
        : [[context.object.category || (context.object.type === "road" ? "Jaringan jalan" : "Fasilitas"), matched]];
      host.innerHTML = groups.filter(([, items]) => items.length).map(([heading, items]) => `
        <div class="public-photo-group">
          ${context.kind === "region" ? `<h4>${esc(heading)} <span>${items.length}</span></h4>` : ""}
          <div class="public-photo-grid">
            ${items.map((item) => {
              const url = publicPhotoUrl(item.photo.storage_path);
              const label = `${item.label} · ${item.type === "road" ? "Jalan" : item.category}`;
              return `<button class="public-photo-thumb" type="button" data-photo-url="${esc(url)}" data-photo-label="${esc(label)}" aria-label="Perbesar foto ${esc(label)}">
                <img src="${esc(url)}" alt="${esc(label)}" loading="lazy" />
                <span>${esc(item.label)}</span>
              </button>`;
            }).join("")}
          </div>
        </div>`).join("");
      host.querySelectorAll("img").forEach((image) => image.addEventListener("error", () => {
        image.closest(".public-photo-thumb")?.classList.add("is-photo-error");
        image.removeAttribute("src");
      }, { once: true }));
    }).catch((error) => {
      if (token !== publicPhotoRenderToken) return;
      console.error("[ZonaHuni] Galeri dokumentasi gagal dimuat:", error);
      count.textContent = "Tidak tersedia";
      host.innerHTML = '<p class="empty-copy">Foto kondisi objek belum dapat dimuat. Periksa koneksi dan izin baca Supabase.</p>';
    });
  }
  initPublicPhotoGallery();
  function showContext(type, title, body, rows = [], summary = "") {
    $("#contextEyebrow").textContent = type;
    $("#selectedRegionName").textContent = title || "Informasi objek";
    $("#selectedIntro").innerHTML = body || "";
    $("#regionMetrics").innerHTML = rows.length
      ? rows.map(([label, value]) => `<div class="region-metric"><small>${esc(label)}</small><b>${esc(value)}</b></div>`).join("")
      : '<div class="metric-placeholder">Atribut tambahan belum tersedia pada data objek ini.</div>';
    const facilitySection = contextPanel.querySelector(".panel-section");
    if (facilitySection) facilitySection.hidden = true;
    $("#quickInsight").innerHTML = summary
      ? `<b>Informasi tambahan</b><p>${summary}</p>`
      : "";
    contextPanel.classList.add("is-open", "is-object-context");
    contextPanel.setAttribute("aria-hidden", "false");
    animateSelection();
  }
  function focusSpatialObject(layer, kind = "area") {
    if (!layer || !map) return;
    const panelOpen = contextPanel.classList.contains("is-open");
    const touring = $("#mapStage")?.classList.contains("is-touring");
    const narrow = innerWidth <= 860;
    const paddingTopLeft = [28, 28];
    // Layar sempit: panel info/kartu tur ada di bawah; layar lebar: panel di kanan.
    const paddingBottomRight = narrow
      ? [28, panelOpen || touring ? Math.round(innerHeight * 0.34) : 28]
      : [panelOpen && !(touring && innerWidth <= 1180) ? 410 : 28, touring && innerWidth <= 1180 ? 230 : 28];
    if (kind === "point" && layer.getLatLng) {
      const nextZoom = Math.max(map.getZoom(), 16);
      map.flyTo(layer.getLatLng(), Math.min(nextZoom, 18), { duration: 0.75, easeLinearity: 0.22 });
      return;
    }
    let bounds = null;
    try {
      bounds = layer.getBounds ? layer.getBounds() : L.geoJSON(layer.feature || layer).getBounds();
    } catch (error) {
      console.warn("[ZonaHuni] Bounds objek tidak dapat dibaca:", error);
    }
    if (bounds && bounds.isValid()) {
      map.flyToBounds(bounds, {
        paddingTopLeft,
        paddingBottomRight,
        maxZoom: kind === "region" ? 17 : 17,
        duration: 0.85,
        easeLinearity: 0.22
      });
    }
  }
  function propertyRows(properties, mapping) {
    return mapping
      .filter(([label, keys]) => keys.some((key) => properties?.[key] !== null && properties?.[key] !== undefined && properties?.[key] !== ""))
      .map(([label, keys]) => {
        const key = keys.find((candidate) => properties?.[candidate] !== null && properties?.[candidate] !== undefined && properties?.[candidate] !== "");
        return [label, properties[key]];
      });
  }
  function closeContext() {
    contextPanel.classList.remove("is-open");
    contextPanel.setAttribute("aria-hidden", "true");
  }
  $("#closeAnalysisPanel")?.addEventListener("click", closeContext);
  function regionPopup(f) {
    const c = counts(pointsIn(f)),
      p = f.properties;
    return `<div class="popup-region popup-entity">
      <span class="popup-kicker">Perumahan</span>
      <h3>${esc(p.Name || "Nama kawasan belum tersedia")}</h3>
      <div class="popup-info-list">
        <div class="popup-info-row"><span>Pohon</span><b>${c.Pohon} titik</b></div>
        <div class="popup-info-row"><span>Drainase</span><b>${c.Drainase} titik</b></div>
        <div class="popup-info-row"><span>Tempat sampah</span><b>${c["Tempat Sampah"]} titik</b></div>
        <div class="popup-info-row"><span>Skor kualitas lingkungan</span><b>${fmt(p.Skor_IKLP, 3)}</b></div>
      </div>
      <span class="popup-status">${esc(p.Status_IKL || "Status belum tersedia")}</span>
      <p>Pilih kawasan ini untuk melihat hasil pengukuran dan penjelasan lebih lengkap.</p>
    </div>`;
  }
  /* Kartu hover kawasan (hanya perangkat dengan kursor; di layar sentuh tetap lewat klik) */
  const hoverEl = $("#regionHover");
  const hoverInfo = new Map();
  const hoverData = (f) => {
    const k = f.properties.Name;
    if (!hoverInfo.has(k)) hoverInfo.set(k, counts(pointsIn(f)));
    return hoverInfo.get(k);
  };
  function showHover(f, e) {
    if (!hoverEl || !CAN_HOVER) return;
    const p = f.properties, c = hoverData(f), rank = validScoreAreas().includes(f) ? rankOf(f) : null;
    const col = STATUS_COLORS[p.Status_IKL] || "#94A3B8";
    hoverEl.innerHTML = `<b>${esc(p.Name)}</b><span class="zx-chip" style="--c:${col}">${esc(p.Status_IKL || "Belum dinilai")}</span>
      <dl><div><dt>Skor</dt><dd>${fmt(p.Skor_IKLP, 3)}</dd></div><div><dt>Peringkat</dt><dd>${rank ? rank + " dari " + validScoreAreas().length : "—"}</dd></div>
      <div><dt>Pohon</dt><dd>${c.Pohon}</dd></div><div><dt>Drainase</dt><dd>${c.Drainase}</dd></div><div><dt>Tempat sampah</dt><dd>${c["Tempat Sampah"]}</dd></div></dl>
      <small>Klik untuk detail</small>`;
    hoverEl.hidden = false;
    moveHover(e);
  }
  function moveHover(e) {
    if (!hoverEl || hoverEl.hidden || !e?.containerPoint) return;
    const W = el.clientWidth, H = el.clientHeight, w = hoverEl.offsetWidth, h = hoverEl.offsetHeight;
    let x = e.containerPoint.x + 18, y = e.containerPoint.y + 14;
    if (x + w > W - 8) x = e.containerPoint.x - w - 18;
    if (y + h > H - 8) y = e.containerPoint.y - h - 14;
    hoverEl.style.transform = `translate(${Math.max(8, x) + el.offsetLeft}px, ${Math.max(8, y) + el.offsetTop}px)`;
  }
  const hideHover = () => { if (hoverEl) hoverEl.hidden = true; };
  map.on("movestart zoomstart click", hideHover);
  regionLayer = L.geoJSON(DATA.score, {
    pane: "zonePane",
    style: regionStyle,
    onEachFeature: (f, l) => {
      l.on("mouseover", (e) => { if (f.properties.Name !== selectedName) l.setStyle({ fillOpacity: 0.48, weight: 2.8 }); showHover(f, e); });
      l.on("mousemove", moveHover);
      l.on("mouseout", () => { l.setStyle(regionStyle(f)); hideHover(); });
      l.bindTooltip(esc(f.properties.Name), {
        pane: "zoneTooltipPane",
        permanent: true,
        direction: "center",
        className: "region-label",
        opacity: 0.95,
      });
      l.bindPopup(regionPopup(f), { maxWidth: 280 });
      l.on("click", () => selectRegion(f));
    },
  }).addTo(map);
  layers.regions = regionLayer;
  function renderStatusDistribution() {
    const valid = areas().filter((f) => STATUS_ORDER.includes(f.properties.Status_IKL));
    const total = valid.length;
    const totalEl = $("#statusDistributionTotal");
    if (totalEl) totalEl.textContent = `${total} kawasan`;
    const host = $("#statusDistribution");
    if (!host) return;
    if (!total) {
      host.innerHTML = '<p class="empty-copy">Data kategori kelayakan belum tersedia.</p>';
      return;
    }
    host.innerHTML = STATUS_ORDER.map((status) => {
      const count = valid.filter((f) => f.properties.Status_IKL === status).length;
      const pct = total ? count / total * 100 : 0;
      return `<button type="button" class="status-distribution-row ${activeStatusFilter === status ? "is-active" : ""}" data-status-filter="${esc(status)}" aria-pressed="${activeStatusFilter === status}"><span class="status-row-head"><i style="--status-color:${STATUS_COLORS[status]}"></i><b>${esc(status)}</b><strong>${count} <small>kawasan</small></strong></span><span class="status-track"><i style="width:${pct}%;background:${STATUS_COLORS[status]}"></i></span><small>${pct.toLocaleString("id-ID",{maximumFractionDigits:1})}% dari ${total} kawasan</small></button>`;
    }).join("");
    const list = $("#statusRegionList");
    if (list && activeStatusFilter) {
      const matching = valid.filter((f) => f.properties.Status_IKL === activeStatusFilter)
        .sort((a,b) => Number(b.properties.Skor_IKLP)-Number(a.properties.Skor_IKLP));
      list.hidden = false;
      list.innerHTML = `<b class="status-list-title">${esc(activeStatusFilter)} · ${matching.length} perumahan</b>` +
        matching.map((f) => `<button type="button" class="status-region-link" data-status-region="${esc(f.properties.Name)}"><span>${esc(f.properties.Name)}</span><small>Skor ${fmt(f.properties.Skor_IKLP,3)}</small></button>`).join("");
    } else if (list) {
      list.hidden = true;
      list.innerHTML = "";
    }
    const ranked = rankedAreas();
    const rankingTotal = $("#qualityRankingTotal");
    if (rankingTotal) rankingTotal.textContent = `${ranked.length} kawasan`;
    const rankingHost = $("#qualityRankingList");
    if (rankingHost) {
      rankingHost.innerHTML = ranked.map((f, index) => {
        const label = rankLabelOf(f);
        return `<button type="button" class="quality-ranking-item" data-status-region="${esc(f.properties.Name)}"><span class="quality-ranking-number">${rankOf(f)}</span><span class="quality-ranking-copy"><b>${esc(f.properties.Name)}</b><small>${esc(label)} · ${esc(f.properties.Status_IKL || "Status tidak tersedia")}</small></span><strong>${fmt(f.properties.Skor_IKLP,3)}</strong></button>`;
      }).join("");
      if (selectedName) rankingHost.querySelectorAll("[data-status-region]").forEach((el) => {
        if (el.dataset.statusRegion === selectedName) el.classList.add("is-selected");
      });
    }
    const clear = $("#clearStatusFilter");
    if (clear) clear.hidden = !activeStatusFilter;
  }
  $("#statusDistribution")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-status-filter]");
    if (!button) return;
    const status = button.dataset.statusFilter;
    activeStatusFilter = activeStatusFilter === status ? null : status;
    refreshStyles();
    renderStatusDistribution();
  });
  function openRankedRegion(event) {
    const button = event.target.closest("[data-status-region]");
    if (!button) return;
    const feature = regionByName(button.dataset.statusRegion);
    if (feature) {
      document.querySelectorAll("[data-status-region].is-selected").forEach((el) => el.classList.remove("is-selected"));
      button.classList.add("is-selected");
      selectRegion(feature);
      document.querySelectorAll("[data-status-region]").forEach((el) => {
        if (el.dataset.statusRegion === feature.properties.Name) el.classList.add("is-selected");
      });
      const layer = regionLayer.getLayers().find((l) => l.feature.properties.Name === feature.properties.Name);
      if (layer) focusSpatialObject(layer, "region");
    }
  }
  $("#statusRegionList")?.addEventListener("click", openRankedRegion);
  $("#qualityRankingList")?.addEventListener("click", openRankedRegion);
  $("#clearStatusFilter")?.addEventListener("click", () => {
    activeStatusFilter = null;
    document.querySelectorAll("[data-status-region].is-selected").forEach((el) => el.classList.remove("is-selected"));
    selectedName = null;
    if (regionSelect) regionSelect.value = "";
    $("#mapStatus").textContent = "Semua kawasan";
    $("#bottomRegionLabel").textContent = "Belum ada kawasan dipilih";
    refreshStyles();
    renderStatusDistribution();
    closeContext();
  });
  renderStatusDistribution();
  function pointLayer(category) {
    return L.geoJSON(
      DATA.points.features.filter((f) => f.properties.Name === category),
      {
        pane: "facilityPane",
        pointToLayer: (f, ll) => L.marker(ll, { icon: markerIcon(category), pane: "facilityPane" }),
        onEachFeature: (f, l) => {
          markerRefs.push({ l, category, fid: String(f.properties.FID) });
          const region = areas().find((r) => {
            try {
              return turf.booleanPointInPolygon(f, r);
            } catch {
              return false;
            }
          });
          const loc =
            region?.properties?.Name ||
            "Di luar batas perumahan yang terdata";
          l.bindPopup(
            `<div class="popup-point popup-entity">
              <div class="popup-point-head">
                <span class="popup-kicker">Informasi fasilitas</span>
                <h3>${esc(category)}</h3>
              </div>
              <div class="popup-point-body">
                <div class="popup-info-row"><span>Jenis fasilitas</span><b>${esc(f.properties.Name || category)}</b></div>
                <div class="popup-info-row"><span>Kawasan</span><b>${esc(loc)}</b></div>
              </div>
              <div class="popup-point-foot"><span class="popup-source-dot"></span>Lokasi berdasarkan data survei</div>
            </div>`,
          );
          l.on("click", () => {
            const props = f.properties || {};
            const rows = propertyRows(props, [
              ["Jenis fasilitas", ["Name"]],
              ["Kawasan", []],
              ["ID sumber", ["FID", "ORIG_FID", "id"]],
              ["Longitude", []],
              ["Latitude", []]
            ]);
            rows.splice(1, 0, ["Kawasan", loc]);
            const coords = f.geometry?.coordinates;
            if (Array.isArray(coords)) {
              rows.push(["Longitude", fmt(coords[0], 6)], ["Latitude", fmt(coords[1], 6)]);
            }
            showContext("Informasi fasilitas", category, `<p>Lokasi fasilitas <strong>${esc(category.toLowerCase())}</strong>${loc ? ` yang berada di kawasan <strong>${esc(loc)}</strong>` : ""}.</p>`, rows, "Informasi ditampilkan berdasarkan titik fasilitas pada data survei.");
            renderPublicPhotoGallery({ kind: "object", object: { type: "facility", id: props.FID, label: category, category } });
            focusSpatialObject(l, "point");
          });
        },
      },
    );
  }
  layers.trees = pointLayer("Pohon").addTo(map);
  layers.drains = pointLayer("Drainase").addTo(map);
  layers.trash = pointLayer("Tempat Sampah").addTo(map);
  /* Marker berdenyut untuk fasilitas yang sudah punya foto (data foto yang sama dengan galeri) */
  publicPhotoRowsPromise?.then((rows) => {
    const withPhoto = new Set(rows.filter((r) => r.object_type === "facility" && r.storage_path).map((r) => String(r.object_id)));
    let n = 0;
    markerRefs.forEach(({ l, category, fid }) => { if (withPhoto.has(fid)) { l.setIcon(markerIcon(category, true)); n++; } });
    if (n) { const lg = $("#legendPhoto"); if (lg) lg.hidden = false; }
  }).catch(() => {});
  layers.drainBuffer = L.geoJSON(DATA.drainBuffer, {
    pane: "bufferPane",
    onEachFeature: (f, l) => l.on("click", () => {
      const p = f.properties || {};
      const rows = propertyRows(p, [["ID sumber", ["ORIG_FID"]], ["Radius jangkauan", ["BUFF_DIST", "Buffer_Dist", "Distance"]], ["Nama fasilitas", ["Name"]]]);
      showContext("Area jangkauan", "Jangkauan drainase", "<p>Area yang berada dalam jangkauan fasilitas drainase.</p>", rows, "Batas area mengikuti hasil pengolahan spasial yang tersedia.");
      focusSpatialObject(l, "area");
    }),
    style: {
      color: "#2f6f9f",
      weight: 1,
      fillColor: "#2f6f9f",
      fillOpacity: 0.17,
    },
  });
  layers.trashBuffer = L.geoJSON(DATA.trashBuffer, {
    pane: "bufferPane",
    onEachFeature: (f, l) => l.on("click", () => {
      const p = f.properties || {};
      const rows = propertyRows(p, [["ID sumber", ["ORIG_FID"]], ["Radius jangkauan", ["BUFF_DIST", "Buffer_Dist", "Distance"]], ["Nama fasilitas", ["Name"]]]);
      showContext("Area jangkauan", "Jangkauan tempat sampah", "<p>Area yang berada dalam jangkauan fasilitas tempat sampah.</p>", rows, "Batas area mengikuti hasil pengolahan spasial yang tersedia.");
      focusSpatialObject(l, "area");
    }),
    style: {
      color: "#c9432f",
      weight: 1,
      fillColor: "#c9432f",
      fillOpacity: 0.16,
    },
  });
  layers.priority = L.geoJSON(DATA.priority, {
    pane: "priorityPane",
    style: {
      color: "#e08a1e",
      weight: 1.5,
      dashArray: "5 4",
      fillColor: "#f0a43a",
      fillOpacity: 0.34,
    },
    onEachFeature: (f, l) => {
      const priorityText = String(f.properties.Prioritas || "Tidak tersedia");
      const priorityParts = priorityText.includes(":")
        ? [priorityText.split(":", 1)[0].trim(), priorityText.slice(priorityText.indexOf(":") + 1).trim()]
        : [priorityText, ""];
      l.bindPopup(`<div class="popup-entity popup-generic popup-zone-needs">
        <span class="popup-kicker">Zona kebutuhan</span>
        <h3>${esc(f.properties.Name || "Zona kebutuhan")}</h3>
        <div class="popup-zone-priority">
          <span class="popup-zone-priority-level">${esc(priorityParts[0])}</span>
          ${priorityParts[1] ? `<p class="popup-zone-priority-description">${esc(priorityParts[1])}</p>` : ""}
        </div>
        <div class="popup-info-list popup-zone-area">
          <div class="popup-info-row"><span>Luas zona</span><b>${f.properties.Luas_Zon_H == null ? "Tidak tersedia" : fmt(f.properties.Luas_Zon_H, 3) + " ha"}</b></div>
        </div>
      </div>`);
      l.on("click", () => {
        const p = f.properties || {};
        const rows = propertyRows(p, [["Jenis kebutuhan", ["Name"]], ["Prioritas", ["Prioritas"]], ["Luas zona", ["Luas_Zon_H"]], ["ID fitur", ["FID", "id"]]])
          .map(([label, value]) => [label, label === "Luas zona" ? `${fmt(value, 3)} ha` : value]);
        showContext("Zona kebutuhan", p.Name || "Zona kebutuhan", "<p>Informasi area yang ditandai sebagai zona kebutuhan fasilitas.</p>", rows, "Kategori dan luas mengikuti atribut zona prioritas pada data spasial.");
        focusSpatialObject(l, "area");
      });
    },
  });
  layers.roads = L.geoJSON(DATA.roads, {
    pane: "roadPane",
    style: roadStyle(),
    onEachFeature: (f, l) => {
      l.bindPopup(`<div class="popup-entity popup-generic"><span class="popup-kicker">Jaringan jalan</span><h3>${esc(f.properties.Name || "Jalan")}</h3><p>Bagian dari jaringan jalan pada data spasial ZonaHuni.</p></div>`);
      l.on("click", () => {
        const p = f.properties || {};
        const rows = propertyRows(p, [["Nama/identitas", ["Name"]], ["ID fitur", ["FID", "id"]], ["Panjang jalan", ["Shape_Leng", "Shape_Length", "Panjang_M", "LENGTH"]], ["Kawasan", ["Kawasan", "Name_1"]]])
          .map(([label, value]) => [label, /Panjang/.test(label) && Number.isFinite(Number(value)) ? `${fmt(value, 2)} m` : value]);
        showContext("Jaringan jalan", p.Name || "Bagian jaringan jalan", "<p>Bagian jaringan jalan yang dipilih pada peta.</p>", rows, "Atribut yang ditampilkan berasal dari data jaringan jalan.");
        renderPublicPhotoGallery({ kind: "object", object: { type: "road", id: p.FID, label: p.Name || `Ruas jalan ${p.FID ?? ""}`, category: "Jaringan jalan" } });
        focusSpatialObject(l, "area");
      });
    },
  });
  const allBounds = regionLayer.getBounds();
  // Pastikan ukuran kontainer sudah terbaca setelah layout map-first diterapkan.
  map.whenReady(() => {
    requestAnimationFrame(() => {
      map.invalidateSize({ pan: false });
      if (allBounds.isValid()) map.fitBounds(allBounds.pad(0.18), { animate: false });
      // Verifikasi ringan di console bila sumber GeoJSON gagal/berisi kosong.
      console.info("[ZonaHuni] Layer dimuat:", {
        polygon: DATA.score.features.length,
        fasilitas: DATA.points.features.length,
        bufferDrainase: DATA.drainBuffer.features.length,
        bufferSampah: DATA.trashBuffer.features.length,
        zonaPrioritas: DATA.priority.features.length,
        jalan: DATA.roads.features.length,
        layerAktif: {
          polygon: map.hasLayer(layers.regions),
          pohon: map.hasLayer(layers.trees),
          drainase: map.hasLayer(layers.drains),
          sampah: map.hasLayer(layers.trash)
        }
      });
    });
  });
  initMapComparison();
  const wantedRegion = new URLSearchParams(location.search).get("kawasan");
  if (wantedRegion) {
    const target = regionByName(wantedRegion);
    if (target) setTimeout(() => selectRegion(target), 600);
  }
  function selectRegion(f) {
    selectedName = f.properties.Name;
    renderPublicPhotoGallery({ kind: "region", feature: f });
    regionSelect.value = selectedName;
    $$(".region-label").forEach((x) =>
      x.classList.remove("region-label-active"),
    );
    regionLayer.eachLayer((l) => {
      l.setStyle(regionStyle(l.feature));
      if (l.feature.properties.Name === selectedName) l.bringToFront();
    });
    $("#contextEyebrow").textContent = "Informasi kawasan";
    $("#selectedRegionName").textContent = selectedName;
    contextPanel.classList.remove("is-object-context");
    contextPanel.classList.add("is-open");
    contextPanel.setAttribute("aria-hidden", "false");
    $("#mapStatus").textContent = "Kawasan terpilih · " + selectedName;
    renderStatusDistribution();
    const x = analysis(f);
    $("#selectedIntro").textContent =
      `Perumahan ini termasuk kategori ${f.properties.Status_IKL || "belum dinilai"}. Skor kualitas lingkungannya ${fmt(f.properties.Skor_IKLP, 3)}. Bandingkan nilainya dengan perumahan lain melalui daftar peringkat.`;
    $("#bottomRegionLabel").textContent = "Kawasan aktif · " + selectedName;
    if (window.mapScoreChart) {
      window.mapScoreChart.data.datasets[0].backgroundColor =
        window.mapScoreChart.data.labels.map((n) =>
          n === selectedName ? "#d89b21" : "#24543f",
        );
      window.mapScoreChart.update("none");
    }
    if (window.mapFacilityChart) {
      window.mapFacilityChart.data.datasets.forEach((ds) => {
        ds.borderWidth = 0;
      });
      window.mapFacilityChart.update("none");
    }
    $("#regionMetrics").innerHTML =
      `<div class="region-metric"><small>Skor kualitas lingkungan</small><b>${fmt(x.p.Skor_IKLP, 3)}</b><span>${esc(x.p.Status_IKL || "Kategori belum tersedia")}</span></div><div class="region-metric"><small>Luas kawasan</small><b>${fmt(x.area / 10000, 2)}</b><span>hektare</span></div><div class="region-metric"><small>Total fasilitas</small><b>${x.pts.length}</b><span>titik di dalam batas</span></div><div class="region-metric"><small>Peringkat skor</small><b>${x.scoreRank}/${rankedAreas().length}</b><span>${esc(rankLabelOf(f))} · skor tertinggi</span></div>`;
    $("#facilityBreakdown").innerHTML =
      Object.entries(x.c)
        .map(
          ([k, v]) =>
            `<div class="facility-count-row"><span class="${k === "Pohon" ? "tree" : k === "Drainase" ? "drain" : "trash"}"><svg class="ic"><use href="#i-${k === "Pohon" ? "tree" : k === "Drainase" ? "drain" : "trash"}"/></svg><span style="color:var(--ink-2)">${esc(k === "Tempat Sampah" ? "Tempat sampah" : k)}</span></span><b>${v} <small>titik</small></b></div>`,
        )
        .join("") +
      `<div class="formula-explain">Jumlah fasilitas dihitung dari titik yang berada di dalam batas perumahan ${esc(selectedName)}.</div>`;
    const cov = (label, v, color) =>
      `<div class="coverage-line"><div class="coverage-line-head"><span>${label}</span><b>${v.calculationError || v.pct === null ? "Tidak dapat dihitung" : fmt(v.pct, 2) + "%"}</b></div><div class="coverage-track"><i style="width:${v.calculationError ? 0 : v.pct || 0}%;background:${color}"></i></div><small>Luas area jangkauan: ${v.area === null ? "—" : fmt(v.area, 0) + " m²"} · ${v.intersections} bagian area jangkauan yang beririsan</small></div>`;
    $("#coverageResults").innerHTML =
      cov("Drainase", x.dr, "#2f6f9f") +
      cov("Tempat sampah", x.tr, "#c9432f") +
      `<div class="formula-explain">Cara hitung: luas area jangkauan fasilitas di dalam perumahan dibagi luas perumahan, lalu dikali 100%. Area yang saling menumpuk dihitung satu kali.</div>`;
    const rank = rankOf(f);
    const rankLabel = rankLabelOf(f);
    const simpleSummary = x.p.Status_IKL
      ? `<strong>${esc(selectedName)}</strong> termasuk kategori <strong>${esc(x.p.Status_IKL)}</strong>, dengan skor kualitas lingkungan <strong>${fmt(x.p.Skor_IKLP, 3)}</strong>. Peringkatnya adalah <strong>${rank} dari ${rankedAreas().length} perumahan</strong> berdasarkan skor tertinggi.`
      : `Status kelayakan atau skor kualitas lingkungan untuk <strong>${esc(selectedName)}</strong> belum tersedia pada data.`;
    $("#selectedIntro").innerHTML = `<p>${simpleSummary}</p>`;
    const insight = $("#quickInsight");
    insight.innerHTML = `<b>Ringkasan kondisi</b><p>${simpleSummary}</p>`;
    const facilitySection = contextPanel.querySelector(".panel-section");
    if (facilitySection) {
      facilitySection.hidden = false;
      const sectionTitle = facilitySection.querySelector(".panel-section-title b");
      if (sectionTitle) sectionTitle.textContent = "Jumlah fasilitas";
    }
    $("#regionMetrics").innerHTML =
      `<div class="region-metric"><small>Skor kualitas lingkungan</small><b>${fmt(x.p.Skor_IKLP, 3)}</b><span>${esc(x.p.Status_IKL || "Kategori belum tersedia")}</span></div><div class="region-metric"><small>Luas kawasan</small><b>${fmt(x.area / 10000, 2)}</b><span>hektare</span></div><div class="region-metric"><small>Total fasilitas</small><b>${x.pts.length}</b><span>titik di dalam batas</span></div><div class="region-metric"><small>Peringkat skor</small><b>${rank || "—"}/${rankedAreas().length}</b><span>${esc(rankLabel)} · skor tertinggi</span></div>`;
    $("#nearestResults").innerHTML =
      [
        ["Pohon", x.nTree],
        ["Drainase", x.nDrain],
        ["Tempat sampah", x.nTrash],
      ]
        .map(
          ([n, v]) =>
            `<div class="facility-count-row"><span>${esc(n)}</span><b>${v ? fmt(v.km * 1000, 0) + " m" : "Tidak tersedia pada data"}</b></div>`,
        )
        .join("") +
      `<div class="formula-explain">Jarak diukur dalam garis lurus dari bagian tengah perumahan ke fasilitas terdekat. Nilai ini bukan jarak atau rute perjalanan melalui jalan.</div>`;
    $("#roadResults").innerHTML = `<div class="facility-count-row"><span>Bagian jaringan jalan di kawasan</span><b>${x.roads.features}</b></div><div class="facility-count-row"><span>Total panjang jalan</span><b>${x.roads.sumMeters !== null ? fmt(x.roads.sumMeters, 2) + " m" : "Data belum tersedia"}</b></div><div class="formula-explain">Informasi panjang jalan mengikuti hasil pengolahan data yang tersedia.</div>`;
    $("#priorityResults").innerHTML = x.zones.length
      ? x.zones
          .map(
            ({ feature: z, area }, i) =>
              `<div class="priority-result"><b>${esc(z.properties.Prioritas || "Kategori tidak tercantum pada data")}</b><small>${esc(z.properties.Name || "Zona " + (i + 1))} · ${area === null ? "Luas irisan tidak dapat dihitung" : fmt(area, 0) + " m² (" + fmt(area / 10000, 4) + " ha)"}</small></div>`,
          )
          .join("")
      : '<p class="empty-copy">Tidak ada zona kebutuhan yang beririsan dengan kawasan ini pada data yang tersedia.</p>';
    animateSelection();
    playBufferPulse(map, f, { delay: 0.55 });
    const selectedLayer = regionLayer.getLayers().find((layer) => layer.feature === f || layer.feature.properties.Name === selectedName);
    if (selectedLayer) focusSpatialObject(selectedLayer, "region");
  }
  function clearSelection() {
    publicPhotoRenderToken += 1;
    const photoHost = $("#publicPhotoContent");
    const photoCount = $("#publicPhotoCount");
    if (photoHost) photoHost.innerHTML = '<p class="empty-copy">Pilih kawasan atau objek pada peta untuk melihat foto kondisi hasil survei.</p>';
    if (photoCount) photoCount.textContent = "—";
    stopBufferPulse(map);
    selectedName = null;
    document.querySelectorAll("[data-status-region].is-selected").forEach((el) => el.classList.remove("is-selected"));
    closeContext();
    const facilitySection = contextPanel.querySelector(".panel-section");
    if (facilitySection) facilitySection.hidden = false;
    regionSelect.value = "all";
    $$(".region-label").forEach((x) =>
      x.classList.remove("region-label-active"),
    );
    regionLayer.eachLayer((l) => l.setStyle(regionStyle(l.feature)));
    $("#selectedRegionName").textContent = "Belum ada pilihan";
    $("#mapStatus").textContent = "Pilih salah satu perumahan untuk memulai";
    activeStatusFilter = null;
    renderStatusDistribution();
    $("#selectedIntro").textContent =
      "Klik salah satu area perumahan pada peta atau pilih nama perumahan dari daftar.";
    $("#regionMetrics").innerHTML =
      '<div class="metric-placeholder">Pilih kawasan pada peta untuk melihat ringkasan.</div>';
    $("#facilityBreakdown").innerHTML =
      '<p class="empty-copy">Pilih perumahan pada peta.</p>';
    $("#quickInsight").innerHTML =
      "<b>Ringkasan kondisi</b><p>Pilih perumahan untuk melihat hal yang perlu diperhatikan.</p>";
    $("#bottomRegionLabel").textContent = "Belum ada kawasan dipilih";
    $("#coverageResults").innerHTML =
      '<p class="empty-copy">Pilih perumahan untuk melihat luas area yang terjangkau fasilitas.</p>';
    $("#nearestResults").innerHTML =
      '<p class="empty-copy">Pilih perumahan untuk melihat jarak fasilitas terdekat.</p>';
    $("#roadResults").innerHTML =
      '<p class="empty-copy">Pilih perumahan untuk melihat informasi jaringan jalan.</p>';
    $("#priorityResults").innerHTML =
      '<p class="empty-copy">Pilih perumahan untuk melihat area yang membutuhkan perhatian.</p>';
    if (window.mapScoreChart) {
      window.mapScoreChart.data.datasets[0].backgroundColor =
        window.mapScoreChart.data.labels.map(() => "#24543f");
      window.mapScoreChart.update("none");
    }
    map.fitBounds(allBounds.pad(0.12));
  }
  function focusSelected() {
    const n = regionSelect.value;
    if (n === "all") {
      clearSelection();
      return;
    }
    const f = regionByName(n);
    if (f) selectRegion(f);
  }
  regionSelect?.addEventListener("change", focusSelected);

  /* ---------- Tur otomatis: terbang dari satu perumahan ke berikutnya ---------- */
  const stage = $("#mapStage");
  const tourBtn = $("#startTour");
  const DWELL = 9; // detik per perumahan
  const tour = { on: false, playing: false, i: 0, order: [], tween: null };
  const tourCard = document.createElement("div");
  tourCard.className = "tour-card";
  tourCard.hidden = true;
  tourCard.setAttribute("role", "region");
  tourCard.setAttribute("aria-label", "Tur perumahan");
  tourCard.innerHTML = `
    <div class="tour-head"><span class="tour-step"></span><button type="button" class="tour-x" aria-label="Akhiri tur"><svg class="ic"><use href="#i-close"/></svg></button></div>
    <h3 class="tour-name"></h3>
    <p class="tour-text" aria-live="polite"></p>
    <div class="tour-progress"><i></i></div>
    <div class="tour-controls">
      <button type="button" class="tour-btn" data-t="prev" aria-label="Sebelumnya"><svg class="ic"><use href="#i-prev"/></svg></button>
      <button type="button" class="tour-btn tour-main" data-t="toggle" aria-label="Jeda"><svg class="ic"><use href="#i-pause"/></svg></button>
      <button type="button" class="tour-btn" data-t="next" aria-label="Berikutnya"><svg class="ic"><use href="#i-next"/></svg></button>
    </div>`;
  $(".map-canvas-wrap").append(tourCard);
  const tStep = $(".tour-step", tourCard), tName = $(".tour-name", tourCard), tText = $(".tour-text", tourCard), tBar = $(".tour-progress i", tourCard), tMain = $(".tour-main", tourCard);

  const tourSentence = (f) => {
    const x = analysis(f);
    const rank = rankOf(f), total = rankedAreas().length;
    const n = x.pts.length;
    const dp = x.dr.calculationError || x.dr.pct == null ? null : x.dr.pct;
    const tp = x.tr.calculationError || x.tr.pct == null ? null : x.tr.pct;
    let t = `Peringkat ${rank} dari ${total}, skor ${fmt(x.p.Skor_IKLP, 3)}${x.p.Status_IKL ? " (" + x.p.Status_IKL + ")" : ""}. `;
    t += `Ada ${n} fasilitas di dalam batas: ${x.c.Pohon} pohon, ${x.c.Drainase} drainase, ${x.c["Tempat Sampah"]} tempat sampah. `;
    if (dp !== null && tp !== null) t += `Drainase menjangkau ${fmt(dp, 1)}% luas kawasan, tempat sampah ${fmt(tp, 1)}%.`;
    const note = !x.c["Tempat Sampah"] ? " Belum ada tempat sampah di dalam batas." : !x.c.Drainase ? " Belum ada drainase di dalam batas." : tp !== null && tp < 50 ? " Tempat sampah menjangkau kurang dari separuh kawasan." : dp !== null && dp < 50 ? " Drainase menjangkau kurang dari separuh kawasan." : "";
    return t + note;
  };
  const setToggleIcon = () => {
    tMain.innerHTML = `<svg class="ic"><use href="#i-${tour.playing ? "pause" : "play"}"/></svg>`;
    tMain.setAttribute("aria-label", tour.playing ? "Jeda" : "Lanjutkan");
  };
  const runBar = () => {
    tour.tween?.kill();
    tBar.style.transform = "scaleX(0)";
    if (!tour.playing) return;
    if (!window.gsap) { tour.tween = { kill() {}, _t: setTimeout(() => tourGo(tour.i + 1), DWELL * 1000) }; return; }
    tour.tween = gsap.to(tBar, { scaleX: 1, duration: DWELL, ease: "none", onComplete: () => tourGo(tour.i + 1) });
  };
  function tourGo(i) {
    if (!tour.on) return;
    if (i >= tour.order.length) { tourStop(true); return; }
    tour.i = Math.max(0, i);
    const f = tour.order[tour.i];
    selectRegion(f);
    tStep.textContent = `${tour.i + 1} / ${tour.order.length}`;
    tName.textContent = f.properties.Name;
    tText.textContent = tourSentence(f);
    if (window.gsap && !REDUCE) gsap.fromTo([tName, tText], { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.55, stagger: 0.08, ease: "power3.out" });
    runBar();
  }
  function tourStart() {
    tour.order = rankedAreas();
    if (!tour.order.length) return toast("Data kawasan belum tersedia.");
    tour.on = true; tour.playing = true;
    stage.classList.add("is-touring");
    tourCard.hidden = false;
    tourBtn.classList.add("is-on");
    tourBtn.querySelector("span").textContent = "Tur berjalan";
    if (window.gsap && !REDUCE) gsap.fromTo(tourCard, { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.6, ease: "power3.out" });
    setToggleIcon();
    tourGo(0);
  }
  function tourStop(finished = false) {
    if (!tour.on) return;
    tour.on = false; tour.playing = false;
    tour.tween?.kill();
    clearTimeout(tour.tween?._t);
    stage.classList.remove("is-touring");
    tourCard.hidden = true;
    tourBtn.classList.remove("is-on");
    tourBtn.querySelector("span").textContent = "Putar tur 10 perumahan";
    if (finished) toast("Tur selesai. Pilih kawasan mana pun untuk melihat rinciannya.");
  }
  function tourPause() {
    if (!tour.on || !tour.playing) return;
    tour.playing = false;
    tour.tween?.pause?.();
    clearTimeout(tour.tween?._t);
    setToggleIcon();
  }
  function tourResume() {
    tour.playing = true;
    setToggleIcon();
    if (tour.tween?.resume && window.gsap) tour.tween.resume(); else runBar();
  }
  tourBtn.addEventListener("click", () => (tour.on ? tourStop() : tourStart()));
  tourCard.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.classList.contains("tour-x")) return tourStop();
    const t = b.dataset.t;
    if (t === "toggle") tour.playing ? tourPause() : tourResume();
    if (t === "next") { tour.playing = true; setToggleIcon(); tourGo(tour.i + 1); }
    if (t === "prev") { tour.playing = true; setToggleIcon(); tourGo(tour.i - 1); }
  });
  // Menyentuh peta sendiri = menjeda tur supaya tidak merebut kendali.
  ["pointerdown", "wheel"].forEach((ev) => map.getContainer().addEventListener(ev, tourPause, { passive: true }));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && tour.on) tourStop(); });
  $("#playBuffer")?.addEventListener("click", () => {
    if (!selectedName) return toast("Pilih satu perumahan dulu, lalu jangkauannya diperagakan.");
    playBufferPulse(map, regionByName(selectedName), { delay: 0.1, hold: 3 });
  });
  const keyMap = {
    regions: "regions",
    trees: "trees",
    drains: "drains",
    trash: "trash",
    drainBuffer: "drainBuffer",
    trashBuffer: "trashBuffer",
    priority: "priority",
    roads: "roads",
  };
  $$("[data-map-layer]").forEach((i) =>
    i.addEventListener("change", () => {
      const layer = layers[keyMap[i.dataset.mapLayer]];
      if (i.checked) layer.addTo(map);
      else map.removeLayer(layer);
    }),
  );
  $("#resetMapLayers").addEventListener("click", () => {
    $$("[data-map-layer]").forEach((i) => {
      i.checked = ["regions", "trees", "drains", "trash"].includes(
        i.dataset.mapLayer,
      );
      i.dispatchEvent(new Event("change"));
    });
  });
  $("#baseSatellite").addEventListener("click", () => {
    map.removeLayer(street);
    sat.addTo(map);
    $("#baseSatellite").classList.add("active");
    $("#baseStreet").classList.remove("active");
    isStreet = false;
    refreshStyles();
  });
  $("#baseStreet").addEventListener("click", () => {
    map.removeLayer(sat);
    street.addTo(map);
    $("#baseStreet").classList.add("active");
    $("#baseSatellite").classList.remove("active");
    isStreet = true;
    refreshStyles();
  });
  $("#fitAll").addEventListener("click", () => {
    if (allBounds.isValid()) map.flyToBounds(allBounds, { paddingTopLeft: [28, 28], paddingBottomRight: [panelOpenForFit() ? 410 : 28, 28], maxZoom: 15, duration: 0.9 });
    else toast("Batas kawasan belum tersedia pada data.");
  });
  function panelOpenForFit() { return contextPanel.classList.contains("is-open"); }
  $("#mapZoomIn").addEventListener("click", () => map.zoomIn());
  $("#mapZoomOut").addEventListener("click", () => map.zoomOut());
  $("#mapLocate").addEventListener("click", () => {
    if (selectedName) {
      const f = regionByName(selectedName);
      if (f) map.fitBounds(L.geoJSON(f).getBounds().pad(0.22));
    } else map.fitBounds(allBounds.pad(0.12));
  });
  const expand = $("#expandMap"),
    workspace = $(".map-app-shell");
  const toggleWorkspace = () => {
    workspace.classList.toggle("workspace-expanded");
    const on = workspace.classList.contains("workspace-expanded");
    expand.innerHTML = on
      ? "↙ <span>Kecilkan</span>"
      : "⛶ <span>Perbesar</span>";
    expand.setAttribute(
      "aria-label",
      on ? "Kembalikan ukuran tampilan" : "Perbesar seluruh tampilan",
    );
    document.body.classList.toggle("workspace-lock", on);
    setTimeout(() => map.invalidateSize(), 260);
  };
  expand.addEventListener("click", toggleWorkspace);
  document.addEventListener("keydown", (e) => {
    if (
      e.key === "Escape" &&
      workspace.classList.contains("workspace-expanded")
    )
      toggleWorkspace();
  });
  clearSelection();
  setTimeout(() => map.invalidateSize(), 250);
}
function analysis(region) {
  const p = region.properties,
    pts = pointsIn(region),
    c = counts(pts),
    area = turf.area(region),
    km2 = area / 1e6,
    dr = clippedBufferCoverage(DATA.drainBuffer.features, region),
    tr = clippedBufferCoverage(DATA.trashBuffer.features, region),
    nTrash = nearest(region, "Tempat Sampah"),
    nDrain = nearest(region, "Drainase"),
    nTree = nearest(region, "Pohon"),
    roads = {
      features: countRoadFeaturesInRegion(region),
      sumMeters:
        Number.isFinite(Number(p.Sum_Panjan)) && p.Sum_Panjan !== null
          ? Number(p.Sum_Panjan)
          : null,
      density:
        Number.isFinite(Number(p.Dens_Jalan)) && p.Dens_Jalan !== null
          ? Number(p.Dens_Jalan)
          : null,
    },
    zones = zoneIntersections(region),
    scoreRank = 1 + [...areas()].filter((f) =>
      f.properties.Skor_IKLP !== null &&
      f.properties.Skor_IKLP !== "" &&
      Number.isFinite(Number(f.properties.Skor_IKLP)) &&
      Number(f.properties.Skor_IKLP) > Number(p.Skor_IKLP)
    ).length;
  return {
    p,
    pts,
    c,
    area,
    km2,
    dr,
    tr,
    nTrash,
    nDrain,
    nTree,
    roads,
    zones,
    scoreRank,
    density: Object.fromEntries(
      Object.entries(c).map(([k, v]) => [k, km2 ? v / km2 : 0]),
    ),
  };
}


/* ---------- ZonaHuni animated brand intro (once per tab session) ---------- */
function initZonaHuniBrandIntro() {
  // Intro hanya untuk halaman beranda dan berjalan setiap kali beranda di-refresh.
  // Halaman peta dan halaman lain langsung tampil normal.
  if (document.body.dataset.page !== "home") return;

  const brand = document.querySelector(".site-header .brand");
  if (!brand) return;

  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const emblemSrc = new URL("../images/zonahuni-emblem.png", import.meta.url).href;

  const revealBrand = () => {
    document.documentElement.classList.remove("zonahuni-intro-active");
    brand.style.visibility = "visible";
  };

  if (reducedMotion || !window.gsap) return;

  const overlay = document.createElement("div");
  overlay.className = "zonahuni-intro";
  overlay.setAttribute("aria-label", "ZonaHuni");
  overlay.setAttribute("role", "presentation");

  const group = document.createElement("div");
  group.className = "zonahuni-intro__group";

  const emblem = document.createElement("img");
  emblem.className = "zonahuni-intro__emblem";
  emblem.src = emblemSrc;
  emblem.alt = "";

  const name = document.createElement("div");
  name.className = "zonahuni-intro__name";
  name.innerHTML = 'ZONA<span>HUNI</span>';

  group.append(emblem, name);
  overlay.append(group);
  document.body.append(overlay);
  document.documentElement.classList.add("zonahuni-intro-active");

  const gsap = window.gsap;
  let completed = false;
  const finish = () => {
    if (completed) return;
    completed = true;
    revealBrand();
    overlay.remove();
  };

  emblem.addEventListener("error", finish, { once: true });

  requestAnimationFrame(() => {
    try {
      const mark = brand.querySelector(".brand-mark");
      const wordmark = brand.querySelector(".brand-name");
      if (!mark || !wordmark) {
        finish();
        return;
      }

      const markRect = mark.getBoundingClientRect();
      const wordRect = wordmark.getBoundingClientRect();
      const brandRect = brand.getBoundingClientRect();

      const emblemFinalWidth = Math.max(28, Math.min(36, markRect.width || 34));
      const nameFinalSize = Math.max(16, Math.min(22, parseFloat(getComputedStyle(wordmark).fontSize) || 20));
      const targetCenterX = brandRect.left + brandRect.width / 2;
      const targetCenterY = brandRect.top + brandRect.height / 2;

      // Keep the intro group truly centered; xPercent/yPercent preserve its center
      // while x/y animate the center point toward the existing navbar brand.
      gsap.set(group, { xPercent: -50, yPercent: -50, x: 0, y: 0 });
      gsap.set(emblem, { opacity: 0, scale: 0.72 });
      gsap.set(name, { opacity: 0, x: 18 });

      const timeline = gsap.timeline({
        defaults: { ease: "power3.out" },
        onComplete: finish
      });

      timeline
        .to(emblem, { opacity: 1, scale: 1, duration: 0.55 })
        .to(name, { opacity: 1, x: 0, duration: 0.48 }, "-=0.12")
        .to(group, {
          x: targetCenterX - window.innerWidth / 2,
          y: targetCenterY - window.innerHeight / 2,
          duration: 1.15,
          ease: "expo.inOut"
        }, "+=0.28")
        .to(emblem, {
          width: emblemFinalWidth,
          scale: 1,
          duration: 1.15,
          ease: "expo.inOut"
        }, "<")
        .to(name, {
          fontSize: nameFinalSize,
          letterSpacing: "-0.055em",
          duration: 1.15,
          ease: "expo.inOut"
        }, "<")
        .to(group, { gap: 8, duration: 1.15, ease: "expo.inOut" }, "<")
        .to(overlay, { opacity: 0, duration: 0.22, ease: "power1.out" }, "-=0.08");
    } catch (error) {
      console.error("ZonaHuni intro:", error);
      finish();
    }
  });
}

async function init() {
  initNav();
  try {
    await load();
    const page = document.body.dataset.page;
    (({ home: initHome, map: initMapPage })[page] || (() => {}))();
    initMotion();
  } catch (e) {
    console.error(e);
    showLoadError();
    toast(
      "Data tidak dapat dimuat. Jalankan melalui Live Server dan pastikan folder data tersedia.",
    );
  }
}
initZonaHuniBrandIntro();
init();
