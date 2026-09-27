/**
 * Turning Canvas's flat module lists into the shape the Modules page shows.
 *
 * Pure logic, no network. Two jobs:
 *
 * 1. **SubHeader grouping.** Canvas has no real nesting. A subheader like
 *    "Lecture Slides:" is simply another item in the flat list, and everything
 *    after it belongs to it until the next subheader. The Modules page renders
 *    it that way; so do we.
 * 2. **The Files tree**, for courses with no modules at all.
 *
 * Nothing here re-sorts or re-groups by heuristic. Instructors arrange modules
 * however they like — ECE 3140 by week, ECE 3030 by topic — and guessing at
 * weeks would be wrong for half of them. `position` is obeyed; that is all.
 */

import type {
  CourseFile,
  CourseFolder,
  CourseModule,
  FolderNode,
  ModuleItem,
  ModuleSection,
} from "@/src/types/canvas";

/**
 * Split a module's items into subheader-introduced sections.
 *
 * Items before the first subheader go into a leading section with a `null`
 * header, which is the common case for a module that has no subheaders at all —
 * it yields exactly one section and renders as a plain list.
 *
 * Empty trailing subheaders are kept. A heading the instructor left empty is
 * information ("slides not posted yet"), not noise to tidy away.
 */
export function groupModuleItems(items: ModuleItem[]): ModuleSection[] {
  const ordered = [...items].sort((a, b) => a.position - b.position);
  const sections: ModuleSection[] = [];
  let current: ModuleSection = { header: null, items: [] };

  for (const item of ordered) {
    if (item.type === "SubHeader") {
      // Close the run in progress, but drop a leading empty one — a module
      // starting with a subheader should not render a blank section above it.
      if (current.header !== null || current.items.length > 0) sections.push(current);
      current = { header: item, items: [] };
    } else {
      current.items.push(item);
    }
  }

  if (current.header !== null || current.items.length > 0) sections.push(current);
  return sections;
}

/** Sort modules the way Canvas orders them on the Modules page. */
export function sortModules(modules: CourseModule[]): CourseModule[] {
  return [...modules].sort((a, b) => a.position - b.position);
}

/**
 * Build the Files tab tree from flat folder and file lists.
 *
 * Canvas gives folders a `parent_folder_id` and files a `folder_id`. The root is
 * the folder with no parent — usually named "course files". Folders whose parent
 * is missing from the list (permissions can hide an intermediate folder) are
 * attached to the root rather than dropped, so their files stay reachable.
 *
 * Returns `null` when there is no root folder to hang anything from.
 */
export function buildFolderTree(
  folders: CourseFolder[],
  files: CourseFile[],
): FolderNode | null {
  if (folders.length === 0) return null;

  const filesByFolder = new Map<number, CourseFile[]>();
  for (const file of files) {
    if (file.folderId === null) continue;
    const bucket = filesByFolder.get(file.folderId);
    if (bucket) bucket.push(file);
    else filesByFolder.set(file.folderId, [file]);
  }

  const nodes = new Map<number, FolderNode>(
    folders.map((folder) => [
      folder.id,
      {
        folder,
        folders: [],
        files: (filesByFolder.get(folder.id) ?? []).sort((a, b) =>
          a.displayName.localeCompare(b.displayName),
        ),
      },
    ]),
  );

  const root =
    nodes.get(folders.find((f) => f.parentFolderId === null)?.id ?? -1) ??
    // No explicit root: take the shallowest full_name as the best candidate.
    nodes.get(
      [...folders].sort(
        (a, b) => a.fullName.split("/").length - b.fullName.split("/").length,
      )[0]!.id,
    );

  if (!root) return null;

  for (const node of nodes.values()) {
    if (node === root) continue;
    const parent =
      node.folder.parentFolderId !== null
        ? nodes.get(node.folder.parentFolderId)
        : undefined;
    // An orphan goes to the root rather than vanishing with its files.
    (parent ?? root).folders.push(node);
  }

  const sortNode = (node: FolderNode): void => {
    node.folders.sort((a, b) => a.folder.name.localeCompare(b.folder.name));
    node.folders.forEach(sortNode);
  };
  sortNode(root);

  return root;
}

/** Every file in a tree, depth-first. Used by search and bulk download. */
export function flattenTree(node: FolderNode | null): CourseFile[] {
  if (!node) return [];
  return [...node.files, ...node.folders.flatMap(flattenTree)];
}

/** Total file count in a tree, for the "N files" label. */
export function countFiles(node: FolderNode | null): number {
  return flattenTree(node).length;
}
