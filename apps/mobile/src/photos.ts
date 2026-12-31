import * as ImagePicker from "expo-image-picker";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useState } from "react";
import { errorMessage } from "@zerolux/chat";
import type { InputImage } from "@zerolux/chat";
import { attachedTo, dropAttached, keepAttached } from "./attached";

/** A photo ready to go with an input: its file, in a format every harness takes. */
interface Photo {
  uri: string;
  type: string;
}

/** A photo's file as an input takes it. */
export const inputImage = (photo: {
  uri: string;
  type?: string;
}): InputImage => ({
  media_type: photo.type ?? "image/jpeg",
  data: new File(photo.uri).base64Sync(),
});

/** The formats every harness takes as they are. */
const TAKEN = ["image/jpeg", "image/png", "image/gif", "image/webp"];

/**
 * The photo as it was taken. One in a format a harness does not take, such as a camera's HEIC,
 * goes as the same picture in JPEG, whole, at its best quality.
 */
async function prepare(asset: {
  uri: string;
  mimeType?: string;
}): Promise<Photo> {
  if (asset.mimeType && TAKEN.includes(asset.mimeType))
    return { uri: asset.uri, type: asset.mimeType };
  const image = await ImageManipulator.manipulate(asset.uri).renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 1 });
  return { uri: saved.uri, type: "image/jpeg" };
}

/** Images dropped on the phone's screen, as photos: one that cannot be read leaves the others. */
export async function readDropped(
  files: { uri: string; type: string }[],
  lost: number,
) {
  const read = await Promise.allSettled(
    files.map(({ uri, type }) => prepare({ uri, mimeType: type })),
  );
  const photos = read.flatMap((one) =>
    one.status === "fulfilled" ? [one.value] : [],
  );
  return { photos, lost: lost + read.length - photos.length };
}

/** What was dropped and could not be read, to try again. */
export const notRead = (lost: number) =>
  lost === 1
    ? "What you dropped could not be read."
    : `${lost} of what you dropped could not be read.`;

/** A photo's file name ending, by its type. */
export const photoEnding = (type: string) =>
  type === "image/jpeg" ? "jpg" : type.split("/")[1];

/**
 * Photos from the library, or one from the camera; none when the owner cancels. The system's
 * refusal of the camera says where to allow it.
 */
export async function pickPhotos(from: "library" | "camera"): Promise<Photo[]> {
  if (from === "camera") {
    const allowed = await ImagePicker.requestCameraPermissionsAsync();
    if (!allowed.granted)
      throw new Error(
        "Camera access for ZeroLux is off in the phone's Settings.",
      );
  }
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ["images"],
    quality: 1,
  };
  const result =
    from === "camera"
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync({
          ...options,
          allowsMultipleSelection: true,
        });
  if (result.canceled) return [];
  return Promise.all(result.assets.map(prepare));
}

/**
 * The photos in a box that writes to a session or an agent, kept with its words under `key`
 * until they go: "+" adds them from the library or the camera.
 */
export function useBoxPhotos(key: string, failed: (message: string) => void) {
  const [photos, setPhotos] = useState(() => attachedTo(key));
  const [picking, setPicking] = useState(false);
  const add = (coming: Promise<Photo[]>) => {
    setPicking(true);
    failed("");
    return coming
      .then((picked) => {
        const kept = keepAttached(key, picked);
        setPhotos((now) => [...now, ...kept]);
      })
      .catch((e: unknown) => failed(errorMessage(e)))
      .finally(() => setPicking(false));
  };
  const pick = (from: "library" | "camera") => void add(pickPhotos(from));
  return {
    photos,
    picking,
    /** As the box shows them, until they are sent. */
    chips: photos.map((photo, i) => ({
      key: photo.uri,
      uri: photo.uri,
      name: `photo ${i + 1}`,
      image: true,
    })),
    /** What "+" offers: from the library or the camera. */
    sources: [
      {
        title: "Photo library",
        icon: "image",
        onPress: () => pick("library"),
      },
      { title: "Take photo", icon: "camera", onPress: () => pick("camera") },
    ],
    /** What is dropped on the screen goes in the box too. */
    dropped: {
      taking() {
        setPicking(true);
        failed("");
      },
      take(files: { uri: string; type: string }[], lost: number) {
        const reading = readDropped(files, lost);
        void add(reading.then(({ photos }) => photos)).then(async () => {
          const missed = (await reading).lost;
          if (missed) failed(notRead(missed));
        });
      },
    },
    /** Takes photos out of the box: sent, or taken off. */
    drop(uris: string[]) {
      dropAttached(key, uris);
      setPhotos((now) => now.filter((photo) => !uris.includes(photo.uri)));
    },
    /** Reads the box's photos again, once others were moved into it. */
    reload: () => setPhotos(attachedTo(key)),
  };
}
