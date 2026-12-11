"use client";
// A class's reading room: its readings, and a student's notes on all of them,
// with tags. Clicking a tag gathers every note carrying it (a constellation).
// A teacher sees one student's notes, or everyone's.
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useSession } from "@/lib/cloud";
import { classDisplayName, getClass, roster, type ClassInfo, type Enrollment } from "@/lib/classes";
import { byline, classNotes, classReadings, notesOf, type Reading } from "@/lib/readings";
import { compareNotes, constellation, hasOwnWords, tagCounts, type ReadingNote } from "@/lib/reading/notes";
import NoteCard from "./NoteCard";
import SiteHeader from "./SiteHeader";

export default function NotesBook({ classId }: { classId: string }) {
  const { account, role } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const tag = params.get("tag");
  const studentParam = params.get("student"); // teachers: a student's id, or "all"
  const [cls, setCls] = useState<ClassInfo | null | undefined>(undefined);
  const [readings, setReadings] = useState<Reading[]>([]);
  const [notes, setNotes] = useState<ReadingNote[]>([]);
  const [people, setPeople] = useState<Enrollment[]>([]);
  const [error, setError] = useState("");
  const isTeacher = role === "teacher";
  const everyone = isTeacher && (!studentParam || studentParam === "all");

  useEffect(() => {
    if (!account || !role) return;
    let live = true;
    (async () => {
      try {
        const c = await getClass(classId);
        if (!live) return;
        setCls(c);
        if (!c) return;
        const r = await classReadings(classId);
        if (!live) return;
        setReadings(r);
        if (isTeacher) {
          const [ppl, all] = await Promise.all([roster(classId), everyone ? classNotes(classId) : notesOf(classId, studentParam!)]);
          if (!live) return;
          setPeople(ppl);
          setNotes(all);
        } else {
          const mine = await notesOf(classId, account.id);
          if (live) setNotes(mine);
        }
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [account, role, classId, isTeacher, everyone, studentParam]);

  const tags = useMemo(() => tagCounts(notes), [notes]);
  const nameOf = (id: string) => {
    const p = people.find((x) => x.student === id);
    return p ? p.student_name || p.student_email : "(left the class)";
  };
  const readingOf = (id: string) => readings.find((r) => r.id === id);
  const go = (over: Record<string, string | null>) => {
    const q = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(over)) {
      if (v == null) q.delete(k);
      else q.set(k, v);
    }
    router.push(`/notes/${classId}${q.size ? "?" + q.toString() : ""}`);
  };
  const openHref = (n: ReadingNote) => `/read/${classId}/${n.reading_id}?note=${n.id}${isTeacher ? `&student=${n.student}` : ""}`;

  if (account === undefined) return <main className="home"><p className="muted">Loading…</p></main>;
  if (!account) return <main className="home"><p>Please <Link href="/">sign in</Link> first.</p></main>;
  if (cls === null) return <main className="home"><p className="error">Class not found, or you&apos;re not in it.</p><Link href="/">Back</Link></main>;

  const groups = tag
    ? constellation(notes, tag, readings.map((r) => r.id))
    : readings.map((r) => ({ reading_id: r.id, notes: notes.filter((n) => n.reading_id === r.id).sort(compareNotes) })).filter((g) => g.notes.length);
  const shown = groups.reduce((k, g) => k + g.notes.length, 0);
  const label = (n: ReadingNote) => (everyone ? nameOf(n.student) : undefined);

  return (
    <>
      <SiteHeader account={account} role={role} active={isTeacher ? "teaching" : "home"} />
      <main className="home wide notes-book">
        <div className="row section-head">
          <Link href={isTeacher ? `/class/${classId}` : "/"} className="small">← {isTeacher ? "Class" : "Home"}</Link>
        </div>
        <div className="row section-head">
          <h2><span className="app-name">Marginalia</span> {cls ? classDisplayName(cls.name, cls.kit) : ""}</h2>
        </div>
        {isTeacher && (
          <div className="row" style={{ marginBottom: 12 }}>
            <label className="small" htmlFor="who">Showing</label>
            <select id="who" value={everyone ? "all" : studentParam!} onChange={(e) => go({ student: e.target.value === "all" ? null : e.target.value })}>
              <option value="all">Everyone&apos;s notes</option>
              {people.map((p) => <option key={p.student} value={p.student}>{p.student_name || p.student_email}</option>)}
            </select>
          </div>
        )}
        {!isTeacher && <p className="small muted">Your teacher can see your notes on class readings.</p>}

        <section className="card">
          <h3>Readings</h3>
          {readings.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>{isTeacher ? "No readings yet. Add them on the class page." : "Your teacher hasn't added any readings yet."}</p>
          ) : (
            <ul className="reading-list">
              {readings.map((r) => {
                const mine = notes.filter((n) => n.reading_id === r.id);
                return (
                  <li key={r.id} className="row">
                    <span className="reading-name">
                      <b>{r.title}</b> {byline(r) && <span className="muted small">{byline(r)}</span>}
                    </span>
                    <span className="spacer" />
                    <span className="small muted">{mine.length ? `${mine.length} ${mine.length === 1 ? "note" : "notes"}` : ""}</span>
                    <Link href={`/read/${classId}/${r.id}${isTeacher && !everyone ? `?student=${studentParam}` : ""}`}>
                      <button className={isTeacher ? "" : "primary"}>{isTeacher ? "Open" : "Read"}</button>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {tags.length > 0 && (
          <section className="tag-bar-card">
            <span className="small muted">Tags</span>
            {tags.map((t) => (
              <button
                key={t.name}
                className={"tag-chip bar" + (tag && t.name.toLowerCase() === tag.toLowerCase() ? " active" : "")}
                onClick={() => go({ tag: tag && t.name.toLowerCase() === tag.toLowerCase() ? null : t.name })}
              >
                <span className="tag-name">{t.name}</span> <span className="tag-n">{t.count}</span>
              </button>
            ))}
          </section>
        )}

        <div className="row section-head" style={{ marginTop: 18 }}>
          <h3 style={{ margin: 0 }}>
            {tag ? <>Everything tagged <span className="tag-chip"><span className="tag-name">{tag}</span></span></> : isTeacher ? (everyone ? "Everyone's notes" : `Notes by ${nameOf(studentParam!)}`) : "My notes"}
          </h3>
          {tag && <button className="ghost small" onClick={() => go({ tag: null })}>× Show all notes</button>}
          <span className="spacer" />
          {notes.length > 0 && (
            <span className="small muted">
              {shown} {shown === 1 ? "note" : "notes"}
              {!tag && ` · ${notes.filter(hasOwnWords).length} in their own words`}
            </span>
          )}
        </div>
        {groups.length === 0 && <p className="small muted">{tag ? "Nothing carries this tag." : isTeacher ? "No notes yet." : "No notes yet. Open a reading to start."}</p>}
        {groups.map((g) => {
          const r = readingOf(g.reading_id);
          return (
            <section key={g.reading_id} className="notes-group">
              <h4>
                {r?.title ?? "A removed reading"} {r && byline(r) && <span className="muted small">{byline(r)}</span>}
              </h4>
              <div className="note-grid">
                {g.notes.map((n) => (
                  <NoteCard key={n.id} note={n} readOnly sourceLabel={label(n)} onSelect={() => router.push(openHref(n))} onOpenTag={(t) => go({ tag: t })} />
                ))}
              </div>
            </section>
          );
        })}
        {error && <p className="error">{error}</p>}
      </main>
    </>
  );
}
