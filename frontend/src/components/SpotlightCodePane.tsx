import { useEffect, useMemo, useRef, useState } from "react";
import { type AppMode, getFileSource } from "../data/apiClient";
import { type CodeTokenKind, tokenizeCodeLines } from "../data/codeHighlight";
import { buildRepoFileUri } from "../data/editorLinks";
import type {
  BlastRadiusResult,
  CodeWindow,
  EditorKind,
  SourceFilePayload,
  TransitBundle,
} from "../data/types";
import { Icon } from "./Icons";

interface SpotlightCodePaneProps {
  bundle: TransitBundle;
  mode: AppMode;
  editor: EditorKind;
  lineColor: string;
  targetFile: string;
  targetTitle: string;
  highlightStart: number;
  highlightEnd: number;
  snippet: CodeWindow | null;
  blastRadius: BlastRadiusResult | null;
  onToggleBlastRadius: (filePath: string) => void;
  onInspectFile?: (filePath: string) => void;
}

const TOKEN_CLASSES: Record<CodeTokenKind, string> = {
  plain: "text-slate-200",
  keyword: "text-cyan-300 font-medium",
  string: "text-emerald-300",
  comment: "text-slate-500 italic",
  number: "text-amber-300",
  type: "text-violet-300",
};

export function SpotlightCodePane({
  bundle,
  mode,
  editor,
  lineColor,
  targetFile,
  targetTitle,
  highlightStart,
  highlightEnd,
  snippet,
  blastRadius,
  onToggleBlastRadius,
  onInspectFile,
}: SpotlightCodePaneProps) {
  const [fullSource, setFullSource] = useState<SourceFilePayload | null>(null);
  const [viewFullFile, setViewFullFile] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const highlightAnchorRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setSourceError(null);
    setFullSource(null);
    setViewFullFile(snippet === null);

    void getFileSource(bundle.repo.owner, bundle.repo.repo, targetFile, mode, bundle)
      .then((payload) => {
        if (!cancelled) {
          setFullSource(payload);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setSourceError(err instanceof Error ? err.message : "Could not load source");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [bundle, mode, targetFile, snippet]);

  const activeContent = useMemo(() => {
    if (viewFullFile && fullSource) {
      return {
        code: fullSource.content,
        language: fullSource.language,
        startLine: 1,
      };
    }
    if (snippet) {
      return {
        code: snippet.code,
        language: snippet.language,
        startLine: snippet.start_line,
      };
    }
    if (fullSource) {
      return {
        code: fullSource.content,
        language: fullSource.language,
        startLine: 1,
      };
    }
    return null;
  }, [viewFullFile, fullSource, snippet]);

  const tokenizedLines = useMemo(() => {
    if (!activeContent) return [];
    return tokenizeCodeLines(activeContent.code, activeContent.language);
  }, [activeContent]);

  useEffect(() => {
    const el = highlightAnchorRef.current;
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [targetFile, highlightStart, viewFullFile, tokenizedLines.length]);

  const editorUri = buildRepoFileUri(
    editor,
    fullSource?.abs_path,
    mode === "live" ? bundle.repo.source : null,
    targetFile,
    highlightStart,
  );
  const isBlastActive = blastRadius?.targetFile === targetFile;

  const handleCopy = () => {
    if (!activeContent || !navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(activeContent.code)
      .then(() => {
        setCopied(true);
        if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => {});
  };

  return (
    <div className="h-full w-full min-w-0 flex flex-col bg-[#080d18] border-l border-slate-800/90 overflow-hidden">
      <div className="shrink-0 border-b border-slate-800/90 bg-slate-950/90 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 max-w-full flex items-center gap-2">
          <Icon name="FileCode2" className="w-4 h-4 text-cyan-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">{targetTitle}</div>
            <div className="font-mono text-[11px] text-slate-400 truncate">
              {targetFile}
              <span className="text-slate-600"> : </span>
              <span className="text-cyan-300">
                L{highlightStart}–{highlightEnd}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
          {snippet && fullSource && !fullSource.is_excerpt && (
            <button
              type="button"
              onClick={() => setViewFullFile((v) => !v)}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 hover:text-white transition"
              title={viewFullFile ? "Show focused snippet" : "Expand full file"}
            >
              <Icon name={viewFullFile ? "Minimize2" : "Maximize2"} className="w-3 h-3" />
              {viewFullFile ? "Focused" : "Full File"}
            </button>
          )}

          <button
            type="button"
            onClick={() => onToggleBlastRadius(targetFile)}
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-1 text-[11px] font-medium transition ${
              isBlastActive
                ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                : "border-slate-700/80 bg-slate-900 text-slate-300 hover:text-white"
            }`}
            title="Inspect Blast Radius for this file"
          >
            <Icon name="Flame" className="w-3 h-3 text-amber-400" />
            <span>
              {isBlastActive && blastRadius
                ? `${blastRadius.upstreamFiles.length}↑ · ${blastRadius.downstreamFiles.length}↓`
                : "Blast Radius"}
            </span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            disabled={!activeContent}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-700/80 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 hover:text-white disabled:opacity-40 transition"
            title="Copy visible code"
          >
            <Icon
              name={copied ? "Check" : "Copy"}
              className={copied ? "w-3 h-3 text-emerald-400" : "w-3 h-3"}
            />
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>

          {editorUri && (
            <a
              href={editorUri}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25 transition"
              title={`Open ${targetFile}:${highlightStart} in ${editor === "vscode" ? "VS Code" : "Cursor"}`}
            >
              <Icon name="ExternalLink" className="w-3 h-3" />
              <span>Open in {editor === "vscode" ? "VS Code" : "Cursor"}</span>
            </a>
          )}
        </div>
      </div>

      {isBlastActive && blastRadius && (
        <div className="shrink-0 border-b border-amber-500/25 bg-amber-950/20 px-4 py-2 text-[11px] flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="font-semibold text-amber-300">Blast Radius:</span>
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-amber-200/90">Callers ({blastRadius.upstreamFiles.length}):</span>
            {blastRadius.upstreamFiles.length === 0 ? (
              <span className="text-slate-400">none</span>
            ) : (
              blastRadius.upstreamFiles.slice(0, 5).map((fp) => (
                <button
                  key={`up-${fp}`}
                  type="button"
                  onClick={() => onInspectFile?.(fp)}
                  className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10.5px] text-amber-100 hover:border-amber-400 hover:bg-amber-500/20 transition"
                  title={`Inspect ${fp}`}
                >
                  {fp.split("/").pop() || fp}
                </button>
              ))
            )}
            {blastRadius.upstreamFiles.length > 5 && (
              <span className="text-amber-300/75">+{blastRadius.upstreamFiles.length - 5}</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-rose-200/90">
              Downstream ({blastRadius.downstreamFiles.length}):
            </span>
            {blastRadius.downstreamFiles.length === 0 ? (
              <span className="text-slate-400">none</span>
            ) : (
              blastRadius.downstreamFiles.slice(0, 5).map((fp) => (
                <button
                  key={`dn-${fp}`}
                  type="button"
                  onClick={() => onInspectFile?.(fp)}
                  className="rounded border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10.5px] text-rose-100 hover:border-rose-400 hover:bg-rose-500/20 transition"
                  title={`Inspect ${fp}`}
                >
                  {fp.split("/").pop() || fp}
                </button>
              ))
            )}
            {blastRadius.downstreamFiles.length > 5 && (
              <span className="text-rose-300/75">+{blastRadius.downstreamFiles.length - 5}</span>
            )}
          </div>
          {blastRadius.linkedTests.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-emerald-300">Tests ({blastRadius.linkedTests.length}):</span>
              {blastRadius.linkedTests.slice(0, 3).map((fp) => (
                <button
                  key={`tst-${fp}`}
                  type="button"
                  onClick={() => onInspectFile?.(fp)}
                  className="rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10.5px] text-emerald-100 hover:border-emerald-400 hover:bg-emerald-500/20 transition"
                  title={`Inspect ${fp}`}
                >
                  {fp.split("/").pop() || fp}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex-1 min-w-0 overflow-auto metro-scrollbar p-2 font-mono text-[12.5px] leading-[1.6]">
        {!activeContent ? (
          <div className="p-6 text-center text-xs text-slate-400">
            {sourceError || "Loading source code..."}
          </div>
        ) : (
          <div className="min-w-max">
            {tokenizedLines.map((tokens, idx) => {
              const lineNo = activeContent.startLine + idx;
              const isSpotlight = lineNo >= highlightStart && lineNo <= highlightEnd;
              const isAnchor = lineNo === highlightStart;

              return (
                <div
                  key={lineNo}
                  ref={isAnchor ? highlightAnchorRef : undefined}
                  className={`flex items-start rounded-r px-2 transition-opacity duration-200 ${
                    isSpotlight ? "bg-slate-800/55 opacity-100" : "opacity-45 hover:opacity-85"
                  }`}
                  style={
                    isSpotlight
                      ? { borderLeft: `3px solid ${lineColor}` }
                      : { borderLeft: "3px solid transparent" }
                  }
                >
                  <span
                    className={`w-11 shrink-0 select-none pr-3 text-right tabular-nums text-[11px] ${
                      isSpotlight ? "text-slate-300 font-semibold" : "text-slate-600"
                    }`}
                  >
                    {lineNo}
                  </span>
                  <pre className="whitespace-pre flex-1">
                    {tokens.length === 0
                      ? " "
                      : tokens.map((tok, tIdx) => (
                          <span key={tIdx} className={TOKEN_CLASSES[tok.kind]}>
                            {tok.text}
                          </span>
                        ))}
                  </pre>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
