import { describe, expect, it } from "vitest";
import { shareLink } from "./shareLink";

const link = { origin: "https://next-session.link", shareToken: "k3Qx9Lm2aB", today: "2026-10-11" };

describe("shareLink", () => {
  it("opens the Share Link on the month the GM is looking at", () => {
    expect(shareLink({ ...link, month: "2026-11" }).href).toBe(
      "https://next-session.link/s/k3Qx9Lm2aB?month=2026-11",
    );
  });

  it("carries the current month when the GM looks at it", () => {
    expect(shareLink({ ...link, month: "2026-10" }).href).toBe(
      "https://next-session.link/s/k3Qx9Lm2aB?month=2026-10",
    );
  });

  it("sends players to the current month instead of a past one they cannot answer", () => {
    expect(shareLink({ ...link, month: "2026-08" }).href).toBe(
      "https://next-session.link/s/k3Qx9Lm2aB?month=2026-10",
    );
  });
});
