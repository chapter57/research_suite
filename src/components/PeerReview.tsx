"use client";
// Peer review of one shared draft. Reviewers highlight a passage and take a
// note on it with the same moves they use on readings: what the writer is
// doing here in their own words, then a question or suggestion, and tags.
// The writer and the teacher see every note; a reviewer sees their own.
import { EditorState } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet, EditorView } from "@tiptap/pm/view";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { deletePeerNote, getDraft, peerNotes, savePeerNote, type PeerDraft, type PeerNote } from "@/lib/collab";
import { useSession } from "@/lib/cloud";
import { getDocSchema } from "@/lib/schema";
import { newId } from "@/lib/store";
import TagEditor from "./TagEditor";

const SAVE_DELAY = 700;

/** Where a note's passage is in this version of the draft (it may have been re-shared since). */
function anchor(doc: PMNode, n: PeerNote): { from: number; to: number } | null {
  if (n.from_pos == null || n.to_pos == null || !n.quote) return null;
  const max = doc.content.size;
  if (n.to_pos <= max && n.from_pos < n.to_pos && doc.textBetween(n.from_pos, n.to_pos, " ") === n.quote) return { from: n.from_pos, to: n.to_pos };
  let found: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (!node.isTextblock) return true;
    const i = node.textContent.indexOf(n.quote);
    if (i >= 0) found = { from: pos + 1 + i, to: pos + 1 + i + n.quote.length };
    return false;
  });
  return found;
}

export default function PeerReview({ classId, draftId }: { classId: string; draftId: string }) {
  const { account, role } = useSession();
  const [draft, setDraft] = useState<PeerDraft | null | undefined>(undefined);
  const [notes, setNotes] = useState<PeerNote[]>([]);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [pick, setPick] = useState<{ from: number; to: number; quote: string } | null>(null);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    if (!account) return;
    getDraft(draftId)
      .then((d) => setDraft(d))
      .catch((e) => {
        setError(e instanceof Error ? e.message : String(e));
        setDraft(null);
      });
    peerNotes(draftId)
      .then(setNotes)
      .catch(() => {});
  }, [account, draftId]);

  const schema = getDocSchema();
  const doc = useMemo(() => {
    if (!draft?.doc) return null;
    try {
      return schema.nodeFromJSON(draft.doc);
    } catch {
      return null;
    }
  }, [draft, schema]);

  const isWriter = !!account && draft?.author === account.id;
  const canReview = !!account && !!draft && !isWriter && role !== "teacher";

  // ---- The draft, read-only, with highlights ----
  const mountRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const decoRef = useRef<DecorationSet>(DecorationSet.empty);
  const notesRef = useRef(notes);
  notesRef.current = notes;
  useEffect(() => {
    if (!mountRef.current || !doc) return;
    const view = new EditorView(mountRef.current, {
      state: EditorState.create({ schema, doc }),
      editable: () => false,
      decorations: () => decoRef.current,
      handleClickOn: (v, pos) => {
        const hit = notesRef.current.find((n) => {
          const a = anchor(v.state.doc, n);
          return a && pos >= a.from && pos <= a.to;
        });
        if (hit) setSelected(hit.id);
        return false;
      },
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [doc, schema]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !doc) return;
    const decos: Decoration[] = [];
    for (const n of notes) {
      const a = anchor(doc, n);
      if (a) decos.push(Decoration.inline(a.from, a.to, { class: n.id === selected ? "peer-hl on" : "peer-hl" }));
    }
    if (pick) decos.push(Decoration.inline(pick.from, pick.to, { class: "peer-hl picking" }));
    decoRef.current = DecorationSet.create(doc, decos);
    view.updateState(view.state);
  }, [notes, selected, pick, doc]);

  /** After a mouse or keyboard selection in the draft, offer to take a note on it. */
  function readSelection() {
    const view = viewRef.current;
    const sel = window.getSelection();
    if (!view || !sel || sel.isCollapsed || !sel.anchorNode || !sel.focusNode) return setPick(null);
    if (!view.dom.contains(sel.anchorNode) || !view.dom.contains(sel.focusNode)) return setPick(null);
    try {
      const a = view.posAtDOM(sel.anchorNode, sel.anchorOffset);
      const b = view.posAtDOM(sel.focusNode, sel.focusOffset);
      const from = Math.min(a, b);
      const to = Math.max(a, b);
      const quote = view.state.doc.textBetween(from, to, " ").trim();
      setPick(quote ? { from, to, quote } : null);
    } catch {
      setPick(null);
    }
  }

  function saveSoon(n: PeerNote) {
    if (!account) return;
    const t = timers.current.get(n.id);
    if (t) clearTimeout(t);
    timers.current.set(
      n.id,
      setTimeout(() => {
        timers.current.delete(n.id);
        savePeerNote(account, n).catch((e) => setError(e instanceof Error ? e.message : String(e)));
      }, SAVE_DELAY),
    );
  }
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((t) => clearTimeout(t));
  }, []);

  async function addNote(withPassage: boolean) {
    if (!account || !draft) return;
    const now = new Date().toISOString();
    const n: PeerNote = {
      id: newId(),
      draft_id: draft.id,
      class_id: draft.class_id,
      reviewer: account.id,
      reviewer_name: account.name,
      from_pos: withPassage && pick ? pick.from : null,
      to_pos: withPassage && pick ? pick.to : null,
      quote: withPassage && pick ? pick.quote : "",
      gist: "",
      response: "",
      tags: [],
      created_at: now,
      updated_at: now,
    };
    setError("");
    try {
      await savePeerNote(account, n);
      setNotes((all) => [...all, n]);
      setSelected(n.id);
      setPick(null);
      window.getSelection()?.removeAllRanges();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function change(n: PeerNote) {
    setNotes((all) => all.map((x) => (x.id === n.id ? n : x)));
    saveSoon(n);
  }

  async function remove(n: PeerNote) {
    if (!confirm("Delete this note?")) return;
    try {
      await deletePeerNote(n.id);
      setNotes((all) => all.filter((x) => x.id !== n.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  if (account === undefined || (account && draft === undefined)) return <main className="home"><p className="muted">Loading…</p></main>;
  if (!account) return <main className="home"><p>Please <Link href="/">sign in</Link> first.</p></main>;
  if (!draft) return <main className="home"><p className="error">{error || "This draft isn't shared any more."}</p><Link href={`/peer/${classId}`}>Back to peer review</Link></main>;

  const ordered = [...notes].sort((a, b) => (doc ? (anchor(doc, a)?.from ?? 1e9) - (anchor(doc, b)?.from ?? 1e9) : 0) || a.created_at.localeCompare(b.created_at));

  return (
    <div className="reader-app">
      <div className="topbar reader-bar">
        <Link href="/" className="brand">Research Suite</Link> <span className="app-name">Peer review</span>
        <span className="reader-title">{draft.title || "Untitled"}</span>
        <span className="muted small">by {isWriter ? "you" : draft.author_name || "a classmate"} · {draft.word_count.toLocaleString()} words</span>
        <span className="spacer" />
        <Link href={`/peer/${classId}`}><button>All shared drafts</button></Link>
      </div>
      <div className="reader-main">
        <div className="paper-wrap" onMouseUp={canReview ? readSelection : undefined} onKeyUp={canReview ? readSelection : undefined}>
          {doc ? <div className="paper"><div ref={mountRef} /></div> : <p className="error">This draft couldn&apos;t be shown.</p>}
        </div>
        <aside className="reader-notes" aria-label="Notes on this draft">
          <div className="notes-head">
            <h3>{isWriter ? "Notes from classmates" : canReview ? "Your notes" : "Notes"} ({notes.length})</h3>
            <p className="small muted" style={{ margin: "4px 0 0" }}>
              {canReview
                ? "Highlight a passage, then add a note. Say what the writer is doing there in your own words, then ask a question or suggest something. The writer and your teacher see your notes."
                : isWriter
                  ? "What classmates noticed. You can't edit their notes, but you can use them as you revise."
                  : "Every note classmates left on this draft."}
            </p>
          </div>
          {canReview && (
            <div className="row" style={{ gap: 6 }}>
              <button className="primary" disabled={!pick} onClick={() => addNote(true)} title="Take a note on the passage you highlighted">
                Note on highlighted passage
              </button>
              <button onClick={() => addNote(false)}>General note</button>
            </div>
          )}
          {pick && canReview && <blockquote className="note-quote small">{pick.quote.length > 160 ? pick.quote.slice(0, 160) + "…" : pick.quote}</blockquote>}
          {ordered.map((n) => {
            const mine = n.reviewer === account.id;
            const placed = doc ? anchor(doc, n) : null;
            return (
              <article
                key={n.id}
                data-id={n.id}
                className={"note-card clickable" + (selected === n.id ? " selected" : "")}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest("textarea, input, button, .tag-chip")) return;
                  setSelected(n.id);
                  if (placed && viewRef.current) {
                    try {
                      const { node } = viewRef.current.domAtPos(placed.from);
                      (node.nodeType === 3 ? node.parentElement : (node as HTMLElement))?.scrollIntoView({ block: "center", behavior: "smooth" });
                    } catch {
                      /* not rendered */
                    }
                  }
                }}
              >
                <div className="note-meta">
                  <b className="note-who">{mine ? "You" : n.reviewer_name || "A classmate"}</b>
                  {n.quote && !placed && <span title="The writer changed this passage after you noted it">passage changed</span>}
                  <span className="spacer" />
                  {(mine || role === "teacher") && (
                    <button className="ghost small note-del" title="Delete this note" aria-label="Delete this note" onClick={() => remove(n)}>
                      ×
                    </button>
                  )}
                </div>
                {n.quote && <blockquote className="note-quote">{n.quote}</blockquote>}
                {mine ? (
                  <>
                    <textarea
                      className="note-field gist"
                      rows={2}
                      value={n.gist}
                      aria-label="What the writer is doing here"
                      placeholder={n.quote ? "In your own words: what is the writer saying or doing here?" : "What is the draft's main point, in your own words?"}
                      onChange={(e) => change({ ...n, gist: e.target.value })}
                    />
                    <textarea
                      className="note-field response"
                      rows={2}
                      value={n.response}
                      aria-label="Your question or suggestion"
                      placeholder="Your question, suggestion or response…"
                      onChange={(e) => change({ ...n, response: e.target.value })}
                    />
                    <TagEditor tags={n.tags} onChange={(tags) => change({ ...n, tags })} />
                  </>
                ) : (
                  <>
                    {n.gist.trim() && <p className="note-text gist">{n.gist}</p>}
                    {n.response.trim() && <p className="note-text response">{n.response}</p>}
                    {!n.gist.trim() && !n.response.trim() && <p className="note-text muted small">(Highlighted, no note yet.)</p>}
                    <TagEditor tags={n.tags} readOnly />
                  </>
                )}
              </article>
            );
          })}
          {error && <p className="error small">{error}</p>}
        </aside>
      </div>
    </div>
  );
}
