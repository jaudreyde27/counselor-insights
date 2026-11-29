import { CalendarView } from "@/components/CalendarView";
import { requireCounselor } from "@/lib/auth";
import { withCounselor } from "@/lib/db";
import { getCalendarItems, todayPacific } from "@/lib/data/appointments";
import { isMonth, monthRange, shiftMonth } from "@/lib/data/calendar-format";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ m?: string; open?: string; student?: string; new?: string }> }) {
  const counselor = await requireCounselor();
  const raw = await searchParams;
  const today = todayPacific();
  const month = isMonth(raw.m) ? raw.m : today.slice(0, 7);
  const { from, to } = monthRange(month);

  const { items, students } = await withCounselor(counselor.id, async (c) => ({
    items: await getCalendarItems(c, from, to),
    students: (await c.query<{ id: string; name: string }>("SELECT id, full_name AS name FROM students ORDER BY full_name")).rows,
  }));

  const studentParam = raw.student && UUID.test(raw.student) ? raw.student : undefined;
  const monthLabel = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <CalendarView
      key={`${month}-${raw.open ?? ""}`}
      month={month}
      monthLabel={monthLabel}
      prevHref={`/calendar?m=${shiftMonth(month, -1)}`}
      nextHref={`/calendar?m=${shiftMonth(month, 1)}`}
      todayHref="/calendar"
      today={today}
      items={items}
      students={students}
      initialOpen={raw.open && UUID.test(raw.open) ? raw.open : undefined}
      defaultStudent={studentParam}
      openForm={Boolean(studentParam || raw.new)}
    />
  );
}
