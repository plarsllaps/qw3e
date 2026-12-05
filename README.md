# CodePulse Studio — Automated Programming Video Pipeline

A Node 22 (TypeScript) application that ingests programming news from free sources, writes tightly paced scripts with a free-tier LLM, synthesizes voiceovers with free TTS, renders **dual-format MP4 videos** (`16:9` landscape + `9:16` vertical YouTube Shorts) using FFmpeg, and runs twice-daily on a background worker.

## Current Delivery Status

- **Phase 1 (Content Pipeline — Complete)**:
  - **Free Source Ingestion**: Pulls live updates from GitHub Releases API, Hacker News Firebase API, and RSS/Atom developer blogs.
  - **7-Day Topic Deduplication & Format Rotation**: Prevents repeating covered URLs, topic keys, or semantically overlapping subjects within 7 days, and rotates formats (`News Roundup` -> `What's New in X` -> `Quick Tip`).
  - **Free-Tier LLM Scripting**: Generates structured scripts (with Title A/B variants, timed code snippet segments, and TTS-ready narration) via `@google/genai` (`gemini-4-hydrogen` with `gemini-3.1-flash-lite` fallback).
  - **Free Voiceover Synthesis**: Synthesizes 24 kHz WAV narration via Gemini TTS (`gemini-3.8-flash-lite-tts`) with automatic or selectable fallback to local FFmpeg `libflite`.
  - **Dual-Format FFmpeg Rendering**: Renders both a `16:9` landscape short and a `9:16` mobile YouTube Shorts MP4 (`<= 59s`), featuring syntax-highlighted code cards, procedural motion grid, audio waveforms, and burned-in `.ass` captions (zero external stock API keys required).
- **Phase 2 (Background Worker & Scheduling — Complete)**:
  - **Independent Background Worker**: Runs twice daily (`09:00` & `17:30` default, configurable timezone) either inside the Node server or as a standalone CLI daemon (`npm run worker`) independent of any browser tab.
  - **Automatic Retries & Duplicate Guard**: Tracks executed daily slots, supports missed-slot catch-up windows, and retries failed jobs with exponential backoff.
  - **Analytics-Ready Window Optimizer**: Retains default posting times until sufficient YouTube Analytics samples are available, then automatically shifts to peak engagement windows.

- **Phase 3 (YouTube OAuth, Quota Guard & Upload Retries — Complete)**:
  - **Dual OAuth Modes**: Connect via **Persistent AES-256-GCM Encrypted Refresh Tokens** (`data/youtube-token.enc.json`) for unattended background uploads, or **Session-Only Memory Auth** (cleared on logout/reload/restart).
  - **Dual-Format Resumable Upload**: Streams `16:9` landscape and `9:16` `#Shorts` MP4 files directly to YouTube Data API v3 (`youtube.upload`), alternating Title Variant A/B for A/B analytics testing.
  - **Pacific Time Quota Ledger & Retry Queue**: Tracks both the dedicated `100` calls/day `videos.insert` upload allocation and the `10,000` units/day general API pool (resetting at midnight `America/Los_Angeles`), reserves metadata units, and retries failed uploads with exponential backoff.
- **Phase 4 (Performance & A/B Insights Dashboard — Complete)**:
  - **Per-Video Analytics**: Syncs views, watch time (`estimatedMinutesWatched`), CTR, and audience retention (`averageViewPercentage`) from YouTube Data & Analytics APIs.
  - **Optimization Insights**: Compares Title A vs Title B performance, format retention (`News Roundup` vs `What's New in X` vs `Quick Tip`), and feeds real engagement samples back into the Phase 2 posting-window optimizer.

---

## Prerequisites

- **Node.js 22+** (`node -v`)
- **FFmpeg & FFprobe** installed on `PATH` with `libx264`, `libfreetype`, `libass`, `librsvg`, and `libflite` enabled:
  - Ubuntu / Debian: `sudo apt-get install ffmpeg`
  - macOS: `brew install ffmpeg`

## Setup Steps

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   - `GEMINI_API_KEY`: Required for Gemini script generation and Gemini TTS.
   - `GOOGLE_OAUTH_CLIENT_ID` & `GOOGLE_OAUTH_CLIENT_SECRET`: Google Cloud OAuth 2.0 Web Application credentials with **YouTube Data API v3** and **YouTube Analytics API** enabled.
   - `TOKEN_ENCRYPTION_KEY`: Secret passphrase (min 8 chars, recommended 32+ chars) for AES-256-GCM persistent refresh tokens.
   - `PORT`: Server port (defaults to `3000`).
   - `WORKER_EMBEDDED`: Defaults to `true` (runs background scheduler inside the web server). Set to `false` if running the standalone daemon separately.

3. **Register YouTube OAuth Redirect URIs in Google Cloud Console**:
   - Navigate to **APIs & Services -> Credentials -> Create OAuth Client ID (Web Application)**.
   - Add your callback URI(s) ending in `/api/auth/youtube/callback` (e.g., `http://localhost:3000/api/auth/youtube/callback` for local runs, plus your hosted container URL shown inside the **YouTube & Quota** tab).

4. **Run unit tests**:
   ```bash
   npm test
   ```

5. **Start the web server & embedded worker**:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` in your browser.

6. **Run the standalone background worker on a local machine**:
   ```bash
   npm run worker
   ```
   The standalone worker coordinates with the web server via `data/worker-heartbeat.json` so scheduled slots never run twice.

7. **Build for production**:
   ```bash
   npm run build
   npm start
   ```

