"use client";
// Marginalia, the suite's reader: a class reading (PDF) on the left, the
// student's highlights and notes on the right. A teacher opens it read-only,
// to see one student's notes on the reading.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "@/lib/cloud";
import { getClass, roster, type ClassInfo, type Enrollment } from "@/lib/classes";
import { byline, deleteNote, getReading, notesOf, readingPdf, saveNote, type Reading } from "@/lib/readings";
import { cleanTags, compareNotes, tagCounts, type ReadingNote } from "@/lib/reading/notes";
import { PdfView, type Mark } from "@/lib/reading/pdfView";
import NoteCard from "./NoteCard";
import { KnownTags } from "./TagEditor";

const SAVE_DELAY = 700;

export default function Reader({ classId, readingId, studentId, noteId }: { classId: string; readingId: string; studentId?: string; noteId?: string }) {
  const { account, role } = useSession();
  const [cls, setCls] = useState<ClassInfo | null>(null);
  const [reading, setReading] = useState<Reading | null | undefined>(undefined);
  const [notes, setNotes] = useState<ReadingNote[]>([]);
  const [allMine, setAllMine] = useState<ReadingNote[]>([]); // every note of this student in the class, for tag suggestions
  const [student, setStudent] = useState<Enrollment | null>(null);
  const [people, setPeople] = useState<Enrollment[]>([]);
  const [selected, setSelected] = useState<string | null>(noteId ?? null);
  const [page, setPage] = useState({ n: 1, of: 0 });
  const [zoom, setZoom] = useState("Fit");
  const [selBtn, setSelBtn] = useState<{ x: number; y: number } | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [tagOpen, setTagOpen] = useState<{ id: string; n: number } | null>(null);
  const [undo, setUndo] = useState<ReadingNote | null>(null);

  const host = useRef<HTMLDivElement>(null);
  const view = useRef<PdfView | null>(null);
  const timers = useRef(new Map<string, number>());
  const pending = useRef(new Map<string, ReadingNote>());
  const counter = useRef(1);

  const isTeacher = role === "teacher";
  const whose = isTeacher ? studentId : account?.id;
  const readOnly = !account || isTeacher || whose !== account.id;

  // ---------- loading ----------
  useEffect(() => {
    if (!account || !role) return;
    let live = true;
    (async () => {
      try {
        const [c, r] = await Promise.all([getClass(classId), getReading(readingId)]);
        if (!live) return;
        setCls(c);
        setReading(r);
        if (!r) return;
        if (isTeacher) {
          const ppl = await roster(classId);
          if (!live) return;
          setPeople(ppl);
          setStudent(ppl.find((p) => p.student === studentId) ?? null);
        }
        if (whose) {
          const mine = await notesOf(classId, whose);
          if (!live) return;
          setAllMine(mine);
          setNotes(mine.filter((n) => n.reading_id === readingId).sort(compareNotes));
        }
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [account, role, classId, readingId, whose, isTeacher, studentId]);

  // The PDF.
  useEffect(() => {
    if (!reading || !host.current) return;
    const v = new PdfView(host.current, {
      onPage: (n, of) => setPage({ n, of }),
      onZoom: setZoom,
      onMarkClick: (id) => setSelected(id),
      onSelection: (has, at) => setSelBtn(has && at ? at : null),
    });
    view.current = v;
    (window as unknown as { __reader?: unknown }).__reader = v; // for the end-to-end test
    let live = true;
    readingPdf(reading)
      .then((data) => live && v.open(data))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
      v.destroy();
      view.current = null;
    };
  }, [reading]);

  const marks: Mark[] = useMemo(() => notes.filter((n) => n.page != null).map((n) => ({ id: n.id, page: n.page, rects: n.rects, noted: !!(n.gist.trim() || n.response.trim()) })), [notes]);
  useEffect(() => {
    view.current?.setMarks(marks, selected);
  }, [marks, selected, page.of]);

  // Jump to a note given in the link (from the notes page).
  const jumped = useRef(false);
  useEffect(() => {
    if (jumped.current || !noteId || !page.of) return;
    const m = marks.find((x) => x.id === noteId);
    if (m) {
      jumped.current = true;
      view.current?.scrollToMark(m);
    }
  }, [noteId, marks, page.of]);

  // ---------- saving ----------
  const flush = useCallback(async () => {
    if (!account) return;
    const list = [...pending.current.values()];
    pending.current.clear();
    for (const t of timers.current.values()) clearTimeout(t);
    timers.current.clear();
    if (!list.length) return;
    setStatus("Saving…");
    try {
      for (const n of list) await saveNote(account, n);
      setStatus(pending.current.size ? "Saving…" : "Saved");
    } catch (e) {
      for (const n of list) if (!pending.current.has(n.id)) pending.current.set(n.id, n);
      setStatus("");
      setError("Your notes couldn't be saved: " + (e instanceof Error ? e.message : String(e)) + " They'll be saved when you make your next change.");
    }
  }, [account]);

  const schedule = useCallback(
    (n: ReadingNote, now = false) => {
      pending.current.set(n.id, n);
      setStatus("Saving…");
      const old = timers.current.get(n.id);
      if (old) clearTimeout(old);
      timers.current.set(n.id, window.setTimeout(flush, now ? 0 : SAVE_DELAY));
    },
    [flush],
  );

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (pending.current.size) {
        flush();
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      flush();
    };
  }, [flush]);

  const knownTags = useMemo(() => tagCounts([...allMine.filter((n) => n.reading_id !== readingId), ...notes]).map((t) => t.name), [allMine, notes, readingId]);

  function change(n: ReadingNote) {
    const cleaned = { ...n, tags: cleanTags(n.tags, knownTags) };
    setNotes((list) => list.map((x) => (x.id === n.id ? cleaned : x)).sort(compareNotes));
    schedule(cleaned, cleaned.tags.join() !== notes.find((x) => x.id === n.id)?.tags.join());
  }

  function newNote(over: Partial<ReadingNote>): ReadingNote {
    const now = new Date().toISOString();
    return { id: crypto.randomUUID(), reading_id: readingId, class_id: classId, student: account!.id, page: null, rects: [], quote: "", gist: "", response: "", tags: [], created_at: now, updated_at: now, ...over };
  }

  function highlight() {
    if (readOnly) return;
    const s = view.current?.selection();
    if (!s) return;
    const n = newNote({ page: s.page, rects: s.rects, quote: s.quote });
    view.current?.clearSelection();
    setSelBtn(null);
    setNotes((list) => [...list, n].sort(compareNotes));
    setSelected(n.id);
    setFocus({ id: n.id, n: counter.current++ });
    schedule(n, true);
  }

  function addFreeNote() {
    const n = newNote({});
    setNotes((list) => [...list, n].sort(compareNotes));
    setSelected(n.id);
    setFocus({ id: n.id, n: counter.current++ });
    schedule(n, true);
  }

  async function remove(n: ReadingNote) {
    pending.current.delete(n.id);
    setNotes((list) => list.filter((x) => x.id !== n.id));
    if (selected === n.id) setSelected(null);
    try {
      await deleteNote(n.id);
      setUndo(n);
      setTimeout(() => setUndo((u) => (u?.id === n.id ? null : u)), 8000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setNotes((list) => [...list, n].sort(compareNotes));
    }
  }

  function restore() {
    if (!undo) return;
    const n = undo;
    setUndo(null);
    setNotes((list) => [...list, n].sort(compareNotes));
    setSelected(n.id);
    schedule(n, true);
  }

  // ---------- keys ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "h" && !readOnly) {
        e.preventDefault();
        highlight();
      } else if (k === "n" && !readOnly) {
        e.preventDefault();
        if (view.current?.selection()) highlight();
        else if (selected) setFocus({ id: selected, n: counter.current++ });
        else addFreeNote();
      } else if (k === "t" && !readOnly && selected) {
        e.preventDefault();
        setTagOpen({ id: selected, n: counter.current++ });
      } else if ((e.key === "Delete" || e.key === "Backspace") && !readOnly && selected) {
        const n = notes.find((x) => x.id === selected);
        if (n) {
          e.preventDefault();
          remove(n);
        }
      } else if (e.key === "Escape") setSelected(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  // ---------- page ----------
  if (account === undefined) return <main className="home"><p className="muted">Loading…</p></main>;
  if (!account) return <main className="home"><p>Please <Link href="/">sign in</Link> first.</p></main>;
  if (reading === null) return <main className="home"><p className="error">This reading isn&apos;t available. It may have been removed from the class.</p><Link href="/">Back</Link></main>;

  const backHref = isTeacher ? (studentId ? `/notes/${classId}?student=${studentId}` : `/class/${classId}`) : `/notes/${classId}`;
  const selectSelected = (id: string) => {
    setSelected(id);
    const m = marks.find((x) => x.id === id);
    if (m) view.current?.scrollToMark(m);
  };

  return (
    <div className="reader-app">
      <header className="topbar reader-bar">
        <Link href={backHref} className="small">←</Link>
        <span className="app-name">Marginalia</span>
        <span className="reader-title" title={reading?.title}>{reading?.title ?? "…"}</span>
        {reading && byline(reading) && <span className="muted small">{byline(reading)}</span>}
        <span className="spacer" />
        {page.of > 0 && (
          <>
            <span className="small muted pages-label">
              <input
                className="page-input"
                aria-label="Page"
                key={page.n}
                defaultValue={page.n}
                onKeyDown={(e) => {
                  if (e.key === "Enter") view.current?.goToPage(parseInt((e.target as HTMLInputElement).value, 10));
                }}
              />{" "}
              of {page.of}
            </span>
            <span className="zoom">
              <button className="ghost small" aria-label="Zoom out" onClick={() => view.current?.zoomBy(-1)}>−</button>
              <button className="ghost small zoom-label" title="Fit width" onClick={() => view.current?.setZoom("fit")}>{zoom}</button>
              <button className="ghost small" aria-label="Zoom in" onClick={() => view.current?.zoomBy(1)}>+</button>
            </span>
          </>
        )}
      </header>
      <div className="reader-main">
        <div className="reader-pdf" ref={host} />
        <aside className="reader-notes" aria-label="Notes">
          {readOnly ? (
            <div className="notes-head">
              {isTeacher ? (
                <>
                  <h3>{student ? `Notes by ${student.student_name || student.student_email}` : "Students' notes"}</h3>
                  <select
                    aria-label="Student"
                    value={studentId ?? ""}
                    onChange={(e) => {
                      const v = e.target.value;
                      window.location.href = `/read/${classId}/${readingId}${v ? `?student=${v}` : ""}`;
                    }}
                  >
                    <option value="">Choose a student…</option>
                    {people.map((p) => <option key={p.student} value={p.student}>{p.student_name || p.student_email}</option>)}
                  </select>
                </>
              ) : (
                <h3>Notes</h3>
              )}
            </div>
          ) : (
            <div className="notes-head">
              <h3>My notes <span className="muted small">{notes.length || ""}</span></h3>
              <p className="small muted share-note">Your teacher can see your notes on class readings.</p>
            </div>
          )}
          {!readOnly && notes.length === 0 && (
            <p className="small muted hint">
              Select a passage and click <b>Highlight</b> (or press <kbd>H</kbd>). Then say, in your own words, what the author means, and add your question or response.
            </p>
          )}
          {readOnly && isTeacher && studentId && notes.length === 0 && <p className="small muted hint">No notes on this reading yet.</p>}
          <div className="note-list">
            {notes.map((n) => (
              <NoteCard
                key={n.id}
                note={n}
                selected={n.id === selected}
                readOnly={readOnly}
                onSelect={() => selectSelected(n.id)}
                onChange={change}
                onDelete={() => remove(n)}
                onOpenTag={(t) => (window.location.href = `/notes/${classId}?tag=${encodeURIComponent(t)}${isTeacher && studentId ? `&student=${studentId}` : ""}`)}
                focusSignal={focus?.id === n.id ? focus.n : undefined}
                tagSignal={tagOpen?.id === n.id ? tagOpen.n : undefined}
              />
            ))}
          </div>
          {!readOnly && (
            <button className="add-note" onClick={addFreeNote}>+ Add a note on this reading</button>
          )}
          <KnownTags tags={knownTags} />
          <div className="notes-foot small muted">{cls ? cls.name : ""}{status && <> · <span className="save-status">{status}</span></>}</div>
        </aside>
      </div>
      {selBtn && !readOnly && (
        <button
          className="primary hl-float"
          style={{ left: Math.max(8, Math.min(selBtn.x, window.innerWidth - 120)), top: Math.max(60, Math.min(selBtn.y + 6, window.innerHeight - 50)) }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={highlight}
        >
          Highlight
        </button>
      )}
      {undo && (
        <div className="toast">
          Note deleted. <button className="link" onClick={restore}>Undo</button>
        </div>
      )}
      {error && (
        <div className="toast error-toast" onClick={() => setError("")}>
          {error}
        </div>
      )}
    </div>
  );
}
