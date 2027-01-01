# arrolio (npm)

TypeScript and WebAssembly runtime for the Arrolio paged-media engine
(https://github.com/arrolio/arrolio-ts): bundled wasm bindings,
checksum-verified loading, typed `Flavor`/`Metadata`/`ArrolioOptions`
objects, a reusable `Pipeline`, and layout, diagnostics and
PDF/SVG/HTML/EPUB rendering.

Specifications: https://www.arrolio.org/docs/

## Install

```sh
npm install arrolio
```

## Setup (Node.js)

```ts
import { Pipeline, layoutJson, renderPdf } from "arrolio";
import { initArrolioFromFile, loadFlavor } from "arrolio/node";

// Loads the wasm binary bundled with this package (optional SHA-256 check).
await initArrolioFromFile();

const flavor = loadFlavor("./flavor", "sample");

const layout = layoutJson(xml, { flavor, metadata: { title: "Sample" } });
const pdf = renderPdf(xml, { flavor, conformance: "pdfa4" }); // Uint8Array

const pipeline = new Pipeline({
  flavor,
  metadata: { title: "Sample", lang: "en" },
});
const svgs = pipeline.renderSvgPages(xml); // string[]
```

## Setup (Browser)

```ts
import { initArrolio, layoutJson } from "arrolio";

const bytes = await fetch("/arrolio_bg.wasm").then((r) => r.arrayBuffer());
await initArrolio(bytes, "<sha256 hex>");

const layout = layoutJson(xml, {
  flavor: { name: "sample", layoutSpec, adapterRules, flowRules },
});
```

WebAssembly has no filesystem: the flavor must be passed in memory through
`options.flavor`. Use `arrolio/node` for `loadFlavor(directory, name?)`,
`initArrolioFromFile(wasmPath?, expectedSha256?)` and `bundledWasmPath()`.

The raw wasm-pack bindings are available through the `arrolio/wasm` export;
the bundled binary lives at `arrolio/wasm/arrolio_bg.wasm`.

## Parallel batch (Web Workers / worker threads)

`layoutMany(xmls, options, { workers })` and `renderPdfMany(xmls, options,
{ workers })` render many documents through the same flavor on a pool of
workers — one wasm instance per Web Worker in the browser, one per
`worker_threads` worker in Node — and return the results in input order.
Each result equals the single-document call; a failing document rejects with
an `ArrolioBatchError` whose `index` is its position in the input.
`Pipeline.layoutJsonMany` / `Pipeline.renderPdfMany` do the same with the
pipeline's options. `workers` defaults to `navigator.hardwareConcurrency`
(capped at the document count); `workers: 1` runs on the calling thread.

```ts
import { initArrolio, layoutMany, renderPdfMany } from "arrolio";
await initArrolio(bytes);

const layouts = await layoutMany(xmls, { flavor }, { workers: 4 });
const pdfs = await renderPdfMany(xmls, { flavor, conformance: "pdfa4" });
```

The pool starts the worker module (`arrolio/worker`) through
`new URL("./worker.js", import.meta.url)`. Bundlers that cannot resolve a
worker URL inside `node_modules` pass `createWorker`:

```ts
await renderPdfMany(xmls, { flavor }, {
  workers: 4,
  createWorker: () =>
    new Worker(new URL("arrolio/worker", import.meta.url), { type: "module" }),
});
```

Idle workers stay pooled between batch calls (10 s TTL) so a second fan-out
reuses them instead of paying worker + wasm startup again;
`disposeWorkers()` terminates the pool and `pooledWorkers()` reports its size.

`scripts/benchmark_parallel.mjs` measures the scaling (Node, 10-core arm64,
200 copies of the two-page sample, median of 5): sequential `renderPdf`
445 docs/s, `renderPdfMany` 577 docs/s at 4 workers and 590 at 8;
`layoutMany` 754 docs/s at 4 workers — byte-identical on every path. The
sample document is tiny (about 2 ms of engine work), so the structured-clone
and scheduling overhead caps the gain; larger documents scale further.

## Options

| Option          | Type                | Wire name         |
| --------------- | ------------------- | ----------------- |
| `inputPath`     | `string`            | `input_path`      |
| `extraImageDirs`| `string[]`          | `extra_image_dirs`|
| `logoPath`      | `string`            | `logo_path`       |
| `strict`        | `boolean`           | `strict`          |
| `maxPasses`     | `number`            | `max_passes`      |
| `metadata`      | `Metadata`          | `metadata`        |
| `conformance`   | `PdfConformance`    | `conformance`     |
| `flavor`        | `Flavor`            | `flavor`          |

Unknown option keys throw a `TypeError`; engine failures throw an
`ArrolioError`.

Exports: `initArrolio`, `sha256Hex`,
`ArrolioChecksumError`, `ArrolioError`, `ArrolioBatchError`, `Flavor`,
`Metadata`, `ArrolioOptions`, `ManyOptions`, `WorkerLike`, `PdfConformance`,
`Pipeline`, `version`, `layoutJson`, `ppsJson`, `diagnosticsJson`,
`contentJson`, `renderPdf`, `renderSvgPages`, `renderHtml`, `renderEpub`,
`layoutMany`, `renderPdfMany`, `validateJson`, `detectDialect`,
`formatModelLanguage`; `arrolio/node` exports `loadFlavor`,
`bundledWasmPath` and `initArrolioFromFile`; `arrolio/worker` is the worker
entry behind the batch calls; `arrolio/wasm` exposes the raw wasm-pack
bindings.

## Wave-2 pipelines

`arrolio` also exposes the wave-2 pure-Rust document pipelines that run
inside the same wasm module:

- `renderFoPdf(foXml, options)` / `renderFoPdfReport(foXml, options)` render
  XSL-FO 1.1 XML directly to PDF (with `metadata`, `profile`,
  `emitLayoutStream`, etc.);
- `xsltTransform(xml, stylesheet, params)` runs an XSLT 1.0 stylesheet with
  top-level string `params` and the Metanorma/Xalan Java helper shim
  (`java:replaceAll`, `java:toUpperCase`, Variables state, ImageIO/Base64
  helpers), returning XSL-FO XML;
- `renderXsltPdf(xml, stylesheet, options)` /
  `renderXsltPdfReport(xml, stylesheet, options)` chain the transform into
  the FO -> PDF pipeline (`options` accepts `params` plus the same options as
  `renderFoPdf`);
- `idmlFrameJson`, `idmlFrameExport`, `idmlFramePdf`,
  `idmlFrameRoundtrip` map IDML packages to/from the frame document model
  and render through frame layout.

License: BSD-2-Clause.
