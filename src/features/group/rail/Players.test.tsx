import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConvexError } from "convex/values";
import { describe, expect, it, vi } from "vitest";
import { Players } from "./Players";
import { monthWith, rosterOf } from "./railFixtures";

function renderPlayers(summary = monthWith({}), handlers: Partial<Handlers> = {}, addRequest = 0) {
  const all: Handlers = {
    onAdd: vi.fn(() => Promise.resolve()),
    onRename: vi.fn(() => Promise.resolve()),
    onRemove: vi.fn(() => Promise.resolve()),
    onRelease: vi.fn(() => Promise.resolve()),
    ...handlers,
  };
  const view = render(<Players progress={summary.progress} addRequest={addRequest} {...all} />);
  const requestAdd = (request: number) =>
    view.rerender(<Players progress={summary.progress} addRequest={request} {...all} />);
  return { ...all, requestAdd, card: screen.getByRole("region", { name: /^Players/ }) };
}

type Handlers = {
  onAdd: (name: string) => Promise<unknown>;
  onRename: (playerId: string, name: string) => Promise<unknown>;
  onRemove: (playerId: string) => Promise<unknown>;
  onRelease: (playerId: string, claimedAt: number | undefined) => Promise<unknown>;
};

const takenName = new ConvexError({ code: "NAME_TAKEN", playerId: "Ana" });

describe("Players", () => {
  it("lists each Player with how many nights they answered", () => {
    const { card } = renderPlayers(
      monthWith({
        players: rosterOf("Ana", "Ben"),
        answers: { "2026-10-16": { Ana: "free" }, "2026-10-17": { Ana: "busy" } },
      }),
    );
    expect(within(card).getByRole("heading").textContent).toBe("Players · 2");
    expect(
      within(card)
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual(["ANAna2/30", "BEBen0/30"]);
  });

  it.each([
    [{ "2026-10-16": { Ana: "free" } }, "1 still to answer"],
    [{ "2026-10-16": { Ana: "free", Ben: "busy" } }, "0 of 2 answered every night"],
  ] as const)("says what matters now", (answers, status) => {
    const { card } = renderPlayers(monthWith({ players: rosterOf("Ana", "Ben"), answers }));
    expect(within(card).getByText(status)).toBeTruthy();
  });

  it("says when everyone answered every night", () => {
    const nights = Array.from(
      { length: 30 },
      (_, i) => `2026-10-${String(i + 2).padStart(2, "0")}`,
    );
    const { card } = renderPlayers(
      monthWith({
        players: rosterOf("Ana"),
        answers: Object.fromEntries(nights.map((date) => [date, { Ana: "free" }])),
      }),
    );
    expect(within(card).getByText("Everyone answered every night")).toBeTruthy();
  });

  it("ticks a Player who answered every night", () => {
    const nights = Array.from(
      { length: 30 },
      (_, i) => `2026-10-${String(i + 2).padStart(2, "0")}`,
    );
    renderPlayers(
      monthWith({
        players: rosterOf("Ana"),
        answers: Object.fromEntries(nights.map((date) => [date, { Ana: "free" }])),
      }),
    );
    expect(screen.getByRole("img", { name: "Answered every night" })).toBeTruthy();
  });

  it("explains self-join on an empty Roster with the add form open", () => {
    const { card } = renderPlayers(monthWith({ players: [] }));
    expect(
      within(card).getByText(
        "Players add themselves when they open your link. You can also add names now.",
      ),
    ).toBeTruthy();
    expect(within(card).getByRole("textbox", { name: "Player name" })).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it("focuses the name field when the GM opens the form, and hides + Add meanwhile", async () => {
    const { card } = renderPlayers();
    await userEvent.click(within(card).getByRole("button", { name: "Add player" }));
    expect(document.activeElement).toBe(within(card).getByRole("textbox", { name: "Player name" }));
    expect(within(card).queryByRole("button", { name: "Add player" })).toBeNull();
  });

  it("opens the form focused when the GM asks to add a Player from elsewhere", () => {
    const { card, requestAdd } = renderPlayers(monthWith({ players: rosterOf("Ana") }));
    expect(within(card).queryByRole("textbox")).toBeNull();
    requestAdd(1);
    expect(document.activeElement).toBe(within(card).getByRole("textbox", { name: "Player name" }));
  });

  it("focuses the open form again on every request, keeping what the GM typed", async () => {
    const { card, requestAdd } = renderPlayers(monthWith({ players: [] }));
    const field = within(card).getByRole("textbox", { name: "Player name" });
    requestAdd(1);
    expect(document.activeElement).toBe(field);
    await userEvent.type(field, "Fa");
    field.blur();
    requestAdd(2);
    expect(document.activeElement).toBe(field);
    expect((field as HTMLInputElement).value).toBe("Fa");
  });

  it("keeps the form closed for a request it already handled", () => {
    renderPlayers(monthWith({ players: rosterOf("Ana") }), {}, 3);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("keeps the form while a name is on its way, even on Escape", async () => {
    const { card } = renderPlayers(monthWith({}), { onAdd: () => new Promise(() => undefined) });
    await userEvent.click(within(card).getByRole("button", { name: "Add player" }));
    await userEvent.type(within(card).getByRole("textbox", { name: "Player name" }), "Fay{Enter}");
    await userEvent.keyboard("{Escape}");
    expect(within(card).getByRole("textbox", { name: "Player name" })).toBeTruthy();
  });

  it("adds Players one after another with Enter, keeping the field empty and focused", async () => {
    const { onAdd, card } = renderPlayers();
    await userEvent.click(within(card).getByRole("button", { name: "Add player" }));
    const field = within(card).getByRole("textbox", { name: "Player name" });
    await userEvent.keyboard(" Fay {Enter}");
    expect(onAdd).toHaveBeenLastCalledWith("Fay");
    expect(document.activeElement).toBe(field);
    expect((field as HTMLInputElement).value).toBe("");
    await userEvent.keyboard("Gus{Enter}");
    expect(onAdd).toHaveBeenLastCalledWith("Gus");
    expect(document.activeElement).toBe(field);
    expect((field as HTMLInputElement).value).toBe("");
  });

  it.each(["Enter", "button"])(
    "keeps editing focus during a pending add with %s and refuses duplicate submits",
    async (method) => {
      const onAdd = vi.fn(() => new Promise(() => undefined));
      const { card } = renderPlayers(monthWith({}), { onAdd });
      await userEvent.click(within(card).getByRole("button", { name: "Add player" }));
      const field = within(card).getByRole<HTMLInputElement>("textbox", { name: "Player name" });
      await userEvent.type(field, "Fay");
      const blurred = vi.fn();
      field.addEventListener("blur", blurred);
      if (method === "Enter") await userEvent.keyboard("{Enter}");
      else await userEvent.click(within(card).getByRole("button", { name: "Add" }));
      expect(document.activeElement).toBe(field);
      expect(field.readOnly).toBe(false);
      expect(blurred).not.toHaveBeenCalled();
      await userEvent.keyboard("Gus{Enter}");
      expect(field.value).toBe("Fay");
      expect(onAdd).toHaveBeenCalledExactlyOnceWith("Fay");
    },
  );

  it("keeps the field empty and focused after adding with the button", async () => {
    const { onAdd, card } = renderPlayers();
    await userEvent.click(within(card).getByRole("button", { name: "Add player" }));
    const field = within(card).getByRole("textbox", { name: "Player name" });
    await userEvent.type(field, "Fay");
    await userEvent.click(within(card).getByRole("button", { name: "Add" }));
    expect(onAdd).toHaveBeenCalledWith("Fay");
    expect(document.activeElement).toBe(field);
    expect((field as HTMLInputElement).value).toBe("");
  });

  it("hands focus back to an editable, empty field after an add", async () => {
    const { card } = renderPlayers();
    await userEvent.click(within(card).getByRole("button", { name: "Add player" }));
    const field = within(card).getByRole<HTMLInputElement>("textbox", { name: "Player name" });
    const focusedStates: { readOnly: boolean; value: string }[] = [];
    vi.spyOn(field, "focus").mockImplementation(() => {
      focusedStates.push({ readOnly: field.readOnly, value: field.value });
    });
    await userEvent.keyboard("Fay{Enter}");
    expect(focusedStates.at(-1)).toEqual({ readOnly: false, value: "" });
  });

  it("closes the form with Escape and returns focus to + Add", async () => {
    const { card } = renderPlayers();
    await userEvent.click(within(card).getByRole("button", { name: "Add player" }));
    await userEvent.keyboard("Fay{Enter}{Escape}");
    expect(within(card).queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(within(card).getByRole("button", { name: "Add player" }));
  });

  it("keeps the name and says why when adding fails", async () => {
    const { card } = renderPlayers(monthWith({}), { onAdd: () => Promise.reject(takenName) });
    await userEvent.click(within(card).getByRole("button", { name: "Add player" }));
    const field = within(card).getByRole("textbox", { name: "Player name" });
    await userEvent.type(field, "Ana{Enter}");
    expect(within(card).getByRole("alert").textContent).toBe("That name is already on the list.");
    expect((field as HTMLInputElement).value).toBe("Ana");
    expect(document.activeElement).toBe(field);
  });

  it("does not add a blank name", async () => {
    const { onAdd, card } = renderPlayers(monthWith({ players: [] }));
    await userEvent.type(within(card).getByRole("textbox", { name: "Player name" }), "   {Enter}");
    expect(onAdd).not.toHaveBeenCalled();
    expect(within(card).getByRole("alert").textContent).toBe("Use 1 to 60 characters.");
  });

  it("moves focus to the Roster after a remove while the add form is open", async () => {
    const { card } = renderPlayers(monthWith({ players: rosterOf("Ana", "Ben") }));
    await userEvent.click(within(card).getByRole("button", { name: "Add player" }));
    await userEvent.click(within(card).getByRole("button", { name: "More for Ana" }));
    await userEvent.click(within(card).getByRole("button", { name: "Remove" }));
    await userEvent.click(within(card).getByRole("button", { name: "Remove Ana" }));
    expect(document.activeElement).toBe(within(card).getByRole("heading"));
  });

  it.each([
    ["an IME conversion's", { isComposing: true }],
    ["Safari's IME conversion", { keyCode: 229 }],
  ])("keeps %s Escape for the IME", async (_case, composition) => {
    const { card } = renderPlayers();
    await userEvent.click(within(card).getByRole("button", { name: "Add player" }));
    const field = within(card).getByRole("textbox", { name: "Player name" });
    fireEvent.keyDown(field, { key: "Escape", ...composition });
    expect(within(card).getByRole("textbox", { name: "Player name" })).toBe(field);
  });

  it("renames a Player inline, and Escape cancels", async () => {
    const { onRename, card } = renderPlayers(monthWith({ players: rosterOf("Ana", "Ben") }));
    await userEvent.click(within(card).getByRole("button", { name: "More for Ana" }));
    await userEvent.click(within(card).getByRole("button", { name: "Rename" }));
    const field = within(card).getByRole("textbox", { name: "New name for Ana" });
    await userEvent.clear(field);
    await userEvent.type(field, "Anna{Enter}");
    expect(onRename).toHaveBeenCalledWith("Ana", "Anna");
    expect(within(card).queryByRole("textbox")).toBeNull();

    await userEvent.click(within(card).getByRole("button", { name: "More for Ben" }));
    await userEvent.click(within(card).getByRole("button", { name: "Rename" }));
    await userEvent.keyboard("{Escape}");
    expect(within(card).queryByRole("textbox")).toBeNull();
    expect(onRename).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(within(card).getByRole("button", { name: "More for Ben" }));
  });

  it("keeps the rename open and says why when it fails", async () => {
    const { card } = renderPlayers(monthWith({ players: rosterOf("Ana", "Ben") }), {
      onRename: () => Promise.reject(takenName),
    });
    await userEvent.click(within(card).getByRole("button", { name: "More for Ben" }));
    await userEvent.click(within(card).getByRole("button", { name: "Rename" }));
    const field = within(card).getByRole("textbox", { name: "New name for Ben" });
    await userEvent.clear(field);
    await userEvent.type(field, "Ana{Enter}");
    expect(within(card).getByRole("alert").textContent).toBe("That name is already on the list.");
  });

  it("asks before removing a Player and their answers", async () => {
    const { onRemove, card } = renderPlayers(monthWith({ players: rosterOf("Ana", "Ben") }));
    await userEvent.click(within(card).getByRole("button", { name: "More for Ana" }));
    await userEvent.click(within(card).getByRole("button", { name: "Remove" }));
    expect(within(card).getByText("Remove Ana? Their answers go too.")).toBeTruthy();
    await userEvent.click(within(card).getByRole("button", { name: "Keep" }));
    expect(onRemove).not.toHaveBeenCalled();

    await userEvent.click(within(card).getByRole("button", { name: "More for Ana" }));
    await userEvent.click(within(card).getByRole("button", { name: "Remove" }));
    await userEvent.click(within(card).getByRole("button", { name: "Remove Ana" }));
    expect(onRemove).toHaveBeenCalledWith("Ana");
    expect(document.activeElement).toBe(within(card).getByRole("button", { name: "Add player" }));
  });

  it("keeps the chain link's note open while it holds keyboard focus or the pointer", async () => {
    const { card } = renderPlayers(
      monthWith({ players: [{ _id: "Ana", name: "Ana", claimed: true, claimedAt: 5 }] }),
    );
    const link = within(card).getByRole("img", { name: "Kept by an account" });

    for (let tabs = 0; tabs < 5 && document.activeElement !== link; tabs++) await userEvent.tab();
    expect(document.activeElement).toBe(link);
    await userEvent.hover(link);
    await userEvent.unhover(link);
    expect(screen.getByRole("tooltip")).toBeTruthy();

    await userEvent.hover(link);
    await userEvent.tab();
    expect(screen.getByRole("tooltip")).toBeTruthy();

    await userEvent.unhover(link);
    expect(screen.queryByRole("tooltip")).toBeNull();

    await userEvent.tab({ shift: true });
    expect(screen.getByRole("tooltip")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(document.activeElement).toBe(link);
  });

  it("shows one chain link note at a time and keeps Escape inside the note", async () => {
    const { card } = renderPlayers(
      monthWith({
        players: [
          { _id: "Ana", name: "Ana", claimed: true, claimedAt: 5 },
          { _id: "Ben", name: "Ben", claimed: true, claimedAt: 6 },
        ],
      }),
    );
    const links = within(card).getAllByRole("img", { name: "Kept by an account" });
    const anaLink = links[0];
    const benLink = links[1];
    if (!anaLink || !benLink) throw new Error("Expected two chain links");
    await userEvent.click(within(card).getByRole("button", { name: "More for Ana" }));
    for (let tabs = 0; tabs < 8 && document.activeElement !== anaLink; tabs++) {
      await userEvent.tab({ shift: true });
    }
    expect(document.activeElement).toBe(anaLink);

    await userEvent.hover(benLink);
    expect(screen.getAllByRole("tooltip").map((note) => note.textContent)).toEqual([
      "Kept by an account. Only that account can answer as Ben until you unlock Ben.",
    ]);

    await userEvent.unhover(benLink);
    expect(screen.getByRole("tooltip").textContent).toBe(
      "Kept by an account. Only that account can answer as Ana until you unlock Ana.",
    );

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(within(card).getByRole("button", { name: "Unlock" })).toBeTruthy();
    expect(document.activeElement).toBe(anaLink);
  });

  it("closes a pointer-opened note on Escape while focus is elsewhere", async () => {
    const { card } = renderPlayers(
      monthWith({ players: [{ _id: "Ana", name: "Ana", claimed: true, claimedAt: 5 }] }),
    );
    within(card).getByRole("button", { name: "Add player" }).focus();
    await userEvent.hover(within(card).getByRole("img", { name: "Kept by an account" }));

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("asks before unlocking a Claimed Player for the Share Link", async () => {
    const { card } = renderPlayers(
      monthWith({
        players: [{ _id: "Ana", name: "Ana", claimed: true, claimedAt: 5 }, ...rosterOf("Ben")],
      }),
    );
    expect(
      within(card).getByRole("img", {
        name: "Kept by an account",
        description:
          "Kept by an account. Only that account can answer as Ana until you unlock Ana.",
      }),
    ).toBeTruthy();
    await userEvent.hover(within(card).getByRole("img", { name: "Kept by an account" }));
    expect(screen.getByRole("tooltip").textContent).toBe(
      "Kept by an account. Only that account can answer as Ana until you unlock Ana.",
    );
    await userEvent.unhover(within(card).getByRole("img", { name: "Kept by an account" }));
    expect(screen.queryByRole("tooltip")).toBeNull();
    await userEvent.click(within(card).getByRole("button", { name: "More for Ben" }));
    expect(within(card).queryByRole("button", { name: "Unlock" })).toBeNull();

    await userEvent.click(within(card).getByRole("button", { name: "More for Ana" }));
    await userEvent.click(within(card).getByRole("button", { name: "Unlock" }));
    expect(
      within(card).getByText(
        "Unlock Ana? Anyone with your link can answer as Ana again. Ana's answers stay. The account that kept Ana may get cancellations for this group's upcoming calendar invites.",
      ),
    ).toBeTruthy();
    await userEvent.click(within(card).getByRole("button", { name: "Keep locked" }));
    expect(within(card).queryByRole("button", { name: "Unlock Ana" })).toBeNull();
    expect(within(card).getByRole("img", { name: "Kept by an account" })).toBeTruthy();

    await userEvent.click(within(card).getByRole("button", { name: "More for Ana" }));
    await userEvent.click(within(card).getByRole("button", { name: "Unlock" }));
    await userEvent.click(within(card).getByRole("button", { name: "Unlock Ana" }));
    expect(within(card).queryByRole("button", { name: "Unlock Ana" })).toBeNull();
    expect(document.activeElement).toBe(within(card).getByRole("button", { name: "More for Ana" }));
  });

  it.each([
    ["is already gone", { claimed: false }],
    ["moved to another account", { claimed: true, claimedAt: 9 }],
  ])("drops an open Unlock question once the claim %s", async (_, now) => {
    const claimed = monthWith({
      players: [{ _id: "Ana", name: "Ana", claimed: true, claimedAt: 5 }],
    });
    const all = {
      onAdd: vi.fn(() => Promise.resolve()),
      onRename: vi.fn(() => Promise.resolve()),
      onRemove: vi.fn(() => Promise.resolve()),
      onRelease: vi.fn(() => Promise.resolve()),
    };
    const view = render(<Players progress={claimed.progress} {...all} />);
    await userEvent.click(screen.getByRole("button", { name: "More for Ana" }));
    await userEvent.click(screen.getByRole("button", { name: "Unlock" }));
    expect(screen.getByRole("button", { name: "Unlock Ana" })).toBeTruthy();

    const released = monthWith({ players: [{ _id: "Ana", name: "Ana", ...now }] });
    view.rerender(<Players progress={released.progress} {...all} />);

    expect(screen.queryByRole("button", { name: "Unlock Ana" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "More for Ana" }));
  });

  it("shows a Player's actions inside their row and closes them with Escape", async () => {
    const { card } = renderPlayers(monthWith({ players: rosterOf("Ana", "Ben") }));
    const more = within(card).getByRole("button", { name: "More for Ana" });
    await userEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    const [anaRow] = within(card).getAllByRole("listitem");
    expect(within(anaRow!).getByRole("button", { name: "Rename" })).toBeTruthy();
    expect(within(anaRow!).getByRole("button", { name: "Remove" })).toBeTruthy();

    await userEvent.keyboard("{Escape}");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(within(card).queryByRole("button", { name: "Rename" })).toBeNull();
    expect(document.activeElement).toBe(more);
  });
});
