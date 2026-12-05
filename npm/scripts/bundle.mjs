import { build } from "esbuild";
const common = { bundle: true, platform: "node", target: "node20", format: "esm", legalComments: "none", logLevel: "info" };
await build({ ...common, entryPoints: ["src/cli.ts"], outfile: "dist/cli.js", banner: { js: "#!/usr/bin/env node" } });
await build({ ...common, entryPoints: ["src/index.ts"], outfile: "dist/index.js" });
