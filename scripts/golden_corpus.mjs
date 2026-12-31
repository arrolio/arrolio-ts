#!/usr/bin/env node
// Replays the shared cross-runtime corpus and checks golden hashes.
// Usage: node scripts/golden_corpus.mjs [CORPUS_DIR]
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  compileCss,
  initArrolio,
  layoutJson,
  ppsJson,
  renderPdf,
} from "../dist/index.js";
import { initArrolioFromFile, loadFlavor } from "../dist/node.js";

const fixtures = resolve(process.cwd(), "test/fixtures");
const wasm = process.env.ARROLIO_WASM_BG
  ? resolve(process.env.ARROLIO_WASM_BG)
  : existsSync(resolve(process.cwd(), "wasm/arrolio_bg.wasm"))
    ? resolve(process.cwd(), "wasm/arrolio_bg.wasm")
    : resolve(process.cwd(), "engine/wasm/arrolio_bg.wasm");
if (process.env.ARROLIO_WASM_BG || existsSync(wasm)) {
  await initArrolioFromFile(wasm);
} else {
  console.error("arrolio_bg.wasm not found; build wasm first");
  process.exit(2);
}
const xml = readFileSync(resolve(fixtures, "sample.xml"), "utf8");
const flavor = loadFlavor(fixtures, "sample");
const options = { flavor };
const layout = layoutJson(xml, options);
const pps = ppsJson(xml, options);
const pdf = renderPdf(xml, options);
if (layout !== layoutJson(xml, options) || pps !== ppsJson(xml, options) ||
    Buffer.compare(Buffer.from(pdf), Buffer.from(renderPdf(xml, options))) !== 0) {
  console.error("artifacts are not deterministic");
  process.exit(1);
}
function digest(data) {
  return createHash("sha256").update(data).digest("hex");
}
const corpus = process.argv[2] || process.env.ARROLIO_CROSS_RUNTIME_DIR;
const manifestPath = corpus ? resolve(corpus, "golden/manifest.json") : null;
if (manifestPath && existsSync(manifestPath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const expected = manifest.cases?.normal ?? {};
  const actual = { layout: digest(layout), pps: digest(pps), pdf: digest(Buffer.from(pdf)) };
  const failures = Object.keys(actual).filter((key) => expected[key] !== actual[key]);
  if (failures.length) {
    console.error(`golden mismatch for normal case: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("cross-runtime golden match: normal");
} else {
  console.log("cross-runtime golden manifest not supplied; determinism OK");
}
if (!compileCss("@page { size: A4; }").includes("arrolio.layoutspec")) {
  console.error("compileCss did not return a layout spec");
  process.exit(1);
}
