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
`ArrolioChecksumError`, `ArrolioError`, `Flavor`, `Metadata`,
`ArrolioOptions`, `PdfConformance`, `Pipeline`, `version`, `layoutJson`,
`ppsJson`, `diagnosticsJson`, `contentJson`, `renderPdf`, `renderSvgPages`,
`renderHtml`, `renderEpub`, `validateJson`, `detectDialect`,
`formatModelLanguage`; `arrolio/node` exports `loadFlavor`,
`bundledWasmPath` and `initArrolioFromFile`; `arrolio/wasm` exposes the raw
wasm-pack bindings.

License: BSD-2-Clause.
