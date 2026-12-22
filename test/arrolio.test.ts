import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

import {
  ArrolioChecksumError,
  ArrolioError,
  Pipeline,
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
  type ArrolioOptions,
} from "../src/index.js";
import { initArrolioFromFile, loadFlavor } from "../src/node.js";

const repoRoot = process.cwd();
const fixtures = resolve(repoRoot, "test/fixtures");

function wasmPath(): string {
  if (process.env.ARROLIO_WASM_BG) {
    return resolve(process.env.ARROLIO_WASM_BG);
  }
  const candidates = [
    resolve(repoRoot, "wasm/arrolio_bg.wasm"),
    resolve(repoRoot, "engine/wasm/arrolio_bg.wasm"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error("arrolio_bg.wasm not found; build wasm first or set ARROLIO_WASM_BG");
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

test("option validation rejects unknown keys and missing flavor", async () => {
  const bytes = readFileSync(wasmPath());
  await initArrolio(bytes);
  assert.throws(
    () =>
      layoutJson("<doc/>", {
        flavor: {
          layoutSpec: "",
          adapterRules: "",
          flowRules: "",
        },
        strict: "yes",
      } as unknown as ArrolioOptions),
    (error: unknown) =>
      error instanceof TypeError && /options.strict must be a boolean/.test((error as Error).message),
  );
  assert.throws(
    () =>
      layoutJson("<doc/>", {
        flavor: {
          layoutSpec: "",
          adapterRules: "",
          flowRules: "",
        },
        bogus: true,
      } as unknown as ArrolioOptions),
    (error: unknown) =>
      error instanceof TypeError && /unknown option 'bogus'/.test((error as Error).message),
  );
  assert.throws(
    () => layoutJson("<doc/>", {} as unknown as ArrolioOptions),
    (error: unknown) =>
      error instanceof TypeError && /options\.flavor is required/.test((error as Error).message),
  );
  assert.throws(
    () =>
      layoutJson("<doc/>", {
        flavor: loadFlavor(fixtures),
        conformance: "pdfx",
      } as unknown as ArrolioOptions),
    (error: unknown) => error instanceof ArrolioError && /conformance/.test((error as Error).message),
  );
});

test("engine round trip over the wasm module", async () => {
  const bytes = readFileSync(wasmPath());
  const digest = await sha256Hex(bytes);
  await initArrolio(bytes, digest);

  assert.ok(version().length > 0);

  const xml = readFileSync(join(fixtures, "sample.xml"), "utf8");
  const flavor = loadFlavor(fixtures, "sample");
  const options: ArrolioOptions = { flavor };

  const layout = layoutJson(xml, options);
  assert.match(layout, /"schema": "arrolio\.psm"/);

  assert.ok(ppsJson(xml, options).length > 0);
  assert.match(diagnosticsJson(xml, options), /arrolio\.diagnostics/);
  assert.match(contentJson(xml, options), /arrolio\.content/);

  const pdf = renderPdf(xml, options);
  assert.ok(pdf instanceof Uint8Array);
  assert.equal(Buffer.from(pdf.subarray(0, 5)).toString("latin1"), "%PDF-");

  const svgs = renderSvgPages(xml, options);
  assert.ok(svgs.length > 0);
  assert.match(svgs[0], /<svg/);

  assert.match(renderHtml(xml, options), /<html/);

  const epub = renderEpub(xml, options);
  assert.equal(Buffer.from(epub.subarray(0, 2)).toString("latin1"), "PK");

  const pipeline = new Pipeline({ flavor, metadata: { title: "Sample" } });
  assert.match(pipeline.layoutJson(xml), /"schema": "arrolio\.psm"/);
  assert.ok(pipeline.ppsJson(xml).length > 0);
  assert.match(pipeline.diagnosticsJson(xml), /arrolio\.diagnostics/);
  assert.match(pipeline.contentJson(xml), /arrolio\.content/);
  assert.equal(
    Buffer.from(pipeline.renderPdf(xml).subarray(0, 5)).toString("latin1"),
    "%PDF-",
  );
  assert.ok(pipeline.renderSvgPages(xml).length > 0);
  assert.match(pipeline.renderHtml(xml), /<html/);
  assert.equal(
    Buffer.from(pipeline.renderEpub(xml).subarray(0, 2)).toString("latin1"),
    "PK",
  );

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

test("initialises from a wasm file path", async () => {
  await initArrolioFromFile(wasmPath());
  assert.ok(version().length > 0);
});

test("initialises from the bundled wasm file", async () => {
  await initArrolioFromFile();
  assert.ok(version().length > 0);
});
