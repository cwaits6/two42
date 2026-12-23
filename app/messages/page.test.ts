import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

class Sentinel extends Error {}
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Sentinel("not-found");
  },
  redirect: (target: string) => {
    throw new Sentinel(`redirect:${target}`);
  },
}));
vi.mock("@/lib/pageTitle", () => ({ pageTitle: async () => ({}) }));

let user: { id: string } | null;
let role: string | null;
let on: boolean;
let unread: number | null;
let appStore: string | null;
const profileColumns: string[] = [];

vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => user }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: (columns: string) => {
        profileColumns.push(columns);
        return { eq: () => ({ maybeSingle: async () => ({ data: role ? { role } : null }) }) };
      },
    }),
  }),
}));
const getUnreadConversations = vi.fn(async () => unread);
vi.mock("@/lib/messages/web", () => ({
  getMessagesOn: async () => on,
  getUnreadConversations: () => getUnreadConversations(),
}));
vi.mock("@/lib/messages/links", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/messages/links")>()),
  configuredAppStoreLink: () => appStore,
}));

const { default: MessagesPage } = await import("./page");

const APP_STORE = "https://apps.apple.com/us/app/two42/id1";

async function html() {
  return renderToStaticMarkup(await MessagesPage());
}

beforeEach(() => {
  user = { id: "me" };
  role = "member";
  on = true;
  unread = 0;
  appStore = APP_STORE;
  getUnreadConversations.mockClear();
  profileColumns.length = 0;
});

describe("MessagesPage", () => {
  it("is not found while the church has Messages off, and counts nothing", async () => {
    on = false;
    await expect(MessagesPage()).rejects.toThrow("not-found");
    expect(getUnreadConversations).not.toHaveBeenCalled();
  });

  it("sends a signed-out visitor to sign in and a pending person Home", async () => {
    user = null;
    await expect(MessagesPage()).rejects.toThrow("redirect:/login");
    user = { id: "me" };
    role = "pending";
    await expect(MessagesPage()).rejects.toThrow("redirect:/dashboard");
    role = null;
    await expect(MessagesPage()).rejects.toThrow("redirect:/dashboard");
  });

  it("says where Messages is and what end-to-end encrypted means", async () => {
    const page = await html();
    expect(page).toContain(
      "<p>Messages is in the two42 iPhone app. Your messages are end-to-end encrypted: only the people in each chat can read them, not your church and not two42.</p>",
    );
    expect(page).toContain(
      ">two42 does store who is in each conversation and when each message was sent. If you report a message, your phone sends a readable copy of it with the report. A web page can&#x27;t keep messages private in that way, so they are read and sent in the app.</p>",
    );
    expect(page).not.toContain("OpenMLS");
    expect(profileColumns).toEqual(["role"]);
  });

  it.each([
    [0, "No new messages."],
    [1, "1 conversation has new messages."],
    [3, "3 conversations have new messages."],
    [null, "Couldn&#x27;t check for new messages. Open the app to see them."],
  ])("states the count at %s", async (count, line) => {
    unread = count;
    expect(await html()).toContain(line);
  });

  it("links the App Store listing and says the Android app is coming soon, with no Google Play link", async () => {
    const page = await html();
    expect(page).toContain(`href="${APP_STORE}"`);
    expect(page).toContain("The Android app is coming soon.");
    expect(page).not.toContain("Google Play");
    expect(page).not.toContain("play.google.com");
  });

  it("shows no dead link when the App Store listing isn't set", async () => {
    appStore = null;
    const page = await html();
    expect(page).not.toContain("apps.apple.com");
    expect(page).toContain("The two42 iPhone app is coming soon.");
    expect(page).toContain("The Android app is coming soon.");
    expect(page).not.toContain("QR code");
  });

  it("offers a QR code of the page itself from large screens up, when the App Store has the app", async () => {
    expect(await html()).toMatch(/<div class="hidden[^"]*lg:flex[^"]*"><svg[^>]*aria-label="QR code for this page"/);
  });
});
