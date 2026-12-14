/** Expediente, feriados e prazo do primeiro contato (G23), guardados nas configurações. */
import { calendarProblem, DEFAULT_CALENDAR, parseDate, toInt, type Calendar } from "@green/domain";
import type { Database, Db } from "../db";
import { BusinessError } from "../errors";
import { saveSetting } from "../users";
import { audit } from "./audit";

const KEYS: Record<keyof Calendar, string> = {
  weekdays: "green_sla_weekdays",
  start: "green_sla_start",
  end: "green_sla_end",
  holidays: "green_sla_holidays",
  firstContactHours: "green_sla_first_contact_hours",
};

const list = (value: unknown) => (Array.isArray(value) ? value : String(value ?? "").split(/[\s,;]+/)).map((item) => String(item).trim()).filter(Boolean);

export async function getCalendar(db: Db): Promise<Calendar> {
  const rows = await db.query("select setting_name, setting_value from green.settings where setting_name = any($1::text[])", [Object.values(KEYS)]);
  const saved = new Map(rows.map((row) => [row.setting_name as string, String(row.setting_value ?? "")]));
  const read = <T>(key: keyof Calendar, convert: (value: string) => T, fallback: T) => (saved.has(KEYS[key]) ? convert(saved.get(KEYS[key])!) : fallback);
  return {
    weekdays: read("weekdays", (value) => list(value).map(Number), DEFAULT_CALENDAR.weekdays),
    start: read("start", String, DEFAULT_CALENDAR.start),
    end: read("end", String, DEFAULT_CALENDAR.end),
    holidays: read("holidays", list, DEFAULT_CALENDAR.holidays),
    firstContactHours: read("firstContactHours", toInt, DEFAULT_CALENDAR.firstContactHours),
  };
}

export async function saveCalendar(database: Database, input: Record<string, unknown>, actorId: number): Promise<Calendar> {
  const calendar: Calendar = {
    weekdays: [...new Set(list(input.weekdays).map(Number))].sort((a, b) => a - b),
    start: String(input.start ?? "").trim(),
    end: String(input.end ?? "").trim(),
    holidays: [...new Set(list(input.holidays).map((day) => parseDate(day) ?? day))].sort(),
    firstContactHours: toInt(input.firstContactHours),
  };
  const problem = calendarProblem(calendar);
  if (problem) throw new BusinessError(problem);
  return database.tx(async (db) => {
    const old = await getCalendar(db);
    for (const [key, name] of Object.entries(KEYS)) await saveSetting(db, name, String(calendar[key as keyof Calendar]));
    await audit(db, "settings", 0, "deadlines_saved", old, calendar, actorId);
    return calendar;
  });
}

/** O relógio da operação, no formato das telas. `at` fixa o instante nos testes; nunca vem do navegador. */
export const localNow = async (db: Db, at?: string) => (await db.one("select coalesce($1::timestamptz, now())::timestamp(0)::text as now", [at ?? null]))!.now as string;
