"use client";
// The class page's Readings card: the teacher adds PDFs for students to read and
// annotate in Marginalia, and opens students' notes.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { addReading, byline, classNotes, classReadings, removeReading, type Reading } from "@/lib/readings";
import type { ReadingNote } from "@/lib/reading/notes";

export default function ClassReadings({ classId }: { classId: string }) {
  const [readings, setReadings] = useState<Reading[] | null>(null);
  const [notes, setNotes] = useState<ReadingNote[]>([]);
  const [adding, setAdding] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [year, setYear] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  async function load() {
    try {
      const [r, n] = await Promise.all([classReadings(classId), classNotes(classId)]);
      setReadings(r);
      setNotes(n);
    } catch (e) {
      setReadings([]);
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      await addReading(classId, file, title, { author: author.trim() || undefined, year: year.trim() || undefined }, readings?.length ?? 0);
      setFile(null);
      setTitle("");
      setAuthor("");
      setYear("");
      if (fileInput.current) fileInput.current.value = "";
      setAdding(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(r: Reading) {
    const n = notes.filter((x) => x.reading_id === r.id).length;
    if (!confirm(`Remove "${r.title}" from the class?${n ? ` Students' ${n} ${n === 1 ? "note" : "notes"} on it will be deleted too.` : ""}`)) return;
    try {
      await removeReading(r);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const students = new Set(notes.map((n) => n.student)).size;

  return (
    <section className="card" style={{ marginTop: 12 }}>
      <div className="row">
        <h3 style={{ margin: 0 }}>Readings <span className="muted small">in Marginalia</span></h3>
        <span className="spacer" />
        {notes.length > 0 && (
          <Link href={`/notes/${classId}`}>
            <button>Students&apos; notes ({notes.length})</button>
          </Link>
        )}
        {!adding && <button className="primary" onClick={() => setAdding(true)}>Add a reading</button>}
      </div>
      <p className="small muted">
        Students read these in Marginalia, highlight passages and put them in their own words. You can see their notes{students ? ` (${students} ${students === 1 ? "student has" : "students have"} started)` : ""}.
      </p>

      {adding && (
        <form className="reading-form" onSubmit={add}>
          <label className="small">
            PDF
            <input ref={fileInput} type="file" accept="application/pdf,.pdf" onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !title) setTitle(f.name.replace(/\.pdf$/i, ""));
            }} />
          </label>
          <label className="small">Title<input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title of the reading" /></label>
          <div className="row">
            <label className="small" style={{ flex: 2 }}>Author<input type="text" value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="e.g. Bernard Stiegler" /></label>
            <label className="small" style={{ flex: 1 }}>Year<input type="text" value={year} onChange={(e) => setYear(e.target.value)} placeholder="2010" inputMode="numeric" /></label>
          </div>
          <div className="row">
            <button type="submit" className="primary" disabled={!file || busy}>{busy ? "Adding…" : "Add to class"}</button>
            <button type="button" className="ghost" onClick={() => setAdding(false)}>Cancel</button>
            <span className="small muted">Only share readings you&apos;re allowed to share with your class.</span>
          </div>
        </form>
      )}

      {readings === null ? (
        <p className="small muted">Loading…</p>
      ) : readings.length === 0 ? (
        !adding && <p className="small muted" style={{ marginBottom: 0 }}>No readings yet.</p>
      ) : (
        <ul className="reading-list">
          {readings.map((r) => {
            const n = notes.filter((x) => x.reading_id === r.id);
            const who = new Set(n.map((x) => x.student)).size;
            return (
              <li key={r.id} className="row">
                <span className="reading-name"><b>{r.title}</b> {byline(r) && <span className="muted small">{byline(r)}</span>}</span>
                <span className="spacer" />
                <span className="small muted">{n.length ? `${n.length} ${n.length === 1 ? "note" : "notes"} by ${who} ${who === 1 ? "student" : "students"}` : "no notes yet"}</span>
                <Link href={`/read/${classId}/${r.id}`}><button>Open</button></Link>
                <button className="ghost small" onClick={() => remove(r)}>Remove</button>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
