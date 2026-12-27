import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { complete, document, fakeHost, origin } from "./fixtures";
import { byPage, submitIndexNow, visibilityReport } from "../src/integrations";
let fetchSpy: ReturnType<typeof spyOn> | undefined;
function mockFetch(
  handler: (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1],
  ) => Promise<Response>,
) {
  return spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(handler, { preconnect: () => {} }),
  );
}
afterEach(() => {
  fetchSpy?.mockRestore();
  fetchSpy = undefined;
});

test("IndexNow publishes a key file, queues additions/removals, and respects retry delays", async () => {
  const host = fakeHost([document("/old")]);
  host.values.indexNowEnabled = true;
  host.values.indexNowKey = "test-key-12345678";
  await complete(host.service);
  expect((await host.service.publicFile("/test-key-12345678.txt")).body).toBe(
    "test-key-12345678",
  );
  const requests: string[] = [];
  fetchSpy = mockFetch(async (_input, init) => {
    requests.push(String(init?.body));
    return new Response("", { status: 429, headers: { "Retry-After": "120" } });
  });
  await expect(submitIndexNow(host.api, host.service)).rejects.toThrow(
    "HTTP 429",
  );
  expect((await host.service.indexNowQueue()).urls).toContain(origin + "/old");
  expect((await submitIndexNow(host.api, host.service)).submitted).toBe(0);
  expect(requests).toHaveLength(1);
  fetchSpy.mockRestore();
  fetchSpy = mockFetch(async () => new Response("", { status: 202 }));
  expect((await submitIndexNow(host.api, host.service, true)).submitted).toBe(
    1,
  );
  host.setDocuments([document("/new")]);
  await complete(host.service);
  expect((await host.service.indexNowQueue()).urls.toSorted()).toEqual([
    origin + "/new",
    origin + "/old",
  ]);
});
test("Google reports validate real-shaped rows and never expose credentials", async () => {
  const host = fakeHost();
  host.values.googleAccessToken = "FAKE_SECRET_TOKEN";
  fetchSpy = mockFetch(async () =>
    Response.json({
      rows: [
        {
          keys: [origin + "/", "example query"],
          clicks: 5,
          impressions: 100,
          ctr: 0.05,
          position: 3,
        },
      ],
    }),
  );
  const report = await visibilityReport(host.api, {
    provider: "google",
    startDate: "2026-09-01",
    endDate: "2026-09-30",
  });
  expect(report.rows[0]?.clicks).toBe(5);
  expect(report.rows[0]?.query).toBe("example query");
  expect(report.limitation).toContain("ChatGPT are not counted");
  expect(JSON.stringify(report)).not.toContain("FAKE_SECRET_TOKEN");
  fetchSpy.mockRestore();
  fetchSpy = mockFetch(
    async () => new Response("FAKE_SECRET_TOKEN", { status: 403 }),
  );
  await expect(
    visibilityReport(host.api, {
      provider: "google",
      startDate: "2026-09-01",
      endDate: "2026-09-30",
    }),
  ).rejects.toThrow("HTTP 403");
});
test("Bing parses dated query rows and filters the requested date range", async () => {
  const host = fakeHost();
  host.values.bingApiKey = "FAKE_BING_KEY";
  fetchSpy = mockFetch(async () =>
    Response.json({
      d: [
        {
          Query: "example",
          Clicks: 2,
          Impressions: 20,
          AvgImpressionPosition: 4,
          Date: "/Date(" + Date.parse("2026-09-15") + ")/",
        },
        {
          Query: "old",
          Clicks: 9,
          Impressions: 90,
          AvgImpressionPosition: 4,
          Date: "/Date(" + Date.parse("2025-01-01") + ")/",
        },
      ],
    }),
  );
  const report = await visibilityReport(host.api, {
    provider: "bing",
    startDate: "2026-09-01",
    endDate: "2026-09-30",
  });
  expect(report.rows).toHaveLength(1);
  expect(report.rows[0]?.ctr).toBe(0.1);
  expect(report.rows[0]?.date).toBe("2026-09-15");
  expect(JSON.stringify(report)).not.toContain("FAKE_BING_KEY");
});
test("provider failures never echo credential-bearing URLs or malformed responses", async () => {
  const host = fakeHost();
  host.values.bingApiKey = "FAKE_BING_KEY";
  fetchSpy = mockFetch(async () => {
    throw new Error("https://provider.invalid?apikey=FAKE_BING_KEY");
  });
  await expect(
    visibilityReport(host.api, {
      provider: "bing",
      startDate: "2026-09-01",
      endDate: "2026-09-30",
    }),
  ).rejects.toThrow("no request details");
  fetchSpy.mockRestore();
  fetchSpy = mockFetch(async () => Response.json({ d: [{ bad: "data" }] }));
  await expect(
    visibilityReport(host.api, {
      provider: "bing",
      startDate: "2026-09-01",
      endDate: "2026-09-30",
    }),
  ).rejects.toThrow();
});

test("IndexNow acknowledgement preserves changes generated during an in-flight submission", async () => {
  const host = fakeHost([document("/old")]);
  host.values.indexNowEnabled = true;
  host.values.indexNowKey = "test-key-12345678";
  await complete(host.service);
  let release: () => void = () => {};
  let started: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  fetchSpy = mockFetch(async () => {
    started();
    await gate;
    return new Response("", { status: 202 });
  });
  const submission = submitIndexNow(host.api, host.service);
  await ready;
  host.setDocuments([document("/new")]);
  const generation = complete(host.service);
  release();
  await Promise.all([submission, generation]);
  expect((await host.service.indexNowQueue()).urls.toSorted()).toEqual([
    origin + "/new",
    origin + "/old",
  ]);
});
test("report dates reject impossible calendar dates before requesting providers", async () => {
  const host = fakeHost();
  fetchSpy = mockFetch(async () => {
    throw new Error("Unexpected provider call");
  });
  await expect(
    visibilityReport(host.api, {
      provider: "google",
      startDate: "2026-02-30",
      endDate: "2026-03-10",
    }),
  ).rejects.toThrow("valid start date");
  expect(fetchSpy).not.toHaveBeenCalled();
});

test("Google reports include a daily series and the previous period totals", async () => {
  const host = fakeHost();
  host.values.googleAccessToken = "FAKE_SECRET_TOKEN";
  const bodies: string[] = [];
  fetchSpy = mockFetch(async (_input, init) => {
    bodies.push(String(init?.body));
    const body = JSON.parse(String(init?.body)) as { dimensions: string[] };
    if (body.dimensions[0] === "date")
      return Response.json({
        rows: [
          { keys: ["2026-08-31"], clicks: 4, impressions: 40, ctr: 0.1, position: 6 },
          { keys: ["2026-09-01"], clicks: 2, impressions: 20, ctr: 0.1, position: 4 },
          { keys: ["2026-09-02"], clicks: 6, impressions: 60, ctr: 0.1, position: 2 },
        ],
      });
    return Response.json({ rows: [] });
  });
  const report = await visibilityReport(host.api, {
    provider: "google",
    startDate: "2026-09-01",
    endDate: "2026-09-02",
  });
  expect(JSON.parse(bodies[1]!).startDate).toBe("2026-08-30");
  expect(report.daily?.map((row) => row.date)).toEqual(["2026-09-01", "2026-09-02"]);
  expect(report.previous?.clicks).toBe(4);
});

describe("Google AI answers", () => {
  type Body = { startDate: string; endDate: string; type: string; scope?: string; dimensions: string[] };
  const request = { provider: "google" as const, startDate: "2026-09-08", endDate: "2026-09-14" };
  const host = () => {
    const created = fakeHost();
    created.values.googleAccessToken = "FAKE_SECRET_TOKEN";
    return created;
  };
  /** Answers the ordinary search queries with nothing and the AI ones with `reply`. */
  const answer = (reply: (body: Body) => Response, seen: Body[] = []) =>
    mockFetch(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as Body;
      seen.push(body);
      return body.scope ? reply(body) : Response.json({ rows: [] });
    });

  test("are asked for separately, by page and by day, and need no average position", async () => {
    const seen: Body[] = [];
    fetchSpy = answer(
      (body) =>
        Response.json({
          rows:
            body.dimensions[0] === "page"
              ? [{ keys: [origin + "/services"], clicks: 1, impressions: 40, ctr: 0.025 }]
              : [
                  { keys: ["2026-09-02"], clicks: 0, impressions: 10, ctr: 0 },
                  { keys: ["2026-09-08"], clicks: 1, impressions: 10, ctr: 0.1 },
                  { keys: ["2026-09-09"], clicks: 0, impressions: 30, ctr: 0 },
                ],
        }),
      seen,
    );
    const report = await visibilityReport(host().api, request);
    expect(seen.filter((body) => body.scope)).toEqual([
      expect.objectContaining({ scope: "generativeAi", type: "web", startDate: "2026-09-08", dimensions: ["page"] }),
      expect.objectContaining({ scope: "generativeAi", type: "web", startDate: "2026-09-01", dimensions: ["date"] }),
    ]);
    expect(report.ai).toEqual({
      totals: { clicks: 1, impressions: 40, ctr: 0.025 },
      previous: { clicks: 0, impressions: 10, ctr: 0 },
      daily: [
        { date: "2026-09-08", clicks: 1, impressions: 10, ctr: 0.1 },
        { date: "2026-09-09", clicks: 0, impressions: 30, ctr: 0 },
      ],
      pages: [{ page: origin + "/services", clicks: 1, impressions: 40, ctr: 0.025 }],
    });
  });
  test("a refusal is noted without losing the search report", async () => {
    fetchSpy = answer(() => new Response("FAKE_SECRET_TOKEN", { status: 400 }));
    const report = await visibilityReport(host().api, request);
    expect(report.rows).toEqual([]);
    expect(report.ai?.error).toContain("HTTP 400");
    expect(JSON.stringify(report)).not.toContain("FAKE_SECRET_TOKEN");
  });
  test("are not compared with a period Google has no AI figures for, nor asked for before they existed", async () => {
    const seen: Body[] = [];
    fetchSpy = answer(
      (body) =>
        Response.json({
          rows: body.dimensions[0] === "page" ? [] : [{ keys: ["2026-05-18"], clicks: 0, impressions: 5, ctr: 0 }],
        }),
      seen,
    );
    const recent = await visibilityReport(host().api, { ...request, startDate: "2026-05-19", endDate: "2026-05-25" });
    expect(recent.ai?.previous).toBeUndefined();
    seen.length = 0;
    const early = await visibilityReport(host().api, { ...request, startDate: "2026-04-01", endDate: "2026-04-30" });
    expect(seen.some((body) => body.scope)).toBe(false);
    expect(early.ai?.pages).toEqual([]);
  });
  test("are part of the saved report, and reports saved by earlier versions still load", async () => {
    const created = host();
    fetchSpy = answer(() => Response.json({}));
    const report = await visibilityReport(created.api, request);
    await created.service.saveReport(report);
    expect((await created.service.lastReport("google"))?.ai?.daily).toEqual([]);
    const { ai: _ai, ...older } = report;
    await created.service.saveReport(older);
    expect((await created.service.lastReport("google"))?.ai).toBeUndefined();
  });
});

test("Page lists add up the addresses of one page and keep other hosts apart", () => {
  const row = (page: string, impressions: number, position: number) => ({
    page,
    clicks: 1,
    impressions,
    ctr: 0,
    position,
  });
  const pages = byPage(
    [
      row("https://example.com/", 30, 2),
      row("https://www.example.com/?utm_source=GoogleBusiness", 10, 6),
      row("https://example.com/about", 4, 1),
      row("https://example.com/about/", 6, 1),
      row("https://shop.example.com/", 5, 1),
    ],
    "https://www.example.com",
  );
  expect(pages.map((page) => [page.label, page.impressions])).toEqual([
    ["/", 40],
    ["/about", 10],
    ["shop.example.com/", 5],
  ]);
  expect(pages[0]).toMatchObject({ clicks: 2, ctr: 0.05, position: 3 });
  const products = byPage(
    ["?id=1", "?id=1&utm_source=x", "?gclid=abc&id=1", "?id=2"].map((query) => row(`https://example.com/product${query}`, 1, 1)),
    "https://example.com",
  );
  expect(products.map((page) => [page.label, page.impressions])).toEqual([
    ["/product?id=1", 3],
    ["/product?id=2", 1],
  ]);
  expect(byPage([{ page: "/x", clicks: 0, impressions: 1, ctr: 0 }], "")).toMatchObject([
    { label: "/x", impressions: 1 },
  ]);
});
