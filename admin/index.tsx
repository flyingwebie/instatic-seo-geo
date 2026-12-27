import { useEffect, useRef, useState } from "react";
import { Type, type Static } from "@sinclair/typebox";
import { definePluginAdminApp } from "#instatic-sdk";
import { usePluginRoutes, usePluginSettings } from "@instatic/host-hooks";
import {
  Button,
  Card,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  pushToast,
} from "@instatic/host-ui";
import {
  HistorySchema,
  IndexNowResultSchema,
  PageChoicesSchema,
  ProgressSchema,
  StatusSchema,
  type HistoryPoint,
} from "../src/adminSchemas";
import { Configuration } from "./configuration/Configuration";
import { parseOptions, siteOrigin } from "../src/config";
import {
  VisibilityReportSchema,
  type VisibilityReport,
} from "../src/integrations";
import {
  analyticsActive,
  detectProviders,
  parseAnalytics,
  type AnalyticsOptions,
} from "../src/analyticsConfig";
import { Overview, type TabId } from "./dashboard/Overview";
import { Performance, type Provider } from "./dashboard/Performance";
import { AnalyticsTags } from "./dashboard/AnalyticsTags";
import { Checks } from "./dashboard/Checks";
import { SocialImages } from "./dashboard/SocialImages";
import { parseOgTemplate, resolveTemplate, type OgTemplate } from "../src/og/template";
import { PublishedFiles, Section } from "./dashboard/ui";
import { LifecycleNotice } from "./dashboard/Lifecycle";
import { callRoute } from "./routes";

const CachedReportSchema = Type.Object({
  report: Type.Union([VisibilityReportSchema, Type.Null()]),
});
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Unknown error.";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** How long this page waits for a batch started elsewhere before stepping back. */
const BUSY_POLLS = 40;
/** Thrown inside the generate loop when the user paused during a retry. */
const PAUSED = new Error("paused");
const PAUSED_TEXT =
  "Foreground generation paused. Saved progress can resume; automatic background generation may continue.";

function initialAnalytics(raw: unknown): { value: AnalyticsOptions; error: string } {
  try {
    return { value: parseAnalytics(String(raw ?? "")), error: "" };
  } catch (error) {
    return { value: {}, error: message(error) };
  }
}

export default definePluginAdminApp(function SeoGeo() {
  const routes = usePluginRoutes(),
    settings = usePluginSettings();
  const [tab, setTab] = useState<TabId>("overview");
  const [siteUrl, setSiteUrl] = useState(String(settings.siteUrl ?? ""));
  const [options, setOptions] = useState(String(settings.options ?? "{}"));
  const [llms, setLlms] = useState(settings.llmsEnabled === true);
  // What the server has, as opposed to what the form shows: links to the
  // live files must follow the saved address, not an unsaved edit.
  const [savedSiteUrl, setSavedSiteUrl] = useState(String(settings.siteUrl ?? ""));
  const [savedLlms, setSavedLlms] = useState(settings.llmsEnabled === true);
  const [initial] = useState(() => initialAnalytics(settings.analytics));
  const [analytics, setAnalytics] = useState<AnalyticsOptions>(initial.value);
  const [savedAnalytics, setSavedAnalytics] = useState(JSON.stringify(initial.value));
  const [initialOg] = useState(() => {
    try {
      return { value: parseOgTemplate(String(settings.ogTemplate ?? "")), error: "" };
    } catch (error) {
      return { value: {} as OgTemplate, error: message(error) };
    }
  });
  const [ogTemplate, setOgTemplate] = useState<OgTemplate>(initialOg.value);
  const [savedOg, setSavedOg] = useState(JSON.stringify(initialOg.value));
  const [pageChoices, setPageChoices] = useState<Static<typeof PageChoicesSchema>>([]);
  const [pendingJson, setPendingJson] = useState(false);
  const pause = useRef(false);
  const [generating, setGenerating] = useState(false);
  const [status, setStatus] = useState<Static<typeof StatusSchema>>();
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [busy, setBusy] = useState(false),
    [progress, setProgress] = useState("");
  const [provider, setProvider] = useState<Provider>("google");
  // Kept per provider, so an answer that arrives after switching provider
  // is never shown under the other one.
  const [reportErrors, setReportErrors] = useState<Record<Provider, string>>({
    google: "",
    bing: "",
  });
  const setReportError = (name: Provider, text: string) =>
    setReportErrors((current) => ({ ...current, [name]: text }));
  const [reports, setReports] = useState<Record<Provider, VisibilityReport | null>>({
    google: null,
    bing: null,
  });

  const analyticsDirty = JSON.stringify(analytics) !== savedAnalytics;
  // Unreadable stored tags block saving until the user replaces them, so
  // they are never silently discarded.
  let analyticsError =
    initial.error && !analyticsDirty
      ? `Stored analytics tags could not be read (${initial.error}). Edit or clear the fields in Analytics & tags to replace them.`
      : "";
  try {
    parseAnalytics(JSON.stringify(analytics));
  } catch (error) {
    analyticsError = message(error);
  }
  const ogDirty = JSON.stringify(ogTemplate) !== savedOg;
  let ogError =
    initialOg.error && !ogDirty
      ? `The stored social image design could not be read (${initialOg.error}). Change any setting in Social images to replace it.`
      : "";
  try {
    parseOgTemplate(JSON.stringify(ogTemplate));
  } catch (error) {
    ogError = message(error);
  }
  // Saving only needs valid fields; a blank website address is allowed so
  // designs, tags and options can be saved before the site is set up.
  // Generating needs the address, because every output uses it.
  let blocker = pendingJson
    ? "Apply or discard the advanced JSON draft in Setup before saving."
    : analyticsError || ogError;
  if (!blocker)
    try {
      parseOptions(options);
    } catch (error) {
      blocker = `Check the Setup fields: ${message(error)}`;
    }
  const siteUrlValue = siteUrl.trim();
  if (!blocker && siteUrlValue)
    try {
      siteOrigin(siteUrlValue);
    } catch {
      blocker = "Enter the public website address as https://www.example.com (Setup → Website), or leave it blank for now.";
    }
  const canSave = !blocker;
  const canGenerate = canSave && !!siteUrlValue;
  const saveHint = blocker
    ? blocker
    : !siteUrlValue
      ? "Add your public website address in Setup → Website to generate. You can already save your changes."
      : "";

  const errorToast = (error: unknown) =>
    pushToast({ kind: "error", title: "SEO & GEO operation failed", body: message(error) });
  const refresh = async () => {
    const [nextStatus, nextHistory] = await Promise.all([
      callRoute(routes, "/status", StatusSchema),
      callRoute(routes, "/history", HistorySchema),
    ]);
    setStatus(nextStatus);
    setHistory(nextHistory);
  };
  useEffect(() => {
    let active = true;
    Promise.all([
      callRoute(routes, "/status", StatusSchema),
      callRoute(routes, "/pages", PageChoicesSchema),
      callRoute(routes, "/history", HistorySchema),
    ])
      .then(([value, pages, points]) => {
        if (!active) return;
        setStatus(value);
        setPageChoices(pages);
        setHistory(points);
      })
      .catch((error: unknown) => {
        if (active) errorToast(error);
      });
    // Saved reports are optional; a missing one is not an error.
    Promise.all(
      (["google", "bing"] as const).map((name) =>
        routes
          .json(`/report?provider=${name}`, CachedReportSchema)
          .then((result) => [name, result.report] as const)
          .catch(() => [name, null] as const),
      ),
    ).then((entries) => {
      if (!active) return;
      setReports(Object.fromEntries(entries) as Record<Provider, VisibilityReport | null>);
      const google = entries.find(([name]) => name === "google")?.[1];
      const bing = entries.find(([name]) => name === "bing")?.[1];
      if (!google && bing) setProvider("bing");
    });
    return () => {
      active = false;
      pause.current = true;
    };
    // The host owns the stable route facade for this mounted plugin.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Generation also runs in the background and in other tabs. While work is
  // outstanding and this page is not driving it, keep the status current so
  // the page never claims "not generated" during a run it cannot see.
  const outstanding =
    status?.lifecycle?.state === "generating" || status?.lifecycle?.state === "outdated";
  useEffect(() => {
    if (!outstanding || busy) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      // What this page said about its own last run no longer describes the
      // work now happening elsewhere.
      setProgress("");
      refresh().catch(() => {});
    }, 10000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outstanding, busy]);

  const perform = async (operation: () => Promise<void>) => {
    setBusy(true);
    try {
      await operation();
      await refresh();
    } catch (error) {
      if (error === PAUSED) setProgress(PAUSED_TEXT);
      else errorToast(error);
      // The status explains a failed generation better than the toast.
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
      setGenerating(false);
    }
  };
  const save = async () => {
    if (siteUrlValue) siteOrigin(siteUrlValue);
    const normalized = JSON.stringify(parseOptions(options));
    if (pendingJson)
      throw new Error("Apply or discard the advanced JSON draft before saving.");
    if (analyticsError) throw new Error(analyticsError);
    if (ogError) throw new Error(ogError);
    const analyticsJson = JSON.stringify(analytics);
    const ogJson = JSON.stringify(ogTemplate);
    await callRoute(routes, "/configure", Type.Object({ ok: Type.Boolean() }), {
      method: "POST",
      body: JSON.stringify({
        siteUrl: siteUrlValue,
        options: normalized,
        llmsEnabled: llms,
        analytics: analyticsJson,
        ogTemplate: ogJson,
      }),
    });
    setSavedAnalytics(analyticsJson);
    setSavedOg(ogJson);
    setSavedSiteUrl(siteUrlValue);
    setSavedLlms(llms);
  };
  const generate = () => {
    setGenerating(true);
    return perform(async () => {
      pause.current = false;
      await save();
      let previousCheckpoint = "";
      let stalled = 0;
      let waited = 0;
      let statusAt = Date.now();
      // The server retries a failing step and skips a page or image after
      // three tries, so one failed batch is not the end of the run.
      const batch = async () => {
        for (let failures = 1; ; failures++)
          try {
            return await callRoute(routes, "/generate", ProgressSchema, {
              method: "POST",
              // Tells the server this page understands waiting results.
              body: '{"client":2}',
            });
          } catch (error) {
            if (pause.current) throw PAUSED;
            if (failures > 4) throw error;
            setProgress(`A step failed and is being retried (${failures} of 4): ${message(error)}`);
            await wait(1000);
          }
      };
      let result = await batch();
      while (!result.done) {
        const checkpoint = `${result.phase}:${result.offset}:${result.refreshed ?? 0}:${result.images ?? 0}`;
        if (result.busy || result.deferred) {
          // The background job or another tab is doing this step: follow its
          // progress instead of failing, and step back if it takes long.
          if (++waited > BUSY_POLLS) {
            setProgress(
              "Generation is running in the background and continues on its own. This page shows its progress.",
            );
            return;
          }
          setProgress(
            result.deferred
              ? `Social images are being created in the background: ${result.images ?? 0} of ${result.imageTotal ?? 0}.`
              : `Generation is already running in the background: ${result.offset} of ${result.total} pages read, ${result.refreshed ?? 0} refreshed.`,
          );
          await wait(1500);
          if (pause.current) {
            setProgress(PAUSED_TEXT);
            return;
          }
          result = await batch();
          continue;
        } else {
          waited = 0;
          // A step that fails is retried, and skipped after three tries, so a
          // few repeats are normal. Many repeats mean nothing can advance.
          stalled = checkpoint === previousCheckpoint ? stalled + 1 : 0;
          if (stalled > 6)
            throw new Error(
              "Generation is not advancing. The status at the top of this page shows the step that fails and what to do next.",
            );
        }
        previousCheckpoint = checkpoint;
        // Keep the banner and the checklist in step with a long run, not
        // only the progress line this loop writes.
        if (Date.now() - statusAt > 8000) {
          statusAt = Date.now();
          refresh().catch(() => {});
        }
        setProgress(
          result.phase === "html"
            ? `Refreshing public pages: ${result.refreshed ?? 0} of ${result.total}.`
            : result.phase === "images"
              ? `Creating social images: ${result.images ?? 0} of ${result.imageTotal ?? 0}.`
              : `Generating discovery content: ${result.offset} of ${result.total} pages.`,
        );
        if (pause.current) {
          setProgress(PAUSED_TEXT);
          return;
        }
        result = await batch();
      }
      setProgress(`Generation completed: ${result.total} published routes.`);
      pushToast({ kind: "success", title: "Published content generated" });
    });
  };
  const download = () =>
    perform(async () => {
      const response = await routes.fetch("/download");
      if (!response.ok)
        throw new Error("Content download failed. Generate the current website and retry.");
      if (!response.headers.get("Content-Type")?.startsWith("application/zip"))
        throw new Error("Unexpected download format.");
      const blob = await response.blob(),
        url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "seo-geo-content.zip";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    });

  const actions = (
    <Stack gap={8}>
      <Stack direction="row" gap={8} wrap>
        <Button variant="primary" disabled={busy || !canGenerate} onClick={generate}>
          Save &amp; generate
        </Button>
        <Button
          variant="secondary"
          disabled={busy || !canSave}
          onClick={() =>
            perform(async () => {
              await save();
              pushToast({
                kind: "success",
                title: "Settings saved",
                body: "Generate to update discovery exports and published pages.",
              });
            })
          }
        >
          Save settings
        </Button>
        {generating && busy && (
          <Button
            variant="secondary"
            onClick={() => {
              pause.current = true;
            }}
          >
            Pause foreground generation
          </Button>
        )}
        <Button variant="secondary" disabled={busy || !status?.generated} onClick={download}>
          Download content ZIP
        </Button>
      </Stack>
      {saveHint && !busy && <Text variant="muted">{saveHint}</Text>}
      <Text variant="muted">
        {progress ||
          `${status?.generated ?? 0} of ${status?.total ?? 0} published routes generated · ${status?.indexable ?? 0} indexable`}
      </Text>
    </Stack>
  );
  const findingCount =
    status?.findings.filter((f) => f.severity !== "info").length ?? 0;
  const report = reports[provider] ?? reports.google ?? reports.bing;

  return (
    <Stack gap={16}>
      <Text variant="muted">
        Unofficial beta · Improves technical discoverability. Search providers decide indexing,
        rankings and citations.
      </Text>
      <LifecycleNotice
        lifecycle={status?.lifecycle}
        working={busy}
        canGenerate={canGenerate}
        blocked={saveHint}
        onGenerate={generate}
        onOpenSetup={() => setTab("setup")}
        onOpenChecks={() => setTab("checks")}
      />
      <Tabs value={tab} onChange={setTab}>
        <TabList ariaLabel="SEO, GEO & AIO sections">
          <Tab value="overview">Overview</Tab>
          <Tab value="performance">Performance</Tab>
          <Tab value="analytics">Analytics &amp; tags{analyticsDirty ? " •" : ""}</Tab>
          <Tab value="social">Social images{ogDirty ? " •" : ""}</Tab>
          <Tab value="setup">Setup</Tab>
          <Tab value="checks">Checks{findingCount ? ` (${findingCount})` : ""}</Tab>
        </TabList>
        <div style={{ height: 16 }} />
        <TabPanel value="overview">
          <Overview
            status={status}
            history={history}
            report={report}
            siteConfigured={!!status?.configured}
            analyticsProviders={detectProviders(JSON.parse(savedAnalytics) as AnalyticsOptions)}
            analyticsActive={analyticsActive(JSON.parse(savedAnalytics) as AnalyticsOptions)}
            socialImagesOn={resolveTemplate(JSON.parse(savedOg) as OgTemplate).enabled}
            siteUrl={savedSiteUrl}
            llms={savedLlms}
            busy={busy || !canGenerate}
            progress={progress || (busy ? "" : saveHint)}
            onNavigate={setTab}
            onGenerate={generate}
          />
        </TabPanel>
        <TabPanel value="performance">
          <Performance
            siteUrl={savedSiteUrl}
            provider={provider}
            onProvider={setProvider}
            report={reports[provider]}
            busy={busy}
            error={reportErrors[provider]}
            onFetch={async (request) => {
              // A missing connection is something to set up, not a failure:
              // it is explained next to the button instead of in a toast.
              setReportError(request.provider, "");
              setBusy(true);
              try {
                const next = await callRoute(routes, "/report", VisibilityReportSchema, {
                  method: "POST",
                  body: JSON.stringify(request),
                });
                setReports((current) => ({ ...current, [request.provider]: next }));
              } catch (error) {
                setReportError(request.provider, message(error));
              } finally {
                setBusy(false);
              }
            }}
            onIndexNow={() =>
              perform(async () => {
                const result = await callRoute(routes, "/indexnow", IndexNowResultSchema, {
                  method: "POST",
                  body: "{}",
                });
                pushToast({
                  kind: "info",
                  title: result.enabled
                    ? `IndexNow: ${result.submitted} submitted, ${result.remaining} queued`
                    : "Enable IndexNow in plugin settings first",
                });
              })
            }
          />
        </TabPanel>
        <TabPanel value="analytics" keepMounted>
          <AnalyticsTags
            value={analytics}
            onChange={setAnalytics}
            error={analyticsError}
            disabled={busy}
            dirty={analyticsDirty}
            actions={actions}
          />
        </TabPanel>
        <TabPanel value="social" keepMounted>
          <SocialImages
            value={ogTemplate}
            onChange={setOgTemplate}
            status={status}
            error={ogError}
            disabled={busy}
            dirty={ogDirty}
            actions={actions}
          />
        </TabPanel>
        <TabPanel value="setup" keepMounted>
          <Stack gap={16}>
            <Card>
              <Configuration
                raw={options}
                onChange={setOptions}
                onPendingChange={setPendingJson}
                siteUrl={siteUrl}
                onSiteUrlChange={setSiteUrl}
                llms={llms}
                onLlmsChange={setLlms}
                pages={pageChoices}
                disabled={busy}
              />
            </Card>
            <Section title="Save and publish">
              {actions}
              <PublishedFiles
                siteUrl={savedSiteUrl}
                serving={status?.lifecycle?.serving === "exports"}
                llms={savedLlms}
              />
            </Section>
          </Stack>
        </TabPanel>
        <TabPanel value="checks">
          <Checks status={status} />
        </TabPanel>
      </Tabs>
    </Stack>
  );
});
