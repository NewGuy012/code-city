import { rmSync } from "node:fs";
import tailwind from "bun-plugin-tailwind";

process.env.NODE_ENV = "production";
rmSync("dist", { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: ["./index.html"],
  outdir: "./dist",
  plugins: [tailwind],
  minify: true,
  publicPath: "./",
  define: { "process.env.NODE_ENV": '"production"' },
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
