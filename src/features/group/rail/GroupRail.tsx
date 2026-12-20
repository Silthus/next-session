import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../../ui/Button";
import { cn } from "../../../ui/cn";
import { focusRing } from "../../../ui/interactive";

export type RailPanels = { bestNights: ReactNode; players: ReactNode; sessions: ReactNode };

type Tab = keyof RailPanels;

const tabs: { id: Tab; label: string }[] = [
  { id: "bestNights", label: "Best nights" },
  { id: "players", label: "Players" },
  { id: "sessions", label: "Sessions" },
];

export function GroupRail({
  wide,
  rosterEmpty,
  onAddPlayer,
  calendar,
  panels,
}: {
  wide: boolean;
  rosterEmpty: boolean;
  onAddPlayer?: () => void;
  calendar: ReactNode;
  panels: RailPanels;
}) {
  if (!wide) {
    return (
      <div className="flex flex-col gap-4">
        {calendar}
        <PhoneRail
          panels={panels}
          firstTab={rosterEmpty ? "players" : "bestNights"}
          onAddPlayer={onAddPlayer}
        />
      </div>
    );
  }
  return (
    <div className={wideColumns}>
      <aside aria-label="Group overview" className="flex flex-col gap-4">
        {panels.players}
        {panels.bestNights}
      </aside>
      {calendar}
      <div className="flex flex-col gap-4">{panels.sessions}</div>
    </div>
  );
}

export const wideColumns =
  "grid items-start gap-4 grid-cols-[15rem_minmax(0,1fr)_17rem] xl:grid-cols-[18rem_minmax(0,1fr)_20rem]";

function PhoneRail({
  panels,
  firstTab,
  onAddPlayer,
}: {
  panels: RailPanels;
  firstTab: Tab;
  onAddPlayer?: () => void;
}) {
  const [active, setActive] = useState(firstTab);
  const tabRefs = useRef(new Map<Tab, HTMLButtonElement>());
  const baseId = useId();
  const tabId = (tab: Tab) => `${baseId}-tab-${tab}`;
  const panelId = (tab: Tab) => `${baseId}-panel-${tab}`;

  const moveTo = (tab: Tab) => {
    setActive(tab);
    tabRefs.current.get(tab)?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const next = neighbour(active, event.key);
    if (next === null) return;
    event.preventDefault();
    moveTo(next);
  };

  const addPlayer = () => {
    setActive("players");
    onAddPlayer?.();
  };

  return (
    <div className="flex flex-col gap-3">
      {onAddPlayer && (
        <Button variant="soft" onClick={addPlayer} className="w-full">
          <span aria-hidden="true">+</span>
          Add player
        </Button>
      )}
      <div
        role="tablist"
        aria-label="Group overview"
        onKeyDown={onKeyDown}
        className="grid grid-cols-3 rounded-md bg-surface-2 p-1"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            ref={(button) => {
              if (button) tabRefs.current.set(tab.id, button);
              else tabRefs.current.delete(tab.id);
            }}
            id={tabId(tab.id)}
            type="button"
            role="tab"
            aria-selected={tab.id === active}
            aria-controls={panelId(tab.id)}
            tabIndex={tab.id === active ? 0 : -1}
            onClick={() => setActive(tab.id)}
            className={cn(
              "rounded-sm py-1.5 text-sm font-semibold transition-colors",
              focusRing,
              tab.id === active ? "bg-surface text-ink shadow-card" : "text-ink-3 hover:text-ink",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={panelId(tab.id)}
          aria-labelledby={tabId(tab.id)}
          hidden={tab.id !== active}
        >
          {panels[tab.id]}
        </div>
      ))}
    </div>
  );
}

function neighbour(current: Tab, key: string): Tab | null {
  const index = tabs.findIndex((tab) => tab.id === current);
  const last = tabs.length - 1;
  const target: Partial<Record<string, number>> = {
    ArrowRight: index === last ? 0 : index + 1,
    ArrowLeft: index === 0 ? last : index - 1,
    Home: 0,
    End: last,
  };
  const next = target[key];
  return next === undefined ? null : (tabs[next]?.id ?? null);
}
