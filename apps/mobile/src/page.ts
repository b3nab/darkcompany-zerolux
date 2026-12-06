/**
 * The route to an extension's page, opened with what is given. Its words travel in one param
 * of their own, `params`, apart from the route's own names.
 */
export const pageRoute = (
  extension: string,
  page: string,
  params?: Record<string, string>,
) => ({
  pathname: "/piece" as const,
  params: {
    extension,
    name: page,
    space: "page" as const,
    ...(params && { params: JSON.stringify(params) }),
  },
});

/** What a page was opened with, as its route carries it: its words, or none it can read. */
export function pageParams(words: string | undefined) {
  if (!words) return undefined;
  try {
    const params: unknown = JSON.parse(words);
    return params && typeof params === "object"
      ? Object.fromEntries(
          Object.entries(params).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )
      : undefined;
  } catch {
    return undefined;
  }
}
