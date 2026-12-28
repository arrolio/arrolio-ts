import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

import {
  Pipeline,
  compileCss,
  initArrolio,
  renderEpubReflowable,
  renderHtmlReflowable,
  renderWebpub,
  sha256Hex,
  type ArrolioOptions,
} from "../src/index.js";
import { loadFlavor } from "../src/node.js";

const repoRoot = process.cwd();
const fixtures = resolve(repoRoot, "test/fixtures");

function wasmPath(): string {
  if (process.env.ARROLIO_WASM_BG) {
    return resolve(process.env.ARROLIO_WASM_BG);
  }
  const candidate = resolve(repoRoot, "wasm/arrolio_bg.wasm");
  if (existsSync(candidate)) {
    return candidate;
  }
  throw new Error("arrolio_bg.wasm not found; build wasm first or set ARROLIO_WASM_BG");
}

async function sample(): Promise<{ xml: string; options: ArrolioOptions }> {
  const bytes = readFileSync(wasmPath());
  await initArrolio(bytes, await sha256Hex(bytes));
  return {
    xml: readFileSync(join(fixtures, "sample.xml"), "utf8"),
    options: { flavor: loadFlavor(fixtures, "sample") },
  };
}

test("compileCss compiles CSS Paged Media to layout_spec and diagnostics JSON", async () => {
  await sample();
  const css = "@page { size: A4; margin: 20mm; } p { font-size: 11pt; }";
  const out = compileCss(css);
  const value = JSON.parse(out) as {
    layout_spec: { schema: string; page_masters: Record<string, unknown> };
    diagnostics: { diagnostics: unknown[] };
  };
  assert.equal(value.layout_spec.schema, "arrolio.layoutspec");
  assert.ok(value.layout_spec.page_masters.body);
  assert.equal(value.diagnostics.diagnostics.length, 0);
  assert.equal(compileCss(css), out);

  const bad = JSON.parse(compileCss("p { background: red; }")) as {
    diagnostics: { diagnostics: unknown[] };
  };
  assert.ok(bad.diagnostics.diagnostics.length > 0);
});

test("streamed projections: reflowable HTML, reflowable EPUB and Web Publication manifest", async () => {
  const { xml, options } = await sample();

  const html = renderHtmlReflowable(xml, options);
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.ok(!html.includes("position: absolute"));

  const epub = renderEpubReflowable(xml, options);
  assert.equal(epub[0], 0x50);
  assert.equal(epub[1], 0x4b);

  const manifest = JSON.parse(renderWebpub(xml, options)) as {
    readingOrder: { href: string }[];
  };
  assert.equal(manifest.readingOrder[0].href, "content.xhtml");

  const pipeline = new Pipeline(options);
  assert.equal(pipeline.renderWebpub(xml), renderWebpub(xml, options));
  assert.equal(pipeline.renderHtmlReflowable(xml), html);
  assert.deepEqual(pipeline.renderEpubReflowable(xml), epub);
});
