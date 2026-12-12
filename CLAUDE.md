# Notes for Claude

- Read `PRINCIPLES.md` before designing features, changing the AI coach's prompts (`src/lib/coach/`), or
  writing student-facing text. It is the project's guiding ethos: writing is thinking, and the app exists to
  strengthen the student's thinking, never to write for them.
- The founder is a writing instructor, not a developer. When they need to do something themselves (GitHub,
  Vercel, Anthropic Console), give one small step at a time with exact button names.
- Production deploys come from the `main` branch via Vercel (https://researchsuites.vercel.app/).
  Keep `main` and `claude/friendly-brahmagupta-ugtxgi` in sync when pushing.
- Before pushing: `npm test`, `npm run typecheck`, and `npm run build` should all pass.
- Cloud: Supabase project `sgfdlgbnnrrtvwcdbbef` (URL and publishable key in `src/config/cloud.ts`; the key is
  public by design). Database tables and owner-only security rules: `supabase/schema.sql`; the founder runs any
  SQL changes in the Supabase SQL Editor. Sign-up uses email + password with email confirmation turned off,
  because Supabase's built-in email only reaches the account owner.
- Sync design (`src/lib/sync.ts`): the browser copy is the working copy; events upload as overlapping chunks
  (the last event is always re-sent). Test accounts created while testing should be listed for the founder to
  delete (Supabase: Authentication -> Users).
- Classes (`supabase/classes.sql`, `src/lib/classes.ts`): only accounts in `public.instructors` can create
  classes (teachers register themselves at sign-up, `supabase/roles.sql`); students join by code via the `join_class` function; instructors
  can read a project only after it is turned in to their class, up to the turned-in `event_count`.
- Course kits (`supabase/kits.sql`, `src/lib/coach/kits.ts`, `src/lib/kitsClient.ts`): a kit is course-level
  (catalog title, ethos, objectives, citation style, guidance), never per-assignment. A class stores a frozen
  copy (`classes.kit`) that can be swapped only until the first student joins (database trigger). The coach
  resolves the kit server-side (`src/lib/coach/kitServer.ts`): class kit, a teacher's own kit, a test kit
  (teachers only), else general writing. Core no-ghostwriting rules always come before kit text.
- Local testing of the coach route against Supabase needs `NODE_USE_ENV_PROXY=1` (the sandbox proxies HTTPS).
- Moodle (LTI 1.3; `supabase/lti.sql`, `src/lib/lti/`, `src/app/api/lti/`): a teacher connects a class from
  the class page (Moodle course-level external tool). The server uses `SUPABASE_SECRET_KEY` (Vercel env only)
  to create placeholder-email accounts for Moodle students (never matched by email), enroll them, and sign
  them in via a one-time magic link redeemed server-side. Teachers link their Moodle identity once by signing
  in; only the class owner can. `/api/lti/jwks` publishes no key yet (no grade services).
- Read, the suite's reader (`supabase/readings.sql`, `src/lib/readings.ts`, `src/lib/reading/`,
  `src/components/Reader.tsx`, `NotesBook.tsx`, `ClassReadings.tsx`; routes `/read/[classId]/[readingId]` and
  `/notes/[classId]`): a class's teacher uploads PDFs to the private `readings` bucket (`<class_id>/<id>.pdf`);
  enrolled students read them. A student's notes (`reading_notes`: quote + rects in PDF points, `gist` in their
  own words, `response`, tags) are theirs to change; the class's teacher can read them, and students are told so
  on screen. A trigger keeps each note's `class_id` equal to its reading's. The PDF view (`pdfView.ts`) is ported
  from the desktop Marginalia (github.com/chapter57/marginalia) and uses `pdfjs-dist`.
- Plain names only: the reader is **Read** and the editor **Write** (the founder dropped the Marginalia and Folio
  names; don't bring back product names students have to remember). The desktop Marginalia app is a separate project.
- Write's side panels (`SourcesPanel`, `OutlinePanel`, `CheckPanel`, `CoachPanel`): one open at a time. Text the
  suite inserts (a note, the outline, Works Cited) is recorded as one `steps` event with `ui: "insert"` and `via`,
  so the replay and stats keep it apart from typing and pasting. Note text carries the `source` mark (schema
  addition) linking it to the reading note. Citations: `src/lib/reading/cite.ts` (MLA 9). The source check
  (`src/lib/sourceCheck.ts`) is plain rules, no AI. Outlines live in their own IndexedDB store (`outlines`,
  DB version 3) and sync to `projects.outline`.
- Collaboration (`supabase/collaboration.sql`, `src/lib/collab.ts`): `replay_comments` (teacher comments pinned
  to an event index of a turned-in project), `class_progress` (numbers only, reported by the student's browser
  for class projects; never text), `peer_drafts` and `peer_notes` (peer review; reviewers see their own notes,
  the writer and teacher see all). Components: `ClassDashboard`, `PeerShareButton`, `PeerList`, `PeerReview`;
  routes `/peer/[classId]` and `/peer/[classId]/[draftId]`. Until the SQL is run, these show a setup message or
  nothing, and writing is unaffected.
