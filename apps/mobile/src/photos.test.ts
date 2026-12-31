import { expect, mock, test } from "bun:test";

// A library holding a PNG screenshot and a camera's HEIC photo, both larger than a screen.
const picked = [
  { uri: "file:///picked/screen.png", mimeType: "image/png", width: 4000 },
  { uri: "file:///picked/camera.heic", mimeType: "image/heic", width: 4032 },
];
const manipulated: { uri: string; options?: unknown }[] = [];
const saved: unknown[] = [];
mock.module("expo-image-picker", () => ({
  requestCameraPermissionsAsync: async () => ({ granted: true }),
  launchImageLibraryAsync: async () => ({ canceled: false, assets: picked }),
  launchCameraAsync: async () => ({ canceled: true, assets: [] }),
}));
mock.module("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: {
    manipulate: (uri: string, options?: unknown) => {
      if (uri.endsWith(".svg")) throw new Error("not a picture");
      manipulated.push({ uri, options });
      return {
        renderAsync: async () => ({
          saveAsync: async (format: unknown) => {
            saved.push(format);
            return { uri: `${uri}.jpg` };
          },
        }),
      };
    },
  },
}));
mock.module("expo-file-system", () => ({ File: class {} }));
mock.module("expo-haptics", () => ({ selectionAsync: async () => {} }));
mock.module("react-native", () => ({
  ActionSheetIOS: {},
  Alert: {},
  Platform: { OS: "ios" },
}));

const { pickPhotos, readDropped } = await import("./photos");

test("a photo goes as it was taken, and one a harness cannot read goes whole as JPEG", async () => {
  expect(await pickPhotos("library")).toEqual([
    { uri: "file:///picked/screen.png", type: "image/png" },
    { uri: "file:///picked/camera.heic.jpg", type: "image/jpeg" },
  ]);
  // Only the HEIC is converted: at its own size, at its best quality.
  expect(manipulated).toEqual([
    { uri: "file:///picked/camera.heic", options: undefined },
  ]);
  expect(saved).toEqual([{ format: "jpeg", compress: 1 }]);
});

test("what is dropped is attached as it is, and what cannot be read leaves the others", async () => {
  expect(
    await readDropped(
      [
        { uri: "file:///dropped/screenshot.png", type: "image/png" },
        { uri: "file:///dropped/drawing.svg", type: "image/svg+xml" },
        { uri: "file:///dropped/camera.heic", type: "image/heic" },
      ],
      1,
    ),
  ).toEqual({
    photos: [
      { uri: "file:///dropped/screenshot.png", type: "image/png" },
      { uri: "file:///dropped/camera.heic.jpg", type: "image/jpeg" },
    ],
    lost: 2,
  });
});
