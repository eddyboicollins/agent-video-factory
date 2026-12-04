# Remotion engine

The video engine for this workspace. A spec JSON becomes an MP4; you normally
drive it from the workspace root:

```powershell
node ..\make.mjs ..\specs\example-9x16.json
```

## What is here

| Path | What it is |
|---|---|
| `src\engine\` | Spec types, scene renderer, captions, generic composition |
| `src\generated\spec.ts` | The resolved spec the engine renders (written by the pipeline) |
| `src\captions.ts` | Word-by-word captions (written by the pipeline) |
| `src\Root.tsx` | Registers the `Video` composition |
| `scripts\pipeline.mjs` | TTS → tighten → captions → B-roll → build → package → render |
| `scripts\audio\` | Optional Python helpers (tighten, captions, verify, preview) |
| `public\vo\` | Voiceover audio, grouped by slug |
| `public\stock\` | Pexels clips, grouped by slug |
| `public\brand\` | Optional logo files for the `end` card |

## Direct render

```powershell
cd my-video
node node_modules\@remotion\cli\remotion-cli.js render Video ..\outputs\mine\video\mine.mp4 --log=info --port=3123
node node_modules\@remotion\cli\remotion-cli.js still Video ..\outputs\mine\frame.png --frame=60 --port=3123
```

`src\generated\spec.ts` is what renders. Run `make.mjs` first, or edit the spec
and rebuild.

## Scene types

`stock`, `image`, `text`, `panel`, `split`, `metric`, `end`. See
`..\specs\README.md` for every field.

## Add a scene type

Only when a shot cannot be expressed with the existing types:

1. Add the type to `src\engine\types.ts`.
2. Add a branch in `src\engine\SceneView.tsx`.
3. Keep the same design tokens (`spec.theme`) and caption component.
