import test from "node:test";
import assert from "node:assert/strict";
import { checkSources, sentences, type CheckBlock } from "./sourceCheck.ts";

const p = (text: string, linked: [number, number][] = []): CheckBlock => ({ text, kind: "paragraph", linked });

test("sentences keep a trailing citation with the sentence before it", () => {
  const t = "First claim. “A quoted line here.” (Lee 4) Next one?";
  const ss = sentences(t).map(([a, b]) => t.slice(a, b));
  assert.deepEqual(ss, ["First claim.", "“A quoted line here.” (Lee 4)", "Next one?"]);
});

test("flags quotations, figures and research claims without a source", () => {
  const flags = checkSources([
    p("Some say “attention is a skill we build” today. Nearly 65% of students read on phones every single day. Studies show that reading on paper helps."),
  ]);
  assert.deepEqual(flags.map((f) => f.reason), ["quote", "figure", "research"]);
});

test("a citation, a signal phrase or a link to a note clears a sentence", () => {
  const text = "“Attention is a skill we build” (Stiegler 45). According to Lee, 65% of students read on phones every day. Studies show paper helps.";
  const linkedFrom = text.indexOf("Studies");
  const flags = checkSources([p(text, [[linkedFrom, linkedFrom + 7]])]);
  assert.deepEqual(flags, []);
});

test("long body paragraphs with no source get a gentle note; headings and Works Cited are skipped", () => {
  const long = Array.from({ length: 45 }, () => "idea").join(" ") + ".";
  const flags = checkSources([
    { text: "Introduction", kind: "heading", linked: [] },
    p(long),
    { text: "Works Cited", kind: "heading", linked: [] },
    p("Stiegler, Bernard. Taking Care of Youth. Stanford UP, 2010."),
  ]);
  assert.deepEqual(flags.map((f) => [f.block, f.reason]), [[1, "no-source"]]);
});

test("a block quotation needs a citation at its end or right after it", () => {
  const q: CheckBlock = { text: "A long passage quoted from the reading.", kind: "quote", linked: [] };
  assert.equal(checkSources([q, p("Next paragraph.")])[0]?.reason, "quote");
  assert.deepEqual(checkSources([{ ...q, text: q.text + " (Lee 12)" }]), []);
});

test("short heading-like lines with dates are not flagged as figures", () => {
  assert.deepEqual(checkSources([p("Jordan Smith"), p("11 December 2026")]), []);
});
