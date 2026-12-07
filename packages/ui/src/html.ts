/**
 * An email's HTML made safe to show: a document of its own, for a frame that runs no script,
 * with a policy that loads nothing from the web unless that is allowed.
 */

/** The theme's colors and font, for a message that brings none of its own. */
export interface EmailLook {
  scheme: "light" | "dark";
  text: string;
  muted: string;
  link: string;
  line: string;
  font: string;
}

/** The document to show, how many things from the web it holds, and whether it is designed. */
export interface EmailDocument {
  html: string;
  /** Images, styles and fonts from the web, held back unless allowed. */
  remote: number;
  /**
   * The message paints its own backgrounds, as newsletters do: it is shown on the light page
   * it was made for, whatever the theme. A plain one takes the theme's colors, and in a dark
   * theme its own text colors give way to the theme's, so no dark text sits on a dark page.
   */
  designed: boolean;
}

const WEB = " https: http:";

/** What the message's document may load: only what it carries, and the web when allowed. */
export const emailPolicy = (allowRemote: boolean) => {
  const web = allowRemote ? WEB : "";
  return [
    "default-src 'none'",
    `img-src data:${web}`,
    `style-src 'unsafe-inline'${web}`,
    `font-src data:${web}`,
    `media-src data:${web}`,
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
};

/** Never shown: what runs, what loads another page, what changes where the page goes. */
const DROPPED =
  "script, iframe, frame, frameset, object, embed, applet, base, meta, title, portal";
/** Addresses that run something or carry a page of their own. */
const UNSAFE_URL = /^(javascript|vbscript|data:(?!image\/))/i;
const URL_ATTRIBUTES = [
  "href",
  "src",
  "action",
  "formaction",
  "background",
  "poster",
  "xlink:href",
  "srcset",
];
const REMOTE_ATTRIBUTES = ["src", "srcset", "background", "poster"];
const REMOTE_URL = /^\s*(https?:)?\/\//i;
const CSS_REMOTE = /url\(\s*(['"]?)\s*(https?:)?\/\/[^)]*\)/gi;
const CSS_IMPORT = /@import[^;]*;?/gi;
/** Where mail programs put the quoted earlier message, folded behind a "•••". */
const QUOTED =
  '.gmail_quote, blockquote[type="cite"], .yahoo_quoted, #divRplyFwdMsg, #appendonsend, .moz-cite-prefix';
/** Programs whose quote runs from a marker to the message's end. */
const QUOTED_TO_END = "#divRplyFwdMsg, #appendonsend, .moz-cite-prefix";

const clean = (value: string) => value.replace(/[\u0000- \u007f-\u009f]/g, "");

/** Counts, and unless allowed removes, what a style would load from the web. */
function styleFromWeb(css: string, allowRemote: boolean) {
  const imports = css.match(CSS_IMPORT)?.length ?? 0;
  const rest = css.replace(CSS_IMPORT, "");
  const found = imports + (rest.match(CSS_REMOTE)?.length ?? 0);
  if (allowRemote || !found) return { css, found };
  return { css: rest.replace(CSS_REMOTE, "none"), found };
}

/** Whether the message paints itself: backgrounds of its own. */
const PAINTS = /background/i;

/**
 * The message's HTML as a document for a frame without scripts: what could run or navigate
 * removed, links left to the app, quoted text folded, what loads from the web counted and
 * held back unless `allowRemote`. Needs a DOM (a browser, or a web view on a phone).
 */
export function emailDocument(
  source: string,
  { allowRemote = false, look }: { allowRemote?: boolean; look: EmailLook },
): EmailDocument {
  const doc = new DOMParser().parseFromString(source, "text/html");
  const designed =
    !!doc.querySelector("[bgcolor], [background]") ||
    [...doc.querySelectorAll("[style]")].some((one) =>
      PAINTS.test(one.getAttribute("style") ?? ""),
    ) ||
    [...doc.querySelectorAll("style")].some((one) =>
      PAINTS.test(one.textContent ?? ""),
    );
  for (const one of doc.querySelectorAll(DROPPED)) one.remove();
  let remote = 0;
  // A style sheet from the web, when allowed; no other link stays.
  for (const link of doc.querySelectorAll("link")) {
    const sheet =
      /\bstylesheet\b/i.test(link.getAttribute("rel") ?? "") &&
      REMOTE_URL.test(link.getAttribute("href") ?? "");
    if (sheet) remote++;
    if (!sheet || !allowRemote) link.remove();
  }
  // A form's fields stay as text; nothing is sent from a message.
  for (const form of doc.querySelectorAll("form"))
    form.replaceWith(...form.childNodes);
  for (const element of doc.querySelectorAll("*")) {
    for (const { name, value } of [...element.attributes]) {
      const lower = name.toLowerCase();
      if (
        lower.startsWith("on") ||
        lower === "srcdoc" ||
        lower === "formaction"
      )
        element.removeAttribute(name);
      else if (URL_ATTRIBUTES.includes(lower) && UNSAFE_URL.test(clean(value)))
        element.removeAttribute(name);
      else if (REMOTE_ATTRIBUTES.includes(lower) && REMOTE_URL.test(value)) {
        remote++;
        if (!allowRemote) element.removeAttribute(name);
      } else if (lower === "style") {
        const { css, found } = styleFromWeb(value, allowRemote);
        remote += found;
        element.setAttribute("style", css);
      }
    }
    if (element.localName === "a" && element.hasAttribute("href")) {
      element.removeAttribute("target");
      element.setAttribute("rel", "noopener noreferrer");
    }
  }
  for (const style of doc.querySelectorAll("style")) {
    const { css, found } = styleFromWeb(style.textContent ?? "", allowRemote);
    remote += found;
    style.textContent = css;
  }
  fold(doc);
  // Its own styles and sheets go in its head, wherever the message put them.
  const head = [...doc.querySelectorAll("style, link")];
  const styles = head.map((one) => one.outerHTML).join("");
  for (const one of head) one.remove();
  // Which way it reads and in what language, as it says: nothing else of its root stays.
  const root = doc.documentElement;
  const dir = /^(ltr|rtl|auto)$/i.exec(root.getAttribute("dir") ?? "")?.[0];
  const lang = /^[a-z0-9-]{1,35}$/i.exec(root.getAttribute("lang") ?? "")?.[0];
  const said = `${dir ? ` dir="${dir}"` : ""}${lang ? ` lang="${lang}"` : ""}`;
  // Its body as it wrote it, made safe above: the font, colors and margins a message gives
  // its whole page are on its body. The frame's own rules come last, over the message's.
  const html = `<!doctype html><html${said}><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${emailPolicy(allowRemote)}"><style>${baseStyle(look, designed)}</style>${styles}<style>${frameStyle(look, designed)}</style></head>${doc.body.outerHTML}</html>`;
  return { html, remote, designed };
}

/**
 * How tall the message in `frame` is: to the end of all it draws. Read with the frame at no
 * height, so that a page made to fill its window, as many newsletters are, is as tall as
 * what it holds and not as the frame happens to be; what floats or is placed apart from the
 * page's flow counts too.
 */
export function emailHeight(frame: HTMLIFrameElement) {
  const doc = frame.contentDocument;
  if (!doc?.body) return 0;
  const was = frame.style.height;
  frame.style.height = "0px";
  const height = Math.max(
    Math.ceil(doc.body.getBoundingClientRect().bottom),
    doc.documentElement.scrollHeight,
    doc.body.scrollHeight,
  );
  frame.style.height = was;
  return height;
}

/** Quoted earlier messages behind a "•••" that opens them, with no script. */
function fold(doc: Document) {
  for (const quote of doc.querySelectorAll(QUOTED)) {
    if (!quote.isConnected || quote.closest("details[data-quoted]")) continue;
    const details = doc.createElement("details");
    details.dataset.quoted = "";
    const summary = doc.createElement("summary");
    summary.setAttribute("aria-label", "Quoted text");
    summary.textContent = "•••";
    details.append(summary);
    quote.before(details);
    const moved: Node[] = [quote];
    if (quote.matches(QUOTED_TO_END))
      for (
        let next = details.nextSibling?.nextSibling;
        next;
        next = next.nextSibling
      )
        moved.push(next);
    details.append(...moved);
  }
}

/**
 * What the frame decides, whatever the message says: the frame is as tall as the message, so
 * its page is as tall as what it holds, cuts nothing off and hides nothing behind a script
 * that will not run. A plain message in a dark theme is written in the theme's ink.
 */
function frameStyle(look: EmailLook, designed: boolean) {
  const ink =
    !designed && look.scheme === "dark"
      ? `html:root>body{color:${look.text}!important}`
      : "";
  // Preformatted lines wrap in their place, rather than make the whole message smaller.
  return `html:root,html:root>body{height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important}html:root>body{visibility:visible!important;opacity:1!important}pre{white-space:pre-wrap;overflow-wrap:anywhere}${ink}`;
}

function baseStyle(look: EmailLook, designed: boolean) {
  const folded = `details[data-quoted]>summary{list-style:none;display:inline-block;margin:6px 0;padding:0 7px;border-radius:5px;cursor:pointer;font:600 11px/17px ${look.font};letter-spacing:2px;color:${look.muted};background:color-mix(in srgb,${look.muted} 16%,transparent)}details[data-quoted]>summary::-webkit-details-marker{display:none}`;
  const media = "img,video{max-width:100%;height:auto}table{max-width:100%}";
  // A designed message keeps the light page it was made for: the browser's own canvas.
  if (designed)
    return `:root{color-scheme:light}html{background:Canvas}body{margin:0;padding:20px;overflow-wrap:anywhere}${media}${folded}`;
  const ink =
    look.scheme === "dark"
      ? `body :not(a,blockquote,summary){color:inherit!important}body a{color:${look.link}!important}`
      : "";
  return `:root{color-scheme:${look.scheme}}html{background:transparent}${ink}body{margin:0;font:14px/1.6 ${look.font};color:${look.text};overflow-wrap:anywhere}a{color:${look.link}}blockquote{margin:0 0 0 2px;padding-left:12px;border-left:2px solid ${look.line};color:${look.muted}}p{margin:0 0 .8em}${media}${folded}`;
}

const ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** An email's HTML as plain text, where no DOM draws it: lines kept, tags and styles gone. */
export function htmlText(source: string) {
  return source
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table)\s*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name: string) => {
      if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
      const code =
        name[1]?.toLowerCase() === "x"
          ? parseInt(name.slice(2), 16)
          : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
