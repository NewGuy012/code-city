import type {
  AnalyzeProgressEvent,
  HealthStatus,
  RepoSummary,
  SourceFilePayload,
  TransitBundle,
} from "./types";

export interface StaticManifest {
  mode: "static";
  schema_version: number;
  owner: string;
  repo: string;
  name?: string;
  include_source?: boolean;
  data_file: string;
  generated_at: string;
}

export type AppMode = "live" | "static";

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, init);
  if (!resp.ok) {
    let detail = `${resp.status} ${resp.statusText}`;
    try {
      const errBody = (await resp.json()) as { detail?: string };
      if (errBody?.detail) detail = errBody.detail;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(detail);
  }
  return (await resp.json()) as T;
}

export async function detectStaticBundle(): Promise<{
  mode: AppMode;
  manifest?: StaticManifest;
  bundle?: TransitBundle;
}> {
  try {
    const resp = await fetch("./data/manifest.json", { cache: "no-store" });
    const ctype = resp.headers.get("content-type") || "";
    if (!resp.ok || !ctype.includes("application/json")) {
      return { mode: "live" };
    }
    const manifest = (await resp.json()) as StaticManifest;
    if (manifest?.mode !== "static") {
      return { mode: "live" };
    }
    const dataPath = manifest.data_file ? `./${manifest.data_file}` : "./data/repo.json";
    const bundle = await requestJson<TransitBundle>(dataPath, { cache: "no-store" });
    return { mode: "static", manifest, bundle };
  } catch {
    return { mode: "live" };
  }
}

export async function getHealth(): Promise<HealthStatus> {
  return requestJson<HealthStatus>("/api/health");
}

export async function sendHeartbeat(clientId: string, closing = false): Promise<void> {
  if (closing && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    const blob = new Blob([JSON.stringify({ client_id: clientId, closing: true })], {
      type: "application/json",
    });
    navigator.sendBeacon("/api/heartbeat", blob);
    return;
  }
  await fetch("/api/heartbeat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, closing }),
  }).catch(() => {});
}

export async function listRepos(): Promise<RepoSummary[]> {
  return requestJson<RepoSummary[]>("/api/repos");
}

export async function getRepoBundle(owner: string, repo: string): Promise<TransitBundle> {
  return requestJson<TransitBundle>(
    `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
  );
}

export async function getFileSource(
  owner: string,
  repo: string,
  filePath: string,
  mode: AppMode,
  activeBundle?: TransitBundle | null,
): Promise<SourceFilePayload> {
  if (mode === "static") {
    const full = activeBundle?.bundled_sources?.[filePath];
    const fe = activeBundle?.files.find((f) => f.file_path === filePath);
    if (typeof full === "string") {
      return {
        file_path: filePath,
        abs_path: null,
        language: fe?.language ?? "other",
        content: full,
        lines: full.split("\n").length,
      };
    }
    if (activeBundle) {
      for (const ln of activeBundle.lines) {
        for (const st of ln.stops) {
          if (st.file_path === filePath && st.snippet) {
            return {
              file_path: filePath,
              abs_path: null,
              language: st.snippet.language,
              content: st.snippet.code,
              lines: st.snippet.end_line,
              is_excerpt: true,
            };
          }
          for (const ls of st.local_stops) {
            if (ls.file_path === filePath && ls.snippet) {
              return {
                file_path: filePath,
                abs_path: null,
                language: ls.snippet.language,
                content: ls.snippet.code,
                lines: ls.snippet.end_line,
                is_excerpt: true,
              };
            }
          }
        }
      }
    }
    throw new Error(
      "Full source is not bundled in this static export (re-export with `--include-source` to inspect off-line files).",
    );
  }

  return requestJson<SourceFilePayload>(
    `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/source?path=${encodeURIComponent(filePath)}`,
  );
}

export async function startAnalyze(params: {
  source: string;
  owner?: string;
  repo?: string;
  semantic?: boolean;
  llm_mode?: "auto" | "off";
}): Promise<{ job_id: string; owner: string; repo: string }> {
  return requestJson<{ job_id: string; owner: string; repo: string }>("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
}

export function subscribeJobEvents(
  jobId: string,
  onProgress: (evt: AnalyzeProgressEvent) => void,
  onDone: (evt: AnalyzeProgressEvent) => void,
  onError: (msg: string) => void,
): () => void {
  const es = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/events`);
  let finished = false;

  es.addEventListener("progress", (raw) => {
    try {
      const evt = JSON.parse((raw as MessageEvent<string>).data) as AnalyzeProgressEvent;
      onProgress(evt);
      if (evt.stage === "completed") {
        finished = true;
        es.close();
        onDone(evt);
      } else if (evt.stage === "error") {
        finished = true;
        es.close();
        onError(evt.message || "Analysis failed");
      }
    } catch {
      // ignore malformed event chunk
    }
  });

  es.onerror = () => {
    if (finished) return;
    es.close();
    // Fallback poll once in case SSE closed right after completion
    void requestJson<{
      status: string;
      error?: string | null;
      owner: string;
      repo: string;
      events: AnalyzeProgressEvent[];
    }>(`/api/jobs/${encodeURIComponent(jobId)}`)
      .then((job) => {
        if (job.status === "completed") {
          const last = job.events[job.events.length - 1] ?? {
            stage: "completed",
            message: `Completed ${job.owner}/${job.repo}`,
            percent: 100,
            owner: job.owner,
            repo: job.repo,
          };
          onDone({ ...last, owner: job.owner, repo: job.repo });
        } else if (job.status === "failed") {
          onError(job.error || "Analysis failed");
        } else {
          onError("Lost connection to analysis stream");
        }
      })
      .catch(() => onError("Lost connection to analysis stream"));
  };

  return () => {
    finished = true;
    es.close();
  };
}

export async function exportRepoBundle(
  owner: string,
  repo: string,
  includeSource = false,
): Promise<{
  output_dir: string;
  manifest_path: string;
  repo_json_path: string;
  badge_path: string;
  transit_map_path: string;
}> {
  return requestJson("/api/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ owner, repo, include_source: includeSource }),
  });
}

export async function shutdownServer(): Promise<void> {
  await requestJson<{ status: string }>("/api/shutdown", { method: "POST" });
}
