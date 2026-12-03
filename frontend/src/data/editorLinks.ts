import type { EditorKind } from "./types";

const EDITOR_STORAGE_KEY = "codemetro.preferredEditor";

export function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // storage unavailable or full
  }
}

export function loadPreferredEditor(): EditorKind {
  return readStorage(EDITOR_STORAGE_KEY) === "cursor" ? "cursor" : "vscode";
}

export function savePreferredEditor(editor: EditorKind): void {
  writeStorage(EDITOR_STORAGE_KEY, editor);
}

export function fileBasename(filePath: string): string {
  return filePath.split("/").pop() || filePath;
}

function buildEditorUri(editor: EditorKind, absPath: string, line = 1): string {
  const normalized = absPath.replace(/\\/g, "/");
  const prefixed = normalized.startsWith("/") ? normalized : `/${normalized}`;
  const encoded = prefixed
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const targetLine = Math.max(1, Math.floor(line));
  return `${editor}://file${encoded}:${targetLine}`;
}

export function buildRepoFileUri(
  editor: EditorKind,
  absPath: string | null | undefined,
  repoRoot: string | null | undefined,
  relPath: string,
  line = 1,
): string | null {
  if (absPath) return buildEditorUri(editor, absPath, line);
  if (repoRoot) {
    const base = repoRoot.replace(/\\/g, "/").replace(/\/+$/, "");
    const rel = relPath.replace(/^\/+/, "");
    return buildEditorUri(editor, `${base}/${rel}`, line);
  }
  return null;
}
