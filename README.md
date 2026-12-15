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
1. **Add-on:** install the signed `.xpi` (see *Signing* below), or for testing load `manifest.json`
   from `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…**.
2. **Desktop app:** unzip `CaptionsPiP-windows.zip` (keep `CaptionsPiP.exe` and
   `WebView2Loader.dll` together) and double-click `CaptionsPiP.exe` once. It copies itself to
   `%LOCALAPPDATA%\CaptionsPiP` and registers itself with the browser (a per-user registry key
   under `HKCU\Software\Mozilla\NativeMessagingHosts`; no admin rights needed). Windows may warn that
   the app is unrecognised because it isn't code-signed: choose **More info → Run anyway**.
3. Play a YouTube video: the captions window opens by itself.

To uninstall the app, run `%LOCALAPPDATA%\CaptionsPiP\CaptionsPiP.exe --uninstall`, then delete that folder.

## Using the window
- **Move it:** drag anywhere on the captions. **Resize it:** drag its edges.
- **Hover** to see its outline, the playback controls (back 5 s, play/pause, forward 5 s) and the
  settings gear. With the window focused: Space or K plays/pauses, ← → (or J / L) jump 5 seconds,
  Esc closes the settings.
- **Close it** from the settings panel (**Close captions window**), the toolbar popup, or Alt+Shift+C.
  Once closed, it stays closed until you open it again from the toolbar (or restart the browser).
- The app remembers where you put it.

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

## Building the app
The app is Rust (`tao` window + `wry` WebView2). It draws the captions with the same
`renderer.js`, `captions.js` and `settings.js` the add-on uses (they're compiled into the `.exe`).

On Windows: `cd app && cargo build --release`.
From Linux: install the `x86_64-pc-windows-gnu` Rust target and `gcc-mingw-w64-x86-64`, then
`cd app && cargo build --release --target x86_64-pc-windows-gnu`. Ship the resulting `.exe` with
`WebView2Loader.dll` from the `webview2-com-sys` crate's `x64` folder.

## Signing (permanent add-on install)
Firefox and Zen only permanently install add-ons signed by Mozilla. Sign it as **unlisted**:
Mozilla signs it, but it isn't published on the add-ons site.

1. Build the upload ZIP: `npx web-ext build --ignore-files README.md "app/**"`
   (it appears in `web-ext-artifacts/`).
2. Upload it at https://addons.mozilla.org/developers/addons (**Captions PiP → Upload New Version**;
   for a brand-new add-on use https://addons.mozilla.org/developers/addon/submit/distribution and
   choose **On your own**).
3. When it's signed, download the `.xpi` from **Manage Status & Versions** and drag it onto a
   browser window to install it.

For updates, raise `"version"` in `manifest.json` (Mozilla never signs the same version twice).
