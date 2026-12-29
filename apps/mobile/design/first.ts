import { AccessibilityInfo } from "react-native";
// The design's kernel, the same the desktop's page has, and a phone already signed in to it.
import "../../web/design/routes";

const scenario = window.name.split(":")[1] || "full";
const signedOut = ["first", "signin"].includes(scenario);
const kernel = location.origin;
// A phone has no page to leave: nothing of it asks to stay.
addEventListener("beforeunload", (event) => event.stopImmediatePropagation());
// The themes' fonts, by the names they have on a phone.
document.head.insertAdjacentHTML(
  "beforeend",
  '<link rel="stylesheet" href="/fonts.css"><style>html,body{overscroll-behavior:none;-webkit-tap-highlight-color:transparent}*{scrollbar-width:none}*::-webkit-scrollbar{display:none}input,textarea,[tabindex]{outline:none}ul{list-style:disc outside}ol{list-style:decimal outside}ul,ol{padding-left:20px;margin:4px 0}</style>',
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

// A page asked for opens over the app's own start, as from a notice on a phone.
const asked = location.pathname.replace(/^\/phone/, "") + location.search;
if (!["", "/"].includes(asked)) {
  const wait = setInterval(() => {
    if (!document.querySelector("[role=tab]")) return;
    clearInterval(wait);
    const { router } = require("expo-router") as typeof import("expo-router");
    const tabs = ["/conversations", "/people", "/more"];
    if (tabs.some((tab) => asked.startsWith(tab)))
      router.navigate(asked as never);
    else router.push(asked as never);
  }, 50);
}

// A browser's own corner on a text box: a phone has none.
const plain = document.createElement("style");
plain.textContent = "textarea { resize: none }";
document.head.append(plain);

// In a browser nobody can tell, and React Native says yes: with `reader` in the address, it is.
AccessibilityInfo.isScreenReaderEnabled = async () =>
  location.search.includes("reader");
