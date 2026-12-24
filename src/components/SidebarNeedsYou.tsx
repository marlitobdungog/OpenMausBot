import { CircleAlert } from "lucide-react";
import { useState } from "react";
import type { InboxRow } from "../../shared/inbox";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { loadNeedsYouOpen, saveNeedsYouOpen, type SidebarDensity } from "@/lib/sidebar-preferences";
import { useInboxView } from "@/state/inbox";
import { useStoreSelector } from "@/state/store-select";
import { teamOfConfig } from "@/state/team-chats";
import { BotAvatar } from "./Avatar";
import { needsYouRows, reasonOf, textOf } from "./inbox/inbox-view";
import { useInboxActions } from "./inbox/use-inbox-actions";
import { SectionChevron } from "./SidebarSectionHeader";
import { SidebarPopoverMenu } from "./SidebarPopoverMenu";

const COUNT = "rounded-full bg-warning px-1.5 text-[11px] font-semibold tabular-nums text-panel";

function AskerFace({ row }: { row: InboxRow }) {
  const bot = useStoreSelector((state) => state.bots.find((one) => one.id === row.from.botId));
  return <BotAvatar bot={bot ?? { name: row.from.name, color: "blue" }} state="happy" size={20} motion="none" motionKey={0} animated={false} />;
}

/**
 * What waits on the person off a team: each open approval, question, password and sign-in, newest first. Folded to its
 * name and count until they open it, and gone when nothing waits. A line opens the chat it was asked in, at that message.
 * A team's asks are in its Inbox.
 */
export function SidebarNeedsYou({ density, onOpened }: { density: SidebarDensity; onOpened?: () => void }) {
  const view = useInboxView();
  const personal = useStoreSelector((state) => Boolean(state.config) && !teamOfConfig(state.config));
  const { openInChat } = useInboxActions(view);
  const [open, setOpen] = useState(loadNeedsYouOpen);
  const rows = personal ? needsYouRows(view) : [];
  if (rows.length === 0) return null;
  const label = t("needsYou.count", { count: rows.length });
  const pick = (row: InboxRow) => { openInChat(row); onOpened?.(); };

  if (density === "icons") {
    return (
      <div data-sidebar-needs-you={rows.length} className="mb-1 flex justify-center">
        <SidebarPopoverMenu ariaLabel={t("needsYou.title")} triggerLabel={label} triggerTitle={label} placement="below" triggerClassName="w-auto" width={272}
          items={rows.map((row) => ({ key: row.id, label: row.from.name, subtitle: textOf(row) || reasonOf(row), icon: <AskerFace row={row} />, onSelect: () => pick(row) }))}
          renderTrigger={() => (
            <span className="relative flex size-[46px] items-center justify-center rounded-xl text-warning hover:bg-raised">
              <CircleAlert size={20} aria-hidden="true" />
              <span aria-hidden="true" className={cn("absolute right-0.5 top-0.5", COUNT)}>{rows.length}</span>
            </span>
          )} />
      </div>
    );
  }

  const toggle = () => { saveNeedsYouOpen(!open); setOpen(!open); };
  return (
    <section data-sidebar-needs-you={rows.length} aria-label={t("needsYou.title")} className="px-2 pb-1">
      <button type="button" aria-expanded={open} aria-label={label} title={t(open ? "sidebar.section.collapse" : "sidebar.section.expand", { name: t("needsYou.title") })} onClick={toggle}
        className="flex min-h-[30px] w-full items-center gap-2 rounded-md px-2 text-start text-[13px] font-medium leading-[18px] text-ink outline-none hover:bg-ink/[0.06] focus-visible:ring-2 focus-visible:ring-accent/60 touch:min-h-10">
        <span className="truncate">{t("needsYou.title")}</span>
        <span aria-hidden="true" className={COUNT}>{rows.length}</span>
        <SectionChevron open={open} className="ms-auto text-ink-secondary" />
      </button>
      {open && (
        <ul className="max-h-56 overflow-y-auto">
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" data-needs-you-row={row.id} title={textOf(row) || undefined} onClick={() => pick(row)}
                className="flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-start outline-none hover:bg-ink/[0.06] focus-visible:ring-2 focus-visible:ring-accent/60">
                <AskerFace row={row} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2 text-[13px] leading-[18px]">
                    <span dir="auto" className="min-w-0 truncate font-medium text-ink">{row.from.name}</span>
                    <span className="ms-auto shrink-0 text-[12px] text-warning">{reasonOf(row)}</span>
                  </span>
                  <span dir="auto" className="block truncate text-[12px] leading-4 text-ink-secondary">{textOf(row)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
