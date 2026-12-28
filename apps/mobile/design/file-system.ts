// The app's own files, kept in the browser.
const at = (path: string) => `file:${path}`;
const join = (parts: unknown[]) =>
  parts
    .map((part) =>
      typeof part === "string" ? part : (part as { uri: string }).uri,
    )
    .join("/")
    .replace(/([^:])\/+/g, "$1/");
export class File {
  uri: string;
  constructor(...parts: unknown[]) {
    this.uri = join(parts);
  }
  get name() {
    return this.uri.split("/").pop()!;
  }
  get exists() {
    return localStorage.getItem(at(this.uri)) !== null;
  }
  create() {
    if (!this.exists) localStorage.setItem(at(this.uri), "");
  }
  write(text: string) {
    localStorage.setItem(at(this.uri), text);
  }
  writeSync(text: string) {
    this.write(text);
  }
  textSync() {
    return localStorage.getItem(at(this.uri)) ?? "";
  }
  text = async () => this.textSync();
  base64Sync() {
    return this.uri.startsWith("data:")
      ? this.uri.split(",")[1]!
      : btoa(this.textSync());
  }
  delete() {
    localStorage.removeItem(at(this.uri));
  }
  moveSync(to: File) {
    to.write(this.textSync());
    this.uri = to.uri;
  }
}
export class Directory extends File {}
export const Paths = { document: "app://documents", cache: "app://cache" };
