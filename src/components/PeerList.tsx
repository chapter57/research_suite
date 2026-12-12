"use client";
// Peer review: the drafts classmates have shared with the class.
import Link from "next/link";
import { useEffect, useState } from "react";
import { classDrafts, classPeerNotes, type PeerDraft } from "@/lib/collab";
import { useSession } from "@/lib/cloud";
import SiteHeader from "./SiteHeader";

export default function PeerList({ classId }: { classId: string }) {
  const { account, role } = useSession();
  const [drafts, setDrafts] = useState<PeerDraft[] | null>(null);
  const [notes, setNotes] = useState<{ draft_id: string; reviewer: string }[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!account) return;
    classDrafts(classId)
      .then(setDrafts)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    classPeerNotes(classId)
      .then(setNotes)
      .catch(() => {});
  }, [account, classId]);

  if (account === undefined) return <main className="home"><p className="muted">Loading…</p></main>;
  if (!account) return <main className="home"><p>Please <Link href="/">sign in</Link> first.</p></main>;

  const teacher = role === "teacher";
  const mine = drafts?.filter((d) => d.author === account.id) ?? [];
  const others = drafts?.filter((d) => d.author !== account.id) ?? [];
  const notesOn = (id: string) => notes.filter((n) => n.draft_id === id);

  return (
    <>
      <SiteHeader account={account} role={role} active={teacher ? "teaching" : "projects"} />
      <main className="home wide">
        <div className="row section-head">
          <Link href={teacher ? `/class/${classId}` : "/"} className="small">← {teacher ? "Back to class" : "Back"}</Link>
        </div>
        <h2>Peer review</h2>
        <p className="muted small">
          {teacher
            ? "Drafts your students have shared with the class, and the notes classmates left on them."
            : "Read a classmate's draft and take notes on it the way you do on a reading: highlight a passage, say what the writer is doing there in your own words, then ask a question or make a suggestion. Only the writer and your teacher see your notes."}
        </p>
        {error && <p className="error">{error}</p>}
        {!drafts && !error && <p className="muted">Loading drafts…</p>}
        {drafts && drafts.length === 0 && (
          <p className="small muted">
            No drafts shared yet. A student shares a draft with the <b>Peer review</b> button on the writing screen of a project made for this class.
          </p>
        )}
        {!teacher && mine.length > 0 && (
          <section className="card" style={{ marginBottom: 12 }}>
            <h3 style={{ marginTop: 0 }}>Your shared draft{mine.length > 1 ? "s" : ""}</h3>
            {mine.map((d) => (
              <div className="choice" key={d.id}>
                <div>
                  <b>{d.title || "Untitled"}</b>
                  <div className="small muted">
                    Shared {new Date(d.shared_at).toLocaleString()} · {d.word_count.toLocaleString()} words · {notesOn(d.id).length} notes from classmates
                  </div>
                </div>
                <Link href={`/peer/${classId}/${d.id}`}><button className="primary">See notes</button></Link>
              </div>
            ))}
          </section>
        )}
        {(teacher ? drafts ?? [] : others).length > 0 && (
          <section className="card">
            <h3 style={{ marginTop: 0 }}>{teacher ? "Shared drafts" : "Classmates' drafts"}</h3>
            {(teacher ? drafts ?? [] : others).map((d) => {
              const n = notesOn(d.id);
              const mineHere = n.filter((x) => x.reviewer === account.id).length;
              return (
                <div className="choice" key={d.id}>
                  <div>
                    <b>{d.title || "Untitled"}</b> <span className="muted">by {d.author_name || "a classmate"}</span>
                    <div className="small muted">
                      {d.word_count.toLocaleString()} words · shared {new Date(d.shared_at).toLocaleDateString()}
                      {teacher ? ` · ${n.length} notes` : mineHere ? ` · you left ${mineHere} note${mineHere === 1 ? "" : "s"}` : ""}
                    </div>
                  </div>
                  <Link href={`/peer/${classId}/${d.id}`}><button className={teacher || mineHere ? "" : "primary"}>{teacher ? "Read" : mineHere ? "Continue" : "Review"}</button></Link>
                </div>
              );
            })}
          </section>
        )}
      </main>
    </>
  );
}
