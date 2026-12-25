// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const refresh = vi.fn();

vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const { ASK_TEAM, ASK_UNCONFIRMED, EmailTeamButton, emailReachCopy, emailSentCopy } = await import("./EmailTeamButton");

describe("emailReachCopy", () => {
  it("names the number the server counted, and that the dates go to a phone or by email", () => {
    expect(emailReachCopy(3)).toEqual({
      intro: "Everyone on the team (3 members) will get the open dates below, on their phone or by email.",
      send: "Send to 3 members",
      nobody: false,
    });
    expect(emailReachCopy(1)).toEqual({
      intro: "Everyone on the team (1 member) will get the open dates below, on their phone or by email.",
      send: "Send to 1 member",
      nobody: false,
    });
  });

  it("names no number when the count could not be read", () => {
    expect(emailReachCopy(null)).toEqual({
      intro: "Everyone on the team will get the open dates below, on their phone or by email.",
      send: "Send",
      nobody: false,
    });
  });

  it("says nobody can be reached for a counted zero, never for a count that failed", () => {
    expect(emailReachCopy(0).nobody).toBe(true);
    expect(emailReachCopy(null).nobody).toBe(false);
  });
});

describe("emailSentCopy", () => {
  it("counts the people told, without saying how", () => {
    expect(emailSentCopy(3)).toBe("Sent to 3 team members.");
    expect(emailSentCopy(1)).toBe("Sent to 1 team member.");
  });

  it("adds the emails that wait and the people who were not told", () => {
    expect(emailSentCopy(2, 1, 3)).toBe(
      "Sent to 2 team members. 1 more go out when the daily email limit resets. 3 didn't get it. Let them know the open dates.",
    );
  });

  it("gives no number when nobody was told for sure and a push may have gone", () => {
    expect(emailSentCopy(0, 0, 2, true)).toBe(ASK_UNCONFIRMED);
    expect(ASK_UNCONFIRMED).toBe("We couldn't confirm that anyone got it. Let them know the open dates.");
  });
});

describe("EmailTeamButton", () => {
  const NOTE = "We need two more for the nursery.";
  let mounted: { root: Root; container: HTMLElement } | null = null;
  const fetchMock = vi.fn();

  beforeEach(() => {
    refresh.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    for (const kind of [toast.success, toast.warning, toast.error]) vi.mocked(kind).mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (mounted) {
      act(() => mounted!.root.unmount());
      mounted.container.remove();
      mounted = null;
    }
  });

  const field = () => document.querySelector<HTMLTextAreaElement>("#broadcast-message");
  const button = (label: string) =>
    [...document.querySelectorAll("button")].find((b) => b.textContent === label)!;

  /** Opens the form, types the note and presses send. */
  async function sendNote() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { root, container };
    await act(async () =>
      root.render(
        createElement(EmailTeamButton, {
          teamId: "t1",
          teamName: "Nursery",
          openDates: ["2030-01-06"],
          today: "2030-01-01",
          emailReach: 3,
        }),
      ),
    );
    await act(async () => button(ASK_TEAM).click());
    // React tracks the value it last wrote, so the change goes through the element's own setter.
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(field(), NOTE);
      field()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Send to 3 members").click());
  }

  it("keeps the form open with its note when the send fails", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 502 });
    await sendNote();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/serving/broadcast",
      expect.objectContaining({ body: JSON.stringify({ groupId: "t1", message: NOTE }) }),
    );
    expect(vi.mocked(toast.error).mock.calls).toEqual([["Couldn't ask the team. Try again."]]);
    expect(field()?.value).toBe(NOTE);
    expect(button("Send to 3 members").disabled).toBe(false);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("keeps the form open with its note when the request never arrives", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await sendNote();
    expect(vi.mocked(toast.error).mock.calls).toEqual([
      ["Couldn't ask the team. Check your connection and try again."],
    ]);
    expect(field()?.value).toBe(NOTE);
  });

  it("closes and warns when nobody was told for sure", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ sent: 0, queued: 0, unsent: 3, unconfirmed: true }),
    });
    await sendNote();
    expect(vi.mocked(toast.warning).mock.calls).toEqual([[ASK_UNCONFIRMED]]);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(field()).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => button(ASK_TEAM).click());
    expect(field()?.value).toBe("");
  });

  it("closes and says who was told when the send works", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ sent: 3, queued: 0, unsent: 0 }),
    });
    await sendNote();
    expect(vi.mocked(toast.success).mock.calls).toEqual([["Sent to 3 team members."]]);
    expect(toast.warning).not.toHaveBeenCalled();
    expect(field()).toBeNull();
  });
});
