import { useEffect, useState } from "react";
import { kernelUrl, requestFile } from "./client";
import { requestCredential } from "./credentials";

const IMAGE = /\.(?:png|jpe?g|gif|webp|avif|bmp)$/i;

/** The line a link points at, at its end: `#L36`, `#L36-L40` or `#36`. */
const LINE = /#L?(\d+)(?:-L?\d+)?$/i;
/** A path from its root: the computer finds it whole. */
const ROOTED = /^(?:\/(?!\/)|~\/|\.\.?\/|[a-z]:[\\/])/i;
/** A name with an extension: what tells a file of the folder from a word of the page. */
const NAMED = /\.[A-Za-z][A-Za-z\d]{0,11}$/;

/** A file a session's text names on its computer, and the line it points at. */
export interface NamedFile {
  /** Its path: whole, or inside the session's folder. */
  path: string;
  /** The line the link ends on, when it names one. */
  line?: number;
}

const named = (path: string, line?: number): NamedFile =>
  line ? { path, line } : { path };

/** A path of the session's folder, as an agent names a file of the project: `src/app.ts`. */
const inside = (value: string) =>
  !/^[a-z][a-z\d+.-]*:/i.test(value) &&
  !value.startsWith("//") &&
  !value.includes("?") &&
  NAMED.test(value);

/**
 * The file on a session's computer that a link or an image's source in its text names, with the
 * line it points at: an absolute path, one in the home (`~/`), a `file://` address, one beside
 * or inside the session's folder (`./`, `../`, `src/app.ts`) or a Windows one (`C:\`). Nothing
 * for the web, mail or a page's own anchor.
 */
export function localFile(href: string): NamedFile | undefined {
  const value = href.trim().replace(/^<(.*)>$/, "$1");
  if (/^file:\/\//i.test(value)) {
    try {
      const address = new URL(value);
      const path = decodeURIComponent(address.pathname).replace(
        /^\/([a-z]:\/)/i,
        "$1",
      );
      return path ? named(path, lineIn(address.hash)) : undefined;
    } catch {
      return undefined;
    }
  }
  const line = LINE.exec(value);
  const path = line ? value.slice(0, line.index) : value;
  if (!path || (!ROOTED.test(path) && !inside(path))) return undefined;
  const number = line ? Number(line[1]) : undefined;
  try {
    return named(decodeURI(path), number);
  } catch {
    return named(path, number);
  }
}

/** The line a `#L36` names, if it names one. */
const lineIn = (hash: string) => {
  const found = LINE.exec(hash);
  return found ? Number(found[1]) : undefined;
};

/** Where that file is, without the line: what reads it. */
export const localPath = (href: string): string | undefined =>
  localFile(href)?.path;

/** A file to show as a picture, by its name's extension. */
export const localImage = (path: string) => IMAGE.test(path.split(/[?#]/)[0]!);

const mediaPath = (sessionId: string, path: string) =>
  `/sessions/${encodeURIComponent(sessionId)}/media?path=${encodeURIComponent(path)}`;

/**
 * Where the kernel gives an image a session's text names, read on the session's computer, and
 * the headers that let a native client read it: an image source as React Native takes it.
 */
export function sessionMedia(
  sessionId: string,
  path: string,
  kernel = kernelUrl(),
) {
  const token = requestCredential(kernel)?.token;
  return {
    uri: `${kernel.replace(/\/+$/, "")}/api${mediaPath(sessionId, path)}`,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  };
}

/**
 * An image a session's text names, read from the kernel as the person, as an address a page
 * shows (a blob URL, let go when it is no longer shown), or that it could not be read.
 */
export function useSessionMedia(
  sessionId: string,
  path: string | undefined,
  kernel = kernelUrl(),
) {
  const [shown, setShown] = useState<{ url?: string; failed: boolean }>({
    failed: false,
  });
  useEffect(() => {
    setShown({ failed: false });
    if (!path) return;
    const abort = new AbortController();
    let url: string | undefined;
    requestFile(kernel, mediaPath(sessionId, path), abort.signal).then(
      ({ blob }) => {
        url = URL.createObjectURL(blob);
        setShown({ url, failed: false });
      },
      () => {
        if (!abort.signal.aborted) setShown({ failed: true });
      },
    );
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [sessionId, path, kernel]);
  return shown;
}
