// Browser build for the demo page (same code as the npm package; no Node APIs are used by src/index.ts).
import { build } from "esbuild";
const out = process.argv[2] || "dist/provscore.browser.js";
await build({ entryPoints: ["src/index.ts"], outfile: out, bundle: true, platform: "browser", format: "esm", target: "es2022", minify: true, legalComments: "none", logLevel: "info" });
