import { importRows, invitesLabel, readImportFile } from "./importRows";

describe("readImportFile", () => {
  it("finds the email and name columns and the people under them, first row winning", () => {
    expect(readImportFile("Name,E-mail\nAna Sample,Ana@Example.com\nBo Sample,bo@example.com\nAna Again,ana@example.com\n")).toEqual({
      ok: true,
      headers: ["Name", "E-mail"],
      emailColumn: "E-mail",
      candidates: [
        { name: "Ana Sample", email: "ana@example.com" },
        { name: "Bo Sample", email: "bo@example.com" },
      ],
    });
  });

  it.each([
    ['Name,Email\n"Ana,ana@example.com', "This file has an opening quote with no closing quote. Fix it, then choose the file again.", []],
    ["Name,Email\n", "This file has no rows to import. Add at least one row under the column names.", []],
    ["Name,Phone\nAna,555", "Couldn't find an email column. Name one column Email, then choose the file again.", ["Name", "Phone"]],
    ["Name,Email\nAna,not-an-address", "Couldn't find any email addresses in the email column. Check the file, then choose it again.", ["Name", "Email"]],
  ])("refuses %j in the web's words", (text, message, headers) => {
    expect(readImportFile(text)).toEqual({ ok: false, message, headers });
  });
});

describe("importRows", () => {
  it("puts new people first and chosen, and those who joined after them, unchosen", () => {
    const rows = importRows(
      [
        { name: "", email: "zed@example.com" },
        { name: "Joined", email: "joined@example.com" },
        { name: "", email: "amy@example.com" },
      ],
      new Set(["joined@example.com"]),
    );
    expect(rows.map((r) => [r.email, r.status, r.selected])).toEqual([
      ["amy@example.com", "new", true],
      ["zed@example.com", "new", true],
      ["joined@example.com", "existing", false],
    ]);
  });

  it("labels the send button with the count", () => {
    expect(invitesLabel(1)).toBe("Send 1 invite");
    expect(invitesLabel(3)).toBe("Send 3 invites");
  });
});
