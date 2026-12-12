"use client";
// The writing screen's source check: sentences that may need a citation.
import { reasonText, type Flag, type FlagReason } from "@/lib/sourceCheck";

const label: Record<FlagReason, string> = { quote: "Quotation", figure: "Number", research: "Research claim", "no-source": "No source" };

export default function CheckPanel({ flags, onShow, onRecheck }: { flags: Flag[]; onShow: (f: Flag) => void; onRecheck: () => void }) {
  const needs = flags.filter((f) => f.reason !== "no-source");
  const gentle = flags.filter((f) => f.reason === "no-source");
  return (
    <aside className="sidepanel" aria-label="Source check">
      <header>
        <h2>Check sources</h2>
        <p className="small muted">
          Cite every fact and borrowed idea. This looks for quotations, numbers and research claims with no citation nearby. It can&apos;t tell what&apos;s common knowledge, so you decide.
        </p>
      </header>
      <div className="source-list">
        {flags.length === 0 && <p className="small" style={{ color: "var(--note)" }}>Nothing to check right now. Every quotation, number and research claim has a citation nearby.</p>}
        {needs.length > 0 && <h3 className="small muted">May need a citation ({needs.length})</h3>}
        {needs.map((f, i) => <FlagCard key={`n${i}`} f={f} onShow={onShow} />)}
        {gentle.length > 0 && <h3 className="small muted">Paragraphs with no source ({gentle.length})</h3>}
        {gentle.map((f, i) => <FlagCard key={`g${i}`} f={f} onShow={onShow} />)}
      </div>
      <footer className="pad">
        <button onClick={onRecheck}>Check again</button>
      </footer>
    </aside>
  );
}

function FlagCard({ f, onShow }: { f: Flag; onShow: (f: Flag) => void }) {
  return (
    <button className={`flag-card ${f.reason}`} onClick={() => onShow(f)} title="Show this in your draft">
      <span className="small"><b>{label[f.reason]}</b> · {reasonText[f.reason]}</span>
      <span className="flag-excerpt">{f.excerpt}</span>
    </button>
  );
}
