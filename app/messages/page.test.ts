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
let testFlight: string | null;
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
vi.mock("@/lib/messages/testFlight", () => ({ configuredTestFlightLink: () => testFlight }));

const { default: MessagesPage } = await import("./page");

const APP_STORE = "https://apps.apple.com/us/app/two42/id1";
const TESTFLIGHT = "https://testflight.apple.com/join/AbC123";

async function html() {
  return renderToStaticMarkup(await MessagesPage());
}

beforeEach(() => {
  user = { id: "me" };
  role = "member";
  on = true;
  unread = 0;
  appStore = null;
  testFlight = TESTFLIGHT;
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

  it("says where Messages is and how messages stay private", async () => {
    const page = await html();
    expect(page).toContain("Read and send messages in the two42 iPhone app.");
    expect(page).toContain("Only the people in each chat can read your messages, not your church and not two42.");
    expect(page).toContain("Who is in each conversation and when each message was sent.");
    expect(page).toContain("Your phone sends a readable copy of it with the report.");
    expect(page).toContain("A web page can&#x27;t keep messages private in this way.");
    expect(page).not.toContain("OpenMLS");
    expect(profileColumns).toEqual(["role"]);
  });

  it.each([
    [1, "1 conversation has new messages."],
    [3, "3 conversations have new messages."],
  ])("states the count at %s", async (count, line) => {
    unread = count;
    expect(await html()).toContain(line);
  });

  it.each([0, null])("shows no count at %s", async (count) => {
    unread = count;
    const page = await html();
    expect(page).not.toContain('role="status"');
    expect(page).not.toContain("new messages");
  });

  it("gives the steps to install the beta while the app is in TestFlight only", async () => {
    const page = await html();
    expect(page).toContain(`href="${TESTFLIGHT}"`);
    expect(page).toContain("Get TestFlight");
    expect(page).toContain("Get two42");
    expect(page).not.toContain("iPhone app is coming soon");
  });

  it("links the App Store listing in place of the beta once it is set", async () => {
    appStore = APP_STORE;
    const page = await html();
    expect(page).toContain(`href="${APP_STORE}"`);
    expect(page).not.toContain("TestFlight");
    expect(page).not.toContain(TESTFLIGHT);
  });

  it("shows no dead link when neither address is set", async () => {
    testFlight = null;
    const page = await html();
    expect(page).not.toContain("href=");
    expect(page).toContain("The two42 iPhone app is coming soon.");
    expect(page).not.toContain("QR code");
  });

  it("says the Android app is coming soon, with no Google Play link", async () => {
    const page = await html();
    expect(page).toContain("The Android app is coming soon.");
    expect(page).not.toContain("Google Play");
    expect(page).not.toContain("play.google.com");
  });

  it("offers a QR code from large screens up", async () => {
    expect(await html()).toMatch(
      /<div class="[^"]*hidden[^"]*lg:flex[^"]*"><svg[^>]*aria-label="QR code to get the two42 iPhone app"/,
    );
  });
});
