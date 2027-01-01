/**
 * arrolio — TypeScript and WebAssembly runtime for the Arrolio paged-media
 * engine.
 *
 * Wraps the bundled wasm bindings with a checksum-verified bootstrap, typed
 * flavor/metadata objects, camelCase options and a reusable {@link Pipeline}.
 * Call {@link initArrolio} once with the wasm bytes (verifying their SHA-256
 * when supplied) before using any engine function.
 */
import * as wasm from "../wasm/arrolio.js";

import type { WorkerMethod, WorkerReply } from "./worker.js";

/** In-memory flavor configuration (LayoutSpec + adapter and flow rules). */
export interface Flavor {
  /** Flavor name used in labels and diagnostics (defaults to `""`). */
  name?: string;
  /** `layout_spec.yml` contents. */
  layoutSpec: string;
  /** `adapter_rules.yml` contents. */
  adapterRules: string;
  /** `flow_rules.yml` contents. */
  flowRules: string;
}

/** Document metadata merged into the layout pass; extra keys pass through. */
export interface Metadata {
  title?: string;
  author?: string;
  lang?: string;
  direction?: string;
  [key: string]: unknown;
}

/** PDF conformance profile claimed by `renderPdf`. */
export type PdfConformance =
  | "pdfa4"
  | "pdfa4f"
  | "pdfa4e"
  | "pdfua2"
  | "wtpdf1r"
  | "wtpdf1a";

/** Supported PDF conformance profile identifiers. */
export const CONFORMANCE_PROFILES: readonly PdfConformance[] = [
  "pdfa4",
  "pdfa4f",
  "pdfa4e",
  "pdfua2",
  "wtpdf1r",
  "wtpdf1a",
];

/** Typed engine diagnostic. */
export interface Diagnostic {
  code: string;
  severity?: string;
  message?: string;
  source?: Record<string, unknown>;
}

/** Parses a `diagnosticsJson` artifact into typed diagnostics. */
export function parseDiagnostics(json: string): Diagnostic[] {
  const document = JSON.parse(json) as { diagnostics?: Diagnostic[] };
  return Array.isArray(document.diagnostics) ? document.diagnostics : [];
}

/** Typed options accepted by every engine entry point and {@link Pipeline}. */
export interface ArrolioOptions {
  /** Source document path used for image resolution. */
  inputPath?: string;
  /** Additional image search directories. */
  extraImageDirs?: string[];
  /** Explicit logo image path. */
  logoPath?: string;
  /** Whether recoverable findings become errors. */
  strict?: boolean;
  /** Multi-pass resolver pass limit. */
  maxPasses?: number;
  /** Document metadata merged into the layout pass. */
  metadata?: Metadata;
  /** PDF conformance profile claimed by `renderPdf`. */
  conformance?: PdfConformance;
  /** In-memory flavor configuration (required in WebAssembly: no filesystem). */
  flavor: Flavor;
}

/** Output profile requested from the pure-Rust FO-XML -> PDF pipeline. */
export type FoOutputProfile =
  | "pdf"
  | "pdfa4"
  | "pdfa4f"
  | "pdfa4e"
  | "pdfua2"
  | "wtpdf1r"
  | "wtpdf1a"
  | "pdfa2b"
  | "pdfx4"
  | "pdfx1a2003";

/** Options for {@link renderFoPdf} and {@link renderFoPdfReport}. */
export interface FoPdfOptions {
  /** Base directory for relative FO image resources. */
  baseDir?: string;
  /** Extra font directories scanned before system defaults. */
  fontDirs?: string[];
  /** Explicit font family -> file path overrides. */
  fontPaths?: Record<string, string>;
  /** Optional page master name. */
  pageMaster?: string;
  /** Document metadata (title/author/lang/...). */
  metadata?: Metadata;
  /** Output profile (default `pdf`). */
  profile?: FoOutputProfile;
  /** CMYK ICC profile path for `pdfx4` / `pdfx1a2003`. */
  iccProfilePath?: string;
  /** PDF/X output condition identifier. */
  outputCondition?: string;
  /** XMP metadata date for prepress profiles. */
  metadataDate?: string;
  /** Also emit `arrolio.layout_stream` v1 JSON Lines in the report. */
  emitLayoutStream?: boolean;
}

const FO_OPTION_KEYS = new Set([
  "baseDir",
  "fontDirs",
  "fontPaths",
  "pageMaster",
  "metadata",
  "profile",
  "iccProfilePath",
  "outputCondition",
  "metadataDate",
  "emitLayoutStream",
]);

function foOptionsJson(options: FoPdfOptions = {}): string {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("arrolio: FO options must be an object");
  }
  for (const key of Object.keys(options)) {
    if (!FO_OPTION_KEYS.has(key)) {
      throw new TypeError(`arrolio: unknown FO option '${key}'`);
    }
  }
  const wire: Record<string, unknown> = {};
  if (options.baseDir !== undefined) {
    wire.base_dir = requireString(options.baseDir, "options.baseDir");
  }
  if (options.fontDirs !== undefined) {
    if (!Array.isArray(options.fontDirs)) {
      throw new TypeError("arrolio: options.fontDirs must be an array");
    }
    wire.font_dirs = options.fontDirs.map((directory, index) =>
      requireString(directory, `options.fontDirs[${index}]`)
    );
  }
  if (options.fontPaths !== undefined) {
    if (typeof options.fontPaths !== "object" || options.fontPaths === null) {
      throw new TypeError("arrolio: options.fontPaths must be an object");
    }
    wire.font_paths = Object.fromEntries(
      Object.entries(options.fontPaths).map(([name, path]) => [
        name,
        requireString(path, `options.fontPaths.${name}`),
      ]),
    );
  }
  if (options.pageMaster !== undefined) {
    wire.page_master = requireString(options.pageMaster, "options.pageMaster");
  }
  if (options.metadata !== undefined) {
    if (typeof options.metadata !== "object" || options.metadata === null) {
      throw new TypeError("arrolio: options.metadata must be an object");
    }
    wire.metadata = options.metadata;
  }
  if (options.profile !== undefined) {
    wire.profile = requireString(options.profile, "options.profile");
  }
  if (options.iccProfilePath !== undefined) {
    wire.icc_profile_path = requireString(
      options.iccProfilePath,
      "options.iccProfilePath",
    );
  }
  if (options.outputCondition !== undefined) {
    wire.output_condition = requireString(
      options.outputCondition,
      "options.outputCondition",
    );
  }
  if (options.metadataDate !== undefined) {
    wire.metadata_date = requireString(
      options.metadataDate,
      "options.metadataDate",
    );
  }
  if (options.emitLayoutStream !== undefined) {
    if (typeof options.emitLayoutStream !== "boolean") {
      throw new TypeError("arrolio: options.emitLayoutStream must be a boolean");
    }
    wire.emit_layout_stream = options.emitLayoutStream;
  }
  return JSON.stringify(wire);
}

/** Top-level `xsl:param` overrides for {@link xsltTransform}. */
export type XsltParams = Record<string, string>;

/** Options for {@link renderXsltPdf} and {@link renderXsltPdfReport}. */
export interface XsltPdfOptions extends FoPdfOptions {
  /** Top-level `xsl:param` overrides for the transform. */
  params?: XsltParams;
}

function xsltParamsJson(params: XsltParams = {}): string {
  if (typeof params !== "object" || params === null || Array.isArray(params)) {
    throw new TypeError("arrolio: params must be an object");
  }
  const wire: Record<string, string> = {};
  for (const [name, value] of Object.entries(params)) {
    wire[name] = requireString(value, `params.${name}`);
  }
  return JSON.stringify(wire);
}

/** Raised when the wasm bytes do not match the expected SHA-256 digest. */
export class ArrolioChecksumError extends Error {
  constructor(actual: string, expected: string) {
    super(
      `arrolio wasm checksum mismatch: expected ${expected}, got ${actual}`,
    );
    this.name = "ArrolioChecksumError";
  }
}

/** Raised when the Arrolio engine reports an error. */
export class ArrolioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArrolioError";
  }
}

const OPTION_KEYS = new Set([
  "inputPath",
  "extraImageDirs",
  "logoPath",
  "strict",
  "maxPasses",
  "metadata",
  "conformance",
  "flavor",
]);

let initialized = false;
let initializedBytes: Uint8Array | undefined;
let initializedDigest: string | undefined;

function ensureInitialized(): void {
  if (!initialized) {
    throw new ArrolioError(
      "arrolio: call initArrolio(wasmBytes) before using the engine",
    );
  }
}

function invoke<T>(call: () => T): T {
  ensureInitialized();
  try {
    return call();
  } catch (error) {
    if (error instanceof Error) {
      throw new ArrolioError(error.message);
    }
    throw new ArrolioError(
      typeof error === "string" ? error : String(error),
    );
  }
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new TypeError(`arrolio: ${label} must be a string`);
  }
  return value;
}

function wireFlavor(flavor: Flavor): Record<string, string> {
  if (typeof flavor !== "object" || flavor === null) {
    throw new TypeError("arrolio: options.flavor must be a Flavor object");
  }
  return {
    name: flavor.name === undefined
      ? ""
      : requireString(flavor.name, "options.flavor.name"),
    layout_spec: requireString(
      flavor.layoutSpec,
      "options.flavor.layoutSpec",
    ),
    adapter_rules: requireString(
      flavor.adapterRules,
      "options.flavor.adapterRules",
    ),
    flow_rules: requireString(flavor.flowRules, "options.flavor.flowRules"),
  };
}

/** Translates typed camelCase options to the engine's wire JSON. */
function optionsJson(options: ArrolioOptions): string {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("arrolio: options must be an ArrolioOptions object");
  }
  const wire: Record<string, unknown> = {};
  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) {
      throw new TypeError(`arrolio: unknown option '${key}'`);
    }
  }
  if (options.inputPath !== undefined) {
    wire.input_path = requireString(options.inputPath, "options.inputPath");
  }
  if (options.extraImageDirs !== undefined) {
    if (!Array.isArray(options.extraImageDirs)) {
      throw new TypeError("arrolio: options.extraImageDirs must be an array");
    }
    wire.extra_image_dirs = options.extraImageDirs.map((directory, index) =>
      requireString(directory, `options.extraImageDirs[${index}]`)
    );
  }
  if (options.logoPath !== undefined) {
    wire.logo_path = requireString(options.logoPath, "options.logoPath");
  }
  if (options.strict !== undefined) {
    if (typeof options.strict !== "boolean") {
      throw new TypeError("arrolio: options.strict must be a boolean");
    }
    wire.strict = options.strict;
  }
  if (options.maxPasses !== undefined) {
    if (!Number.isInteger(options.maxPasses) || options.maxPasses < 1) {
      throw new TypeError(
        "arrolio: options.maxPasses must be a positive integer",
      );
    }
    wire.max_passes = options.maxPasses;
  }
  if (options.metadata !== undefined) {
    if (typeof options.metadata !== "object" || options.metadata === null) {
      throw new TypeError("arrolio: options.metadata must be an object");
    }
    wire.metadata = options.metadata;
  }
  if (options.conformance !== undefined) {
    wire.conformance = requireString(
      options.conformance,
      "options.conformance",
    );
  }
  if (options.flavor === undefined) {
    throw new TypeError(
      "arrolio: options.flavor is required (WebAssembly has no filesystem)",
    );
  }
  wire.flavor = wireFlavor(options.flavor);
  return JSON.stringify(wire);
}

/** Lowercase hex SHA-256 digest of the given bytes (Web Crypto). */
export async function sha256Hex(bytes: BufferSource): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * Initialises the wasm module from `wasmBytes`.
 *
 * When `expectedSha256` is given the bytes are checked first and an
 * {@link ArrolioChecksumError} is thrown on mismatch. Nothing is
 * initialised on mismatch.
 */
export async function initArrolio(
  wasmBytes: BufferSource,
  expectedSha256?: string,
): Promise<void> {
  if (expectedSha256 !== undefined) {
    const actual = await sha256Hex(wasmBytes);
    if (actual.toLowerCase() !== expectedSha256.toLowerCase()) {
      throw new ArrolioChecksumError(actual, expectedSha256);
    }
  }
  type InitInput = Parameters<typeof wasm.initSync>[0];
  wasm.initSync({ module: wasmBytes } as unknown as InitInput);
  initializedBytes =
    wasmBytes instanceof ArrayBuffer
      ? new Uint8Array(wasmBytes.slice(0))
      : new Uint8Array(
          wasmBytes.buffer.slice(
            wasmBytes.byteOffset,
            wasmBytes.byteOffset + wasmBytes.byteLength,
          ) as ArrayBuffer,
        );
  initializedDigest = expectedSha256;
  initialized = true;
}

/** Engine crate version. */
export function version(): string {
  ensureInitialized();
  return wasm.version();
}

/** Canonical PSM `layout.json` artifact. */
export function layoutJson(xml: string, options: ArrolioOptions): string {
  const payload = optionsJson(options);
  return invoke(() => wasm.layout_json(xml, "", payload));
}

/** Canonical PPS artifact. */
export function ppsJson(xml: string, options: ArrolioOptions): string {
  const payload = optionsJson(options);
  return invoke(() => wasm.pps_json(xml, "", payload));
}

/** Canonical `diagnostics.json` artifact. */
export function diagnosticsJson(
  xml: string,
  options: ArrolioOptions,
): string {
  const payload = optionsJson(options);
  return invoke(() => wasm.diagnostics_json(xml, "", payload));
}

/** Canonical `content.json` artifact. */
export function contentJson(xml: string, options: ArrolioOptions): string {
  const payload = optionsJson(options);
  return invoke(() => wasm.content_json(xml, "", payload));
}

/** Multi-page PDF document bytes. */
export function renderPdf(
  xml: string,
  options: ArrolioOptions,
): Uint8Array {
  const payload = optionsJson(options);
  return invoke(() => wasm.render_pdf(xml, "", payload));
}

/** Runs an `arrolio.layout_stream` v1 session from JSON Lines events; returns canonical PageEvent JSON Lines. */
export function layoutStreamEvents(
  eventsJsonl: string,
  options: ArrolioOptions,
): string {
  const payload = optionsJson(options);
  return invoke(() => wasm.layout_stream_events(eventsJsonl, "", payload));
}

/** Runs an `arrolio.layout_stream` v1 session and returns the finalized PDF bytes. */
export function layoutStreamPdf(
  eventsJsonl: string,
  options: ArrolioOptions,
): Uint8Array {
  const payload = optionsJson(options);
  return invoke(() => wasm.layout_stream_pdf(eventsJsonl, "", payload));
}

/** Renders XSL-FO 1.1 XML directly to PDF bytes in pure Rust (no JVM). */
export function renderFoPdf(
  foXml: string,
  options: FoPdfOptions = {},
): Uint8Array {
  const payload = foOptionsJson(options);
  return invoke(() => wasm.render_fo_pdf(foXml, payload));
}

/** Renders XSL-FO 1.1 XML and returns the canonical JSON report. */
export function renderFoPdfReport(
  foXml: string,
  options: FoPdfOptions = {},
): string {
  const payload = foOptionsJson(options);
  return invoke(() => wasm.render_fo_pdf_report(foXml, payload));
}

/** Transforms XML with an XSLT 1.0 stylesheet and returns the XSL-FO output. */
export function xsltTransform(
  xml: string,
  stylesheet: string,
  params: XsltParams = {},
): string {
  const payload = xsltParamsJson(params);
  return invoke(() => wasm.xslt_transform(xml, stylesheet, payload));
}

/** Transforms XML through XSLT -> XSL-FO -> PDF and returns PDF bytes. */
export function renderXsltPdf(
  xml: string,
  stylesheet: string,
  options: XsltPdfOptions = {},
): Uint8Array {
  const { params, ...foOptions } = options;
  const payload = foOptionsJson(foOptions as FoPdfOptions);
  return invoke(() =>
    wasm.render_xslt_pdf(xml, stylesheet, xsltParamsJson(params), payload)
  );
}

/** Transforms XML through XSLT -> XSL-FO -> PDF and returns the canonical JSON report. */
export function renderXsltPdfReport(
  xml: string,
  stylesheet: string,
  options: XsltPdfOptions = {},
): string {
  const { params, ...foOptions } = options;
  const payload = foOptionsJson(foOptions as FoPdfOptions);
  return invoke(() =>
    wasm.render_xslt_pdf_report(xml, stylesheet, xsltParamsJson(params), payload)
  );
}

/** Parses an IDML package into canonical frame document JSON. */
export function idmlFrameJson(bytes: Uint8Array): string {
  return invoke(() => wasm.idml_frame_json(bytes));
}

/** Exports canonical frame document JSON as deterministic IDML bytes. */
export function idmlFrameExport(frameJson: string): Uint8Array {
  return invoke(() => wasm.idml_frame_export(frameJson));
}

/** Renders an IDML package through the frame layout pipeline to PDF. */
export function idmlFramePdf(bytes: Uint8Array): Uint8Array {
  return invoke(() => wasm.idml_frame_pdf(bytes));
}

/** Round-trips frame document JSON through IDML and returns canonical JSON. */
export function idmlFrameRoundtrip(frameJson: string): string {
  return invoke(() => wasm.idml_frame_roundtrip(frameJson));
}

/** SVG preview documents, one string per page. */
export function renderSvgPages(
  xml: string,
  options: ArrolioOptions,
): string[] {
  const payload = optionsJson(options);
  return invoke(() => wasm.render_svg_pages(xml, "", payload));
}

/** Fixed-layout HTML5 document. */
export function renderHtml(xml: string, options: ArrolioOptions): string {
  const payload = optionsJson(options);
  return invoke(() => wasm.render_html(xml, "", payload));
}

/** Fixed-layout EPUB 3 bytes. */
export function renderEpub(
  xml: string,
  options: ArrolioOptions,
): Uint8Array {
  const payload = optionsJson(options);
  return invoke(() => wasm.render_epub(xml, "", payload));
}

/** Reflowable HTML5 document (Content + CSS projection, no page geometry). */
export function renderHtmlReflowable(
  xml: string,
  options: ArrolioOptions,
): string {
  const payload = optionsJson(options);
  return invoke(() => wasm.render_html_reflowable(xml, "", payload));
}

/** Reflowable EPUB 3 bytes (Content + CSS projection, no page geometry). */
export function renderEpubReflowable(
  xml: string,
  options: ArrolioOptions,
): Uint8Array {
  const payload = optionsJson(options);
  return invoke(() => wasm.render_epub_reflowable(xml, "", payload));
}

/** Web Publication manifest JSON for the streamed publication. */
export function renderWebpub(xml: string, options: ArrolioOptions): string {
  const payload = optionsJson(options);
  return invoke(() => wasm.render_webpub(xml, "", payload));
}

/**
 * Compiles a CSS Paged Media stylesheet into the JSON document
 * `{ layout_spec, diagnostics }` (standalone: no flavor or options).
 */
export function compileCss(css: string): string {
  return invoke(() => wasm.compile_css(css));
}

/**
 * A flavor and options bundle reused across documents.
 *
 * WebAssembly keeps no persistent pipeline handle, so the options are
 * normalised once and replayed on each call.
 */
export class Pipeline {
  private readonly payload: string;
  private readonly options: ArrolioOptions;

  constructor(options: ArrolioOptions) {
    this.options = options;
    this.payload = optionsJson(options);
  }

  layoutJson(xml: string): string {
    return invoke(() => wasm.layout_json(xml, "", this.payload));
  }

  ppsJson(xml: string): string {
    return invoke(() => wasm.pps_json(xml, "", this.payload));
  }

  diagnosticsJson(xml: string): string {
    return invoke(() => wasm.diagnostics_json(xml, "", this.payload));
  }

  contentJson(xml: string): string {
    return invoke(() => wasm.content_json(xml, "", this.payload));
  }

  renderPdf(xml: string): Uint8Array {
    return invoke(() => wasm.render_pdf(xml, "", this.payload));
  }

  renderSvgPages(xml: string): string[] {
    return invoke(() => wasm.render_svg_pages(xml, "", this.payload));
  }

  renderHtml(xml: string): string {
    return invoke(() => wasm.render_html(xml, "", this.payload));
  }

  renderEpub(xml: string): Uint8Array {
    return invoke(() => wasm.render_epub(xml, "", this.payload));
  }

  renderHtmlReflowable(xml: string): string {
    return invoke(() => wasm.render_html_reflowable(xml, "", this.payload));
  }

  renderEpubReflowable(xml: string): Uint8Array {
    return invoke(() => wasm.render_epub_reflowable(xml, "", this.payload));
  }

  renderWebpub(xml: string): string {
    return invoke(() => wasm.render_webpub(xml, "", this.payload));
  }

  /** {@link layoutMany} over this pipeline's options. */
  layoutJsonMany(xmls: readonly string[], many: ManyOptions = {}): Promise<string[]> {
    return layoutMany(xmls, this.options, many);
  }

  /** {@link renderPdfMany} over this pipeline's options. */
  renderPdfMany(xmls: readonly string[], many: ManyOptions = {}): Promise<Uint8Array[]> {
    return renderPdfMany(xmls, this.options, many);
  }
}

/** Validates a JSON model document; returns `{schema, schema_version, kind}`. */
export function validateJson(text: string): string {
  return invoke(() => wasm.validate_json(text));
}

/** Returns the model-language dialect keyword (`psm`, `pps`, `layoutspec`). */
export function detectDialect(input: string): string {
  return invoke(() => wasm.detect_dialect(input));
}

/** Canonical projection of a model-language document. */
export function formatModelLanguage(input: string): string {
  return invoke(() => wasm.format_model_language(input));
}

/** Options of the batch entry points ({@link layoutMany}, {@link renderPdfMany}). */
export interface ManyOptions {
  /**
   * Worker count. Defaults to `navigator.hardwareConcurrency` and is always
   * capped at the number of documents.
   */
  workers?: number;
  /**
   * Constructs one worker (browser `Worker` or any object with the same
   * `postMessage` / `terminate` / `addEventListener` surface). Bundlers that
   * cannot resolve the default `new URL("./worker.js", import.meta.url)`
   * inside `node_modules` pass their own factory, e.g.
   * `() => new Worker(new URL("arrolio/worker", import.meta.url), { type: "module" })`.
   */
  createWorker?: () => WorkerLike;
}

/** The subset of the DOM `Worker` surface the batch fan-out needs. */
export interface WorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  addEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  addEventListener(type: "error", listener: (event: { message?: string; error?: unknown }) => void): void;
  removeEventListener(type: "message", listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: "error", listener: (event: { message?: string; error?: unknown }) => void): void;
}

/** A batch call failed on one document; `index` is its position in the input. */
export class ArrolioBatchError extends ArrolioError {
  readonly index: number;

  constructor(index: number, message: string) {
    super(`document ${index}: ${message}`);
    this.name = "ArrolioBatchError";
    this.index = index;
  }
}

interface WorkerChannel {
  post(message: unknown): void;
  /** Registers a handler; returns an unsubscribe function. */
  onMessage(handler: (reply: WorkerReply) => void): () => void;
  onError(handler: (error: Error) => void): () => void;
  terminate(): void;
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "object" && error !== null && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}

function fromWorkerLike(worker: WorkerLike): WorkerChannel {
  return {
    post: (message) => worker.postMessage(message),
    onMessage: (handler) => {
      const listener = (event: { data: unknown }): void => handler(event.data as WorkerReply);
      worker.addEventListener("message", listener);
      return () => worker.removeEventListener("message", listener);
    },
    onError: (handler) => {
      const listener = (event: { message?: string; error?: unknown }): void =>
        handler(new Error(errorText(event)));
      worker.addEventListener("error", listener);
      return () => worker.removeEventListener("error", listener);
    },
    terminate: () => worker.terminate(),
  };
}

/** Starts one worker running `arrolio/worker` (browser Worker or Node worker thread). */
async function spawnWorker(create?: () => WorkerLike): Promise<WorkerChannel> {
  if (create) {
    return fromWorkerLike(create());
  }
  const url = new URL("./worker.js", import.meta.url);
  if (typeof Worker === "function") {
    const worker = new Worker(url, { type: "module" });
    return fromWorkerLike(worker as unknown as WorkerLike);
  }
  const threads = await import("node:worker_threads");
  const worker = new threads.Worker(url);
  return {
    post: (message) => worker.postMessage(message),
    onMessage: (handler) => {
      worker.on("message", handler);
      return () => worker.off("message", handler);
    },
    onError: (handler) => {
      worker.on("error", handler);
      return () => worker.off("error", handler);
    },
    terminate: () => {
      void worker.terminate();
    },
  };
}

// Idle workers stay alive between batch calls: spawning a worker (script
// load + wasm instantiation) dominates the cost of a small batch, so a
// second fan-out reuses the pool instead of paying it again. Workers that
// stay idle past the TTL are terminated.
const IDLE_WORKER_TTL_MS = 10_000;
let idleWorkers: WorkerChannel[] = [];
let idleReaper: ReturnType<typeof setTimeout> | undefined;

async function acquireWorker(create?: () => WorkerLike): Promise<WorkerChannel> {
  const pooled = idleWorkers.pop();
  return pooled ?? spawnWorker(create);
}

function releaseWorkers(channels: WorkerChannel[]): void {
  idleWorkers.push(...channels);
  if (idleReaper !== undefined) {
    clearTimeout(idleReaper);
  }
  idleReaper = setTimeout(() => disposeWorkers(), IDLE_WORKER_TTL_MS);
  const unref = (idleReaper as { unref?: () => void }).unref;
  if (typeof unref === "function") {
    unref.call(idleReaper);
  }
}

/** Terminates the idle pooled workers (they also expire after 10 s idle). */
export function disposeWorkers(): void {
  if (idleReaper !== undefined) {
    clearTimeout(idleReaper);
    idleReaper = undefined;
  }
  for (const channel of idleWorkers) {
    channel.terminate();
  }
  idleWorkers = [];
}

/** The number of workers currently held in the idle pool. */
export function pooledWorkers(): number {
  return idleWorkers.length;
}

function workerLimit(requested: number | undefined, documents: number): number {
  const cpus =
    (globalThis as { navigator?: { hardwareConcurrency?: number } }).navigator
      ?.hardwareConcurrency ?? 4;
  const count = requested ?? cpus;
  if (!Number.isInteger(count) || count < 1) {
    throw new TypeError("arrolio: many.workers must be a positive integer");
  }
  return Math.min(count, documents);
}

/**
 * Runs `method` over every document on a pool of workers; results come back
 * in input order. With one worker (or `workers: 1`) the documents run on the
 * calling thread, so the batch and single-document paths share one engine.
 */
async function runMany(
  method: WorkerMethod,
  xmls: readonly string[],
  payload: string,
  many: ManyOptions = {},
): Promise<unknown[]> {
  ensureInitialized();
  const documents = Array.from(xmls);
  if (documents.length === 0) {
    return [];
  }
  if (many.workers !== undefined) {
    workerLimit(many.workers, documents.length);
  }
  const workers = workerLimit(many.workers, documents.length);
  if (workers <= 1) {
    return documents.map((xml, index) => {
      try {
        return callWorkerMethod(method, xml, payload);
      } catch (error) {
        throw new ArrolioBatchError(index, errorText(error));
      }
    });
  }
  const bytes = initializedBytes as Uint8Array;

  const channels: WorkerChannel[] = [];
  const unsubscribe: Array<() => void> = [];
  // Workers whose init handshake completed during THIS call. A freshly
  // spawned worker may still be loading its module when the batch finishes
  // on the other workers; its late "ready" reply must not leak into the
  // next batch (a second "ready" would hand one channel two jobs), so such
  // unconfirmed workers are terminated instead of pooled.
  const ready = new Set<WorkerChannel>();
  let succeeded = false;
  try {
    for (let index = 0; index < workers; index += 1) {
      channels.push(await acquireWorker(many.createWorker));
    }
    const results = await new Promise<unknown[]>((resolve, reject) => {
      const results = new Array<unknown>(documents.length);
      const free: WorkerChannel[] = [];
      const active = new Map<WorkerChannel, number>();
      let next = 0;
      let done = 0;
      let failed = false;

      const finish = (): void => {
        if (!failed && done === documents.length) {
          resolve(results);
        }
      };

      const pump = (): void => {
        while (!failed && free.length > 0 && next < documents.length) {
          const channel = free.pop() as WorkerChannel;
          const index = next;
          next += 1;
          active.set(channel, index);
          channel.post({ type: "job", id: index, method, xml: documents[index], payload } satisfies {
            type: "job";
            id: number;
            method: WorkerMethod;
            xml: string;
            payload: string;
          });
        }
      };

      for (const channel of channels) {
        unsubscribe.push(channel.onError((error) => {
          failed = true;
          reject(new ArrolioError(error.message));
        }));
        unsubscribe.push(channel.onMessage((reply) => {
          if (reply.type === "ready") {
            if (!active.has(channel) && !free.includes(channel)) {
              ready.add(channel);
              free.push(channel);
              pump();
            }
            return;
          }
          if (reply.type === "initError") {
            failed = true;
            reject(new ArrolioError(reply.message));
            return;
          }
          const index = active.get(channel);
          if (index === undefined) {
            return;
          }
          active.delete(channel);
          if (reply.ok) {
            results[index] = reply.value;
            done += 1;
          } else {
            failed = true;
            reject(new ArrolioBatchError(index, reply.message));
          }
          free.push(channel);
          pump();
          finish();
        }));
        channel.post({ type: "init", wasm: bytes, expectedSha256: initializedDigest });
      }
    });
    succeeded = true;
    return results;
  } finally {
    for (const off of unsubscribe) {
      off();
    }
    if (succeeded) {
      const warm = channels.filter((channel) => ready.has(channel));
      for (const channel of channels) {
        if (!ready.has(channel)) {
          channel.terminate();
        }
      }
      releaseWorkers(warm);
    } else {
      for (const channel of channels) {
        channel.terminate();
      }
    }
  }
}

function callWorkerMethod(method: WorkerMethod, xml: string, payload: string): unknown {
  switch (method) {
    case "layout_json":
      return wasm.layout_json(xml, "", payload);
    case "pps_json":
      return wasm.pps_json(xml, "", payload);
    case "diagnostics_json":
      return wasm.diagnostics_json(xml, "", payload);
    case "content_json":
      return wasm.content_json(xml, "", payload);
    case "render_pdf":
      return wasm.render_pdf(xml, "", payload);
    case "render_svg_pages":
      return wasm.render_svg_pages(xml, "", payload);
    case "render_html":
      return wasm.render_html(xml, "", payload);
    case "render_epub":
      return wasm.render_epub(xml, "", payload);
  }
}

/**
 * Canonical PSM `layout.json` per document, in input order, rendered on a
 * pool of Web Workers (one wasm instance per worker).
 *
 * Each result equals `layoutJson(xml, options)`; a failing document rejects
 * with {@link ArrolioBatchError} (`index` + message). The first failure in
 * completion order rejects the call and terminates the pool.
 */
export async function layoutMany(
  xmls: readonly string[],
  options: ArrolioOptions,
  many: ManyOptions = {},
): Promise<string[]> {
  return (await runMany("layout_json", xmls, optionsJson(options), many)) as string[];
}

/**
 * Multi-page PDF bytes per document, in input order, rendered on a pool of
 * Web Workers (one wasm instance per worker); see {@link layoutMany}.
 */
export async function renderPdfMany(
  xmls: readonly string[],
  options: ArrolioOptions,
  many: ManyOptions = {},
): Promise<Uint8Array[]> {
  return (await runMany("render_pdf", xmls, optionsJson(options), many)) as Uint8Array[];
}

export * from "./provenance.js";
