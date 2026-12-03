# CipherDash.IO — A1Z26 Cipher Trainer & Speedrun Arena

CipherDash.IO is a zero-build static web application written in standard HTML, CSS, and vanilla JavaScript ES modules for mastering A1Z26 (`A = 1` through `Z = 26`) decoding. You can upload the files directly to **GitHub Pages** without compiling anything.

## Deploying to GitHub Pages

Upload `index.html`, `styles.css`, and the `js/` directory directly to any GitHub repository branch or `docs/` folder and enable **GitHub Pages**—no `npm install`, bundler, or backend server is required.

## Features

- **Train Mode**: Practice Single Letters or multi-word phrases (`Beginner`, `Intermediate`, `Advanced`, `1–6` words) with interactive underline slots, drop/rejection animations, Web Audio tones, 8 configurable settings, and a clickable `A–Z` reference key.
- **Curated Offline English Dictionary**: Selects unrelated, family-friendly real English dictionary words across `Beginner`, `Intermediate`, and `Advanced` tiers with full weak-letter targeting and zero context guessing.
- **Optional Browser Gemini API (`esm.run`)**: Paste your own Gemini API key in the optional `AI Key` modal to generate English phrases directly from the browser using `https://esm.run/@google/genai` (stored only in your browser `localStorage`).
- **5-Phrase Speedrun Mode**: Generates 5 balanced 2–4 word phrases covering all 26 letters `A–Z`, hides the top header during active runs, pins 5 progress bars beneath the stopwatch, and saves fastest runs locally in `localStorage`.
- **1v1 Live Race (Room Code)**: Create a 6-character room code or shareable invite link (`?mode=speedrun&room=CODE`) directly inside Speedrun mode to race another player live over TLS WebSockets (`esm.run/mqtt`) on the exact same 5 phrases with a synchronized countdown, live opponent progress bar, and head-to-head finish comparison—zero custom server needed on GitHub Pages.
