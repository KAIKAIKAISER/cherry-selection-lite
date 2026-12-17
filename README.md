# Cherry Selection Lite

A lightweight **Rust + Tauri v2** extraction of [Cherry Studio](https://github.com/CherryHQ/cherry-studio)'s **Selection Assistant (划词助手)** and multi-provider API integration, replicating the original Cherry Studio UI while dramatically reducing disk and memory footprint.

## Features

- **Global Selection Assistant (Windows)**:
  - Trigger modes: Direct selection (`selected`), `Ctrl` key hold/tap (`ctrlkey`), or Global Shortcut (`shortcut`).
  - Non-activating frameless floating toolbar (`WS_EX_NOACTIVATE`) that never steals focus from the active app.
  - Application filter (Blacklist / Whitelist by `.exe` process name).
  - Compact & full label toolbar modes, custom actions with `{{text}}` prompt templates, and drag-to-reorder actions.
- **Action Result Window**:
  - Pixel-aligned Cherry Studio UI: Pin-on-top, opacity slider (20%–100%), remember window size, auto-close on blur, and floating bottom shortcut bar (`Esc` / `R` / `C`).
  - Dedicated bidirectional **Translate** view with automatic language detection, plus **General** streaming Markdown view with reasoning panel and follow-up chat.
- **Multi-Provider API Support**:
  - Built-in presets for OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter, SiliconFlow, Ollama, plus custom OpenAI-compatible/Anthropic/Gemini providers.
  - Remote `/models` fetching, connection testing, custom HTTP/SOCKS proxy support, and independent default selection / translation model assignment.

## Development

```bash
pnpm install
pnpm tauri dev
```

## Build Windows Installer

```bash
pnpm tauri build --bundles nsis
```
