import { describe, expect, it, vi } from "vitest";
import { EMAIL_IN_USE } from "@/app/api/groups/[groupId]/members/without-account/response";
import { INVITE_NOT_SENT } from "@/app/api/groups/[groupId]/members/[profileId]/response";
import { inviteAfterAdd } from "./addedNotice";

const DRAFT = { firstName: "Ruth", lastName: "Rowe", email: " ruth@example.test ", phone: "" };
const ADDED = { groupId: "g1", profileId: "p-ruth", draft: DRAFT, refused: null };

describe("inviteAfterAdd", () => {
  it("sends the invite to the new member at the address entered when it was asked for", async () => {
    const send = vi.fn().mockResolvedValue({ sent: true });
    expect(await inviteAfterAdd(ADDED, true, send)).toEqual({
      tone: "success",
      message: "Added Ruth Rowe. We emailed them an invite to two42.",
    });
    expect(send).toHaveBeenCalledWith("g1", "p-ruth", "ruth@example.test");
  });

  it("sends nothing when it was not asked for, or there is no email", async () => {
    const send = vi.fn();
    expect(await inviteAfterAdd(ADDED, false, send)).toEqual({ tone: "success", message: "Added Ruth Rowe." });
    expect(await inviteAfterAdd({ ...ADDED, draft: { ...DRAFT, email: "" } }, true, send)).toEqual({
      tone: "success",
      message: "Added Ruth Rowe.",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("sends nothing when the email was refused, and says so", async () => {
    const send = vi.fn();
    expect(await inviteAfterAdd({ ...ADDED, refused: { email: EMAIL_IN_USE } }, true, send)).toEqual({
      tone: "warning",
      message: `Added Ruth Rowe. ${EMAIL_IN_USE}`,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("keeps the add and says the invite wasn't sent when it is refused", async () => {
    const send = vi.fn().mockResolvedValue({ sent: false, error: INVITE_NOT_SENT });
    expect(await inviteAfterAdd(ADDED, true, send)).toEqual({
      tone: "warning",
      message: `Added Ruth Rowe, but the invite wasn't sent. ${INVITE_NOT_SENT}`,
    });
  });
});
