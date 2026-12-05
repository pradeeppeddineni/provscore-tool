// Converts the shared, versioned YAML files of the Python package (../src/provscore/data) to JSON for the Node build.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, "..", "..", "src", "provscore", "data");
const dst = path.join(here, "..", "src", "data");
fs.mkdirSync(dst, { recursive: true });
for (const n of ["rules", "live", "heldout_eval"]) {
  const obj = yaml.load(fs.readFileSync(path.join(src, n + ".yaml"), "utf8"));
  fs.writeFileSync(path.join(dst, n + ".json"), JSON.stringify(obj));
  console.log("data:", n + ".json");
}
