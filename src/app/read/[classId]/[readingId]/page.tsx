"use client";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import Reader from "@/components/Reader";

function Page() {
  const { classId, readingId } = useParams<{ classId: string; readingId: string }>();
  const q = useSearchParams();
  return <Reader key={`${readingId}-${q.get("student") ?? ""}`} classId={classId} readingId={readingId} studentId={q.get("student") ?? undefined} noteId={q.get("note") ?? undefined} />;
}

export default function ReadPage() {
  return (
    <Suspense fallback={<main className="home"><p className="muted">Loading…</p></main>}>
      <Page />
    </Suspense>
  );
}
