export type Color = "w" | "b";

export type GameSource = "account" | "link" | "demo";

export type EngineId = "quick" | "balanced" | "deep";

export type Classification =
  | "brilliant"
  | "great"
  | "tricky"
  | "best"
  | "excellent"
  | "good"
  | "book"
  | "forced"
  | "inaccuracy"
  | "mistake"
  | "miss"
  | "blunder";

export interface EngineScore {
  type: "cp" | "mate";
  /** Centipawns or mate distance, always from White's point of view. */
  value: number;
}

export interface EngineLine {
  multipv: number;
  uciMoves: string[];
  sanMoves: string[];
  scoreWhite: EngineScore;
}

export interface PositionAnalysis {
  index: number;
  fen: string;
  sideToMove: Color;
  scoreWhite: EngineScore;
  bestUci: string | null;
  lines: EngineLine[];
  depth: number;
  terminal: boolean;
  terminalLabel?: string;
}

export interface TopLine {
  uci: string;
  san: string;
  lineSan: string[];
  scoreWhite: EngineScore;
  winPctForMover: number;
}

export interface RawPly {
  /** 1-based ply number. */
  ply: number;
  moveNumber: number;
  color: Color;
  san: string;
  uci: string;
  from: string;
  to: string;
  piece: string;
  captured?: string;
  promotion?: string;
  fenBefore: string;
  fenAfter: string;
}

export interface PlayerInfo {
  username: string;
  rating: number | null;
  title?: string;
  result: "win" | "loss" | "draw" | null;
}

export interface GameData {
  id: string;
  url: string;
  source: GameSource;
  pgn: string;
  white: PlayerInfo;
  black: PlayerInfo;
  result: string;
  resultLabel: string;
  dateLabel: string;
  timeClassLabel: string;
  timeControlLabel: string;
  rated: boolean;
  event: string;
  eco: string;
  openingName: string;
  startFen: string;
  moves: RawPly[];
}

export interface MoveAnalysis {
  /** 1-based ply number, matching RawPly.ply. */
  ply: number;
  moveNumber: number;
  color: Color;
  san: string;
  uci: string;
  from: string;
  to: string;
  piece: string;
  captured?: string;
  promotion?: string;
  fenBefore: string;
  fenAfter: string;
  category: Classification;
  winDrop: number;
  accuracy: number;
  /** Unclamped per-move accuracy used to average the side accuracy. */
  accuracyRaw: number;
  evalBefore: EngineScore;
  evalAfter: EngineScore;
  bestUci: string;
  bestSan: string;
  bestFen: string;
  bestLineSan: string[];
  playedBest: boolean;
  topLines: TopLine[];
  isSacrifice: boolean;
  book: boolean;
  terminalAfter?: string;
}

export interface SideSummary {
  accuracy: number | null;
  counts: Record<Classification, number>;
  moveCount: number;
}

export interface ReviewResult {
  engineId: EngineId;
  engineLabel: string;
  depth: number;
  positions: PositionAnalysis[];
  moves: MoveAnalysis[];
  summaries: Record<Color, SideSummary>;
  openingName: string;
}

export interface RawChessComGame {
  url: string;
  pgn: string;
  time_class?: string;
  time_control?: string;
  rated?: boolean;
  uuid?: string;
  rules?: string;
  eco?: string;
  end_time?: number;
  white?: {
    username?: string;
    rating?: number;
    result?: string;
    title?: string;
  };
  black?: {
    username?: string;
    rating?: number;
    result?: string;
    title?: string;
  };
}

export interface ChessComProfile {
  username: string;
  name?: string;
  title?: string;
  avatar?: string;
  followers?: number;
  url?: string;
}

export interface PlayerRating {
  label: string;
  value: number;
}

export interface PlayerGamesResult {
  profile: ChessComProfile;
  ratings: PlayerRating[];
  games: RawChessComGame[];
  monthLabel: string;
}
