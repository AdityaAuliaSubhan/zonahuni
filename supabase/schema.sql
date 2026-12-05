-- ZonaHuni: schema awal dokumentasi foto dan dashboard admin.
-- Jalankan melalui Supabase SQL Editor pada project yang benar.
-- Jangan pernah menaruh Service Role Key di frontend.

create extension if not exists pgcrypto;

create table if not exists public.admin_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  role text not null default 'admin' check (role = 'admin'),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now()
);

create table if not exists public.photos (
  id uuid primary key default gen_random_uuid(),
  object_type text not null check (object_type in ('facility', 'road')),
  object_id text not null check (object_id ~ '^[0-9]+$'),
  storage_path text not null unique,
  caption text,
  uploaded_by uuid not null references public.admin_profiles(id),
  updated_by uuid not null references public.admin_profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint photos_one_active_photo_per_object unique (object_type, object_id)
);

create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid references public.admin_profiles(id) on delete set null,
  actor_name text not null default 'Admin',
  activity_type text not null check (activity_type in ('upload', 'replace', 'delete')),
  object_type text not null check (object_type in ('facility', 'road')),
  object_id text not null,
  activity_details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists photos_object_idx on public.photos (object_type, object_id);
create index if not exists activity_logs_created_idx on public.activity_logs (created_at desc);
create index if not exists activity_logs_object_idx on public.activity_logs (object_type, object_id);

create or replace function public.is_active_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admin_profiles p
    where p.id = auth.uid() and p.role = 'admin' and p.status = 'active'
  );
$$;

revoke all on function public.is_active_admin() from public;
grant execute on function public.is_active_admin() to authenticated;

create or replace function public.set_photo_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.prevent_photo_identity_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.object_type is distinct from old.object_type
     or new.object_id is distinct from old.object_id
     or new.uploaded_by is distinct from old.uploaded_by then
    raise exception 'Identitas objek dan pengunggah awal tidak dapat diubah';
  end if;
  return new;
end;
$$;

drop trigger if exists photos_identity_immutable on public.photos;
create trigger photos_identity_immutable
before update on public.photos
for each row execute function public.prevent_photo_identity_change();

drop trigger if exists photos_set_updated_at on public.photos;
create trigger photos_set_updated_at
before update on public.photos
for each row execute function public.set_photo_updated_at();

create or replace function public.log_photo_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid := auth.uid();
  v_actor_name text := 'Admin';
begin
  select coalesce(p.display_name, 'Admin') into v_actor_name
  from public.admin_profiles p where p.id = v_admin_id;

  if tg_op = 'INSERT' then
    insert into public.activity_logs (admin_id, actor_name, activity_type, object_type, object_id, activity_details)
    values (v_admin_id, v_actor_name, 'upload', new.object_type, new.object_id,
      jsonb_build_object('storage_path', new.storage_path, 'caption', new.caption));
    return new;
  elsif tg_op = 'UPDATE' then
    if old.storage_path is distinct from new.storage_path then
      insert into public.activity_logs (admin_id, actor_name, activity_type, object_type, object_id, activity_details)
      values (v_admin_id, v_actor_name, 'replace', new.object_type, new.object_id,
        jsonb_build_object('old_storage_path', old.storage_path, 'new_storage_path', new.storage_path, 'caption', new.caption));
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    insert into public.activity_logs (admin_id, actor_name, activity_type, object_type, object_id, activity_details)
    values (v_admin_id, v_actor_name, 'delete', old.object_type, old.object_id,
      jsonb_build_object('deleted_storage_path', old.storage_path, 'caption', old.caption));
    return old;
  end if;
  return null;
end;
$$;

drop trigger if exists photos_activity_log on public.photos;
create trigger photos_activity_log
after insert or update or delete on public.photos
for each row execute function public.log_photo_activity();

alter table public.admin_profiles enable row level security;
alter table public.photos enable row level security;
alter table public.activity_logs enable row level security;

revoke all on public.admin_profiles from anon, authenticated;
revoke all on public.photos from anon, authenticated;
revoke all on public.activity_logs from anon, authenticated;
grant select on public.admin_profiles to authenticated;
grant select on public.photos to anon, authenticated;
grant insert, update, delete on public.photos to authenticated;
grant select on public.activity_logs to authenticated;

drop policy if exists "admin profile read self" on public.admin_profiles;
create policy "admin profile read self" on public.admin_profiles
for select to authenticated using (id = auth.uid());

-- Foto dapat dibaca publik; mutasi hanya admin aktif.
drop policy if exists "photos public read" on public.photos;
create policy "photos public read" on public.photos
for select to anon, authenticated using (true);

drop policy if exists "photos admin insert" on public.photos;
create policy "photos admin insert" on public.photos
for insert to authenticated
with check (public.is_active_admin() and uploaded_by = auth.uid() and updated_by = auth.uid());

drop policy if exists "photos admin update" on public.photos;
create policy "photos admin update" on public.photos
for update to authenticated
using (public.is_active_admin())
with check (public.is_active_admin() and updated_by = auth.uid());

drop policy if exists "photos admin delete" on public.photos;
create policy "photos admin delete" on public.photos
for delete to authenticated using (public.is_active_admin());

-- Activity log hanya dapat dibaca admin aktif. Penulisan dilakukan oleh trigger.
drop policy if exists "activity logs admin read" on public.activity_logs;
create policy "activity logs admin read" on public.activity_logs
for select to authenticated using (public.is_active_admin());

-- Bucket publik: download foto dan GeoJSON. Tidak ada policy mutasi untuk bucket data.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('zonahuni-photos', 'zonahuni-photos', true, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

insert into storage.buckets (id, name, public)
values ('zonahuni-data', 'zonahuni-data', true)
on conflict (id) do update set public = excluded.public;

drop policy if exists "public read zonahuni photos" on storage.objects;
create policy "public read zonahuni photos" on storage.objects
for select to anon, authenticated using (bucket_id = 'zonahuni-photos');

drop policy if exists "public read zonahuni data" on storage.objects;
create policy "public read zonahuni data" on storage.objects
for select to anon, authenticated using (bucket_id = 'zonahuni-data');

drop policy if exists "active admin upload zonahuni photos" on storage.objects;
create policy "active admin upload zonahuni photos" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'zonahuni-photos'
  and public.is_active_admin()
  and split_part(name, '/', 1) in ('facility', 'road')
  and split_part(name, '/', 2) ~ '^[0-9]+$'
);

drop policy if exists "active admin update zonahuni photos" on storage.objects;
create policy "active admin update zonahuni photos" on storage.objects
for update to authenticated
using (bucket_id = 'zonahuni-photos' and public.is_active_admin())
with check (
  bucket_id = 'zonahuni-photos'
  and public.is_active_admin()
  and split_part(name, '/', 1) in ('facility', 'road')
  and split_part(name, '/', 2) ~ '^[0-9]+$'
);

drop policy if exists "active admin delete zonahuni photos" on storage.objects;
create policy "active admin delete zonahuni photos" on storage.objects
for delete to authenticated using (bucket_id = 'zonahuni-photos' and public.is_active_admin());

-- Pembuatan akun awal dilakukan melalui Authentication > Users.
-- Setelah user dibuat, jalankan INSERT berikut dengan UUID dan nama admin yang benar:
-- insert into public.admin_profiles (id, display_name, role, status)
-- values ('AUTH_USER_UUID', 'Nama Admin', 'admin', 'active');
