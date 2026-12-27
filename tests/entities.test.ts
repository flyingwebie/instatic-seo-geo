import { describe, expect, test } from "bun:test";
import { cleanTitle, enrichPage, generateDocument, schemaTypes } from "../src/page";
import { parseOptions } from "../src/config";
import { patchAddress, removeProfile } from "../admin/configuration/model";
import { document, origin, route } from "./fixtures";

const names = ["Flying Web Solutions"];

describe("Titles without the site name", () => {
  const cases: Array<[string, string]> = [
    ["AI adoption in Ireland: a practical plan | FWS Blog", "AI adoption in Ireland: a practical plan"],
    ["Blog | Flying Web Solutions", "Blog"],
    ["Contact us | Book a free call", "Contact us"],
    ["Book a call · Flying Web Solutions", "Book a call"],
    ["Our work - FWS", "Our work"],
    ["Insights | FWS Blog | Flying Web Solutions", "Insights"],
    ["Flying Web Solutions | Websites and automation", "Websites and automation"],
    // The dash or dot belongs to the title.
    ["Websites - what they cost", "Websites - what they cost"],
    ["Case study – How Flying Web Solutions cut the paperwork", "Case study – How Flying Web Solutions cut the paperwork"],
    ["Flying Web Solutions: Websites, Software & Automation", "Flying Web Solutions: Websites, Software & Automation"],
    // Nothing is left without the site name, so it stays.
    ["Flying Web Solutions", "Flying Web Solutions"],
    ["| Flying Web Solutions", "| Flying Web Solutions"],
    ["", ""],
  ];
  for (const [title, expected] of cases)
    test(`“${title}” becomes “${expected}”`, () =>
      expect(cleanTitle(title, names)).toBe(expected));
  test("an unknown site name only affects what follows a bar", () => {
    expect(cleanTitle("Services | Example", [""])).toBe("Services");
    expect(cleanTitle("Services - Example", [""])).toBe("Services - Example");
  });
  test("initials of two letters are not treated as a name", () =>
    expect(cleanTitle("Health - AI at work", ["Acme Inc"])).toBe("Health - AI at work"));
});

const html = (body: string, title: string, footer = "") =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body><main>${body}</main><footer>${footer}</footer></body></html>`;
const profiles = [
  {
    id: "fws",
    type: "Organization",
    name: "Flying Web Solutions",
    url: origin + "/",
    image: origin + "/uploads/logo.svg",
    sameAs: ["https://www.linkedin.com/company/flying-web-solutions/"],
    description: "A web and software studio.",
    vatID: "IE1020644DA",
    telephone: "+353 21 123 4567",
    address: { locality: "Cork", country: "IE" },
  },
  {
    id: "davide",
    type: "Person",
    name: "Davide Del Gatto",
    url: origin + "/team/davide",
    jobTitle: "Founder",
    worksFor: "fws",
  },
];
const options = (extra: object = {}) =>
  parseOptions(
    JSON.stringify({
      profiles,
      publisher: "fws",
      collectionTables: ["insights"],
      articleTables: ["insights"],
      ...extra,
    }),
  );
const render = (
  path: string,
  page: string,
  settings = options(),
  context: Partial<Parameters<typeof enrichPage>[1]> = {},
  routes: Parameters<typeof enrichPage>[5] = [],
) =>
  enrichPage(page, { path, kind: "page", ...context }, origin, "Flying Web Solutions", settings, routes)
    .page;
const node = (page: ReturnType<typeof render>, type: string) =>
  page.schemas.find((entry) => schemaTypes(entry).includes(type));
const codes = (page: ReturnType<typeof render>) => page.findings.map((finding) => finding.code);

describe("Articles", () => {
  const article = (byline: string, settings = options({ defaultAuthor: "davide" })) =>
    render(
      "/insights/mcp",
      html(`<h1>MCP for business: what it changes</h1><p>${byline}</p>`, "MCP: What It Changes | FWS Blog"),
      settings,
      { kind: "entry", tableSlug: "insights" },
      [
        route("/insights", { title: "Blog | Flying Web Solutions" }),
        route("/insights/mcp", { title: "MCP: What It Changes | FWS Blog" }),
      ],
    );
  test("the headline is the heading readers see, and breadcrumbs leave out the site name", () => {
    const page = article("By Davide Del Gatto");
    expect(node(page, "Article")?.headline).toBe("MCP for business: what it changes");
    expect(
      (node(page, "BreadcrumbList")?.itemListElement as Array<{ name: string }>).map((item) => item.name),
    ).toEqual(["Home", "Blog", "MCP: What It Changes"]);
    // The title search engines show is the owner's and stays as written.
    expect(page.title).toBe("MCP: What It Changes | FWS Blog");
  });
  test("the default author is used once the byline is on the page, with their role and employer", () => {
    const page = article("By Davide Del Gatto");
    expect(node(page, "Article")?.author).toEqual([{ "@id": origin + "/#profile-davide" }]);
    expect(node(page, "Person")).toEqual({
      "@type": "Person",
      "@id": origin + "/#profile-davide",
      name: "Davide Del Gatto",
      url: origin + "/team/davide",
      jobTitle: "Founder",
      worksFor: {
        "@type": "Organization",
        "@id": origin + "/#profile-fws",
        name: "Flying Web Solutions",
      },
    });
    const without = article("By our team");
    expect(node(without, "Article")?.author).toBeUndefined();
    expect(codes(without)).toContain("author.not-visible");
  });
  test("an article's own authors win, an empty list means the default, and other pages have none", () => {
    const own = article(
      "Flying Web Solutions",
      options({ defaultAuthor: "davide", pages: { "/insights/mcp": { authors: ["fws"] } } }),
    );
    expect(node(own, "Article")?.author).toEqual([{ "@id": origin + "/#profile-fws" }]);
    // Author and publisher are the same business: described once.
    expect(own.schemas.filter((entry) => entry["@id"] === origin + "/#profile-fws")).toHaveLength(1);
    const cleared = article(
      "By Davide Del Gatto",
      options({ defaultAuthor: "davide", pages: { "/insights/mcp": { authors: [] } } }),
    );
    expect(node(cleared, "Article")?.author).toEqual([{ "@id": origin + "/#profile-davide" }]);
    const plain = render("/about", html("<h1>About</h1><p>Davide Del Gatto</p>", "About"), options({ defaultAuthor: "davide" }));
    expect(node(plain, "Person")).toBeUndefined();
  });
});

describe("Pages about a person or the business", () => {
  test("a team member's page is a profile page about them", () => {
    const page = render("/team/davide", html("<h1>Davide Del Gatto</h1>", "Davide Del Gatto | FWS"));
    expect(node(page, "WebPage")?.["@type"]).toEqual(["WebPage", "ProfilePage"]);
    expect(node(page, "WebPage")?.mainEntity).toEqual({ "@id": origin + "/#profile-davide" });
    expect(node(page, "Person")?.jobTitle).toBe("Founder");
  });
  test("company details appear on the business's own page, as far as visitors can read them there", () => {
    const home = render("/", html("<h1>Welcome</h1>", "Home", "Cork · VAT IE1020644DA"));
    const business = node(home, "Organization");
    expect(business).toMatchObject({
      logo: { "@type": "ImageObject", url: origin + "/uploads/logo.svg" },
      description: "A web and software studio.",
      vatID: "IE1020644DA",
      address: { "@type": "PostalAddress", addressLocality: "Cork", addressCountry: "IE" },
    });
    expect(business?.telephone).toBeUndefined();
    expect(home.findings.find((item) => item.code === "business.details-not-visible")?.message).toContain("telephone");
    expect(node(home, "WebPage")?.about).toEqual({ "@id": origin + "/#profile-fws" });
    const other = render("/services", html("<h1>Services</h1>", "Services", "Cork · VAT IE1020644DA"));
    expect(node(other, "Organization")?.logo).toBeDefined();
    expect(node(other, "Organization")?.vatID).toBeUndefined();
    expect(node(other, "Organization")?.address).toBeUndefined();
    expect(codes(other)).not.toContain("business.details-not-visible");
  });
  test("a telephone number counts as visible in its local form", () => {
    const home = render("/", html("<h1>Welcome</h1>", "Home", "Cork, VAT IE1020644DA, call 021 123 4567"));
    expect(node(home, "Organization")?.telephone).toBe("+353 21 123 4567");
    expect(codes(home)).not.toContain("business.details-not-visible");
  });
  test("only the whole telephone number counts as visible", () => {
    const seen = (text: string, telephone = "+353 21 123 4567") =>
      !!node(
        render("/", html("<h1>Welcome</h1>", "Home", text), options({ profiles: [{ ...profiles[0], telephone }, profiles[1]] })),
        "Organization",
      )?.telephone;
    for (const text of ["+353 21 123 4567", "00353 21 1234567", "+353 (0)21 123-4567", "Call 021 123 4567 or 1800 1"])
      expect(seen(text)).toBe(true);
    for (const text of ["091 123 4567", "+44 21 123 4567", "+44 (0)21 123 4567", "12021 123 4567", "Unit 021 12 of 3, 4567", "021 123 45678"])
      expect(seen(text)).toBe(false);
    expect(seen("+353 21 123 4567", "021 123 4567")).toBe(true);
    expect(seen("021 123 4567", "021 123 4567")).toBe(true);
    expect(seen("+39 02 1234 5678", "+39 02 1234 5678")).toBe(true);
    expect(seen("02 1234 5678", "+39 02 1234 5678")).toBe(true);
    expect(seen("Cork", "ask us")).toBe(false);
  });
  test("a region is only published when it can be read on the page", () => {
    const home = (address: object, text: string) =>
      render("/", html("<h1>Welcome</h1>", "Home", text), options({ profiles: [{ ...profiles[0], address }, profiles[1]] }));
    const address = { locality: "Cork", region: "Munster", country: "IE" };
    const hidden = home(address, "Cork");
    expect(node(hidden, "Organization")?.address).toEqual({ "@type": "PostalAddress", addressLocality: "Cork", addressCountry: "IE" });
    expect(hidden.findings.find((item) => item.code === "business.details-not-visible")?.message).toContain("region");
    expect(node(home(address, "Cork, Munster"), "Organization")?.address).toMatchObject({ addressRegion: "Munster" });
    expect(node(home({ region: "Munster" }, "Munster"), "Organization")?.address).toEqual({ "@type": "PostalAddress", addressRegion: "Munster" });
    const countryOnly = home({ country: "IE" }, "Cork");
    expect(node(countryOnly, "Organization")?.address).toBeUndefined();
    expect(codes(countryOnly)).toContain("business.details-not-visible");
  });
  test("company details stay off a page that only lists the local business", () => {
    const page = render(
      "/services",
      html("<h1>Flying Web Solutions</h1><p>Cork, Ireland</p>", "Services", "VAT IE1020644DA"),
      options({ pages: { "/services": { schemas: [{ type: "LocalBusiness", name: "Flying Web Solutions", address: "Cork, Ireland" }] } } }),
    );
    expect(node(page, "LocalBusiness")).toMatchObject({ address: "Cork, Ireland" });
    expect(node(page, "LocalBusiness")?.vatID).toBeUndefined();
  });
  test("an authored profile page keeps its id everywhere", () => {
    const page = render(
      "/team/davide",
      html("<h1>Davide Del Gatto</h1>", "Davide Del Gatto").replace(
        "</head>",
        `<script type="application/ld+json">{"@context":"https://schema.org","@type":"ProfilePage","@id":"#profile"}</script></head>`,
      ),
      options({ pages: { "/team/davide": { articleType: "Article" } } }),
    );
    expect(node(page, "ProfilePage")?.["@id"]).toBe("#profile");
    expect(node(page, "Article")?.mainEntityOfPage).toEqual({ "@id": "#profile" });
  });
  test("a local business with the publisher's name is one entry, any other stays separate", () => {
    const page = (name: string) =>
      render(
        "/",
        html(`<h1>${name}</h1><p>Cork, Ireland</p><p>Flying Web Solutions</p>`, "Home", "VAT IE1020644DA"),
        options({ pages: { "/": { schemas: [{ type: "LocalBusiness", name, address: "Cork, Ireland", priceRange: "€€" }] } } }),
      );
    const merged = page("Flying Web Solutions").schemas.filter((entry) => entry.name === "Flying Web Solutions" && !schemaTypes(entry).includes("WebSite"));
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      "@type": ["Organization", "LocalBusiness"],
      "@id": origin + "/#profile-fws",
      priceRange: "€€",
      address: { "@type": "PostalAddress", addressLocality: "Cork" },
    });
    const separate = page("Another Studio");
    expect(separate.schemas.some((entry) => entry["@type"] === "LocalBusiness" && entry.name === "Another Studio")).toBe(true);
  });
  test("a local business whose address is not on the page is still reported", () => {
    const page = render(
      "/",
      html("<h1>Flying Web Solutions</h1>", "Home"),
      options({ pages: { "/": { schemas: [{ type: "LocalBusiness", name: "Flying Web Solutions", address: "1 Main Street" }] } } }),
    );
    expect(node(page, "LocalBusiness")).toBeUndefined();
    expect(codes(page)).toContain("business.address-not-visible");
  });
});

describe("Settings for people and businesses", () => {
  test("removing a business clears every place that used it", () => {
    const next = removeProfile(options({ defaultAuthor: "fws" }), "fws");
    expect(next.publisher).toBeUndefined();
    expect(next.defaultAuthor).toBeUndefined();
    expect(next.profiles).toEqual([
      { id: "davide", type: "Person", name: "Davide Del Gatto", url: origin + "/team/davide", jobTitle: "Founder" },
    ]);
  });
  test("an address with every field cleared is removed", () => {
    expect(patchAddress({ locality: "Cork" }, { country: "IE" })).toEqual({ locality: "Cork", country: "IE" });
    expect(patchAddress({ locality: "Cork" }, { locality: undefined })).toBeUndefined();
  });
  test("a country that is not a two-letter code is refused with an example", () =>
    expect(() =>
      options({ profiles: [{ id: "x", type: "Organization", name: "X", address: { country: "Ireland" } }] }),
    ).toThrow("two-letter country code"));
});

describe("Modified dates", () => {
  test("new settings or a plugin update do not make unchanged words look edited", async () => {
    const page = document("/about", "<main><h1>About</h1><p>Our story.</p></main>", { publishedAt: "2026-06-01T00:00:00Z" });
    const first = (await generateDocument(page, origin, {}, "a", [])).page;
    const later = { ...page, route: { ...page.route, publishedAt: "2026-09-01T00:00:00Z" } };
    const settings = await generateDocument(later, origin, options(), "b", [], first);
    expect(settings.page.contentHash).not.toBe(first.contentHash);
    expect(settings.page.dateModified).toBe(first.dateModified);
    const edited = { ...later, html: later.html.replace("Our story.", "Our new story.") };
    const next = await generateDocument(edited, origin, options(), "b", [], first);
    expect(next.page.dateModified).toBe("2026-09-01T00:00:00.000Z");
    const chosen = await generateDocument(later, origin, options({ pages: { "/about": { dateModified: "2026-08-15" } } }), "c", [], first);
    expect(chosen.page.dateModified).toBe("2026-08-15T00:00:00.000Z");
  });
});
