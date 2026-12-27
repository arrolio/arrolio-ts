/**
 * arrolio worker — the thread entry behind `layoutMany` / `renderPdfMany`
 * (`arrolio/worker`).
 *
 * Every worker owns its own wasm instance; the main thread sends the wasm
 * bytes once, then dispatches one document at a time to whichever worker is
 * free. Message protocol:
 *
 *   main -> worker  { type: "init", wasm: Uint8Array, expectedSha256?: string }
 *   main -> worker  { type: "job", id, method, xml, payload }
 *   worker -> main  { type: "ready" }
 *   worker -> main  { type: "initError", message }
 *   worker -> main  { type: "result", id, ok: true, value }
 *   worker -> main  { type: "result", id, ok: false, message }
 *
 * `payload` is the engine's wire JSON that the main entry builds from
 * `ArrolioOptions` once per fan-out.
 */
import * as wasm from "../wasm/arrolio.js";

import { initArrolio } from "./index.js";

/** Engine method run by a job (same set as the main entry's render family). */
export type WorkerMethod =
  | "layout_json"
  | "pps_json"
  | "diagnostics_json"
  | "content_json"
  | "render_pdf"
  | "render_svg_pages"
  | "render_html"
  | "render_epub";

export interface InitMessage {
  type: "init";
  wasm: Uint8Array;
  expectedSha256?: string;
}

export interface JobMessage {
  type: "job";
  id: number;
  method: WorkerMethod;
  xml: string;
  payload: string;
}

export type WorkerRequest = InitMessage | JobMessage;

export type WorkerReply =
  | { type: "ready" }
  | { type: "initError"; message: string }
  | { type: "result"; id: number; ok: true; value: unknown }
  | { type: "result"; id: number; ok: false; message: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function run(method: WorkerMethod, xml: string, payload: string): unknown {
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

/** Posts one reply to the main thread. */
export type Reply = (message: WorkerReply) => void;

function handle(request: WorkerRequest, reply: Reply): void {
  if (request.type === "init") {
    initArrolio(request.wasm as Uint8Array<ArrayBuffer>, request.expectedSha256)
      .then(() => reply({ type: "ready" }))
      .catch((error: unknown) => reply({ type: "initError", message: errorMessage(error) }));
    return;
  }
  try {
    reply({ type: "result", id: request.id, ok: true, value: run(request.method, request.xml, request.payload) });
  } catch (error) {
    reply({
      type: "result",
      id: request.id,
      ok: false,
      message: errorMessage(error),
    });
  }
}

/**
 * Wires the parent port for the current realm (a browser `DedicatedWorker`
 * or a Node `worker_threads` worker) and serves requests until terminated.
 * Messages that arrive before the Node port is wired are buffered, so the
 * order of `init` and jobs is preserved.
 */
export async function serve(): Promise<void> {
  const queue: WorkerRequest[] = [];
  let dispatch: ((request: WorkerRequest) => void) | null = null;
  const receive = (data: unknown): void => {
    const request = data as WorkerRequest;
    if (dispatch) {
      dispatch(request);
    } else {
      queue.push(request);
    }
  };

  // A browser dedicated worker exposes `self` with `onmessage`/`postMessage`;
  // a Node worker thread does not (it uses `parentPort` instead).
  const candidate = globalThis as unknown as {
    onmessage: unknown;
    postMessage?: (message: unknown) => void;
  };
  const isBrowserWorker =
    "onmessage" in candidate && typeof candidate.postMessage === "function";

  if (isBrowserWorker) {
    const scope = candidate as {
      onmessage: ((event: MessageEvent<unknown>) => void) | null;
      postMessage: (message: unknown) => void;
    };
    scope.onmessage = (event: MessageEvent<unknown>) => receive(event.data);
    dispatch = (request) => handle(request, (message) => scope.postMessage(message));
  } else {
    const threads = await import("node:worker_threads");
    const port = threads.parentPort;
    if (!port) {
      throw new Error("arrolio worker: no parent port (not a worker thread)");
    }
    port.on("message", receive);
    dispatch = (request) => handle(request, (message) => port.postMessage(message));
  }

  while (queue.length > 0) {
    dispatch(queue.shift() as WorkerRequest);
  }
}

void serve();
