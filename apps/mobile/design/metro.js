// The app on the design's kernel, in a browser: what only iOS has gets a stand-in.
const path = require("node:path");
const here = (file) => path.join(__dirname, file);
const stands = {
  // The first thing the app imports: the design's kernel answers before anything asks.
  "react-native-get-random-values": here("first.ts"),
  "livekit-client": path.join(__dirname, "../../web/design/livekit.ts"),
  "@livekit/react-native": here("livekit.tsx"),
  "@livekit/react-native-webrtc": here("livekit.tsx"),
  "react-native-safe-area-context": here("safe-area.tsx"),
  "expo-secure-store": here("secure-store.ts"),
  "expo/fetch": here("fetch.ts"),
  "expo-file-system": here("file-system.ts"),
  "expo-notifications": here("notifications.ts"),
  "@expo/ui/swift-ui": here("expo-ui.js"),
  "@expo/ui/swift-ui/modifiers": here("expo-ui.js"),
  "@expo/ui/jetpack-compose": here("expo-ui.js"),
  "expo-router": here("expo-router.tsx"),
  "expo-router/native-tabs": here("native-tabs.tsx"),
};
/** The app's own files that only draw what the system has. */
const files = {
  "modules/zerolux-discovery/index.ts": here("discovery.ts"),
  "modules/zerolux-drop/index.ts": here("drop.tsx"),
  "components/action-menu.tsx": here("action-menu.tsx"),
  "components/date-input.tsx": here("date-input.tsx"),
  "components/page-sheet.tsx": here("page-sheet.tsx"),
  "src/talk-engine.ts": here("talk-engine.ts"),
  "src/talk-look.ts": here("talk-look.ts"),
  "components/talk-orb.tsx": here("talk-orb.tsx"),
  "components/talk-figure.tsx": here("talk-figure.tsx"),
};
module.exports = (config) => {
  const before = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, name, platform) => {
    if (platform === "web" && stands[name])
      return { type: "sourceFile", filePath: stands[name] };
    const found = before(context, name, platform);
    const own =
      platform === "web" &&
      files[path.relative(path.join(__dirname, ".."), found.filePath ?? "")];
    return own ? { type: "sourceFile", filePath: own } : found;
  };
  return config;
};
