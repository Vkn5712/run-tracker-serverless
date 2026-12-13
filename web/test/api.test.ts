import { ApiError, createApi } from "../src/api";

const ok = (body: unknown, status = 200) => ({ ok: status < 400, status, statusText: "", text: async () => JSON.stringify(body) });

afterEach(() => jest.restoreAllMocks());

test("sends the bearer token and parses errors with field details", async () => {
  globalThis.fetch = jest.fn().mockResolvedValue(ok({ error: "invalid run", fields: { pace: "is faster than 2:00 /km" } }, 400));
  const api = createApi({ baseUrl: "https://api.example", token: () => "tok" });
  await expect(api.stats("Asia/Kolkata")).rejects.toMatchObject({ status: 400, fields: { pace: "is faster than 2:00 /km" } });
  const [url, init] = (globalThis.fetch as jest.Mock).mock.calls[0];
  expect(url).toBe("https://api.example/stats?weeks=8&tz=Asia%2FKolkata");
  expect(init.headers.authorization).toBe("Bearer tok");
});

test("a run is retried with the same id after a network error, so it cannot be created twice", async () => {
  globalThis.fetch = jest.fn()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(ok({ id: "x" }, 201));
  const api = createApi({ baseUrl: "", token: () => null });
  await api.createRun({ startedAt: "2026-12-16T06:30:00+05:30", distanceKm: 5, durationSec: 1500 });
  const bodies = (globalThis.fetch as jest.Mock).mock.calls.map(([, init]) => JSON.parse(init.body));
  expect(bodies).toHaveLength(2);
  expect(bodies[0].id).toBeTruthy();
  expect(bodies[1].id).toBe(bodies[0].id);
});

test("a server error is not retried", async () => {
  globalThis.fetch = jest.fn().mockResolvedValue(ok({ error: "internal error" }, 500));
  const api = createApi({ baseUrl: "", token: () => null });
  await expect(api.createRun({ startedAt: "2026-12-16T06:30:00+05:30", distanceKm: 5, durationSec: 1500 })).rejects.toBeInstanceOf(ApiError);
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
});
