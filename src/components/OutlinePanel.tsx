"use client";
// The writing screen's Outline panel: the argument as a list of points, each a
// sentence in the student's own words, with the reading notes that support it.
// It can start from the tags on their notes, and go into the draft when ready.
import { useEffect, useRef, useState } from "react";
import { getOutline, newId, putOutline } from "@/lib/store";
import { movePoint, outlineFromTags, pointHint, SUGGESTED_POINTS, unusedNotes, writtenPoints, type OutlinePoint } from "@/lib/outline";
import type { ReadingNote } from "@/lib/reading/notes";
import type { Reading } from "@/lib/readings";

const SAVE_DELAY = 500;

export default function OutlinePanel({
  projectId,
  notes,
  readings,
  onInsert,
  onSaved,
}: {
  projectId: string;
  notes: ReadingNote[];
  readings: Reading[];
  onInsert: (points: OutlinePoint[]) => void;
  onSaved: () => void;
}) {
  const [points, setPoints] = useState<OutlinePoint[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef<OutlinePoint[] | null>(null);

  useEffect(() => {
    let live = true;
    getOutline(projectId).then((o) => live && setPoints(o?.points ?? []));
    return () => {
      live = false;
    };
  }, [projectId]);

  const saveNow = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const pts = latest.current;
    if (!pts) return;
    const prev = await getOutline(projectId);
    await putOutline({ projectId, points: pts, updatedAt: Date.now(), pushedAt: prev?.pushedAt });
    onSaved();
  };
  // Save when the panel closes.
  useEffect(() => () => void saveNow(), []); // eslint-disable-line react-hooks/exhaustive-deps

  function change(next: OutlinePoint[]) {
    setPoints(next);
    latest.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(saveNow, SAVE_DELAY);
  }
  const patch = (i: number, p: Partial<OutlinePoint>) => points && change(points.map((x, j) => (j === i ? { ...x, ...p } : x)));

  if (!points) return <aside className="sidepanel"><p className="small muted pad">Loading your outline…</p></aside>;

  const noteOf = (id: string) => notes.find((n) => n.id === id);
  const readingTitle = (n: ReadingNote) => readings.find((r) => r.id === n.reading_id)?.title ?? "Reading";
  const spare = unusedNotes(points, notes);
  const written = writtenPoints(points).length;

  return (
    <aside className="sidepanel" aria-label="Outline">
      <header>
        <h2>Outline</h2>
        <p className="small muted">
          The outline is your argument. Write each point as one sentence in your own words and put them in the best order. A short paper usually has {SUGGESTED_POINTS.min} to {SUGGESTED_POINTS.max} points.
        </p>
      </header>
      <div className="outline-list">
        {points.length === 0 && (
          <div className="pad">
            {notes.some((n) => n.tags.length) ? (
              <>
                <p className="small" style={{ marginTop: 0 }}>Start from your notes: one point for each tag you used, with those notes attached. You write the points.</p>
                <button className="primary" onClick={() => change(outlineFromTags(notes, newId))}>Start from my tags</button>{" "}
              </>
            ) : (
              <p className="small muted" style={{ marginTop: 0 }}>Tag your reading notes to group them, or just add your first point.</p>
            )}
          </div>
        )}
        {points.map((p, i) => (
          <div key={p.id} className={"outline-point" + (p.level ? " sub" : "")}>
            <div className="row outline-tools">
              <span className="small muted">{p.level ? "Supporting point" : `Point ${points.slice(0, i + 1).filter((x) => !x.level).length}`}</span>
              <span className="spacer" />
              <button className="ghost small" title="Move up" aria-label="Move up" disabled={i === 0} onClick={() => change(movePoint(points, i, -1))}>↑</button>
              <button className="ghost small" title="Move down" aria-label="Move down" disabled={i === points.length - 1} onClick={() => change(movePoint(points, i, 1))}>↓</button>
              <button className="ghost small" title={p.level ? "Make it a main point" : "Make it a supporting point"} disabled={i === 0 && !p.level} onClick={() => patch(i, { level: p.level ? 0 : 1 })}>
                {p.level ? "⇤" : "⇥"}
              </button>
              <button className="ghost small" title="Remove this point" aria-label="Remove this point" onClick={() => change(points.filter((_, j) => j !== i))}>×</button>
            </div>
            <textarea rows={2} value={p.text} placeholder={pointHint(p, notes)} aria-label="Point" onChange={(e) => patch(i, { text: e.target.value })} />
            {p.notes.length > 0 && (
              <ul className="outline-notes">
                {p.notes.map((id) => {
                  const n = noteOf(id);
                  if (!n) return null;
                  return (
                    <li key={id} className="small">
                      <span className="muted">{readingTitle(n)}{n.page != null ? `, p. ${n.page}` : ""}:</span> {n.gist || n.quote}
                      <button className="ghost small" aria-label="Detach note" title="Detach this note" onClick={() => patch(i, { notes: p.notes.filter((x) => x !== id) })}>×</button>
                    </li>
                  );
                })}
              </ul>
            )}
            {spare.length > 0 && (
              <select
                className="small"
                value=""
                aria-label="Attach a note"
                onChange={(e) => e.target.value && patch(i, { notes: [...p.notes, e.target.value] })}
              >
                <option value="">+ Attach a note…</option>
                {spare.map((n) => (
                  <option key={n.id} value={n.id}>{(n.gist || n.quote).slice(0, 70)}</option>
                ))}
              </select>
            )}
          </div>
        ))}
      </div>
      <footer className="pad">
        <div className="row">
          <button onClick={() => change([...points, { id: newId(), text: "", notes: [], level: 0 }])}>+ Add a point</button>
          <span className="spacer" />
          <button className="primary" disabled={!written} onClick={async () => { await saveNow(); onInsert(writtenPoints(points)); }} title="Put your points into the draft where your cursor is">
            Put in my draft
          </button>
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}>{written} of {points.length} points written. {spare.length ? `${spare.length} notes not used yet.` : ""}</p>
      </footer>
    </aside>
  );
}
