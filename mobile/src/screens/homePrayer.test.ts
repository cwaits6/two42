import { ReadError } from "@/data/backend";
import type { PrayerWallRow, Viewer } from "@/data/types";
import { logError } from "@/log";
import { backend } from "@/services";

import { readHomePrayer } from "./homePrayer";

jest.mock("@/services", () => ({ backend: { prayerWall: jest.fn() } }));
jest.mock("@/log", () => ({ logError: jest.fn(() => "logged") }));

const prayerWall = jest.mocked(backend.prayerWall);
const viewer = { userId: "u1" } as Viewer;

describe("readHomePrayer", () => {
  it("passes the wall through", async () => {
    const rows = [{ id: "r1" }] as PrayerWallRow[];
    prayerWall.mockResolvedValueOnce(rows);
    await expect(readHomePrayer(viewer, "g1")).resolves.toEqual({ status: "ready", data: rows });
  });

  it("turns a failed read into the section's failure instead of rejecting", async () => {
    prayerWall.mockRejectedValueOnce(new ReadError("ref-1"));
    await expect(readHomePrayer(viewer, "g1")).resolves.toEqual({ status: "failed", reference: "ref-1" });
    expect(logError).not.toHaveBeenCalled();
  });

  it("logs an error the read had not logged", async () => {
    prayerWall.mockRejectedValueOnce(new Error("offline"));
    await expect(readHomePrayer(viewer, "g1")).resolves.toEqual({ status: "failed", reference: "logged" });
  });
});
