import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test, { after } from "node:test";

import {
  ArrolioBatchError,
  Pipeline,
  disposeWorkers,
  initArrolio,
  layoutJson,
  layoutMany,
  pooledWorkers,
  renderPdf,
  renderPdfMany,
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

async function sample(): Promise<{ xml: string; options: ArrolioOptions; digest: string }> {
  const bytes = readFileSync(wasmPath());
  const digest = await sha256Hex(bytes);
  await initArrolio(bytes, digest);
  return {
    xml: readFileSync(join(fixtures, "sample.xml"), "utf8"),
    options: { flavor: loadFlavor(fixtures, "sample") },
    digest,
  };
}

test("batch calls equal the single-document calls on every worker count", async () => {
  const { xml, options } = await sample();
  const xmls = Array.from({ length: 6 }, () => xml);
  const layout = layoutJson(xml, options);
  const pdf = renderPdf(xml, options);
  const layouts = xmls.map(() => layout);
  const pdfs = xmls.map(() => pdf);

  assert.deepEqual(await layoutMany(xmls, options, { workers: 1 }), layouts);
  assert.deepEqual(await layoutMany(xmls, options, { workers: 4 }), layouts);
  assert.deepEqual(await layoutMany(xmls, options), layouts);
  assert.deepEqual(await renderPdfMany(xmls, options, { workers: 1 }), pdfs);
  assert.deepEqual(await renderPdfMany(xmls, options, { workers: 4 }), pdfs);

  const pipeline = new Pipeline(options);
  assert.deepEqual(await pipeline.layoutJsonMany(xmls, { workers: 2 }), layouts);
  assert.deepEqual(await pipeline.renderPdfMany(xmls, { workers: 2 }), pdfs);

  assert.deepEqual(await layoutMany([], options), []);
  assert.deepEqual(await renderPdfMany([], options), []);
  assert.deepEqual(await renderPdfMany([xml], options, { workers: 8 }), [pdf]);
});

test("batch errors carry the failing document's index", async () => {
  const { xml, options } = await sample();
  for (const workers of [1, 4]) {
    await assert.rejects(
      renderPdfMany([xml, "<not-xml", xml], options, { workers }),
      (error: unknown) =>
        error instanceof ArrolioBatchError &&
        error.index === 1 &&
        /document 1/.test(error.message),
    );
  }
  await assert.rejects(
    renderPdfMany([xml], options, { workers: 0 }),
    TypeError,
  );
});

after(() => disposeWorkers())

test("idle workers are pooled across batch calls and disposed on demand", async () => {
  disposeWorkers()
  const { xml, options } = await sample()
  const xmls = Array.from({ length: 4 }, () => xml)
  const first = await renderPdfMany(xmls, options, { workers: 2 })
  assert.equal(pooledWorkers(), 2)
  const second = await renderPdfMany(xmls, options, { workers: 2 })
  assert.deepEqual(second, first)
  assert.equal(pooledWorkers(), 2)
  disposeWorkers()
  assert.equal(pooledWorkers(), 0)
  assert.deepEqual(await renderPdfMany(xmls, options, { workers: 1 }), first)
  disposeWorkers()
})

test("workers still initializing at batch end are not pooled into the next batch", async () => {
  disposeWorkers();
  const { xml, options } = await sample();
  const xmls = Array.from({ length: 6 }, () => xml);
  // A small batch pools 4 workers; a wider one reuses them and spawns 2
  // fresh workers, which may still be loading when the batch completes.
  await layoutMany(xmls, options, { workers: 4 });
  const layouts = await layoutMany(xmls, options, { workers: 6 });
  assert.equal(layouts.length, 6);
  // Reusing a pooled worker that was still initializing used to deliver a
  // late "ready" to this batch, give one channel two jobs and hang it.
  const pdfs = await renderPdfMany(xmls, options, { workers: 4 });
  assert.equal(pdfs.length, 6);
  disposeWorkers();
});
