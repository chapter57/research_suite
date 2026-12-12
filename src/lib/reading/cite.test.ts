import test from "node:test";
import assert from "node:assert/strict";
import { citeName, inTextCitation, planInsert, printedPage, worksCited, worksCitedEntry, type CiteReading } from "./cite.ts";

const r = (over: Partial<CiteReading> & { source?: CiteReading["source"] }): CiteReading => ({ id: "r", title: "Taking Care of Youth", source: {}, ...over });

test("names for in-text citations", () => {
  assert.equal(citeName(r({ source: { author: "Stiegler, Bernard" } })), "Stiegler");
  assert.equal(citeName(r({ source: { author: "Bernard Stiegler" } })), "Stiegler");
  assert.equal(citeName(r({ source: { author: "Jane Smith and Ann Lee" } })), "Smith and Lee");
  assert.equal(citeName(r({ source: { author: "Smith, Jane; Lee, Ann; Park, Joon" } })), "Smith et al.");
  assert.equal(citeName(r({ title: "Why Reading Matters: An Essay" })), "“Why Reading Matters”");
});

test("printed page follows the reading's page range when given", () => {
  assert.equal(printedPage(r({ source: { pages: "45-67" } }), 3), "47");
  assert.equal(printedPage(r({}), 3), "3");
  assert.equal(printedPage(r({}), null), "");
  assert.equal(inTextCitation(r({ source: { author: "Stiegler, Bernard", pages: "10-20" } }), 1), "(Stiegler 10)");
  assert.equal(inTextCitation(r({ source: { author: "Stiegler" } }), null), "(Stiegler)");
});

test("quotes, paraphrases and bare citations", () => {
  const reading = r({ source: { author: "Stiegler, Bernard" } });
  const note = { quote: "Attention is formed", gist: "He says attention has to be built.", page: 4 };
  assert.deepEqual(planInsert("quote", note, reading), { block: false, text: "“Attention is formed” (Stiegler 4)" });
  assert.deepEqual(planInsert("paraphrase", note, reading), { block: false, text: "He says attention has to be built (Stiegler 4)." });
  assert.deepEqual(planInsert("cite", note, reading), { block: false, text: "(Stiegler 4)" });
  const long = { ...note, quote: Array.from({ length: 60 }, (_, i) => `w${i}`).join(" ") };
  assert.equal(planInsert("quote", long, reading).block, true);
});

test("Works Cited entries in MLA order, sorted", () => {
  const a = r({ title: "Taking Care of Youth and the Generations", source: { author: "Stiegler, Bernard", publisher: "Stanford UP", year: "2010" } });
  assert.equal(worksCitedEntry(a), "Stiegler, Bernard. Taking Care of Youth and the Generations. Stanford UP, 2010.");
  const b = r({ title: "The Pharmakon", source: { author: "Adams, Kim", container: "Rhetoric Review", year: "2019", pages: "12-30", url: "https://example.org/x" } });
  assert.equal(worksCitedEntry(b), "Adams, Kim. “The Pharmakon.” Rhetoric Review, 2019, pp. 12-30. example.org/x.");
  assert.deepEqual(worksCited([a, b]).map((e) => e.slice(0, 5)), ["Adams", "Stieg"]);
});
