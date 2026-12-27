import { Type, type Static } from "@sinclair/typebox";
import type { ServerPluginApi } from "#instatic-sdk";
import { siteOrigin, validate } from "./config";
import type { PublicationService } from "./service";
type SettingsApi = { cms: Pick<ServerPluginApi["cms"], "settings"> };

export const ReportRequestSchema = Type.Object(
  {
    provider: Type.Union([Type.Literal("google"), Type.Literal("bing")]),
    startDate: Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
    endDate: Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
  },
  { additionalProperties: false },
);
export type ReportRequest = Static<typeof ReportRequestSchema>;
const MetricsSchema = Type.Object({
  clicks: Type.Number(),
  impressions: Type.Number(),
  ctr: Type.Number(),
  position: Type.Number(),
});
export type Metrics = Static<typeof MetricsSchema>;
/** Google reports no position for its AI answers. */
const AiMetricsSchema = Type.Omit(MetricsSchema, ["position"]);
const AiAnswersSchema = Type.Object({
  totals: AiMetricsSchema,
  daily: Type.Array(
    Type.Composite([Type.Object({ date: Type.String() }), AiMetricsSchema]),
  ),
  pages: Type.Array(
    Type.Composite([Type.Object({ page: Type.String() }), AiMetricsSchema]),
  ),
  /** Totals of the period before, when Google has data for all of it. */
  previous: Type.Optional(AiMetricsSchema),
  /** Why Google returned no AI figures. The rest of the report still stands. */
  error: Type.Optional(Type.String()),
});
export type AiAnswers = Static<typeof AiAnswersSchema>;
export const VisibilityReportSchema = Type.Object({
  provider: Type.String(),
  fetchedAt: Type.String(),
  startDate: Type.String(),
  endDate: Type.String(),
  limitation: Type.String(),
  rows: Type.Array(
    Type.Object({
      label: Type.String(),
      clicks: Type.Number(),
      impressions: Type.Number(),
      ctr: Type.Number(),
      position: Type.Number(),
      date: Type.Optional(Type.String()),
      page: Type.Optional(Type.String()),
      query: Type.Optional(Type.String()),
    }),
  ),
  /** One entry per day in the requested range that has data. */
  daily: Type.Optional(
    Type.Array(Type.Composite([Type.Object({ date: Type.String() }), MetricsSchema])),
  ),
  /** Totals for the same number of days immediately before the range. */
  previous: Type.Optional(MetricsSchema),
  /** Google only: AI Overviews and AI Mode. Absent in reports stored by earlier versions. */
  ai: Type.Optional(AiAnswersSchema),
});
export type VisibilityReport = Static<typeof VisibilityReportSchema>;

type DatedMetrics = Metrics & { date: string };
/** Sum clicks/impressions; CTR and position are impression-weighted. */
export function totals(rows: readonly Metrics[]): Metrics {
  const clicks = rows.reduce((sum, row) => sum + row.clicks, 0);
  const impressions = rows.reduce((sum, row) => sum + row.impressions, 0);
  const weighted = rows.reduce(
    (sum, row) => sum + row.position * row.impressions,
    0,
  );
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : 0,
    position: impressions ? weighted / impressions : 0,
  };
}
/** Query parameters that say where a visit came from, not which page it is. */
const TRACKING =
  /^(utm_.+|gclid|gclsrc|gbraid|wbraid|dclid|fbclid|msclkid|yclid|ttclid|twclid|li_fat_id|igshid|mc_cid|mc_eid|srsltid|_gl|_ga)$/i;
/**
 * Search consoles report one page under several addresses: with and without
 * www, a trailing slash, or tracking tags. Adds those up into one entry per
 * page, labelled by its path and any other query, which can name a page of its
 * own (/product?id=1). A page on another host keeps the host in its
 * label, so a subdomain's home page is not mistaken for the site's own.
 */
export function byPage(
  rows: ReadonlyArray<Omit<Metrics, "position"> & { page?: string; position?: number }>,
  siteUrl: string,
): Array<Metrics & { label: string }> {
  const host = (url: URL) => url.host.replace(/^www\./, "");
  let own = "";
  try {
    own = host(new URL(siteUrl));
  } catch {
    // Without a usable site address every label keeps its host.
  }
  const groups = new Map<string, Metrics[]>();
  for (const row of rows) {
    if (!row.page) continue;
    let label = row.page;
    try {
      const url = new URL(row.page);
      const query = url.search
        .slice(1)
        .split("&")
        .filter((part) => part && !TRACKING.test(part.split("=")[0]!))
        .join("&");
      const path =
        (url.pathname.replace(/\/+$/, "") || "/") + (query ? "?" + query : "");
      label = host(url) === own ? path : host(url) + path;
    } catch {
      // Not an address: shown as reported.
    }
    groups.set(label, [
      ...(groups.get(label) ?? []),
      { ...row, position: row.position ?? 0 },
    ]);
  }
  return [...groups.entries()].map(([label, items]) => ({
    label,
    ...totals(items),
  }));
}
function byDate(rows: readonly DatedMetrics[]): DatedMetrics[] {
  const groups = new Map<string, DatedMetrics[]>();
  for (const row of rows)
    groups.set(row.date, [...(groups.get(row.date) ?? []), row]);
  return [...groups.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, group]) => ({ date, ...totals(group) }));
}
const day = 86400000;
/** First day of the equally long period that ends the day before `startDate`. */
function previousStart(startDate: string, endDate: string): string {
  const span = (Date.parse(endDate) - Date.parse(startDate)) / day + 1;
  return new Date(Date.parse(startDate) - span * day)
    .toISOString()
    .slice(0, 10);
}

async function providerFetch(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(
      "Provider connection failed. Check outbound permission and credentials; no request details are exposed.",
    );
  }
}

/** Never echo provider error bodies or request URLs containing credentials. */
async function checked(response: Response, provider: string) {
  if (!response.ok)
    throw new Error(
      `${provider} request failed (HTTP ${response.status}). Check the credentials, property access, quota and date range under Plugins → SEO, GEO & AIO → Settings.`,
    );
  const text = await response.text();
  if (text.length > 2 * 1024 * 1024)
    throw new Error(`${provider} response exceeds the report size limit.`);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`${provider} returned invalid JSON.`);
  }
}

const SearchRowsSchema = Type.Object({
  rows: Type.Optional(
    Type.Array(
      Type.Object({
        keys: Type.Array(Type.String()),
        clicks: Type.Number(),
        impressions: Type.Number(),
        ctr: Type.Number(),
        position: Type.Optional(Type.Number()),
      }),
    ),
  ),
});
type SearchRow = NonNullable<Static<typeof SearchRowsSchema>["rows"]>[number];

/** One Search Console query. */
async function searchAnalytics(
  property: string,
  token: string,
  body: Record<string, unknown>,
): Promise<SearchRow[]> {
  const response = await providerFetch(
    "https://www.googleapis.com/webmasters/v3/sites/" +
      encodeURIComponent(property) +
      "/searchAnalytics/query",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  return (
    validate(SearchRowsSchema, await checked(response, "Search Console")).rows ??
    []
  );
}
const metricsOf = (row: SearchRow): Metrics => ({
  clicks: row.clicks,
  impressions: row.impressions,
  ctr: row.ctr,
  position: row.position ?? 0,
});
const datedRows = (rows: readonly SearchRow[]): DatedMetrics[] =>
  rows
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.keys[0] ?? ""))
    .map((row) => ({ date: row.keys[0]!, ...metricsOf(row) }));

/** The first day Google has AI answer figures for. */
const AI_SINCE = "2026-05-18";
/**
 * How often pages appear in Google's AI Overviews and AI Mode. Google gives
 * pages and days, never the question that was asked. An empty answer means
 * "too little to report" as often as "none".
 */
async function aiAnswers(
  search: (body: Record<string, unknown>) => Promise<SearchRow[]>,
  startDate: string,
  endDate: string,
): Promise<AiAnswers> {
  const bare = ({ clicks, impressions, ctr }: Metrics) => ({
    clicks,
    impressions,
    ctr,
  });
  const none: AiAnswers = { totals: bare(totals([])), daily: [], pages: [] };
  if (endDate < AI_SINCE) return none;
  const before = previousStart(startDate, endDate);
  try {
    const scope = "generativeAi";
    const [pages, series] = await Promise.all([
      search({ startDate, scope, dimensions: ["page"] }),
      search({ startDate: before, scope, dimensions: ["date"] }),
    ]);
    const days = datedRows(series);
    const daily = days.filter((row) => row.date >= startDate);
    const earlier = days.filter((row) => row.date < startDate);
    return {
      totals: bare(totals(daily)),
      daily: byDate(daily).map(({ date, ...row }) => ({ date, ...bare(row) })),
      pages: pages.map((row) => ({
        page: row.keys[0] ?? "",
        ...bare(metricsOf(row)),
      })),
      ...(earlier.length && before >= AI_SINCE
        ? { previous: bare(totals(earlier)) }
        : {}),
    };
  } catch (error) {
    return {
      ...none,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

export function submitIndexNow(
  api: SettingsApi,
  service: PublicationService,
  manual = false,
) {
  return service.serializeIndexNow(() =>
    submitIndexNowUnlocked(api, service, manual),
  );
}

async function submitIndexNowUnlocked(
  api: SettingsApi,
  service: PublicationService,
  manual = false,
) {
  if (api.cms.settings.get<boolean>("indexNowEnabled") !== true)
    return { enabled: false, submitted: 0, remaining: 0, status: 0 };
  const origin = siteOrigin(api.cms.settings.get("siteUrl") ?? "");
  const key = api.cms.settings.get("indexNowKey") ?? "";
  if (!/^[a-zA-Z0-9-]{8,128}$/.test(key))
    throw new Error(
      "IndexNow key must contain 8–128 letters, digits, or hyphens.",
    );
  const queue = await service.indexNowQueue();
  // One unreadable entry must not block every other queued address.
  const urls = queue.urls.filter((url) => {
    try {
      return new URL(url).origin === origin;
    } catch {
      return false;
    }
  });
  if (!urls.length || (!manual && queue.nextAttempt > Date.now()))
    return { enabled: true, submitted: 0, remaining: urls.length, status: 0 };
  const batch = urls.slice(0, 10000);
  let response: Response;
  try {
    response = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        host: new URL(origin).host,
        key,
        keyLocation: origin + "/" + key + ".txt",
        urlList: batch,
      }),
    });
  } catch {
    await service.saveIndexNowQueue({
      urls,
      attempts: queue.attempts + 1,
      nextAttempt:
        Date.now() +
        Math.min(86400000, 60000 * 2 ** Math.min(queue.attempts, 10)),
    });
    throw new Error(
      "IndexNow could not be reached. Changes remain queued for retry.",
    );
  }
  if (response.status === 200 || response.status === 202) {
    await service.saveIndexNowQueue({
      urls: urls.slice(batch.length),
      attempts: 0,
      nextAttempt: 0,
    });
    return {
      enabled: true,
      submitted: batch.length,
      remaining: urls.length - batch.length,
      status: response.status,
    };
  }
  const retry = response.headers.get("Retry-After");
  const delay =
    retry && /^\d+$/.test(retry)
      ? Number(retry) * 1000
      : retry && !Number.isNaN(Date.parse(retry))
        ? Math.max(60000, Date.parse(retry) - Date.now())
        : Math.min(86400000, 60000 * 2 ** Math.min(queue.attempts, 10));
  await service.saveIndexNowQueue({
    urls,
    attempts: queue.attempts + 1,
    nextAttempt: Date.now() + Math.min(86400000, Math.max(60000, delay)),
  });
  throw new Error(
    `IndexNow rejected the submission (HTTP ${response.status}). URLs remain queued; check key ownership or retry after rate limits.`,
  );
}

function validReportDate(value: string): boolean {
  const parsed = Date.parse(value);
  return (
    !Number.isNaN(parsed) &&
    new Date(parsed).toISOString().slice(0, 10) === value
  );
}

export async function visibilityReport(
  api: SettingsApi,
  request: ReportRequest,
): Promise<Static<typeof VisibilityReportSchema>> {
  const { startDate, endDate, provider } = request;
  if (
    !validReportDate(startDate) ||
    !validReportDate(endDate) ||
    startDate > endDate
  )
    throw new Error("Use a valid start date on or before the end date.");
  const origin = siteOrigin(api.cms.settings.get("siteUrl") ?? "");
  let rows: Static<typeof VisibilityReportSchema>["rows"];
  let dated: DatedMetrics[];
  let ai: AiAnswers | undefined;
  if (provider === "google") {
    let token = api.cms.settings.get("googleAccessToken") ?? "";
    const refreshToken = api.cms.settings.get("googleRefreshToken") ?? "";
    const clientId = api.cms.settings.get("googleClientId") ?? "",
      clientSecret = api.cms.settings.get("googleClientSecret") ?? "";
    // Checked before any network call, so a wrong property costs no quota.
    const property = api.cms.settings.get("googleProperty") || origin + "/";
    if (!(
      property === "sc-domain:" + new URL(origin).hostname ||
      property === origin + "/"
    ))
      throw new Error(
        "Search Console property must match this website origin or its sc-domain property.",
      );
    // An incomplete refresh setup falls back to a working access token.
    if (refreshToken && (!clientId || !clientSecret) && !token)
      throw new Error(
        "Google refresh credentials need both client ID and client secret.",
      );
    if (refreshToken && clientId && clientSecret) {
      const result = validate(
        Type.Object({ access_token: Type.String() }),
        await checked(
          await providerFetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              refresh_token: refreshToken,
              client_id: clientId,
              client_secret: clientSecret,
            }).toString(),
          }),
          "Google OAuth",
        ),
      );
      token = result.access_token;
    }
    if (!token)
      throw new Error(
        "Search Console is not connected yet. Open Plugins → SEO, GEO & AIO → Settings and add a Google access token, or a refresh token with its client ID and secret, then fetch again.",
      );
    const search = (body: Record<string, unknown>) =>
      searchAnalytics(property, token, { endDate, rowLimit: 1000, type: "web", ...body });
    rows = (await search({ startDate, dimensions: ["page", "query"] })).map(
      (row) => ({
        label: row.keys.join(" · "),
        page: row.keys[0],
        query: row.keys[1],
        ...metricsOf(row),
      }),
    );
    // One date-only query covers the range and the period before it, so
    // the dashboard can chart the trend and compare with no extra quota.
    dated = datedRows(
      await search({
        startDate: previousStart(startDate, endDate),
        dimensions: ["date"],
      }),
    );
    ai = await aiAnswers(search, startDate, endDate);
  } else {
    const key = api.cms.settings.get("bingApiKey") ?? "";
    if (!key)
      throw new Error(
        "Bing Webmaster is not connected yet. Open Plugins → SEO, GEO & AIO → Settings, add your Bing Webmaster API key, then fetch again.",
      );
    const url = new URL(
      "https://ssl.bing.com/webmaster/api.svc/json/GetQueryStats",
    );
    url.search = new URLSearchParams({
      siteUrl: origin + "/",
      apikey: key,
    }).toString();
    const result = validate(
      Type.Object({
        d: Type.Array(
          Type.Object({
            Query: Type.String(),
            Clicks: Type.Number(),
            Impressions: Type.Number(),
            AvgImpressionPosition: Type.Number(),
            Date: Type.String(),
          }),
        ),
      }),
      await checked(await providerFetch(url.href), "Bing Webmaster"),
    );
    const parsed = result.d.map((row) => {
      const ms = /^\/Date\((\d+)(?:[+-]\d+)?\)\/$/.exec(row.Date)?.[1];
      const date = new Date(ms ? Number(ms) : row.Date)
        .toISOString()
        .slice(0, 10);
      return {
        label: row.Query,
        query: row.Query,
        clicks: row.Clicks,
        impressions: row.Impressions,
        ctr: row.Impressions ? row.Clicks / row.Impressions : 0,
        position: row.AvgImpressionPosition,
        date,
      };
    });
    const from = previousStart(startDate, endDate);
    dated = parsed.filter((row) => row.date >= from && row.date <= endDate);
    rows = parsed
      .filter((row) => row.date >= startDate && row.date <= endDate)
      .slice(0, 1000);
  }
  const previous = dated.filter((row) => row.date < startDate);
  return {
    provider,
    fetchedAt: new Date().toISOString(),
    startDate,
    endDate,
    rows,
    daily: byDate(dated.filter((row) => row.date >= startDate)),
    ...(previous.length ? { previous: totals(previous) } : {}),
    ...(ai ? { ai } : {}),
    limitation:
      provider === "google"
        ? "Up to 1,000 top page/query rows. Search Console does not return every query. The search figures already include clicks and impressions from Google's AI answers, which are also shown on their own. Other assistants such as ChatGPT are not counted."
        : "Up to 1,000 available query/date rows within the requested range. Bing retention and property access limit coverage; missing data is not a measured zero.",
  };
}
