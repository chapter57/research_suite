// The source check: finds sentences that make a claim a reader would want a
// source for (a quotation, a figure, "studies show") but have no citation, and
// body paragraphs with no source at all. It only points; the student decides.
// Plain rules, no AI, so it is quick, free and never writes anything.

export interface CheckBlock {
  /** The block's text; one character per document position (leaf nodes as "\n"). */
  text: string;
  kind: "paragraph" | "heading" | "quote" | "list";
  /** Character ranges carrying a link to a reading note. */
  linked: [number, number][];
}

export type FlagReason = "quote" | "figure" | "research" | "no-source";

export interface Flag {
  block: number;
  /** Character range in the block's text. */
  from: number;
  to: number;
  reason: FlagReason;
  excerpt: string;
}

export const reasonText: Record<FlagReason, string> = {
  quote: "Quoted words with no citation. Whose words are these, and on what page?",
  figure: "A number or statistic with no source. Where does it come from?",
  research: "Mentions research, experts or evidence without naming a source.",
  "no-source": "No source in this paragraph. That's fine if these are your own ideas; cite any facts or ideas you borrowed.",
};

/** Body paragraphs at least this long with no citation get a gentle note. */
const PARAGRAPH_WORDS = 40;

/** A parenthetical citation: (Stiegler 45), (Smith and Lee), (“Short Title” 3), (qtd. in Lee 4). */
const PAREN_CITE = /\((?:[^()]*?(?:[A-Z][\p{L}'’-]+|[“"][^”"]+[”"])[^()]*?)\)/u;
/** "according to Stiegler", "Lee argues" — the source is named in the sentence. */
const SIGNAL = /\b[Aa]ccording to [A-Z]|\b[A-Z][\p{L}'’-]+(?: and [A-Z][\p{L}'’-]+| et al\.)? (?:argues|writes|claims|notes|states|explains|suggests|says|contends|observes|points out|asserts|reports|found|finds|shows)\b/u;
const QUOTE = /[“"]([^”"]+)[”"]/g;
const FIGURE = /\b\d[\d,.]*\s?(?:%|percent\b|per cent\b)|\$\s?\d|\b\d{1,3}(?:,\d{3})+\b|\b\d{2,}(?:\.\d+)?\b(?![.\d]*\s?(?:st|nd|rd|th)\b)/i;
const RESEARCH = /\b(?:stud(?:y|ies) (?:show|find|found|suggest|prove)|research(?:ers)? (?:show|shows|find|finds|found|suggests?|proves?)|scientists|experts|scholars|statistics|surveys? (?:show|shows|found|find)|the data|evidence (?:shows|suggests)|it (?:is|has been) (?:widely )?(?:known|believed|shown|proven|found)|has been (?:shown|proven|found))\b/i;

const wordCount = (s: string) => (s.trim().match(/\S+/g) ?? []).length;

/** Sentence ranges in a block of text. */
export function sentences(text: string): [number, number][] {
  const out: [number, number][] = [];
  const re = /[^.?!\n]*(?:[.?!]+[”"’)]*|\n|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[0].length === 0) {
      re.lastIndex++;
      if (re.lastIndex > text.length) break;
      continue;
    }
    let from = m.index;
    let to = m.index + m[0].length;
    while (from < to && /\s/.test(text[from])) from++;
    while (to > from && /\s/.test(text[to - 1])) to--;
    if (to > from) out.push([from, to]);
  }
  // A citation after the full stop belongs to the sentence before it: "… end.” (Lee 4)"
  return out.reduce<[number, number][]>((acc, s) => {
    const prev = acc[acc.length - 1];
    const lead = prev ? /^\([^()]*\)(?:\s*\.)?/.exec(text.slice(s[0], s[1])) : null;
    if (prev && lead) {
      prev[1] = s[0] + lead[0].length;
      let from = prev[1];
      while (from < s[1] && /\s/.test(text[from])) from++;
      if (from < s[1]) acc.push([from, s[1]]);
    } else acc.push([s[0], s[1]]);
    return acc;
  }, []);
}

const overlaps = (ranges: [number, number][], from: number, to: number) => ranges.some(([a, b]) => a < to && b > from);

function isCited(text: string, from: number, to: number, linked: [number, number][], nextText = ""): boolean {
  const s = text.slice(from, to);
  return overlaps(linked, from, to) || PAREN_CITE.test(s) || SIGNAL.test(s) || /^\s*\([^()]*\d[^()]*\)/.test(nextText);
}

function quotesOf(s: string): string[] {
  return [...s.matchAll(QUOTE)].map((m) => m[1]).filter((q) => wordCount(q) >= 3);
}

/** Check a draft's blocks. Headings, and everything under a Works Cited heading, are skipped. */
export function checkSources(blocks: CheckBlock[]): Flag[] {
  const flags: Flag[] = [];
  let inWorksCited = false;
  blocks.forEach((b, bi) => {
    if (b.kind === "heading") {
      inWorksCited = /^\s*(works cited|bibliography|references|sources)\s*$/i.test(b.text);
      return;
    }
    if (inWorksCited || !b.text.trim()) return;
    if (/^\s*(works cited|bibliography|references)\s*$/i.test(b.text)) {
      inWorksCited = true;
      return;
    }
    const next = blocks[bi + 1];
    if (b.kind === "quote") {
      // A block quotation needs its citation at its end or in the line right after it.
      const all: [number, number] = [0, b.text.length];
      if (!isCited(b.text, all[0], all[1], b.linked, next?.text ?? "")) flags.push({ block: bi, from: 0, to: b.text.length, reason: "quote", excerpt: excerpt(b.text) });
      return;
    }
    const ss = sentences(b.text);
    let anyCited = false;
    let anyFlag = false;
    ss.forEach(([from, to], si) => {
      const s = b.text.slice(from, to);
      const after = ss[si + 1] ? b.text.slice(ss[si + 1][0], ss[si + 1][1]) : "";
      if (isCited(b.text, from, to, b.linked, after)) {
        anyCited = true;
        return;
      }
      let reason: FlagReason | null = null;
      if (quotesOf(s).length) reason = "quote";
      else if (wordCount(s) >= 6 && FIGURE.test(s)) reason = "figure";
      else if (RESEARCH.test(s)) reason = "research";
      if (reason) {
        anyFlag = true;
        flags.push({ block: bi, from, to, reason, excerpt: excerpt(s) });
      }
    });
    if (b.kind === "paragraph" && !anyCited && !anyFlag && wordCount(b.text) >= PARAGRAPH_WORDS) {
      const first = ss[0] ?? [0, b.text.length];
      flags.push({ block: bi, from: first[0], to: first[1], reason: "no-source", excerpt: excerpt(b.text.slice(first[0], first[1])) });
    }
  });
  return flags;
}

function excerpt(s: string, n = 90): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t;
}
