import { describe, expect, it } from "vitest";
import { officeLayout, pickSpot, walkTo, type OfficeSpot } from "./office-layout";
import type { OfficeStatus } from "./office-status";

const seat = (count: number, status: OfficeStatus) => {
  const layout = officeLayout(count), taken = new Set<OfficeSpot>();
  for (let index = 0; index < count; index++) taken.add(pickSpot(layout, status, index, undefined, taken));
  return { layout, taken };
};

describe("the office floor", () => {
  it.each([1, 2, 8, 11, 19, 30, 60])("has a desk and a lounge seat of its own for each of %i bots, all inside the walls", (count) => {
    for (const status of ["working", "idle"] as const) {
      const { layout, taken } = seat(count, status);
      expect(taken.size).toBe(count);
      for (const { at: [x, z] } of taken) {
        expect(x).toBeGreaterThan(0.3);
        expect(x).toBeLessThan(layout.width);
        expect(z).toBeGreaterThan(0.3);
        expect(z).toBeLessThan(layout.depth);
      }
    }
  });

  it("gives eight bots their own places at the team table and at your desk", () => {
    expect(seat(8, "room").taken.size).toBe(8);
    expect(seat(8, "waiting").taken.size).toBe(8);
  });

  it("keeps a bot where it is while its room stays the same", () => {
    const layout = officeLayout(4), spot = pickSpot(layout, "room", 0, undefined, new Set());
    expect(pickSpot(layout, "teammate", 0, spot, new Set([spot]))).toBe(spot);
    expect(pickSpot(layout, "idle", 0, spot, new Set([spot])).room).toBe("lounge");
  });

  it("walks through the doors of both rooms and ends at the seat", () => {
    const layout = officeLayout(4), from = layout.desks[0]!, to = layout.lounge[0]!;
    const path = walkTo(layout, from, to);
    expect(path).toEqual(expect.arrayContaining([layout.doors.desks, layout.doors.lounge]));
    expect(path.at(-1)).toEqual(to.at);
  });
});
