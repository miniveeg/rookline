import type { EngineId } from "../types";

export interface EngineOption {
  id: EngineId;
  name: string;
  engineLabel: string;
  depth: number;
  /** Path under the public folder, relative to the app base URL. */
  workerPath: string;
  sizeLabel: string;
  summary: string;
  timeHint: string;
  multiPv: number;
  hashMb: number;
  timeoutMs: number;
  maxWorkers: number;
}

export const ENGINE_OPTIONS: EngineOption[] = [
  {
    id: "quick",
    name: "Quick",
    engineLabel: "Stockfish 19 Lite",
    depth: 14,
    workerPath: "engine/quick/stockfish-19-lite-single.js",
    sizeLabel: "1.8 MB",
    summary: "Fastest check. Good for a quick look at a game.",
    timeHint: "Most games take 2 to 10 seconds.",
    multiPv: 2,
    hashMb: 16,
    timeoutMs: 45_000,
    maxWorkers: 6,
  },
  {
    id: "balanced",
    name: "Balanced",
    engineLabel: "Stockfish 18 Lite",
    depth: 18,
    workerPath: "engine/balanced/stockfish-18-lite-single.js",
    sizeLabel: "7 MB",
    summary: "Deeper search and a larger network. A good default.",
    timeHint: "Most games take 10 to 30 seconds. The 7 MB model downloads once.",
    multiPv: 2,
    hashMb: 24,
    timeoutMs: 75_000,
    maxWorkers: 6,
  },
  {
    id: "deep",
    name: "Deep",
    engineLabel: "Stockfish 19 full",
    depth: 18,
    workerPath: "engine/deep/stockfish-19-single.js",
    sizeLabel: "95 MB",
    summary: "Largest network at depth 18. Best chance to match chess.com labels.",
    timeHint: "Most games take 15 to 45 seconds. The 95 MB model downloads once.",
    multiPv: 2,
    hashMb: 32,
    timeoutMs: 180_000,
    maxWorkers: 3,
  },
];

export const DEFAULT_ENGINE_ID: EngineId = "balanced";

const STORAGE_KEY = "rookline.engine.v1";

export function isEngineId(value: unknown): value is EngineId {
  return ENGINE_OPTIONS.some((option) => option.id === value);
}

export function getEngineOption(id: EngineId): EngineOption {
  return ENGINE_OPTIONS.find((option) => option.id === id) ?? ENGINE_OPTIONS[0];
}

export function loadEngineId(): EngineId {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (isEngineId(saved)) return saved;
  } catch {
    // Private mode or blocked storage: fall back to the default.
  }
  return DEFAULT_ENGINE_ID;
}

export function saveEngineId(id: EngineId): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Ignore blocked storage; the choice still applies for this page view.
  }
}
