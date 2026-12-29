/** Keep the separators of the computer the path came from. */
export function pathParts(path: string) {
  const end = path.replace(/[\\/]+$/, "");
  const cut = Math.max(end.lastIndexOf("/"), end.lastIndexOf("\\")) + 1;
  const prefix = path.slice(0, cut);
  return {
    name: path.slice(cut),
    folder: /^[a-z]:[\\/]$/i.test(prefix) ? prefix : prefix.slice(0, -1),
    prefix,
  };
}

/** Every step opens its own path, starting at the disk or network share. */
export function folderSteps(path: string) {
  const root = /^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+[\\/]?|[\\/])/i.exec(
    path,
  )?.[0];
  if (!root) return [{ name: path, path }];
  const steps = [{ name: root, path: root }];
  for (const part of path.slice(root.length).matchAll(/[^\\/]+/g)) {
    const name = part[0];
    steps.push({
      name,
      path: path.slice(0, root.length + part.index + name.length),
    });
  }
  return steps;
}
