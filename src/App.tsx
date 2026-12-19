import { useEffect, useState } from "react";
import { GamesView } from "./components/GamesView";
import { Landing } from "./components/Landing";
import { ReviewView } from "./components/ReviewView";
import {
  ApiError,
  cleanUsernameInput,
  fetchGameFromLink,
  fetchPlayerGames,
} from "./lib/chesscom";
import { DEMO_FOCUS_COLOR, DEMO_GAME } from "./lib/demo";
import { gameFromRaw } from "./lib/game";
import { playerName } from "./lib/format";
import type { Color, GameData, PlayerGamesResult, RawChessComGame } from "./types";

type ViewName = "home" | "games" | "review";

interface PlayerData {
  data: PlayerGamesResult;
  username: string;
}

interface ActiveReview {
  key: string;
  game: GameData;
  initialFocus: Color;
  back: "games" | "home";
  backLabel: string;
}

function errorMessage(reason: unknown, fallback: string): string {
  if (reason instanceof ApiError) return reason.message;
  if (reason instanceof Error && reason.message) return reason.message;
  return fallback;
}

export default function App() {
  const [view, setView] = useState<ViewName>("home");
  const [playerData, setPlayerData] = useState<PlayerData | null>(null);
  const [activeReview, setActiveReview] = useState<ActiveReview | null>(null);
  const [busy, setBusy] = useState<"username" | "link" | null>(null);
  const [phase, setPhase] = useState("");
  const [homeError, setHomeError] = useState<string | null>(null);
  const [gamesError, setGamesError] = useState<string | null>(null);

  useEffect(() => {
    if (view === "review" && activeReview) {
      const white = playerName(activeReview.game.white.username, "White");
      const black = playerName(activeReview.game.black.username, "Black");
      document.title = `${white} vs ${black} | Rookline`;
    } else if (view === "games" && playerData) {
      document.title = `${playerData.data.profile.username} | Rookline`;
    } else {
      document.title = "Rookline | Chess.com game review";
    }
  }, [view, activeReview, playerData]);

  function goHome() {
    setView("home");
    setActiveReview(null);
    setGamesError(null);
    setHomeError(null);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function newSearch() {
    setView("home");
    setActiveReview(null);
    setGamesError(null);
    setHomeError(null);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function openReview(
    game: GameData,
    initialFocus: Color,
    back: "games" | "home",
    backLabel: string,
  ) {
    setActiveReview({ key: `${game.id}-${game.source}`, game, initialFocus, back, backLabel });
    setView("review");
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  async function handleSearchUsername(raw: string) {
    if (busy) return;
    setHomeError(null);
    setBusy("username");
    setPhase("Loading games…");
    try {
      const data = await fetchPlayerGames(raw, (next) => setPhase(next));
      const username = cleanUsernameInput(raw);
      setPlayerData({ data, username });
      setGamesError(null);
      setView("games");
      window.scrollTo({ top: 0, behavior: "auto" });
    } catch (reason) {
      setHomeError(errorMessage(reason, "Could not load that player. Try again."));
    } finally {
      setBusy(null);
      setPhase("");
    }
  }

  async function handleSearchLink(raw: string) {
    if (busy) return;
    const trimmed = raw.trim();
    if (!trimmed) {
      setHomeError("Paste a chess.com game link first.");
      return;
    }
    setHomeError(null);
    setBusy("link");
    setPhase("Fetching game…");
    try {
      const rawGame = await fetchGameFromLink(trimmed);
      const game = gameFromRaw(rawGame, "link");
      openReview(game, "w", "home", "New review");
    } catch (reason) {
      setHomeError(errorMessage(reason, "Could not load that game. Check the link and try again."));
    } finally {
      setBusy(null);
      setPhase("");
    }
  }

  function handleLoadDemo() {
    if (busy) return;
    setHomeError(null);
    openReview(DEMO_GAME, DEMO_FOCUS_COLOR, "home", "New review");
  }

  function handleSelectGame(raw: RawChessComGame) {
    if (!playerData) return;
    try {
      const game = gameFromRaw(raw, "account");
      const username = playerData.username.toLowerCase();
      const isWhite = game.white.username.toLowerCase() === username;
      const isBlack = game.black.username.toLowerCase() === username;
      const focusColor: Color = isWhite ? "w" : isBlack ? "b" : "w";
      setGamesError(null);
      openReview(game, focusColor, "games", "All games");
    } catch (reason) {
      setGamesError(errorMessage(reason, "Could not read that game. Try another one."));
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function handleBackFromReview() {
    if (activeReview?.back === "games" && playerData) {
      setActiveReview(null);
      setView("games");
      window.scrollTo({ top: 0, behavior: "auto" });
    } else {
      newSearch();
    }
  }

  if (view === "review" && activeReview) {
    return (
      <ReviewView
        key={activeReview.key}
        game={activeReview.game}
        initialFocus={activeReview.initialFocus}
        backLabel={activeReview.backLabel}
        onBack={handleBackFromReview}
        onHome={goHome}
      />
    );
  }

  if (view === "games" && playerData) {
    return (
      <GamesView
        data={playerData.data}
        profileUsername={playerData.username}
        error={gamesError}
        onSelectGame={handleSelectGame}
        onBack={newSearch}
        onHome={goHome}
      />
    );
  }

  return (
    <Landing
      busy={busy}
      phase={phase}
      error={homeError}
      onSearchUsername={handleSearchUsername}
      onSearchLink={handleSearchLink}
      onLoadDemo={handleLoadDemo}
      onClearError={() => setHomeError(null)}
    />
  );
}
