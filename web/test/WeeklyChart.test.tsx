import { render, screen } from "@testing-library/react";

import { WeeklyChart } from "../src/components/WeeklyChart";
import { stats } from "./fixtures";

test("one bar per week, a goal line, and a text summary for screen readers", () => {
  render(<WeeklyChart weeks={stats().weeks} goalKm={20} />);
  expect(screen.getAllByTestId("week-bar")).toHaveLength(3);
  expect(screen.getByTestId("goal-line")).toBeInTheDocument();
  expect(screen.getByRole("img")).toHaveAccessibleName(/2026-W51: 15 km/);
});

test("no goal, no goal line", () => {
  render(<WeeklyChart weeks={stats().weeks} goalKm={null} />);
  expect(screen.queryByTestId("goal-line")).toBeNull();
});
