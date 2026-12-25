# Escribolt

Open-source, local-first dictation and bot-free meeting recording for macOS, with AI chat over your notes and a local MCP server for Claude, Cursor and Codex. Runs offline on Apple Silicon or with your own API keys.

[![Latest release](https://img.shields.io/github/v/release/IAMJUNKI/escribolt?label=release)](https://github.com/IAMJUNKI/escribolt/releases/latest)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-blue)](./LICENSE)
[![Platform: macOS Apple Silicon](https://img.shields.io/badge/macOS-Apple%20Silicon-black?logo=apple)](https://docs.escribolt.com/getting-started/requirements)
[![Downloads](https://img.shields.io/github/downloads/IAMJUNKI/escribolt/total)](https://github.com/IAMJUNKI/escribolt/releases)

**[⬇ Download for macOS (Apple Silicon)](https://github.com/IAMJUNKI/escribolt/releases/latest/download/Escribolt-arm64.dmg)** · [Website](https://escribolt.com) · [Documentation](https://docs.escribolt.com) · [Pricing](https://escribolt.com/pricing) · [Blog & Guides](https://escribolt.com/blog)

<p align="center"><img src="docs/demo.gif" alt="Holding fn to dictate a coding prompt into an AI coding agent with Escribolt" width="720"></p>

## Why Escribolt

- **Open source (AGPL-3.0).** Read the code that handles your microphone and meetings.
- **Runs fully on your Mac.** Speech models (Whisper or Parakeet) and a Qwen 3.5 language model run locally through MLX. After a one-time model download, no account, API key, or internet connection is needed.
- **No meeting bot.** Records your mic and macOS system audio directly, so nobody sees a bot join Zoom, Meet, Teams, or Slack Huddles.
- **Works with your AI tools.** Claude, Cursor, Codex and other apps can search your notes and meetings through a local, read-only MCP server.
- **Bring your own keys, 0% markup.** Use OpenAI, Anthropic, Gemini, Groq, Deepgram, xAI, or any OpenAI-compatible server and pay your provider directly.
- **Free without an account.** Local and BYOK use are free forever. Paid plans only add managed cloud processing and sync.

## Features

### [Dictation in any app](https://escribolt.com/dictation)

Hold `fn` (or press `fn + space` hands-free) and talk; the text appears at your cursor in any Mac app, from Slack to Cursor to the terminal. Add your own jargon to the Dictionary and set replacements so names and technical terms come out right, and find past dictations in History.

<p align="center"><img src="docs/images/settings-dictionary.webp" alt="Dictionary settings with custom words like Kubernetes and replacements like post gress to PostgreSQL" width="640"></p>

### [Bot-free meeting recording](https://escribolt.com/recording)

Escribolt notices when Zoom, Google Meet, Microsoft Teams, or a Slack Huddle starts using your mic and offers to record. It captures your microphone and the Mac's system audio directly, so no bot joins the call. You can also import audio or video files.

<p align="center"><img src="docs/images/meeting-prompt.webp" alt="Meeting detected popup for Zoom with a Start recording button" width="420"></p>

When the meeting ends you get a transcript and a summary with decisions, action items, and open questions.

<p align="center"><img src="docs/images/meeting-summary.webp" alt="A meeting summary with a snapshot, decisions, an action items table, and open questions" width="720"></p>

### [Ask, with citations](https://escribolt.com/chats)

Ask questions across your notes, meetings, and folders, and use `@` mentions to pick the context. Every answer cites its sources with numbered links back to the exact note or meeting.

<p align="center"><img src="docs/images/ask-citations.webp" alt="Ask answering a question about launch risks with numbered citations and a Sources row" width="720"></p>

### Your notes in Claude, Cursor and Codex (local MCP)

Escribolt includes a read-only MCP server that runs on your Mac while the app is open. Connected AI apps can search and read your notes, spaces, meeting recordings, transcripts, and chats, so you can ask things like "Find the meeting where we discussed pricing and list what we decided."

- **One-click setup** in Settings > MCP & AI Tools for Claude Desktop, Claude Code, Codex, Cursor, Antigravity, VS Code, OpenCode, Windsurf, and LM Studio. For any other MCP client that uses stdio, copy the JSON. No separate Node.js install is needed.
- **Read-only.** Connected apps can't edit or delete anything, and they never see your dictation history, API keys, or account credentials.
- **You choose what connects.** The server itself is local, but a connected app that uses a cloud model sends what it reads to its own provider. You can turn the server off at any time.

### Also included

- **On-device models:** compare, download, switch, and unload models in Settings > On-device models. Idle models leave memory on their own.
- **Quick Notes:** capture a thought with `Command+Control+N` in a sticky note.
- **Exports:** clean Markdown to Obsidian, Apple Notes, HTML, or PDF.
- **Companion CLI & native macOS helpers:** Swift helpers for the global `fn` key and system audio loopback.

## Where Your Data Goes

Each workflow (dictation, meetings, chats, summaries) can run **On this Mac** or in the **Cloud**, and you choose per workflow in Settings > AI Engine.

<p align="center"><img src="docs/images/settings-ai-engine.webp" alt="AI Engine settings with an On this Mac or Cloud switch for each workflow and your own API keys as the cloud provider" width="640"></p>

| | On this Mac | Your own keys (BYOK) | Escribolt PRO |
| --- | --- | --- | --- |
| **Speech-to-text** | Local Whisper or Parakeet. Audio never leaves the Mac. | Sent straight to your provider (Deepgram, OpenAI, or Groq). | Deepgram Nova-3 through Escribolt. Audio is not kept after processing. |
| **Summaries & chats** | Local Qwen model. | Sent straight to your LLM provider, with only the context you select. | Escribolt's managed models. Not kept after delivery. |
| **Cost** | Free | Free (your provider bills you) | Paid plan or free starter credits |

API keys are encrypted in the macOS Keychain and sent only to their own provider. Escribolt records audio only, never video or your screen. Full details: [Where Your Data Goes](https://docs.escribolt.com/privacy/data-flow).

## Requirements & Known Limitations

- **macOS 13.5 or later on Apple Silicon** (M1 or newer). Intel Macs are not supported.
- Running on this Mac downloads two models the first time each is used, about **3.5 GB** in total with the defaults:

  | Model | Used for | Download |
  | --- | --- | --- |
  | Whisper Large v3 Turbo (4-bit, MLX), default | Speech-to-text in 99 languages | ~0.46 GB |
  | Parakeet TDT 0.6B v3 (MLX), optional | Faster speech-to-text in 25 European languages; doesn't use your Dictionary words | ~2.5 GB |
  | Qwen 3.5 4B (4-bit, MLX), default | AI: summaries and Ask chats | ~3.1 GB |
  | Qwen 2.5 7B Instruct (4-bit, MLX), optional | AI: the previous default | ~4.3 GB |

  Dictation-only use needs just a speech model. Using your own keys or PRO for a workflow skips that workflow's download.
- When running on this Mac, transcripts appear after the meeting ends (no live transcript) and speakers are labelled *You* and *Them* rather than numbered.

## Documentation & Guides

- [Quick Start & macOS Permissions](https://docs.escribolt.com/getting-started/quick-start)
- [Where Your Data Goes (Privacy & Data Flow)](https://docs.escribolt.com/privacy/data-flow)
- [Plans & Usage](https://docs.escribolt.com/privacy/plans-usage)
- [Voice Coding on Mac (Cursor, Claude Code & Terminal)](https://escribolt.com/blog/voice-coding-mac-cursor-claude-code-terminal)
- [Open-Source Mac Dictation with Whisper and BYOK](https://escribolt.com/blog/open-source-mac-dictation-whisper-byok)
- [Bot-Free Meeting Recording on Mac](https://escribolt.com/blog/bot-free-meeting-recording-zoom-meet-teams-mac)
- [Offline Voice AI on Apple Silicon](https://escribolt.com/blog/offline-voice-ai-apple-silicon-whisper-local-llm)

---

## Building from Source

You only need this section to develop Escribolt. To use the app, [download the DMG](https://github.com/IAMJUNKI/escribolt/releases/latest/download/Escribolt-arm64.dmg).

### Development Requirements

- macOS on Apple Silicon.
- Xcode Command Line Tools.
- Node.js 20 or newer.
- npm 10 or newer.
- Python 3.11 or newer.

Install Xcode Command Line Tools with:

```bash
xcode-select --install
```

### Getting Started

Clone the repository and install JavaScript dependencies:

```bash
git clone https://github.com/IAMJUNKI/escribolt.git
cd escribolt
npm install
```

Create a Python virtual environment and install backend dependencies:

```bash
python3 -m venv venv
venv/bin/python -m pip install --upgrade pip
npm run pydeps
```

Create a local environment file:

```bash
cp .env.example .env
```

The default environment points account and cloud features at the Escribolt API:

```text
ESCRIBOLT_BACKEND_URL=https://api.escribolt.com
```

Local notes, local capture, and local development workflows can run without server credentials. Cloud account, billing, and managed AI features require a compatible backend service.

### Development

Start the desktop app in development mode:

```bash
npm start
```

This starts:

- React on `localhost:3000`.
- The Python backend on `localhost:8000`.
- The Electron desktop shell.

Use backend reload while editing Python code:

```bash
npm run start:dev
```

Build native macOS helper binaries when working on keyboard or loopback audio features:

```bash
npm run build:mac-fn-key-helper
npm run build:mac-loopback-helper
```

### Tests

Run the focused Node test suite:

```bash
npm run test:node
```

Run the React production build:

```bash
npm run build
```

Run Python tests:

```bash
venv/bin/python -m pip install pytest
venv/bin/python -m pytest backend
```

### Project Structure

```text
backend/        Local Python backend for transcription, recording, and model workflows
bin/            Companion CLI and local MCP server
native/         Swift sources for macOS helper binaries
public/         Electron main process and shared runtime modules
src/            React renderer app
scripts/        Development helper scripts
```

### Configuration

Runtime defaults live in [.env.example](./.env.example). Copy it to `.env` for local development and change values there. Do not commit `.env` or local credentials.

The public provider id for managed LLM routes is:

```text
ESCRIBOLT_PRO_LLM_PROVIDER_ID=escribolt
```

## Contributing

Keep changes focused and easy to review. Prefer small pull requests with a clear description, screenshots for UI changes, and the relevant test output.

Before opening a pull request, run:

```bash
npm run build
npm run test:node
```

By contributing, you agree to the contributor terms in [CONTRIBUTING.md](./CONTRIBUTING.md).

## Security

Please do not open public issues for security reports. Follow the [vulnerability disclosure policy](https://docs.escribolt.com/policies/vulnerability-disclosure/).

Never commit secrets, `.env` files, databases, model caches, generated binaries, or local build output.

## License

Escribolt is open source under the GNU Affero General Public License v3.0 or later. See [LICENSE](./LICENSE).

The Escribolt name, logo, app icon, official builds, update channels, domains, and cloud services are not licensed under the AGPL. See [TRADEMARKS.md](./TRADEMARKS.md).

Commercial licenses are available for companies that need proprietary embedding, closed-source modifications, white-label distribution, managed deployments, or other terms outside the AGPL.
