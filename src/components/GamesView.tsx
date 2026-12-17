import { useMemo } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, Info } from "lucide-react";
import type { PlayerGamesResult, RawChessComGame } from "../types";
import {
  formatDateLabel,
  formatTimeControl,
  playerName,
  resultText,
  timeClassLabel,
} from "../lib/format";
import { openingFromEcoUrl } from "../lib/openings";
import { AppHeader } from "./AppHeader";
import { Avatar } from "./ClassIcon";

interface GamesViewProps {
  data: PlayerGamesResult;
  profileUsername: string;
  error: string | null;
  onSelectGame: (game: RawChessComGame) => void;
  onBack: () => void;
  onHome: () => void;
}

function rawDateLabel(game: RawChessComGame): string {
  const dateHeader = game.pgn.match(/\[Date "([^"]+)"\]/)?.[1];
  const date = dateHeader || game.end_time;
  return formatDateLabel(date);
}

function rawOpeningName(game: RawChessComGame): string {
  const openingHeader = game.pgn.match(/\[Opening "([^"]+)"\]/)?.[1];
  if (openingHeader) return openingHeader;
  const ecoUrl = game.pgn.match(/\[ECOUrl "([^"]+)"\]/)?.[1] || game.eco || "";
  if (ecoUrl.includes("/openings/")) {
    const fromUrl = openingFromEcoUrl(ecoUrl);
    if (fromUrl) return fromUrl;
  }
  const ecoHeader = game.pgn.match(/\[ECO "([^"]+)"\]/)?.[1];
  return ecoHeader ? `ECO ${ecoHeader}` : "Opening";
}

export function GamesView({
  data,
  profileUsername,
  error,
  onSelectGame,
  onBack,
  onHome,
}: GamesViewProps) {
  const { profile, games, ratings, monthLabel } = data;
  const you = profileUsername.toLowerCase();

  const displayName = useMemo(() => {
    if (profile.name) return profile.name;
    return playerName(profile.username, profile.username);
  }, [profile]);

  return (
    <div className="app-shell">
      <AppHeader onHome={onHome}>
        <button type="button" className="ghost-btn" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          New search
        </button>
      </AppHeader>

      <main className="games-page">
        <section className="player-header" aria-label="Player">
          <div className="player-header__main">
            <Avatar src={profile.avatar} name={displayName} size="lg" />
            <div className="player-header__text">
              <h1 aria-label={`${profile.title ? `${profile.title} ` : ""}${displayName}`}>
                {profile.title ? <span className="title-badge">{profile.title}</span> : null}
                <span>{displayName}</span>
              </h1>
              <p className="player-handle">@{profile.username} on Chess.com</p>
            </div>
          </div>

          <dl className="player-ratings" aria-label="Ratings">
            {ratings.length > 0 ? (
              ratings.map((rating) => (
                <div className="player-rating" key={rating.label}>
                  <dt>{rating.label}</dt>
                  <dd>{rating.value}</dd>
                </div>
              ))
            ) : (
              <div className="player-rating">
                <dt>Ratings</dt>
                <dd>—</dd>
              </div>
            )}
          </dl>
        </section>

        <div className="games-heading">
          <div>
            <h2>Recent games</h2>
            <p>
              Showing {monthLabel}. Pick a game to review. Stockfish checks every move, usually in
              10 to 25 seconds.
            </p>
          </div>
          <span className="games-count">
            {games.length} {games.length === 1 ? "game" : "games"}
          </span>
        </div>

        {error ? (
          <div className="inline-alert" role="alert">
            {error}
          </div>
        ) : null}

        <section className="games-sheet" aria-label="Recent games">
          <div className="games-sheet__head" aria-hidden="true">
            <span>Players</span>
            <span>Result</span>
            <span>Opening</span>
            <span>Played</span>
            <span>Review</span>
          </div>

          {games.map((game, index) => {
            const whiteName = game.white?.username || "White";
            const blackName = game.black?.username || "Black";
            const youAreWhite = whiteName.toLowerCase() === you;
            const whiteWon = game.white?.result === "win";
            const blackWon = game.black?.result === "win";
            const result = whiteWon ? "1–0" : blackWon ? "0–1" : "½–½";
            const scoreLabel = whiteWon ? "White wins" : blackWon ? "Black wins" : "Draw";
            const ratingWhite = game.white?.rating;
            const ratingBlack = game.black?.rating;

            return (
              <button
                type="button"
                className="game-row"
                key={game.url || `${game.uuid}-${index}`}
                onClick={() => onSelectGame(game)}
                aria-label={`Review ${whiteName} versus ${blackName}, ${scoreLabel}`}
              >
                <div className="game-row__players">
                  <div className={`game-row__player ${whiteWon ? "is-winner" : ""}`}>
                    <span className="piece-dot piece-dot--w" aria-hidden="true" />
                    <span className="game-row__name">
                      {playerName(whiteName, "White")}
                      {youAreWhite ? <em className="you-tag">You</em> : null}
                    </span>
                    <span className="game-row__rating">{ratingWhite ?? "—"}</span>
                  </div>
                  <div className={`game-row__player ${blackWon ? "is-winner" : ""}`}>
                    <span className="piece-dot piece-dot--b" aria-hidden="true" />
                    <span className="game-row__name">
                      {playerName(blackName, "Black")}
                      {!youAreWhite && blackName.toLowerCase() === you ? (
                        <em className="you-tag">You</em>
                      ) : null}
                    </span>
                    <span className="game-row__rating">{ratingBlack ?? "—"}</span>
                  </div>
                </div>

                <div className="game-row__result">
                  <strong>{result}</strong>
                  <span>{resultText(whiteWon ? "1-0" : blackWon ? "0-1" : "1/2-1/2")}</span>
                </div>

                <div className="game-row__opening">
                  <span>{rawOpeningName(game)}</span>
                  <small>
                    {timeClassLabel(game.time_class)}, {formatTimeControl(game.time_control)},{" "}
                    {game.rated === false ? "Casual" : "Rated"}
                  </small>
                </div>

                <div className="game-row__date">
                  <CalendarDays size={13} aria-hidden="true" />
                  {rawDateLabel(game)}
                </div>

                <span className="game-row__cta">
                  Review
                  <ArrowRight size={14} aria-hidden="true" />
                </span>
              </button>
            );
          })}
        </section>

        <div className="games-footnote">
          <Info size={15} aria-hidden="true" />
          <span>
            Only finished public standard games from the latest month are listed. To review a
            different game, paste its link on the home page.
          </span>
        </div>
      </main>
    </div>
  );
}
