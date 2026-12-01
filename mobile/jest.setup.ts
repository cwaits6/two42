// Unit tests never write log lines to the test output.
jest.mock("@/log", () => ({
  logError: jest.fn(() => "TESTREF1"),
  logWarn: jest.fn(() => "TESTREF1"),
  logInfo: jest.fn(() => "TESTREF1"),
}));
