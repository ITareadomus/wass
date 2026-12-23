import { describe, expect, it } from "vitest";
import { HK_CONSTRAINT_PRESETS } from "./hk-constraint-settings";
import {
  assignBalancedDay,
  type BalancedCleaner,
  type BalancedInput,
  type BalancedTask,
} from "./balanced-assignment";

function task(partial: Partial<BalancedTask> & Pick<BalancedTask, "taskId">): BalancedTask {
  return {
    logisticCode: partial.taskId,
    lat: 41.9,
    lng: 12.5,
    cleaningMin: 60,
    checkoutMin: 10 * 60,
    checkinMin: 16 * 60,
    priority: "HP",
    triadeWeight: 1,
    premium: false,
    straordinaria: false,
    typeApt: "standard",
    isOffice: false,
    ...partial,
  };
}

function cleaner(partial: Partial<BalancedCleaner> & Pick<BalancedCleaner, "cleanerId">): BalancedCleaner {
  return {
    role: "Standard",
    triadeWeight: 1,
    startMin: 10 * 60,
    endMin: 20 * 60,
    fixedCount: 0,
    fixedWorkMin: 0,
    fixedBlocks: [],
    fixedHasLongOt: false,
    fixedHasAnyOt: false,
    anchor: null,
    targetMin: null,
    ...partial,
  };
}

function input(partial: Partial<BalancedInput> & Pick<BalancedInput, "tasks" | "cleaners">): BalancedInput {
  return {
    settings: { ...HK_CONSTRAINT_PRESETS.balanced, travelHardMaxMin: 45 },
    apartmentTypes: {
      standard_apt: [],
      premium_apt: [],
      straordinario_apt: [],
      formatore_apt: [],
      ufficio_apt: [],
    },
    formatore: null,
    ...partial,
  };
}

describe("assignBalancedDay", () => {
  it("assegna tutti gli appartamenti quando i vincoli sono rispettabili", () => {
    const result = assignBalancedDay(
      input({
        cleaners: [
          cleaner({ cleanerId: 1, triadeWeight: 2 }),
          cleaner({ cleanerId: 2, triadeWeight: 2 }),
        ],
        tasks: [
          task({ taskId: 1, lat: 41.9, lng: 12.5, checkoutMin: 10 * 60, checkinMin: 14 * 60 }),
          task({ taskId: 2, lat: 41.901, lng: 12.501, checkoutMin: 10 * 60, checkinMin: 15 * 60 }),
          task({ taskId: 3, lat: 41.91, lng: 12.51, checkoutMin: 11 * 60, checkinMin: 16 * 60 }),
        ],
      }),
    );
    expect(result.blocked).toBeUndefined();
    expect(result.unassigned).toEqual([]);
    expect(result.assignments).toHaveLength(3);
    expect(result.windowViolationMin).toBe(0);
    expect(result.triadeViolations).toBe(0);
  });

  it("non parte se mancano cleaner del livello triade richiesto", () => {
    const result = assignBalancedDay(
      input({
        cleaners: [cleaner({ cleanerId: 1, triadeWeight: 1 })],
        tasks: [task({ taskId: 10, triadeWeight: 3, cleaningMin: 90 })],
      }),
    );
    expect(result.blocked?.code).toBe("TRIADE_INSUFFICIENT");
    expect(result.assignments).toEqual([]);
  });

  it("assegna anche senza triade se l'utente lo chiede", () => {
    const result = assignBalancedDay(
      input({
        ignoreTriade: true,
        cleaners: [cleaner({ cleanerId: 1, triadeWeight: 1 })],
        tasks: [task({ taskId: 10, triadeWeight: 3, cleaningMin: 90 })],
      }),
    );
    expect(result.blocked).toBeUndefined();
    expect(result.assignments).toHaveLength(1);
    expect(result.assignments[0].cleanerId).toBe(1);
    expect(result.triadeViolations).toBe(1);
  });

  it("rispetta checkout e check-in quando c'è tempo", () => {
    const result = assignBalancedDay(
      input({
        cleaners: [cleaner({ cleanerId: 1, triadeWeight: 3 })],
        tasks: [
          task({
            taskId: 1,
            cleaningMin: 60,
            checkoutMin: 11 * 60,
            checkinMin: 13 * 60,
            triadeWeight: 2,
          }),
        ],
      }),
    );
    expect(result.assignments).toHaveLength(1);
    expect(result.assignments[0].startMin).toBeGreaterThanOrEqual(11 * 60);
    expect(result.assignments[0].endMin).toBeLessThanOrEqual(13 * 60);
    expect(result.windowViolationMin).toBe(0);
  });

  it("parte al checkout anche se è prima delle 11", () => {
    const result = assignBalancedDay(
      input({
        cleaners: [cleaner({ cleanerId: 1, startMin: 10 * 60, triadeWeight: 3 })],
        tasks: [
          task({
            taskId: 1,
            cleaningMin: 60,
            checkoutMin: 10 * 60,
            checkinMin: 16 * 60,
            priority: "HP",
            triadeWeight: 2,
          }),
        ],
      }),
    );
    expect(result.assignments).toHaveLength(1);
    expect(result.assignments[0].startMin).toBe(10 * 60);
  });

  it("non sovrappone i task ai blocchi preassegnati", () => {
    const result = assignBalancedDay(
      input({
        cleaners: [
          cleaner({
            cleanerId: 1,
            triadeWeight: 3,
            fixedCount: 1,
            fixedWorkMin: 60,
            fixedBlocks: [{ startMin: 10 * 60, endMin: 12 * 60, lat: 41.9, lng: 12.5 }],
          }),
        ],
        tasks: [
          task({
            taskId: 2,
            cleaningMin: 60,
            checkoutMin: 10 * 60,
            checkinMin: 16 * 60,
          }),
        ],
      }),
    );
    expect(result.assignments).toHaveLength(1);
    const row = result.assignments[0];
    const overlaps = row.startMin < 12 * 60 && row.endMin > 10 * 60;
    expect(overlaps).toBe(false);
  });

  it("preferisce il cleaner più vicino a parità di orari e triade", () => {
    const result = assignBalancedDay(
      input({
        cleaners: [
          cleaner({
            cleanerId: 1,
            triadeWeight: 2,
            fixedCount: 1,
            fixedWorkMin: 30,
            fixedBlocks: [{ startMin: 10 * 60, endMin: 10 * 60 + 30, lat: 41.9, lng: 12.5 }],
          }),
          cleaner({
            cleanerId: 2,
            triadeWeight: 2,
            fixedCount: 1,
            fixedWorkMin: 30,
            fixedBlocks: [{ startMin: 10 * 60, endMin: 10 * 60 + 30, lat: 42.2, lng: 12.9 }],
          }),
        ],
        tasks: [task({ taskId: 7, lat: 41.901, lng: 12.501, triadeWeight: 1 })],
      }),
    );
    expect(result.assignments[0].cleanerId).toBe(1);
  });

  it("se la distanza è sopra la triade e la triade è ignorata, sceglie il cleaner più vicino", () => {
    const farHigh = cleaner({
      cleanerId: 1,
      triadeWeight: 3,
      fixedCount: 1,
      fixedWorkMin: 30,
      fixedBlocks: [{ startMin: 10 * 60, endMin: 10 * 60 + 30, lat: 42.2, lng: 12.9 }],
    });
    const nearLow = cleaner({
      cleanerId: 2,
      triadeWeight: 1,
      fixedCount: 1,
      fixedWorkMin: 30,
      fixedBlocks: [{ startMin: 10 * 60, endMin: 10 * 60 + 30, lat: 41.9, lng: 12.5 }],
    });
    const apartment = task({ taskId: 8, lat: 41.901, lng: 12.501, triadeWeight: 3 });

    const triadeFirst = assignBalancedDay(
      input({
        ignoreTriade: true,
        cleaners: [farHigh, nearLow],
        tasks: [apartment],
        settings: {
          ...HK_CONSTRAINT_PRESETS.balanced,
          travelHardMaxMin: 45,
          constraintOrder: ["triadeCeiling", "travel", "checkout", "checkin", "workloadBalance"],
        },
      }),
    );
    const travelFirst = assignBalancedDay(
      input({
        ignoreTriade: true,
        cleaners: [farHigh, nearLow],
        tasks: [apartment],
        settings: {
          ...HK_CONSTRAINT_PRESETS.balanced,
          travelHardMaxMin: 45,
          constraintOrder: ["travel", "triadeCeiling", "checkout", "checkin", "workloadBalance"],
        },
      }),
    );

    expect(triadeFirst.assignments[0].cleanerId).toBe(1);
    expect(travelFirst.assignments[0].cleanerId).toBe(2);
  });

  it("non duplica gli appartamenti quando il carico è il vincolo più alto", () => {
    const result = assignBalancedDay(
      input({
        cleaners: [
          cleaner({ cleanerId: 1, triadeWeight: 3 }),
          cleaner({ cleanerId: 2, triadeWeight: 3 }),
          cleaner({ cleanerId: 3, triadeWeight: 3 }),
        ],
        tasks: [
          task({ taskId: 1, lat: 41.9, lng: 12.5, cleaningMin: 90 }),
          task({ taskId: 2, lat: 41.91, lng: 12.51, cleaningMin: 60 }),
          task({ taskId: 3, lat: 41.92, lng: 12.52, cleaningMin: 120 }),
          task({ taskId: 4, lat: 41.93, lng: 12.53, cleaningMin: 45 }),
          task({ taskId: 5, lat: 41.94, lng: 12.54, cleaningMin: 75 }),
          task({ taskId: 6, lat: 41.95, lng: 12.55, cleaningMin: 30 }),
        ],
        settings: {
          ...HK_CONSTRAINT_PRESETS.balanced,
          travelHardMaxMin: 45,
          constraintOrder: ["workloadBalance", "checkout", "checkin", "triadeCeiling", "travel"],
        },
      }),
    );
    const ids = result.assignments.map((row) => row.taskId);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
  });
});
