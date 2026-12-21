<div align="center">

<img src="public/og.png" alt="ASCII Studio" width="720">

<h3>Turn pictures, GIFs and videos into ASCII art, right in your browser.</h3>

**[Open ASCII Studio → ascii.xouyi.dev](https://ascii.xouyi.dev)**

Nothing is uploaded. No account. Works offline once it has loaded.

<br>

<img src=".github/assets/looks.gif" alt="One video, several looks changing over time" width="760">

</div>

---

## What it does

| | |
|---|---|
| **31 looks, one click** | Colour, tinted, mono, outline, retro and vintage presets, each previewed live on your own file. Hover a preset to try it on the big preview, or roll the dice for a random one. |
| **A real timeline** | Trim, split, loop, snap, multi-select, undo and redo. Change the look over time with look regions that fade into each other. |
| **Sound that moves the picture** | Add a song and the look reacts to bass, mids, treble and beats. 24 ready-made Audio FX presets, or Auto picks one for your track. |
| **A code panel** | An editor types code over the video while the picture builds itself, as if the art were being programmed live. Write it yourself, use a sample, or let an AI write it. |
| **Export anywhere** | PNG, GIF, MP4 (with sound), TXT, HTML, SVG, ANSI and terminal animations, in ready-made sizes for Instagram, TikTok, YouTube, Spotify, Discord, X and Twitch. |
| **Live camera and screen** | Your webcam or screen as live ASCII, with photos, recordings, hand-tracked portals and person masks. A streamer mode feeds OBS. |
| **Private** | Every pixel is processed on your device. Projects live in your browser and come back when you return. |

## A look around

<table>
  <tr>
    <td width="50%"><img src=".github/assets/editor.png" alt="The editor with presets and the timeline"><br><sub><b>Presets.</b> Every card is your own file in that look.</sub></td>
    <td width="50%"><img src=".github/assets/look.png" alt="The Look tab"><br><sub><b>Look.</b> Characters, colour, tone, detail, glow, effects and finish, each with its own reset.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src=".github/assets/code.png" alt="The code panel typing over the picture"><br><sub><b>Code.</b> Ten editor themes; the picture builds while the code is typed.</sub></td>
    <td width="50%"><img src=".github/assets/export.png" alt="The Export tab"><br><sub><b>Export.</b> Picture, video, GIF and text formats with the real output size and file size.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src=".github/assets/start.png" alt="The start screen"><br><sub><b>Start.</b> Drop a file, paste one, or open a demo, the camera or a QR code.</sub></td>
    <td width="50%" align="center"><img src=".github/assets/mobile.png" alt="ASCII Studio on a phone" width="220"><br><sub><b>Phone.</b> The preview stays pinned while the settings scroll.</sub></td>
  </tr>
</table>

## Quick start

```bash
bun install
bun run dev     # http://127.0.0.1:5180
bun run build   # type check (vue-tsc) and production build
bun test        # unit tests
```

| Path | What it is |
|---|---|
| `/` | Landing page (`index.html`). Drop a file anywhere on it to open it in the app. |
| `/app/` | The app (`app/index.html`). |
| `/app/?demo=1` | Opens the night scene demo (`night`, `looks` and `sequence` also work). |
| `/app/?live=camera` | Streamer mode: only the live picture, for an OBS Browser Source (`live=screen` for a screen). |

Built with Vue 3, Tailwind CSS v4 and [elfUI](https://www.npmjs.com/package/@xouyi/elfui) (darkelf theme). The conversion engine in `src/ascii/` is framework-free TypeScript; the interface is in `src/components/`. The app name and author are `APP_NAME` and `APP_AUTHOR` in `src/constants.ts`.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| <kbd>Space</kbd> | Play or pause |
| <kbd>←</kbd> <kbd>→</kbd> | Previous or next frame |
| <kbd>Home</kbd> <kbd>End</kbd> | Start or end |
| <kbd>F</kbd> | Full screen, showing only the art (<kbd>Esc</kbd> leaves) |
| hold <kbd>O</kbd> | Show the original |
| <kbd>S</kbd> | Split at the playhead |
| <kbd>Delete</kbd> / <kbd>Ctrl</kbd>+<kbd>D</kbd> | Remove or duplicate the selected clip or region |
| <kbd>[</kbd> <kbd>]</kbd> | Trim a video's start or end to the playhead |
| <kbd>+</kbd> <kbd>-</kbd> <kbd>0</kbd> | Zoom the timeline in, out or to fit |
| <kbd>L</kbd> | Loop the selection, or clear the loop |
| <kbd>Alt</kbd> while dragging | Turn snapping off |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> | Undo or redo |
| <kbd>Ctrl</kbd>+<kbd>O</kbd> / <kbd>Ctrl</kbd>+<kbd>S</kbd> | Open a file / download the PNG |
| <kbd>Ctrl</kbd>+<kbd>C</kbd> | Copy the art as text (when nothing is selected) |
| <kbd>?</kbd> | Show all shortcuts |

The browser's Back button closes an open dialog first, then the open file (back to the start screen), then leaves the app.

## Feature reference

The full detail, grouped. Click a group to open it.

<details>
<summary><b>Opening files and projects</b></summary>

- **Input:** PNG, JPG, WebP, AVIF, GIF (and animated WebP/AVIF), MP4, WebM, MOV. File picker, drag and drop anywhere on the page, and paste with Ctrl+V. Several files at once (up to 12) become a sequence.
- **Recent:** every file you open is kept in this browser (IndexedDB) with its settings and a thumbnail, so you can come back, keep editing and export again. Search, rename and remove projects in the sidebar (an overlay on small screens). A project's name is only a label; exports keep the original file name. Files up to 250 MB, the 30 most recent.
- **Project files:** "Save as file" on a Recent project downloads it with its files, sound and settings as one `.asciiproj` (a plain zip, `src/ascii/zip.ts` and `src/ascii/projectFile.ts`). "Import project" next to the search adds one to Recent, also in another browser.
- **Batch convert** (Open menu): up to 200 pictures converted with the current look and the Export tab's scale and size, downloaded as one zip of PNGs.
- **Landing handoff:** a file dropped on the landing page (or chosen with "Choose a file") is stored with `src/ascii/handoff.ts` and opened by `/app/?open=handoff`. Old share links (`/#look=...`) are forwarded to `/app/#look=...`.
- **Demos:** a snowy night scene, the same scene with four look regions, and a five-picture sequence. No file needed.
- **Undo and redo** of every settings change and everything on the timeline: audio clips, regions, Audio FX, crop, trim, loop, a picture's length, and a sequence's order, lengths, trims and transitions. A drag is one step. Opening another file starts a new history.

</details>

<details>
<summary><b>Presets and looks</b></summary>

- **Presets:** 31 built-in looks in six groups (Colour, Tinted, Mono, Outline, Retro, Vintage), each rendered from your own file. Defined in `PRESETS` in `src/ascii/settings.ts`. Hovering a card shows that look on the preview without applying it. The dice button applies a random look. After you change a preset's settings, the Look tab offers Revert.
- **Your own presets:** save the current look, rename, update, duplicate and delete (with undo), import and export as JSON. Kept in localStorage. Copy link makes a URL that opens the app with that look (the look travels in the URL hash and never reaches a server).
- **Look tab sections:** Characters, Colour, Tone, Detail, Glow, Effects and Finish, each with its own reset. Every setting has a "!" card with a short looping clip of it being changed (`public/hints/`).
- **Colour:** colour, mono and palette modes (warm amber, snow blue, sakura pink, Matrix green, dusk, or a custom three-colour palette); background colour, transparent background, glow and invert.
- **Characters:** standard, detailed, blocks, dots and circles, binary, katakana or your own text, sorted by measured ink density in the chosen font. Add your own .ttf, .otf, .woff or .woff2 (up to 12 fonts of 5 MB, `src/ascii/fonts.ts`).
- **Tone and detail:** brightness, contrast, gamma, saturation, Floyd-Steinberg and ordered (Bayer) dithering.
- **Outlines:** Off, Edges over shading or Edges only, found on a grid twice as fine as the cells and drawn with `|`, `-`, `/` and `\`.
- **Finish** (`src/ascii/finish.ts`): Grain, Vignette, Scanlines, Paper, Dust and scratches, Age and Light leak, each 0-100 %, with quick picks (Old photo, Paper, Newsprint, VHS, CRT, 8 mm film). Drawn after the glyphs and glow; animated ones follow the timeline so a frame looks the same in the preview and every export.

</details>

<details>
<summary><b>Timeline, sound and regions</b></summary>

- **Transport:** one panel under the preview plays videos, GIFs and the demo: play/pause, time, scrubbing, a preview-volume button (what you hear, never the export) and Mix.
- **Trim:** the Video track is the kept range with a handle on each side. Handles snap to the playhead and clip edges (Alt turns snapping off), move with the arrow keys (1/30 s, Shift 1 s), and reset with a double-click. The cut-off parts are dimmed and still show the waveform.
- **Audio clips:** up to 16, moved, trimmed, split (S), duplicated, deleted, faded, muted and set louder or quieter. The video's own sound has its own handles, fades, mute and volume.
- **Picture with sound:** a still picture that gets sound becomes a clip as long as the audio (1 s to 15 minutes), and saves as MP4 with sound or GIF.
- **Loop a video:** a single video or GIF can run longer than its kept range (up to 15 minutes) to carry a long song. After you add a song the video follows it automatically.
- **Regions:** the Look lane shows the base look as a dashed bar; look regions sit on top and replace it between their start and end, with fade in and out. Audio FX regions (up to 24, never overlapping) apply only while the playhead is on them. Selecting a region makes the Presets, Look or Audio FX tab edit it (Done goes back). A look region cannot change the layout (columns, characters, font, bold, transparent background, outlines), so a video export keeps one picture size. "Ramp over the whole region" fades the base into the region over its whole length.
- **Audio FX:** look settings and sound effects (zoom punch, shake, flash, invert flash, hue shift, RGB split, glow spread, columns) follow bass, mids, treble, level or beats, with Intensity, sensitivity and smoothing. 24 rule sets by genre and by effect, plus Auto, which measures the track and picks one. The live preview tones down zoom, shake and flashes when the system asks for reduced motion. Rule sets can be saved (up to 40).
- **Live mic** (Audio FX tab): the picture reacts to the sound in the room, on the camera, a screen capture or an open file (`src/ascii/audio/live.ts`).
- **Text:** up to 24 texts on the Text lane. Overlay text (6 lines, 300 characters, 12 system fonts, outline, shadow, box, rotation, fade, typewriter and slide animations, six style presets) is edited in the Text tab and dragged on the preview. Grid text writes into the ASCII cells and is the only style in TXT, HTML and SVG (`src/ascii/textDraw.ts`, `textStyle.ts`, `textOverlay.ts`).
- **Sequences:** up to 12 pictures, GIFs and videos in a row with Cut, Crossfade or Fade through black transitions. Drag to reorder, drag edges to set lengths and in points, snap to audio edges and beats. Fit to audio, Spread all, On beats (cut every 1, 2, 4 or 8 beats) and Motion (slow zoom or pan) for pictures.
- **Editing:** zoom with the buttons, `+` / `-` / `0` or Ctrl+wheel; drag the panel's top edge to resize it (or focus it and use the arrow keys); middle-button drag pans. Beat markers make everything snap to the beat. Shift or Ctrl/Cmd+click selects several clips. Right-click for actions. A loop range (Shift+drag on the ruler, or L) repeats playback; with "Loop range only" on, MP4 and GIF cover just that range.

</details>

<details>
<summary><b>Code panel</b></summary>

- An editor-style panel over the bottom of the picture, in the **Code** tab, in which code is typed out over the length of the video, so a vertical export looks like the art is being programmed live. Works on videos, GIFs, sequences and photos (a photo gets a 10 s length when it is switched on).
- Ten editor themes (Midnight, Dracula, Monokai, One Dark, Nord, Tokyo Night, GitHub Dark, Solarized Dark, Gruvbox Dark, GitHub Light), height 20-50 %, and a HUD with the real time and letter count.
- **Build styles:** Flow (the picture fills with the code, with a ragged edge), Parts (a faint sketch first, then each part fills in and takes its colour while its code is typed) and Off.
- **The code:** type it, use one of the built-in samples, or let an AI write it from one frame (Claude or OpenAI, with your own key, called straight from the browser). With Parts, the AI also names the parts on a percent grid; parts are listed with a reveal style (Rows, Rise, Sweep, Radial, Scatter) and their boxes can be moved and resized on the preview.
- **Typing time:** by default the code finishes with the video; switch "Finish with the video" off to set the seconds yourself. The picture is always complete at the end.
- **Privacy:** your key stays in this browser (localStorage, never in a project, file, link or preset). Generating sends one small JPEG frame (at most 512 px, or 768 px with the grid) to the provider you chose. This is the only picture data the app ever sends, and only when you click Generate. Code in `src/ascii/codePanel.ts` and `codeGen.ts`.

</details>

<details>
<summary><b>Export and sizes</b></summary>

- **Picture:** PNG at 1x to 4x (the canvas is capped at 8192 px a side), copy image, TXT, copy text, HTML, SVG, Copy HTML and ANSI (.ans, 24-bit colour).
- **Video:** MP4 encoded frame by frame with WebCodecs (workers render the frames; real-time MediaRecorder is the fallback), H.264 High up to 4K at Standard, High or Maximum quality, with the estimated file size. Frames are converted to BT.709 limited-range I420 by the app (chroma weighted by brightness, so small bright glyphs keep their colour). Transparent WebM where the browser can record it.
- **Animation:** GIF (up to 720 px wide), a terminal animation (.sh, first 30 s, up to 200 frames, `src/ascii/exportAnsi.ts`) and a self-contained animated HTML file (`src/ascii/exportPlayer.ts`).
- **Sizes:** Original, Free, and ready-made sizes with their real pixels for profile photos, Spotify (album cover, Canvas), Discord, YouTube, Instagram, TikTok, X and Twitch (`SIZE_PRESETS` in `src/ascii/frames.ts`). A size crops the project to that ratio; drag the preview or use the X/Y sliders to place it. Spotify Canvas warns when the clip is not 3 to 8 s.
- **Header Export:** one click saves a PNG for a still or an MP4 with sound for a clip; the menu has the other formats.
- **Share** sends the file straight to another app on devices that can share files. A small "made with xouyi ASCII" watermark can be switched off in the Export tab.

</details>

<details>
<summary><b>Camera, screen and QR codes</b></summary>

- **Camera:** your webcam as live, mirrored ASCII with every look and preset. Freeze, Take photo (saved to Recent) and Record (up to 2 minutes, Original or ASCII) that opens as a normal video project. Needs HTTPS or localhost; the stream never leaves the page.
- **Portal:** hold up your hands and a window between your fingers shows the ASCII version of the room. Hand tracking is MediaPipe, served from this site (`public/mediapipe`) and loaded only when Portal is switched on (`src/ascii/handTracker.ts`, `portal.ts`, `portalDraw.ts`).
- **Mask:** a person-segmentation model shows you or the room as ASCII and the rest as the normal picture (`src/ascii/segmenter.ts`).
- **Share screen:** your screen, a window or a tab as live ASCII, with the same photo and recording tools.
- **Streamer mode:** `/app/?live=camera` or `/app/?live=screen` shows only the live picture for an OBS Browser Source. "Copy live link" in the camera bar makes the link for the current look.
- **QR codes:** type text or a link, optionally add a picture, and the code opens like a picture drawn with block characters, so looks and exports apply. A badge re-checks after every change whether the code still scans. While a code is open the app shows only the settings that keep it readable (`src/ascii/qr.ts`, `src/ascii/qrScan.ts`).

</details>

<details>
<summary><b>Offline, privacy and visit statistics</b></summary>

- **Installable and offline:** a PWA (`public/manifest.webmanifest`). A hand-written worker (`public/sw.js`, registered by `src/pwa.ts` in production) precaches the shell listed in `dist/precache.json` (written by a small plugin in `vite.config.ts`) and tries the network first for pages, so a new deploy arrives on reload. Demo and hint videos need the network.
- **Visit statistics:** one anonymous entry per visit in a Supabase database: a random visitor id kept in the browser, the referring host, language, time zone, device class, browser and OS family, screen size and country when available. No IP address, no user agent string, and never any file, picture, setting or project. Nothing is recorded on localhost or when the browser sends Do Not Track or Global Privacy Control.
- **Setup:** run `supabase/ascii_schema.sql` once in the Supabase SQL editor. It creates the `ascii` schema (tables `visitors` and `visits`, views `daily_stats`, `top_referrers`, `by_country`, `by_device`, `totals`) with row level security on and no policies; the browser's publishable key can only call `public.ascii_track_visit()`. Client code: `src/analytics/visit.ts`.

</details>

---

<div align="center">
<sub>Made by <b>xouyi</b></sub>
</div>
