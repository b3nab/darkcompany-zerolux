import { useEffect, useRef, useState } from "react";
import type { DragEvent } from "react";
import { ImagePlusIcon } from "lucide-react";
import { inputImagesError } from "@zerolux/chat";
import { ComposerChip } from "./composer";

/**
 * Where the images attached to what is being written are kept, with the words themselves:
 * another view of the session, a reload, or the app closed and opened again, finds them in
 * the box.
 */
export interface KeptImages {
  load(): Promise<File[]>;
  save(files: File[]): void;
}

/**
 * A session's drop zone and its Composer share the same unsent attachments. With `kept`
 * they are kept as they change, and those kept before are there from the start.
 */
export function useSessionImages(enabled: boolean, kept?: KeptImages) {
  const [picked, setPicked] = useState<{ file: File; url: string }[]>([]);
  // Nothing is kept until what was kept before is read: an empty box erases nothing.
  const [read, setRead] = useState(!kept);
  const urls = useRef(new Set<string>());
  useEffect(() => {
    const active = urls.current;
    return () => {
      for (const url of active) URL.revokeObjectURL(url);
      active.clear();
    };
  }, []);
  const add = (files: Iterable<File>) => {
    const images = Array.from(files)
      .filter((f) => f.type.startsWith("image/"))
      .map((file) => {
        const url = URL.createObjectURL(file);
        urls.current.add(url);
        return { file, url };
      });
    if (images.length) setPicked((current) => [...current, ...images]);
  };
  const remove = (url: string) => {
    urls.current.delete(url);
    URL.revokeObjectURL(url);
    setPicked((current) => current.filter((i) => i.url !== url));
  };
  useEffect(() => {
    if (!kept) return setRead(true);
    let live = true;
    setRead(false);
    kept.load().then(
      (files) => {
        if (!live) return;
        add(files);
        setRead(true);
      },
      () => live && setRead(true),
    );
    return () => {
      live = false;
    };
    // What was kept is read once for each place it is kept in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kept]);
  useEffect(() => {
    if (read && kept) kept.save(picked.map((image) => image.file));
  }, [read, kept, picked]);
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const clear = () => {
    depth.current = 0;
    setOver(false);
  };
  useEffect(() => {
    if (!enabled) clear();
    window.addEventListener("dragend", clear);
    window.addEventListener("drop", clear);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("dragend", clear);
      window.removeEventListener("drop", clear);
      window.removeEventListener("blur", clear);
    };
  }, [enabled]);
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");
  const canDrop = (e: DragEvent) =>
    enabled &&
    (!e.dataTransfer.items.length ||
      Array.from(e.dataTransfer.items).some(
        (i) => i.kind === "file" && (!i.type || i.type.startsWith("image/")),
      ));
  const drop = {
    onDragEnter(e: DragEvent) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current++;
      setOver(canDrop(e));
    },
    onDragOver(e: DragEvent) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = canDrop(e) ? "copy" : "none";
    },
    onDragLeave(e: DragEvent) {
      if (!hasFiles(e)) return;
      if (--depth.current <= 0) clear();
    },
    onDrop(e: DragEvent) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      clear();
      if (enabled) add(e.dataTransfer.files);
    },
  };
  return {
    picked,
    add,
    remove,
    drop,
    error: inputImagesError(picked.map((i) => i.file)),
    chips: picked.map(({ file, url }) => (
      <ComposerChip key={url} name={file.name} remove={() => remove(url)}>
        <img
          src={url}
          alt={file.name}
          className="size-14 rounded-md border object-cover"
        />
      </ComposerChip>
    )),
    overlay: enabled && over && (
      <div
        role="status"
        className="pointer-events-none absolute inset-1 z-40 flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-background/80"
      >
        <span className="flex items-center gap-2 rounded-md border bg-card px-4 py-2 text-sm font-medium shadow-sm">
          <ImagePlusIcon aria-hidden className="size-5" /> Drop images to attach
        </span>
      </div>
    ),
  };
}
