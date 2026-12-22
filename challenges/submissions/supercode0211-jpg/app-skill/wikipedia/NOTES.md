# Notes: Wikipedia on Android

## Setup
Everything was tested on 2026-12-21 on an Android Emulator (37.3, Pixel 7 profile, Android 16, Google APIs x86_64 image), not a physical phone. The app was Wikipedia r/50625-r-2026-12-14 (org.wikipedia), the F-Droid build of Wikimedia's own source. I checked its SHA-256 against the F-Droid index before installing it. I drove it with Lusor 0.2.4 from npx, using local direct and code turns only. No account and no model key were needed, and every turn cost 0 credits.

I went with Wikipedia because it's one of the most used apps out there, reading needs no login, and nobody had covered it yet. For an app with no ads, it turned out to have a surprising number of popups.

## What I ran
Around 50 direct turns over two sessions covered first launch, search, reading, Contents, Find in article, Quick facts, Other languages, save and remove, the Saved tab and the More sheet.

Then I did one recorded code turn from a cold launch that follows the skill. It searches "Mount Everest", picks the result by its description, waits for the WebView title, joins the lead text and pulls out the elevation. Here's the output, with the session id, local paths and file size taken out:

```json
{
  "success": true,
  "status": "completed",
  "output": "{\"article\":\"Mount Everest\",\"description\":\"Earth's highest mountain\",\"elevation\":{\"metres\":\"8,848.86\",\"surveyYear\":\"2020\"},\"savedAnything\":false,\"seq\":15,\"log\":[\"picked result by description at seq 12\"]}",
  "outputKind": "code",
  "error": null,
  "creditsUsed": 0,
  "recording": {
    "status": "recorded",
    "method": "adb_screenrecord",
    "durationMs": 107447
  }
}
```

No popups came up on that run. All the popups below come from the exploratory turns.

## What I found (all of it is handled in the skill)
- **The "Got it" tip isn't in the tree.** After the first article opened, a "Customize your toolbar" tip with Got it was clearly on screen. A tap on text "Got it" still failed with `selector text="Got it" was not found on the screen`. A uiautomator dump of all windows found it in its own popup window. I tapped the middle of the bounds that dump gave, and it went away.
- **Quick facts rows aren't in the tree either.** Even with the infobox expanded, the tree only had "Collapse table". Find in article for "Elevation" did jump to the right row (2/20), but I could only read the value from a screenshot. A hybrid read with the screenshot action worked fine at 0 credits. The lead sentence had the same number as text, which is why the skill prefers the lead.
- **The bottom bar takes taps meant for the page.** At one point Quick facts was drawn under the bottom bar, so my tap on it landed on Save and saved Mount Everest. The next read showed the save sheet, so I removed the article from the sheet, scrolled the row up and tapped again. That's where the "scroll it above the bar first" rule comes from.
- **The saved state is invisible in the tree.** The bottom bar label is "Save" before and after saving. Only the bookmark in the sheet flips to "Saved", and tapping it removes the article right away with no confirm. I confirmed that in the Saved tab, which then said "No saved articles yet".
- **The same text in two places.** "Ada Lovelace" is both the search field and the first result. "Spanish" is both the language filter and the row. "Saved" is both the screen title and the tab. Lusor refused the "Saved" tap with `matched 2 elements`, so I went by the description, or by the language's own name, for the other two.
- **Late loading.** The first read after opening an article, or the language list, came back nearly empty. A few seconds later everything was there. The skill says to wait for the title and description.
- **Seasonal screens.** Year in Review opened in place of the article on the first open. A fundraising dialog ("Donate now", "Maybe later", "I already donated") came up on a later open. Their timing will change, so the skill keys on their text.
- **Hidden top bar.** "Navigate up" wasn't found once I'd scrolled down an article, because the top bar hides on scroll. Back worked every time.

## Not about Wikipedia, but worth mentioning
- Right after a cold boot the emulator showed "System UI isn't responding". Tapping Wait by a ref from the previous turn went stale twice in a row (current seq 2, then 3) because the dialog keeps redrawing. Reading the state and tapping in the same turn worked.
- My local DNS gave a dead address for wikipedia.org, so Home showed "Cannot connect to internet" with Retry. Restarting the emulator with public DNS fixed it. The skill tells the agent to stop and say so rather than guess.
- On Windows, a code turn sent through npx with a multi line script only ran the first line, because the .cmd wrapper cuts the argument at the newline. Lusor returned success with a null output. Running the CLI's dist/cli.js with node directly fixed it.
- Direct state and code snapshots name their fields differently (class, frame, id in one, type, box, res in the other). I mixed them up once when I moved a check from direct turns into a script, and the run failed before I caught it. A line about this in the docs would save people a run.

## Limits
- This was an emulator only, so there's no verification.json and no real-phone badge claim.
- I only covered Android. The iPhone app is a separate codebase and I didn't touch it.
- I skipped login, editing, donating and sharing on purpose, and the skill keeps the agent away from them too.
- The fundraising and Year in Review screens are seasonal, so their wording will drift.
