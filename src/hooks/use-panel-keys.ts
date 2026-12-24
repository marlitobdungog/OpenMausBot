import { useEffect } from "react";
import { panelShortcut } from "@/lib/keyboard-shortcuts";
import { closeInbox, currentInboxPanel, openInbox, useInboxSupport } from "@/state/inbox";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { teamOfConfig } from "@/state/team-chats";

// On a narrow window the Inbox is a modal sheet itself, and its own key still closes it.
const BLOCKED_BY = {
  inbox: 'dialog[open], [aria-modal="true"]:not([data-inbox-panel])',
  notifications: 'dialog[open], [aria-modal="true"]',
};

export function usePanelKeys({ notifications, uncover }: { notifications: boolean; uncover: () => void }): void {
  const dispatch = useStoreDispatch();
  const onTeam = useStoreSelector((state) => Boolean(teamOfConfig(state.config)));
  const inbox = useInboxSupport() !== "no" && onTeam;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const panel = panelShortcut(event);
      if (panel === null || !(panel === "inbox" ? inbox : notifications) || document.querySelector(BLOCKED_BY[panel])) return;
      event.preventDefault();
      if (event.repeat) return;
      uncover();
      if (panel === "notifications") dispatch({ type: "toggleNotifications" });
      else if (currentInboxPanel().open) closeInbox();
      else openInbox();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inbox, notifications, uncover, dispatch]);
}
