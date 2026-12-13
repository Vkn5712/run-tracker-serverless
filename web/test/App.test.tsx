import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError } from "../src/api";
import { App } from "../src/App";
import { fakeApi, run } from "./fixtures";

const now = () => new Date("2026-12-16T12:00:00+05:30");

test("shows stats, the chart and the runs, with pace worked out", async () => {
  render(<App api={fakeApi()} timeZone="Asia/Kolkata" />);
  const statsPanel = await screen.findByRole("region", { name: "Stats" });
  expect(within(statsPanel).getByText("15 km")).toBeInTheDocument();
  expect(within(statsPanel).getByText("75% of 20 km")).toBeInTheDocument();
  expect(within(statsPanel).getByText("4:50 /km")).toBeInTheDocument();
  const runs = screen.getByRole("region", { name: "Runs" });
  expect(within(runs).getByText("5:00 /km")).toBeInTheDocument();
});

test("asks for stats in the runner's time zone", async () => {
  const api = fakeApi();
  render(<App api={api} timeZone="Europe/London" />);
  await waitFor(() => expect(api.stats).toHaveBeenCalledWith("Europe/London"));
});

test("an edit that lost a race shows the latest version instead of overwriting it", async () => {
  const api = fakeApi({ updateRun: jest.fn().mockRejectedValue(new ApiError(409, "changed")) });
  render(<App api={api} timeZone="Asia/Kolkata" now={now} />);
  await userEvent.click(await screen.findByRole("button", { name: "Edit run of 5 km" }));
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("status")).toHaveTextContent("changed somewhere else");
  expect(api.updateRun).toHaveBeenCalledWith("r1", expect.objectContaining({ distanceKm: 5 }), 1);
  expect(api.listRuns).toHaveBeenCalledTimes(2);   // reloaded
});

test("deletes only after confirmation", async () => {
  const api = fakeApi();
  const confirm = jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<App api={api} timeZone="Asia/Kolkata" confirm={confirm} />);
  const del = await screen.findByRole("button", { name: "Delete run of 5 km" });
  await userEvent.click(del);
  expect(api.deleteRun).not.toHaveBeenCalled();
  await userEvent.click(del);
  await waitFor(() => expect(api.deleteRun).toHaveBeenCalledWith("r1"));
});

test("loads older runs from the cursor", async () => {
  const api = fakeApi({
    listRuns: jest.fn()
      .mockResolvedValueOnce({ runs: [run()], cursor: "c1" })
      .mockResolvedValueOnce({ runs: [run({ id: "r0", distanceKm: 8 })] }),
  });
  render(<App api={api} timeZone="Asia/Kolkata" />);
  await userEvent.click(await screen.findByRole("button", { name: "Load older runs" }));
  expect(await screen.findByText("8.00 km")).toBeInTheDocument();
  expect(api.listRuns).toHaveBeenLastCalledWith("c1");
});

test("an expired session says so", async () => {
  render(<App api={fakeApi({ listRuns: jest.fn().mockRejectedValue(new ApiError(401, "not signed in")) })} timeZone="UTC" />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Your session expired");
});

test("the goal field shows the current goal once stats have loaded, and saves a new one", async () => {
  const api = fakeApi();
  render(<App api={api} timeZone="Asia/Kolkata" />);
  // The form is re-created once stats load, so look the field up again rather than holding on to it.
  await waitFor(() => expect(screen.getByLabelText("Weekly goal (km)")).toHaveValue("20"));
  const field = screen.getByLabelText("Weekly goal (km)");
  await userEvent.clear(field);
  await userEvent.type(field, "30");
  await userEvent.click(screen.getByRole("button", { name: "Set goal" }));
  await waitFor(() => expect(api.setGoal).toHaveBeenCalledWith(30));
});
