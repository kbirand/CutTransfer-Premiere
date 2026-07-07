# CutTransfer — Audio Conformer for Premiere Pro

A UXP panel that conforms a long, synced audio clip to the cuts of a video track.

```text
Before                                 After
V1: |clip|clip|clip|  |clip|           V1: |clip|clip|clip|  |clip|
A1: |------- full audio -------|       A2: |aud |aud |aud |  |aud |
```

For every clip on the chosen video track, the panel creates a matching audio
segment (same timeline start/end, same source offset — the waveform stays in
sync) on the destination audio track. Built for timelines with 1000+ cuts.

Requires **Premiere Pro 25.1 or later** (uses the UXP editing API) and the
**Creative Cloud Desktop** app (its plugin installer is used for installation).
Developed and tested on Premiere Pro 26.3 / macOS; the Windows installer is
provided but has seen less testing.

## Installation

Get the project onto the machine — either:

```bash
git clone https://github.com/kbirand/CutTransfer-Premiere.git
```

or **Code → Download ZIP** on GitHub and unzip it. Then run the installer:

- **macOS**: `cd CutTransfer && bash install.sh`
- **Windows**: double-click `install.bat`
  (CEP goes to `%APPDATA%\Adobe\CEP\extensions`, PlayerDebugMode is set via
  `HKCU\Software\Adobe\CSXS.*` registry keys)

Restart Premiere. That installs both panels:

- **CutTransfer** (conform) → Window > UXP Plugins > CutTransfer
  (installed permanently from `CutTransfer.ccx` via Adobe's plugin installer —
  verified to accept this unsigned package)
- **CutTransfer Linker** → Window > Extensions > CutTransfer Linker
  (copied into `~/Library/Application Support/Adobe/CEP/extensions`, with
  PlayerDebugMode enabled for unsigned CEP panels)

`CutTransfer.ccx` is the packaged UXP plugin and is committed to the repo so
that "download → run installer" just works. After editing `index.js` /
`index.html` / `manifest.json`, rebuild it before committing:

```bash
zip -r CutTransfer.ccx manifest.json index.html index.js styles.css icons
```

### Uninstalling

- UXP panel (macOS):
  `"/Library/Application Support/Adobe/Adobe Desktop Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/MacOS/UnifiedPluginInstallerAgent" --remove "CutTransfer — Audio Conformer"`
  (Windows: same `--remove` with `UnifiedPluginInstallerAgent.exe` under
  `C:\Program Files\Common Files\Adobe\...\UPI\...`)
- Linker: delete the `CutTransferLinker` folder from
  `~/Library/Application Support/Adobe/CEP/extensions` (macOS) or
  `%APPDATA%\Adobe\CEP\extensions` (Windows).

## Loading the panel for development (UXP Developer Tools)

1. Open **UXP Developer Tools** (Premiere must be in developer mode).
2. **Add Plugin** → select this folder's `manifest.json`.
3. Click **••• → Load**. The panel appears in Premiere under
   **Window > UXP Plugins > CutTransfer** (it usually opens automatically).
4. While iterating: **••• → Reload** after code changes, or **Watch** for auto-reload.
5. Don't UDT-load on a machine where the `.ccx` is installed while both are
   visible — you'd get two copies of the panel; unload one.

## Usage

1. Open the sequence. Video cuts on one track (e.g. V1), the single long synced
   audio clip on another (e.g. A1).
2. Add an **empty destination audio track** (Sequence > Add Tracks) — recommended,
   so the original audio is never touched.
3. In the panel, pick **Video track**, **Source audio track**, **Destination audio track**.
4. Click **Analyze**. The panel reports how many segments it will create and any
   warnings (skipped clips, overlaps on the destination track, etc.).
5. Click the button again (**Confirm — create N segments**) to run.
6. The first segment is a **probe**: the panel places it, reads it back, and
   only continues if both the placement *and the source offset (sync)* are
   tick-exact. Afterwards every created segment is verified the same way.
7. To link each video clip to its new audio segment, open
   **Window > Extensions > CutTransfer Linker** and run it right away
   (see the Linker section below).

The conform uses two undo steps per segment (a Premiere API constraint — see
below), so a large run cannot be fully undone. Duplicate the sequence first if
you want a safety copy.

### Options

| Option | Meaning |
| --- | --- |
| Mute original audio clip after conform | Disables (does not delete) the long clip on the source track. Skipped when destination = source track. |
| Only process selected video clips | Conform just the video clips currently selected in the timeline. |
| Include disabled video clips | By default disabled/hidden video clips are skipped. |

### Which audio clip is used as the source?

On the source audio track: the **selected** clip if one is selected, otherwise
the **longest** clip.

### Edge cases

- **Video gaps** — nothing is created in the gap.
- **Audio starts later than 0** — the audio clip's actual timeline position is
  the sync reference, so this just works.
- **Video clip starts before the audio's media begins** — skipped (reported).
- **Video clip runs past the end of the audio file** — the segment is shortened
  to the end of the media (reported), clips entirely past the end are skipped.
- **Nested sequences / multicam on the video track** — treated as normal clips;
  their internal cuts are not inspected.

## Important caveats

- **The source audio should be an audio-only file (WAV, AIFF, MP3…).**
  The conform works by overwrite-editing the audio's project item into the
  timeline. If that project item also contains video (camera file, merged
  clip), Premiere would place its video too and damage your picture cut.
  The panel warns loudly when the source media doesn't look audio-only.
- The original long audio clip is **muted**, never deleted. Delete it manually
  once you're happy.
- Existing clips on the destination track that overlap target ranges are
  **overwritten** (the Analyze step warns you first).
- Automatic 1-to-1 linking of video/audio pairs isn't exposed by the UXP API —
  use the bundled **CutTransfer Linker** CEP panel instead (see below).
- The project item's in/out points are temporarily changed during the conform
  and restored afterwards. If you had custom in/out marks set on that item in
  the Source monitor, they are restored best-effort.

## How it works (technical)

For each video clip, in sequence order, **two transactions** are committed:

1. `ClipProjectItem.createSetInOutPointsAction(segIn, segOut)` — set the audio
   project item's in/out to the matching source range, committed immediately.
   Computed with `TickTime` arithmetic only (Premiere's 254,016,000,000
   ticks/sec), so there is no floating-point drift regardless of clip count:
   `segIn = audioClipInPoint + (videoStart − audioClipTimelineStart)`.
2. `SequenceEditor.createOverwriteItemAction(projectItem, videoStart, 0, destTrack)` —
   overwrite-edit the trimmed item into the destination track (overwrite, not
   insert, so nothing ripples).

The alternation is mandatory: `createOverwriteItemAction` snapshots the project
item's in/out **when the action object is created**. If the set-in/out action
and the overwrite action are created inside the same `executeTransaction`
callback, the overwrite still sees the pre-transaction state and places the
full-length clip from source time 0. (Found the hard way on a real 943-segment
project; each subsequent overwrite truncated the previous clip, so the cut
positions looked right while every segment played from 0:00.)

Afterwards the project item's original in/out is restored (or cleared) and the
original clip is optionally disabled. A verification pass re-reads the
destination track and compares every segment's start, end, **and in-point**
ticks against the plan.

## CutTransfer Linker (companion CEP panel)

Linking video/audio pairs is not exposed by the UXP API, but the classic
ExtendScript DOM has `sequence.linkSelection()`. The [cep-linker/](cep-linker/)
folder is a tiny CEP panel that, for each clip on the chosen video track,
selects it together with the audio clip that starts at the exact same tick and
links them — one pair at a time, across the whole timeline.

The installer (`install.sh` / `install.bat`) copies it into Adobe's CEP
extensions folder and enables `PlayerDebugMode` for CSXS 10–13 (required for
unsigned panels).

Usage:

1. Restart Premiere (CEP panels are scanned at launch).
2. Open **Window > Extensions > CutTransfer Linker**.
3. Enter the track numbers (e.g. video `1`, audio `2`), click **Link matching pairs**.

Matching is by identical start tick, so run it right after a conform. Video
clips whose audio was skipped/clamped by the conform are reported as unmatched.

## Files

```text
CutTransfer/
├── manifest.json      UXP manifest (host: premierepro ≥ 25.1)
├── index.html         Panel UI (Spectrum UXP widgets)
├── index.js           All logic: planning, transactions, verification
├── styles.css
├── icons/
├── CutTransfer.ccx    Packaged UXP plugin (zip of the files above)
├── install.sh         One-step installer for both panels (macOS)
├── install.bat        One-step installer for both panels (Windows)
├── cep-linker/        Companion CEP panel: batch-link V/A pairs
└── README.md
```
