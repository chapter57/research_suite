-- Research Suite 1.2: outlines, teacher comments on the replay, the class dashboard, and peer review.
-- Run once in Supabase (SQL Editor -> New query -> paste -> Run). Safe to run again.
-- Needs schema.sql, classes.sql and kits.sql to have been run first.
--
-- Who sees what:
--   * Outline: the student's own outline for a project, stored with the project (owner only, like the rest
--     of the project; a teacher reviewing turned-in work can read it with the project).
--   * Replay comments: a class's teacher comments on moments in work turned in to the class. The student
--     who wrote it reads them in their own replay. Only the teacher who wrote a comment can change it.
--   * Class progress: a few numbers about each class project (words, when the student last wrote, sessions,
--     how much was pasted). Never the text. The student's app reports them; the class's teacher reads them.
--     Students are told so on the writing screen.
--   * Peer review: a student can share a copy of a draft (the text as it is then, never the recording) with
--     their class. Classmates comment on it with the same notes they use on readings. A reviewer sees their
--     own comments; the writer and the teacher see everyone's.

-- ---------- Outline ----------
alter table public.projects add column if not exists outline jsonb;

-- ---------- Replay comments ----------
create table if not exists public.replay_comments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  class_id uuid not null references public.classes (id) on delete cascade,
  author uuid not null default auth.uid() references auth.users (id) on delete cascade,
  author_name text not null default '',
  at integer not null,
  text text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists replay_comments_project_idx on public.replay_comments (project_id);

-- A teacher may comment only on work turned in to a class they teach.
create or replace function public.can_comment(cid uuid, pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.submissions s join public.classes c on c.id = s.class_id
    where s.class_id = cid and s.project_id = pid and c.teacher = auth.uid()
  );
$$;

alter table public.replay_comments enable row level security;
grant select, insert, update, delete on public.replay_comments to authenticated;
revoke all on public.replay_comments from anon;

drop policy if exists "read replay comments" on public.replay_comments;
create policy "read replay comments" on public.replay_comments
  for select to authenticated using (public.owns_project(project_id) or public.teaches(class_id));
drop policy if exists "teachers comment" on public.replay_comments;
create policy "teachers comment" on public.replay_comments
  for insert to authenticated with check (author = (select auth.uid()) and public.can_comment(class_id, project_id));
drop policy if exists "edit own comments" on public.replay_comments;
create policy "edit own comments" on public.replay_comments
  for update to authenticated using (author = (select auth.uid())) with check (author = (select auth.uid()) and public.can_comment(class_id, project_id));
drop policy if exists "delete own comments" on public.replay_comments;
create policy "delete own comments" on public.replay_comments
  for delete to authenticated using (author = (select auth.uid()));

-- ---------- Class progress (for the class dashboard) ----------
create table if not exists public.class_progress (
  class_id uuid not null references public.classes (id) on delete cascade,
  project_id uuid not null references public.projects (id) on delete cascade,
  student uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null default '',
  word_count integer not null default 0,
  sessions integer not null default 0,
  active_minutes integer not null default 0,
  typed_chars integer not null default 0,
  pasted_chars integer not null default 0,
  pastes integer not null default 0,
  large_pastes integer not null default 0,
  largest_paste integer not null default 0,
  source_inserts integer not null default 0,
  started_at timestamptz,
  last_active timestamptz,
  updated_at timestamptz not null default now(),
  primary key (class_id, project_id)
);
create index if not exists class_progress_class_idx on public.class_progress (class_id);

alter table public.class_progress enable row level security;
grant select, insert, update, delete on public.class_progress to authenticated;
revoke all on public.class_progress from anon;

drop policy if exists "see class progress" on public.class_progress;
create policy "see class progress" on public.class_progress
  for select to authenticated using (student = (select auth.uid()) or public.teaches(class_id));
drop policy if exists "report own progress" on public.class_progress;
create policy "report own progress" on public.class_progress
  for insert to authenticated
  with check (student = (select auth.uid()) and public.enrolled_in(class_id) and public.owns_project(project_id));
drop policy if exists "update own progress" on public.class_progress;
create policy "update own progress" on public.class_progress
  for update to authenticated
  using (student = (select auth.uid()))
  with check (student = (select auth.uid()) and public.enrolled_in(class_id) and public.owns_project(project_id));
drop policy if exists "clear progress" on public.class_progress;
create policy "clear progress" on public.class_progress
  for delete to authenticated using (student = (select auth.uid()) or public.teaches(class_id));

-- ---------- Peer review ----------
create table if not exists public.peer_drafts (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  project_id uuid not null references public.projects (id) on delete cascade,
  author uuid not null default auth.uid() references auth.users (id) on delete cascade,
  author_name text not null default '',
  title text not null default '',
  doc jsonb not null,
  word_count integer not null default 0,
  shared_at timestamptz not null default now(),
  unique (class_id, project_id)
);
create index if not exists peer_drafts_class_idx on public.peer_drafts (class_id);

create table if not exists public.peer_notes (
  id uuid primary key,
  draft_id uuid not null references public.peer_drafts (id) on delete cascade,
  class_id uuid not null references public.classes (id) on delete cascade,
  reviewer uuid not null default auth.uid() references auth.users (id) on delete cascade,
  reviewer_name text not null default '',
  from_pos integer,
  to_pos integer,
  quote text not null default '',
  gist text not null default '',
  response text not null default '',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists peer_notes_draft_idx on public.peer_notes (draft_id);

-- A comment's class is always its draft's class; writers don't review their own drafts.
create or replace function public.peer_notes_class() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  draft_author uuid;
begin
  select d.class_id, d.author into new.class_id, draft_author from public.peer_drafts d where d.id = new.draft_id;
  if new.class_id is null then
    raise exception 'That draft is no longer shared.';
  end if;
  if draft_author = new.reviewer then
    raise exception 'You can''t review your own draft.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists peer_notes_class on public.peer_notes;
create trigger peer_notes_class before insert or update on public.peer_notes
  for each row execute function public.peer_notes_class();

create or replace function public.wrote_draft(did uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.peer_drafts where id = did and author = auth.uid());
$$;

alter table public.peer_drafts enable row level security;
alter table public.peer_notes enable row level security;
grant select, insert, update, delete on public.peer_drafts, public.peer_notes to authenticated;
revoke all on public.peer_drafts, public.peer_notes from anon;

drop policy if exists "see shared drafts" on public.peer_drafts;
create policy "see shared drafts" on public.peer_drafts
  for select to authenticated using (author = (select auth.uid()) or public.enrolled_in(class_id) or public.teaches(class_id));
drop policy if exists "share own drafts" on public.peer_drafts;
create policy "share own drafts" on public.peer_drafts
  for insert to authenticated
  with check (author = (select auth.uid()) and public.enrolled_in(class_id) and public.owns_project(project_id));
drop policy if exists "update own shared drafts" on public.peer_drafts;
create policy "update own shared drafts" on public.peer_drafts
  for update to authenticated
  using (author = (select auth.uid()))
  with check (author = (select auth.uid()) and public.enrolled_in(class_id) and public.owns_project(project_id));
drop policy if exists "stop sharing" on public.peer_drafts;
create policy "stop sharing" on public.peer_drafts
  for delete to authenticated using (author = (select auth.uid()) or public.teaches(class_id));

drop policy if exists "see peer notes" on public.peer_notes;
create policy "see peer notes" on public.peer_notes
  for select to authenticated using (reviewer = (select auth.uid()) or public.wrote_draft(draft_id) or public.teaches(class_id));
drop policy if exists "write peer notes" on public.peer_notes;
create policy "write peer notes" on public.peer_notes
  for insert to authenticated with check (reviewer = (select auth.uid()) and public.enrolled_in(class_id));
drop policy if exists "change own peer notes" on public.peer_notes;
create policy "change own peer notes" on public.peer_notes
  for update to authenticated using (reviewer = (select auth.uid())) with check (reviewer = (select auth.uid()) and public.enrolled_in(class_id));
drop policy if exists "delete own peer notes" on public.peer_notes;
create policy "delete own peer notes" on public.peer_notes
  for delete to authenticated using (reviewer = (select auth.uid()) or public.teaches(class_id));
