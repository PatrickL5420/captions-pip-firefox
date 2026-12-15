# Captions PiP (Firefox)

Shows only a YouTube video's captions in an always-on-top Picture-in-Picture window.

## How it works
- **Captions come from YouTube itself.** When the player downloads its caption file
  (`/api/timedtext`), the add-on reads a copy as it passes through (`filterResponseData`)
  and syncs it to the video's playback time. Manual, auto-generated and auto-translated
  tracks all work. Whatever language you choose in the player's CC menu is what you get.
  If no caption file has been captured, it reads the captions YouTube is showing on screen.
- **Always on top:** Firefox doesn't support Chrome's Document Picture-in-Picture API.
  Instead, the add-on draws the captions onto a canvas, streams that into a small
  `<video>` in a floating panel, and you pop that video out with Firefox's own
  Picture-in-Picture button. That window floats above other apps, the same way video PiP does.

## Try it
1. Go to `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on…**, and pick `manifest.json`
   (or run `npx web-ext run` in this folder).
2. Open a YouTube video. Click the toolbar icon and choose **Show captions window**, or press Alt+Shift+C.
3. Hover the caption panel and click Firefox's PiP button, or right-click it and choose
   *Watch in Picture-in-Picture* (Shift+right-click if the menu doesn't appear).

Temporary add-ons are removed when Firefox restarts, along with their saved settings.
Install a signed copy to keep it (see below).

## Signing (permanent install)
Firefox and Zen only permanently install add-ons signed by Mozilla. Sign it as **unlisted**:
Mozilla signs it, but it isn't published on the add-ons site.

1. Build the upload ZIP in this folder: `npx web-ext build --ignore-files README.md`
   (it appears in `web-ext-artifacts/`).
2. Go to https://addons.mozilla.org/developers/addon/submit/distribution, sign in, choose
   **On your own**, and upload the ZIP.
3. When it's signed (usually a few minutes), download the `.xpi` from the add-on's page in the
   Developer Hub and drag it onto a Zen/Firefox window to install it.

For updates, raise `"version"` in `manifest.json` (Mozilla never signs the same version twice),
build again, and upload it as a new version of the same add-on in the Developer Hub.

Settings are saved in the add-on's local storage on your computer. They're kept when you
update the signed add-on, and removed if you uninstall it.

## The pop-out window
In browsers that support Document Picture-in-Picture (Zen does), the panel has a **Pop out**
button that opens a minimal always-on-top window containing only the captions. Move the
mouse over it to reveal a settings gear and playback controls (back 5 s, play/pause,
forward 5 s). With the window focused, you can also use Space or K to play/pause and
← → (or J / L) to jump 5 seconds. Esc closes the settings.

Settings (in the gear panel and the toolbar popup):
- **Font:** a dropdown that previews each installed font in its own typeface. Type in its search
  box to filter, or enter the name of any other installed font.
- **Text:** size, weight, line spacing, max lines, alignment, colours and outline.
- **Animation:** how new lines and words appear (none, fade, blur, rise, blur + rise, pop, wipe),
  the animation speed, and whether older lines smoothly scroll up when a new line arrives, as on YouTube.
- **Keep previous lines on screen:** finished lines stay visible (up to "Max lines") instead of
  disappearing between captions. They're cleared when you seek or change video.
- **Fade older lines:** each line above the newest one is a step fainter.
- **Karaoke:** for auto-generated captions, the whole line shows dimmed and each word lights up
  as it's spoken. Captions without word timing (most manual captions) are unaffected.
- **Behaviour:** automatically turn on CC, and hide captions on the video.

Animations apply to the pop-out window. The fallback video Picture-in-Picture mode doesn't animate.

The URL bar at the top of the pop-out window is the browser's own frame, so the add-on
can't remove it. To hide it in Zen/Firefox, add this to `userChrome.css`. Note that it also
hides the URL bar in every other popup window, such as sign-in popups:

```css
:root[chromehidden~="toolbar"] #nav-bar { visibility: collapse !important; }
```
