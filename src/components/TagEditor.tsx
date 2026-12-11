"use client";
// Tags as chips (click one to see its constellation; × removes it), and a field
// to add one that suggests tags already in use (from a <KnownTags> on the page).
import { useRef, useState } from "react";

export default function TagEditor({
  tags,
  onChange,
  onOpenTag,
  readOnly,
  openSignal,
}: {
  tags: string[];
  onChange?: (tags: string[]) => void;
  onOpenTag?: (tag: string) => void;
  readOnly?: boolean;
  /** Changes to this number open the field (for the T key). */
  openSignal?: number;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const listId = KNOWN_TAGS;
  const [seen, setSeen] = useState(openSignal);
  if (openSignal !== seen) {
    setSeen(openSignal);
    if (openSignal) setOpen(true);
  }

  function add() {
    const t = value.trim().replace(/^#+/, "").trim();
    setValue("");
    if (!t || tags.some((x) => x.toLowerCase() === t.toLowerCase())) return false;
    onChange?.([...tags, t]);
    return true;
  }

  return (
    <div className="tags">
      {tags.map((t) => (
        <span key={t} className="tag-chip" title={onOpenTag ? `Everything tagged ${t}` : undefined} onClick={() => onOpenTag?.(t)} role={onOpenTag ? "button" : undefined}>
          <span className="tag-name">{t}</span>
          {!readOnly && (
            <button
              className="tag-x"
              aria-label={`Remove tag ${t}`}
              title="Remove this tag"
              onClick={(e) => {
                e.stopPropagation();
                onChange?.(tags.filter((x) => x !== t));
              }}
            >
              ×
            </button>
          )}
        </span>
      ))}
      {!readOnly &&
        (open ? (
          <input
            ref={input}
            autoFocus
            className="tag-input"
            list={listId}
            value={value}
            placeholder="tag"
            aria-label="Add a tag"
            spellCheck={false}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                if (!add()) setOpen(false);
              } else if (e.key === "Escape") {
                e.preventDefault();
                setValue("");
                setOpen(false);
              }
            }}
            onBlur={() => {
              add();
              setOpen(false);
            }}
          />
        ) : (
          <button
            className="tag-add"
            title="Add a tag (T)"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(true);
            }}
          >
            + tag
          </button>
        ))}
    </div>
  );
}

const KNOWN_TAGS = "known-tags";

/** The suggestions for every tag field on the page. */
export function KnownTags({ tags }: { tags: string[] }) {
  return (
    <datalist id={KNOWN_TAGS}>
      {tags.map((k) => <option key={k} value={k} />)}
    </datalist>
  );
}
