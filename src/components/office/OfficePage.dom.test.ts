// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialState, StoreContext, type Bot } from "@/state/store";

const scene = vi.hoisted(() => ({ made: vi.fn(), update: vi.fn(), dispose: vi.fn(), broken: false }));
vi.mock("./office-scene", () => ({
  OfficeScene: class {
    constructor(options: unknown) {
      if (scene.broken) throw new Error("no WebGL");
      scene.made(options);
    }
    update = scene.update;
    dispose = scene.dispose;
    select() {}
    refresh() {}
    zoom() {}
    fit() {}
  },
}));
vi.mock("@/lib/live-events", () => ({ listenLiveFrames: () => () => {} }));
import { OfficePage } from "./OfficePage";

const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot =>
  ({ id, name, color: "blue", threadId: `${id}-main`, messages: [], tasks: [{ threadId: `${id}-main`, title: "Main chat", createdAt: 1 }], ...extra }) as unknown as Bot;
const dispatch = vi.fn();
let host: HTMLElement, root: ReturnType<typeof createRoot>;

async function show(bots: Bot[]) {
  const value = { state: { ...initialState, bots }, dispatch, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  await act(async () => root.render(createElement(StoreContext.Provider, { value }, createElement(OfficePage))));
}
const statusOf = (id: string) => host.querySelector(`[data-office-label="${id}"]`)?.getAttribute("data-office-status");
const click = (selector: string) => act(async () => { host.querySelector<HTMLButtonElement>(selector)!.click(); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async () => Response.json({ rows: [] }));
  vi.useFakeTimers();
  scene.broken = false;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const busy = (id: string) => bot(id, "Ada", { tasks: [{ threadId: "report", title: "Write the report", createdAt: 1, busy: true }] } as Partial<Bot>);

describe("the office page", () => {
  it("shows every bot but the hidden ones", async () => {
    await show([bot("ada", "Ada"), bot("bo", "Bo"), bot("starter", "Starter", { hidden: true })]);
    expect([...host.querySelectorAll("[data-office-bot]")].map((node) => node.getAttribute("data-office-bot"))).toEqual(["ada", "bo"]);
  });

  it("moves a bot only once its work has lasted, without building the office again", async () => {
    await show([bot("ada", "Ada")]);
    await show([busy("ada")]);
    expect(statusOf("ada")).toBe("idle");
    await act(async () => { vi.advanceTimersByTime(3_100); });
    expect(statusOf("ada")).toBe("working");
    expect(scene.update.mock.lastCall![0]).toEqual([expect.objectContaining({ id: "ada", status: "working" })]);
    expect(scene.made).toHaveBeenCalledOnce();
  });

  it("opens the very chat a listed task is in", async () => {
    await show([busy("ada")]);
    await click('[data-office-bot="ada"]');
    expect(host.querySelector('[data-office-panel="ada"]')!.textContent).toContain("Write the report");
    await click('[data-office-task="report"]');
    expect(JSON.stringify(dispatch.mock.calls)).toContain("report");
  });

  it("closes the panel with Escape", async () => {
    await show([bot("ada", "Ada")]);
    await click('[data-office-bot="ada"]');
    await act(async () => { host.querySelector('[data-office-panel="ada"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(host.querySelector("[data-office-panel]")).toBeNull();
  });

  it("still lists the bots and their chats where 3D is unavailable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    scene.broken = true;
    await show([busy("ada")]);
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("Couldn't draw the office here");
    await click('[data-office-bot="ada"]');
    expect(host.querySelector('[data-office-task="report"]')).not.toBeNull();
  });

  it("says so when there are no bots", async () => {
    await show([]);
    expect(scene.made).not.toHaveBeenCalled();
    expect(host.querySelector("[data-office-bot]")).toBeNull();
  });
});
