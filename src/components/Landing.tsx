import { useRef, useState, type FormEvent } from "react";
import {
  ArrowRight,
  CircleAlert,
  Link2,
  LoaderCircle,
  Play,
  UserRound,
} from "lucide-react";
import { CLASS_META, CLASS_ORDER } from "../lib/classifications";
import {
  ENGINE_OPTIONS,
  getEngineOption,
  loadEngineId,
  saveEngineId,
} from "../lib/engines";
import type { EngineId } from "../types";
import { AppHeader, BrandMark } from "./AppHeader";
import { Board } from "./Board";
import { ClassIcon } from "./ClassBadge";

const HERO_FEN = "1n2kb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/2KR4 w k - 0 17";
const SAMPLE_GAME_LINK = "https://www.chess.com/game/live/188463846084";

interface LandingProps {
  busy: "username" | "link" | null;
  phase: string;
  error: string | null;
  onSearchUsername: (value: string) => void;
  onSearchLink: (value: string) => void;
  onLoadDemo: () => void;
  onClearError: () => void;
}

const STEPS = [
  {
    number: "01",
    title: "Load a game",
    text: "Enter your chess.com username to pick from your latest games, or paste a finished live or daily game link.",
  },
  {
    number: "02",
    title: "Stockfish checks each position",
    text: "The engine runs on your own device. It compares the move you played with the best moves it can find.",
  },
  {
    number: "03",
    title: "Read the review",
    text: "Each move gets a rating, a short reason, and a better line when one exists. The report points to the moments that decided the game.",
  },
];

export function Landing({
  busy,
  phase,
  error,
  onSearchUsername,
  onSearchLink,
  onLoadDemo,
  onClearError,
}: LandingProps) {
  const [mode, setMode] = useState<"username" | "link">("username");
  const [value, setValue] = useState("");
  const [engineId, setEngineId] = useState<EngineId>(() => loadEngineId());
  const inputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);

  const isBusy = busy !== null;
  const selectedEngine = getEngineOption(engineId);

  function chooseEngine(next: EngineId) {
    saveEngineId(next);
    setEngineId(next);
  }

  function switchMode(next: "username" | "link") {
    if (isBusy || next === mode) return;
    setMode(next);
    setValue("");
    onClearError();
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy) return;
    if (mode === "username") onSearchUsername(value);
    else onSearchLink(value);
  }

  function tryHikaru() {
    if (isBusy) return;
    setMode("username");
    setValue("hikaru");
    onClearError();
    onSearchUsername("hikaru");
  }

  function fillSampleLink() {
    if (isBusy) return;
    setMode("link");
    setValue(SAMPLE_GAME_LINK);
    onClearError();
    window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
  }

  function scrollToSearch() {
    searchRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 450);
  }

  const submitLabel =
    phase || (busy === "link" ? "Fetching game…" : busy === "username" ? "Loading games…" : "Load games");

  return (
    <div className="landing">
      <AppHeader onHome={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
        <nav className="landing-nav" aria-label="Main">
          <a href="#how-it-works">How it works</a>
          <a href="#ratings">Move ratings</a>
          <button type="button" className="nav-cta" onClick={scrollToSearch}>
            Review a game
          </button>
        </nav>
      </AppHeader>

      <main>
        <section className="hero" id="review-search" ref={searchRef}>
          <div className="hero__copy">
            <h1 className="hero__title">Find the move that changed your game.</h1>
            <p className="hero__lede">
              Rookline runs Stockfish inside your browser on your chess.com games. Each move gets
              a rating and a plain-English reason. When there was a better move, you will see it.
            </p>

            <div className="search-card">
              <div className="search-tabs" role="tablist" aria-label="Import method">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "username"}
                  className={`search-tab ${mode === "username" ? "is-active" : ""}`}
                  onClick={() => switchMode("username")}
                >
                  <UserRound size={15} aria-hidden="true" />
                  <span className="search-tab__label-long">Chess.com username</span>
                  <span className="search-tab__label-short">Username</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "link"}
                  className={`search-tab ${mode === "link" ? "is-active" : ""}`}
                  onClick={() => switchMode("link")}
                >
                  <Link2 size={15} aria-hidden="true" />
                  Game link
                </button>
              </div>

              <form className="search-form" onSubmit={handleSubmit} noValidate>
                <label htmlFor="review-input" className="sr-only">
                  {mode === "username" ? "Chess.com username" : "Chess.com game link"}
                </label>
                <div className="search-input-wrap">
                  {mode === "username" ? (
                    <span className="search-input__prefix" aria-hidden="true">
                      @
                    </span>
                  ) : (
                    <Link2 size={18} className="search-input__icon" aria-hidden="true" />
                  )}
                  <input
                    id="review-input"
                    ref={inputRef}
                    className="search-input"
                    type="text"
                    inputMode={mode === "username" ? "text" : "url"}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    placeholder={
                      mode === "username"
                        ? "Enter a chess.com username"
                        : "https://www.chess.com/game/…"
                    }
                    value={value}
                    onChange={(event) => {
                      setValue(event.target.value);
                      if (error) onClearError();
                    }}
                    disabled={isBusy}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? "search-error" : "search-hint"}
                  />
                </div>
                <button type="submit" className="primary-btn search-submit" disabled={isBusy}>
                  {isBusy ? (
                    <>
                      <LoaderCircle size={18} className="spin" aria-hidden="true" />
                      <span>{submitLabel}</span>
                    </>
                  ) : (
                    <>
                      <span>{mode === "username" ? "Load games" : "Review game"}</span>
                      <ArrowRight size={18} aria-hidden="true" />
                    </>
                  )}
                </button>
              </form>

              {error ? (
                <div className="search-error" id="search-error" role="alert">
                  <CircleAlert size={17} aria-hidden="true" />
                  <span>{error}</span>
                </div>
              ) : (
                <p className="search-hint" id="search-hint">
                  {mode === "username"
                    ? "We load your latest public games. Pick one, and the review starts."
                    : "Paste a finished live or daily game link from chess.com."}
                </p>
              )}

              <div className="search-examples" aria-label="Examples">
                <span>Try</span>
                <button type="button" onClick={tryHikaru} disabled={isBusy}>
                  @hikaru
                </button>
                <button type="button" onClick={onLoadDemo} disabled={isBusy}>
                  <Play size={11} aria-hidden="true" />
                  Sample review
                </button>
                <button type="button" onClick={fillSampleLink} disabled={isBusy}>
                  Example link
                </button>
              </div>
            </div>

            <div className="engine-picker" role="group" aria-label="Analysis engine">
              <div className="engine-picker__top">
                <span className="engine-picker__label">Engine</span>
                <span className="engine-picker__meta">
                  {selectedEngine.engineLabel}, depth {selectedEngine.depth}
                </span>
              </div>
              <div className="segmented engine-picker__options">
                {ENGINE_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={engineId === option.id ? "is-active" : ""}
                    aria-pressed={engineId === option.id}
                    onClick={() => chooseEngine(option.id)}
                    title={`${option.engineLabel}: ${option.summary}`}
                  >
                    {option.name} <small>{option.sizeLabel}</small>
                  </button>
                ))}
              </div>
              <p className="engine-picker__hint">
                {selectedEngine.summary} {selectedEngine.timeHint} It runs on your device.
              </p>
            </div>

            <p className="hero__trust">
              <span>Free to use</span>
              <span>No sign-in</span>
              <span>Runs on your device</span>
            </p>
          </div>

          <div className="hero__art" aria-hidden="true">
            <div className="review-desk">
              <div className="review-desk__bar">
                <div className="review-desk__title">
                  <strong>Opera Game</strong>
                  <span>Paris, 1858</span>
                </div>
                <span className="review-desk__sample">Sample review</span>
              </div>

              <div className="review-desk__board">
                <Board
                  fen={HERO_FEN}
                  orientation="w"
                  arrows={[{ from: "d1", to: "d8", color: "good" }]}
                  className="board--hero"
                  animate={false}
                />
              </div>

              <div className="review-desk__sheet">
                <div className="sheet-move">
                  <ClassIcon kind="brilliant" size="md" />
                  <div>
                    <div className="sheet-move__line">
                      <strong>16. Qb8+!!</strong>
                      <span className="sheet-move__rating" data-class="brilliant">
                        Brilliant
                      </span>
                    </div>
                    <p>A queen sacrifice that forces mate.</p>
                  </div>
                </div>
                <div className="sheet-move">
                  <ClassIcon kind="best" size="md" />
                  <div>
                    <div className="sheet-move__line">
                      <strong>17. Rd8#</strong>
                      <span className="sheet-move__rating" data-class="best">
                        Best
                      </span>
                    </div>
                    <p>Rook to d8. Checkmate.</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="steps-band" id="how-it-works" aria-labelledby="steps-title">
          <div className="section-inner steps-layout">
            <div className="section-intro">
              <h2 id="steps-title">How the review works</h2>
              <p className="section-intro__text">
                No account and no setup. Load a game, and let the engine check the hard parts.
              </p>
            </div>

            <ol className="steps-list">
              {STEPS.map((step) => (
                <li className="step-row" key={step.number}>
                  <span className="step-row__number">{step.number}</span>
                  <div>
                    <h3>{step.title}</h3>
                    <p>{step.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="ratings-section" id="ratings" aria-labelledby="ratings-title">
          <div className="section-inner">
            <div className="section-intro section-intro--row">
              <h2 id="ratings-title">Move ratings</h2>
              <p className="section-intro__text">
                Rookline uses twelve labels in the chess.com style. They come from Stockfish’s
                evaluation, your rating, and expected points, not from chess.com itself.
              </p>
            </div>

            <div className="ratings-list">
              {CLASS_ORDER.map((kind) => {
                const meta = CLASS_META[kind];
                return (
                  <article className="rating-row" data-class={kind} key={kind}>
                    <ClassIcon kind={kind} size="md" />
                    <h3>{meta.label}</h3>
                    <p>{meta.blurb}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section className="closing-band" aria-labelledby="closing-title">
          <div className="section-inner closing-cta">
            <div>
              <h2 id="closing-title">Review your latest game.</h2>
              <p>Load a game and find the first turning point in about a minute.</p>
            </div>
            <button type="button" className="light-btn" onClick={scrollToSearch}>
              Review a game
            </button>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="section-inner site-footer__inner">
          <div className="site-footer__brand">
            <BrandMark size={24} />
            <span>Rookline</span>
          </div>
          <p>
            Independent chess.com game review. Not affiliated with Chess.com. Analysis by Stockfish
            (GPLv3), run in your browser. Move ratings are engine estimates, not official chess.com
            ratings.
          </p>
        </div>
      </footer>
    </div>
  );
}
