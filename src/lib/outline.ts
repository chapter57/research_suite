// The outline: the student's argument as a list of points, each one sentence in
// their own words, with the reading notes that support it attached. It can be
// started from the tags on their notes. No browser here, so it can be tested.
import { hasOwnWords, tagCounts, hasTag, type ReadingNote } from "./reading/notes.ts";

export interface OutlinePoint {
  id: string;
  /** The point, in the student's own words (one sentence). */
  text: string;
  /** Reading notes attached to this point, by id. */
  notes: string[];
  /** 0 = main point, 1 = supporting point under the one before. */
  level: 0 | 1;
}

export interface Outline {
  projectId: string;
  points: OutlinePoint[];
  updatedAt: number;
  /** When this version reached the cloud. */
  pushedAt?: number;
}

/** About how many points a short paper's outline has (roughly one per 100 words). */
export const SUGGESTED_POINTS = { min: 10, max: 15 };

/**
 * A first outline from the student's tags: one empty point per tag, most-used
 * first, with that tag's notes attached. The student writes each point.
 */
export function outlineFromTags(notes: ReadingNote[], newId: () => string): OutlinePoint[] {
  const tags = tagCounts(notes).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return tags.map((t) => ({ id: newId(), text: "", level: 0 as const, notes: notes.filter((n) => hasTag(n, t.name)).map((n) => n.id) }));
}

/** The tag a point was started from, to suggest a placeholder ("Your point about Ethos…"). */
export function pointHint(p: OutlinePoint, notes: ReadingNote[]): string {
  const attached = notes.filter((n) => p.notes.includes(n.id));
  const counts = tagCounts(attached).sort((a, b) => b.count - a.count);
  const shared = counts.find((c) => c.count === attached.length && attached.length > 0);
  return shared ? `Your point about “${shared.name}”, in one sentence…` : "Your point, in one sentence…";
}

/** Move a point (and the supporting points under it) up or down past its neighbour. */
export function movePoint(points: OutlinePoint[], index: number, dir: -1 | 1): OutlinePoint[] {
  const p = points[index];
  if (!p) return points;
  if (p.level === 1) {
    const j = index + dir;
    if (j < 0 || j >= points.length) return points;
    const out = points.slice();
    [out[index], out[j]] = [out[j], out[index]];
    return out;
  }
  // A main point moves with its supporting points.
  const groups: OutlinePoint[][] = [];
  for (const q of points) {
    if (q.level === 0 || groups.length === 0) groups.push([q]);
    else groups[groups.length - 1].push(q);
  }
  const g = groups.findIndex((grp) => grp[0].id === p.id);
  const h = g + dir;
  if (g < 0 || h < 0 || h >= groups.length) return points;
  [groups[g], groups[h]] = [groups[h], groups[g]];
  return groups.flat();
}

/** Notes not attached to any point yet. */
export function unusedNotes(points: OutlinePoint[], notes: ReadingNote[]): ReadingNote[] {
  const used = new Set(points.flatMap((p) => p.notes));
  return notes.filter((n) => !used.has(n.id) && (hasOwnWords(n) || n.quote.trim()));
}

/** The points that have words, as they go into the draft. */
export function writtenPoints(points: OutlinePoint[]): OutlinePoint[] {
  return points.filter((p) => p.text.trim());
}
