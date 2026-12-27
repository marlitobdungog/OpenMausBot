import { describe, expect, it } from "vitest";
import type { Bot, Group, Task } from "@/state/store";
import { OFFICE_HOLD_MS, officeBot, settleStatus } from "./office-status";

const task = (threadId: string, extra: Partial<Task> = {}): Task => ({ threadId, title: threadId, createdAt: 1, ...extra }) as Task;
const bot = (extra: Partial<Bot> = {}): Bot => ({ id: "ada", name: "Ada", threadId: "main", tasks: [task("main")], messages: [], ...extra }) as unknown as Bot;
const room = (extra: Partial<Group> = {}): Group =>
  ({ id: "g", name: "Launch", threadId: "room", memberIds: ["ada"], bulletin: "", unread: false, createdAt: 0, messages: [], ...extra }) as unknown as Group;
const failure = [{ id: "m", role: "bot", kind: "activity", text: "Stopped", at: 1, tool: { name: "error", ok: false } }] as unknown as Bot["messages"];
const see = (one: Bot, groups: Group[] = []) => officeBot(one, groups, [one]);

describe("where a bot is in the office", () => {
  it("is at your desk while it waits on you, whatever else it does", () => {
    const view = see(bot({ tasks: [task("main", { busy: true }), task("ask", { activity: "waiting-on-you" })] }), [room({ busyBotId: "ada" })]);
    expect(view.status).toBe("waiting");
    expect(view.tasks.map(({ threadId, status }) => [threadId, status])).toEqual([["ask", "waiting"], ["room", "room"], ["main", "working"]]);
  });

  it("is at your desk when only its group chat waits on you", () => {
    const view = see(bot(), [room({ tasks: [{ threadId: "room", title: "Plan", createdAt: 1, busyBotId: "ada", activity: "waiting-on-you" }] } as Partial<Group>)]);
    expect(view).toMatchObject({ status: "waiting", tasks: [{ threadId: "room", room: "Launch" }, { threadId: "main" }] });
  });

  it("is at the team table while it speaks in a group chat, and another member is not", () => {
    const groups = [room({ busyBotId: "ada" })];
    expect(see(bot(), groups).status).toBe("room");
    expect(see(bot({ id: "bo" }), groups).status).toBe("idle");
  });

  it("is at its own desk while it works in its chat or runs a routine", () => {
    expect(see(bot({ tasks: [task("main", { busy: true })] })).status).toBe("working");
    const routine = see(bot({ tasks: [task("main"), task("run", { busy: true, routineRunId: "r1" })] }));
    expect(routine.status).toBe("working");
    expect(routine.tasks[0]!.threadId).toBe("run");
  });

  it("stays at its desk, marked, after its last turn failed, until it works again", () => {
    expect(see(bot({ messages: failure })).status).toBe("failed");
    expect(see(bot({ messages: failure, tasks: [task("main", { busy: true })] })).status).toBe("working");
  });

  it("is at the team table while it waits for a teammate, and in the lounge with nothing to do", () => {
    expect(see(bot({ tasks: [task("main", { waitingForTeammates: true })] })).status).toBe("teammate");
    expect(see(bot())).toMatchObject({ status: "idle", tasks: [{ threadId: "main", status: "idle" }] });
  });

  it("names the open chat's work by what you last asked, and only while it is at it", () => {
    const messages = [{ id: "u", role: "user", kind: "text", text: "Compare\n three venues", at: 1 }, { id: "b", role: "bot", kind: "text", text: "On it", at: 2 }] as unknown as Bot["messages"];
    const view = see(bot({ messages, tasks: [task("main", { busy: true }), task("side", { busy: true })] }));
    expect(view.tasks.map(({ threadId, ask }) => [threadId, ask])).toEqual(expect.arrayContaining([["main", "Compare three venues"], ["side", undefined]]));
    expect(see(bot({ messages })).tasks[0]!.ask).toBeUndefined();
  });

  it("reads the bot's own flags where the server sends no chats", () => {
    expect(see(bot({ tasks: undefined, busy: true })).status).toBe("working");
    expect(see(bot({ tasks: undefined, activity: "waiting-on-you" })).status).toBe("waiting");
  });

  it("lists every active chat but only the latest quiet ones, without archived chats and old routine runs", () => {
    const quiet = Array.from({ length: 9 }, (_, index) => task(`quiet-${index}`));
    const view = see(bot({ threadId: "quiet-0", tasks: [...quiet, task("old", { archivedAt: 1 }), task("run", { routineRunId: "r" }), task("a", { busy: true }), task("b", { busy: true })] }));
    expect(view.tasks.filter(({ status }) => status === "working")).toHaveLength(2);
    expect(view.tasks.filter(({ status }) => status === "idle")).toHaveLength(4);
    expect(view.tasks.map(({ threadId }) => threadId)).not.toEqual(expect.arrayContaining(["old"]));
    expect(view.tasks.map(({ threadId }) => threadId)).not.toEqual(expect.arrayContaining(["run"]));
  });
});

describe("when a bot moves", () => {
  it("moves for a status that lasts, and never for one that came and went", () => {
    const start = settleStatus(undefined, "idle", 0);
    const pending = settleStatus(start, "working", 100);
    expect(pending.shown).toBe("idle");
    expect(settleStatus(pending, "working", 100 + OFFICE_HOLD_MS - 1).shown).toBe("idle");
    expect(settleStatus(pending, "working", 100 + OFFICE_HOLD_MS)).toEqual({ shown: "working" });
    const gone = settleStatus(pending, "idle", 500);
    expect(gone).toEqual({ shown: "idle" });
    expect(settleStatus(gone, "working", 100 + OFFICE_HOLD_MS).shown).toBe("idle");
  });

  it("shows an ask at once, and its answer at once", () => {
    const asked = settleStatus(settleStatus(undefined, "working", 0), "waiting", 1);
    expect(asked).toEqual({ shown: "waiting" });
    expect(settleStatus(asked, "working", 2)).toEqual({ shown: "working" });
  });
});
