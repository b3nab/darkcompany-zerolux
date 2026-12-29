import { matchPath } from "react-router";

/** The page an address is of: two addresses of one page are one tab. */
export const pageOf = (path: string) =>
  path.replace(/[?#].*$/, "").replace(/(.)\/+$/, "$1");

export const SETTINGS = "/settings";
/** The organization: the workspace's people and their agents. */
const ORG = "/org";

// Where the settings' pages were before they were one.
const MOVED: Record<string, string> = {
  "/profile": `${SETTINGS}/profile`,
  "/admin": `${SETTINGS}/general`,
  "/marketplaces": `${SETTINGS}/marketplaces`,
  "/extensions/marketplaces": `${SETTINGS}/marketplaces`,
};

// Where people and agents were, in two places, before the organization was the one place.
const TEAM = "/team";
// Where the extensions being made were, before they were the ones made here.
const SHELF: Record<string, string> = {
  "/extensions/develop": "/extensions/yours",
};

/** Where an older address of the team's or the extensions' pages leads now; none for any other. */
export const movedAt = (path: string): string | undefined => {
  const page = pageOf(path);
  if (SHELF[page]) return SHELF[page];
  if (page === TEAM) return ORG;
  if (page === `${TEAM}/hire`) return `${ORG}/hire`;
  return page.startsWith(`${TEAM}/`)
    ? `${ORG}?actor=${encodeURIComponent(page.slice(TEAM.length + 1))}`
    : undefined;
};

/** A settings page or an older address that leads to one. */
export const settingsAt = (pathname: string): string | undefined =>
  pathname === SETTINGS || pathname.startsWith(`${SETTINGS}/`)
    ? pathname
    : MOVED[pageOf(pathname)];

/** The section of a page an extension brings, whose list is its Split's. */
export const pageSection = (extension: string, name: string) =>
  `x:${encodeURIComponent(extension)}/${encodeURIComponent(name)}`;

/** Where an extension's page is, by its section. */
export const pagePath = (section: string) => `/x/${section.slice(2)}`;

/** Where an extension's page is, with what it opens on in its address. */
export const pageAddress = (
  extension: string,
  name: string,
  params: Record<string, string> = {},
) => {
  const search = new URLSearchParams(params).toString();
  return pagePath(pageSection(extension, name)) + (search ? `?${search}` : "");
};

/** The section of an extension's page an address is, if it is one. */
export const pageSectionAt = (pathname: string) => {
  const at = matchPath("/x/:extension/:name", pathname)?.params;
  return at && pageSection(at.extension!, at.name!);
};
