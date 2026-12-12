# Changelog

## 1.2.0 (unreleased)

- Plain names: the reader is now **Read** and the writing editor **Write**, both inside Research Suite
- Sources panel in Write: each reading note can go into the draft as a quotation (long ones as a block
  quotation), in the student's own words, or as a citation alone, with the MLA in-text citation added. The
  inserted text stays linked to its note; clicking it shows the note. One button adds a Works Cited list for
  the readings the draft cites
- Outline panel: the argument as points in the student's own words, each with its supporting notes. It can
  start from the tags on their notes and goes into the draft as a numbered list
- Check sources: highlights quotations, numbers and research claims with no citation nearby, and long
  paragraphs with no source at all. It suggests; the student decides
- Teachers pin comments to moments in a turned-in replay; the student sees them in their own replay, and
  playback stops at them
- Class dashboard on the class page: who has not started, is writing, has stalled (3 to 14 days, the teacher
  picks) or has turned in, with words, writing time, reading notes and large pastes (300 or more
  characters). Students are told on the writing screen that the teacher sees these numbers, not the draft
- Peer review: a student shares a draft with the class; classmates highlight passages and take notes on them
  as they do on readings. The writer and the teacher see every note
- The replay marks text that came from reading notes and counts it apart from typing and pasting
- Database: run `supabase/collaboration.sql` once

## 1.1.0 (11 December 2026)

- Marginalia, the suite's reader: teachers add PDF readings to a class; students read them, highlight
  passages, put each in their own words, add a question or response, tag notes, and see every note with a
  tag gathered in one place
- Teachers see each student's reading notes (or everyone's, by tag) from the class page, read-only
- Database: run `supabase/readings.sql` once

## 1.0.0 (26 November 2026)

- Writing editor with full process recording and private mode
- Replay player with markers, speed control and process statistics
- Voice and text reflections pinned to moments in the replay
- AI writing coach (Claude Haiku 5.5) with five modes and ENGL 102 course skills
- Download: MLA-formatted paper (Word, PDF), replay video (MP4), project file for Moodle
- User's manual: https://claude.ai/artifact/GNbbEEJmcCGmwdpzcy8URr
