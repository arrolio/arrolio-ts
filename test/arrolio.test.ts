import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

import {
  ArrolioChecksumError,
  contentJson,
  detectDialect,
  diagnosticsJson,
  initArrolio,
  layoutJson,
  ppsJson,
  renderEpub,
  renderHtml,
  renderPdf,
  renderSvgPages,
  sha256Hex,
  validateJson,
  version,
} from "../src/index.js";

const repoRoot = process.cwd();
const fixtures = resolve(repoRoot, "test/fixtures");

function wasmPath(): string {
  if (process.env.ARROLIO_WASM_BG) {
    return resolve(process.env.ARROLIO_WASM_BG);
  }
  const candidates = [
    resolve(repoRoot, "node_modules/@arrolio/wasm/arrolio_bg.wasm"),
    resolve(repoRoot, "engine/wasm/arrolio_bg.wasm"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error("arrolio_bg.wasm not found; build wasm first or set ARROLIO_WASM_BG");
}

function readFlavor(name: string): string {
  return readFileSync(join(fixtures, name), "utf8");
}

test("checksum verification rejects a wrong digest", async () => {
  const bytes = readFileSync(wasmPath());
  const wrong = "0".repeat(64);
  await assert.rejects(
    initArrolio(bytes, wrong),
    (error: unknown) =>
      error instanceof ArrolioChecksumError &&
      (error as Error).message.includes(wrong),
  );
  await assert.rejects(async () => version(), /call initArrolio/);
});

test("engine round trip over the wasm module", async () => {
  const bytes = readFileSync(wasmPath());
  const digest = await sha256Hex(bytes);
  await initArrolio(bytes, digest);

  assert.ok(version().length > 0);

  const xml = readFileSync(join(fixtures, "sample.xml"), "utf8");
  const options = JSON.stringify({
    flavor: {
      name: "sample",
      layout_spec: readFlavor("layout_spec.yml"),
      adapter_rules: readFlavor("adapter_rules.yml"),
      flow_rules: readFlavor("flow_rules.yml"),
    },
  });

  const layout = layoutJson(xml, "", options);
  assert.match(layout, /"schema": "arrolio\.psm"/);

  assert.ok(ppsJson(xml, "", options).length > 0);
  assert.match(diagnosticsJson(xml, "", options), /arrolio\.diagnostics/);
  assert.match(contentJson(xml, "", options), /arrolio\.content/);

  const pdf = renderPdf(xml, "", options);
  assert.ok(pdf instanceof Uint8Array);
  assert.equal(Buffer.from(pdf.subarray(0, 5)).toString("latin1"), "%PDF-");

  const svgs = renderSvgPages(xml, "", options);
  assert.ok(svgs.length > 0);
  assert.match(svgs[0], /<svg/);

  assert.match(renderHtml(xml, "", options), /<html/);

  const epub = renderEpub(xml, "", options);
  assert.equal(Buffer.from(epub.subarray(0, 2)).toString("latin1"), "PK");

  const summary = validateJson(
    JSON.stringify({
      schema: "arrolio.content",
      schema_version: "0.1.0",
      meta: {},
      body: [],
    }),
  );
  assert.match(summary, /"kind":"content"/);

  assert.equal(detectDialect("psm\n"), "psm");
});
