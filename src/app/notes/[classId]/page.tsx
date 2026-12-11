"use client";
import { useParams } from "next/navigation";
import { Suspense } from "react";
import NotesBook from "@/components/NotesBook";

function Page() {
  const { classId } = useParams<{ classId: string }>();
  return <NotesBook classId={classId} />;
}

export default function NotesPage() {
  return (
    <Suspense fallback={<main className="home"><p className="muted">Loading…</p></main>}>
      <Page />
    </Suspense>
  );
}
