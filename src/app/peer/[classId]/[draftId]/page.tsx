"use client";
import { useParams } from "next/navigation";
import PeerReview from "@/components/PeerReview";

export default function PeerReviewPage() {
  const { classId, draftId } = useParams<{ classId: string; draftId: string }>();
  return <PeerReview key={draftId} classId={classId} draftId={draftId} />;
}
