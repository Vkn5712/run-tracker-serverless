import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError } from "../src/api";
import { RunForm } from "../src/components/RunForm";
import { run } from "./fixtures";

const now = () => new Date("2026-12-16T12:00:00+05:30");

async function fill(distance: string, time: string) {
  await userEvent.type(screen.getByLabelText("Distance (km)"), distance);
  await userEvent.type(screen.getByLabelText("Time"), time);
  await userEvent.click(screen.getByRole("button", { name: "Log run" }));
}

test("sends a valid run, parsed and with the time zone attached", async () => {
  const onSave = jest.fn().mockResolvedValue(undefined);
  render(<RunForm onSave={onSave} now={now} />);
  await fill("5.2", "27:45");
  expect(onSave).toHaveBeenCalledTimes(1);
  const [input] = onSave.mock.calls[0];
  expect(input).toMatchObject({ distanceKm: 5.2, durationSec: 1665 });
  expect(input.startedAt).toMatch(/[+-]\d{2}:\d{2}$/);
});

test("uses the API's own rules: an impossible pace never leaves the browser", async () => {
  const onSave = jest.fn();
  render(<RunForm onSave={onSave} now={now} />);
  await fill("50", "20:00");                     // 0:24 /km
  expect(await screen.findByRole("alert")).toHaveTextContent("Pace is faster than 2:00 /km");
  expect(onSave).not.toHaveBeenCalled();
});

test("explains a duration it cannot read", async () => {
  render(<RunForm onSave={jest.fn()} now={now} />);
  await fill("5", "27 minutes");
  expect(await screen.findByText(/use minutes:seconds/)).toBeInTheDocument();
});

test("shows the server's field errors next to the fields", async () => {
  const onSave = jest.fn().mockRejectedValue(new ApiError(400, "invalid run", { startedAt: "is in the future" }));
  render(<RunForm onSave={onSave} now={now} />);
  await fill("5", "27:45");
  expect(await screen.findByText("Start is in the future")).toBeInTheDocument();
});

test("says plainly when the network failed", async () => {
  render(<RunForm onSave={jest.fn().mockRejectedValue(new TypeError("Failed to fetch"))} now={now} />);
  await fill("5", "27:45");
  expect(await screen.findByText(/Your run was not saved/)).toBeInTheDocument();
});

test("pre-fills when editing", () => {
  render(<RunForm editing={run({ distanceKm: 10, durationSec: 3005 })} onSave={jest.fn()} onCancel={jest.fn()} now={now} />);
  expect(screen.getByLabelText("Distance (km)")).toHaveValue("10");
  expect(screen.getByLabelText("Time")).toHaveValue("50:05");
  expect(screen.getByRole("button", { name: "Save changes" })).toBeInTheDocument();
});
