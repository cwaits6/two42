import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";

import type { Viewer } from "@/data/types";
import { backend } from "@/services";

import { REPORT_THANKS, ReportContent } from "./ReportContent";
import type { ReportTarget } from "./reportTarget";

jest.mock("expo-router", () => {
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress, disabled }: { children?: string; onPress?: () => void; disabled?: boolean }) => {
      const { Pressable, Text } = jest.requireActual("react-native");
      return (
        <Pressable accessibilityRole="button" accessibilityLabel={`header ${children}`} disabled={disabled} onPress={onPress}>
          <Text>{children}</Text>
        </Pressable>
      );
    },
  });
  const Screen = ({ options }: { options?: { title?: string } }) => {
    const { Text } = jest.requireActual("react-native");
    return <Text testID="title">{options?.title}</Text>;
  };
  return { Stack: { Screen, Toolbar }, usePreventRemove: jest.fn() };
});
jest.mock("@/services", () => ({ backend: { reportContent: jest.fn() } }));

const viewer = { userId: "me", orgId: "o1" } as Viewer;
const comment: ReportTarget = {
  kind: "prayer_comment",
  id: "c1",
  writer: "Ben Writer",
  text: "Something unkind",
  where: "Comment on a prayer request in Group A",
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

describe("ReportContent", () => {
  it.each([
    ["prayer_request", "Report prayer request"],
    ["prayer_comment", "Report comment"],
    ["announcement_comment", "Report comment"],
    ["profile", "Report profile"],
  ] as const)("titles a %s report", async (kind, title) => {
    await render(<ReportContent viewer={viewer} target={{ ...comment, kind }} onClose={jest.fn()} />);
    expect(screen.getByTestId("title").props.children).toBe(title);
  });

  it("shows a copy of what is reported and where it was posted", async () => {
    await render(<ReportContent viewer={viewer} target={comment} onClose={jest.fn()} />);
    expect(screen.getByText("Ben Writer")).toBeTruthy();
    expect(screen.getByText("Something unkind")).toBeTruthy();
    expect(screen.getByText("Comment on a prayer request in Group A")).toBeTruthy();
    expect(screen.getByLabelText("Note (optional)").props.placeholder).toBeUndefined();
  });

  it("sends the report with the note, thanks the reporter, and closes after OK", async () => {
    jest.mocked(backend.reportContent).mockResolvedValue({ ok: true });
    const onClose = jest.fn();
    await render(<ReportContent viewer={viewer} target={comment} onClose={onClose} />);
    await fireEvent.changeText(screen.getByLabelText("Note (optional)"), "Please look");
    await fireEvent.press(screen.getByLabelText("header Send report"));
    expect(backend.reportContent).toHaveBeenCalledWith(viewer, { kind: "prayer_comment", id: "c1", note: "Please look" });
    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    const [title, , buttons] = jest.mocked(Alert.alert).mock.calls[0];
    expect(title).toBe(REPORT_THANKS);
    expect(onClose).not.toHaveBeenCalled();
    (buttons as AlertButton[])[0].onPress!();
    expect(onClose).toHaveBeenCalled();
  });

  it("says why a report was refused, and lets it be sent again", async () => {
    jest.mocked(backend.reportContent).mockResolvedValueOnce({ ok: false, message: "You can’t report your own post or page." });
    await render(<ReportContent viewer={viewer} target={comment} onClose={jest.fn()} />);
    await fireEvent.press(screen.getByTestId("report-send"));
    expect(await screen.findByText("You can’t report your own post or page.")).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
    jest.mocked(backend.reportContent).mockResolvedValueOnce({ ok: true });
    await fireEvent.press(screen.getByTestId("report-send"));
    expect(backend.reportContent).toHaveBeenCalledTimes(2);
  });

  it("says Sending… on both send controls while the report is on its way", async () => {
    let finish: (value: { ok: false; message: string }) => void = () => {};
    jest.mocked(backend.reportContent).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await render(<ReportContent viewer={viewer} target={comment} onClose={jest.fn()} />);
    await fireEvent.press(screen.getByTestId("report-send"));
    expect(screen.getByLabelText("header Sending…").props.accessibilityState?.disabled).toBe(true);
    expect(screen.getAllByText("Sending…")).toHaveLength(2);
    finish({ ok: false, message: "Couldn’t send the report. Check your connection and try again." });
    await waitFor(() => expect(screen.getByLabelText("header Send report")).toBeTruthy());
    expect(screen.queryByText("Sending…")).toBeNull();
  });

  it("closes on Cancel without sending", async () => {
    const onClose = jest.fn();
    await render(<ReportContent viewer={viewer} target={comment} onClose={onClose} />);
    await fireEvent.press(screen.getByLabelText("header Cancel"));
    expect(onClose).toHaveBeenCalled();
    expect(backend.reportContent).not.toHaveBeenCalled();
  });

  it("offers nothing to send without a target", async () => {
    await render(<ReportContent viewer={viewer} target={null} onClose={jest.fn()} />);
    expect(screen.getByText(/nothing to report/)).toBeTruthy();
    expect(screen.getByLabelText("header Send report").props.accessibilityState?.disabled).toBe(true);
  });
});
