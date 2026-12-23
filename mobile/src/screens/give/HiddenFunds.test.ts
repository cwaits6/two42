import type { HiddenFund } from "@/data/giving";

import { hiddenRecipient } from "./HiddenFunds";

const fund = (over: Partial<HiddenFund>) => ({ stewardName: null, steward_role: null, steward_id: null, ...over }) as HiddenFund;

it("names who a hidden fund goes to, and says when the name can't be shown", () => {
  expect(hiddenRecipient(fund({ steward_id: "h1", stewardName: "Ruth Fixtureton" }))).toContain("Ruth Fixtureton");
  expect(hiddenRecipient(fund({ steward_id: "gone" }))).toBe("Goes to someone whose name you can't see");
  expect(hiddenRecipient(fund({}))).toBe("No one named to receive it");
});
