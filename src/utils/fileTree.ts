export interface TreeNode<T> {
  name: string;
  path: string;
  type: "dir" | "file";
  children: TreeNode<T>[];
  file?: T;
}

/**
 * Group flat repo-relative file entries into a VSCode-like folder tree.
 * Directories come before files, each sorted alphabetically.
 */
export function buildFileTree<T extends { path: string }>(
  files: T[]
): TreeNode<T>[] {
  const roots: TreeNode<T>[] = [];

  const findOrCreateDir = (
    parentChildren: TreeNode<T>[],
    name: string,
    path: string
  ): TreeNode<T> => {
    let dir = parentChildren.find(
      (n) => n.type === "dir" && n.name === name && n.path === path
    );
    if (!dir) {
      dir = { name, path, type: "dir", children: [] };
      parentChildren.push(dir);
    }
    return dir;
  };

  for (const file of files) {
    const segments = file.path.replace(/\\/g, "/").split("/").filter(Boolean);
    if (segments.length === 0) continue;
    let current = roots;
    let accumulated = "";
    for (let i = 0; i < segments.length - 1; i++) {
      accumulated = accumulated ? `${accumulated}/${segments[i]}` : segments[i];
      const dir = findOrCreateDir(current, segments[i], accumulated);
      current = dir.children;
    }
    const name = segments[segments.length - 1];
    if (!current.some((n) => n.type === "file" && n.path === file.path)) {
      current.push({
        name,
        path: file.path,
        type: "file",
        children: [],
        file,
      });
    }
  }

  const sortNodes = (nodes: TreeNode<T>[]): TreeNode<T>[] => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const node of nodes) {
      if (node.type === "dir") sortNodes(node.children);
    }
    return nodes;
  };

  return sortNodes(roots);
}

/** Flatten a tree into visible rows, honoring collapsed directory paths. */
export function flattenTree<T>(
  nodes: TreeNode<T>[],
  collapsedDirs: Set<string>,
  depth = 0
): { node: TreeNode<T>; depth: number }[] {
  const rows: { node: TreeNode<T>; depth: number }[] = [];
  for (const node of nodes) {
    rows.push({ node, depth });
    if (node.type === "dir" && !collapsedDirs.has(node.path)) {
      rows.push(...flattenTree(node.children, collapsedDirs, depth + 1));
    }
  }
  return rows;
}
