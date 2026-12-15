// Bundles the browser code of client/ into public/app. Wrangler runs it before dev and deploy.

import { build } from "esbuild";
import { fileURLToPath } from "node:url";

await build({
  absWorkingDir: fileURLToPath(new URL("..", import.meta.url)),
  entryPoints: ["list", "note", "account", "admin"].map((name) => `client/pages/${name}.ts`),
  outdir: "public/app",
  bundle: true,
  format: "esm",
  target: ["es2022", "safari16"],
  minify: true,
  legalComments: "eof",
  logLevel: "warning",
});
