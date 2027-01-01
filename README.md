# Binario

An Italian tutor that runs entirely on this computer, from A1 to B2.

**Start:** double-click `Start Binario.bat`. It opens http://localhost. Close the window to stop.

## What's in it

- **Path**: 40 units (10 per level), each with grammar, words, exercises, speaking and a role-play.
  A test per level (80% to pass) lets you skip ahead.
- **Talk**: free spoken conversation with corrections, which you get to fix yourself first. Tap a word in a reply to look it up and save it.
- **Review**: spaced repetition of your words, by voice or keyboard. Smart mode starts with the meaning
  and moves on to producing the Italian.
- **Words**: your collection. Each unit can also suggest more words using the local AI.

## How it teaches

- New words are recognised first, then written from memory, with other cards in between.
- Lessons open with up to two due words and mix in grammar from 1, 3 and 8 units ago.
- Words enter Review when a lesson is finished, and first come back the next day.
- Reviewing ahead of time doesn't stretch the schedule. Forgetting a word always resets it.

The rules live in `static/js/plan.js` and `schedule` in `app/store.py`.

## How it works

| Part | Tool |
| --- | --- |
| Speech recognition | Whisper large-v3 (faster-whisper), on the GPU with CPU fallback |
| Italian voice | Kokoro (`if_sara`, `im_nicola`), on the CPU |
| Conversation, corrections, look-ups | Ollama, `gemma4:e4b` by default |
| Server | FastAPI, reachable from this computer only |
| Progress | `data/progress.db` (SQLite). Copy this file to back up your progress |

Internet is needed only for the first install (`scripts/download_models.py`).

## Changing the course

Edit `content/*.txt`: `italian = english` for words and phrases, `[answer]` for the gap in a drill.
Restart the app afterwards.

Learners choose English or Dutch meanings when they make an account, and can switch in Settings.
The Dutch is in `content/nl/*.txt`, as `italian = dutch` with the Italian exactly as in `content/*.txt`;
a line without a translation is shown in English. Dutch wrong answers are in `static/js/similar-nl.js`.

## Tests

    uv run pytest
    node --test tests/*.test.mjs
    uv run python scripts/check_live.py    # with the app running

## On your phone

Run `Allow phone through firewall.bat` once, start the app, and scan the QR code in Settings with
the phone on the same Wi-Fi. The phone shows a certificate warning because the certificate is made
on this computer; accept it once. Delete `data/phone.key` and restart to revoke access.
