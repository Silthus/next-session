import { useQuery } from "convex/react";
import { useState, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import type { IsoDate, IsoMonth } from "../../../shared/dates";
import { summarizeMonth, type PlayerRow } from "../../../shared/monthSummary";
import { timeRange } from "../../lib/timeAndPlace";
import { Sheet } from "../../ui/Sheet";
import { Skeleton } from "../../ui/Skeleton";
import { longDayLabel } from "../group/calendar/calendarDates";
import { DayAnswers } from "../group/calendar/DayPanel";
import { HeatCalendar } from "../group/calendar/HeatCalendar";
import { BestNights } from "../group/rail/BestNights";
import { GroupRail } from "../group/rail/GroupRail";
import { PlayerProgressList } from "../group/rail/Players";
import { useWideLayout } from "../group/rail/useWideLayout";
import type { PlayerSession } from "./playerMonth";

export type Roster = { players: PlayerRow[]; playerId: string };

export function GroupAvailability({
  roster: { players, playerId },
  shareToken,
  month,
  today,
  sessions,
  timeZone,
  nextSessions,
  onMonthChange,
}: {
  roster: Roster;
  shareToken: string;
  month: IsoMonth;
  today: IsoDate;
  sessions: PlayerSession[];
  timeZone: string;
  nextSessions: ReactNode;
  onMonthChange: (month: IsoMonth) => void;
}) {
  const answers = useQuery(api.player.groupAvailability, { shareToken, playerId, month });
  const [selected, select] = useState<IsoDate | null>(null);
  const wide = useWideLayout();
  if (answers === undefined)
    return <Skeleton className="mx-auto aspect-square w-full max-w-xl rounded-xl" />;
  if (answers === null)
    return <p role="alert">Group availability is unavailable for this month.</p>;
  const { days, bestNights, progress } = summarizeMonth({
    players,
    answers,
    sessions,
    month,
    today,
  });
  const day = days.find((d) => d.date === selected && d.bookable);
  const session = day?.session ?? day?.cancelled;

  return (
    <>
      <p className="-mt-2 text-center text-xs text-ink-2">Tap a night to see everyone’s answers.</p>
      <GroupRail
        wide={wide}
        rosterEmpty={false}
        calendar={
          <HeatCalendar
            month={month}
            today={today}
            players={players}
            days={days}
            selectedDay={day?.date ?? null}
            onSelectDay={select}
            onMonthChange={onMonthChange}
          />
        }
        panels={{
          bestNights: (
            <BestNights
              nights={bestNights}
              playerCount={players.length}
              monthOver={false}
              onSelectDay={select}
            />
          ),
          players: <PlayerProgressList progress={progress} />,
          sessions: nextSessions,
        }}
      />
      <Sheet open={!!day} title={day ? longDayLabel(day.date) : ""} onClose={() => select(null)}>
        {day && <DayAnswers day={day} />}
        {session && (
          <p className="mt-5 rounded-md bg-surface-2 p-3 text-sm wrap-anywhere">
            {day?.cancelled ? "Cancelled" : "Session"} · {timeRange({ ...session, timeZone })}
            {session.location && ` · ${session.location}`}
          </p>
        )}
      </Sheet>
    </>
  );
}
