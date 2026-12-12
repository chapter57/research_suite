"use client";
// "Share for peer review": puts a copy of the draft, as it stands now, where
// classmates can read it and comment with the same note tools they use on
// readings. Only the text is shared, never the writing replay.
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Account } from "@/lib/cloud";
import { shareDraft, sharedDraftOf, stopSharing, type PeerDraft } from "@/lib/collab";

export default function PeerShareButton({
  account,
  classId,
  projectId,
  getDraft,
  beforeShare,
}: {
  account: Account;
  classId: string;
  projectId: string;
  getDraft: () => { title: string; doc: Record<string, unknown>; wordCount: number };
  /** Save and upload first, so the project exists in the account. */
  beforeShare?: () => Promise<void>;
}) {
  const [shared, setShared] = useState<PeerDraft | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => {
    sharedDraftOf(classId, projectId)
      .then(setShared)
      .catch(() => {});
  }, [classId, projectId]);

  async function share() {
    setError("");
    setDone("");
    setBusy(true);
    try {
      await beforeShare?.();
      const d = getDraft();
      const s = await shareDraft(account, { classId, projectId, title: d.title, doc: d.doc, wordCount: d.wordCount });
      setShared(s);
      setDone("Shared. Classmates now see this version. If you keep writing, share again to update it.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    if (!shared) return;
    setError("");
    setDone("");
    setBusy(true);
    try {
      await stopSharing(shared.id);
      setShared(null);
      setDone("Stopped sharing. Classmates can no longer open this draft, and their comments on it are removed.");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button onClick={() => setOpen(true)} className={shared ? "on" : ""} title="Let classmates read this draft and comment on it">
        {shared ? "Shared for review ✓" : "Peer review"}
      </button>
      {open && (
        <div className="modal-back" onClick={(e) => e.target === e.currentTarget && !busy && setOpen(false)}>
          <div className="modal" role="dialog" aria-label="Peer review">
            <div className="row">
              <h2 style={{ margin: 0 }}>Peer review</h2>
              <span className="spacer" />
              <button className="ghost" onClick={() => setOpen(false)} disabled={busy} aria-label="Close">✕</button>
            </div>
            <p className="small muted">
              Sharing lets classmates read this draft as it is right now and leave notes on it, the same way you take notes on a reading. They
              see your text, not your writing replay. Your teacher can see the draft and every note on it.
            </p>
            <div className="choice">
              <div>
                <b>{shared ? "Shared with your class" : "Not shared"}</b>
                <div className="small muted">{shared ? `Shared ${new Date(shared.shared_at).toLocaleString()} · ${shared.word_count} words` : "Only you can see this draft"}</div>
              </div>
              <button className="primary" onClick={share} disabled={busy}>
                {busy ? "Working…" : shared ? "Share again" : "Share this draft"}
              </button>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <Link href={`/peer/${classId}`}>See classmates&apos; drafts and notes on yours</Link>
              <span className="spacer" />
              {shared && (
                <button className="ghost" onClick={stop} disabled={busy}>
                  Stop sharing
                </button>
              )}
            </div>
            {done && <p className="small" style={{ color: "var(--note)" }}>{done}</p>}
            {error && <p className="error small">{error}</p>}
          </div>
        </div>
      )}
    </>
  );
}
