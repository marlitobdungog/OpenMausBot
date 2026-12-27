import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageSquare, Minus, Plus, Scan, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { localizedTaskTitle } from "@/lib/task-title";
import { useShowThreads } from "@/lib/thread-preferences";
import { useActiveLocale } from "@/lib/use-active-locale";
import type { LocaleKey } from "@/locales";
import { useInboxView } from "@/state/inbox";
import { openThread, type Bot } from "@/state/store";
import { useStoreRef } from "@/state/store-ref";
import { sameFields, useStoreSelector } from "@/state/store-select";
import { MAUS_COLORS } from "@/lib/mascot";
import { isPlaceId } from "../../../shared/place-ids";
import { BotAvatar } from "../Avatar";
import { needsYouRows, textOf } from "../inbox/inbox-view";
import { SidebarWorkingStep } from "../SidebarWorkingStep";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageHeader } from "../ToolPageShell";
import { OfficeScene } from "./office-scene";
import { officeBot, settleStatus, type OfficeBot, type OfficeStatus, type OfficeTask, type SettledStatus } from "./office-status";

const STATUS_WORDS: Record<OfficeStatus, LocaleKey> = {
  waiting: "needsYou.title", room: "office.status.room", working: "canvas.status.working",
  failed: "office.status.failed", teammate: "chat.handoff.waitingOnTeammate", idle: "botPanel.face.idle",
};
const STATUS_DOT: Record<OfficeStatus, string> = {
  waiting: "bg-warning", room: "bg-accent", working: "bg-success", failed: "bg-danger", teammate: "bg-accent", idle: "bg-ink-tertiary",
};

function StatusDot({ status }: { status: OfficeStatus }) {
  return <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", STATUS_DOT[status])} />;
}

/** Each bot's status once it has lasted long enough to walk for. */
function useSettledStatuses(bots: readonly OfficeBot[]): ReadonlyMap<string, OfficeStatus> {
  const held = useRef(new Map<string, SettledStatus>());
  const [, wake] = useState(0);
  const now = Date.now();
  const settled = new Map(bots.map((bot) => [bot.id, settleStatus(held.current.get(bot.id), bot.status, now)]));
  const due = Math.min(...[...settled.values()].map(({ next }) => next?.at ?? Infinity));
  useEffect(() => { held.current = settled; });
  useEffect(() => {
    if (!Number.isFinite(due)) return;
    const timer = window.setTimeout(() => wake((count) => count + 1), Math.max(0, due - Date.now()));
    return () => window.clearTimeout(timer);
  }, [due]);
  const key = [...settled].map(([id, { shown }]) => `${id}:${shown}`).join(" ");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => new Map([...settled].map(([id, { shown }]) => [id, shown])), [key]);
}

const taskName = (task: OfficeTask) => task.ask ?? localizedTaskTitle(task.title);

function Doing({ task }: { task: OfficeTask }) {
  if (task.status === "working" || task.status === "room") return <SidebarWorkingStep bot={{ threadId: task.threadId, tasks: [] }} />;
  return <span className="truncate">{t(STATUS_WORDS[task.status])}</span>;
}

function TaskRow({ task, onOpen }: { task: OfficeTask; onOpen: () => void }) {
  const title = taskName(task);
  const active = task.status !== "idle";
  return (
    <button type="button" data-office-task={task.threadId} title={title} onClick={onOpen}
      className="flex w-full items-start gap-2.5 rounded-xl px-2 py-2 text-start hover:bg-ink/[0.06] active:bg-ink/[0.08] touch:min-h-11">
      <span className="flex h-[18px] items-center">{active ? <StatusDot status={task.status} /> : <MessageSquare size={14} aria-hidden="true" className="-mx-[3px] text-ink-tertiary" />}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] leading-[18px] text-ink">{task.room ? `${task.room} · ${title}` : title}</span>
        {active && <span className="flex text-[12px] leading-4 text-ink-secondary"><Doing task={task} /></span>}
      </span>
      {!active && task.unread && <span className="mt-[5px] size-2 shrink-0 rounded-full bg-accent" aria-label={t("office.newReply")} role="img" />}
    </button>
  );
}

function OfficePanel({ bot, view, onClose, onOpen }: { bot: Bot; view: OfficeBot; onClose: () => void; onOpen: (threadId: string) => void }) {
  const asks = needsYouRows(useInboxView()).filter((row) => row.from.botId === bot.id);
  return (
    <aside data-office-panel={bot.id} aria-label={bot.name}
      className="flex w-80 shrink-0 flex-col border-s border-hairline/35 bg-panel max-lg:absolute max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-10 max-lg:max-h-[60%] max-lg:w-auto max-lg:rounded-t-xl max-lg:border-s-0 max-lg:border-t">
      <div className="flex items-center gap-3 p-4">
        <BotAvatar bot={bot} size={44} animated={false} motion="none" motionKey={0} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[17px] font-semibold text-ink">{bot.name}</h2>
          <p className="flex items-center gap-1.5 text-[13px] text-ink-secondary"><StatusDot status={view.status} />{t(STATUS_WORDS[view.status])}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={t("common.close")} className="ui-icon-button ui-button-ghost self-start"><X size={16} aria-hidden="true" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {asks.map((row) => <p key={row.id} data-office-ask={row.id} className="mx-2 mb-3 rounded-xl bg-warning/10 px-3 py-2 text-[13px] leading-[18px] text-ink">{textOf(row)}</p>)}
        <h3 className="px-2 pb-1 text-[13px] text-ink-secondary">{t("office.chats")}</h3>
        {view.tasks.map((task) => <TaskRow key={task.threadId} task={task} onOpen={() => onOpen(task.threadId)} />)}
      </div>
      <div className="p-4 pt-2">
        <button type="button" onClick={() => onOpen(view.tasks[0]?.threadId ?? bot.threadId)} className="ui-button ui-button-primary w-full">{t("canvas.openChat")}</button>
      </div>
    </aside>
  );
}

export function OfficePage() {
  const store = useStoreRef(), { dispatch } = store;
  const locale = useActiveLocale();
  const showThreads = useShowThreads();
  const state = useStoreSelector(({ bots, groups }) => ({ bots, groups }), sameFields);
  const bots = useMemo(() => state.bots.filter((bot) => !bot.hidden && !isPlaceId(bot.id)), [state.bots]);
  const views = useMemo(() => bots.map((bot) => officeBot(bot, state.groups, bots)), [bots, state.groups]);
  const shown = useSettledStatuses(views);
  const [openId, setOpenId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const labels = useRef(new Map<string, HTMLElement>());
  const scene = useRef<OfficeScene | null>(null);
  const sceneBots = bots.map((bot) => ({ id: bot.id, color: MAUS_COLORS[bot.color] ?? MAUS_COLORS.green, status: shown.get(bot.id) ?? "idle" }));
  const latest = useRef(sceneBots);
  latest.current = sceneBots;
  const crew = sceneBots.map(({ id, color }) => `${id}:${color}`).join(" ");

  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (!canvas.current || !crew) return;
    try {
      const made = new OfficeScene({
        canvas: canvas.current, bots: latest.current, fontFamily: getComputedStyle(document.body).fontFamily,
        signs: { desks: t("office.room.desks"), team: t("office.room.team"), you: t("office.room.you"), lounge: t("office.room.lounge") },
        label: (id) => labels.current.get(id), onPick: setOpenId, onHover: setHoverId,
      });
      scene.current = made;
      setFailed(false);
      return () => {
        scene.current = null;
        made.dispose();
      };
    } catch (error) {
      console.warn("[office] The 3D office could not be drawn.", error);
      setFailed(true);
    }
  }, [crew, locale]);
  useEffect(() => { scene.current?.update(latest.current); }, [shown, crew, locale]);
  useEffect(() => { scene.current?.select(openId); }, [openId, crew, locale]);
  useEffect(() => { scene.current?.refresh(); }, [hoverId, openId, bots]);

  const open = useCallback((botId: string, threadId: string) => openThread(dispatch, { botId, threadId }, store.state(), showThreads), [dispatch, store, showThreads]);
  const openBot = bots.find((bot) => bot.id === openId), openView = views.find((view) => view.id === openId);

  return (
    <ToolPage label={t("sidebar.nav.office")}>
      <ToolPageHeader backLabel={t("automations.back")} onBack={() => dispatch({ type: "showChat" })} backRef={back}>
        <h1 className={TOOL_PAGE_TITLE}>{t("sidebar.nav.office")}</h1>
      </ToolPageHeader>
      <div className="relative flex min-h-0 flex-1" onKeyDown={(event) => { if (event.key === "Escape" && openId) { event.stopPropagation(); setOpenId(null); } }}>
        <div className="flex min-w-0 flex-1 flex-col">
          {bots.length === 0 ? <p className="m-auto text-[13px] text-ink-secondary">{t("app.loading.noBots")}</p> : <>
            <div className="relative min-h-0 flex-1 overflow-hidden">
              {failed ? <p role="alert" className="flex h-full items-center justify-center px-6 text-center text-[13px] text-ink-secondary">{t("office.unavailable")}</p> : <>
                <canvas key={crew} ref={canvas} data-office-canvas aria-hidden="true" className="absolute inset-0 size-full touch-none" />
                <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
                  {bots.map((bot, index) => {
                    const status = shown.get(bot.id) ?? "idle", more = bot.id === openId || bot.id === hoverId;
                    const task = views[index]?.tasks[0];
                    return (
                      <div key={bot.id} ref={(element) => { if (element) labels.current.set(bot.id, element); else labels.current.delete(bot.id); }}
                        data-office-label={bot.id} data-office-status={status}
                        className={cn("absolute left-0 top-0 max-w-56 text-center text-[12px] leading-4", more && "z-10 rounded-lg bg-panel px-2.5 py-1 text-ink",
                          !more && status === "waiting" && "rounded-full bg-warning px-2 text-panel",
                          !more && status !== "waiting" && "text-ink [text-shadow:0_0_2px_var(--color-app),0_0_2px_var(--color-app),0_0_2px_var(--color-app),0_0_2px_var(--color-app),0_0_5px_var(--color-app),0_0_5px_var(--color-app),0_0_5px_var(--color-app)]")}>
                        <span className="flex items-center justify-center gap-1.5 font-medium">
                          {(more || status !== "waiting") && <StatusDot status={status} />}<span className="truncate">{bot.name}</span>
                        </span>
                        {more && task && task.status !== "idle" && <>
                          <span className="block truncate text-ink-secondary">{taskName(task)}</span>
                          <span className="flex justify-center text-ink-secondary"><Doing task={task} /></span>
                        </>}
                      </div>
                    );
                  })}
                </div>
                <div className="absolute start-3 top-3 flex gap-1">
                  <button type="button" className="ui-icon-button" aria-label={t("canvas.zoomIn")} title={t("canvas.zoomIn")} onClick={() => scene.current?.zoom(1.3)}><Plus size={16} aria-hidden="true" /></button>
                  <button type="button" className="ui-icon-button" aria-label={t("canvas.zoomOut")} title={t("canvas.zoomOut")} onClick={() => scene.current?.zoom(1 / 1.3)}><Minus size={16} aria-hidden="true" /></button>
                  <button type="button" className="ui-icon-button" aria-label={t("office.fit")} title={t("office.fit")} onClick={() => scene.current?.fit()}><Scan size={16} aria-hidden="true" /></button>
                </div>
              </>}
            </div>
            <nav aria-label={t("office.bots")} className="flex shrink-0 overflow-x-auto px-3 pb-3 pt-2">
              <ul className="mx-auto flex gap-1">
                {bots.map((bot) => {
                  const status = shown.get(bot.id) ?? "idle";
                  return (
                    <li key={bot.id}>
                      <button type="button" data-office-bot={bot.id} aria-pressed={bot.id === openId} title={bot.name}
                        onClick={() => setOpenId((current) => (current === bot.id ? null : bot.id))}
                        onPointerEnter={() => setHoverId(bot.id)} onPointerLeave={() => setHoverId(null)} onFocus={() => setHoverId(bot.id)} onBlur={() => setHoverId(null)}
                        className={cn("flex w-28 flex-col items-center gap-1 rounded-xl px-1 py-2", bot.id === openId ? "bg-raised" : "hover:bg-ink/[0.06]")}>
                        <BotAvatar bot={bot} size={36} animated={false} motion="none" motionKey={0} />
                        <span className="w-full truncate text-center text-[13px] font-medium leading-[18px] text-ink">{bot.name}</span>
                        <span className="flex max-w-full items-center gap-1.5 text-[12px] leading-4 text-ink-secondary"><StatusDot status={status} /><span className="truncate">{t(STATUS_WORDS[status])}</span></span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </>}
        </div>
        {openBot && openView && <OfficePanel bot={openBot} view={openView} onClose={() => setOpenId(null)} onOpen={(threadId) => open(openBot.id, threadId)} />}
      </div>
    </ToolPage>
  );
}
