"use client";
// One reading note: the quoted passage (if any), the student's own words about
// it, their question or response, and tags. Read-only for teachers.
import { useEffect, useLayoutEffect, useRef } from "react";
import { hasOwnWords, type ReadingNote } from "@/lib/reading/notes";
import TagEditor from "./TagEditor";

function Grow({ value, onChange, placeholder, label, readOnly, focusSignal, className }: {
  value: string;
  onChange?: (v: string) => void;
  placeholder: string;
  label: string;
  readOnly?: boolean;
  focusSignal?: number;
  className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const t = ref.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = t.scrollHeight + 2 + "px";
  }, [value]);
  useEffect(() => {
    if (focusSignal) {
      ref.current?.focus();
      const n = ref.current?.value.length ?? 0;
      ref.current?.setSelectionRange(n, n);
    }
  }, [focusSignal]);
  if (readOnly) return value.trim() ? <p className={"note-text " + (className ?? "")}>{value}</p> : null;
  return (
    <textarea
      ref={ref}
      className={"note-field " + (className ?? "")}
      rows={2}
      value={value}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => onChange?.(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Escape") (e.target as HTMLTextAreaElement).blur();
      }}
    />
  );
}

export default function NoteCard({
  note,
  selected,
  readOnly,
  onSelect,
  onChange,
  onDelete,
  onOpenTag,
  focusSignal,
  tagSignal,
  sourceLabel,
}: {
  note: ReadingNote;
  selected?: boolean;
  readOnly?: boolean;
  onSelect?: () => void;
  onChange?: (n: ReadingNote) => void;
  onDelete?: () => void;
  onOpenTag?: (tag: string) => void;
  focusSignal?: number;
  tagSignal?: number;
  /** Shown above the quote, e.g. a student's name in a class constellation. */
  sourceLabel?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  const set = (patch: Partial<ReadingNote>) => onChange?.({ ...note, ...patch });
  const isFree = note.page == null;

  return (
    <article
      ref={ref}
      className={"note-card" + (selected ? " selected" : "") + (onSelect ? " clickable" : "")}
      data-id={note.id}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("textarea, input, button, .tag-chip")) return;
        onSelect?.();
      }}
    >
      <div className="note-meta">
        {sourceLabel && <b className="note-who">{sourceLabel}</b>}
        <span>{isFree ? "Note" : `p. ${note.page}`}</span>
        <span className="spacer" />
        {!readOnly && onDelete && (
          <button className="ghost small note-del" title="Delete this note" aria-label="Delete this note" onClick={onDelete}>
            ×
          </button>
        )}
      </div>
      {note.quote && <blockquote className="note-quote">{note.quote}</blockquote>}
      <Grow
        className="gist"
        value={note.gist}
        readOnly={readOnly}
        focusSignal={focusSignal}
        label={isFree ? "Your note" : "In your own words"}
        placeholder={isFree ? "Your note…" : "In your own words: what is the author saying here?"}
        onChange={(gist) => set({ gist })}
      />
      {(!readOnly || note.response.trim()) && (
        <Grow
          className="response"
          value={note.response}
          readOnly={readOnly}
          label="Your question or response"
          placeholder="Your question, disagreement or response…"
          onChange={(response) => set({ response })}
        />
      )}
      {readOnly && !isFree && !hasOwnWords(note) && <p className="note-text muted small">(Highlighted, no notes yet.)</p>}
      <TagEditor tags={note.tags} readOnly={readOnly} onChange={(tags) => set({ tags })} onOpenTag={onOpenTag} openSignal={tagSignal} />
    </article>
  );
}
