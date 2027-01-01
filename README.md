# Loopcut

Local YouTube-to-GIF editor for Fedora and Ubuntu. Requires Node.js 22.18+ and pnpm, plus FFmpeg and FFprobe on `PATH`. Use an FFmpeg build with the decoders for your files, libvpx, PNG, GIF and the palette filters.

```sh
pnpm install
pnpm build
pnpm start
```

Open the printed `http://127.0.0.1:4173` address. Later launches only require `pnpm start`. Run `pnpm run doctor` for dependency versions (`pnpm doctor` is reserved by some pnpm releases). Run `pnpm test` for link parsing, validation and retry tests.

Try the included silent sample, or drop an MP4, MOV or WebM file (up to 4 GiB). Paste a timestamped YouTube link before uploading to open the corresponding time in the file. Enter seconds or `MM:SS.mmm` in the trim fields. Drag the selection to move it. Use the crop corners to resize, or focus a corner and use the arrow keys.

**Load clip** for YouTube only inspects metadata and prepares controls. The embedded YouTube player streams the preview, so this still uses bandwidth and needs an internet connection. No video file is downloaded by Loopcut until **Make GIF**. Preview seeks and loops are approximate; use the crop map to position the area and inspect the encoded GIF for exact framing. Reverse preview is applied when the GIF is made.

On export, videos under five minutes download in full. Longer videos and videos exactly five minutes long download 30-second windows, and the cut must remain inside the current window. The GIF selection remains 0.5–10 seconds.

Use the magnifying glasses to zoom around the selection. The slider below the zoomed timeline moves the selection across the loaded video. Use the **100 ms** arrows or **Shift + ← / →** to move both ends together. Plain arrow keys step the playhead.

GIFs repeat forever. **Match ends** compares cropped preview frames and adjusts the Out point by up to half a second to reduce the visible jump. Use **Undo** to restore the previous cut. **Check loop** (`L`) repeats the last and first half-second while you trim. Select **Full clip** to resume normal playback. The export always includes the full selection.

Choose **Forward + backward** under **Loop direction** to reverse the motion at each end. The preview and GIF skip duplicate turnaround frames. One loop lasts nearly twice the selected duration and can produce a larger file. **Forward** is the default.

One local session is shared by tabs. Replacing the source, removing it, quitting the server or leaving it idle for 30 minutes clears temporary files. Save GIFs you want to keep with **Download GIF**. A successfully exported YouTube clip replaces the streaming preview with its local preview, so further edits can reuse the downloaded video.

## Upload to GIPHY

After **Make GIF**, enter a [GIPHY API key](https://developers.giphy.com/dashboard/) and choose **Save key**. Confirming **Upload to GIPHY** also saves a newly entered key before sending the rendered GIF, tags and source URL. Confirm only if you have permission to share the GIF publicly. The preview shows measured bytes and percentage while sending, then an elapsed timer while GIPHY processes the GIF.

Both servers remember the same key across restarts. It is stored as plaintext in `~/.config/loopcut/giphy.key` (or `$XDG_CONFIG_HOME/loopcut/giphy.key`) with owner-only permissions. Use **Forget key** in the GIF preview to remove it. Reload other open tabs after changing the key.

An environment variable `GIPHY_API_KEY` overrides the saved key. Set `GIPHY_USERNAME` alongside it only for an approved app with an assigned channel. Standard developer keys allow 10 uploads per day and cannot specify a channel. Uploads are limited to 100 MB. For your signed-in account, private uploads or collections, download the GIF and use **Open manual upload on GIPHY**.

## Optional direct import

Direct import is experimental and enabled by default when its dependencies are available. The app asks you to confirm permission for automated access and reuse before loading a link. A public link alone is insufficient. Otherwise use original footage or an [eligible Studio download](https://support.google.com/youtube/answer/56100). To disable direct import, run `ALLOW_YOUTUBE=0 pnpm start`.

Install Deno, `prlimit` (util-linux), and yt-dlp with yt-dlp-ejs. For example, with Python and uv:

```sh
uv venv .venv
uv pip install 'yt-dlp[default]'
pnpm run doctor
pnpm start
```

This requests video-only HTTPS MP4, with a 90-second fetch timeout and a 150 MB file limit. If the source timestamps cannot be verified or the format is unavailable, use the matching file. No sign-in or cookies are supported.
