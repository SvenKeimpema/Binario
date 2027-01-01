# Binario

An Italian tutor that runs entirely on this computer, from A1 to B2.

**Start:** double-click `Start Binario.bat`. It opens http://localhost:8420. Close the window to stop.

## What's in it

- **Path**: 40 units (10 per level), each with grammar, words, exercises, speaking and a role-play.
  A test per level (80% to pass) lets you skip ahead.
- **Talk**: free spoken conversation with corrections. Tap a word in a reply to look it up and save it.
- **Review**: spaced repetition of your words, by voice or keyboard.
- **Words**: your collection. Each unit can also suggest more words using the local AI.

## How it works

| Part | Tool |
| --- | --- |
| Speech recognition | Whisper large-v3-turbo (faster-whisper), on the GPU with CPU fallback |
| Italian voice | Kokoro (`if_sara`, `im_nicola`), on the CPU |
| Conversation, corrections, look-ups | Ollama, `gemma4:e4b` by default |
| Server | FastAPI, reachable from this computer only |
| Progress | `data/progress.db` (SQLite). Copy this file to back up your progress |

Internet is needed only for the first install (`scripts/download_models.py`).

## Changing the course

Edit `content/*.txt`: `italian = english` for words and phrases, `[answer]` for the gap in a drill.
Restart the app afterwards.

## Tests

    uv run pytest
    node --test tests/text.test.mjs
    uv run python scripts/check_live.py    # with the app running

## On your phone

Run `Allow phone through firewall.bat` once, start the app, and scan the QR code in Settings with
the phone on the same Wi-Fi. The phone shows a certificate warning because the certificate is made
on this computer; accept it once. Delete `data/phone.key` and restart to revoke access.
