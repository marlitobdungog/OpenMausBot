import type { Bot, Group, Task } from "@/state/store";
import { endedOnFailure } from "@/lib/mascot";
import { isArchived, isSnoozed, isWorking, orderedThreadList } from "../SidebarThreadRow";
import { roomThreadActivity } from "../SidebarBotActivity";
import { roomThreadSpeakerId } from "@/lib/room-threads";
import { fromPerson } from "@/lib/unread-divider";

export type OfficeStatus = "waiting" | "room" | "working" | "failed" | "teammate" | "idle";

export interface OfficeTask {
  threadId: string;
  title: string;
  /** What you last asked, in the chat the bot has open: its main chat's own title says nothing. */
  ask?: string;
  status: OfficeStatus;
  unread: boolean;
  room?: string;
}

export interface OfficeBot {
  id: string;
  status: OfficeStatus;
  /** The chats behind the status first, then the latest quiet ones. */
  tasks: OfficeTask[];
}

const QUIET_TASKS = 4;
const RANK: Record<OfficeStatus, number> = { waiting: 0, room: 1, working: 2, failed: 3, teammate: 4, idle: 5 };

type OfficeSource = Pick<Bot, "id" | "threadId" | "tasks" | "busy" | "activity" | "unread" | "waitingForTeammates" | "messages">;

function ownTasks(bot: OfficeSource): Task[] {
  return bot.tasks ?? [{
    threadId: bot.threadId, title: "New thread", createdAt: 0,
    busy: bot.busy, activity: bot.activity, unread: bot.unread, waitingForTeammates: bot.waitingForTeammates,
  }];
}

function ownStatus(task: Task, bot: OfficeSource): OfficeStatus {
  if (task.activity === "waiting-on-you") return "waiting";
  if (isWorking(task) || task.activity === "parked.computer") return "working";
  if (task.threadId === bot.threadId && endedOnFailure(bot.messages)) return "failed";
  return task.waitingForTeammates ? "teammate" : "idle";
}

function lastAsk(messages: Bot["messages"] | undefined): string | undefined {
  const line = messages?.findLast((message) => message.role === "user" && message.kind === "text");
  return line && fromPerson(line) ? line.text?.replace(/\s+/g, " ").trim().slice(0, 200) || undefined : undefined;
}

function roomTasks(bot: OfficeSource, groups: readonly Group[], bots: readonly Bot[]): OfficeTask[] {
  return groups.flatMap((group) => {
    const threads = group.tasks ?? [{ threadId: group.threadId, title: group.name, activity: undefined }];
    return threads.filter((task) => roomThreadSpeakerId(group, task.threadId) === bot.id).map((task): OfficeTask => ({
      threadId: task.threadId, title: task.title, room: group.name, unread: false,
      status: roomThreadActivity(group, task, bots).activity === "waiting-on-you" ? "waiting" : "room",
    }));
  });
}

export function officeBot(bot: OfficeSource, groups: readonly Group[], bots: readonly Bot[]): OfficeBot {
  const own = orderedThreadList(ownTasks(bot))
    .map((task) => {
      const status = ownStatus(task, bot);
      const ask = status !== "idle" && task.threadId === bot.threadId ? lastAsk(bot.messages) : undefined;
      return { task, row: { threadId: task.threadId, title: task.title, ...(ask ? { ask } : {}), status, unread: task.unread === true } satisfies OfficeTask };
    });
  const active = [...roomTasks(bot, groups, bots), ...own.filter(({ row }) => row.status !== "idle").map(({ row }) => row)]
    .sort((a, b) => RANK[a.status] - RANK[b.status]);
  const quiet = own
    .filter(({ task, row }) => row.status === "idle" && !task.routineRunId && !isArchived(task) && !isSnoozed(task))
    .slice(0, QUIET_TASKS).map(({ row }) => row);
  const status = bot.activity === "waiting-on-you" ? "waiting"
    : active[0]?.status ?? (bot.busy ? "working" : bot.waitingForTeammates ? "teammate" : "idle");
  return { id: bot.id, status, tasks: [...active, ...quiet] };
}

/** How long a new status must last before a bot walks for it, so a one-second task moves nobody. */
export const OFFICE_HOLD_MS = 3_000;

export interface SettledStatus {
  shown: OfficeStatus;
  next?: { status: OfficeStatus; at: number };
}

/** An ask, and the end of one, shows at once. */
export function settleStatus(held: SettledStatus | undefined, status: OfficeStatus, now: number): SettledStatus {
  if (!held || status === "waiting" || held.shown === "waiting") return { shown: status };
  if (status === held.shown) return { shown: held.shown };
  if (held.next?.status !== status) return { shown: held.shown, next: { status, at: now + OFFICE_HOLD_MS } };
  return now >= held.next.at ? { shown: status } : held;
}
