/** The address of ZeroLux's kernel, on this computer or on another one: http or https, its
 * origin or one of its workspaces at `/w/<id>`, without credentials. */
export function kernelURL(value: string): string {
  const url = new URL(value);
  const path = url.pathname.replace(/\/$/, "");
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    !(path === "" || /^\/w\/[\w-]+$/.test(path)) ||
    url.search ||
    url.hash
  ) {
    throw new Error("Use the kernel's address, e.g. http://127.0.0.1:4310");
  }
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  return url.origin + path;
}
