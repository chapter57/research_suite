// MLA citations built from a reading's details and a note's page, so a note can
// go into the draft as a quotation, a paraphrase or a bare citation, and the
// draft's Works Cited can be built from the readings it actually uses.
// No browser or cloud here, so it can be tested.
import type { ReadingNote } from "./notes.ts";

/** The citation details a teacher gives a reading (all optional). */
export interface CiteSource {
  author?: string;
  year?: string;
  container?: string;
  publisher?: string;
  pages?: string;
  url?: string;
}
export interface CiteReading {
  id: string;
  title: string;
  source: CiteSource;
}

/** Quotations longer than this many words are set off as a block (MLA: more than four lines). */
export const BLOCK_QUOTE_WORDS = 50;

const words = (s: string) => (s.trim().match(/\S+/g) ?? []).length;

/** "Stiegler, Bernard" and "Bernard Stiegler" both give "Stiegler". */
function surname(name: string): string {
  const n = name.trim();
  if (!n) return "";
  if (n.includes(",")) return n.split(",")[0].trim();
  const parts = n.split(/\s+/);
  return parts[parts.length - 1];
}

function authorsOf(author: string | undefined): string[] {
  if (!author?.trim()) return [];
  const a = author.trim();
  // "Smith, Jane, and Ann Lee" / "Jane Smith and Ann Lee" / "Smith; Lee"
  if (a.includes(";")) return a.split(";").map((x) => x.trim()).filter(Boolean);
  const parts = a.split(/\s*(?:,\s*and\s+|\s+and\s+|\s*&\s*)/i).map((x) => x.trim()).filter(Boolean);
  if (parts.length > 1) return parts;
  return [a];
}

/** The name used in parentheses: "Stiegler", "Smith and Lee", "Smith et al.", or a short title. */
export function citeName(r: CiteReading): string {
  const list = authorsOf(r.source.author);
  if (list.length === 0) {
    const t = r.title.trim().split(/[:.?!]/)[0].trim();
    const short = t.split(/\s+/).slice(0, 4).join(" ");
    return short ? `“${short}”` : "";
  }
  if (list.length === 1) return surname(list[0]);
  if (list.length === 2) return `${surname(list[0])} and ${surname(list[1])}`;
  return `${surname(list[0])} et al.`;
}

/**
 * The printed page for a PDF page. When the teacher gave the reading's page
 * range (e.g. "45-67"), PDF page 1 is taken to be page 45. Otherwise the PDF's
 * own page number is used. Students are asked to check it.
 */
export function printedPage(r: CiteReading, pdfPage: number | null | undefined): string {
  if (pdfPage == null) return "";
  const start = /^\s*(\d+)/.exec(r.source.pages ?? "");
  if (start) return String(Number(start[1]) + pdfPage - 1);
  return String(pdfPage);
}

/** "(Stiegler 45)", "(Stiegler)", or "" when there is nothing to name. */
export function inTextCitation(r: CiteReading, pdfPage: number | null | undefined): string {
  const name = citeName(r);
  const page = printedPage(r, pdfPage);
  const inside = [name, page].filter(Boolean).join(" ");
  return inside ? `(${inside})` : "";
}

export type InsertKind = "quote" | "paraphrase" | "cite";

export interface InsertPlan {
  /** Put the text in as its own indented block quotation. */
  block: boolean;
  text: string;
}

/** What goes into the draft for a note: the quotation, the student's own words, or the citation alone. */
export function planInsert(kind: InsertKind, note: Pick<ReadingNote, "quote" | "gist" | "page">, r: CiteReading): InsertPlan {
  const cite = inTextCitation(r, note.page);
  if (kind === "cite") return { block: false, text: cite };
  if (kind === "paraphrase") {
    const own = note.gist.trim().replace(/[.\s]+$/, "");
    return { block: false, text: own ? `${own} ${cite}`.trim() + "." : cite };
  }
  const q = note.quote.trim().replace(/^["“]+|["”]+$/g, "");
  if (words(q) > BLOCK_QUOTE_WORDS) return { block: true, text: `${q} ${cite}`.trim() };
  return { block: false, text: `“${q}” ${cite}`.trim() };
}

const end = (s: string) => (/[.?!]$/.test(s) ? s : s + ".");

/** One Works Cited entry in MLA 9 order: Author. "Title." Container, Publisher, Year, pp. Pages. URL. */
export function worksCitedEntry(r: CiteReading): string {
  const s = r.source;
  const list = authorsOf(s.author);
  let author = "";
  if (list.length === 1) author = list[0];
  else if (list.length === 2) author = `${list[0]}, and ${list[1]}`;
  else if (list.length > 2) author = `${list[0]}, et al`;
  const title = r.title.trim();
  const parts: string[] = [];
  if (author) parts.push(end(author));
  if (title) parts.push(s.container ? `“${end(title)}”` : end(title));
  const pub = [s.container, s.publisher, s.year, s.pages ? (/[-–]/.test(s.pages) ? `pp. ${s.pages}` : `p. ${s.pages}`) : ""].filter((x) => x && x.trim());
  if (pub.length) parts.push(end(pub.join(", ")));
  if (s.url?.trim()) parts.push(end(s.url.trim().replace(/^https?:\/\//, "")));
  return parts.join(" ");
}

/** Works Cited entries for these readings, alphabetical as MLA asks. */
export function worksCited(readings: CiteReading[]): string[] {
  return readings.map(worksCitedEntry).sort((a, b) => a.replace(/^[“"]/, "").localeCompare(b.replace(/^[“"]/, ""), undefined, { sensitivity: "base" }));
}
