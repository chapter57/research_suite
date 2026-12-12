"use client";
// The teacher's class dashboard: who has started, who is writing, who has
// stalled, and who pasted large blocks. Numbers only: the teacher sees a draft
// when the student turns it in. A large paste is a reason to talk, not a verdict.
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Enrollment, Submission } from "@/lib/classes";
import { classDrafts, classProgress, type PeerDraft, type Progress } from "@/lib/collab";
import { classNotes } from "@/lib/readings";
import { LARGE_PASTE_CHARS } from "@/lib/replay";

const STALL_CHOICES = [3, 5, 7, 14];
const DAY = 24 * 60 * 60 * 1000;

type Status = { label: string; tone: "" | "good" | "warn" | "quiet" };

function daysAgo(iso: string | null): number | null {
  if (!iso) return null;
  return Math.floor((Date.now() - new Date(iso).getTime()) / DAY);
}

function when(iso: string | null): string {
  const d = daysAgo(iso);
  if (d === null) return "";
  if (d === 0) return "Today";
  if (d === 1) return "Yesterday";
  return `${d} days ago`;
}

export default function ClassDashboard({ classId, people, subs }: { classId: string; people: Enrollment[]; subs: Submission[] }) {
  const [progress, setProgress] = useState<Progress[]>([]);
  const [noteCounts, setNoteCounts] = useState<Map<string, number>>(new Map());
  const [drafts, setDrafts] = useState<PeerDraft[]>([]);
  const [stallDays, setStallDays] = useState(5);
  const [error, setError] = useState("");

  useEffect(() => {
    setError("");
    classProgress(classId)
      .then(setProgress)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    classNotes(classId)
      .then((notes) => {
        const m = new Map<string, number>();
        for (const n of notes) m.set(n.student, (m.get(n.student) ?? 0) + 1);
        setNoteCounts(m);
      })
      .catch(() => {});
    classDrafts(classId)
      .then(setDrafts)
      .catch(() => {});
  }, [classId, people.length, subs.length]);

  if (people.length === 0) return null;

  const rows = people.map((p) => {
    const mine = progress.filter((x) => x.student === p.student).sort((a, b) => (b.last_active ?? "").localeCompare(a.last_active ?? ""));
    const latest = mine[0];
    const turnedIn = subs.some((s) => s.student === p.student);
    const notes = noteCounts.get(p.student) ?? 0;
    const largePastes = mine.reduce((n, x) => n + x.large_pastes, 0);
    const largest = mine.reduce((n, x) => Math.max(n, x.largest_paste), 0);
    const idle = daysAgo(latest?.last_active ?? null);
    let status: Status;
    if (turnedIn) status = { label: "Turned in", tone: "good" };
    else if (!latest) status = notes ? { label: "Reading", tone: "quiet" } : { label: "Not started", tone: "quiet" };
    else if (idle !== null && idle >= stallDays) status = { label: `Stalled ${idle} days`, tone: "warn" };
    else status = { label: "Writing", tone: "" };
    return {
      p,
      status,
      words: latest?.word_count ?? 0,
      minutes: mine.reduce((n, x) => n + x.active_minutes, 0),
      last: latest?.last_active ?? null,
      notes,
      fromNotes: mine.reduce((n, x) => n + x.source_inserts, 0),
      largePastes,
      largest,
      shared: drafts.some((d) => d.author === p.student),
    };
  });
  const count = (label: string) => rows.filter((r) => r.status.label.startsWith(label)).length;

  return (
    <section className="card" style={{ marginTop: 12 }}>
      <div className="row">
        <h3 style={{ margin: 0 }}>Class dashboard</h3>
        <span className="spacer" />
        <Link href={`/peer/${classId}`}>Peer review{drafts.length ? ` (${drafts.length} shared)` : ""}</Link>
      </div>
      <p className="small muted">
        {count("Not started") + count("Reading")} not started · {count("Writing")} writing · {count("Stalled")} stalled · {count("Turned in")} turned in. You see
        numbers here, not drafts. Students see a note saying so on their writing screen.
      </p>
      <div className="row small" style={{ marginBottom: 8 }}>
        <label className="row" style={{ gap: 6 }}>
          Call it stalled after
          <select value={stallDays} onChange={(e) => setStallDays(Number(e.target.value))} aria-label="Days without writing">
            {STALL_CHOICES.map((d) => (
              <option key={d} value={d}>{d} days</option>
            ))}
          </select>
          without writing
        </label>
      </div>
      {error ? (
        <p className="small muted">{error}</p>
      ) : (
        <div className="table-wrap">
          <table className="list dashboard">
            <thead>
              <tr>
                <th>Student</th>
                <th>Status</th>
                <th>Words</th>
                <th>Time writing</th>
                <th>Last wrote</th>
                <th>Reading notes</th>
                <th title={`Pastes of ${LARGE_PASTE_CHARS} or more characters`}>Large pastes</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.p.student}>
                  <td>
                    {r.p.student_name || r.p.student_email}
                    {r.shared && <span className="small muted"> · shared for review</span>}
                  </td>
                  <td><span className={`status ${r.status.tone}`}>{r.status.label}</span></td>
                  <td>{r.words ? r.words.toLocaleString() : ""}</td>
                  <td>{r.minutes ? `${r.minutes} min` : ""}</td>
                  <td>{when(r.last)}</td>
                  <td>
                    {r.notes || ""}
                    {r.fromNotes > 0 && <span className="small muted"> ({r.fromNotes} used in draft)</span>}
                  </td>
                  <td>
                    {r.largePastes > 0 && (
                      <span
                        className="status warn"
                        title="Worth a conversation, not a verdict. Students often paste their own notes, an outline or something written elsewhere. The replay shows what happened."
                      >
                        {r.largePastes} (largest {r.largest.toLocaleString()} characters)
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="small muted" style={{ marginBottom: 0 }}>
        A large paste is worth a conversation, not a verdict. Students often paste their own notes or an outline. When work is turned in, its replay shows
        exactly what happened.
      </p>
    </section>
  );
}
