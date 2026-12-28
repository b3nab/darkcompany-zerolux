// The design's kernel, the same the desktop's page has, and a phone already signed in to it.
import "../../web/design/routes";

const scenario = window.name.split(":")[1] || "full";
const signedOut = ["first", "signin"].includes(scenario);
const kernel = location.origin;
// The themes' fonts, by the names they have on a phone.
document.head.insertAdjacentHTML(
  "beforeend",
  '<link rel="stylesheet" href="/fonts.css"><style>html,body{overscroll-behavior:none;-webkit-tap-highlight-color:transparent}*{scrollbar-width:none}*::-webkit-scrollbar{display:none}input,textarea,[tabindex]{outline:none}</style>',
);
try {
  if (!signedOut)
    localStorage.setItem(
      `secure:zerolux.auth.${Array.from(kernel, (c) => c.codePointAt(0)!.toString(16).padStart(6, "0")).join("")}`,
      "design",
    );
  if (!localStorage.getItem("secure:kernels"))
    localStorage.setItem(
      "secure:kernels",
      JSON.stringify({
        kernels: [{ kernel, id: "", multi: true }],
        workspaces: [],
        current: signedOut ? { kernel } : { kernel, id: "hq" },
      }),
    );
} catch {}
