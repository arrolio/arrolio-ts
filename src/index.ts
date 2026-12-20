/**
 * arrolio-ts — TypeScript runtime for the Arrolio paged-media engine.
 *
 * Wraps `@arrolio/wasm` with a checksum-verified wasm bootstrap, typed
 * flavor/metadata objects, camelCase options and a reusable {@link Pipeline}.
 * Call {@link initArrolio} once with the wasm bytes (verifying their SHA-256
 * when supplied) before using any engine function.
 */
import * as wasm from "@arrolio/wasm";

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

function ensureInitialized(): void {
  if (!initialized) {
    throw new ArrolioError(
      "arrolio-ts: call initArrolio(wasmBytes) before using the engine",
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
    throw new TypeError(`arrolio-ts: ${label} must be a string`);
  }
  return value;
}

function wireFlavor(flavor: Flavor): Record<string, string> {
  if (typeof flavor !== "object" || flavor === null) {
    throw new TypeError("arrolio-ts: options.flavor must be a Flavor object");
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
    throw new TypeError("arrolio-ts: options must be an ArrolioOptions object");
  }
  const wire: Record<string, unknown> = {};
  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) {
      throw new TypeError(`arrolio-ts: unknown option '${key}'`);
    }
  }
  if (options.inputPath !== undefined) {
    wire.input_path = requireString(options.inputPath, "options.inputPath");
  }
  if (options.extraImageDirs !== undefined) {
    if (!Array.isArray(options.extraImageDirs)) {
      throw new TypeError("arrolio-ts: options.extraImageDirs must be an array");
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
      throw new TypeError("arrolio-ts: options.strict must be a boolean");
    }
    wire.strict = options.strict;
  }
  if (options.maxPasses !== undefined) {
    if (!Number.isInteger(options.maxPasses) || options.maxPasses < 1) {
      throw new TypeError(
        "arrolio-ts: options.maxPasses must be a positive integer",
      );
    }
    wire.max_passes = options.maxPasses;
  }
  if (options.metadata !== undefined) {
    if (typeof options.metadata !== "object" || options.metadata === null) {
      throw new TypeError("arrolio-ts: options.metadata must be an object");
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
      "arrolio-ts: options.flavor is required (WebAssembly has no filesystem)",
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

/**
 * A flavor and options bundle reused across documents.
 *
 * WebAssembly keeps no persistent pipeline handle, so the options are
 * normalised once and replayed on each call.
 */
export class Pipeline {
  private readonly payload: string;

  constructor(options: ArrolioOptions) {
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
