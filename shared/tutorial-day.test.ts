import { describe, expect, it } from "vitest";
import {
  assignApartment,
  parseTutorialDay,
  scheduleCleaner,
  stripTutorialAssignments,
  TUTORIAL_DAY_TEMPLATE,
  TutorialDayError,
  unassignedApartments,
} from "./tutorial-day";

describe("parseTutorialDay", () => {
  it("accetta il template e tiene gli appartamenti nei container", () => {
    const day = parseTutorialDay(TUTORIAL_DAY_TEMPLATE);
    expect(day.workDate).toBe("2026-12-21");
    expect(day.cleaners).toHaveLength(1);
    expect(unassignedApartments(day, "early-out")).toHaveLength(1);
  });

  it("legge anche tasks e duration al posto di apartments e cleaning_time", () => {
    const day = parseTutorialDay({
      date: "2026-12-22",
      cleaners: [{ id: 1, name: "Ada" }],
      tasks: [
        {
          id: 10,
          name: "100",
          address: "Via Roma 1",
          lat: "45.46",
          lng: "9.19",
          duration: "1.30",
          priority: "high_priority",
        },
      ],
    });
    expect(day.apartments[0].cleaning_time).toBe(90);
    expect(day.apartments[0].priority).toBe("high");
  });

  it("rifiuta un cleaner assegnato che non è convocato", () => {
    expect(() =>
      parseTutorialDay({
        workDate: "2026-12-21",
        cleaners: [{ id: 1, name: "Ada" }],
        apartments: [
          {
            task_id: 10,
            logistic_code: "100",
            address: "Via Roma 1",
            lat: 45.46,
            lng: 9.19,
            cleaning_time: 60,
            priority: "low",
            assigned_cleaner_id: 99,
          },
        ],
      }),
    ).toThrow(TutorialDayError);
  });
});

describe("stripTutorialAssignments", () => {
  it("toglie assegnazioni e collaboratori lasciando triade e lock", () => {
    const day = parseTutorialDay({
      ...TUTORIAL_DAY_TEMPLATE,
      apartments: [
        {
          ...TUTORIAL_DAY_TEMPLATE.apartments[0],
          assigned_cleaner_id: 9001,
          sequence: 1,
          collaborator_ids: [9001],
          locked: true,
          triade: { name: "Base", weight: 1, color: "#4363D8" },
        },
      ],
    });
    const stripped = stripTutorialAssignments(day);
    expect(stripped.apartments[0].assigned_cleaner_id).toBeNull();
    expect(stripped.apartments[0].collaborator_ids).toEqual([]);
    expect(stripped.apartments[0].locked).toBe(true);
    expect(stripped.apartments[0].triade?.weight).toBe(1);
  });
});

describe("scheduleCleaner", () => {
  it("assegna in locale e calcola inizio dopo checkout e viaggio", () => {
    const imported = parseTutorialDay(TUTORIAL_DAY_TEMPLATE);
    const assigned = assignApartment(imported, 91001, 9001);
    const stops = scheduleCleaner(assigned, assigned.cleaners[0]);
    expect(stops).toHaveLength(1);
    expect(stops[0].startMin).toBeGreaterThanOrEqual(10 * 60);
    expect(stops[0].endMin).toBe(stops[0].startMin + 90);
  });
});
