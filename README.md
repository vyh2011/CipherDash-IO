# CipherDash.IO — A1Z26 Cipher Trainer & Speedrun Arena

CipherDash.IO is a zero-build static web application written in standard HTML, CSS, and vanilla JavaScript ES modules for mastering A1Z26 (`A = 1` through `Z = 26`) decoding. You can upload the files directly to **GitHub Pages** without compiling anything.

## Deploying to GitHub Pages

Upload `index.html`, `styles.css`, `firebase-applet-config.json`, `favicon2.png`, and the `js/` directory directly to any GitHub repository branch or `docs/` folder and enable **GitHub Pages**—no `npm install`, bundler, or backend server is required. To allow Google Sign-In score submissions from your deployed GitHub Pages hostname, add `<username>.github.io` under **Firebase Console -> Authentication -> Settings -> Authorized domains**.

## Features

- **Train Mode**: Practice Single Letters or multi-word phrases (`Beginner`, `Intermediate`, `Advanced`, `1–6` words) with interactive underline slots, drop/rejection animations, Web Audio tones, 8 configurable settings, and a clickable `A–Z` reference key.
- **Curated Offline English Dictionary**: Selects unrelated, family-friendly real English dictionary words across `Beginner`, `Intermediate`, and `Advanced` tiers with full weak-letter targeting and zero context guessing.
- **5-Phrase Speedrun Mode & Dark Focus Arena**: Generates 5 phrases totaling exactly 80 letters—the first 4 phrases contain 3–4 dictionary words (15–20 letters each) covering all 26 letters `A–Z`, and the 5th phrase matches the remaining letters to hit 80—with an "I'm Ready!" confirmation popup, a 3-second countdown, and a deep-focus dark background with subtle ambient blue animations.
- **1v1 Live Race (Room Code)**: Create a 6-character room code or shareable invite link (`?mode=speedrun&room=CODE`) or jump straight in via the **Join Game** button on Train/Leaderboard to race another player live over TLS WebSockets (`esm.run/mqtt`) on the exact same 5 phrases.
- **Global & Local Leaderboard**: View top 80-letter runs globally via Firebase Firestore (or toggle to browser-local runs) without any backend server, and sign in with Google to post verified global scores.
