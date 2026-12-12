import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useState } from "react";
import { ActionSheetIOS, Alert, Platform } from "react-native";
import { errorMessage } from "@zerolux/chat";
import type { InputImage } from "@zerolux/chat";
import { attachedTo, dropAttached, keepAttached } from "./attached";

/** A photo ready to go with an input: a JPEG file, as large as a model reads well. */
export interface Photo {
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

/** The longest side kept: enough to read a screenshot. */
const SIDE = 2048;

/**
 * The photo as JPEG, decoded no larger than it needs to be, so a camera's HEIC photos and
 * screenshots alike arrive in a format every harness takes.
 */
async function prepare(uri: string): Promise<Photo> {
  const image = await ImageManipulator.manipulate(uri, {
    maxWidth: SIDE,
    maxHeight: SIDE,
  }).renderAsync();
  const saved = await image.saveAsync({
    format: SaveFormat.JPEG,
    compress: 0.8,
  });
  return { uri: saved.uri, type: "image/jpeg" };
}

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
  return Promise.all(result.assets.map((asset) => prepare(asset.uri)));
}

/**
 * The photos in a box that writes to a session or an agent, kept with its words under `key`
 * until they go: "+" adds them from the library or the camera.
 */
export function useBoxPhotos(key: string, failed: (message: string) => void) {
  const [photos, setPhotos] = useState(() => attachedTo(key));
  const [picking, setPicking] = useState(false);
  const pick = (from: "library" | "camera") => {
    setPicking(true);
    failed("");
    pickPhotos(from)
      .then((picked) => {
        const kept = keepAttached(key, picked);
        setPhotos((now) => [...now, ...kept]);
      })
      .catch((e: unknown) => failed(errorMessage(e)))
      .finally(() => setPicking(false));
  };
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
    /** "+": from the library or the camera. */
    add() {
      void Haptics.selectionAsync();
      if (Platform.OS === "ios")
        ActionSheetIOS.showActionSheetWithOptions(
          {
            options: ["Photo library", "Take photo", "Cancel"],
            cancelButtonIndex: 2,
          },
          (index) => {
            if (index === 0) pick("library");
            else if (index === 1) pick("camera");
          },
        );
      else
        Alert.alert("Add a photo", undefined, [
          { text: "Photo library", onPress: () => pick("library") },
          { text: "Take photo", onPress: () => pick("camera") },
          { text: "Cancel", style: "cancel" },
        ]);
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
