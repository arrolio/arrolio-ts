// Stages the built wasm artifacts for the compiled test tree.
// `tsconfig.test.json` emits src/ under dist-test/src/, so its relative
// `../wasm/arrolio.js` import resolves to dist-test/wasm/.
import { cpSync, existsSync, mkdirSync } from "node:fs";

const dest = process.argv[2] ?? "dist-test/wasm";
if (!existsSync("wasm/arrolio_bg.wasm")) {
  console.error("wasm/arrolio_bg.wasm not found; build the wasm bindings first");
  process.exit(1);
}
mkdirSync(dest, { recursive: true });
cpSync("wasm", dest, { recursive: true });
