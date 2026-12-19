import type { EngineId } from "../types";
import { getEngineOption, type EngineOption } from "./engines";

export interface RawEngineLine {
  multipv: number;
  depth: number;
  type: "cp" | "mate";
  value: number;
  pvUci: string[];
}

export interface RawEngineResult {
  bestUci: string | null;
  depth: number;
  lines: RawEngineLine[];
}

export interface EngineConfig {
  workerUrl: string;
  multiPv: number;
  hashMb: number;
  timeoutMs: number;
}

export class EngineDisposedError extends Error {
  constructor() {
    super("The chess engine was stopped.");
    this.name = "EngineDisposedError";
  }
}

/**
 * One single-threaded Stockfish WASM worker. The worker and WASM files come
 * from /engine and run fully in the browser: no game data or positions are
 * sent to the server for analysis.
 */
class StockfishWorker {
  private readonly config: EngineConfig;
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private listeners = new Set<(line: string) => void>();
  private pendingReject: ((error: Error) => void) | null = null;
  private abortBoot: ((error: Error) => void) | null = null;
  private queue: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(config: EngineConfig) {
    this.config = config;
  }

  private init(): Promise<void> {
    if (this.ready) return this.ready;

    this.ready = new Promise<void>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker(this.config.workerUrl);
      } catch {
        reject(new Error("The chess engine could not start in this browser."));
        return;
      }

      this.worker = worker;
      let uciOk = false;
      let settled = false;

      const bootListener = (line: string) => {
        if (line === "uciok") {
          uciOk = true;
          worker.postMessage(`setoption name MultiPV value ${this.config.multiPv}`);
          worker.postMessage(`setoption name Hash value ${this.config.hashMb}`);
          worker.postMessage("isready");
        } else if (line === "readyok" && uciOk) {
          finishBoot();
        }
      };

      const finishBoot = (error?: Error) => {
        if (settled) return;
        settled = true;
        this.listeners.delete(bootListener);
        this.abortBoot = null;
        if (error) reject(error);
        else resolve();
      };

      this.abortBoot = (error) => finishBoot(error);
      this.listeners.add(bootListener);

      worker.onmessage = (event: MessageEvent) => {
        const data = event.data;
        if (typeof data !== "string") return;
        const line = data.trim();
        if (!line) return;
        for (const listener of [...this.listeners]) listener(line);
      };

      worker.onerror = () => {
        const error = new Error("The chess engine stopped unexpectedly.");
        finishBoot(error);
        this.worker = null;
        this.ready = null;
        const rejectPending = this.pendingReject;
        this.pendingReject = null;
        rejectPending?.(error);
        worker.terminate();
      };

      worker.postMessage("uci");
    });

    this.ready.catch(() => {
      this.ready = null;
    });

    return this.ready;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const error = new EngineDisposedError();
    const abortBoot = this.abortBoot;
    this.abortBoot = null;
    abortBoot?.(error);
    const rejectPending = this.pendingReject;
    this.pendingReject = null;
    rejectPending?.(error);
    const worker = this.worker;
    this.worker = null;
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      try {
        worker.postMessage("stop");
      } catch {
        // The worker may already be gone.
      }
      worker.terminate();
    }
    this.listeners.clear();
    this.ready = null;
  }

  evaluate(fen: string, depth: number): Promise<RawEngineResult> {
    if (this.disposed) return Promise.reject(new EngineDisposedError());
    const run = this.queue.then(() => this.evaluateNow(fen, depth));
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async evaluateNow(fen: string, depth: number): Promise<RawEngineResult> {
    if (this.disposed) throw new EngineDisposedError();
    await this.init();
    if (this.disposed) throw new EngineDisposedError();
    const worker = this.worker;
    if (!worker) {
      throw new Error("The chess engine is not ready.");
    }

    return new Promise<RawEngineResult>((resolve, reject) => {
      let settled = false;
      let maxDepth = 0;
      const byDepth = new Map<number, Map<number, RawEngineLine>>();

      const finish = (error?: Error, result?: RawEngineResult) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        this.listeners.delete(listener);
        if (this.pendingReject === rejectPending) this.pendingReject = null;
        if (error) reject(error);
        else if (result) resolve(result);
      };

      const rejectPending = (error: Error) => finish(error);
      this.pendingReject = rejectPending;

      const timeout = window.setTimeout(() => {
        worker.postMessage("stop");
        finish(new Error("The engine took too long to analyze this position. Try again."));
      }, this.config.timeoutMs);

      const listener = (line: string) => {
        if (line.startsWith("info ")) {
          if (!line.includes(" pv ")) return;
          const match = line.match(
            /\bdepth (\d+)\b.*?\bmultipv (\d+)\b.*?\bscore (cp|mate) (-?\d+)\b.*?\bpv (.+)$/,
          );
          if (!match) return;
          const lineDepth = Number(match[1]);
          const multipv = Number(match[2]);
          const type = match[3] as "cp" | "mate";
          const value = Number(match[4]);
          const pvUci = match[5].trim().split(/\s+/).filter(Boolean);
          if (pvUci.length === 0) return;

          if (lineDepth < maxDepth) return;
          if (lineDepth > maxDepth) {
            maxDepth = lineDepth;
            byDepth.clear();
          }
          let level = byDepth.get(lineDepth);
          if (!level) {
            level = new Map<number, RawEngineLine>();
            byDepth.set(lineDepth, level);
          }
          level.set(multipv, { multipv, depth: lineDepth, type, value, pvUci });
          return;
        }

        if (line.startsWith("bestmove")) {
          const rawMove = line.split(/\s+/)[1];
          const bestUci = rawMove && rawMove !== "(none)" ? rawMove : null;
          const level = byDepth.get(maxDepth);
          const lines = level
            ? [...level.values()].sort((a, b) => a.multipv - b.multipv)
            : [];
          finish(undefined, { bestUci, depth: maxDepth, lines });
        }
      };

      this.listeners.add(listener);
      // Clear the transposition table for each position so results do not
      // depend on which positions a worker happened to evaluate earlier.
      worker.postMessage("ucinewgame");
      worker.postMessage(`position fen ${fen}`);
      worker.postMessage(`go depth ${depth}`);
    });
  }
}

interface PoolJob {
  fen: string;
  depth: number;
  resolve: (result: RawEngineResult) => void;
  reject: (error: unknown) => void;
}

/**
 * Runs several Stockfish workers side by side, one position per worker, and
 * gives the next position to whichever worker becomes free first. This uses
 * the user's CPU cores without changing search depth or move ratings.
 */
export class EnginePool {
  private readonly workers: StockfishWorker[];
  private readonly busy: boolean[];
  private readonly queue: PoolJob[] = [];
  private disposed = false;

  constructor(config: EngineConfig, count: number) {
    const total = Math.max(1, count);
    this.workers = Array.from({ length: total }, () => new StockfishWorker(config));
    this.busy = new Array<boolean>(total).fill(false);
  }

  get workerCount(): number {
    return this.workers.length;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  evaluate(fen: string, depth: number): Promise<RawEngineResult> {
    if (this.disposed) return Promise.reject(new EngineDisposedError());
    return new Promise<RawEngineResult>((resolve, reject) => {
      this.queue.push({ fen, depth, resolve, reject });
      this.pump();
    });
  }

  private pump(): void {
    if (this.disposed) return;
    for (let index = 0; index < this.workers.length; index += 1) {
      if (this.busy[index] || this.queue.length === 0) continue;
      const job = this.queue.shift();
      if (!job) continue;
      this.busy[index] = true;
      const workerIndex = index;
      this.workers[workerIndex].evaluate(job.fen, job.depth).then(
        (result) => {
          this.busy[workerIndex] = false;
          job.resolve(result);
          this.pump();
        },
        (error: unknown) => {
          this.busy[workerIndex] = false;
          job.reject(error);
          this.pump();
        },
      );
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const error = new EngineDisposedError();
    const queued = this.queue.splice(0);
    for (const job of queued) job.reject(error);
    for (const worker of this.workers) worker.dispose();
  }
}

function workerCountFor(option: EngineOption): number {
  const cores =
    typeof navigator !== "undefined" && Number.isFinite(navigator.hardwareConcurrency)
      ? navigator.hardwareConcurrency
      : 4;
  // Leave one core free for the page when the device has several cores.
  const available = cores <= 2 ? Math.max(1, cores) : cores - 1;
  return Math.max(1, Math.min(option.maxWorkers, available));
}

const engines = new Map<EngineId, EnginePool>();

export function getEngine(id: EngineId): EnginePool {
  const existing = engines.get(id);
  if (existing && !existing.isDisposed) return existing;

  const option = getEngineOption(id);
  const base = import.meta.env.BASE_URL || "/";
  const pool = new EnginePool(
    {
      workerUrl: `${base}${option.workerPath}`,
      multiPv: option.multiPv,
      hashMb: option.hashMb,
      timeoutMs: option.timeoutMs,
    },
    workerCountFor(option),
  );
  engines.set(id, pool);
  return pool;
}
