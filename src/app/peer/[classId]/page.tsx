"use client";
import { useParams } from "next/navigation";
import PeerList from "@/components/PeerList";

export default function PeerListPage() {
  const { classId } = useParams<{ classId: string }>();
  return <PeerList key={classId} classId={classId} />;
}
