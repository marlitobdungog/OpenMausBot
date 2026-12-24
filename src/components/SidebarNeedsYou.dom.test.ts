// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../state/api", () => ({ api: vi.fn(async () => ({ botId: null, threadId: null, rows: [], anchor: null })) }));

import { initialState, StoreContext, type AppState, type Bot } from "@/state/store";
import { setInboxView } from "@/state/inbox";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import type { InboxRow } from "../../shared/inbox";
import { SidebarNeedsYou } from "./SidebarNeedsYou";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ask = (id: string, at: number, over: Partial<InboxRow> = {}): InboxRow => ({
  id, kind: "ask", tab: "needs-you", unread: false, at, from: { name: "Eli", botId: "eli" },
  origin: { botId: "eli", threadId: "eli-launch", title: "Launch work", messageId: id }, text: `Text of ${id}`, ...over,
});
const approval = ask("approval", 1, { card: { title: "Approval needed", subtitle: "", options: ["Allow", "Deny"], requestId: "r-a", tool: "Bash", requestType: "permission" } });
const question = ask("question", 2, { card: { title: "A question", subtitle: "Which page?", options: [], requestId: "r-q", requestType: "question" } });
const signIn = ask("sign-in", 3, { signIn: {} as InboxRow["signIn"] });
const news: InboxRow = { ...ask("news", 4), kind: "message", tab: "info", unread: true };
const report: InboxRow = { ...ask("report", 5), kind: "result", tab: "info", unread: true };
const answered: InboxRow = { ...ask("answered", 6), tab: "done" };

const eli = { id: "eli", name: "Eli", color: "green", threadId: "eli-main", tasks: [{ threadId: "eli-main", title: "Main" }, { threadId: "eli-launch", title: "Launch work" }] } as Bot;
const dispatch = vi.fn(), onOpened = vi.fn();
let host: HTMLElement, root: Root;
const show = (rows: InboxRow[]) => act(async () => setInboxView({ botId: null, threadId: null, rows, anchor: null }));
const mount = (config: AppState["config"] = {} as AppState["config"], density: SidebarDensity = "comfortable") => act(async () => {
  root.render(createElement(StoreContext.Provider,
    { value: { state: { ...initialState, config, bots: [eli] } as AppState, dispatch, flushBotPatches: vi.fn(), refreshInstances: vi.fn(), refreshModels: vi.fn() } as never },
    createElement(SidebarNeedsYou, { density, onOpened })));
});
const header = () => host.querySelector<HTMLButtonElement>("[data-sidebar-needs-you] button[aria-expanded]");
const lines = () => [...host.querySelectorAll<HTMLElement>("[data-needs-you-row]")].map((line) => line.dataset.needsYouRow);
const click = (element: HTMLElement) => act(async () => element.click());

beforeEach(() => {
  localStorage.clear();
  dispatch.mockClear();
  onOpened.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  setInboxView(null);
  document.body.innerHTML = "";
});

it("starts folded to its name and count, and counts only what waits for an answer", async () => {
  await show([approval, question, signIn, news, report, answered]);
  await mount();
  expect(header()!.getAttribute("aria-expanded")).toBe("false");
  expect(header()!.getAttribute("aria-label")).toBe("Needs you, 3");
  expect(lines()).toEqual([]);
  await click(header()!);
  expect(lines(), "newest first").toEqual(["sign-in", "question", "approval"]);
  expect(host.textContent).toContain("Needs your OK");
  expect(host.textContent).toContain("Asked you");
});

it("stays open the next time once it was left open", async () => {
  await show([question]);
  await mount();
  await click(header()!);
  await act(async () => root.unmount());
  root = createRoot(host);
  await mount();
  expect(lines()).toEqual(["question"]);
  await click(header()!);
  await act(async () => root.unmount());
  root = createRoot(host);
  await mount();
  expect(lines()).toEqual([]);
});

it("opens the bot's chat at the message that waits", async () => {
  await show([question]);
  await mount();
  await click(header()!);
  await click(host.querySelector<HTMLElement>("[data-needs-you-row]")!);
  const sent = dispatch.mock.calls.map(([action]) => action);
  expect(sent).toContainEqual(expect.objectContaining({ type: "switchTask", botId: "eli", threadId: "eli-launch" }));
  expect(sent.at(-1)).toEqual({ type: "focusMessage", threadId: "eli-launch", messageId: "question" });
  expect(onOpened).toHaveBeenCalledOnce();
});

it("drops a line once it is answered, and is gone when nothing waits", async () => {
  await show([question, approval]);
  await mount();
  await click(header()!);
  await show([approval, { ...question, tab: "done" }]);
  expect(lines()).toEqual(["approval"]);
  await show([{ ...approval, tab: "done" }, news]);
  expect(host.innerHTML).toBe("");
});

it("leaves a team's asks to its Inbox, and draws nothing before it knows which place this is", async () => {
  await show([question]);
  await mount({ team: { id: "acme" } } as unknown as AppState["config"]);
  expect(host.innerHTML).toBe("");
  await mount(null as unknown as AppState["config"]);
  expect(host.innerHTML).toBe("");
});

it("is one icon with its count among the avatars, and opens the same lines as a menu", async () => {
  await show([question, approval]);
  await mount(undefined, "icons");
  const trigger = host.querySelector<HTMLElement>('[data-sidebar-needs-you] [aria-label="Needs you, 2"]')!;
  expect(trigger.textContent).toBe("2");
  await click(trigger);
  expect([...document.querySelectorAll('[role^="menuitem"]')].map((item) => item.textContent)).toHaveLength(2);
});
