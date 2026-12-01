import { notFound } from "next/navigation";
import { prefillDate } from "@/lib/data/calendar-format";
import { StudentProfile } from "./StudentProfile";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function StudentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ date?: string }>;
}) {
  const { id } = await params;
  const { date } = await searchParams;
  if (!UUID.test(id)) notFound();
  return <StudentProfile id={id} addDate={prefillDate(date)} />;
}
