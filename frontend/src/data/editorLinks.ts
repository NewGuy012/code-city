import type { EditorKind } from "./types";

const EDITOR_STORAGE_KEY = "codemetro.preferredEditor";

export function loadPreferredEditor(): EditorKind {
  try {
    const raw = window.localStorage.getItem(EDITOR_STORAGE_KEY);
    return raw === "cursor" ? "cursor" : "vscode";
  } catch {
    return "vscode";
  }
}

export function savePreferredEditor(editor: EditorKind): void {
  try {
    window.localStorage.setItem(EDITOR_STORAGE_KEY, editor);
  } catch {
    // ignore storage quota errors
  }
}

export function buildEditorUri(editor: EditorKind, absPath: string, line = 1): string {
  const normalized = absPath.replace(/\\/g, "/");
  const prefixed = normalized.startsWith("/") ? normalized : `/${normalized}`;
  const encoded = encodeURI(prefixed);
  const targetLine = Math.max(1, Math.floor(line));
  return `${editor}://file${encoded}:${targetLine}`;
}
