# Recipe: read YouTube search results

Let an AI (or you) search YouTube and read the video titles, inside the agent-browser sandbox. Tested on real youtube.com on Dec 3, 2026.

## 1. Start the sandbox

In the `agent-browser` folder:

```bash
node bin/agent-browser.js serve --allow "*.youtube.com" --max-steps 30
```

Use the wildcard with quotes. `--allow youtube.com` alone does not work, because the site opens as `www.youtube.com`.

## 2. Send these lines

Paste one line at a time and press Enter after each:

```json
{"action":"goto","url":"https://www.youtube.com/results?search_query=lofi+music"}
{"action":"wait","ms":3000}
{"action":"extract","selector":"a#video-title"}
```

You get back a list of about 20 video titles.

To search for something else, change the words after `search_query=`. Use `+` for spaces, for example `search_query=how+to+cook+rice`.

## Optional: type in the search box

```json
{"action":"goto","url":"https://www.youtube.com"}
{"action":"type","selector":"input[name=search_query]","value":"lofi music","submit":true}
{"action":"wait","ms":3000}
{"action":"extract","selector":"a#video-title"}
```

Going straight to the results URL (step 2) is simpler and more reliable.

## Limits

- It reads titles and text only. No video playback, no thumbnails, no login.
- Other YouTube hosts (images, ads, fonts) stay blocked on purpose. They show up in the blocked-requests log, which is normal.
- If YouTube changes its page code, the selector `a#video-title` may need an update.
- `--max-steps` ends the session after that many actions.
