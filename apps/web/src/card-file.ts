import { useEffect, useState } from "react";
import { cardFileUrl, fetchKernel } from "@zerolux/chat";
import type { CardFile } from "@zerolux/chat";

const read = new Map<string, Promise<string>>();

/**
 * A card's file as the page shows it: read from the kernel once, kept by its digest, and shown
 * from memory, since pages draw only what they hold.
 */
export function useCardFile(file: CardFile | null | undefined, load = true) {
  const [shown, setShown] = useState<{ sha256: string; url: string }>();
  const sha256 = file?.sha256;
  useEffect(() => {
    if (!file || !load) return;
    let live = true;
    let reading = read.get(file.sha256);
    if (!reading) {
      reading = fetchKernel(cardFileUrl(file))
        .then((response) => {
          if (!response.ok) throw new Error(`${file.name} could not be read`);
          return response.blob();
        })
        .then((blob) => URL.createObjectURL(blob));
      read.set(file.sha256, reading);
      // A failed read is tried again the next time it is shown.
      reading.catch(() => read.delete(file.sha256));
    }
    reading.then(
      (url) => live && setShown({ sha256: file.sha256, url }),
      () => {},
    );
    return () => {
      live = false;
    };
    // The same digest is the same file, in whichever list it came.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sha256, load]);
  return shown?.sha256 === sha256 ? shown?.url : undefined;
}
