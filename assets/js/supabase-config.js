/**
 * Konfigurasi publik Supabase ZonaHuni.
 * Publishable Key aman digunakan di frontend selama RLS dan Storage policies diterapkan.
 * Jangan pernah memasukkan Secret Key atau Service Role Key ke file frontend.
 */
export const SUPABASE_URL = "https://cenzurhqphvfovhhbrqg.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_hjxH1Fc-yDGcy7eh_oFVnQ_OzPKoAjh";
export const SUPABASE_PHOTO_BUCKET = "zonahuni-photos";
export const SUPABASE_DATA_BUCKET = "zonahuni-data";
// Tetap false sampai keenam GeoJSON di Storage diunggah dan diverifikasi.
export const USE_SUPABASE_GEOJSON = true;
