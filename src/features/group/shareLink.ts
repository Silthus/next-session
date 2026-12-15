import { monthOf, type IsoDate, type IsoMonth } from "../../../shared/dates";

export function shareLink({
  origin,
  shareToken,
  month,
  today,
}: {
  origin: string;
  shareToken: string;
  month: IsoMonth;
  today: IsoDate;
}) {
  const url = new URL(`/s/${encodeURIComponent(shareToken)}`, origin);
  const search = { month: answerableMonth(month, today) };
  url.searchParams.set("month", search.month);
  return {
    href: url.href,
    mask: { to: "/s/$shareToken", params: { shareToken }, search } as const,
  };
}

function answerableMonth(month: IsoMonth, today: IsoDate): IsoMonth {
  const currentMonth = monthOf(today);
  return month < currentMonth ? currentMonth : month;
}
