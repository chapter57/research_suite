"use client";
// The writing screen: editor + process recorder + coach panel.
import { Extension, type JSONContent } from "@tiptap/core";
import Placeholder from "@tiptap/extension-placeholder";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { course } from "@/config/course";
import { ReplayEngine, wordCount } from "@/lib/replay";
import { getDocSchema, schemaExtensions } from "@/lib/schema";
import { currentAccount, type Account } from "@/lib/cloud";
import { pullProject, pushProject } from "@/lib/sync";
import { MERGE_GAP_MS, mergeTyping, startTyping, stepsToJSON, type PendingTyping } from "@/lib/compact";
import { appendEvents, getEvents, getEventsFrom, getProject, latestSnapshot, putProject, putSnapshot } from "@/lib/store";
import type { AiEvent, InsertVia, Project, RecEvent } from "@/lib/types";
import { classReadings, notesOf } from "@/lib/readings";
import type { ReadingNote } from "@/lib/reading/notes";
import { planInsert, worksCited, type InsertKind } from "@/lib/reading/cite";
import type { OutlinePoint } from "@/lib/outline";
import { checkSources, type CheckBlock, type Flag } from "@/lib/sourceCheck";
import { reportProgress } from "@/lib/collab";
import CoachPanel from "./CoachPanel";
import CheckPanel from "./CheckPanel";
import OutlinePanel from "./OutlinePanel";
import PeerShareButton from "./PeerShareButton";
import SourcesPanel, { type NotesState } from "./SourcesPanel";
import DownloadMenu from "./DownloadMenu";
import TurnInButton from "./TurnInButton";

export default function Writer({ projectId }: { projectId: string }) {
  const [loaded, setLoaded] = useState<{ project: Project; doc: PMNode; seq: number; snapSeq: number; failures: number; account: Account | null } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      const account = await currentAccount();
      let project = await getProject(projectId);
      if (!project) return setError("Project not found on this device.");
      if (project.imported) return setError("This is a shared recording. It can be replayed but not edited.");
      if (project.owner && project.owner !== account?.id) return setError("This project belongs to another account. Sign in to that account to open it.");
      if (account && project.owner === account.id) {
        // Bring in anything written on another computer (but don't wait forever if offline).
        await Promise.race([pullProject(projectId, account).catch(() => {}), new Promise((r) => setTimeout(r, 6000))]);
        project = (await getProject(projectId)) ?? project;
      }
      const schema = getDocSchema();
      // Open from the latest snapshot and replay only what came after it.
      const snap = await latestSnapshot(projectId);
      if (snap) {
        try {
          const base = schema.nodeFromJSON(snap.doc);
          const tail = await getEventsFrom(projectId, snap.seq);
          const engine = new ReplayEngine(schema, tail, 200, base);
          const doc = engine.final();
          return setLoaded({ project, doc, seq: snap.seq + tail.length, snapSeq: snap.seq, failures: engine.failures, account });
        } catch (e) {
          console.warn("Snapshot unusable; replaying the full recording", e);
        }
      }
      const events = await getEvents(projectId);
      const engine = new ReplayEngine(schema, events);
      const doc = engine.final();
      setLoaded({ project, doc, seq: events.length, snapSeq: 0, failures: engine.failures, account });
    })().catch((e) => setError(String(e)));
  }, [projectId]);

  if (error) return <main className="home"><p className="error">{error}</p><Link href="/">Back to projects</Link></main>;
  if (!loaded) return <main className="home"><p className="muted">Opening project…</p></main>;
  return <WriterInner {...loaded} />;
}

function insertedChars(tr: Transaction): number {
  let n = 0;
  for (const step of tr.steps) {
    const slice = (step as unknown as { slice?: { content: PMNode["content"] } }).slice;
    if (slice) n += slice.content.textBetween(0, slice.content.size, "\n").length;
  }
  return n;
}

/** Highlights for the source check (not part of the document or the recording). */
const checkKey = new PluginKey<DecorationSet>("sourceCheck");
const CheckHighlights = Extension.create({
  name: "sourceCheckHighlights",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: checkKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, set) => (tr.getMeta(checkKey) as DecorationSet | undefined) ?? set.map(tr.mapping, tr.doc),
        },
        props: { decorations: (state) => checkKey.getState(state) },
      }),
    ];
  },
});

/** The draft's text blocks, for the source check. Positions: block start + character offset. */
function checkBlocks(doc: PMNode): { blocks: CheckBlock[]; starts: number[] } {
  const blocks: CheckBlock[] = [];
  const starts: number[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const $pos = doc.resolve(pos);
    let kind: CheckBlock["kind"] = node.type.name === "heading" ? "heading" : "paragraph";
    for (let d = $pos.depth; d > 0; d--) {
      const t = $pos.node(d).type.name;
      if (t === "blockquote") kind = "quote";
      else if (t === "listItem" && kind === "paragraph") kind = "list";
    }
    const linked: [number, number][] = [];
    node.forEach((child, offset) => {
      if (child.marks.some((m) => m.type.name === "source")) linked.push([offset, offset + child.nodeSize]);
    });
    blocks.push({ text: node.textBetween(0, node.content.size, undefined, "\n"), kind, linked });
    starts.push(pos + 1);
    return false;
  });
  return { blocks, starts };
}

/** Readings the draft cites through links to reading notes. */
function citedReadingIds(doc: PMNode): string[] {
  const ids = new Set<string>();
  doc.descendants((n) => {
    for (const m of n.marks) if (m.type.name === "source" && m.attrs.reading) ids.add(m.attrs.reading as string);
  });
  return [...ids];
}

type Panel = "coach" | "sources" | "outline" | "check" | null;

/** Report class progress at most this often while writing. */
const PROGRESS_EVERY_MS = 2 * 60 * 1000;

/** Transaction meta naming where suite-inserted text came from. */
const INSERT_META = "rsInsert";

/** Save a snapshot of the document after this many new events. */
const SNAPSHOT_EVERY = 400;

type Entry = { e: RecEvent; doc: PMNode };

function WriterInner({
  project: initial,
  doc,
  seq: initialSeq,
  snapSeq,
  failures,
  account,
}: {
  project: Project;
  doc: PMNode;
  seq: number;
  snapSeq: number;
  failures: number;
  account: Account | null;
}) {
  const project = useRef<Project>(initial);
  const [title, setTitle] = useState(initial.title);
  const [words, setWords] = useState(initial.wordCount);
  const [panel, setPanel] = useState<Panel>(course.aiAvailable && course.aiOnByDefault ? "coach" : null);
  const [coachUsed, setCoachUsed] = useState(panel === "coach");
  const coachOn = panel === "coach";
  const togglePanel = (p: Exclude<Panel, null>) => {
    if (p === "coach") setCoachUsed(true);
    setPanel((cur) => (cur === p ? null : p));
  };
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [cloudState, setCloudState] = useState<"off" | "synced" | "pending" | "offline">(account ? "synced" : "off");

  // ---- Cloud upload (background, every few seconds while writing) ----
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastProgress = useRef(0);
  const pushNow = useCallback(() => {
    if (!account) return;
    if (pushTimer.current) clearTimeout(pushTimer.current);
    pushTimer.current = null;
    pushProject(initial.id, account)
      .then(() => {
        setCloudState((s) => (s === "pending" && pushTimer.current ? s : "synced"));
        if (initial.classId && Date.now() - lastProgress.current > PROGRESS_EVERY_MS) {
          lastProgress.current = Date.now();
          reportProgress(initial.id, account).catch(() => {});
        }
      })
      .catch(() => setCloudState("offline"));
  }, [account, initial.id, initial.classId]);
  const pushSoon = useCallback(() => {
    if (!account) return;
    setCloudState((s) => (s === "offline" ? s : "pending"));
    if (!pushTimer.current) pushTimer.current = setTimeout(pushNow, 8000);
  }, [account, pushNow]);
  const pushSoonRef = useRef(pushSoon);
  pushSoonRef.current = pushSoon;

  // ---- Recorder ----
  // Finished events wait in `buffer` until they are written to storage. Plain
  // typing collects in `pending` and becomes one event per word. Each entry
  // keeps the document as it stood after that event, for snapshots.
  const buffer = useRef<Entry[]>([]);
  const pending = useRef<{ typing: PendingTyping; doc: PMNode } | null>(null);
  const loggedDoc = useRef<PMNode>(doc); // the document the recording describes so far
  const seq = useRef(initialSeq);
  const lastSnap = useRef(snapSeq);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorRef = useRef<Editor | null>(null);
  // Latest document, kept outside the editor so saving still works after it closes.
  const latestDoc = useRef<PMNode | null>(null);

  /** Something typed or recorded hasn't reached storage yet. */
  const unsaved = useRef(false);

  const closePending = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    buffer.current.push({ e: { type: "steps", t: p.typing.t, steps: stepsToJSON(p.typing.steps), inserted: p.typing.inserted }, doc: p.doc });
  }, []);

  const schedule = useRef<() => void>(() => {});
  const saveInRef = useRef<(delay: number) => void>(() => {});

  /** Write recorded events to storage. `force` also closes the word being typed. */
  const flush = useCallback(
    (force = false) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (pending.current && (force || Date.now() - pending.current.typing.t > MERGE_GAP_MS)) closePending();
      chain.current = chain.current.then(async () => {
        const batch = buffer.current;
        buffer.current = [];
        try {
          if (batch.length) {
            await appendEvents(project.current.id, seq.current, batch.map((b) => b.e));
            seq.current += batch.length;
            const after = batch[batch.length - 1].doc;
            if (seq.current - lastSnap.current >= SNAPSHOT_EVERY || (force && seq.current > lastSnap.current)) {
              await putSnapshot(project.current.id, seq.current, after.toJSON() as Record<string, unknown>);
              lastSnap.current = seq.current;
            }
          }
          // Save the word still being typed in the next slot. If more letters
          // are added, the same slot is overwritten, so nothing is lost if the
          // page closes mid-word.
          const p = pending.current;
          if (p) {
            await appendEvents(project.current.id, seq.current, [
              { type: "steps", t: p.typing.t, steps: stepsToJSON(p.typing.steps), inserted: p.typing.inserted },
            ]);
          }
          const stored = await getProject(project.current.id);
          if (stored) project.current = { ...stored, title: project.current.title };
          const latest = latestDoc.current;
          if (latest) {
            project.current = {
              ...project.current,
              doc: latest.toJSON() as Record<string, unknown>,
              wordCount: wordCount(latest.textBetween(0, latest.content.size, "\n", " ")),
              eventCount: seq.current,
              updatedAt: Date.now(),
            };
          }
          await putProject(project.current);
          pushSoonRef.current();
          unsaved.current = buffer.current.length > 0;
          setSaveState(buffer.current.length ? "saving" : "saved");
        } catch (e) {
          console.error(e);
          buffer.current = [...batch, ...buffer.current];
          setSaveState("error");
        }
        if (buffer.current.length) schedule.current();
        // Close the word once typing pauses, so it becomes a finished event.
        else if (pending.current) saveInRef.current(MERGE_GAP_MS + 100);
      });
      return chain.current;
    },
    [closePending],
  );
  const timerDue = useRef(0);
  /** Run a save at `delay` ms from now, unless one is already due sooner. */
  const saveIn = useCallback(
    (delay: number) => {
      const due = Date.now() + delay;
      if (timer.current && timerDue.current <= due) return;
      if (timer.current) clearTimeout(timer.current);
      timerDue.current = due;
      timer.current = setTimeout(() => flush(), delay);
    },
    [flush],
  );
  saveInRef.current = saveIn;
  schedule.current = () => {
    unsaved.current = true;
    saveIn(400);
  };
  const flushAll = useCallback(() => flush(true), [flush]);

  /** Record a finished event; `after` is the document once it has happened. */
  const record = useCallback(
    (e: RecEvent, after?: PMNode) => {
      closePending();
      if (after) loggedDoc.current = after;
      buffer.current.push({ e, doc: loggedDoc.current });
      // A "session started" marker alone isn't worth a leave-page warning.
      if (e.type === "session") saveInRef.current(400);
      else {
        setSaveState("saving");
        schedule.current();
      }
    },
    [closePending],
  );

  // ---- Reading notes (Sources and Outline panels) ----
  const classId = initial.classId;
  const [notesState, setNotesState] = useState<NotesState>({ notes: [], readings: [], loading: false, error: "" });
  const [focusNote, setFocusNote] = useState<string | null>(null);
  const notesAsked = useRef(false);
  const loadNotes = useCallback(() => {
    if (!classId || !account) return;
    setNotesState((s) => ({ ...s, loading: true, error: "" }));
    Promise.all([classReadings(classId), notesOf(classId, account.id)])
      .then(([readings, notes]) => setNotesState({ readings, notes, loading: false, error: "" }))
      .catch((e) => setNotesState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : String(e) })));
  }, [classId, account]);
  useEffect(() => {
    if ((panel === "sources" || panel === "outline") && !notesAsked.current) {
      notesAsked.current = true;
      loadNotes();
    }
  }, [panel, loadNotes]);
  /** Show a reading note in the Sources panel (from a click on linked text). */
  const openNoteRef = useRef<(id: string) => void>(() => {});
  openNoteRef.current = (id: string) => {
    // Don't swap away from another panel the student is using; the dotted underline still shows the link.
    if (panel && panel !== "sources") return;
    setPanel("sources");
    setFocusNote(null);
    setTimeout(() => setFocusNote(id), 0);
  };

  const editor = useEditor({
    extensions: [...schemaExtensions, CheckHighlights, Placeholder.configure({ placeholder: "Start writing. Your process is being recorded for your own reflection." })],
    content: doc.toJSON(),
    editorProps: {
      // Clicking a passage that came from a reading note shows that note.
      handleClick: (view, pos) => {
        const m = view.state.doc.resolve(pos).marks().find((x) => x.type.name === "source");
        if (m?.attrs.note) openNoteRef.current(m.attrs.note as string);
        return false;
      },
    },
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    onTransaction: ({ transaction, editor: ed }) => {
      if (!transaction.docChanged) return;
      latestDoc.current = transaction.doc;
      setWords(wordCount(ed.getText()));
      const ui = transaction.getMeta("uiEvent") as "paste" | "cut" | "drop" | undefined;
      const via = transaction.getMeta(INSERT_META) as InsertVia | undefined;
      const now = Date.now();
      const inserted = insertedChars(transaction);
      if (via) {
        record({ type: "steps", t: now, steps: stepsToJSON(transaction.steps), ui: "insert", via, inserted }, transaction.doc);
        return;
      }
      if (ui) {
        record({ type: "steps", t: now, steps: stepsToJSON(transaction.steps), ui, inserted }, transaction.doc);
        return;
      }
      // Plain typing: fold into the current word when possible.
      const p = pending.current;
      if (p && mergeTyping(p.typing, now, transaction.steps, inserted)) {
        p.doc = transaction.doc;
      } else {
        closePending();
        pending.current = { typing: startTyping(now, transaction.steps, inserted), doc: transaction.doc };
      }
      loggedDoc.current = transaction.doc;
      setSaveState("saving");
      schedule.current();
    },
  });

  // Session start, and a consistency check between the log and the editor.
  useEffect(() => {
    if (!editor) return;
    editorRef.current = editor;
    record({ type: "session", t: Date.now() });
    // Compare content, not objects: the editor builds its own copy of the schema.
    if (failures > 0 || JSON.stringify(editor.state.doc.toJSON()) !== JSON.stringify(doc.toJSON())) {
      record({ type: "reset", t: Date.now(), doc: editor.getJSON() as Record<string, unknown>, reason: "repair" }, editor.state.doc);
    }
    const onHide = () => {
      if (document.visibilityState === "hidden") flushAll().then(() => pushNow());
    };
    // If the page is closed in the split second before a save finishes, ask first.
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!unsaved.current) return;
      flushAll();
      e.preventDefault();
      e.returnValue = "";
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flushAll);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flushAll);
      window.removeEventListener("beforeunload", onBeforeUnload);
      flushAll()
        .then(() => pushNow())
        .then(() => {
          if (initial.classId && account) reportProgress(initial.id, account).catch(() => {});
        });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  function saveTitle(t: string) {
    project.current = { ...project.current, title: t.trim() || "Untitled project" };
    flush();
  }

  const logExchange = useCallback((e: Omit<AiEvent, "type" | "t">) => record({ type: "ai", t: Date.now(), ...e }), [record]);

  const getExcerpt = useCallback((scope: "selection" | "paragraph" | "draft"): string => {
    const ed = editorRef.current;
    if (!ed) return "";
    const { from, to, $from } = ed.state.selection;
    if (scope === "selection") return from === to ? "" : ed.state.doc.textBetween(from, to, "\n");
    if (scope === "paragraph") return $from.parent.textContent;
    return ed.getText().slice(0, course.maxExcerptChars);
  }, []);

  // ---- Putting notes, the outline and Works Cited into the draft ----
  /** Insert content as one recorded step marked as coming from the suite, not typed or pasted. */
  const insertWith = (via: InsertVia, content: JSONContent[], at?: number) => {
    const ed = editorRef.current;
    if (!ed) return;
    const c = ed
      .chain()
      .focus()
      .command(({ tr }) => {
        tr.setMeta(INSERT_META, via);
        return true;
      });
    (at === undefined ? c.insertContent(content) : c.insertContentAt(at, content)).scrollIntoView().run();
  };

  const insertNote = (kind: InsertKind, note: ReadingNote) => {
    const r = notesState.readings.find((x) => x.id === note.reading_id);
    if (!r) return;
    const plan = planInsert(kind, note, r);
    const mark = { type: "source", attrs: { note: note.id, reading: r.id } };
    if (plan.block) insertWith("note", [{ type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: plan.text, marks: [mark] }] }] }]);
    else insertWith("note", [{ type: "text", text: plan.text, marks: [mark] }, { type: "text", text: " " }]);
  };

  const insertOutline = (points: OutlinePoint[]) => {
    const items: JSONContent[] = [];
    for (const p of points) {
      const text = p.text.trim();
      const para: JSONContent = { type: "paragraph", content: text ? [{ type: "text", text }] : [] };
      const last = items[items.length - 1];
      if (p.level === 1 && last?.content) {
        let sub = last.content.find((x) => x.type === "bulletList");
        if (!sub) {
          sub = { type: "bulletList", content: [] };
          last.content.push(sub);
        }
        sub.content!.push({ type: "listItem", content: [para] });
      } else items.push({ type: "listItem", content: [para] });
    }
    if (items.length) insertWith("outline", [{ type: "orderedList", content: items }]);
  };

  const citedReadings = editor ? citedReadingIds(editor.state.doc) : [];
  /** Add a Works Cited list at the end for the readings the draft cites, or the entries it lacks. */
  const addWorksCited = () => {
    const ed = editorRef.current;
    if (!ed) return;
    const ids = citedReadingIds(ed.state.doc);
    const entries = worksCited(notesState.readings.filter((r) => ids.includes(r.id)));
    if (!entries.length) return;
    let found = false;
    const existing = new Set<string>();
    ed.state.doc.forEach((node) => {
      if (!found && node.type.name === "heading" && /^works cited$/i.test(node.textContent.trim())) found = true;
      else if (found) existing.add(node.textContent.trim());
    });
    const missing = entries.filter((e) => !existing.has(e));
    if (!missing.length) return;
    const paras: JSONContent[] = missing.map((e) => ({ type: "paragraph", content: [{ type: "text", text: e }] }));
    const heading: JSONContent = { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Works Cited" }] };
    insertWith("workscited", found ? paras : [heading, ...paras], ed.state.doc.content.size);
  };

  // ---- Source check ----
  const [flags, setFlags] = useState<Flag[]>([]);
  const starts = useRef<number[]>([]);
  const runCheck = useCallback(() => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) return;
    const doc = ed.state.doc;
    const found = checkBlocks(doc);
    const f = checkSources(found.blocks);
    starts.current = found.starts;
    setFlags(f);
    const max = doc.content.size;
    const decos = f
      .map((x) => [found.starts[x.block] + x.from, found.starts[x.block] + x.to, x.reason] as const)
      .filter(([a, b]) => a < b && b <= max)
      .map(([a, b, reason]) => Decoration.inline(a, b, { class: reason === "no-source" ? "check-flag gentle" : "check-flag" }));
    ed.view.dispatch(ed.state.tr.setMeta(checkKey, DecorationSet.create(doc, decos)));
  }, []);
  const currentDoc = editor?.state.doc;
  useEffect(() => {
    const ed = editorRef.current;
    if (panel !== "check") {
      if (ed && !ed.isDestroyed && checkKey.getState(ed.state) !== DecorationSet.empty) ed.view.dispatch(ed.state.tr.setMeta(checkKey, DecorationSet.empty));
      return;
    }
    const t = setTimeout(runCheck, 500);
    return () => clearTimeout(t);
  }, [panel, currentDoc, runCheck]);
  const showFlag = (f: Flag) => {
    const ed = editorRef.current;
    const s = starts.current[f.block];
    if (!ed || s === undefined) return;
    const max = ed.state.doc.content.size;
    ed.chain().focus().setTextSelection({ from: Math.min(s + f.from, max), to: Math.min(s + f.to, max) }).scrollIntoView().run();
  };

  const tb = (label: string, action: () => void, active?: boolean, titleText?: string) => (
    <button className={active ? "on" : ""} onMouseDown={(e) => e.preventDefault()} onClick={action} title={titleText || label}>
      {label}
    </button>
  );

  return (
    <>
      <div className="topbar">
        <Link href="/" className="brand">Research Suite</Link> <span className="app-name">Write</span>
        <input className="title-input" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={(e) => saveTitle(e.target.value)} aria-label="Project title" />
        <span className="rec" title="Your writing process is being recorded for your replay">
          <span className="dot" /> Recording
        </span>
        <span className="muted small">{words} words · {saveState === "saving" ? "Saving…" : saveState === "error" ? "Couldn't save!" : "Saved"}</span>
        <span className={`cloud-status ${cloudState === "off" || cloudState === "offline" ? "off" : ""}`} title={account ? `Signed in as ${account.email}` : "Sign in on the home page to save to your account"}>
          {cloudState === "off" ? "· This computer only" : cloudState === "offline" ? "· Offline: will sync later" : cloudState === "pending" ? "· Syncing…" : "· In your account"}
        </span>
        <span className="spacer" />
        {course.aiAvailable && (
          <button onClick={() => togglePanel("coach")} className={coachOn ? "on" : ""}>
            AI coach: {coachOn ? "On" : "Off"}
          </button>
        )}
        {classId && account && <PeerShareButton account={account} classId={classId} projectId={initial.id} beforeShare={() => flushAll().then(() => pushProject(initial.id, account))} getDraft={() => ({ title: project.current.title, doc: (editorRef.current?.getJSON() ?? doc.toJSON()) as Record<string, unknown>, wordCount: words })} />}
        <Link href={`/replay/${initial.id}`} onClick={() => flushAll()}><button>Replay &amp; reflect</button></Link>
        <TurnInButton projectId={initial.id} beforeTurnIn={flushAll} />
        <DownloadMenu projectId={initial.id} beforeExport={flushAll} />
      </div>
      <div className={`workspace ${panel ? "with-coach" : ""}`}>
        <div className="paper-wrap">
          {editor && (
            <div className="toolbar">
              {tb("B", () => editor.chain().focus().toggleBold().run(), editor.isActive("bold"), "Bold")}
              {tb("I", () => editor.chain().focus().toggleItalic().run(), editor.isActive("italic"), "Italic")}
              {tb("U", () => editor.chain().focus().toggleUnderline().run(), editor.isActive("underline"), "Underline")}
              {tb("H1", () => editor.chain().focus().toggleHeading({ level: 1 }).run(), editor.isActive("heading", { level: 1 }), "Title")}
              {tb("H2", () => editor.chain().focus().toggleHeading({ level: 2 }).run(), editor.isActive("heading", { level: 2 }), "Section heading")}
              {tb("• List", () => editor.chain().focus().toggleBulletList().run(), editor.isActive("bulletList"))}
              {tb("1. List", () => editor.chain().focus().toggleOrderedList().run(), editor.isActive("orderedList"))}
              {tb("❝ Quote", () => editor.chain().focus().toggleBlockquote().run(), editor.isActive("blockquote"), "Block quotation")}
              {tb("↶", () => editor.chain().focus().undo().run(), false, "Undo")}
              {tb("↷", () => editor.chain().focus().redo().run(), false, "Redo")}
              <span className="toolbar-gap" />
              {tb("Sources", () => togglePanel("sources"), panel === "sources", "Your reading notes, ready to quote or cite")}
              {tb("Outline", () => togglePanel("outline"), panel === "outline", "Build your argument from your notes")}
              {tb("Check sources", () => togglePanel("check"), panel === "check", "Find claims that may need a citation")}
            </div>
          )}
          {classId && account && (
            <p className="progress-note small muted">Your teacher sees how far along you are (words, time, when you last wrote), not your draft, until you turn it in.</p>
          )}
          <div className="paper">
            <EditorContent editor={editor} />
          </div>
        </div>
        {coachUsed && (
          <div style={{ display: coachOn ? "contents" : "none" }}>
            <CoachPanel getExcerpt={getExcerpt} onExchange={logExchange} project={{ classId: initial.classId, kitId: initial.kitId }} />
          </div>
        )}
        {panel === "sources" && (
          <SourcesPanel
            classId={classId}
            signedIn={!!account}
            state={notesState}
            focusNote={focusNote}
            citedReadings={citedReadings}
            onInsert={insertNote}
            onWorksCited={addWorksCited}
            onReload={loadNotes}
          />
        )}
        {panel === "outline" && (
          <OutlinePanel projectId={initial.id} notes={notesState.notes} readings={notesState.readings} onInsert={insertOutline} onSaved={pushSoon} />
        )}
        {panel === "check" && <CheckPanel flags={flags} onShow={showFlag} onRecheck={runCheck} />}
      </div>
    </>
  );
}
