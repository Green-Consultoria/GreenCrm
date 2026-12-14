import { describe, expect, it } from "vitest";
import { addBusinessMinutes, calendarProblem, DEFAULT_CALENDAR, firstContactDue, withinBusinessHours } from "@green/domain";

// 11/12/2026 é sexta-feira.
describe("G23 · prazos seguem o expediente", () => {
  const calendar = { ...DEFAULT_CALENDAR, holidays: ["2026-12-14"] };

  it("dentro do expediente soma direto", () => {
    expect(firstContactDue("2026-12-11 10:15:00", calendar)).toBe("2026-12-11 12:15:00");
  });

  it("chegada fora do expediente começa a contar na próxima abertura, pulando fim de semana e feriado", () => {
    // Sexta à noite; segunda é feriado.
    expect(firstContactDue("2026-12-11 22:00:00", calendar)).toBe("2026-12-15 11:00:00");
    expect(firstContactDue("2026-12-12 10:00:00", calendar)).toBe("2026-12-15 11:00:00");
    expect(firstContactDue("2026-12-15 07:30:00", calendar)).toBe("2026-12-15 11:00:00");
  });

  it("o que sobra do dia passa para o dia útil seguinte", () => {
    expect(firstContactDue("2026-12-11 17:00:00", calendar)).toBe("2026-12-15 10:00:00");
    expect(addBusinessMinutes("2026-12-15 09:00:00", 9 * 60, calendar)).toBe("2026-12-15 18:00:00");
    expect(addBusinessMinutes("2026-12-15 09:00:00", 9 * 60 + 1, calendar)).toBe("2026-12-16 09:01:00");
  });

  it("sabe se o instante está no expediente", () => {
    expect(withinBusinessHours("2026-12-11 09:00:00", calendar)).toBe(true);
    expect(withinBusinessHours("2026-12-11 18:00:00", calendar)).toBe(false);
    expect(withinBusinessHours("2026-12-12 10:00:00", calendar)).toBe(false);
    expect(withinBusinessHours("2026-12-14 10:00:00", calendar)).toBe(false);
  });

  it("recusa configuração que não fecha", () => {
    expect(calendarProblem(calendar)).toBeNull();
    for (const bad of [{ weekdays: [] }, { weekdays: [8] }, { start: "18:00", end: "09:00" }, { end: "25:00" }, { holidays: ["natal"] }, { firstContactHours: 0 }]) {
      expect(calendarProblem({ ...calendar, ...bad }), JSON.stringify(bad)).toBeTruthy();
    }
    expect(addBusinessMinutes("2026-12-11 10:00:00", 60, { ...calendar, weekdays: [] })).toBe("");
  });
});
