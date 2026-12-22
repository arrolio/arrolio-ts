/**
 * Node.js helpers for arrolio (`arrolio/node`): filesystem loaders for
 * flavor directories and the bundled wasm binary. Browser bundles import the
 * main entry point instead.
 */
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { initArrolio, type Flavor } from "./index.js";

/** Reads `layout_spec.yml`, `adapter_rules.yml` and `flow_rules.yml`. */
export function loadFlavor(directory: string, name?: string): Flavor {
  const path = resolve(directory);
  return {
    name: name ?? basename(path),
    layoutSpec: readFileSync(join(path, "layout_spec.yml"), "utf8"),
    adapterRules: readFileSync(join(path, "adapter_rules.yml"), "utf8"),
    flowRules: readFileSync(join(path, "flow_rules.yml"), "utf8"),
  };
}

/** Path to the wasm binary bundled with this package. */
export function bundledWasmPath(): string {
  return fileURLToPath(new URL("../wasm/arrolio_bg.wasm", import.meta.url));
}

/**
 * Reads the wasm binary from disk and initialises the engine from it.
 * Defaults to the wasm binary bundled with this package.
 */
export async function initArrolioFromFile(
  wasmPath: string = bundledWasmPath(),
  expectedSha256?: string,
): Promise<void> {
  return initArrolio(readFileSync(wasmPath), expectedSha256);
}
