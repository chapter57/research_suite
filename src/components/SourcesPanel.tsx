"use client";
// The writing screen's Sources panel: the student's own reading notes, ready to
// go into the draft as a quotation, in their own words, or as a citation. What
// goes in stays linked to the note it came from.
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { byline, type Reading } from "@/lib/readings";
import { compareNotes, type ReadingNote } from "@/lib/reading/notes";
import { inTextCitation, type InsertKind } from "@/lib/reading/cite";

export interface NotesState {
  notes: ReadingNote[];
  readings: Reading[];
  loading: boolean;
  error: string;
}

export default function SourcesPanel({
  classId,
  signedIn,
  state,
  focusNote,
  citedReadings,
  onInsert,
  onWorksCited,
  onReload,
}: {
  classId?: string;
  signedIn: boolean;
  state: NotesState;
  focusNote: string | null;
  citedReadings: string[];
  onInsert: (kind: InsertKind, note: ReadingNote) => void;
  onWorksCited: () => void;
  onReload: () => void;
}) {
  const [reading, setReading] = useState("");
  const [q, setQ] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focusNote) return;
    setReading("");
    setQ("");
    const t = setTimeout(() => listRef.current?.querySelector(`[data-id="${focusNote}"]`)?.scrollIntoView({ block: "center" }), 50);
    return () => clearTimeout(t);
  }, [focusNote]);

  const readingOf = (id: string) => state.readings.find((r) => r.id === id);
  const order = state.readings.map((r) => r.id);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return state.notes
      .filter((n) => (!reading || n.reading_id === reading) && (n.quote.trim() || n.gist.trim()))
      .filter((n) => !needle || [n.quote, n.gist, n.response, ...n.tags].some((s) => s.toLowerCase().includes(needle)))
      .sort((a, b) => order.indexOf(a.reading_id) - order.indexOf(b.reading_id) || compareNotes(a, b));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.notes, reading, q, state.readings]);

  return (
    <aside className="sidepanel" aria-label="Sources">
      <header>
        <h2>Sources</h2>
        <p className="small muted">
          Your reading notes. Put a passage in as a quotation, in your own words, or as a citation. It stays linked to its note, so you can always see where it came from.
        </p>
      </header>
      {!signedIn ? (
        <p className="small muted pad">Sign in to use your reading notes here.</p>
      ) : !classId ? (
        <p className="small muted pad">This project isn&apos;t linked to a class, so there are no class readings to draw on.</p>
      ) : state.loading ? (
        <p className="small muted pad">Loading your notes…</p>
      ) : state.error ? (
        <p className="error pad">{state.error}</p>
      ) : state.notes.length === 0 ? (
        <p className="small muted pad">
          No reading notes yet. <Link href={`/notes/${classId}`}>Open your readings</Link>, highlight passages and put them in your own words, then come back.
        </p>
      ) : (
        <>
          <div className="row pad">
            <select value={reading} onChange={(e) => setReading(e.target.value)} aria-label="Reading" style={{ maxWidth: "100%" }}>
              <option value="">All readings</option>
              {state.readings.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
            </select>
            <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes" aria-label="Search notes" style={{ flex: 1, minWidth: 100 }} />
          </div>
          <div className="source-list" ref={listRef}>
            {shown.map((n) => {
              const r = readingOf(n.reading_id);
              return (
                <article key={n.id} data-id={n.id} className={"note-card source-card" + (focusNote === n.id ? " selected" : "")}>
                  <div className="note-meta small">
                    <b>{r?.title ?? "Reading"}</b>
                    <span className="muted">{r ? [byline(r), r && inTextCitation(r, n.page)].filter(Boolean).join(" · ") : ""}</span>
                  </div>
                  {n.quote && <blockquote className="note-quote">{n.quote}</blockquote>}
                  {n.gist && <p className="note-text gist">{n.gist}</p>}
                  {n.response && <p className="note-text small muted">{n.response}</p>}
                  <div className="row" style={{ marginTop: 6 }}>
                    <button className="small" disabled={!n.quote.trim() || !r} onClick={() => onInsert("quote", n)} title="Put the quotation and its citation into your draft">Quote</button>
                    <button className="small" disabled={!n.gist.trim() || !r} onClick={() => onInsert("paraphrase", n)} title="Put your own words from this note into your draft, with the citation">My words</button>
                    <button className="small" disabled={!r} onClick={() => onInsert("cite", n)} title="Put just the citation where your cursor is">Cite</button>
                  </div>
                </article>
              );
            })}
            {shown.length === 0 && <p className="small muted">No notes match.</p>}
          </div>
          <footer className="pad">
            <p className="small muted" style={{ marginTop: 0 }}>
              Page numbers come from the reading&apos;s page range; check them against the printed page.
            </p>
            <div className="row">
              <button onClick={onWorksCited} disabled={citedReadings.length === 0} title="Add a Works Cited list for the readings your draft cites">
                Works Cited{citedReadings.length ? ` (${citedReadings.length})` : ""}
              </button>
              <button className="ghost small" onClick={onReload}>Refresh notes</button>
            </div>
          </footer>
        </>
      )}
    </aside>
  );
}
