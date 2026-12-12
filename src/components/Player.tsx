"use client";
// Replay & reflect: plays back the writing process and lets the writer pin
// voice or text reflections to moments in it. A teacher reviewing turned-in
// work can pin comments to moments too; the writer sees them in their replay.
import { EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, EditorView } from "@tiptap/pm/view";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { modeById, type ModeId } from "@/lib/coach/modes";
import { buildTimeline, computeStats, countAtTime, formatDuration, ReplayEngine } from "@/lib/replay";
import { getDocSchema } from "@/lib/schema";
import { deleteReflection, getEvents, getSnapshots, getProject, getReflections, newId, putReflection } from "@/lib/store";
import type { AiEvent, Project, RecEvent, Reflection } from "@/lib/types";
import DownloadMenu from "./DownloadMenu";
import TurnInButton from "./TurnInButton";
import { currentAccount, type Account } from "@/lib/cloud";
import { deleteReflectionFromCloud, pullProject, pushProject } from "@/lib/sync";
import { addComment, commentsFor, deleteComment, type ReplayComment } from "@/lib/collab";

const SPEEDS = [1, 2, 4, 8, 16, 32];

// The signed-in account (if any), for uploading reflections.
const accountRef: { current: Account | null } = { current: null };

function upload(projectId: string) {
  const a = accountRef.current;
  if (a) pushProject(projectId, a).catch(() => {});
}

export default function Player({ projectId }: { projectId: string }) {
  const [data, setData] = useState<{ project: Project; events: RecEvent[]; reflections: Reflection[]; snapshots: { seq: number; doc: Record<string, unknown> }[]; account: Account | null } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    (async () => {
      const account = await currentAccount();
      let project = await getProject(projectId);
      if (!project) return setError("Project not found on this device.");
      if (project.owner && project.owner !== account?.id) return setError("This project belongs to another account. Sign in to that account to open it.");
      if (account && project.owner === account.id) {
        await Promise.race([pullProject(projectId, account).catch(() => {}), new Promise((r) => setTimeout(r, 6000))]);
        project = (await getProject(projectId)) ?? project;
      }
      accountRef.current = account;
      const [events, reflections, snapshots] = await Promise.all([getEvents(projectId), getReflections(projectId), getSnapshots(projectId)]);
      setData({ project, events, reflections, snapshots, account });
    })().catch((e) => setError(String(e)));
  }, [projectId]);
  if (error) return <main className="home"><p className="error">{error}</p><Link href="/">Back to projects</Link></main>;
  if (!data) return <main className="home"><p className="muted">Loading recording…</p></main>;
  const { account, ...rest } = data;
  // The writer sees their teacher's comments on their own replay.
  const discuss = account && data.project.owner === account.id ? { account, canComment: false } : undefined;
  return <PlayerInner {...rest} discuss={discuss} />;
}

function fmtClock(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function PlayerInner({
  project,
  events,
  reflections: initialRefs,
  snapshots,
  review,
  discuss,
}: {
  project: Project;
  events: RecEvent[];
  reflections: Reflection[];
  snapshots: { seq: number; doc: Record<string, unknown> }[];
  /** Instructor reviewing turned-in work: read-only, loaded from the cloud. */
  review?: { banner: React.ReactNode; backHref: string };
  /** Teacher comments: shown when set; a teacher reviewing (canComment) can add them. */
  discuss?: { account: Account; classId?: string; canComment: boolean };
}) {
  const schema = getDocSchema();
  const engine = useMemo(() => {
    const e = new ReplayEngine(schema, events);
    for (const s of snapshots) {
      if (s.seq > events.length) continue;
      try {
        e.seed(s.seq, schema.nodeFromJSON(s.doc));
      } catch {
        /* ignore an unreadable snapshot; the engine replays instead */
      }
    }
    return e;
  }, [schema, events, snapshots]);
  const timeline = useMemo(() => buildTimeline(events), [events]);
  const stats = useMemo(() => computeStats(events), [events]);
  const readOnly = !!project.imported || !!review;

  // Session number for each event index.
  const sessionOf = useMemo(() => {
    let n = 0;
    return events.map((e) => (e.type === "session" ? ++n : n));
  }, [events]);
  const aiIdx = useMemo(() => events.flatMap((e, i) => (e.type === "ai" ? [i] : [])), [events]);

  const [refs, setRefs] = useState(initialRefs);
  const [pos, setPos] = useState(timeline.total);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(4);
  const [pauseAtNotes, setPauseAtNotes] = useState(true);
  const [activeNote, setActiveNote] = useState<string | null>(null);

  // ---- Teacher comments ----
  const [comments, setComments] = useState<ReplayComment[]>([]);
  const [commentText, setCommentText] = useState("");
  const [commentError, setCommentError] = useState("");
  const [savingComment, setSavingComment] = useState(false);
  const commentsRef = useRef(comments);
  commentsRef.current = comments;
  useEffect(() => {
    if (!discuss) return;
    // Quietly show nothing if comments aren't set up in the database yet.
    commentsFor(project.id)
      .then((list) => setComments(list.filter((c) => c.at <= events.length)))
      .catch(() => {});
  }, [discuss?.account.id, project.id, events.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const posRef = useRef(pos);
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const pauseRef = useRef(pauseAtNotes);
  pauseRef.current = pauseAtNotes;
  const refsRef = useRef(refs);
  refsRef.current = refs;

  const count = countAtTime(timeline.times, pos);
  const anchorTime = (at: number) => (at <= 0 ? 0 : timeline.times[at - 1]);

  const audioUrls = useMemo(() => {
    const m = new Map<string, string>();
    refs.forEach((r) => r.audio && m.set(r.id, URL.createObjectURL(r.audio)));
    return m;
  }, [refs]);
  useEffect(() => () => audioUrls.forEach((u) => URL.revokeObjectURL(u)), [audioUrls]);

  // ---- Document view ----
  const mountRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const decoRef = useRef<DecorationSet>(DecorationSet.empty);
  useEffect(() => {
    if (!mountRef.current) return;
    const view = new EditorView(mountRef.current, {
      state: EditorState.create({ schema }),
      editable: () => false,
      decorations: () => decoRef.current,
    });
    viewRef.current = view;
    return () => view.destroy();
  }, [schema]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const { doc, range } = engine.frameAt(count);
    const decos: Decoration[] = [];
    if (range) {
      const max = doc.content.size;
      const from = Math.max(0, Math.min(range.from, max));
      const to = Math.max(from, Math.min(range.to, max));
      if (to > from) decos.push(Decoration.inline(from, to, { class: "fresh" }));
      else
        decos.push(
          Decoration.widget(from, () => {
            const s = document.createElement("span");
            s.className = "caret";
            return s;
          }),
        );
    }
    decoRef.current = DecorationSet.create(doc, decos);
    view.updateState(EditorState.create({ schema, doc }));
    if (range && playing) {
      try {
        const { node } = view.domAtPos(Math.min(range.from, doc.content.size));
        const el = node.nodeType === 3 ? node.parentElement : (node as HTMLElement);
        el?.scrollIntoView({ block: "nearest" });
      } catch {
        /* position not rendered */
      }
    }
  }, [count, engine, schema, playing]);

  // ---- Playback loop ----
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = posRef.current;
      // Frame timestamps can be slightly earlier than when playback (re)started;
      // never step backward, or a just-shown reflection would be hit again.
      let np = Math.min(timeline.total, p + Math.max(0, now - last) * speedRef.current);
      last = now;
      let stopAt: Reflection | null = null;
      let stopLabel = "Reflection";
      if (pauseRef.current) {
        for (const r of refsRef.current) {
          const at = anchorTime(r.at);
          if (at > p && at <= np) {
            stopAt = r;
            np = at;
            break;
          }
        }
        for (const c of commentsRef.current) {
          const at = anchorTime(c.at);
          if (at > p && at <= np && (!stopAt || at < np)) {
            stopAt = { id: c.id, projectId: c.project_id, at: c.at, kind: "text", text: c.text, createdAt: 0 };
            stopLabel = `Comment from ${c.author_name || "your teacher"}`;
            np = at;
          }
        }
      }
      posRef.current = np;
      setPos(np);
      if (stopAt) {
        setPlaying(false);
        setActiveNote(stopAt.id);
        holdAt(stopAt, stopLabel);
        return;
      }
      if (np >= timeline.total) {
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, timeline, audioUrls]);

  // ---- Pausing at a reflection ----
  // The note is shown over the paper. Text notes stay up long enough to read,
  // voice notes until they finish; then playback continues by itself.
  const [hold, setHold] = useState<{ note: Reflection; resumeAt: number | null; voice: boolean; label: string } | null>(null);
  const holdAudio = useRef<HTMLAudioElement | null>(null);
  const [now, setNow] = useState(() => Date.now());

  function stopHoldAudio() {
    if (holdAudio.current) {
      holdAudio.current.onended = null;
      holdAudio.current.pause();
      holdAudio.current = null;
    }
  }
  function holdAt(r: Reflection, label = "Reflection") {
    stopHoldAudio();
    const url = audioUrls.get(r.id);
    if (url) {
      const a = new Audio(url);
      holdAudio.current = a;
      a.onended = () => continuePlaying();
      setHold({ note: r, resumeAt: null, voice: true, label });
      a.play().catch(() => setHold({ note: r, resumeAt: Date.now() + 4000, voice: true, label }));
    } else {
      const readMs = Math.min(15000, Math.max(4000, 2500 + (r.text?.length ?? 0) * 50));
      setHold({ note: r, resumeAt: Date.now() + readMs, voice: false, label });
    }
  }
  function clearHold() {
    stopHoldAudio();
    setHold(null);
  }
  function continuePlaying() {
    clearHold();
    setActiveNote(null);
    setPlaying(true);
  }
  function stayHere() {
    stopHoldAudio();
    setHold((h) => (h ? { ...h, resumeAt: null, voice: false } : h));
  }
  useEffect(() => {
    if (!hold?.resumeAt) return;
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= hold.resumeAt!) continuePlaying();
    }, 200);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold]);
  useEffect(() => () => stopHoldAudio(), []);

  function seek(ms: number) {
    clearHold();
    posRef.current = ms;
    setPos(ms);
    setActiveNote(null);
  }
  function togglePlay() {
    if (hold) return continuePlaying();
    if (!playing && posRef.current >= timeline.total) seek(0);
    setActiveNote(null);
    setPlaying((v) => !v);
  }

  // ---- Reflections ----
  const [noteText, setNoteText] = useState("");
  const [recording, setRecording] = useState<{ rec: MediaRecorder; started: number } | null>(null);
  const [micError, setMicError] = useState("");

  async function addTextNote() {
    if (!noteText.trim()) return;
    const r: Reflection = { id: newId(), projectId: project.id, at: count, kind: "text", text: noteText.trim(), createdAt: Date.now() };
    await putReflection(r);
    upload(project.id);
    setRefs((rs) => [...rs, r].sort((a, b) => a.at - b.at));
    setNoteText("");
  }

  async function startVoice() {
    setMicError("");
    setPlaying(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const at = count;
      const started = Date.now();
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const audio = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        const r: Reflection = {
          id: newId(), projectId: project.id, at, kind: "audio", audio,
          text: noteText.trim() || undefined, durationMs: Date.now() - started, createdAt: Date.now(),
        };
        await putReflection(r);
        upload(project.id);
        setRefs((rs) => [...rs, r].sort((a, b) => a.at - b.at));
        setNoteText("");
      };
      rec.start();
      setRecording({ rec, started });
    } catch {
      setMicError("Couldn't use the microphone. Check your browser's permission settings.");
    }
  }
  function stopVoice() {
    recording?.rec.stop();
    setRecording(null);
  }
  async function removeNote(id: string) {
    if (!confirm("Delete this reflection?")) return;
    await deleteReflection(id);
    if (accountRef.current && project.owner === accountRef.current.id) deleteReflectionFromCloud(id).catch(() => {});
    setRefs((rs) => rs.filter((r) => r.id !== id));
  }

  async function addTeacherComment() {
    if (!discuss?.classId || !commentText.trim()) return;
    setCommentError("");
    setSavingComment(true);
    try {
      const c = await addComment(discuss.account, discuss.classId, project.id, count, commentText);
      setComments((all) => [...all, c].sort((a, b) => a.at - b.at));
      setCommentText("");
    } catch (e) {
      setCommentError(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingComment(false);
    }
  }
  async function removeComment(id: string) {
    try {
      await deleteComment(id);
      setComments((all) => all.filter((c) => c.id !== id));
    } catch (e) {
      setCommentError(e instanceof Error ? e.message : String(e));
    }
  }

  // ---- Derived display ----
  const moment = count > 0 ? events[count - 1] : null;
  const lastAi = [...aiIdx].reverse().find((i) => i < count);
  const lastAiEvent = lastAi !== undefined ? (events[lastAi] as AiEvent) : null;
  const total = timeline.total || 1;
  const pct = (ms: number) => `${(ms / total) * 100}%`;
  const markers = useMemo(
    () =>
      events.flatMap((e, i) => {
        if (e.type === "session" && i > 0) return [{ k: `s${i}`, cls: "session", t: timeline.times[i] }];
        if (e.type === "ai") return [{ k: `a${i}`, cls: "ai", t: timeline.times[i] }];
        if (e.type === "reset" && e.reason === "private") return [{ k: `r${i}`, cls: "private", t: timeline.times[i] }];
        if (e.type === "steps" && (e.ui === "paste" || e.ui === "drop") && (e.inserted ?? 0) > 20) return [{ k: `p${i}`, cls: "paste", t: timeline.times[i] }];
        if (e.type === "steps" && e.ui === "insert") return [{ k: `n${i}`, cls: "insert", t: timeline.times[i] }];
        return [];
      }),
    [events, timeline],
  );

  return (
    <>
      <div className="topbar">
        <Link href="/" className="brand">Research Suite</Link>
        <strong>{project.title}</strong>
        <span className="muted small">Replay &amp; reflect</span>
        <span className="spacer" />
        {!readOnly && <Link href={`/write/${project.id}`}><button>Back to writing</button></Link>}
        {!readOnly && <TurnInButton projectId={project.id} />}
        {review ? <Link href={review.backHref}><button>Back to class</button></Link> : <DownloadMenu projectId={project.id} />}
      </div>
      {review ? (
        <div className="banner">{review.banner}</div>
      ) : (
        readOnly && (
          <div className="banner">
            Viewing a shared recording{project.author ? ` from ${project.author}` : ""}. Reflections are shown as the writer recorded them.
          </div>
        )
      )}
      <div className="replay">
        <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <div className="paper-wrap" style={{ flex: 1 }}>
            {events.length === 0 ? (
              <p className="muted" style={{ textAlign: "center" }}>Nothing recorded yet. Write something first, then come back to replay it.</p>
            ) : (
              <div className="paper-stage">
                <div className="paper"><div ref={mountRef} /></div>
                {hold && (
                  <div className="note-overlay" role="status">
                    <div className="note-overlay-label">{hold.voice ? `${hold.label} · voice note playing` : hold.label}</div>
                    {hold.note.text && <div className="note-overlay-text">{hold.note.text}</div>}
                    <div className="row" style={{ marginTop: 10 }}>
                      <span className="small" style={{ opacity: 0.8 }}>
                        {hold.resumeAt
                          ? `Continuing in ${Math.max(1, Math.ceil((hold.resumeAt - now) / 1000))}s`
                          : hold.voice
                            ? "Continues when the voice note ends"
                            : "Paused here"}
                      </span>
                      <span className="spacer" />
                      {(hold.resumeAt || hold.voice) && <button className="ghost on-dark" onClick={stayHere}>Stay here</button>}
                      <button className="on-dark" onClick={continuePlaying}>Continue ▶</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          {events.length > 0 && (
            <div className="controls">
              <div className="scrub">
                {markers.map((m) => <span key={m.k} className={`marker ${m.cls}`} style={{ left: pct(m.t) }} />)}
                {refs.map((r) => <span key={r.id} className="marker note" style={{ left: pct(anchorTime(r.at)) }} />)}
                {comments.map((c) => <span key={c.id} className="marker comment" style={{ left: pct(anchorTime(c.at)) }} title={`Comment from ${c.author_name || "teacher"}`} />)}
                <input type="range" min={0} max={timeline.total} step="any" value={pos} onChange={(e) => seek(Number(e.target.value))} aria-label="Timeline" />
              </div>
              <div className="row">
                <button className="primary" onClick={togglePlay} style={{ minWidth: 80 }}>{playing ? "Pause" : "Play"}</button>
                <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Speed">
                  {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
                </select>
                <span className="small muted">
                  {fmtClock(pos / speed)} / {fmtClock(timeline.total / speed)}
                  {moment && <> · Session {sessionOf[count - 1]} · {new Date(moment.t).toLocaleString()}</>}
                </span>
                <span className="spacer" />
                <label className="small row" style={{ gap: 4 }}>
                  <input type="checkbox" checked={pauseAtNotes} onChange={(e) => setPauseAtNotes(e.target.checked)} /> Stop at {comments.length ? "notes" : "reflections"}
                </label>
              </div>
              <div className="legend">
                <span><i style={{ background: "var(--note)" }} />Reflection</span>
                <span><i style={{ background: "var(--coach)" }} />AI coach</span>
                <span><i style={{ background: "var(--paste)" }} />Paste</span>
                {stats.inserts > 0 && <span><i style={{ background: "var(--source)" }} />From reading notes</span>}
                {comments.length > 0 && <span><i style={{ background: "var(--comment)" }} />Teacher comment</span>}
                <span><i style={{ background: "var(--muted)" }} />New session</span>
                {stats.privateGaps > 0 && <span><i style={{ background: "var(--danger)" }} />Private writing</span>}
              </div>
            </div>
          )}
        </div>

        <aside className="side">
          {!readOnly && events.length > 0 && (
            <section>
              <h2>Reflect on this moment</h2>
              <p className="small muted" style={{ marginTop: 0 }}>
                Pause where something interesting happened. What were you thinking? Why did you change it?
              </p>
              <textarea rows={3} value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Type a reflection (or a caption for a voice note)…" />
              <div className="row" style={{ marginTop: 6 }}>
                <button onClick={addTextNote} disabled={!noteText.trim() || !!recording}>Pin text note</button>
                {recording ? (
                  <button className="on" onClick={stopVoice}>■ Stop recording</button>
                ) : (
                  <button onClick={startVoice}>● Record voice note</button>
                )}
              </div>
              {micError && <p className="error">{micError}</p>}
            </section>
          )}

          {discuss?.canComment && events.length > 0 && (
            <section>
              <h2>Comment on this moment</h2>
              <p className="small muted" style={{ marginTop: 0 }}>
                Pause where you want to say something about the process. The student sees it at this point in their replay.
              </p>
              <textarea rows={3} value={commentText} onChange={(e) => setCommentText(e.target.value)} placeholder="Your comment…" />
              <div className="row" style={{ marginTop: 6 }}>
                <button onClick={addTeacherComment} disabled={!commentText.trim() || savingComment || !discuss.classId}>
                  {savingComment ? "Saving…" : "Pin comment"}
                </button>
              </div>
              {commentError && <p className="error small">{commentError}</p>}
            </section>
          )}

          {comments.length > 0 && (
            <section>
              <h2>Teacher comments ({comments.length})</h2>
              <div style={{ display: "grid", gap: 8 }}>
                {comments.map((c) => (
                  <div key={c.id} className="note-item comment-item">
                    <div className="row small">
                      <button className="ghost small" onClick={() => seek(anchorTime(c.at))}>
                        ⏵ {c.at > 0 && events[c.at - 1] ? `Session ${sessionOf[c.at - 1]}, ${new Date(events[c.at - 1].t).toLocaleString()}` : "Start"}
                      </button>
                      <span className="spacer" />
                      {discuss?.account.id === c.author && (
                        <button className="ghost small" onClick={() => removeComment(c.id)} aria-label="Delete comment">✕</button>
                      )}
                    </div>
                    <div className="small muted">{c.author_name || "Teacher"}</div>
                    <div style={{ whiteSpace: "pre-wrap" }}>{c.text}</div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section>
            <h2>Reflections ({refs.length})</h2>
            {refs.length === 0 && <p className="small muted">None yet.</p>}
            <div style={{ display: "grid", gap: 8 }}>
              {refs.map((r) => (
                <div key={r.id} className={`note-item ${activeNote === r.id ? "active" : ""}`}>
                  <div className="row small">
                    <button className="ghost small" onClick={() => seek(anchorTime(r.at))}>
                      ⏵ {r.at > 0 ? `Session ${sessionOf[r.at - 1]}, ${new Date(events[r.at - 1].t).toLocaleString()}` : "Start"}
                    </button>
                    <span className="spacer" />
                    {!readOnly && <button className="ghost small" onClick={() => removeNote(r.id)} aria-label="Delete reflection">✕</button>}
                  </div>
                  {r.text && <div style={{ whiteSpace: "pre-wrap" }}>{r.text}</div>}
                  {r.audio && <audio controls src={audioUrls.get(r.id)} />}
                </div>
              ))}
            </div>
          </section>

          {lastAiEvent && (
            <section>
              <h2>Latest coach exchange</h2>
              <div className="ai-card">
                <div className="small muted">{modeById[lastAiEvent.mode as ModeId]?.label ?? lastAiEvent.mode} · {new Date(lastAiEvent.t).toLocaleString()}</div>
                <p style={{ margin: "6px 0" }}><b>Asked:</b> {lastAiEvent.question}</p>
                <div><b>Coach:</b> {lastAiEvent.answer}</div>
              </div>
            </section>
          )}

          <section>
            <h2>Process at a glance</h2>
            <div className="stats">
              <div className="stat"><b>{stats.sessions}</b><span>writing sessions</span></div>
              <div className="stat"><b>{formatDuration(stats.activeMs)}</b><span>active writing time</span></div>
              <div className="stat"><b>{stats.typedChars.toLocaleString()}</b><span>characters typed</span></div>
              <div className="stat"><b>{stats.pastedChars.toLocaleString()}</b><span>characters pasted ({stats.pastes} pastes)</span></div>
              {stats.inserts > 0 && <div className="stat"><b>{stats.sourceInserts}</b><span>passages from reading notes</span></div>}
              <div className="stat"><b>{stats.aiExchanges}</b><span>coach exchanges</span></div>
              <div className="stat"><b>{formatDuration(stats.spanMs)}</b><span>first to last edit</span></div>
            </div>
            {stats.privateGaps > 0 && <p className="small muted">Includes {stats.privateGaps} stretch(es) of private writing, shown as jumps.</p>}
          </section>
        </aside>
      </div>
    </>
  );
}
