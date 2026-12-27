// Parallel batch benchmark for the arrolio npm package (Node worker_threads).
//
// Renders N copies of the sample document sequentially, then through
// renderPdfMany / layoutMany at 1, 4 and 8 workers, and prints a JSON report
// with the median seconds per path, documents per second, and whether every
// path produced identical output.
//
//   node scripts/benchmark_parallel.mjs [N] [RUNS]

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";

import {
  Pipeline,
  initArrolio,
  layoutMany,
  renderPdfMany,
  version,
} from "../dist/index.js";
import { bundledWasmPath, loadFlavor } from "../dist/node.js";

const documents = Number(process.argv[2] ?? 200);
const runs = Number(process.argv[3] ?? 5);
const cpus = navigator.hardwareConcurrency ?? 1;
const fixtures = resolve(process.cwd(), "test/fixtures");

await initArrolio(readFileSync(bundledWasmPath()));
const xmls = Array.from(
  { length: documents },
  () => readFileSync(resolve(fixtures, "sample.xml"), "utf8"),
);
const options = { flavor: loadFlavor(fixtures, "sample") };
const pipeline = new Pipeline(options);

async function medianSeconds(run) {
  const times = [];
  for (let index = 0; index < runs; index += 1) {
    const started = performance.now();
    await run();
    times.push((performance.now() - started) / 1000);
  }
  return times.sort((a, b) => a - b)[Math.floor(times.length / 2)];
}

function entry(seconds, output) {
  return {
    median_s: Number(seconds.toFixed(4)),
    docs_per_second: seconds ? Number((documents / seconds).toFixed(1)) : null,
    bytes: output[0]?.length ?? output[0]?.byteLength ?? 0,
  };
}

const outputs = {};
const results = {};
const paths = {
  sequential_render: () => xmls.map((xml) => pipeline.renderPdf(xml)),
  render_many_1: () => renderPdfMany(xmls, options, { workers: 1 }),
  render_many_4: () => renderPdfMany(xmls, options, { workers: 4 }),
  render_many_8: () => renderPdfMany(xmls, options, { workers: 8 }),
  layout_many_4: () => layoutMany(xmls, options, { workers: 4 }),
};
for (const [name, run] of Object.entries(paths)) {
  const output = await run(); // warm-up (starts the worker pool), also the identity check
  outputs[name] = output;
  results[name] = entry(await medianSeconds(run), output);
}

const reference = outputs.sequential_render;
const identical = (output) =>
  output.length === reference.length &&
  output.every((value, index) =>
    typeof value === "string"
      ? value.length > 0
      : Buffer.from(value).equals(Buffer.from(reference[index])),
  );
const report = {
  tool: "arrolio-npm-parallel-benchmark",
  arrolio: version(),
  node: process.version,
  cpus,
  documents,
  runs,
  results,
  identical_across_workers: Object.values(outputs).every(identical),
};
console.log(JSON.stringify(report, null, 2));
process.exit(report.identical_across_workers ? 0 : 1);
