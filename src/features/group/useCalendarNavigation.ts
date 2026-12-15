import { useLocation, useNavigate } from "@tanstack/react-router";
import { useCallback, useLayoutEffect } from "react";
import { monthOf, type IsoDate, type IsoMonth } from "../../../shared/dates";
import { visibleMonth } from "./calendar/calendarDates";
import type { GroupSearch } from "./GroupScreen";
import { shareLink } from "./shareLink";

declare module "@tanstack/react-router" {
  interface HistoryState {
    calendarLink?: string;
  }
}

export function useCalendarNavigation(
  { id, shareToken }: { id: string; shareToken: string },
  search: GroupSearch,
  today: IsoDate,
) {
  const navigate = useNavigate({ from: "/g/$groupId" });
  const location = useLocation();
  const linkFor = useCallback(
    (month: string | undefined) =>
      shareLink({
        origin: window.location.origin,
        shareToken,
        month: visibleMonth(month, today),
        today,
      }),
    [shareToken, today],
  );
  const shareUrl = linkFor(search.month).href;
  const open = useCallback(
    (next: GroupSearch, replace = false) => {
      const { href, mask } = linkFor(next.month);
      void navigate({
        search: next,
        mask,
        state: { calendarLink: href },
        replace,
        resetScroll: false,
      });
    },
    [linkFor, navigate],
  );

  useLayoutEffect(() => {
    if (location.pathname !== `/g/${id}` || location.search.month !== search.month) return;
    if (location.state.calendarLink !== shareUrl) open(search, true);
  }, [location, id, shareUrl, search, open]);

  return {
    shareUrl,
    showMonth: (month: IsoMonth) => open({ month }),
    selectDay: (day: IsoDate | null) => open({ ...search, day: day ?? undefined }),
    openDay: (day: IsoDate) => open({ month: monthOf(day), day }),
  };
}
