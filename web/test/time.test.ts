import { formatDuration, localInputToIso, parseDuration } from "../src/time";

test.each([
  ["27:45", 1665], ["1:02:30", 3750], ["0:59", 59], ["10:00", 600],
])("parses %s as %i seconds", (text, seconds) => {
  expect(parseDuration(text)).toBe(seconds);
});

test.each(["", "27", "27:75", "1:60:00", "abc", "1:2:3:4", "-5:00"])("rejects %p", (text) => {
  expect(parseDuration(text)).toBeNull();
});

test("formats durations the way runners write them", () => {
  expect(formatDuration(1665)).toBe("27:45");
  expect(formatDuration(3750)).toBe("1:02:30");
  expect(formatDuration(59)).toBe("0:59");
});

test("adds the device's offset to a datetime-local value", () => {
  const ist = { getTimezoneOffset: () => -330 } as Date;
  expect(localInputToIso("2026-12-16T06:30", ist)).toBe("2026-12-16T06:30:00+05:30");
  const ny = { getTimezoneOffset: () => 300 } as Date;
  expect(localInputToIso("2026-12-16T06:30", ny)).toBe("2026-12-16T06:30:00-05:00");
});
