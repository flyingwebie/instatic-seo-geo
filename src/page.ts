import { Type, type Static } from "@sinclair/typebox";
import { AioReportSchema, auditAio, readRobots, robotsDirectives } from "./aio";
import type { PublishedDocument, PublishedRoute } from "#instatic-sdk";
import {
  normalizePath,
  validate,
  FindingSchema,
  type SiteOptions,
  type PageOptions,
  type Profile,
  type Finding,
} from "./config";
import {
  append,
  attribute,
  compactText,
  contentElements,
  elements,
  escapeHtml,
  markdown,
  meta,
  parsePage,
  remove,
  safeUrl,
  serializePage,
  visibleText,
  isElement,
  type HtmlElement,
} from "./html";

const JsonObjectSchema = Type.Record(Type.String(), Type.Unknown());
type JsonObject = Static<typeof JsonObjectSchema>;
export const GeneratedPageSchema = Type.Object({
  path: Type.String(),
  id: Type.String(),
  revision: Type.String(),
  configuration: Type.String(),
  title: Type.String(),
  description: Type.String(),
  canonical: Type.String(),
  language: Type.String(),
  indexable: Type.Boolean(),
  follow: Type.Boolean(),
  markdown: Type.String(),
  contentHash: Type.String(),
  datePublished: Type.String(),
  dateModified: Type.String(),
  links: Type.Array(Type.String()),
  images: Type.Array(Type.Object({ src: Type.String(), alt: Type.String() })),
  /** Where the page's own social image came from, before generated images. */
  socialImage: Type.Optional(
    Type.Union([
      Type.Literal("authored"),
      Type.Literal("meta"),
      Type.Literal("content"),
      Type.Literal("none"),
    ]),
  ),
  schemas: Type.Array(JsonObjectSchema),
  findings: Type.Array(FindingSchema),
  /**
   * What this page's metadata takes from other pages. A page is only copied
   * into the next generation while this still matches.
   */
  dependencies: Type.Optional(Type.String()),
  aio: Type.Optional(AioReportSchema),
});
export type GeneratedPage = Static<typeof GeneratedPageSchema>;
export type PageContext = {
  path: string;
  title?: string;
  kind?: "page" | "entry";
  tableSlug?: string;
  publishedAt?: string;
  firstPublishedAt?: string;
  language?: string;
};

/** /blog/page/2, /insights/category/x/page/3: later pages of a listing. Page 1 is the listing itself. */
const PAGINATED = /\/page\/(?:[2-9]|[1-9]\d+)$/;
/** Slugs that name the page shown after a form is sent. Kept narrow: these are hidden by default. */
const CONFIRMATION = /\/(thank-you|thankyou|thank_you|thanks)$/;
const DESCRIPTION_MIN = 50;
const DESCRIPTION_MAX = 160;

/**
 * The description used when a page has none of its own: its first real
 * paragraph. Many pages open with a short label above the heading ("About",
 * "Services · Cork"), which says nothing in a search result, so paragraphs
 * that are too short to be a sentence are passed over when a longer one exists.
 */
function leadText(main: HtmlElement): string {
  // A cookie notice, sign-up box or footer inside <main> is long enough to
  // look like a lead paragraph, so text in those containers is never chosen.
  const boilerplate = (node: HtmlElement) => {
    for (
      let parent = node.parentNode;
      parent && parent !== main;
      parent = "parentNode" in parent ? parent.parentNode : null
    )
      if (
        isElement(parent) &&
        ["footer", "aside", "nav", "form", "dialog"].includes(parent.tagName)
      )
        return true;
    return false;
  };
  const paragraphs = contentElements(main, "p")
    .filter((node) => !boilerplate(node))
    .map(compactText)
    .filter(Boolean);
  const lead =
    paragraphs.find((text) => text.length >= 60) ??
    paragraphs[0] ??
    compactText(main);
  if (lead.length <= 155) return lead;
  // Cut at the last sentence that fits, else at a word, never mid-word.
  const head = lead.slice(0, 155);
  const sentence = Math.max(head.lastIndexOf(". "), head.lastIndexOf("? "), head.lastIndexOf("! "));
  if (sentence >= 80) return head.slice(0, sentence + 1);
  const word = head.lastIndexOf(" ");
  // One unbroken run of characters has no clean place to cut.
  if (word < 1) return head;
  return head.slice(0, word).replace(/[\s,;:–—-]+$/, "") + "…";
}

const wordsOf = (value: string) =>
  ` ${value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/**
 * A title without the site name that is added for the browser tab: "What we
 * do | FWS" becomes "What we do". What follows the last " | " always goes.
 * A dash or a dot can be part of the title itself, so what follows one only
 * goes when it is little more than the site's name or its initials.
 */
export function cleanTitle(title: string, names: readonly string[]): string {
  const known = names
    .flatMap((name) => [
      name,
      name
        .split(/\s+/)
        .map((word) => word[0] ?? "")
        .join(""),
    ])
    .map(wordsOf)
    // Two letters or fewer would match ordinary words.
    .filter((name) => name.trim().length > 2);
  const count = (words: string) => words.trim().split(" ").length;
  // "FWS Blog" is a site label; "How FWS grew in a year" is part of a title.
  const branded = (part: string) => {
    const words = wordsOf(part);
    return known.some(
      (name) => words.includes(name) && count(words) <= count(name) + 2,
    );
  };
  const full = title.trim();
  // "Site name | Page": keep the page.
  const lead = /^(.+?)\s+[|·•–—-]\s+(\S.*)$/.exec(full);
  if (lead && known.includes(wordsOf(lead[1]!)) && !branded(lead[2]!))
    return lead[2]!;
  let result = full;
  const pipe = result.lastIndexOf(" | ");
  if (pipe > 0) result = result.slice(0, pipe).trim();
  for (;;) {
    const tail = /^(.*\S)\s+[|·•–—-]\s+(.+?)$/.exec(result);
    if (!tail || !branded(tail[2]!)) break;
    result = tail[1]!;
  }
  return result || full;
}

/** The path of the page a profile points at, when it is on this website. */
/**
 * Whether a phone number can be read in the text, in its international or its
 * local form: "+353 21 123 4567", "+353 (0)21 123 4567" and "021 123 4567" are
 * the same number. The whole number must match, so another area code does not.
 */
function showsPhone(text: string, phone: string): boolean {
  const digits = phone.replace(/\(0\)/, "").replace(/\D/g, "").replace(/^00/, "");
  if (digits.length < 5) return false;
  const gap = "[\\s().\\-/]*";
  const spaced = (value: string) => [...value].join(gap);
  const international = /^\s*(\+|00)/.test(phone);
  // The country code has one to three digits, and nothing marks where it ends.
  const forms = [`(?:(?:\\+|00)${gap})?${spaced(digits)}`];
  for (const length of [1, 2, 3]) {
    const local = digits.slice(length);
    if (!international || local.length < 7) continue;
    forms.push(
      `(?:\\+|00)${gap}${spaced(digits.slice(0, length))}${gap}0${gap}${spaced(local)}`,
      `(?<!(?:\\+|00)\\d{1,3}${gap})0${gap}${spaced(local)}`,
    );
  }
  if (!international)
    forms.push(
      `(?:\\+|00)${gap}\\d{1,3}${gap}0?${gap}${spaced(digits.replace(/^0/, ""))}`,
    );
  return new RegExp(`(?<!\\d)(?:${forms.join("|")})(?!\\d)`).test(text);
}

function profilePath(profile: Profile, origin: string): string | undefined {
  if (!profile.url) return undefined;
  try {
    const url = new URL(profile.url);
    return url.origin === origin ? normalizePath(url.pathname) : undefined;
  } catch {
    return undefined;
  }
}

/** The parents of a path that are published pages, outermost first. */
function parentRoutes(
  path: string,
  routes: readonly PublishedRoute[],
): PublishedRoute[] {
  return path
    .split("/")
    .filter(Boolean)
    .slice(0, -1)
    .map((_, i, segments) => "/" + segments.slice(0, i + 1).join("/"))
    .map((parent) => routes.find((route) => route.path === parent))
    .filter((route) => route !== undefined);
}

/**
 * Everything a page's metadata takes from other published pages: the names of
 * its parents (breadcrumbs) and which of its translations exist.
 */
export function pageDependencies(
  path: string,
  routes: readonly PublishedRoute[],
  options: SiteOptions,
): string {
  const group =
    options.translations?.find((entries) =>
      entries.some((entry) => entry.path === path),
    ) ?? [];
  return JSON.stringify([
    parentRoutes(path, routes).map((route) => [route.path, route.title]),
    group
      .filter((entry) => routes.some((route) => route.path === entry.path))
      .map((entry) => entry.path),
  ]);
}

function optionsFor(options: SiteOptions, path: string): PageOptions {
  return options.pages?.[path] ?? {};
}
export function schemaTypes(node: JsonObject): string[] {
  const value = node["@type"];
  return typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
}
function safeDate(value: string | undefined): string | undefined {
  return value && !Number.isNaN(Date.parse(value))
    ? new Date(value).toISOString()
    : undefined;
}
function jsonForHtml(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
const articleTypes = ["Article", "NewsArticle", "BlogPosting"];

export function enrichPage(
  html: string,
  context: PageContext,
  origin: string,
  siteName: string,
  options: SiteOptions,
  knownRoutes: readonly PublishedRoute[] = [],
): {
  html: string;
  page: Omit<
    GeneratedPage,
    "id" | "revision" | "configuration" | "contentHash"
  >;
} {
  const parsed = parsePage(html);
  const authored = optionsFor(options, context.path);
  const ownUrl = new URL(context.path, origin).href;
  const findings: Finding[] = [];
  const finding = (
    code: string,
    severity: Finding["severity"],
    message: string,
    fix: string,
  ) => findings.push({ code, severity, path: context.path, message, fix });
  const visible = compactText(parsed.main);
  const hasFact = (value: string) =>
    !!value &&
    visible
      .toLowerCase()
      .includes(value.replace(/\s+/g, " ").trim().toLowerCase());
  const existingTitle = compactText(
    elements(parsed.head, "title")[0] ?? parsed.head,
  );
  const title =
    authored.title ??
    (existingTitle ||
      context.title ||
      compactText(contentElements(parsed.main, "h1")[0] ?? parsed.main).slice(
        0,
        80,
      ));
  const description =
    authored.description ??
    meta(parsed.head, "description") ??
    leadText(parsed.main);
  const originalCanonical = elements(parsed.head, "link").find((node) =>
    attribute(node, "rel")?.split(/\s+/).includes("canonical"),
  );
  const canonical =
    safeUrl(
      authored.canonical ??
        (originalCanonical && attribute(originalCanonical, "href")) ??
        ownUrl,
      ownUrl,
    ) ?? ownUrl;
  const robots = readRobots(parsed.head);
  // Page 2 and later of a listing repeat page 1 with other items. They stay
  // crawlable so their links are followed, but out of search results unless
  // the page is explicitly set to be indexed.
  // The same goes for the page shown after a form is sent: nobody should land
  // on "thank you" from a search result.
  const paginated = PAGINATED.test(context.path);
  const confirmation = CONFIRMATION.test(context.path);
  const hiddenByDefault =
    (paginated || confirmation) && authored.index === undefined;
  const index =
    authored.index ??
    (paginated || confirmation
      ? false
      : !robots.some((token) => token === "noindex" || token === "none"));
  const follow =
    authored.follow ??
    !robots.some((token) => token === "nofollow" || token === "none");
  const excluded = (options.excludedPaths ?? []).some(
    (prefix) =>
      context.path === prefix ||
      context.path.startsWith(prefix.replace(/\/$/, "") + "/"),
  );
  const indexable =
    index &&
    canonical === ownUrl &&
    !excluded &&
    (context.kind !== "entry" ||
      (options.collectionTables ?? ["posts"]).includes(
        context.tableSlug ?? "",
      ));
  const language =
    authored.language ??
    attribute(elements(parsed.document, "html")[0]!, "lang") ??
    context.language ??
    "en";
  const links = [
    ...new Set(
      contentElements(parsed.main, "a")
        .map((node) => safeUrl(attribute(node, "href") ?? "", ownUrl))
        .filter((url): url is string => url !== null),
    ),
  ];
  const images = contentElements(parsed.main, "img")
    .map((node) => ({
      src: safeUrl(attribute(node, "src") ?? "", ownUrl) ?? "",
      alt: attribute(node, "alt") ?? "",
    }))
    .filter((image) => image.src);
  // A social image this plugin generated earlier is not the page's own image.
  const metaImage = meta(parsed.head, "og:image");
  const ownMeta =
    metaImage && !isGeneratedImage(metaImage, origin) ? metaImage : undefined;
  const image = authored.image ?? ownMeta ?? images[0]?.src;
  const socialImage = authored.image
    ? "authored"
    : ownMeta
      ? "meta"
      : images[0]?.src
        ? "content"
        : "none";
  const datePublished =
    safeDate(
      authored.datePublished ??
        meta(parsed.head, "article:published_time") ??
        context.firstPublishedAt ??
        context.publishedAt,
    ) ?? "";
  const dateModified =
    safeDate(
      authored.dateModified ??
        meta(parsed.head, "article:modified_time") ??
        context.publishedAt,
    ) ?? datePublished;
  const existing: JsonObject[] = [];
  for (const script of elements(parsed.head, "script").filter(
    (node) => attribute(node, "type") === "application/ld+json",
  )) {
    if (attribute(script, "id") === "seo-geo-jsonld") {
      remove(script);
      continue;
    }
    try {
      const raw = script.childNodes
        .map((node) =>
          node.nodeName === "#text" && "value" in node ? node.value : "",
        )
        .join("");
      const value = validate(
        Type.Union([JsonObjectSchema, Type.Array(JsonObjectSchema)]),
        JSON.parse(raw),
        "existing JSON-LD",
      );
      const nodes = Array.isArray(value)
        ? value
        : Array.isArray(value["@graph"])
          ? validate(Type.Array(JsonObjectSchema), value["@graph"])
          : [value];
      existing.push(...nodes);
      remove(script);
    } catch (error) {
      finding(
        "schema.invalid-json",
        "error",
        error instanceof Error ? error.message : "Invalid existing JSON-LD",
        "Correct the authored JSON-LD; the original block is preserved.",
      );
    }
  }
  const existingId = (type: string, fallback: string) => {
    const id = existing.find((node) => schemaTypes(node).includes(type))?.[
      "@id"
    ];
    return typeof id === "string" ? id : fallback;
  };
  const websiteId = existingId("WebSite", origin + "/#website");
  const pageId = existingId(
    "WebPage",
    existingId("ProfilePage", canonical + "#webpage"),
  );
  const breadcrumbId = existingId("BreadcrumbList", canonical + "#breadcrumbs");
  const profiles = options.profiles ?? [];
  const publisher = profiles.find(
    (profile) => profile.id === options.publisher,
  );
  if (options.publisher && !publisher)
    finding(
      "publisher.missing-profile",
      "error",
      "Configured publisher profile does not exist.",
      "Configure the real publishing person or organization.",
    );
  const articleType =
    authored.articleType ??
    (context.kind === "entry" &&
    (!options.articleTables ||
      options.articleTables.includes(context.tableSlug ?? ""))
      ? "Article"
      : "none");
  const profileId = (profile: Profile) => origin + "/#profile-" + profile.id;
  // The local business on a page is usually the publisher itself. Described
  // twice, search engines see two businesses, so it becomes one entry.
  const ownBusiness =
    publisher?.type === "Organization"
      ? (authored.schemas ?? []).find(
          (schema) =>
            schema.type === "LocalBusiness" &&
            wordsOf(schema.name) === wordsOf(publisher.name) &&
            hasFact(schema.name) &&
            hasFact(schema.address),
        )
      : undefined;
  /**
   * Contact and company details belong on the one page that describes the
   * business, and only as far as a visitor can read them there.
   */
  const businessDetails = (profile: Profile): JsonObject => {
    const page = visibleText(parsed.body).toLowerCase();
    const shown = (value: string) =>
      page.includes(value.replace(/\s+/g, " ").trim().toLowerCase());
    const missing: string[] = [];
    const details: JsonObject = {};
    if (profile.legalName) {
      if (shown(profile.legalName)) details.legalName = profile.legalName;
      else missing.push("legal name");
    }
    if (profile.vatID) {
      if (shown(profile.vatID)) details.vatID = profile.vatID;
      else missing.push("VAT number");
    }
    if (profile.telephone) {
      if (showsPhone(page, profile.telephone))
        details.telephone = profile.telephone;
      else missing.push("telephone");
    }
    const { street, locality, region, postalCode, country } =
      profile.address ?? {};
    const lines = street
      ?.split(/\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    // A region is often left off a printed address, so it alone does not hold
    // back the rest.
    const regionShown = !!region && shown(region);
    // Nobody prints a two-letter country code. It follows the rest of the address.
    const parts = [
      ...(lines ?? []),
      locality,
      postalCode,
      country && !/^[a-z]{2}$/i.test(country) ? country : undefined,
    ].filter((part) => part !== undefined && part !== "");
    if (parts.length || region || country) {
      if ((parts.length || regionShown) && parts.every((part) => shown(part!))) {
        details.address = {
          "@type": "PostalAddress",
          ...(lines?.length ? { streetAddress: lines.join(", ") } : {}),
          ...(locality ? { addressLocality: locality } : {}),
          ...(regionShown ? { addressRegion: region } : {}),
          ...(postalCode ? { postalCode } : {}),
          ...(country ? { addressCountry: country } : {}),
        };
        if (region && !regionShown) missing.push("region");
      } else missing.push("address");
    }
    if (missing.length)
      finding(
        "business.details-not-visible",
        "warning",
        `Business details are configured but not shown on this page: ${missing.join(", ")}.`,
        "Show them on the page (the footer counts) or clear them in Setup → Business & authors. They are left out of the structured data until then.",
      );
    return details;
  };
  const profileNode = (profile: Profile): JsonObject => {
    const employer =
      profile.type === "Person"
        ? profiles.find(
            (item) =>
              item.id === profile.worksFor && item.type === "Organization",
          )
        : undefined;
    const business =
      profile === publisher && ownBusiness?.type === "LocalBusiness"
        ? ownBusiness
        : undefined;
    const image = profile.image ?? business?.image;
    return {
      "@type": business ? ["Organization", "LocalBusiness"] : profile.type,
      "@id": profileId(profile),
      name: profile.name,
      ...(profile.url ? { url: profile.url } : {}),
      ...(profile.sameAs?.length ? { sameAs: profile.sameAs } : {}),
      ...(image ? { image } : {}),
      ...(profile.type === "Organization" && profile.image
        ? { logo: { "@type": "ImageObject", url: profile.image } }
        : {}),
      ...(profile.description ? { description: profile.description } : {}),
      ...(profile.type === "Person" && profile.jobTitle
        ? { jobTitle: profile.jobTitle }
        : {}),
      ...(employer
        ? {
            worksFor: {
              "@type": "Organization",
              "@id": profileId(employer),
              name: employer.name,
            },
          }
        : {}),
      ...(business
        ? {
            address: business.address,
            ...(business.telephone ? { telephone: business.telephone } : {}),
            ...(business.priceRange ? { priceRange: business.priceRange } : {}),
          }
        : {}),
      ...(profile.type === "Organization" &&
      profilePath(profile, origin) === context.path
        ? businessDetails(profile)
        : {}),
    };
  };
  // An article without its own authors has the site's default one.
  const authorIds = authored.authors?.length
    ? authored.authors
    : articleType !== "none" && options.defaultAuthor
      ? [options.defaultAuthor]
      : [];
  const authors = authorIds
    .map((id) => profiles.find((profile) => profile.id === id))
    .filter((profile) => profile !== undefined);
  for (const id of authorIds)
    if (!profiles.some((profile) => profile.id === id))
      finding(
        "author.missing-profile",
        "error",
        `Unknown author profile: ${id}`,
        "Add a real author profile in the site options.",
      );
  const visibleAuthors = authors.filter((author) => hasFact(author.name));
  for (const author of authors.filter((author) => !hasFact(author.name)))
    finding(
      "author.not-visible",
      "warning",
      `${author.name} is configured but absent from visible article content.`,
      "Add the real byline to the published article; author schema is omitted until it is visible.",
    );
  /** The profile this page is about: a team member's page, or the home page. */
  const subject = profiles.find(
    (profile) =>
      profilePath(profile, origin) === context.path &&
      (profile === publisher || hasFact(profile.name)),
  );
  const graph: JsonObject[] = [];
  const consumed = new Set<JsonObject>();
  const add = (node: JsonObject) => {
    const types = schemaTypes(node);
    const id = node["@id"];
    const match = existing.find(
      (entry) =>
        (id && entry["@id"] === id) ||
        types.some(
          (type) =>
            [
              "WebPage",
              "ProfilePage",
              "WebSite",
              "BreadcrumbList",
              "FAQPage",
              ...articleTypes,
            ].includes(type) &&
            schemaTypes(entry).some(
              (item) =>
                item === type ||
                (articleTypes.includes(item) && articleTypes.includes(type)),
            ),
        ),
    );
    if (match) {
      if (!consumed.has(match)) {
        graph.push({ ...node, ...match });
        consumed.add(match);
      }
    } else graph.push(node);
  };
  add({
    "@type": "WebSite",
    "@id": websiteId,
    url: origin + "/",
    name: siteName,
    inLanguage: language,
    ...(publisher
      ? { publisher: { "@id": profileId(publisher) } }
      : {}),
  });
  const siteNames = [siteName, ...(publisher ? [publisher.name] : [])];
  const crumbs = authored.breadcrumbs?.length
    ? authored.breadcrumbs
    : [
        { name: "Home", path: "/" },
        ...parentRoutes(context.path, knownRoutes)
          .map((route) => ({
            path: route.path,
            name: cleanTitle(route.title, siteNames),
          }))
          .filter((crumb) => crumb.name),
        ...(context.path !== "/"
          ? [
              {
                name: cleanTitle(context.title || title, siteNames),
                path: context.path,
              },
            ]
          : []),
      ];
  add({
    "@type": "BreadcrumbList",
    "@id": breadcrumbId,
    itemListElement: crumbs.map((crumb, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: crumb.name,
      item: new URL(crumb.path, origin).href,
    })),
  });
  add({
    "@type":
      subject?.type === "Person" ? ["WebPage", "ProfilePage"] : "WebPage",
    "@id": pageId,
    url: canonical,
    name: title,
    description,
    inLanguage: language,
    isPartOf: { "@id": websiteId },
    breadcrumb: { "@id": breadcrumbId },
    ...(subject
      ? {
          [subject.type === "Person" ? "mainEntity" : "about"]: {
            "@id": profileId(subject),
          },
        }
      : {}),
    ...(image
      ? {
          primaryImageOfPage: {
            "@type": "ImageObject",
            url: safeUrl(image, ownUrl),
          },
        }
      : {}),
  });
  for (const profile of new Set([
    ...visibleAuthors,
    ...(subject ? [subject] : []),
    ...(publisher ? [publisher] : []),
  ]))
    add(profileNode(profile));
  const heading = contentElements(parsed.main, "h1");
  if (articleType !== "none") {
    add({
      "@type": articleType,
      "@id": canonical + "#article",
      mainEntityOfPage: { "@id": pageId },
      // The heading readers see is the article's title; the page title often
      // ends in the site name.
      headline:
        (heading.length === 1 && compactText(heading[0]!)) ||
        cleanTitle(title, siteNames),
      description,
      inLanguage: language,
      ...(datePublished ? { datePublished } : {}),
      ...(dateModified ? { dateModified } : {}),
      ...(image ? { image: [safeUrl(image, ownUrl)] } : {}),
      ...(visibleAuthors.length
        ? {
            author: visibleAuthors.map((author) => ({
              "@id": profileId(author),
            })),
          }
        : {}),
      ...(publisher
        ? { publisher: { "@id": profileId(publisher) } }
        : {}),
    });
    if (
      !visibleAuthors.length &&
      !existing.some((node) =>
        articleTypes.some((type) => schemaTypes(node).includes(type)),
      )
    )
      finding(
        "author.missing",
        "warning",
        "Article has no visible author profile.",
        "Add a real byline and link it to a configured author profile.",
      );
  }
  const faqs = (authored.faqs ?? []).filter((faq) => {
    if (hasFact(faq.question) && hasFact(faq.answer)) return true;
    finding(
      "faq.not-visible",
      "error",
      `FAQ is absent from visible content: ${faq.question}`,
      "Publish the exact question and answer on this page before adding FAQ schema.",
    );
    return false;
  });
  if (faqs.length)
    add({
      "@type": "FAQPage",
      "@id": canonical + "#faq",
      mainEntity: faqs.map((faq) => ({
        "@type": "Question",
        name: faq.question,
        acceptedAnswer: { "@type": "Answer", text: faq.answer },
      })),
    });
  for (const schema of authored.schemas ?? []) {
    if (schema === ownBusiness) continue; // Part of the publisher's entry.
    if (!hasFact(schema.name)) {
      finding(
        "schema.not-visible",
        "error",
        `${schema.type} name is absent from the page.`,
        "Publish the real entity details before enabling its schema.",
      );
      continue;
    }
    let node: JsonObject = {
      "@type": schema.type,
      "@id": canonical + "#" + schema.type.toLowerCase(),
      name: schema.name,
      url: canonical,
    };
    if (schema.type === "Product") {
      node = {
        ...node,
        ...(schema.description ? { description: schema.description } : {}),
        ...(schema.image ? { image: schema.image } : {}),
        ...(schema.sku ? { sku: schema.sku } : {}),
      };
      if (schema.price && schema.currency && hasFact(schema.price))
        node.offers = {
          "@type": "Offer",
          url: canonical,
          price: schema.price,
          priceCurrency: schema.currency,
          ...(schema.availability
            ? { availability: "https://schema.org/" + schema.availability }
            : {}),
        };
      else if (schema.price)
        finding(
          "product.price-not-visible",
          "error",
          "Product price is missing from visible content or has no currency.",
          "Publish the real price and configure its ISO currency.",
        );
    } else if (schema.type === "Event") {
      if (
        !safeDate(schema.startDate) ||
        !hasFact(schema.locationName) ||
        !hasFact(schema.address)
      ) {
        finding(
          "event.invalid-details",
          "error",
          "Event needs a valid start date and visible location/address.",
          "Correct the event date and publish its location.",
        );
        continue;
      }
      node = {
        ...node,
        startDate: schema.startDate,
        ...(schema.endDate ? { endDate: schema.endDate } : {}),
        location: {
          "@type": "Place",
          name: schema.locationName,
          address: schema.address,
        },
        ...(schema.description ? { description: schema.description } : {}),
        ...(schema.image ? { image: schema.image } : {}),
      };
    } else if (schema.type === "LocalBusiness") {
      if (!hasFact(schema.address)) {
        finding(
          "business.address-not-visible",
          "error",
          "Business address is absent from the page.",
          "Publish the real business address.",
        );
        continue;
      }
      node = {
        ...node,
        address: schema.address,
        ...(schema.telephone ? { telephone: schema.telephone } : {}),
        ...(schema.image ? { image: schema.image } : {}),
        ...(schema.priceRange ? { priceRange: schema.priceRange } : {}),
      };
    } else {
      const media = contentElements(parsed.main)
        .filter((node) => ["video", "source", "iframe"].includes(node.tagName))
        .map((node) => safeUrl(attribute(node, "src") ?? "", ownUrl));
      if (
        !safeDate(schema.uploadDate) ||
        ![schema.contentUrl, schema.embedUrl].some(
          (url) => url && media.includes(url),
        )
      ) {
        finding(
          "video.invalid-details",
          "error",
          "Video needs its actual upload date and a content/embed URL present in the page.",
          "Publish the real video and configure its matching URL and upload date.",
        );
        continue;
      }
      node = {
        ...node,
        description: schema.description,
        thumbnailUrl: schema.thumbnailUrl,
        uploadDate: schema.uploadDate,
        ...(schema.contentUrl ? { contentUrl: schema.contentUrl } : {}),
        ...(schema.embedUrl ? { embedUrl: schema.embedUrl } : {}),
        ...(schema.duration ? { duration: schema.duration } : {}),
      };
    }
    add(node);
  }
  for (const node of existing)
    if (
      !consumed.has(node) &&
      !graph.some((entry) => entry["@id"] && entry["@id"] === node["@id"])
    )
      graph.push(node);
  const alternates =
    (options.translations ?? []).find((group) =>
      group.some((entry) => entry.path === context.path),
    ) ?? [];
  for (const alternate of alternates)
    if (
      knownRoutes.length &&
      !knownRoutes.some((route) => route.path === alternate.path)
    )
      finding(
        "hreflang.missing-route",
        "error",
        `Translation route is not published: ${alternate.path}`,
        "Publish the translated page or remove the mapping.",
      );
  const preservedRobots = robotsDirectives(
    parsed.head,
    authored,
    index,
    follow,
  );
  for (const node of elements(parsed.head)) {
    if (
      node.tagName === "title" ||
      (node.tagName === "meta" &&
        [
          "description",
          "robots",
          "twitter:card",
          "twitter:title",
          "twitter:description",
          "twitter:image",
        ].includes(attribute(node, "name")?.toLowerCase() ?? "")) ||
      (node.tagName === "meta" &&
        (attribute(node, "property") ?? "").startsWith("og:")) ||
      (node.tagName === "link" &&
        ["canonical", "alternate"].includes(attribute(node, "rel") ?? "") &&
        (attribute(node, "rel") === "canonical" || attribute(node, "hreflang")))
    )
      remove(node);
  }
  let tags = `<title>${escapeHtml(title)}</title><meta name="description" content="${escapeHtml(description)}"><meta name="robots" content="${escapeHtml(preservedRobots.join(","))}"><link rel="canonical" href="${escapeHtml(canonical)}">`;
  for (const [name, value] of [
    ["og:title", title],
    ["og:description", description],
    ["og:url", canonical],
    ["og:type", articleType === "none" ? "website" : "article"],
    ["og:site_name", siteName],
    ["og:locale", language.replace("-", "_")],
  ])
    tags += `<meta property="${name}" content="${escapeHtml(value)}">`;
  tags += `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}"><meta name="twitter:title" content="${escapeHtml(title)}"><meta name="twitter:description" content="${escapeHtml(description)}">`;
  if (image && safeUrl(image, ownUrl))
    tags += `<meta property="og:image" content="${escapeHtml(safeUrl(image, ownUrl)!)}"><meta name="twitter:image" content="${escapeHtml(safeUrl(image, ownUrl)!)}">`;
  for (const alternate of alternates.filter(
    (entry) =>
      !knownRoutes.length ||
      knownRoutes.some((route) => route.path === entry.path),
  ))
    tags += `<link rel="alternate" hreflang="${escapeHtml(alternate.language)}" href="${escapeHtml(new URL(alternate.path, origin).href)}">`;
  tags += `<script id="seo-geo-jsonld" type="application/ld+json">${jsonForHtml({ "@context": "https://schema.org", "@graph": graph })}</script>`;
  append(parsed.head, tags);
  const htmlElement = elements(parsed.document, "html")[0]!;
  const lang = htmlElement.attrs.find((attr) => attr.name === "lang");
  if (lang) lang.value = language;
  else htmlElement.attrs.push({ name: "lang", value: language });
  const headings = contentElements(parsed.main).filter((node) =>
    /^h[1-6]$/.test(node.tagName),
  );
  if (headings.filter((node) => node.tagName === "h1").length !== 1)
    finding(
      "headings.h1",
      "warning",
      "Page should have one meaningful H1.",
      "Add or consolidate the visible page heading.",
    );
  for (let i = 1; i < headings.length; i++)
    if (
      Number(headings[i]!.tagName[1]) >
      Number(headings[i - 1]!.tagName[1]) + 1
    )
      finding(
        "headings.skipped-level",
        "warning",
        "Heading hierarchy skips a level.",
        "Use consecutive heading levels to express the document structure.",
      );
  if (!title.trim())
    finding(
      "title.missing",
      "error",
      "Page title is empty.",
      "Author a descriptive title in Instatic or page options.",
    );
  if (title.length > 70)
    finding(
      "title.long",
      "info",
      "Title is longer than 70 characters.",
      "Review whether the title can be more concise; this is a heuristic, not a ranking limit.",
    );
  if (!description.trim())
    finding(
      "description.missing",
      "warning",
      "Page description is empty.",
      "Author an accurate page description.",
    );
  else if (indexable && description.trim().length < DESCRIPTION_MIN)
    finding(
      "description.short",
      "warning",
      `Description is only ${description.trim().length} characters: “${description.trim()}”.`,
      "Write one or two sentences that say what the page offers (about 120–155 characters) in Setup → Pages. Search results and AI answers quote this text.",
    );
  else if (indexable && description.length > DESCRIPTION_MAX)
    finding(
      "description.long",
      "info",
      `Description is ${description.length} characters; search results usually cut it near 155.`,
      "Put the most important words first, or shorten it in Setup → Pages.",
    );
  // A page hidden on purpose (automatically, or by choosing "do not index"
  // in Setup) is not a finding. Only report exclusions that may be mistakes:
  // robots markup on the page, a canonical elsewhere or an excluded path.
  if (!indexable && !hiddenByDefault && authored.index !== false)
    finding(
      "indexability.excluded",
      "info",
      "Page is excluded from canonical public exports.",
      "Review robots controls, canonical URL, and excluded paths if exclusion is unintended.",
    );
  if (elements(parsed.main, "instatic-hole").length)
    finding(
      "content.dynamic-hole",
      "warning",
      "Some content depends on the visitor request and is absent from static HTML/Markdown.",
      "Publish important article content as deterministic HTML; private or personalized fragments are never exported.",
    );
  for (const node of contentElements(parsed.main, "img")) {
    if (attribute(node, "alt") === undefined)
      finding(
        "image.alt-missing",
        "warning",
        "Image is missing an alt attribute.",
        "Add meaningful alternative text or an explicit empty alt for decorative images.",
      );
    if (!attribute(node, "width") || !attribute(node, "height"))
      finding(
        "image.dimensions",
        "warning",
        "Image has no explicit dimensions.",
        "Set intrinsic dimensions to reduce layout shifts.",
      );
    if (!attribute(node, "srcset"))
      finding(
        "image.responsive",
        "info",
        "Image has no responsive source set.",
        "Use Instatic media variants and an appropriate sizes attribute.",
      );
  }
  const bytes = new TextEncoder().encode(html).byteLength;
  if (bytes > 250000)
    finding(
      "performance.html-size",
      "warning",
      `HTML is ${bytes} bytes.`,
      "Review excessive markup and deferred content; measure real page performance separately.",
    );
  if (
    elements(parsed.document, "script").filter((node) => attribute(node, "src"))
      .length > 10
  )
    finding(
      "performance.scripts",
      "warning",
      "Page loads more than 10 external scripts.",
      "Audit unnecessary scripts and measure their impact.",
    );
  return {
    html: serializePage(parsed.document),
    page: {
      path: context.path,
      title,
      description,
      canonical,
      language,
      indexable,
      follow,
      markdown: markdown(parsed.main, ownUrl),
      datePublished,
      dateModified,
      links,
      images,
      socialImage,
      schemas: graph,
      findings,
      ...(options.aioEnabled === false
        ? {}
        : {
            aio: auditAio({
              main: parsed.main,
              head: parsed.head,
              origin,
              options,
              page: authored,
              indexable,
              robots: preservedRobots,
              links,
              authorsVisible: visibleAuthors.length > 0,
              datePublished,
              // Once the owner has named the article collections, a page
              // outside them is not asked for a byline, a date or sources.
              article: articleType !== "none" || !options.articleTables,
            }),
          }),
    },
  };
}

/** True for social images this plugin serves at /og/<key>.png on the site. */
export function isGeneratedImage(url: string, origin: string): boolean {
  try {
    const parsed = new URL(url, origin);
    return parsed.origin === origin && /^\/og\/[a-f0-9]{24}\.png$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

export async function fingerprint(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

const FRONT_MATTER = /^---\n[\s\S]*?\n---\n\n/;

export async function generateDocument(
  document: PublishedDocument,
  origin: string,
  options: SiteOptions,
  configuration: string,
  knownRoutes: readonly PublishedRoute[],
  previous?: GeneratedPage,
): Promise<{ page: GeneratedPage; html: string }> {
  let { page } = enrichPage(
    document.html,
    { ...document.route, language: document.language },
    origin,
    document.siteName,
    options,
    knownRoutes,
  );
  const contentHash = await fingerprint({
    markdown: page.markdown,
    title: page.title,
    description: page.description,
    canonical: page.canonical,
    language: page.language,
    indexable: page.indexable,
    follow: page.follow,
    links: page.links,
    images: page.images,
    schemas: page.schemas.map(
      ({ datePublished: _published, dateModified: _modified, ...schema }) =>
        schema,
    ),
    options: options.pages?.[page.path],
    profiles: options.profiles,
    publisher: options.publisher,
    translations: options.translations,
  });
  // The modified date is about the words on the page. Settings, structured
  // data and plugin updates change the hash but are not a new edit.
  if (
    previous &&
    (previous.contentHash === contentHash ||
      (!options.pages?.[page.path]?.dateModified &&
        previous.title === page.title &&
        previous.description === page.description &&
        previous.markdown.replace(FRONT_MATTER, "") === page.markdown))
  )
    page.dateModified = previous.dateModified;
  if (previous && !options.pages?.[page.path]?.datePublished)
    page.datePublished = previous.datePublished;
  const adjusted = enrichPage(
    document.html,
    { ...document.route, language: document.language },
    origin,
    document.siteName,
    {
      ...options,
      pages: {
        ...options.pages,
        [page.path]: {
          ...options.pages?.[page.path],
          ...(page.datePublished ? { datePublished: page.datePublished } : {}),
          ...(page.dateModified ? { dateModified: page.dateModified } : {}),
        },
      },
    },
    knownRoutes,
  );
  page = adjusted.page;
  const html = adjusted.html;
  const metadata = `---\ntitle: ${JSON.stringify(page.title)}\ncanonical: ${JSON.stringify(page.canonical)}\nlanguage: ${JSON.stringify(page.language)}\n${page.dateModified ? `lastModified: ${JSON.stringify(page.dateModified)}\n` : ""}---\n\n`;
  page.markdown = metadata + page.markdown;
  return {
    page: {
      ...page,
      id: document.route.id,
      revision: document.route.revision,
      configuration,
      contentHash,
      dependencies: pageDependencies(page.path, knownRoutes, options),
    },
    html,
  };
}
