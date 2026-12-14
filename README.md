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

Temporary add-ons are removed when Firefox restarts. To install it permanently, sign it on
addons.mozilla.org (listed, or unlisted with `web-ext sign`).

## Settings (toolbar popup)
Font size, max lines, colours, automatically turn on CC, and hide captions on the video.
