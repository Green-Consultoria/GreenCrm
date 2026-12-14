/**
 * Prazos em horário de expediente (G23). As datas são as da tela, "AAAA-MM-DD HH:mm:ss" no fuso da operação,
 * como o banco devolve; a conta é feita nesse relógio, sem converter fuso.
 */
export interface Calendar {
  /** Dias da semana com expediente: 1 é segunda, 7 é domingo. */
  weekdays: number[];
  /** "HH:mm". */
  start: string;
  end: string;
  /** "AAAA-MM-DD". */
  holidays: string[];
  /** Horas de expediente para o primeiro contato. */
  firstContactHours: number;
}

export const DEFAULT_CALENDAR: Calendar = { weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "18:00", holidays: [], firstContactHours: 2 };

const DAY = 86_400_000;
const MINUTE = 60_000;
const clock = /^([01]\d|2[0-3]):([0-5]\d)$/;

const parse = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(value);
  return match ? Date.UTC(+match[1]!, +match[2]! - 1, +match[3]!, +(match[4] ?? 0), +(match[5] ?? 0), +(match[6] ?? 0)) : NaN;
};
const format = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
const minutesOf = (value: string) => {
  const match = clock.exec(value);
  return match ? +match[1]! * 60 + +match[2]! : NaN;
};

/** Primeira falha da configuração, ou nada. */
export function calendarProblem(calendar: Calendar): string | null {
  const { weekdays, start, end, holidays, firstContactHours } = calendar;
  if (!weekdays.length || weekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) return "Escolha ao menos um dia da semana com expediente.";
  if (!(minutesOf(start) < minutesOf(end))) return "O expediente precisa começar antes de terminar.";
  if (holidays.some((day) => !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(parse(day)))) return "Feriado inválido: use uma data por linha, como 25/12/2026.";
  if (!Number.isInteger(firstContactHours) || firstContactHours < 1 || firstContactHours > 80) return "O prazo do primeiro contato vai de 1 a 80 horas de expediente.";
  return null;
}

const working = (calendar: Calendar, day: number) =>
  calendar.weekdays.includes(new Date(day).getUTCDay() || 7) && !calendar.holidays.includes(format(day).slice(0, 10));

export function withinBusinessHours(at: string, calendar: Calendar): boolean {
  const time = parse(at);
  const day = Math.floor(time / DAY) * DAY;
  const minute = (time - day) / MINUTE;
  return working(calendar, day) && minute >= minutesOf(calendar.start) && minute < minutesOf(calendar.end);
}

/** O instante em que se completam `minutes` de expediente depois de `from`. Fora do expediente o relógio para. */
export function addBusinessMinutes(from: string, minutes: number, calendar: Calendar): string {
  let time = parse(from);
  if (Number.isNaN(time) || calendarProblem(calendar)) return "";
  let left = minutes * MINUTE;
  // Limite de segurança: um ano de dias sem completar o prazo indica calendário sem expediente útil.
  for (let day = Math.floor(time / DAY) * DAY, scanned = 0; scanned < 730; day += DAY, scanned++) {
    if (!working(calendar, day)) continue;
    const opens = day + minutesOf(calendar.start) * MINUTE;
    const closes = day + minutesOf(calendar.end) * MINUTE;
    const begin = Math.max(time, opens);
    if (begin >= closes) continue;
    if (begin + left <= closes) return format(begin + left);
    left -= closes - begin;
    time = closes;
  }
  return "";
}

export const firstContactDue = (receivedAt: string, calendar: Calendar) => addBusinessMinutes(receivedAt, calendar.firstContactHours * 60, calendar);
