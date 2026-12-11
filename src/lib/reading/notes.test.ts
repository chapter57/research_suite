import test from "node:test";
import assert from "node:assert/strict";
import { cleanTag, cleanTags, compareNotes, constellation, mergeRects, tagCounts, type ReadingNote, type Rect } from "./notes.ts";

const note = (over: Partial<ReadingNote>): ReadingNote => ({
  id: "n", reading_id: "r1", class_id: "c", student: "s", page: 1, rects: [], quote: "", gist: "", response: "", tags: [],
  created_at: "2027-01-01T00:00:00Z", updated_at: "2027-01-01T00:00:00Z", ...over,
});

test("tags lose # and extra spaces, keep case, and reuse a known spelling", () => {
  assert.equal(cleanTag("  #Ethos "), "Ethos");
  assert.equal(cleanTag("close,  reading"), "close reading");
  assert.deepEqual(cleanTags(["ethos", "#Ethos", "", "logos"], ["Ethos"]), ["Ethos", "logos"]);
});

test("notes sort in reading order, free notes last", () => {
  const list = [
    note({ id: "free", page: null }),
    note({ id: "p2", page: 2, rects: [[2, 72, 700, 300, 712]] }),
    note({ id: "p1-low", page: 1, rects: [[1, 72, 100, 300, 112]] }),
    note({ id: "p1-right", page: 1, rects: [[1, 300, 600, 400, 612]] }),
    note({ id: "p1-left", page: 1, rects: [[1, 72, 600, 200, 612]] }),
  ];
  assert.deepEqual(list.sort(compareNotes).map((n) => n.id), ["p1-left", "p1-right", "p1-low", "p2", "free"]);
});

test("boxes on one line merge; lines stay apart", () => {
  const rects: Rect[] = [[1, 100, 500, 150, 512], [1, 152, 500.5, 220, 512], [1, 72, 480, 300, 492]];
  assert.deepEqual(mergeRects(rects), [[1, 100, 500, 220, 512], [1, 72, 480, 300, 492]]);
});

test("a constellation gathers one tag's notes by reading, in the class's order", () => {
  const notes = [
    note({ id: "a", reading_id: "r2", tags: ["ethos"] }),
    note({ id: "b", reading_id: "r1", tags: ["Ethos", "logos"] }),
    note({ id: "c", reading_id: "r1", tags: ["logos"] }),
  ];
  assert.deepEqual(tagCounts(notes), [{ name: "ethos", count: 2 }, { name: "logos", count: 2 }]);
  const c = constellation(notes, "ETHOS", ["r1", "r2"]);
  assert.deepEqual(c.map((g) => [g.reading_id, g.notes.map((n) => n.id)]), [["r1", ["b"]], ["r2", ["a"]]]);
});
