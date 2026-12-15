# Captions PiP (Firefox / Zen)

Shows only a YouTube video's captions in a floating, always-on-top window.

Two parts work together:
- **The add-on** (this folder) reads the official captions and the video's playback position.
- **The desktop app** (`app/`, Windows) shows them in a borderless, see-through window that floats
  above everything. There's no title bar or URL bar, just the text.

If you'd rather not install the app, the add-on can show the captions in a browser pop-out window
instead (setting **Show in → Browser pop-out**). That window has the browser's own title and URL bar.

## How it works
- **Captions come from YouTube itself.** When the player downloads its caption file
  (`/api/timedtext`), the add-on reads a copy as it passes through (`filterResponseData`).
  Manual, auto-generated and auto-translated tracks all work, in whatever language you pick in
  the player's CC menu. If no caption file was captured, it reads the captions YouTube shows on screen.
- **The add-on talks to the app through native messaging.** Firefox starts the app when the
  add-on connects and closes it when the connection ends. The add-on sends the caption track
  once per video, then the playback position about four times a second. The app keeps its own
  clock between updates, so captions stay smooth even when the YouTube tab is in the background.
- **The app follows the tab that is playing.** If several YouTube tabs are open, it shows the
  one that most recently started playing.

## Install
Go to **https://patrickl5420.github.io/captions-pip-firefox/** and follow the three steps:
1. **Install add-on:** one click (choose *Continue to Installation*, then *Add*). It updates itself.
2. **Download CaptionsPiP.exe** and double-click it once. It copies itself to
   `%LOCALAPPDATA%\CaptionsPiP` and registers itself with Firefox/Zen (a per-user registry key under
   `HKCU\Software\Mozilla\NativeMessagingHosts`; no admin rights). Windows may warn that the app is
   unrecognised because it isn't code-signed: choose **More info → Run anyway**.
3. Play a YouTube video: the captions window opens by itself.

When a newer desktop app is released, the add-on's toolbar popup says so and links to it; download it
and double-click it again.

To uninstall the app, run `%LOCALAPPDATA%\CaptionsPiP\CaptionsPiP.exe --uninstall`, then delete that folder.

**Portable:** download `CaptionsPiP-Portable.exe` instead, put it in any folder and double-click it once.
It is the same program; a name containing "portable" (or a `portable.txt` beside it) makes it run from
where it is and keep its files (`window.txt`, `captions_pip.json`) in that folder. It still writes the
one registry key, because that is the only way Firefox/Zen on Windows can find a native app. If you
move it, double-click it again. To update, replace the file. To remove, run it with `--uninstall`
and delete the folder.

The add-on and the app update independently: the messages between them don't change with versions.

## Using the window
- Hover over the window to show its bar: **settings** (gear) on the left, back 5 s / play-pause /
  forward 5 s, the video's title and time, and **close** (×) on the right. A seek bar runs along the
  bottom edge: click or drag it to jump.
- Drag the window from anywhere; resize it from its edges.
- The window has a taskbar button showing the video's title; right-click it → **Close window** also closes it.
- Keys (click the window first): Space/K play-pause, ←/J and →/L skip 5 s, S settings, Esc closes settings.
- **Ctrl + mouse wheel** over the captions changes the text size.
- **Formatted captions** (videos whose captions have their own colours, fonts and positions, e.g.
  Tom Scott's) are shown the way they were made: each line in its colour, font, size and place.
  Anything the author didn't set uses your settings. Turn it off in Settings → Look →
  *Use the video's own formatting*.
- **Click-through** (the pointer button in the bar, or Settings → General): clicks go to whatever is
  behind the captions window. Hover its top-left corner for the button that turns it off again.
- Settings open in a drawer on the left, with the captions still showing beside it so you see
  changes as you make them. The window grows to fit and shrinks back when you close it.

## Settings
In the window's gear panel and in the toolbar popup. They're saved in the add-on (on this
computer only) and shared by the app and the pop-out.
- **Show in:** Desktop app (default) or Browser pop-out. **Open the desktop app when a video plays.**
- **Font:** a dropdown that previews each installed font in its own typeface; you can also type any
  installed font's name.
- **Text:** size, weight, line spacing, max lines, alignment, colours, outline, and background
  opacity (the app's background is fully see-through by default).
- **Animation:** how new lines and words appear (none, fade, blur, rise, blur + rise, pop, wipe),
  the speed, and whether older lines smoothly scroll up when a new line arrives.
- **Keep previous lines on screen**, **Fade older lines**, and **Karaoke** (auto-generated
  captions: words light up as they're spoken).
- **Behaviour:** turn on CC automatically, and hide the captions on the YouTube video.

## Releases (GitHub Actions)
`.github/workflows/build.yml` runs on every push to `main`. The app and the add-on have their own
version numbers and are released separately:

| To release… | Raise `version` in… | Release | Time |
|---|---|---|---|
| the desktop app | `app/Cargo.toml` | `app-v<version>` with `CaptionsPiP.exe` and `CaptionsPiP-Portable.exe` | a few minutes |
| the add-on | `manifest.json` | `v<version>` with the Mozilla-signed `.xpi` | longer (Mozilla signs it) |

Bump only the one you changed; the other isn't rebuilt or re-signed. The add-on passes the app the
original caption file and saves any setting the app sends, so new caption features and new settings
in the app's drawer only need an app release. Each run also publishes the install
page (`site/`) to GitHub Pages with the newest add-on, the `updates.json` that installed add-ons
check (the manifest's `update_url`) and `app.json`, which the toolbar popup uses to say a newer app
is out. The newest app release is GitHub's "latest" release, so
`…/releases/latest/download/CaptionsPiP.exe` always gets the newest app.

The add-on is first released as a draft: if a later step fails, re-running the workflow reuses the
signed file rather than signing again (Mozilla never signs the same version twice).

**One-time setup:**
1. Get API credentials at https://addons.mozilla.org/developers/addon/api/key/ and add them as
   repository secrets (**Settings → Secrets and variables → Actions**): `AMO_JWT_ISSUER` (the
   JWT issuer) and `AMO_JWT_SECRET` (the JWT secret).
2. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
3. **Settings → Actions → General → Workflow permissions: Read and write permissions.**

## Building the app yourself
The app is Rust (`tao` window + `wry` WebView2). It draws the captions with the same
`renderer.js`, `captions.js` and `settings.js` the add-on uses (they're compiled into the `.exe`).

On Windows: `cd app && cargo build --release` gives a single `.exe`.
From Linux: install the `x86_64-pc-windows-gnu` Rust target and `gcc-mingw-w64-x86-64`, then
`cd app && cargo build --release --target x86_64-pc-windows-gnu`. MinGW builds need
`WebView2Loader.dll` (from the `webview2-com-sys` crate's `x64` folder) next to the `.exe`.

To test the add-on without signing, load `manifest.json` from `about:debugging#/runtime/this-firefox`
→ **Load Temporary Add-on…**. Lint it with `npx web-ext lint --self-hosted`.
