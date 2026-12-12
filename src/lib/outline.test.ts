import test from "node:test";
import assert from "node:assert/strict";
import { movePoint, outlineFromTags, pointHint, unusedNotes, type OutlinePoint } from "./outline.ts";
import type { ReadingNote } from "./reading/notes.ts";

const note = (id: string, tags: string[], gist = "g"): ReadingNote => ({
  id, reading_id: "r", class_id: "c", student: "s", page: 1, rects: [], quote: "", gist, response: "", tags,
  created_at: "2027-01-01T00:00:00Z", updated_at: "2027-01-01T00:00:00Z",
});

test("an outline starts from tags, most-used first, with the notes attached", () => {
  let n = 0;
  const notes = [note("a", ["Ethos"]), note("b", ["Memory", "Ethos"]), note("c", ["Memory"]), note("d", ["Memory"])];
  const pts = outlineFromTags(notes, () => `p${++n}`);
  assert.deepEqual(pts.map((p) => p.notes), [["b", "c", "d"], ["a", "b"]]);
  assert.ok(pts.every((p) => p.text === "" && p.level === 0));
  assert.equal(pointHint(pts[0], notes), "Your point about “Memory”, in one sentence…");
});

test("main points move with their supporting points", () => {
  const p = (id: string, level: 0 | 1): OutlinePoint => ({ id, text: id, notes: [], level });
  const pts = [p("A", 0), p("a1", 1), p("B", 0), p("C", 0)];
  assert.deepEqual(movePoint(pts, 2, -1).map((x) => x.id), ["B", "A", "a1", "C"]);
  assert.deepEqual(movePoint(pts, 0, 1).map((x) => x.id), ["B", "A", "a1", "C"]);
  assert.deepEqual(movePoint(pts, 1, 1).map((x) => x.id), ["A", "B", "a1", "C"]);
  assert.equal(movePoint(pts, 0, -1), pts);
});

test("unused notes leave out ones already attached and empty highlights", () => {
  const pts: OutlinePoint[] = [{ id: "p", text: "", notes: ["a"], level: 0 }];
  const notes = [note("a", []), note("b", []), note("c", [], "")];
  assert.deepEqual(unusedNotes(pts, notes).map((x) => x.id), ["b"]);
});
