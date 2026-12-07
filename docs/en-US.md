# Piano Humanizer: User Guide (en-US)

Piano Humanizer is a Lua action for the REAPER MIDI Editor. It reshapes note starts, velocities, and durations to give programmed piano parts phrasing and articulation. It keeps the pitches, MIDI channels, and project tempo.

## Install it

1. [Download the Lua file](https://raw.githubusercontent.com/forsakenhug/reaper-piano-humanizer/main/Piano%20Humanizer.lua) and save it in a permanent folder. For REAPER's scripts folder, choose **Options > Show REAPER resource path in explorer/finder**, then open **Scripts**.
2. Open a MIDI item. In **Actions > Show action list**, set **Section** to **MIDI Editor**.
3. Choose **New action > Load ReaScript** and select the Lua file. Search for **Piano Humanizer** to run it again or assign a shortcut.

## Try it on a phrase

Select a phrase and run the action with these settings:

| Field | Starting value |
| --- | --- |
| Profile | `ballad` |
| Intensity | `65` |
| Seed | `2026` |
| Rebuild sustain | `0` |

Play the phrase back, then undo to hear the original. If you want a gentler result, try `classical` at 40–50. If you want more movement in a fast passage, try `romantic_virtuoso`. Always undo before testing a different preset on the same MIDI; otherwise the edits stack.

If you don't select any notes, the script targets the entire active take, excluding muted notes. Duplicate or unpool the MIDI item first if another copy shares the same source.

## What the controls mean

- **Intensity** runs from 0 to 150. Zero leaves the take unchanged.
- **Seed** makes the result repeatable when the source MIDI and other settings are the same.
- **Rebuild sustain** defaults to **0**, which keeps your existing CC64 data. **1** replaces it on channels where the script generates new pedal events. It requires the entire take to be targeted, with no muted notes.
- **Profiles:** `ballad`, `classical`, `romantic_virtuoso`, `jazz`, `blues`, `bossa_nova`, `pop`, `stride`, `ragtime`, and `flamenco`.

## Compare the demo

**[Play Before](https://raw.githubusercontent.com/forsakenhug/reaper-piano-humanizer/main/demo/Before.mp3) · [Play After](https://raw.githubusercontent.com/forsakenhug/reaper-piano-humanizer/main/demo/After.mp3)**. The clips use the same piano preset and are matched in loudness, so you can hear the performance changes without opening a DAW.

Import [Before.mid](../demo/Before.mid) and [After.mid](../demo/After.mid) onto separate tracks. Load the same piano instrument on both, then solo one track at a time. Both files contain the same 32 notes; only their performance details differ. The after file uses the starting settings above.

In the browser studio, click or tap **Original** and **Humanized** below the piano roll to compare both takes directly without using the keyboard. Replay the same phrase in both versions and listen for how the softer notes sit beneath the melody.

If you see no changes, confirm you're running the action from the MIDI Editor and that the active take contains unmuted notes. [Cockos' ReaScript guide](https://www.reaper.fm/sdk/reascript/reascript.php#running) shows where to load and run scripts.
