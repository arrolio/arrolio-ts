# arrolio-ts

TypeScript runtime for the Arrolio paged-media engine
(https://github.com/arrolio/arrolio-ts) over `@arrolio/wasm`:
checksum-verified wasm loading, typed `Flavor`/`Metadata`/`ArrolioOptions`
objects, a reusable `Pipeline`, and layout, diagnostics and
PDF/SVG/HTML/EPUB rendering.

Specifications: https://www.arrolio.org/docs/

## Setup (Node.js)

```ts
import { Pipeline, initArrolioFromFile, layoutJson, renderPdf } from "arrolio-ts";
import { loadFlavor } from "arrolio-ts/node";

// Verify the wasm artifact's SHA-256 before initialising.
await initArrolioFromFile(
  "./node_modules/@arrolio/wasm/arrolio_bg.wasm",
  "<sha256 hex>",
);

const flavor = loadFlavor("./flavor", "sample");
const options = { conformance: "pdfa4", metadata: { title: "Sample" } } as const;

const layout = layoutJson(xml, { flavor, ...options }); // string (PSM layout.json)
const pdf = renderPdf(xml, { flavor, ...options });     // Uint8Array

const pipeline = new Pipeline({
  flavor,
  metadata: { title: "Sample", lang: "en" },
});
const svgs = pipeline.renderSvgPages(xml); // string[]
```

## Setup (Browser)

```ts
import { initArrolio, layoutJson } from "arrolio-ts";

const bytes = await fetch("/arrolio_bg.wasm").then((r) => r.arrayBuffer());
await initArrolio(bytes, "<sha256 hex>");

const layout = layoutJson(xml, {
  flavor: { name: "sample", layoutSpec, adapterRules, flowRules },
});
```

WebAssembly has no filesystem: the flavor must be passed in memory through
`options.flavor`. Use `arrolio-ts/node` for `loadFlavor(directory, name?)`
and `initArrolioFromFile(wasmPath, expectedSha256?)`.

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

Exports: `initArrolio`, `initArrolioFromFile`, `loadFlavor`, `sha256Hex`,
`ArrolioChecksumError`, `ArrolioError`, `Flavor`, `Metadata`,
`ArrolioOptions`, `PdfConformance`, `Pipeline`, `version`, `layoutJson`,
`ppsJson`, `diagnosticsJson`, `contentJson`, `renderPdf`, `renderSvgPages`,
`renderHtml`, `renderEpub`, `validateJson`, `detectDialect`,
`formatModelLanguage`.

License: BSD-2-Clause.
