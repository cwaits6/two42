import { describe, expect, it } from "vitest";
import {
  SOCIAL_SERVICES,
  mailtoHref,
  parseSocialProfile,
  sayNameLine,
  socialProfileLinks,
  websiteDomain,
  websiteError,
  websiteLabel,
  workEmailError,
} from "./socialProfiles";

describe("parseSocialProfile", () => {
  it("takes a typed username, with or without @", () => {
    expect(parseSocialProfile("instagram", "jane.doe")).toEqual({ username: "jane.doe" });
    expect(parseSocialProfile("x", " @janedoe ")).toEqual({ username: "janedoe" });
  });

  it("takes a link on the service's own domain over https", () => {
    expect(parseSocialProfile("instagram", "https://www.instagram.com/jane.doe/?igsh=abc")).toEqual({
      username: "jane.doe",
    });
    expect(parseSocialProfile("linkedin", "https://www.linkedin.com/in/jane-doe-123/")).toEqual({
      username: "jane-doe-123",
    });
    expect(parseSocialProfile("x", "https://twitter.com/janedoe")).toEqual({ username: "janedoe" });
    expect(parseSocialProfile("youtube", "https://m.youtube.com/@JaneDoe")).toEqual({ username: "JaneDoe" });
    expect(parseSocialProfile("threads", "https://www.threads.net/@jane.doe")).toEqual({ username: "jane.doe" });
    expect(parseSocialProfile("snapchat", "https://www.snapchat.com/add/janedoe")).toEqual({ username: "janedoe" });
    expect(parseSocialProfile("facebook", "https://www.facebook.com/profile.php?id=1000123")).toEqual({
      username: "1000123",
    });
    expect(parseSocialProfile("pinterest", "pinterest.com/janedoe")).toEqual({ username: "janedoe" });
  });

  it.each([
    ["an http link", "facebook", "http://www.facebook.com/jane"],
    ["another service's link", "facebook", "https://www.instagram.com/jane"],
    ["a look-alike host", "facebook", "https://facebook.com.evil.com/jane"],
    ["the service in the path", "facebook", "https://evil.com/facebook.com/jane"],
    ["a user-info trick", "facebook", "https://facebook.com@evil.com/jane"],
    ["a user-info prefix", "facebook", "https://evil@www.facebook.com/jane"],
    ["a port", "instagram", "https://www.instagram.com:8443/jane"],
    ["a javascript link", "x", "javascript:alert(1)"],
    ["a deeper path", "instagram", "https://www.instagram.com/p/abc123/extra"],
    ["a LinkedIn company page", "linkedin", "https://www.linkedin.com/company/acme"],
  ] as const)("refuses %s with a plain message", (_, service, input) => {
    const result = parseSocialProfile(service, input);
    expect(result).toHaveProperty("error");
    expect((result as { error: string }).error).toMatch(/^That (link isn't|username won't work on) /);
  });

  it("refuses a username the service would not allow", () => {
    expect(parseSocialProfile("x", "this_name_is_far_too_long")).toEqual({ error: "That username won't work on X." });
    expect(parseSocialProfile("instagram", "jane doe")).toHaveProperty("error");
    expect(parseSocialProfile("instagram", "")).toHaveProperty("error");
  });

  it("refuses a username that is only dots, which would link to the service's home page", () => {
    expect(parseSocialProfile("instagram", "..")).toHaveProperty("error");
    expect(parseSocialProfile("facebook", ".")).toHaveProperty("error");
    expect(parseSocialProfile("instagram", "jane.doe.")).toEqual({ username: "jane.doe." });
  });
});

describe("socialProfileLinks", () => {
  it("builds the canonical link and spelling in the fixed order", () => {
    expect(socialProfileLinks({ x: "jd", facebook: "jane.doe" })).toEqual([
      { service: "facebook", name: "Facebook", username: "jane.doe", url: "https://www.facebook.com/jane.doe" },
      { service: "x", name: "X", username: "jd", url: "https://x.com/jd" },
    ]);
  });

  it("drops a value that is not a username", () => {
    expect(socialProfileLinks({ instagram: "https://evil.com" })).toEqual([]);
    expect(socialProfileLinks(null)).toEqual([]);
  });

  it("lists the nine services", () => {
    expect(SOCIAL_SERVICES.map((s) => s.name)).toEqual([
      "Facebook",
      "Instagram",
      "LinkedIn",
      "X",
      "YouTube",
      "TikTok",
      "Threads",
      "Snapchat",
      "Pinterest",
    ]);
  });
});

describe("website", () => {
  it("takes an https address", () => {
    expect(websiteError("https://janedoe.com/about")).toBeNull();
    expect(websiteError(" https://shop.example.co.uk ")).toBeNull();
  });

  it.each(["http://janedoe.com", "janedoe.com", "https://", "https://jane doe.com", "ftp://janedoe.com", "https://janedoe.com:70000"])(
    "refuses %s",
    (input) => {
      expect(websiteError(input)).not.toBeNull();
    },
  );

  it("asks for a lowercase https:// rather than calling the address invalid", () => {
    expect(websiteError("HTTPS://janedoe.com")).toBe("Use an address that starts with https://.");
  });

  it("shows the domain without www", () => {
    expect(websiteDomain("https://www.janedoe.com/about")).toBe("janedoe.com");
  });

  it("labels a null kind as Website", () => {
    expect(websiteLabel(null)).toBe("Website");
    expect(websiteLabel("business")).toBe("Business");
  });
});

describe("workEmailError", () => {
  it("takes an address and refuses anything else", () => {
    expect(workEmailError("jane@work.example")).toBeNull();
    expect(workEmailError("jane")).toBe("That isn't an email address.");
    expect(workEmailError("")).toBe("Type a work email.");
  });
});

describe("mailtoHref", () => {
  it("keeps the whole address as the recipient", () => {
    expect(mailtoHref("jane@work.example")).toBe("mailto:jane@work.example");
    expect(mailtoHref("jane@work.example?subject=hi")).toBe("mailto:jane@work.example%3Fsubject%3Dhi");
  });
});

describe("sayNameLine", () => {
  it("joins the halves that are set", () => {
    expect(sayNameLine("shi-VAWN", null)).toBe("shi-VAWN");
    expect(sayNameLine("shi-VAWN", "MUR-fee")).toBe("shi-VAWN MUR-fee");
    expect(sayNameLine(" ", null)).toBeNull();
  });
});
