"use client";
// Working with others: teacher comments on the replay, the class dashboard's
// progress numbers, and peer review. Tables and rules: supabase/collaboration.sql.
import { sb, type Account } from "./cloud";
import { check } from "./sync";
import { computeStats } from "./replay";
import { getEvents, getProject } from "./store";

const NOT_SET_UP = /relation .*(replay_comments|class_progress|peer_drafts|peer_notes).* does not exist|could not find the table/i;
export const SETUP_MESSAGE = "This isn't set up in the database yet. (The founder runs supabase/collaboration.sql once.)";
export function isNotSetUp(e: unknown) {
  return NOT_SET_UP.test(e instanceof Error ? e.message : String(e));
}
function friendly(e: unknown): Error {
  if (isNotSetUp(e)) return new Error(SETUP_MESSAGE);
  return e instanceof Error ? e : new Error(String(e));
}
async function run<T>(job: () => Promise<T>): Promise<T> {
  try {
    return await job();
  } catch (e) {
    throw friendly(e);
  }
}

// ---------- Teacher comments on the replay ----------

export interface ReplayComment {
  id: string;
  project_id: string;
  class_id: string;
  author: string;
  author_name: string;
  /** Number of recording events applied at the moment the comment is pinned to. */
  at: number;
  text: string;
  created_at: string;
}

/** Comments on a project: its writer sees all of them, a teacher those in their classes. */
export function commentsFor(projectId: string): Promise<ReplayComment[]> {
  return run(async () => (check(await sb().from("replay_comments").select("*").eq("project_id", projectId).order("at").order("created_at")) as ReplayComment[]));
}

export function addComment(account: Account, classId: string, projectId: string, at: number, text: string): Promise<ReplayComment> {
  return run(async () => {
    const res = await sb()
      .from("replay_comments")
      .insert({ class_id: classId, project_id: projectId, at, text: text.trim(), author: account.id, author_name: account.name })
      .select("*")
      .single();
    if (res.error) throw new Error(res.error.message);
    return res.data as ReplayComment;
  });
}

export function deleteComment(id: string): Promise<void> {
  return run(async () => {
    check(await sb().from("replay_comments").delete().eq("id", id));
  });
}

// ---------- Class progress (the class dashboard) ----------

export interface Progress {
  class_id: string;
  project_id: string;
  student: string;
  title: string;
  word_count: number;
  sessions: number;
  active_minutes: number;
  typed_chars: number;
  pasted_chars: number;
  pastes: number;
  large_pastes: number;
  largest_paste: number;
  source_inserts: number;
  started_at: string | null;
  last_active: string | null;
  updated_at: string;
}

let progressOff = false;

/**
 * Tell the class's teacher how a class project is going: a few numbers, never
 * the text. Quietly does nothing for projects not written for a class, or
 * before the database is set up.
 */
export async function reportProgress(projectId: string, account: Account): Promise<void> {
  if (progressOff) return;
  const p = await getProject(projectId);
  if (!p || !p.classId || p.imported || p.owner !== account.id || !p.syncedThrough) return;
  const events = await getEvents(projectId);
  if (!events.length) return;
  const s = computeStats(events);
  const row = {
    class_id: p.classId,
    project_id: p.id,
    student: account.id,
    title: p.title,
    word_count: p.wordCount,
    sessions: s.sessions,
    active_minutes: Math.round(s.activeMs / 60000),
    typed_chars: s.typedChars,
    pasted_chars: s.pastedChars,
    pastes: s.pastes,
    large_pastes: s.largePastes,
    largest_paste: s.largestPaste,
    source_inserts: s.sourceInserts,
    started_at: new Date(events[0].t).toISOString(),
    last_active: new Date(events[events.length - 1].t).toISOString(),
    updated_at: new Date().toISOString(),
  };
  const res = await sb().from("class_progress").upsert(row);
  if (res.error) {
    if (isNotSetUp(res.error.message)) progressOff = true;
    // Not in the class any more, or offline: the dashboard just shows older numbers.
    else console.warn("Progress not reported:", res.error.message);
  }
}

export function classProgress(classId: string): Promise<Progress[]> {
  return run(async () => (check(await sb().from("class_progress").select("*").eq("class_id", classId)) as Progress[]));
}

// ---------- Peer review ----------

export interface PeerDraft {
  id: string;
  class_id: string;
  project_id: string;
  author: string;
  author_name: string;
  title: string;
  doc?: Record<string, unknown>;
  word_count: number;
  shared_at: string;
}

export interface PeerNote {
  id: string;
  draft_id: string;
  class_id: string;
  reviewer: string;
  reviewer_name: string;
  from_pos: number | null;
  to_pos: number | null;
  quote: string;
  gist: string;
  response: string;
  tags: string[];
  created_at: string;
  updated_at: string;
}

const DRAFT_LIST = "id, class_id, project_id, author, author_name, title, word_count, shared_at";

/** Share (or re-share) the draft as it stands now with the project's class. */
export function shareDraft(account: Account, input: { classId: string; projectId: string; title: string; doc: Record<string, unknown>; wordCount: number }): Promise<PeerDraft> {
  return run(async () => {
    const res = await sb()
      .from("peer_drafts")
      .upsert(
        {
          class_id: input.classId,
          project_id: input.projectId,
          author: account.id,
          author_name: account.name,
          title: input.title,
          doc: input.doc,
          word_count: input.wordCount,
          shared_at: new Date().toISOString(),
        },
        { onConflict: "class_id,project_id" },
      )
      .select(DRAFT_LIST)
      .single();
    if (res.error) throw new Error(res.error.message);
    return res.data as PeerDraft;
  });
}

export function sharedDraftOf(classId: string, projectId: string): Promise<PeerDraft | null> {
  return run(async () => ((check(await sb().from("peer_drafts").select(DRAFT_LIST).eq("class_id", classId).eq("project_id", projectId)) as PeerDraft[])[0] ?? null));
}

export function stopSharing(id: string): Promise<void> {
  return run(async () => {
    check(await sb().from("peer_drafts").delete().eq("id", id));
  });
}

export function classDrafts(classId: string): Promise<PeerDraft[]> {
  return run(async () => (check(await sb().from("peer_drafts").select(DRAFT_LIST).eq("class_id", classId).order("shared_at", { ascending: false })) as PeerDraft[]));
}

export function getDraft(id: string): Promise<PeerDraft | null> {
  return run(async () => ((check(await sb().from("peer_drafts").select("*").eq("id", id)) as PeerDraft[])[0] ?? null));
}

/** The comments on a draft this account may see (its own, or all if it wrote the draft or teaches the class). */
export function peerNotes(draftId: string): Promise<PeerNote[]> {
  return run(async () => (check(await sb().from("peer_notes").select("*").eq("draft_id", draftId).order("created_at")) as PeerNote[]));
}

/** Comments this account may see across a class's drafts, for counts. */
export function classPeerNotes(classId: string): Promise<Pick<PeerNote, "id" | "draft_id" | "reviewer">[]> {
  return run(async () => check(await sb().from("peer_notes").select("id, draft_id, reviewer").eq("class_id", classId)) as Pick<PeerNote, "id" | "draft_id" | "reviewer">[]);
}

export function savePeerNote(account: Account, n: PeerNote): Promise<void> {
  return run(async () => {
    check(
      await sb().from("peer_notes").upsert({
        id: n.id,
        draft_id: n.draft_id,
        class_id: n.class_id,
        reviewer: account.id,
        reviewer_name: account.name,
        from_pos: n.from_pos,
        to_pos: n.to_pos,
        quote: n.quote,
        gist: n.gist,
        response: n.response,
        tags: n.tags,
        created_at: n.created_at,
      }),
    );
  });
}

export function deletePeerNote(id: string): Promise<void> {
  return run(async () => {
    check(await sb().from("peer_notes").delete().eq("id", id));
  });
}
