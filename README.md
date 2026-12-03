# Cipher26 — A1Z26 Cipher Trainer & Speedrun Arena

Cipher26 is a web application for mastering A1Z26 number-to-letter decoding (`A=1` through `Z=26`) through structured training drills and competitive 10-phrase speedruns.

## Modes

- **Train Mode**: Practice individual letters or Gemini-generated multi-word phrases (`# - # - #  /  # - # - #`) with adjustable difficulty (`Single Letters`, `Beginner`, `Intermediate`, `Advanced`), phrase word length (`1–6` words), weak-letter targeting, and training aids. The full A–Z reference key remains permanently visible at the bottom of Train mode.
- **Speedrun Mode**: Generates 10 random 2–4 word phrases via `gemini-3.1-flash-lite` guaranteeing every letter `A–Z` is used at least once across the run. Presents one phrase at a time with a prominent top-left stopwatch that starts on your first keystroke, advancing only on exact match.
- **Global Leaderboard**: Persists fastest verified speedrun times (`MM:SS.cc`, speed in `ch/s`, and accuracy) on the Express backend (`data/leaderboard.json`).

## Local Setup & GitHub Deployment

Requires Node.js 22+.

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables by copying `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
   Set `GEMINI_API_KEY` to your Gemini API key.
3. Run in development:
   ```bash
   npm run dev
   ```
4. Run unit tests:
   ```bash
   npm test
   ```
5. Build and run in production:
   ```bash
   npm run build
   npm start
   ```
