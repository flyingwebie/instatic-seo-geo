# Configuration guide

This is an **unofficial beta plugin**. Before uploading, deploy a compatible Instatic server and admin build containing the publication SDK from [host PR #8](https://github.com/flyingwebie/Instatic/pull/8) and the PostgreSQL storage fix from [host PR #12](https://github.com/flyingwebie/Instatic/pull/12), both merged into host `main`. The [installation requirements and manifest-error recovery steps](../README.md#update-instatic-before-uploading) explain how to update an existing deployment. An older running host rejects `cms.routes.site` and `cms.publication.read` with `Invalid plugin manifest: Expected union value`.

Install the ZIP on that host, then open **SEO, GEO & AIO**. Everyday setup uses labelled fields, switches and example placeholders; no JSON is required. Set the public website origin and click **Save & generate** as described below.

## Guided setup

1. **Website:** enter the public website origin, for example `https://www.example.com`. Use the domain serving public pages, even if administration runs on another subdomain. Select optional `llms.txt` and add public collection table slugs one per line. Blank collections use `posts`.
2. **Pages:** select a published page or add a site-relative path such as `/services/web-design`. Enable **Custom page metadata** only to override published values. Blank optional fields preserve published metadata. Choose indexing, following and snippet preferences separately.
3. **Business & authors:** add real people or organisations with names, profile URLs, logos/portraits, official social links and a short description. Select the website publisher, and the **default article author** used by every article that has no author of its own. Select other visible article authors in **Pages**; profile IDs are managed automatically. See [Business and author details](#business-and-author-details).
4. **Pages → structured data:** choose Article/BlogPosting/NewsArticle as appropriate. Enable FAQs and copy their visible questions/answers. Automatic breadcrumbs work by default; custom breadcrumbs and Product/Event/LocalBusiness/VideoObject have guided fields. Required facts must appear on the page. [Google retired FAQ rich results in May 2026](https://developers.google.com/search/updates#may-2026); FAQ schema remains a semantic description of visible content.
5. **Redirects:** enable the section and add old/new paths with a permanent 301 or 308 response. The destination must be published and eligible.
6. **Languages:** group the published versions of the same content. Enter paths and language tags, such as `/services` + `en-IE`, and `/fr/services` + `fr`. Set matching page languages in **Pages**.
7. **Crawlers:** choose search, training and user-requested retrieval access independently. Training is disabled by default. Excluded paths remove discovery exports; they do not make HTML private or automatically add `noindex`. For search removal, set the page's indexing preference deliberately.
8. **AIO:** enable local publication checks. In **Pages**, optionally enter the primary question/topic and copy a preferred answer paragraph already published in the CMS.
9. Click **Save settings** to store configuration, or **Save & generate** to update discovery outputs and published HTML. The foreground pause button stops further browser batches after the current request. Automatic background processing may continue. Progress distinguishes document generation from HTML refresh, and unchanged configurations resume saved work.

Missing required values or malformed URLs/paths/dates are shown before saving. The advanced JSON view has explicit **Apply JSON changes** and **Discard JSON draft** buttons; an unapplied draft blocks saving. If existing JSON is invalid, it is preserved for correction instead of being replaced with defaults.

Provider credentials are optional and remain in the host's plugin Settings panel. Basic discovery generation needs none of them.

## AIO checks and snippet controls

AIO means AI Overview optimisation here. [Google's documentation](https://developers.google.com/search/docs/appearance/ai-features) states that existing SEO best practices apply to AI Overviews/AI Mode, with no special Schema.org type or extra AI text file required. Supporting links must be indexed and eligible for snippets; the plugin cannot verify actual indexing or guarantee an AI citation.

The per-page review checks local canonical/indexing/crawler/snippet controls, a readable answer paragraph, topic headings, external source links, and visible configured authors with publication dates. The default answer candidate length of 40–600 characters is an editorial heuristic, not a search engine requirement. External links do not prove source quality. Missing bylines or sources may be reasonable for some page types; review the advice in context.

`aioEnabled` defaults to enabled. Per-page `aioQuestion` and `aioAnswer` are editorial briefs only: they never add text or AI-specific schema. A preferred answer must occur in a snippet-accessible visible paragraph; hidden content, request-dependent holes and `data-nosnippet` passages are excluded from answer candidates.

Per-page `snippetAllowed` can explicitly set/remove generic `nosnippet`; allowing snippets also removes an inherited generic `max-snippet` limit unless you supply a new `maxSnippet`. `maxSnippet` accepts a whole number: `-1` means unlimited, `0` disables text snippets, and positive values cap length. Omit these fields to preserve authored controls. Existing crawler-specific metadata, `data-nosnippet`, preview, archive and expiration directives remain intact. Local checks inspect published HTML and this plugin’s crawler preferences; they do not verify deployment-level HTTP headers or actual crawler access. A blocked snippet check does not automatically remove an otherwise indexable canonical page from the sitemap.

After upgrading from a prior plugin generation format, generate again to refresh reports and exports. AIO reports appear only for the current completed generation. Search Console's Web totals include AI feature traffic; the **Google AI answers** section shows Google's own share of it separately. Neither is a universal AI citation count.

## Advanced configuration reference

Published pages are included automatically. Collection entries default to the public `posts` table; explicitly opt other public tables into `collectionTables`. Entries of every public collection are treated as articles (Article structured data, plus the byline, date and source checks) unless `articleTables` names the collections that really are articles; list only your blog or news tables there so project pages and team profiles are not checked as articles. Once `articleTables` is set, the AIO review also treats the byline, date and source checks as optional for every page outside those collections. Templates, layout/component definitions, drafts, preview branches, hidden content, and visitor-specific holes are never content exports. Important content in dynamic fragments produces a diagnostic.

The optional advanced JSON editor supports this example (use your real names, URLs, content, and dates):

```json
{
  "aioEnabled": true,
  "collectionTables": ["posts", "guides", "projects"],
  "articleTables": ["posts", "guides"],
  "searchAllowed": true,
  "trainingAllowed": false,
  "userRetrievalAllowed": true,
  "excludedPaths": ["/thank-you"],
  "publisher": "publisher",
  "profiles": [
    {
      "id": "publisher",
      "type": "Organization",
      "name": "Example Publishing",
      "url": "https://example.com"
    },
    {
      "id": "author",
      "type": "Person",
      "name": "Jane Example",
      "url": "https://example.com/authors/jane"
    }
  ],
  "pages": {
    "/posts/example": {
      "title": "A useful article title",
      "aioQuestion": "What does this do?",
      "aioAnswer": "It describes the visible published content.",
      "snippetAllowed": true,
      "maxSnippet": -1,
      "description": "An accurate description of the published article.",
      "articleType": "BlogPosting",
      "authors": ["author"],
      "image": "https://example.com/uploads/article.jpg",
      "faqs": [
        {
          "question": "What does this do?",
          "answer": "It describes the visible published content."
        }
      ],
      "breadcrumbs": [
        { "name": "Home", "path": "/" },
        { "name": "Example article", "path": "/posts/example" }
      ]
    },
    "/fr/exemple": { "language": "fr" }
  },
  "translations": [
    [
      { "path": "/posts/example", "language": "en" },
      { "path": "/fr/exemple", "language": "fr" }
    ]
  ],
  "redirects": [
    { "from": "/old-article", "to": "/posts/example", "status": 301 }
  ]
}
```

Omit a page field to preserve the corresponding authored HTML metadata. Explicit plugin overrides win; existing title/description/canonical/robots follow; published title and visible-content descriptions supply the fallback. The fallback description is the page's first real paragraph (a short label above the heading is passed over), cut at a sentence or word near 155 characters; Checks flags a description under 50 characters, because a label such as "About" says nothing in a search result. Later pages of a listing (`/blog/page/2` and up) are `noindex, follow` and left out of the sitemap automatically; set `index: true` for one to index it anyway. The page shown after a form is sent (a final path segment of `thank-you`, `thankyou`, `thank_you` or `thanks`) is hidden the same way. For any other page, `"index": false` hides it. `index` and `follow` accept booleans. Excluded/noindex pages remain crawlable so search crawlers can read their noindex directive; CSS, JavaScript, and uploaded public media remain crawlable. Only self-canonical, indexable, allowed pages enter public Markdown, sitemaps, llms.txt, and ZIP exports. Cross-domain canonicals are retained as authored metadata and excluded from discovery.

Dates use actual ISO publication/modification dates. The host provides first/current publication times; unchanged normalized content retains its prior modification date. Do not set dates to the current time merely to suggest freshness. Author schema needs a real configured profile and visible byline, whether the author comes from the page or from `defaultAuthor`. An article's `headline` is its visible main heading; without one it is the page title without the site name. Automatic breadcrumbs drop the same ending. A title, breadcrumb or headline you set yourself is used as written. FAQ questions and answers must appear in visible content. Existing valid JSON-LD is reconciled with generated primary entities; authored facts win. Invalid authored JSON-LD stays in the HTML and produces an error finding.

Translation groups are shared by every member, so valid HTML/sitemap links are reciprocal and self-inclusive. Each path belongs to one group, language tags are distinct, and every member must be published, indexable, self-canonical, and have the matching page language. Invalid groups produce diagnostics and do not emit alternate links. `x-default` is supported.

Redirects accept site-relative paths and 301/308 status. Stable published IDs also generate redirects on route renames. Chains resolve to a currently eligible destination; a cycle between saved redirects fails generation, automatic redirects caught in a cycle are left out and reported, external targets are rejected, and published source pages win over redirects. Retracted targets stop redirecting immediately. Existing published pages/assets always win over plugin discovery files; route collisions appear in diagnostics.

## Business and author details

Each profile accepts these optional fields. Leave out anything you do not want published.

| Field                                          | For           | Where it appears                                                                |
| ---------------------------------------------- | ------------- | ------------------------------------------------------------------------------- |
| `url`, `image`, `sameAs`, `description`        | Both          | Wherever the profile is used. An organisation's `image` is also its logo.       |
| `jobTitle`, `worksFor` (an organisation's `id`) | Person        | Wherever the person is used                                                     |
| `legalName`, `vatID`, `telephone`, `address`   | Organisation  | Only on the business's own page (its `url`), and only when visible on that page |

`address` takes `street`, `locality`, `region`, `postalCode` and a two-letter `country` code such as `IE`. Checks reports `business.details-not-visible` when a company detail is set but can't be read on the business's own page; the footer counts as visible.

`defaultAuthor` holds a profile `id`. It applies to every article whose `authors` list is missing or empty.

```json
{
  "publisher": "publisher",
  "defaultAuthor": "author",
  "profiles": [
    {
      "id": "publisher",
      "type": "Organization",
      "name": "Example Publishing",
      "url": "https://example.com",
      "description": "Independent publisher of practical guides.",
      "address": { "locality": "Cork", "country": "IE" }
    },
    {
      "id": "author",
      "type": "Person",
      "name": "Jane Example",
      "url": "https://example.com/team/jane",
      "jobTitle": "Editor",
      "worksFor": "publisher"
    }
  ]
}
```

When a profile's `url` is a published page of this website, a person's page is marked as their profile page. A `LocalBusiness` in a page's `schemas` with the publisher's name is merged with the publisher, so the site describes one business.

## Specialized Schema.org

Add `schemas` to a page's options. Supported typed objects:

| `type`          | Required real fields                                | Optional fields                                                                                                                      |
| --------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `Product`       | `name`                                              | `description`, `image`, `sku`, `price` (decimal string), `currency` (ISO code), `availability` (`InStock`, `OutOfStock`, `PreOrder`) |
| `Event`         | `name`, `startDate`, `locationName`, `address`      | `endDate`, `description`, `image`                                                                                                    |
| `LocalBusiness` | `name`, `address`                                   | `telephone`, `image`, `priceRange`                                                                                                   |
| `VideoObject`   | `name`, `description`, `thumbnailUrl`, `uploadDate` | `contentUrl`, `embedUrl`, ISO `duration`                                                                                             |

Entity names, business/event locations, and offered prices must be visible on the page. Videos need a configured content/embed URL matching a real video/source/iframe in the published page. Date and URL fields are validated. The plugin never invents reviews, ratings, authors, event dates, business details, or prices. Supplying semantic Schema.org does not guarantee a provider's rich-result eligibility.

## IndexNow and webmaster reports

Step-by-step instructions for every key and token are in [Getting the integration keys](integrations.md).

Configure integrations in the host's plugin **Settings** panel. They remain optional.

- **IndexNow:** enable submission and set an 8–128-character ownership key containing letters, digits, or hyphens. The plugin serves `/<key>.txt`. Completed generations queue added/changed/removed canonical URLs. A one-minute job submits batches of at most 10,000, retains rejected changes, and honors retry delays. The admin button retries explicitly. HTTP 200/202 means receipt/validation, not indexing.
- **Google Search Console:** use a `webmasters.readonly` access token, or a client ID/client secret/refresh token. Set the URL-origin property (`https://example.com/`) or matching `sc-domain:example.com`. Fetch reports for a date range in the admin app. The report shows up to 1,000 top page/query rows, and a separate **Google AI answers** section with times shown, clicks and click-through rate in AI Overviews and AI Mode.
- **Bing Webmaster:** provide your API key for the verified website origin. Reports show up to 1,000 available query/date rows within the requested range. Provider retention limits still apply.

Google access tokens, client secrets, refresh tokens, and Bing keys use Instatic's encrypted secret settings. They are read only by the server sandbox. Browser settings show masks, and report/error responses exclude credentials. The IndexNow ownership key is deliberately public. Outbound access is confined to `api.indexnow.org`, `www.googleapis.com`, `oauth2.googleapis.com`, and `ssl.bing.com`.

These reports measure search activity on Google and Bing. The Google AI answers figures start on 18 May 2026, have no position or queries, and leave out other assistants such as ChatGPT, Claude, Perplexity and the Gemini app. Citations there need separately observed evidence; the plugin does not fabricate a universal AI citation metric. Robots preferences are voluntary and do not replace authentication. Search, training, and user retrieval settings produce separate provider groups; some user-triggered agents may not honor robots restrictions. llms.txt is optional interoperability, with no promised search benefit.

## Outputs and processing budgets

`/sitemap.xml` contains canonical HTML URLs; it becomes an index when URL sets exceed 50,000 entries or 50 MiB uncompressed UTF-8. Partitions live at `/sitemaps/1.xml`, etc. The homepage Markdown is `/markdown/index.md`; nested routes use `/markdown/<route>/index.md`. Eligible HTML advertises its generated Markdown through a `rel="alternate" type="text/markdown"` link. Markdown carries `noindex` and a canonical Link header. Discovery responses use `no-store` so retraction is checked on every request.

**Download content ZIP** creates `seo-geo-content.zip` with Markdown, sitemap XML, and `export-manifest.json` mapping each file to its canonical HTML URL and content hash. This differs from `seo-geo.plugin.zip`, which installs the executable plugin.

Generation is resumable and staged in plugin-owned storage, in four steps: reading published pages (up to 3 at a time), rendering social images (one at a time, with a time budget per request), refreshing published HTML (up to 3 pages at a time, one at a time after a failure), and committing. The current pointer is committed only after the complete stage is validated and published HTML refreshed. A page or image that fails the same step three times in a row is left out of that run and reported in Checks; refreshing HTML and the commit itself are never skipped. Failed or interrupted batches retain the previous generation, and it keeps answering whatever settings are saved meanwhile. A page that is deleted or moved drops out at once. A page you exclude drops out when the next generation completes. Only a site that has never been generated answers `503` with an `X-Seo-Geo-Reason: not-generated` header. Pages published unchanged since the last generation, under the same settings, are copied instead of rendered again. Schedules resume automatically after restarts, but a schedule that fails five times in a row is paused by the host itself and needs a person to resume it from **Admin → Plugins → SEO, GEO & AIO → Schedules**. Old stages are cleaned incrementally. See [the state machines](state-machines.md) for the exact rules.

The processing limits are **1 MiB input HTML per processed page**, **24 MiB serialized generated documents per stage**, and **16 MiB uncompressed content per ZIP**. They protect the host's 64 MiB QuickJS heap and five-second ordinary-call budget. Individual Markdown and partitioned sitemaps remain available when a content ZIP is too large. Limit collection allowlists for larger sites. Processing above these bounds, provider credential provisioning, and real-world ranking outcomes are not certified by this alpha.
