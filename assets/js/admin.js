import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  SUPABASE_PHOTO_BUCKET,
  SUPABASE_DATA_BUCKET,
} from "./supabase-config.js";

const $ = (selector) => document.querySelector(selector);
const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const FILES = {
  points: "Titik_Fasilitas.json",
  roads: "Jaringan_Jalan.json",
  score: "Skoring_Kelayakan_Lingkungan.json",
};
const state = {
  supabase: null,
  session: null,
  data: { points: null, roads: null, score: null },
  objects: [],
  photos: [],
  logs: [],
  editing: null,
  map: null,
  mapLayer: null,
  selectedObject: null,
  mapInitialFitDone: false,
};
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const fmtDate = (value) => value ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
const composite = (type, id) => `${type}:${String(id)}`;
const objectLabel = (obj) => obj?.name || `${obj?.type === "facility" ? "Fasilitas" : obj?.type === "road" ? "Jalan" : "Kawasan"} FID ${obj?.id}`;
const publicUrl = (path) => state.supabase.storage.from(SUPABASE_PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;

function toast(message) {
  const el = $("#adminToast");
  el.textContent = message;
  el.classList.add("show");
  window.setTimeout(() => el.classList.remove("show"), 3200);
}
function showMessage(target, message, isError = true) {
  const el = $(target);
  el.textContent = message;
  el.style.color = isError ? "#b94b3d" : "#39734e";
}
function showConfigError() {
  $("#authScreen").classList.remove("is-hidden");
  $("#loginForm").classList.add("is-hidden");
  $("#configMessage").textContent = "Konfigurasi Supabase belum diisi. Isi SUPABASE_URL dan SUPABASE_ANON_KEY pada assets/js/supabase-config.js. Jangan gunakan Service Role Key.";
}

async function init() {
  $("#todayLabel").textContent = new Intl.DateTimeFormat("id-ID", { dateStyle: "full" }).format(new Date());
  if (!SUPABASE_URL.trim() || !SUPABASE_ANON_KEY.trim()) return showConfigError();
  state.supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  const { data: { session } } = await state.supabase.auth.getSession();
  if (session) await enterDashboard(session);
  state.supabase.auth.onAuthStateChange((_event, sessionNow) => {
    if (!sessionNow) {
      state.session = null;
      $("#dashboardScreen").classList.add("is-hidden");
      $("#authScreen").classList.remove("is-hidden");
    }
  });
}

async function isActiveAdmin(userId) {
  const { data, error } = await state.supabase.from("admin_profiles").select("id,display_name,role,status").eq("id", userId).maybeSingle();
  if (error) throw error;
  if (!data || data.status !== "active" || data.role !== "admin") return null;
  return data;
}

async function enterDashboard(session) {
  try {
    const profile = await isActiveAdmin(session.user.id);
    if (!profile) {
      await state.supabase.auth.signOut();
      showMessage("#loginMessage", "Akun ini belum terdaftar sebagai admin aktif. Hubungi pengelola proyek.");
      return;
    }
    state.session = session;
    $("#authScreen").classList.add("is-hidden");
    $("#dashboardScreen").classList.remove("is-hidden");
    const displayName = profile.display_name || session.user.email || "Admin";
    $("#adminName").textContent = displayName;
    $("#avatarInitial").textContent = displayName.trim().charAt(0).toUpperCase();
    await loadSpatialData();
    try {
      await refreshAll();
    } catch (error) {
      $("#dataWarning").textContent = `Koneksi autentikasi berhasil, tetapi tabel metadata belum siap: ${error.message}`;
      $("#dataWarning").classList.remove("is-hidden");
    }
  } catch (error) {
    showMessage("#loginMessage", `Gagal memverifikasi akun: ${error.message}`);
  }
}

async function loadSpatialData() {
  const loadFile = async (filename) => {
    const url = `${SUPABASE_URL.replace(/\/$/, "")}/storage/v1/object/public/${SUPABASE_DATA_BUCKET}/${encodeURIComponent(filename)}`;
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Tidak dapat membaca ${filename} dari Storage (${response.status}). Pastikan bucket dan file sudah tersedia.`);
    return response.json();
  };
  let entries;
  try {
    entries = await Promise.all(Object.entries(FILES).map(async ([key, filename]) => [key, await loadFile(filename)]));
    $("#dataWarning").classList.add("is-hidden");
  } catch (remoteError) {
    entries = await Promise.all(Object.entries(FILES).map(async ([key, filename]) => {
      const response = await fetch(`data/${filename}`);
      if (!response.ok) throw remoteError;
      return [key, await response.json()];
    }));
    $("#dataWarning").textContent = `GeoJSON Storage belum siap; daftar objek sementara dibaca dari folder data lokal. ${remoteError.message}`;
    $("#dataWarning").classList.remove("is-hidden");
  }
  state.data = Object.fromEntries(entries);
  const facilities = state.data.points.features.map((feature) => ({ type: "facility", id: feature.properties.FID, name: feature.properties.Name || "Fasilitas", area: "—", geometry: feature.geometry, feature }));
  const roads = state.data.roads.features.map((feature) => ({ type: "road", id: feature.properties.FID, name: feature.properties.Name || "Jalan", area: "—", geometry: feature.geometry, feature }));
  const polygons = state.data.score.features.map((feature) => ({ type: "polygon", id: feature.properties.FID, name: String(feature.properties.Name || `Polygon ${feature.properties.FID}`).trim(), area: feature.properties.Name || "—", geometry: feature.geometry, feature }));
  const turf = await import("https://cdn.jsdelivr.net/npm/@turf/turf@7/+esm");
  for (const item of facilities) {
    const region = polygons.find((polygon) => turf.booleanPointInPolygon(item.feature, polygon.feature));
    item.area = region?.name || "Di luar polygon";
  }
  for (const item of roads) {
    const regions = polygons.filter((polygon) => turf.booleanIntersects(item.feature, polygon.feature)).map((polygon) => polygon.name);
    item.area = regions.length ? regions.join(", ") : "Di luar polygon";
  }
  state.objects = [...facilities, ...roads, ...polygons];
  $("#dataWarning").classList.add("is-hidden");
  populateRegionSelect();
}

async function refreshAll() {
  try {
    const [photosResult, logsResult] = await Promise.all([
      state.supabase.from("photos").select("id,object_type,object_id,storage_path,caption,uploaded_by,updated_by,created_at,updated_at").order("updated_at", { ascending: false }),
      state.supabase.from("activity_logs").select("id,admin_id,actor_name,activity_type,object_type,object_id,activity_details,created_at").order("created_at", { ascending: false }).limit(100),
    ]);
    if (photosResult.error) throw photosResult.error;
    if (logsResult.error) throw logsResult.error;
    state.photos = photosResult.data || [];
    state.logs = logsResult.data || [];
    renderOverview();
    renderPhotoMap();
    renderSpatialTable();
    renderActivity();
    renderGallery();
  } catch (error) {
    $("#dataWarning").textContent = `Data belum dapat dimuat: ${error.message}. Pastikan SQL schema, RLS, Storage Policy, dan enam file GeoJSON sudah diterapkan.`;
    $("#dataWarning").classList.remove("is-hidden");
    throw error;
  }
}

function renderOverview() {
  const facilities = state.objects.filter((item) => item.type === "facility");
  const roads = state.objects.filter((item) => item.type === "road");
  const facilityPhotos = state.photos.filter((photo) => photo.object_type === "facility").length;
  const roadPhotos = state.photos.filter((photo) => photo.object_type === "road").length;
  const total = facilities.length + roads.length;
  const missing = Math.max(0, total - state.photos.length);
  const percentage = total ? Math.min(100, state.photos.length / total * 100) : 0;
  $("#statFacilities").textContent = facilities.length;
  $("#statRoads").textContent = roads.length;
  $("#statPhotos").textContent = state.photos.length;
  $("#statMissing").textContent = missing;
  $("#photoProgress").style.width = `${percentage}%`;
  $("#photoProgressLabel").textContent = `${percentage.toFixed(1).replace(".", ",")}% terdokumentasi`;
  $("#photoProgressCount").textContent = `${state.photos.length} dari ${total} objek`;
  $("#facilityPhotoCount").textContent = facilityPhotos;
  $("#roadPhotoCount").textContent = roadPhotos;
  $("#recentActivity").innerHTML = state.logs.slice(0, 5).map((log) => `<div class="activity-row"><i class="activity-dot"></i><div><b>${escapeHtml(activityLabel(log.activity_type))}</b> · ${escapeHtml(log.object_type)}:${escapeHtml(log.object_id)}<small>${escapeHtml(log.actor_name || "Admin")} · ${escapeHtml(fmtDate(log.created_at))}</small></div></div>`).join("") || `<p class="empty-state">Belum ada aktivitas.</p>`;
}
function activityLabel(type) { return ({ upload: "Mengunggah foto", replace: "Mengganti foto", delete: "Menghapus foto" })[type] || type; }
function populateRegionSelect() {
  const options = state.data.score.features.map((feature) => {
    const name = String(feature.properties.Name || `Kawasan ${feature.properties.FID}`).trim();
    return `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`;
  }).join("");
  $("#galleryRegion").innerHTML = `<option value="">Pilih polygon kawasan</option>` + state.data.score.features.map((feature) => `<option value="${escapeHtml(feature.properties.FID)}">${escapeHtml(String(feature.properties.Name || "").trim())}</option>`).join("");
  $("#photoRegion").innerHTML = `<option value="all">Semua kawasan</option>${options}`;
}
function photoFor(item) { return state.photos.find((photo) => photo.object_type === item.type && String(photo.object_id) === String(item.id)); }
function filteredPhotoObjects() {
  const query = $("#photoSearch").value.trim().toLowerCase();
  const type = $("#photoType").value;
  const status = $("#photoStatus").value;
  const region = $("#photoRegion").value;
  return state.objects.filter((item) => item.type === "facility" || item.type === "road").filter((item) => {
    const photo = photoFor(item);
    const text = `${item.id} ${item.name} ${item.area} ${item.type}`.toLowerCase();
    return (!query || text.includes(query)) && (type === "all" || type === item.type) && (status === "all" || (status === "documented" ? !!photo : !photo)) && (region === "all" || item.area.split(", ").includes(region));
  });
}
function facilityCategory(item) {
  const name = String(item.name || "").trim().toLowerCase();
  if (name === "pohon") return { key: "tree", label: "Pohon", icon: '<path d="M12 3 7.8 8h2.1L6.8 12h3l-2.1 3h8.6l-2.1-3h3l-3.1-4h2.1L12 3Z"/><path d="M12 15v5m-3 0h6"/>' };
  if (name === "drainase") return { key: "drain", label: "Drainase", icon: '<path d="M3 8c2.2-2 3.8-2 6 0s3.8 2 6 0 3.8-2 6 0M3 13c2.2-2 3.8-2 6 0s3.8 2 6 0 3.8-2 6 0M3 18c2.2-2 3.8-2 6 0s3.8 2 6 0 3.8-2 6 0"/>' };
  if (name === "tempat sampah") return { key: "trash", label: "Tempat sampah", icon: '<path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 10v7m4-7v7"/>' };
  return { key: "other", label: item.name || "Fasilitas", icon: '<circle cx="12" cy="12" r="6"/><path d="M12 9v6m-3-3h6"/>' };
}
function markerIcon(item, selected = false) {
  const documented = !!photoFor(item);
  const status = documented ? "documented" : "missing";
  if (item.type === "road") {
    return L.divIcon({
      className: "zh-leaflet-icon",
      html: `<span class="zh-road-marker ${status}${selected ? " selected" : ""}" role="img" aria-label="Ruas jalan, ${documented ? "sudah ada foto" : "belum ada foto"}"><i></i></span>`,
      iconSize: [30, 18], iconAnchor: [15, 9],
    });
  }
  const category = facilityCategory(item);
  return L.divIcon({
    className: "zh-leaflet-icon",
    html: `<span class="zh-category-marker ${category.key} ${status}${selected ? " selected" : ""}" title="${escapeHtml(category.label)}" role="img" aria-label="${escapeHtml(category.label)}, ${documented ? "sudah ada foto" : "belum ada foto"}"><svg viewBox="0 0 24 24" aria-hidden="true">${category.icon}</svg><i class="zh-marker-status" aria-hidden="true"></i></span>`,
    iconSize: [32, 36], iconAnchor: [16, 18],
  });
}
function ensurePhotoMap() {
  if (state.map) return;
  state.map = L.map("photoAdminMap", {
    zoomControl: true,
    preferCanvas: true,
    maxZoom: 19,
    minZoom: 3,
  });
  L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
    minZoom: 3,
    maxNativeZoom: 19,
    maxZoom: 19,
    attribution: "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics",
    errorTileUrl: "",
    updateWhenIdle: true,
    keepBuffer: 3,
  }).addTo(state.map);
  state.mapLayer = L.layerGroup().addTo(state.map);
}
function photoObjectBounds(items) {
  const bounds = L.latLngBounds([]);
  items.forEach((item) => {
    if (item.type === "facility" && item.geometry?.type === "Point") {
      const [lng, lat] = item.geometry.coordinates || [];
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) bounds.extend([lat, lng]);
    } else if (item.type === "road" && item.feature) {
      try {
        const layer = L.geoJSON(item.feature);
        const roadBounds = layer.getBounds();
        if (roadBounds.isValid()) bounds.extend(roadBounds);
      } catch (error) {
        console.warn("[ZonaHuni Admin] Geometri jalan tidak dapat dibaca:", item.id, error);
      }
    }
  });
  return bounds;
}
function fitPhotoMapToObjects(items, { initial = false } = {}) {
  if (!state.map || !items.length) return;
  const bounds = photoObjectBounds(items);
  if (!bounds.isValid()) return;
  state.map.fitBounds(bounds, {
    paddingTopLeft: [42, 42],
    paddingBottomRight: [42, 42],
    maxZoom: 15,
    animate: !initial,
    duration: 0.7,
  });
  if (initial) state.mapInitialFitDone = true;
}
function renderPhotoMap() {
  if (!state.data.points || !window.L) return;
  const photoView = $("#view-photos");
  if (!photoView?.classList.contains("active")) return;
  ensurePhotoMap();
  const objects = filteredPhotoObjects();
  state.mapLayer.clearLayers();

  objects.forEach((item) => {
    const photo = photoFor(item);
    const selected = state.selectedObject && composite(state.selectedObject.type, state.selectedObject.id) === composite(item.type, item.id);
    if (item.type === "facility" && item.geometry?.type === "Point") {
      const [lng, lat] = item.geometry.coordinates || [];
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
      const category = facilityCategory(item);
      const marker = L.marker([lat, lng], { icon: markerIcon(item, selected), riseOnHover: true, keyboard: true });
      marker.bindTooltip(`${escapeHtml(category.label)} · ${photo ? "Sudah ada foto" : "Belum ada foto"}`);
      marker.on("click", () => selectPhotoObject(item));
      marker.addTo(state.mapLayer);
    } else if (item.type === "road") {
      const style = {
        color: photo ? "#229b69" : "#e99a38",
        weight: selected ? 8 : 5,
        opacity: 0.95,
        lineCap: "round",
        lineJoin: "round",
      };
      const layer = L.geoJSON(item.feature, { style });
      layer.bindTooltip(`${escapeHtml(item.name)} · ${photo ? "Sudah ada foto" : "Belum ada foto"}`);
      layer.on("click", () => selectPhotoObject(item, layer.getBounds()));
      layer.addTo(state.mapLayer);
    }
  });

  const all = state.objects.filter((item) => item.type === "facility" || item.type === "road");
  const documented = all.filter((item) => !!photoFor(item)).length;
  $("#mapPhotoCount").textContent = `${objects.length} objek ditampilkan · ${documented}/${all.length} sudah difoto`;

  // Peta dibuat hanya ketika tab Dokumentasi Foto terlihat. Tunggu layout stabil,
  // lalu hitung ulang ukuran dan fit seluruh objek pada pembukaan pertama.
  window.requestAnimationFrame(() => {
    state.map.invalidateSize({ pan: false });
    if (!state.mapInitialFitDone) fitPhotoMapToObjects(all, { initial: true });
    const query = $("#photoSearch").value.trim();
    if (query && objects.length === 1) focusPhotoObject(objects[0]);
  });

  if (state.selectedObject && !objects.some((item) => composite(item.type, item.id) === composite(state.selectedObject.type, state.selectedObject.id))) {
    state.selectedObject = null;
    renderPhotoDetail();
  } else if (state.selectedObject) renderPhotoDetail();
}
function focusPhotoObject(item, roadBounds = null) {
  if (!state.map || !item) return;
  if (item.type === "facility" && item.geometry?.type === "Point") {
    const [lng, lat] = item.geometry.coordinates;
    if (Number.isFinite(lat) && Number.isFinite(lng)) state.map.flyTo([lat, lng], 17, { animate: true, duration: 0.75 });
  } else if (item.type === "road") {
    const bounds = roadBounds?.isValid?.() ? roadBounds : photoObjectBounds([item]);
    if (bounds.isValid()) state.map.flyToBounds(bounds, { padding: [48, 48], maxZoom: 17, duration: 0.85 });
  }
}
function selectPhotoObject(item, roadBounds = null) {
  state.selectedObject = item;
  renderPhotoMap();
  renderPhotoDetail();
  focusPhotoObject(item, roadBounds);
}
function renderPhotoDetail() {
  const item = state.selectedObject;
  const panel = $("#photoDetailPanel");
  if (!item) {
    panel.innerHTML = `<div class="photo-detail-empty"><span class="detail-pin">⌖</span><h3>Pilih objek pada peta</h3><p>Informasi objek dan formulir dokumentasi akan tampil di sini.</p></div>`;
    return;
  }
  const photo = photoFor(item);
  const kind = item.type === "facility" ? "Fasilitas" : "Jaringan jalan";
  panel.innerHTML = `<div class="detail-head"><span class="eyebrow">OBJEK TERPILIH</span><span class="type-pill">${kind}</span></div>
    <h3>${escapeHtml(objectLabel(item))}</h3><p class="detail-id">${escapeHtml(composite(item.type, item.id))}</p>
    <div class="detail-meta"><span>Kawasan</span><b>${escapeHtml(item.area)}</b><span>Status dokumentasi</span><b class="${photo ? "text-success" : "text-warning"}">${photo ? "Sudah ada foto" : "Belum ada foto"}</b></div>
    ${photo ? `<div class="current-photo"><img src="${escapeHtml(publicUrl(photo.storage_path))}" alt="${escapeHtml(objectLabel(item))}"/><small>Diperbarui ${escapeHtml(fmtDate(photo.updated_at))}</small></div>` : `<div class="photo-placeholder"><span>▧</span><b>Belum ada dokumentasi</b><small>Unggah foto kondisi objek ini.</small></div>`}
    <form id="mapPhotoForm" class="map-photo-form"><label for="mapPhotoFile">${photo ? "Ganti foto" : "Pilih foto"}</label><input id="mapPhotoFile" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" required/><small>JPG, PNG, WebP · Maksimal 10 MB</small><p class="form-message" id="mapPhotoMessage" role="status"></p><button class="button primary" id="mapPhotoSave" type="submit">${photo ? "Simpan foto pengganti" : "Unggah foto"}</button>${photo ? `<button class="small-action danger detail-delete" type="button" data-map-delete="${escapeHtml(photo.id)}">Hapus dokumentasi</button>` : ""}</form>`;
  $("#mapPhotoForm").addEventListener("submit", saveSelectedPhoto);
  const deleteButton = panel.querySelector("[data-map-delete]");
  if (deleteButton) deleteButton.addEventListener("click", () => deletePhoto(deleteButton.dataset.mapDelete));
}
async function saveSelectedPhoto(event) {
  event.preventDefault();
  const item = state.selectedObject;
  if (!item) return;
  const file = $("#mapPhotoFile").files[0];
  if (!file) return showMessage("#mapPhotoMessage", "Pilih file foto terlebih dahulu.");
  if (file.size > MAX_BYTES) return showMessage("#mapPhotoMessage", "Ukuran foto melebihi batas 10 MB.");
  if (!ALLOWED_TYPES.has(file.type)) return showMessage("#mapPhotoMessage", "Format tidak didukung. Gunakan JPG, JPEG, PNG, atau WebP.");
  const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" })[file.type];
  const path = `${item.type}/${item.id}/${crypto.randomUUID()}.${ext}`;
  const button = $("#mapPhotoSave"); button.disabled = true; button.textContent = "Mengunggah...";
  try {
    const previous = photoFor(item);
    const { error: uploadError } = await state.supabase.storage.from(SUPABASE_PHOTO_BUCKET).upload(path, file, { contentType: file.type, upsert: false, cacheControl: "3600" });
    if (uploadError) throw uploadError;
    const payload = { object_type: item.type, object_id: String(item.id), storage_path: path, updated_by: state.session.user.id };
    const mutation = previous
      ? await state.supabase.from("photos").update(payload).eq("id", previous.id).select("id").single()
      : await state.supabase.from("photos").insert({ ...payload, uploaded_by: state.session.user.id }).select("id").single();
    if (mutation.error) { await state.supabase.storage.from(SUPABASE_PHOTO_BUCKET).remove([path]); throw mutation.error; }
    if (previous?.storage_path) {
      const { error } = await state.supabase.storage.from(SUPABASE_PHOTO_BUCKET).remove([previous.storage_path]);
      if (error) toast("Foto baru aktif, tetapi file lama perlu dibersihkan manual oleh developer.");
    }
    toast(previous ? "Foto berhasil diganti." : "Foto berhasil diunggah.");
    await refreshAll();
  } catch (error) {
    showMessage("#mapPhotoMessage", `Gagal menyimpan foto: ${error.message}`);
    button.disabled = false; button.textContent = previousText(item);
  }
}
function previousText(item) { return photoFor(item) ? "Simpan foto pengganti" : "Unggah foto"; }
function renderSpatialTable() {
  const query = $("#spatialSearch").value.trim().toLowerCase();
  const type = $("#spatialType").value;
  const rows = state.objects.filter((item) => {
    const text = `${item.id} ${item.name} ${item.area} ${item.type}`.toLowerCase();
    return (!query || text.includes(query)) && (type === "all" || type === item.type);
  });
  $("#spatialTableBody").innerHTML = rows.map((item) => {
    const photo = photoFor(item);
    return `<tr><td><b>${escapeHtml(composite(item.type, item.id))}</b></td><td>${escapeHtml(item.name)}<small class="muted"> · ${escapeHtml(item.area)}</small></td><td>${escapeHtml(item.geometry.type)}</td><td>${item.type === "facility" ? "Titik_Fasilitas" : item.type === "road" ? "Jaringan_Jalan" : "Skoring_Kelayakan_Lingkungan"}</td><td><span class="status-pill ${photo ? "" : "missing"}">${photo ? "Ada foto" : item.type === "polygon" ? "Tidak berlaku" : "Belum ada foto"}</span></td></tr>`;
  }).join("") || `<tr><td colspan="5" class="empty-state">Tidak ada objek.</td></tr>`;
}
function renderActivity() {
  const query = $("#activitySearch").value.trim().toLowerCase();
  const type = $("#activityType").value;
  const rows = state.logs.filter((log) => (!query || `${log.actor_name} ${log.object_id} ${log.object_type} ${log.activity_type}`.toLowerCase().includes(query)) && (type === "all" || type === log.activity_type));
  $("#activityTableBody").innerHTML = rows.map((log) => `<tr><td>${escapeHtml(fmtDate(log.created_at))}</td><td>${escapeHtml(log.actor_name || "Admin")}</td><td>${escapeHtml(activityLabel(log.activity_type))}</td><td><b>${escapeHtml(composite(log.object_type, log.object_id))}</b></td><td>${escapeHtml(log.activity_details?.old_storage_path ? "File dokumentasi diperbarui" : "Dokumentasi foto")}</td></tr>`).join("") || `<tr><td colspan="5" class="empty-state">Belum ada aktivitas yang cocok.</td></tr>`;
}
function renderGallery() {
  const id = $("#galleryRegion").value;
  if (!id) { $("#regionGallery").innerHTML = `<p class="empty-state">Pilih kawasan untuk menampilkan dokumentasi.</p>`; return; }
  const polygon = state.data.score.features.find((feature) => String(feature.properties.FID) === String(id));
  if (!polygon) return;
  const turfPromise = import("https://cdn.jsdelivr.net/npm/@turf/turf@7/+esm");
  turfPromise.then((turf) => {
    const matched = state.objects.filter((item) => {
      if (item.type === "facility") return turf.booleanPointInPolygon(item.feature, polygon);
      if (item.type === "road") return turf.booleanIntersects(item.feature, polygon);
      return false;
    }).map((item) => ({ item, photo: photoFor(item) })).filter((entry) => entry.photo);
    $("#regionGallery").innerHTML = matched.map(({ item, photo }) => `<article class="gallery-card"><img src="${escapeHtml(publicUrl(photo.storage_path))}" alt="${escapeHtml(objectLabel(item))}" loading="lazy"/><div class="gallery-card-body"><b>${escapeHtml(objectLabel(item))}</b><span>${escapeHtml(composite(item.type, item.id))} · ${escapeHtml(item.type === "facility" ? "Fasilitas" : "Jalan")}</span></div></article>`).join("") || `<p class="empty-state">Belum ada foto untuk objek yang berada di dalam atau beririsan dengan kawasan ini.</p>`;
  }).catch((error) => { $("#regionGallery").innerHTML = `<p class="empty-state">Gagal menghitung relasi kawasan: ${escapeHtml(error.message)}</p>`; });
}

async function deletePhoto(id) {
  const photo = state.photos.find((item) => item.id === id);
  if (!photo || !window.confirm(`Hapus dokumentasi ${photo.object_type}:${photo.object_id}? Riwayat aktivitas tetap disimpan.`)) return;
  const { error: dbError } = await state.supabase.from("photos").delete().eq("id", id);
  if (dbError) return toast(`Gagal menghapus metadata: ${dbError.message}`);
  const { error: storageError } = await state.supabase.storage.from(SUPABASE_PHOTO_BUCKET).remove([photo.storage_path]);
  if (storageError) toast("Metadata terhapus dan riwayat tercatat, tetapi file Storage perlu dibersihkan manual oleh developer.");
  else toast("Dokumentasi berhasil dihapus.");
  await refreshAll();
}
function previewPhoto(id) {
  const photo = state.photos.find((item) => item.id === id);
  if (photo) window.open(publicUrl(photo.storage_path), "_blank", "noopener,noreferrer");
}

function wireEvents() {
  $("#loginForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = $("#loginForm button[type=submit]"); button.disabled = true;
    showMessage("#loginMessage", "Memeriksa akun...", false);
    const { data, error } = await state.supabase.auth.signInWithPassword({ email: $("#loginEmail").value.trim(), password: $("#loginPassword").value });
    button.disabled = false;
    if (error) return showMessage("#loginMessage", error.message);
    await enterDashboard(data.session);
  });
  $("#logoutButton").addEventListener("click", () => state.supabase.auth.signOut());
  document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.view)));
  document.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.go)));
  ["#photoType", "#photoStatus", "#photoRegion"].forEach((selector) => $(selector).addEventListener("change", renderPhotoMap));
  $("#photoSearch").addEventListener("input", renderPhotoMap);
  $("#resetPhotoFilters").addEventListener("click", () => {
    $("#photoSearch").value = "";
    $("#photoType").value = "all";
    $("#photoStatus").value = "all";
    $("#photoRegion").value = "all";
    renderPhotoMap();
    toast("Filter peta direset.");
  });
  ["#spatialSearch", "#spatialType"].forEach((selector) => $(selector).addEventListener("input", renderSpatialTable));
  ["#activitySearch", "#activityType"].forEach((selector) => $(selector).addEventListener("input", renderActivity));
  $("#galleryRegion").addEventListener("change", renderGallery);
  $("#refreshOverview").addEventListener("click", () => refreshAll().then(() => toast("Data diperbarui.")).catch((error) => toast(error.message)));
}
function switchView(name) {
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === `view-${name}`));
  document.querySelectorAll("[data-view]").forEach((button) => button.classList.toggle("active", button.dataset.view === name));
  $("#pageTitle").textContent = ({ overview: "Dashboard", photos: "Peta Dokumentasi Foto", spatial: "Data Spasial", gallery: "Galeri Kawasan", activity: "Riwayat Aktivitas" })[name] || "Dashboard";
  if (name === "gallery") renderGallery();
  if (name === "photos") {
    window.requestAnimationFrame(() => {
      ensurePhotoMap();
      renderPhotoMap();
      window.setTimeout(() => {
        state.map.invalidateSize({ pan: false });
        if (!state.mapInitialFitDone) {
          const all = state.objects.filter((item) => item.type === "facility" || item.type === "road");
          fitPhotoMapToObjects(all, { initial: true });
        }
      }, 120);
    });
  }
}

wireEvents();
init().catch((error) => showMessage("#loginMessage", error.message));
