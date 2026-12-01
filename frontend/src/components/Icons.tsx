import type { CSSProperties } from "react";

type NodeSpec =
  | readonly ["p", string]
  | readonly ["c", number, number, number]
  | readonly ["r", number, number, number, number, number?]
  | readonly ["l", number, number, number, number];

const ICONS = {
  AlertTriangle: [
    ["p", "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"],
    ["p", "M12 9v4"],
    ["p", "M12 17h.01"],
  ],
  ArrowDown: [
    ["p", "M12 5v14"],
    ["p", "m19 12-7 7-7-7"],
  ],
  ArrowLeft: [
    ["p", "m12 19-7-7 7-7"],
    ["p", "M19 12H5"],
  ],
  ArrowRight: [
    ["p", "M5 12h14"],
    ["p", "m12 5 7 7-7 7"],
  ],
  ArrowRightLeft: [
    ["p", "m16 3 4 4-4 4"],
    ["p", "M20 7H4"],
    ["p", "m8 21-4-4 4-4"],
    ["p", "M4 17h16"],
  ],
  ArrowUp: [
    ["p", "m5 12 7-7 7 7"],
    ["p", "M12 19V5"],
  ],
  Check: [["p", "M20 6 9 17l-5-5"]],
  CheckCircle2: [
    ["c", 12, 12, 10],
    ["p", "m16 9-5.5 5.5L8 12"],
  ],
  ChevronDown: [["p", "m6 9 6 6 6-6"]],
  ChevronRight: [["p", "m9 18 6-6-6-6"]],
  Copy: [
    ["r", 8, 8, 14, 14, 2],
    ["p", "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"],
  ],
  Download: [
    ["p", "M12 15V3"],
    ["p", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"],
    ["p", "m7 10 5 5 5-5"],
  ],
  ExternalLink: [
    ["p", "M15 3h6v6"],
    ["p", "M10 14 21 3"],
    ["p", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"],
  ],
  FileCode2: [
    [
      "p",
      "M4 12.15V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.706.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2h-3.35",
    ],
    ["p", "M14 2v5a1 1 0 0 0 1 1h5"],
    ["p", "m5 16-3 3 3 3"],
    ["p", "m9 22 3-3-3-3"],
  ],
  Flame: [
    [
      "p",
      "M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4",
    ],
  ],
  FolderGit2: [
    ["p", "M18 19a5 5 0 0 1-5-5v8"],
    [
      "p",
      "M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5",
    ],
    ["c", 13, 12, 2],
    ["c", 20, 19, 2],
  ],
  FolderTree: [
    [
      "p",
      "M20 10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2.5a1 1 0 0 1-.8-.4l-.9-1.2A1 1 0 0 0 15 3h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z",
    ],
    [
      "p",
      "M20 21a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-2.9a1 1 0 0 1-.88-.55l-.42-.85a1 1 0 0 0-.92-.6H13a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z",
    ],
    ["p", "M3 5a2 2 0 0 0 2 2h3"],
    ["p", "M3 3v13a2 2 0 0 0 2 2h3"],
  ],
  GitCommitHorizontal: [
    ["c", 12, 12, 3],
    ["l", 3, 12, 9, 12],
    ["l", 15, 12, 21, 12],
  ],
  Layers: [
    [
      "p",
      "M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z",
    ],
    ["p", "M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"],
    ["p", "M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"],
  ],
  Loader2: [["p", "M21 12a9 9 0 1 1-6.219-8.56"]],
  MapPin: [
    [
      "p",
      "M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0",
    ],
    ["c", 12, 10, 3],
  ],
  Maximize2: [
    ["p", "M15 3h6v6"],
    ["p", "m21 3-7 7"],
    ["p", "m3 21 7-7"],
    ["p", "M9 21H3v-6"],
  ],
  Minimize2: [
    ["p", "m14 10 7-7"],
    ["p", "M20 10h-6V4"],
    ["p", "m3 21 7-7"],
    ["p", "M4 14h6v6"],
  ],
  MoreHorizontal: [
    ["c", 12, 12, 1],
    ["c", 19, 12, 1],
    ["c", 5, 12, 1],
  ],
  Plus: [
    ["p", "M5 12h14"],
    ["p", "M12 5v14"],
  ],
  Power: [
    ["p", "M12 2v10"],
    ["p", "M18.4 6.6a9 9 0 1 1-12.77.04"],
  ],
  Repeat: [
    ["p", "m17 2 4 4-4 4"],
    ["p", "M3 11v-1a4 4 0 0 1 4-4h14"],
    ["p", "m7 22-4-4 4-4"],
    ["p", "M21 13v1a4 4 0 0 1-4 4H3"],
  ],
  RotateCcw: [
    ["p", "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"],
    ["p", "M3 3v5h5"],
  ],
  Route: [
    ["p", "M9 5h8.5a1 1 0 010 7h-11a1 1 0 000 7H15"],
    ["c", 18, 19, 3],
    ["c", 6, 5, 3],
  ],
  Search: [
    ["p", "m21 21-4.34-4.34"],
    ["c", 11, 11, 8],
  ],
  Sparkles: [
    [
      "p",
      "M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z",
    ],
    ["p", "M20 2v4"],
    ["p", "M22 4h-4"],
    ["c", 4, 20, 2],
  ],
  TestTube2: [
    ["p", "M21 7 6.82 21.18a2.83 2.83 0 0 1-3.99-.01a2.83 2.83 0 0 1 0-4L17 3"],
    ["p", "m16 2 6 6"],
    ["p", "M12 16H4"],
  ],
  TrainFront: [
    ["p", "M8 3.1V7a4 4 0 0 0 8 0V3.1"],
    ["p", "m9 15-1-1"],
    ["p", "m15 15 1-1"],
    ["p", "M9 19c-2.8 0-5-2.2-5-5v-4a8 8 0 0 1 16 0v4c0 2.8-2.2 5-5 5Z"],
    ["p", "m8 19-2 3"],
    ["p", "m16 19 2 3"],
  ],
  Users: [
    ["p", "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"],
    ["p", "M16 3.128a4 4 0 0 1 0 7.744"],
    ["p", "M22 21v-2a4 4 0 0 0-3-3.87"],
    ["c", 9, 7, 4],
  ],
  X: [
    ["p", "M18 6 6 18"],
    ["p", "m6 6 12 12"],
  ],
  ZoomIn: [
    ["c", 11, 11, 8],
    ["l", 21, 21, 16.65, 16.65],
    ["l", 11, 8, 11, 14],
    ["l", 8, 11, 14, 11],
  ],
  ZoomOut: [
    ["c", 11, 11, 8],
    ["l", 21, 21, 16.65, 16.65],
    ["l", 8, 11, 14, 11],
  ],
} as const satisfies Record<string, readonly NodeSpec[]>;

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  className,
  style,
}: {
  name: IconName;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={style}
    >
      {ICONS[name].map((node, i) => {
        if (node[0] === "p") return <path key={i} d={node[1]} />;
        if (node[0] === "c") return <circle key={i} cx={node[1]} cy={node[2]} r={node[3]} />;
        if (node[0] === "r") {
          return (
            <rect key={i} x={node[1]} y={node[2]} width={node[3]} height={node[4]} rx={node[5]} />
          );
        }
        return <line key={i} x1={node[1]} y1={node[2]} x2={node[3]} y2={node[4]} />;
      })}
    </svg>
  );
}
