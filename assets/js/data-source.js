import {
  SUPABASE_URL,
  SUPABASE_DATA_BUCKET,
  USE_SUPABASE_GEOJSON,
} from "./supabase-config.js";

export const ZONAHUNI_FILES = {
  points: "Titik_Fasilitas.json",
  roads: "Jaringan_Jalan.json",
  score: "Skoring_Kelayakan_Lingkungan.json",
  drainBuffer: "Buffer_Drainase.json",
  trashBuffer: "Buffer_TongSampah.json",
  priority: "Zona_Prioritas_Fasilitas.json",
};

export async function loadZonaHuniData() {
  const source = USE_SUPABASE_GEOJSON && SUPABASE_URL.trim()
    ? "supabase"
    : "local";
  const entries = await Promise.all(
    Object.entries(ZONAHUNI_FILES).map(async ([key, filename]) => {
      const url = source === "supabase"
        ? `${SUPABASE_URL.replace(/\/$/, "")}/storage/v1/object/public/${SUPABASE_DATA_BUCKET}/${encodeURIComponent(filename)}`
        : `data/${filename}`;
      const response = await fetch(url, { cache: source === "supabase" ? "no-cache" : "default" });
      if (!response.ok) throw new Error(`Gagal memuat ${filename} (${response.status})`);
      return [key, await response.json()];
    }),
  );
  return { data: Object.fromEntries(entries), source };
}
