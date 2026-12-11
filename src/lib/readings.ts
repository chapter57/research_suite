"use client";
// Class readings (PDFs a teacher adds to a class) and students' notes on them.
// Tables and security rules: supabase/readings.sql.
import { sb, type Account } from "./cloud";
import { check } from "./sync";
import type { ReadingNote } from "./reading/notes";

export interface ReadingSource {
  author?: string;
  year?: string;
  container?: string;
  publisher?: string;
  pages?: string;
  url?: string;
}

export interface Reading {
  id: string;
  class_id: string;
  title: string;
  source: ReadingSource;
  file_path: string | null;
  file_name: string;
  position: number;
  created_at: string;
}

const NOT_SET_UP = /relation .*readings.* does not exist|could not find the table/i;
function friendly(e: unknown): Error {
  const m = e instanceof Error ? e.message : String(e);
  if (NOT_SET_UP.test(m)) return new Error("Readings aren't set up in the database yet. (The founder runs supabase/readings.sql once.)");
  return e instanceof Error ? e : new Error(m);
}

export async function classReadings(classId: string): Promise<Reading[]> {
  try {
    return check(await sb().from("readings").select("*").eq("class_id", classId).order("position").order("created_at")) as Reading[];
  } catch (e) {
    throw friendly(e);
  }
}

export async function getReading(id: string): Promise<Reading | null> {
  try {
    const rows = check(await sb().from("readings").select("*").eq("id", id)) as Reading[];
    return rows[0] ?? null;
  } catch (e) {
    throw friendly(e);
  }
}

/** Adds a PDF to a class. Teachers only (the database checks). */
export async function addReading(classId: string, file: File, title: string, source: ReadingSource, position: number): Promise<Reading> {
  if (file.type && file.type !== "application/pdf") throw new Error("Only PDFs can be added as readings.");
  if (file.size > 50 * 1024 * 1024) throw new Error("That PDF is over 50 MB. Try a smaller copy (for example, saved with reduced size).");
  const id = crypto.randomUUID();
  const path = `${classId}/${id}.pdf`;
  const up = await sb().storage.from("readings").upload(path, file, { contentType: "application/pdf", upsert: false });
  if (up.error) throw friendly(new Error(/bucket not found/i.test(up.error.message) ? "relation readings does not exist" : up.error.message));
  const res = await sb()
    .from("readings")
    .insert({ id, class_id: classId, title: title.trim() || file.name.replace(/\.pdf$/i, ""), source, file_path: path, file_name: file.name, position })
    .select("*")
    .single();
  if (res.error) {
    await sb().storage.from("readings").remove([path]);
    throw friendly(new Error(res.error.message));
  }
  return res.data as Reading;
}

export async function updateReading(id: string, title: string, source: ReadingSource): Promise<void> {
  check(await sb().from("readings").update({ title: title.trim(), source }).eq("id", id));
}

export async function removeReading(r: Reading): Promise<void> {
  check(await sb().from("readings").delete().eq("id", r.id));
  if (r.file_path) await sb().storage.from("readings").remove([r.file_path]);
}

export async function readingPdf(r: Reading): Promise<Uint8Array> {
  if (!r.file_path) throw new Error("This reading has no PDF.");
  const res = await sb().storage.from("readings").download(r.file_path);
  if (res.error) throw new Error("The PDF couldn't be downloaded: " + res.error.message);
  return new Uint8Array(await res.data.arrayBuffer());
}

// ---------- Notes ----------

/** A student's notes, on one reading or on all of a class's readings. */
export async function notesOf(classId: string, student: string, readingId?: string): Promise<ReadingNote[]> {
  try {
    let q = sb().from("reading_notes").select("*").eq("class_id", classId).eq("student", student);
    if (readingId) q = q.eq("reading_id", readingId);
    return check(await q) as ReadingNote[];
  } catch (e) {
    throw friendly(e);
  }
}

/** Every student's notes in a class (teachers only, by the database's rules). */
export async function classNotes(classId: string): Promise<ReadingNote[]> {
  try {
    return check(await sb().from("reading_notes").select("*").eq("class_id", classId)) as ReadingNote[];
  } catch (e) {
    throw friendly(e);
  }
}

export async function saveNote(account: Account, n: ReadingNote): Promise<void> {
  const row = {
    id: n.id,
    reading_id: n.reading_id,
    class_id: n.class_id,
    student: account.id,
    page: n.page,
    rects: n.rects,
    quote: n.quote,
    gist: n.gist,
    response: n.response,
    tags: n.tags,
    created_at: n.created_at,
  };
  check(await sb().from("reading_notes").upsert(row));
}

export async function deleteNote(id: string): Promise<void> {
  check(await sb().from("reading_notes").delete().eq("id", id));
}

/** "Stiegler, 2010" or "" */
export function byline(r: Reading): string {
  return [r.source.author, r.source.year].filter(Boolean).join(", ");
}
