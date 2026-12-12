// The editor and the replay player must use the exact same document schema,
// otherwise recorded steps cannot be re-applied. Keep this the single source.
// Only ever ADD to the schema: older recordings must still replay.
import { getSchema, Mark, mergeAttributes } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";

/**
 * Marks a passage put in from one of the student's reading notes (a quotation,
 * their paraphrase or a citation), so the draft can be traced back to the note
 * and the reading it came from.
 */
export const SourceLink = Mark.create({
  name: "source",
  // Typing right after a quotation shouldn't extend it.
  inclusive: false,
  addAttributes() {
    return {
      note: { default: null, parseHTML: (el) => el.getAttribute("data-note"), renderHTML: (a) => (a.note ? { "data-note": a.note } : {}) },
      reading: { default: null, parseHTML: (el) => el.getAttribute("data-reading"), renderHTML: (a) => (a.reading ? { "data-reading": a.reading } : {}) },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-reading]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { class: "src-ref", title: "From your reading notes" }), 0];
  },
});

export const schemaExtensions = [
  StarterKit.configure({
    // Links are opened in the editor by accident far too often while drafting.
    link: { openOnClick: false },
  }),
  SourceLink,
];

let cached: ReturnType<typeof getSchema> | null = null;
export function getDocSchema() {
  if (!cached) cached = getSchema(schemaExtensions);
  return cached;
}
