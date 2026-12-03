export type RepoKind = "fullstack" | "web_api" | "cli" | "frontend" | "library";

export type StationRole = "entry" | "handler" | "service" | "data" | "ui" | "seam" | "output";

export type EdgeKind = "call" | "import" | "http_seam" | "test_link";

export type LocalRelation = "helper" | "data_model" | "test" | "callee";

export type EditorKind = "vscode" | "cursor";

export type MapLens = "flow" | "hotspots" | "bus_factor" | "tests";

export interface GitSignals {
  churn_90d: number;
  bugfix_commits_90d: number;
  distinct_authors_90d: number;
  cochange_files: string[];
}

export interface SymbolNode {
  id: string;
  file_path: string;
  name: string;
  kind: string;
  exported: boolean;
  start_line: number;
  end_line: number;
  signature: string;
  doc: string;
}

export interface CallEdge {
  source_symbol: string;
  target_symbol: string;
  source_file: string;
  target_file: string;
  kind: EdgeKind;
  line: number;
  label: string;
}

export interface CodeWindow {
  file_path: string;
  language: string;
  start_line: number;
  end_line: number;
  highlight_start: number;
  highlight_end: number;
  code: string;
}

export interface LocalStop {
  symbol_id: string;
  file_path: string;
  name: string;
  kind: string;
  relation: LocalRelation;
  start_line: number;
  end_line: number;
  summary: string;
  snippet: CodeWindow | null;
}

export interface StationStop {
  id: string;
  step_index: number;
  title: string;
  file_path: string;
  symbol_id: string | null;
  symbol_name: string;
  start_line: number;
  end_line: number;
  role: StationRole;
  input_summary: string;
  transform_summary: string;
  output_summary: string;
  narrative: string;
  edge_to_next: string | null;
  local_stops: LocalStop[];
  snippet: CodeWindow | null;
  git_signals: GitSignals;
}

export interface TransitLine {
  id: string;
  name: string;
  code: string;
  color: string;
  summary: string;
  trigger: string;
  stops: StationStop[];
}

export interface FileEntry {
  file_path: string;
  language: string;
  sloc: number;
  symbol_count: number;
  is_test: boolean;
  summary: string;
  line_ids: string[];
  imports: string[];
  imported_by: string[];
  git_signals: GitSignals;
  symbols: SymbolNode[];
}

export interface RepoSummary {
  owner: string;
  repo: string;
  name: string;
  source: string;
  commit_sha: string;
  committed_at: string;
  analyzed_at: string;
  repo_kind: RepoKind;
  overview: string;
  total_files: number;
  total_sloc: number;
  line_count: number;
  station_count: number;
  language_breakdown: Record<string, number>;
}

export interface TransitBundle {
  schema_version: number;
  repo: RepoSummary;
  lines: TransitLine[];
  files: FileEntry[];
  edges: CallEdge[];
  llm_source: string;
  llm_model: string | null;
  bundled_sources: Record<string, string> | null;
}

export interface SourceFilePayload {
  file_path: string;
  abs_path: string | null;
  language: string;
  content: string;
  lines: number;
  is_excerpt?: boolean;
}

export interface HealthStatus {
  status: string;
  product: string;
  auto_exit: boolean;
  active_clients: number;
  llm_enabled: boolean;
  llm_provider: string | null;
  llm_model: string | null;
}

export interface AnalyzeProgressEvent {
  stage: string;
  message: string;
  percent: number;
  owner?: string;
  repo?: string;
}

export interface BlastRadiusResult {
  targetFile: string;
  upstreamDepths: Record<string, number>;
  downstreamDepths: Record<string, number>;
  upstreamFiles: string[];
  downstreamFiles: string[];
  affectedLineIds: string[];
  linkedTests: string[];
}

export interface RouteHop {
  fromFile: string;
  toFile: string;
  kind: EdgeKind;
  label: string;
  line: number;
}

export interface RouteResult {
  fromFile: string;
  toFile: string;
  directed: boolean;
  hops: RouteHop[];
}

export interface RepoDiffPayload {
  available: boolean;
  reason?: string;
  base: string;
  resolved_base: string;
  branch: string;
  head_sha: string;
  analyzed_sha: string;
  is_stale: boolean;
  suggested_bases: string[];
  changed_files: string[];
}

export interface DiffImpactResult {
  changedFiles: string[];
  indexedChangedFiles: string[];
  unindexedChangedFiles: string[];
  impactedUpstreamFiles: string[];
  affectedLineIds: string[];
  affectedHubIds: string[];
  linkedTests: string[];
}

export interface StationMetricSummary {
  filePath: string;
  churn90d: number;
  bugfix90d: number;
  authors90d: number;
  testCount: number;
  hotspotScore: number;
  isSingleAuthor: boolean;
}
