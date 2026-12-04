# AGENTS.md

**Read [README.md](./README.md) first — it is the single source of truth.**

Quick path:

1. `npm install` (idempotent; installs the engine and sets up `.venv` if Python is present)
2. copy `specs/_template.json` → `specs/<slug>.json`; one sentence per scene; every scene gets a Pexels `query`
3. `npm run make -- specs/<slug>.json`
4. output: `outputs/<slug>/video/<slug>-<wxh>.mp4`

**TTS is always snipsound (never qwen). Pexels is always used. Captions are always on.**
