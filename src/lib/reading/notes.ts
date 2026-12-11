// Reading notes: the parts that don't need a browser or the cloud, so they can be tested.
// A note is a highlight (a quote with its place on the page) with the student's own
// words about it, or, with no quote, a free note on the reading.

/** [page, x1, y1, x2, y2] in PDF points from the page's bottom-left corner. */
export type Rect = [number, number, number, number, number];

export interface ReadingNote {
  id: string;
  reading_id: string;
  class_id: string;
  student: string;
  page: number | null;
  rects: Rect[];
  quote: string;
  /** "What is the author saying, in your own words?" */
  gist: string;
  /** "Your question, disagreement or response." */
  response: string;
  tags: string[];
  created_at: string;
  updated_at: string;
}

/** "#Ethos  " -> "Ethos". Case is kept; two tags differing only in case are one tag. */
export function cleanTag(t: string): string {
  return String(t ?? "").trim().replace(/^#+/, "").replace(/[\s,]+/g, " ").trim().slice(0, 60);
}

/** Cleans and de-duplicates tags, reusing the spelling of a tag already known. */
export function cleanTags(list: string[], known: string[] = []): string[] {
  const spelling = new Map(known.map((k) => [k.toLowerCase(), k]));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    let t = cleanTag(raw);
    if (!t) continue;
    t = spelling.get(t.toLowerCase()) ?? t;
    if (seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out;
}

const firstRect = (n: Pick<ReadingNote, "page" | "rects">): Rect | undefined =>
  n.rects.filter((r) => r[0] === n.page).sort((a, b) => b[4] - a[4] || a[1] - b[1])[0];

/** Reading order: highlights by page, top to bottom, left to right; then free notes, oldest first. */
export function compareNotes(a: ReadingNote, b: ReadingNote): number {
  if ((a.page == null) !== (b.page == null)) return a.page == null ? 1 : -1;
  if (a.page != null && b.page != null && a.page !== b.page) return a.page - b.page;
  const ra = firstRect(a);
  const rb = firstRect(b);
  if (ra && rb) {
    if (Math.abs(ra[4] - rb[4]) > 2) return rb[4] - ra[4];
    if (ra[1] !== rb[1]) return ra[1] - rb[1];
  }
  return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;
}

/** pdf.js lays text out in many small boxes; this joins the ones on the same line. */
export function mergeRects(rects: Rect[]): Rect[] {
  const sorted = rects.map((r) => r.slice() as Rect).sort((a, b) => a[0] - b[0] || b[4] - a[4] || a[1] - b[1]);
  const out: Rect[] = [];
  for (const r of sorted) {
    const h = r[4] - r[2];
    const m = out.find((o) => {
      if (o[0] !== r[0]) return false;
      const oh = o[4] - o[2];
      const overlap = Math.min(o[4], r[4]) - Math.max(o[2], r[2]);
      const gap = Math.max(h, oh) * 1.5;
      return overlap >= 0.5 * Math.min(h, oh) && r[1] <= o[3] + gap && r[3] >= o[1] - gap;
    });
    if (m) {
      m[1] = Math.min(m[1], r[1]);
      m[2] = Math.min(m[2], r[2]);
      m[3] = Math.max(m[3], r[3]);
      m[4] = Math.max(m[4], r[4]);
    } else out.push(r);
  }
  return out.map((r) => [r[0], round(r[1]), round(r[2]), round(r[3]), round(r[4])] as Rect);
}
const round = (n: number) => Math.round(n * 100) / 100;

export interface TagCount {
  name: string;
  count: number;
}

/** Every tag used in these notes, with how many notes carry it, alphabetically. */
export function tagCounts(notes: ReadingNote[]): TagCount[] {
  const m = new Map<string, TagCount>();
  for (const n of notes)
    for (const t of n.tags) {
      const k = t.toLowerCase();
      const e = m.get(k) ?? { name: t, count: 0 };
      e.count++;
      m.set(k, e);
    }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export const hasTag = (n: ReadingNote, tag: string) => n.tags.some((t) => t.toLowerCase() === tag.toLowerCase());

/** A constellation: the notes carrying a tag, grouped by reading in the given reading order. */
export function constellation(notes: ReadingNote[], tag: string, readingOrder: string[]): { reading_id: string; notes: ReadingNote[] }[] {
  const groups = new Map<string, ReadingNote[]>();
  for (const n of notes) if (hasTag(n, tag)) groups.set(n.reading_id, [...(groups.get(n.reading_id) ?? []), n]);
  const order = (id: string) => {
    const i = readingOrder.indexOf(id);
    return i < 0 ? Infinity : i;
  };
  return [...groups.entries()].sort((a, b) => order(a[0]) - order(b[0])).map(([reading_id, list]) => ({ reading_id, notes: list.sort(compareNotes) }));
}

/** True when a student has written something of their own about the highlight. */
export const hasOwnWords = (n: ReadingNote) => !!(n.gist.trim() || n.response.trim());
