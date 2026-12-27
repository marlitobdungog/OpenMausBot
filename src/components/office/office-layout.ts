import type { OfficeStatus } from "./office-status";

export type OfficePose = "type" | "sit" | "stand" | "talk" | "raise";
export type Point = readonly [x: number, z: number];

export interface OfficeSpot {
  room: OfficeRoom;
  at: Point;
  turn: number;
  pose: OfficePose;
  /** The way out to the hall, nearest first. */
  via: readonly Point[];
}

export type OfficeRoom = "desks" | "team" | "you" | "lounge";

export interface OfficeLayout {
  width: number;
  depth: number;
  /** Where the desks end and the shared rooms begin. */
  split: number;
  desks: OfficeSpot[];
  team: OfficeSpot[];
  you: OfficeSpot[];
  lounge: OfficeSpot[];
  doors: Record<OfficeRoom, Point>;
  /** Where each lounge pouf stands; the first seats are the sofa and armchairs. */
  poufs: Point[];
}

export const HALL_Z = 7;
export const LOUNGE_Z = 8;
const SHARED_WIDTH = 13;
const DESK_COLUMN = 3.7;
const DESK_ROW = 2.4;
/** Filled in this order, so the first poufs stand apart and clear of the sofa behind them. */
const POUF_X = [5.7, 8.1, 10.5, 6.9, 9.3, 11.7, 3.3, 4.5];
const POUFS_PER_ROW = POUF_X.length;
const FIXED_SEATS = 6;

const toward = ([x, z]: Point, [tx, tz]: Point) => Math.atan2(tx - x, tz - z);

/** An office with a desk, a lounge seat and a place at your desk for every bot. The back corner is 0, 0. */
export function officeLayout(count: number): OfficeLayout {
  const bots = Math.max(1, count);
  const columns = bots <= 10 ? 2 : bots <= 18 ? 3 : 4;
  const rows = Math.max(4, Math.ceil(bots / columns));
  const split = columns * DESK_COLUMN + 0.6;
  const poufRows = Math.max(1, Math.ceil((bots - FIXED_SEATS) / POUFS_PER_ROW));
  const depth = Math.max(14, 9.4 + (rows - 3) * DESK_ROW + 2.2, LOUNGE_Z + 5.8 + (poufRows - 1) * 1.3);

  const desks: OfficeSpot[] = [];
  for (let row = 0; row < rows; row++) {
    const z = row < 2 ? 1.6 + row * DESK_ROW : 9.4 + (row - 2) * DESK_ROW;
    for (let column = 0; column < columns; column++) {
      const x = 2.05 + column * DESK_COLUMN;
      desks.push({ room: "desks", at: [x, z], turn: -Math.PI / 2, pose: "type", via: [[x + 1.1, z], [x + 1.1, HALL_Z]] });
    }
  }

  const table: Point = [split + 3.25, 3.1];
  const team = [[1.85, 1.75], [2.75, 2.55]].flatMap(([rx, rz]) => [150, 30, 95, 325, 210, 265, 0, 180].map((degrees): OfficeSpot => {
    const angle = (degrees * Math.PI) / 180;
    const at: Point = [table[0] + Math.cos(angle) * rx!, table[1] + Math.sin(angle) * rz!];
    const side = at[0] < table[0] ? -2.6 : 2.6;
    return { room: "team", at, turn: toward(at, table), pose: "talk", via: at[1] < table[1] + 0.2 ? [[table[0] + side, 4.3]] : [] };
  }));

  const chair: Point = [split + 11.6, 3];
  const you = [[8.7, 3.2], [8.7, 2], [8.7, 4.4], [7.5, 5.2], [9.9, 5.5], [11.1, 5.5], [12.2, 5.5], [7.5, 3.8], [7.5, 2.5], [7.5, 1.2]]
    .map(([x, z]): OfficeSpot => ({ room: "you", at: [split + x!, z!], turn: toward([split + x!, z!], chair), pose: "raise", via: [] }));

  const row: Point = [split + 5.2, LOUNGE_Z + 2.1];
  const aisle: Point = [split + 5.4, LOUNGE_Z + 4.7];
  const sofa = [2.5, 4.3, 3.4].map((z): OfficeSpot => (
    { room: "lounge", at: [split + 1.05, LOUNGE_Z + z], turn: Math.PI / 2, pose: "sit", via: [[split + 2.4, LOUNGE_Z + z]] }));
  const poufs: Point[] = [];
  for (let index = 0; index < poufRows * POUFS_PER_ROW; index++) {
    poufs.push([split + POUF_X[index % POUFS_PER_ROW]!, LOUNGE_Z + 5.25 + Math.floor(index / POUFS_PER_ROW) * 1.3]);
  }
  const lounge: OfficeSpot[] = [
    sofa[0]!, sofa[1]!,
    ...[6.6, 8.2].map((x): OfficeSpot => ({ room: "lounge", at: [split + x, LOUNGE_Z + 1.1], turn: 0, pose: "sit", via: [[split + x, row[1]], row] })),
    { room: "lounge", at: [split + 10.8, LOUNGE_Z + 1.7], turn: 0.3, pose: "stand", via: [[split + 10.6, row[1]], row] },
    sofa[2]!,
    ...poufs.map((at): OfficeSpot => ({ room: "lounge", at, turn: Math.PI / 4, pose: "sit", via: [[at[0], at[1] - 0.6], aisle, row] })),
  ];

  return {
    width: split + SHARED_WIDTH, depth, split, desks, team, you, lounge, poufs: bots > FIXED_SEATS ? poufs.slice(0, bots - FIXED_SEATS) : [],
    doors: { desks: [split - 0.6, HALL_Z], team: [table[0], 6.4], you: [split + 7.6, 6.6], lounge: [split + 2.3, 7.6] },
  };
}

const ROOM_OF: Record<OfficeStatus, OfficeRoom> = { waiting: "you", room: "team", teammate: "team", working: "desks", failed: "desks", idle: "lounge" };

/** The free spot for a status. A bot keeps the one it has while its room stays the same. */
export function pickSpot(layout: OfficeLayout, status: OfficeStatus, index: number, current: OfficeSpot | undefined, taken: ReadonlySet<OfficeSpot>): OfficeSpot {
  const room = ROOM_OF[status];
  if (current?.room === room) return current;
  if (room === "desks") return layout.desks[index]!;
  const spots = layout[room];
  return spots.find((spot) => !taken.has(spot)) ?? spots[index % spots.length]!;
}

export function walkTo(layout: OfficeLayout, from: OfficeSpot, to: OfficeSpot): Point[] {
  return [...from.via, ...(from.room === to.room ? [] : [layout.doors[from.room], layout.doors[to.room]]), ...[...to.via].reverse(), to.at];
}
