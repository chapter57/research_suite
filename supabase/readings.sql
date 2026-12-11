-- Research Suite: class readings and students' reading notes (the Marginalia reader).
-- Run once in Supabase (SQL Editor -> New query -> paste -> Run). Safe to run again.
-- Needs classes.sql to have been run first.
--
-- Who sees what:
--   * A class's teacher adds readings (PDFs) to the class and can remove them.
--   * Students in the class can open the class's readings.
--   * A student's highlights and notes on a class reading belong to that student,
--     who can change or delete them. The class's teacher can read them (never change
--     them). The reader tells students so.

create table if not exists public.readings (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  title text not null default '',
  -- Citation details: author, year, container, publisher, pages, url (all optional).
  source jsonb not null default '{}'::jsonb,
  file_path text,
  file_name text not null default '',
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists readings_class_idx on public.readings (class_id);

-- A highlight with the student's own words about it, or (with no quote) a free note.
-- rects: [[page, x1, y1, x2, y2], ...] in PDF points from the page's bottom-left corner.
create table if not exists public.reading_notes (
  id uuid primary key,
  reading_id uuid not null references public.readings (id) on delete cascade,
  class_id uuid not null references public.classes (id) on delete cascade,
  student uuid not null default auth.uid() references auth.users (id) on delete cascade,
  page integer,
  rects jsonb not null default '[]'::jsonb,
  quote text not null default '',
  gist text not null default '',
  response text not null default '',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists reading_notes_reading_idx on public.reading_notes (reading_id, student);
create index if not exists reading_notes_class_idx on public.reading_notes (class_id, student);

-- A note's class is always its reading's class.
create or replace function public.reading_notes_class() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select r.class_id into new.class_id from public.readings r where r.id = new.reading_id;
  if new.class_id is null then
    raise exception 'That reading is no longer in the class.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists reading_notes_class on public.reading_notes;
create trigger reading_notes_class before insert or update on public.reading_notes
  for each row execute function public.reading_notes_class();

-- ---------- Access ----------
alter table public.readings enable row level security;
alter table public.reading_notes enable row level security;
grant select, insert, update, delete on public.readings, public.reading_notes to authenticated;
revoke all on public.readings, public.reading_notes from anon;

drop policy if exists "see class readings" on public.readings;
create policy "see class readings" on public.readings
  for select to authenticated using (public.teaches(class_id) or public.enrolled_in(class_id));
drop policy if exists "teachers add readings" on public.readings;
create policy "teachers add readings" on public.readings
  for insert to authenticated with check (public.teaches(class_id));
drop policy if exists "teachers edit readings" on public.readings;
create policy "teachers edit readings" on public.readings
  for update to authenticated using (public.teaches(class_id)) with check (public.teaches(class_id));
drop policy if exists "teachers remove readings" on public.readings;
create policy "teachers remove readings" on public.readings
  for delete to authenticated using (public.teaches(class_id));

drop policy if exists "see reading notes" on public.reading_notes;
create policy "see reading notes" on public.reading_notes
  for select to authenticated using (student = (select auth.uid()) or public.teaches(class_id));
drop policy if exists "write own reading notes" on public.reading_notes;
create policy "write own reading notes" on public.reading_notes
  for insert to authenticated
  with check (student = (select auth.uid()) and public.enrolled_in(class_id));
drop policy if exists "change own reading notes" on public.reading_notes;
create policy "change own reading notes" on public.reading_notes
  for update to authenticated
  using (student = (select auth.uid()))
  with check (student = (select auth.uid()) and public.enrolled_in(class_id));
drop policy if exists "delete own reading notes" on public.reading_notes;
create policy "delete own reading notes" on public.reading_notes
  for delete to authenticated using (student = (select auth.uid()));

-- ---------- The PDFs: a private bucket, one folder per class ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('readings', 'readings', false, 52428800, array['application/pdf'])
on conflict (id) do nothing;

create or replace function public.can_open_class_folder(folder text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.classes c
    where c.id::text = folder
      and (c.teacher = auth.uid() or exists (select 1 from public.enrollments e where e.class_id = c.id and e.student = auth.uid()))
  );
$$;

create or replace function public.teaches_folder(folder text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.classes c where c.id::text = folder and c.teacher = auth.uid());
$$;

drop policy if exists "open class readings" on storage.objects;
create policy "open class readings" on storage.objects
  for select to authenticated
  using (bucket_id = 'readings' and public.can_open_class_folder((storage.foldername(name))[1]));
drop policy if exists "teachers upload readings" on storage.objects;
create policy "teachers upload readings" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'readings' and public.teaches_folder((storage.foldername(name))[1]));
drop policy if exists "teachers remove reading files" on storage.objects;
create policy "teachers remove reading files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'readings' and public.teaches_folder((storage.foldername(name))[1]));
