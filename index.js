/*
 * CutTransfer — Conform audio cuts to video cuts.
 *
 * For every clip on the chosen video track, creates a matching segment of the
 * long synced audio clip on the destination audio track, tick-accurate.
 *
 * Technique: for each video clip, set the audio project item's in/out points
 * to the matching source range, then overwrite-edit it into the destination
 * track at the video clip's start. All edits run inside a single undoable
 * transaction (or one per clip in Safe mode). The project item's in/out
 * points are restored afterwards.
 */

const ppro = require("premierepro");

const AUDIO_ONLY_EXTENSIONS = [
  "wav", "bwf", "aif", "aiff", "aifc", "mp3", "m4a", "aac",
  "flac", "ogg", "oga", "opus", "caf", "wma", "ac3", "w64",
];

const byId = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// UI state
// ---------------------------------------------------------------------------

const state = {
  videoTrack: 0,
  srcAudioTrack: 0,
  dstAudioTrack: 1,
  armed: false, // true after Analyze; next click executes
};

function log(message, kind) {
  const line = document.createElement("div");
  line.className = "log-line" + (kind ? " log-" + kind : "");
  line.textContent = message;
  const box = byId("log");
  box.appendChild(line);
  box.scrollTop = box.scrollHeight;
}

function clearLog() {
  byId("log").innerHTML = "";
}

function disarm() {
  state.armed = false;
  byId("conformBtn").textContent = "Analyze";
}

function arm(segmentCount) {
  state.armed = true;
  byId("conformBtn").textContent = "Confirm — create " + segmentCount + " segments";
}

// Let the panel repaint between chunks of work.
const uiTick = () => new Promise((resolve) => setTimeout(resolve, 0));

// ---------------------------------------------------------------------------
// Premiere helpers
// ---------------------------------------------------------------------------

async function getProjectAndSequence() {
  const project = await ppro.Project.getActiveProject();
  if (!project) throw new Error("No active project.");
  const sequence = await project.getActiveSequence();
  if (!sequence) throw new Error("No active sequence.");
  return { project, sequence };
}

async function getClipItems(track) {
  const items = await Promise.resolve(
    track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false)
  );
  return items || [];
}

function ticksOf(tickTime) {
  return tickTime.ticksNumber;
}

function fmtSeconds(tickTime) {
  const s = tickTime.seconds;
  const m = Math.floor(Math.abs(s) / 60);
  const rest = (Math.abs(s) - m * 60).toFixed(2);
  return (s < 0 ? "-" : "") + m + ":" + String(rest).padStart(5, "0");
}

// ---------------------------------------------------------------------------
// Track pickers
// ---------------------------------------------------------------------------

function fillPicker(pickerId, labels, selectedIndex) {
  const picker = byId(pickerId);
  const menu = picker.querySelector("sp-menu");
  menu.innerHTML = "";
  labels.forEach((label, i) => {
    const item = document.createElement("sp-menu-item");
    item.setAttribute("value", String(i));
    item.textContent = label;
    if (i === selectedIndex) item.setAttribute("selected", "");
    menu.appendChild(item);
  });
  try { picker.value = String(selectedIndex); } catch (e) { /* attr fallback above */ }
}

async function refreshTracks() {
  disarm();
  try {
    const { sequence } = await getProjectAndSequence();
    const vCount = await sequence.getVideoTrackCount();
    const aCount = await sequence.getAudioTrackCount();

    const vLabels = [];
    for (let i = 0; i < vCount; i++) {
      const track = await sequence.getVideoTrack(i);
      const clips = await getClipItems(track);
      vLabels.push("V" + (i + 1) + "  (" + clips.length + " clips)");
    }
    const aLabels = [];
    for (let i = 0; i < aCount; i++) {
      const track = await sequence.getAudioTrack(i);
      const clips = await getClipItems(track);
      aLabels.push("A" + (i + 1) + "  (" + clips.length + " clips)");
    }

    state.videoTrack = Math.min(state.videoTrack, vCount - 1);
    state.srcAudioTrack = Math.min(state.srcAudioTrack, aCount - 1);
    state.dstAudioTrack = Math.min(
      state.dstAudioTrack >= 0 ? state.dstAudioTrack : 1,
      aCount - 1
    );

    fillPicker("videoTrack", vLabels, state.videoTrack);
    fillPicker("srcAudioTrack", aLabels, state.srcAudioTrack);
    fillPicker("dstAudioTrack", aLabels, state.dstAudioTrack);

    clearLog();
    log("Sequence: " + sequence.name);
    log(vCount + " video / " + aCount + " audio tracks.");
    if (aCount < 2) {
      log("Tip: add an empty audio track (Sequence > Add Tracks) and use it as the destination, so the original stays untouched.", "warn");
    }
  } catch (err) {
    clearLog();
    log(String(err.message || err), "error");
  }
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

async function findMainAudioClip(audioItems) {
  let selected = null;
  let longest = null;
  let longestDur = -1;
  for (const item of audioItems) {
    let isSel = false;
    try { isSel = await item.getIsSelected(); } catch (e) { /* older builds */ }
    const start = await item.getStartTime();
    const end = await item.getEndTime();
    const dur = ticksOf(end) - ticksOf(start);
    if (isSel && !selected) selected = item;
    if (dur > longestDur) { longestDur = dur; longest = item; }
  }
  return selected || longest;
}

async function buildPlan(opts) {
  const { project, sequence } = await getProjectAndSequence();

  const vCount = await sequence.getVideoTrackCount();
  const aCount = await sequence.getAudioTrackCount();
  if (opts.videoTrack >= vCount) throw new Error("Video track V" + (opts.videoTrack + 1) + " does not exist.");
  if (opts.srcAudioTrack >= aCount) throw new Error("Audio track A" + (opts.srcAudioTrack + 1) + " does not exist.");
  if (opts.dstAudioTrack >= aCount) throw new Error("Destination track A" + (opts.dstAudioTrack + 1) + " does not exist. Add it with Sequence > Add Tracks.");

  const vTrack = await sequence.getVideoTrack(opts.videoTrack);
  const srcTrack = await sequence.getAudioTrack(opts.srcAudioTrack);
  const dstTrack = await sequence.getAudioTrack(opts.dstAudioTrack);

  const vItems = await getClipItems(vTrack);
  if (!vItems.length) throw new Error("No clips on video track V" + (opts.videoTrack + 1) + ".");
  const aItems = await getClipItems(srcTrack);
  if (!aItems.length) throw new Error("No clips on source audio track A" + (opts.srcAudioTrack + 1) + ".");

  const fullAudio = await findMainAudioClip(aItems);
  if (!fullAudio) throw new Error("Could not find a source audio clip on A" + (opts.srcAudioTrack + 1) + ".");

  const audioStart = await fullAudio.getStartTime(); // sequence time
  const audioEnd = await fullAudio.getEndTime();
  const audioIn = await fullAudio.getInPoint();      // source time
  const audioName = await fullAudio.getName();

  const projectItem = await fullAudio.getProjectItem();
  if (!projectItem) throw new Error("Source audio clip has no project item.");
  const clipItem = await Promise.resolve(ppro.ClipProjectItem.cast(projectItem));
  if (!clipItem) throw new Error("Source audio project item cannot be edited (is it a special item?).");

  // Media duration, for clamping segments that run past the end of the file.
  let mediaDuration = null;
  try {
    const media = await clipItem.getMedia();
    if (media && media.duration) mediaDuration = media.duration;
  } catch (e) { /* best effort */ }

  // Remember the project item's current in/out so we can restore it.
  let origIn = null;
  let origOut = null;
  try {
    origIn = await clipItem.getInPoint(ppro.Constants.MediaType.AUDIO);
    origOut = await clipItem.getOutPoint(ppro.Constants.MediaType.AUDIO);
  } catch (e) { /* best effort */ }

  // Does the source media look audio-only? Overwriting with an A/V item
  // would also place its VIDEO in the sequence and damage the picture cut.
  let mediaPath = "";
  let audioOnly = true;
  try {
    mediaPath = (await clipItem.getMediaFilePath()) || "";
    const ext = mediaPath.split(".").pop().toLowerCase();
    audioOnly = AUDIO_ONLY_EXTENSIONS.indexOf(ext) !== -1;
  } catch (e) { /* if unknown, stay optimistic but the name check below may catch it */ }

  // Collect segments.
  const segments = [];
  const skips = { disabled: 0, unselected: 0, zeroLength: 0, beforeAudio: 0, pastAudio: 0 };
  let clampedCount = 0;

  for (const v of vItems) {
    if (!opts.includeDisabled) {
      let isDis = false;
      try { isDis = await v.isDisabled(); } catch (e) { /* ignore */ }
      if (isDis) { skips.disabled++; continue; }
    }
    if (opts.onlySelected) {
      let isSel = false;
      try { isSel = await v.getIsSelected(); } catch (e) { /* ignore */ }
      if (!isSel) { skips.unselected++; continue; }
    }

    const vStart = await v.getStartTime();
    const vEnd = await v.getEndTime();
    if (ticksOf(vEnd) - ticksOf(vStart) <= 0) { skips.zeroLength++; continue; }

    // Source range: audio in-point + (video start - audio timeline start).
    const offset = vStart.subtract(audioStart);
    const segIn = audioIn.add(offset);
    let segOut = segIn.add(vEnd.subtract(vStart));
    let segEnd = vEnd;

    if (ticksOf(segIn) < 0) { skips.beforeAudio++; continue; }
    if (mediaDuration && ticksOf(segOut) > ticksOf(mediaDuration)) {
      if (ticksOf(segIn) >= ticksOf(mediaDuration)) { skips.pastAudio++; continue; }
      segEnd = vStart.add(mediaDuration.subtract(segIn));
      segOut = mediaDuration;
      clampedCount++;
    }

    segments.push({ start: vStart, end: segEnd, segIn, segOut });
  }

  if (!segments.length) throw new Error("Nothing to conform: every video clip was skipped.");

  // Destination overlap check.
  let dstOverlaps = 0;
  if (opts.dstAudioTrack !== opts.srcAudioTrack) {
    const dstItems = await getClipItems(dstTrack);
    for (const d of dstItems) {
      const dStart = ticksOf(await d.getStartTime());
      const dEnd = ticksOf(await d.getEndTime());
      const hit = segments.some((s) => dStart < ticksOf(s.end) && dEnd > ticksOf(s.start));
      if (hit) dstOverlaps++;
    }
  }

  return {
    project, sequence, fullAudio, projectItem, clipItem,
    audioStart, audioEnd, audioIn, audioName, mediaPath, mediaDuration,
    origIn, origOut, audioOnly,
    segments, skips, clampedCount, dstOverlaps,
    sameTrack: opts.dstAudioTrack === opts.srcAudioTrack,
  };
}

function describePlan(plan, opts) {
  log("Source audio: \"" + plan.audioName + "\" on A" + (opts.srcAudioTrack + 1) +
      " (" + fmtSeconds(plan.audioStart) + " → " + fmtSeconds(plan.audioEnd) + ")");
  log(plan.segments.length + " audio segments will be created on A" + (opts.dstAudioTrack + 1) + ".");

  const s = plan.skips;
  if (s.disabled) log("Skipping " + s.disabled + " disabled video clips.");
  if (s.unselected) log("Skipping " + s.unselected + " unselected video clips.");
  if (s.zeroLength) log("Skipping " + s.zeroLength + " zero-length clips.");
  if (s.beforeAudio) log("Skipping " + s.beforeAudio + " clips that start before the audio does.", "warn");
  if (s.pastAudio) log("Skipping " + s.pastAudio + " clips past the end of the audio.", "warn");
  if (plan.clampedCount) log(plan.clampedCount + " segments shortened at the end of the audio file.", "warn");

  if (!plan.audioOnly) {
    log("WARNING: the source media (" + (plan.mediaPath.split(/[\\/]/).pop() || "?") +
        ") does not look like an audio-only file. Overwriting with an A/V clip also places its VIDEO in the sequence and will damage your picture cut. Strongly consider extracting the audio to a WAV first.", "error");
  }
  if (plan.sameTrack) {
    log("Destination = source track: the segments will replace the original long clip in place. Leftover pieces may remain where the video has gaps, and \"Mute original\" will be skipped.", "warn");
  }
  if (plan.dstOverlaps) {
    log("WARNING: " + plan.dstOverlaps + " existing clips on A" + (opts.dstAudioTrack + 1) +
        " overlap the target ranges and will be overwritten.", "warn");
  }
  if (plan.segments.length > 40) {
    log("Note: the conform uses two undo steps per segment, so a run this size cannot be fully undone. Duplicate the sequence first if you want a safety copy.", "warn");
  }
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

function addRestoreAction(compound, plan) {
  // Restore the project item's original in/out; if it effectively had none,
  // clear instead so we don't leave stray marks on the item.
  try {
    const hadCustomIn = plan.origIn && ticksOf(plan.origIn) > 0;
    const hadCustomOut = plan.origOut && plan.mediaDuration &&
      ticksOf(plan.origOut) < ticksOf(plan.mediaDuration);
    if ((hadCustomIn || hadCustomOut) && plan.origIn && plan.origOut) {
      compound.addAction(plan.clipItem.createSetInOutPointsAction(plan.origIn, plan.origOut));
    } else {
      compound.addAction(plan.clipItem.createClearInOutPointsAction());
    }
  } catch (e) {
    // Non-fatal: worst case the item keeps the last segment's in/out marks.
  }
}

function commitTransaction(project, name, buildActions) {
  let ok = false;
  project.lockedAccess(() => {
    ok = project.executeTransaction(buildActions, name);
  });
  return ok;
}

// The overwrite action snapshots the project item's in/out at action CREATION
// time. So the in/out change must be committed in its own transaction before
// the overwrite action is even created — strict alternation, two transactions
// per segment. (A single interleaved transaction places every segment with the
// item's original in/out, i.e. source time 0 — verified on a real project.)
function conformOneSegment(plan, opts, editor, s, label) {
  const project = plan.project;
  if (!commitTransaction(project, "CutTransfer: source range " + label, (c) => {
    c.addAction(plan.clipItem.createSetInOutPointsAction(s.segIn, s.segOut));
  })) {
    throw new Error("Premiere rejected setting the source in/out for segment " + label + ".");
  }
  if (!commitTransaction(project, "CutTransfer: place segment " + label, (c) => {
    c.addAction(editor.createOverwriteItemAction(
      plan.projectItem, s.start, 0, opts.dstAudioTrack));
  })) {
    throw new Error("Premiere rejected placing segment " + label + ".");
  }
}

async function findDestItemAt(plan, opts, startTickTime) {
  const dstTrack = await plan.sequence.getAudioTrack(opts.dstAudioTrack);
  const items = await getClipItems(dstTrack);
  for (const item of items) {
    if (ticksOf(await item.getStartTime()) === ticksOf(startTickTime)) return item;
  }
  return null;
}

async function probeFirstSegment(plan, opts, editor) {
  const s = plan.segments[0];
  conformOneSegment(plan, opts, editor, s, "1 (probe)");

  const placed = await findDestItemAt(plan, opts, s.start);
  if (!placed) throw new Error("Probe failed: no clip found at the first segment's position.");

  const placedIn = ticksOf(await placed.getInPoint());
  const placedEnd = ticksOf(await placed.getEndTime());
  const inOk = placedIn === ticksOf(s.segIn);
  const endOk = placedEnd === ticksOf(s.end);
  if (inOk && endOk) return;

  // The strategy doesn't work in this Premiere build. Diagnose, then bail out
  // before touching the other segments.
  let setInOutWorks = "unknown";
  try {
    const itemIn = await plan.clipItem.getInPoint(ppro.Constants.MediaType.AUDIO);
    setInOutWorks = ticksOf(itemIn) === ticksOf(s.segIn)
      ? "the in/out DID stick on the project item"
      : "the in/out did NOT stick on the project item";
  } catch (e) { /* leave unknown */ }

  commitTransaction(plan.project, "CutTransfer: restore in/out", (c) => {
    addRestoreAction(c, plan);
  });

  throw new Error(
    "Probe failed: the placed test clip has source in-point " +
    (placedIn / 254016000000).toFixed(3) + "s (expected " +
    (ticksOf(s.segIn) / 254016000000).toFixed(3) + "s)" +
    (endOk ? "" : " and the wrong length") +
    ". Diagnostic: " + setInOutWorks +
    ". Nothing else was changed — press Cmd+Z twice to remove the test clip. " +
    "Please report this; a different placement strategy is needed for this Premiere build."
  );
}

async function executePlan(plan, opts) {
  const editor = ppro.SequenceEditor.getEditor(plan.sequence);
  const muteOriginal = opts.muteOriginal && !plan.sameTrack;

  // Segment 1 doubles as a probe: verify the placed clip is really slipped to
  // the right source offset before committing to the remaining hundreds.
  await probeFirstSegment(plan, opts, editor);
  log("Probe OK — first segment verified, conforming the rest…");
  await uiTick();

  for (let i = 1; i < plan.segments.length; i++) {
    conformOneSegment(plan, opts, editor, plan.segments[i], String(i + 1));
    if ((i + 1) % 25 === 0) {
      log("… " + (i + 1) + " / " + plan.segments.length);
      await uiTick();
    }
  }

  commitTransaction(plan.project, "CutTransfer: finish conform", (compound) => {
    addRestoreAction(compound, plan);
    if (muteOriginal) {
      compound.addAction(plan.fullAudio.createSetDisabledAction(true));
    }
  });
}

async function verifyPlan(plan, opts) {
  const dstTrack = await plan.sequence.getAudioTrack(opts.dstAudioTrack);
  const items = await getClipItems(dstTrack);

  const byStart = new Map();
  for (const item of items) {
    const start = ticksOf(await item.getStartTime());
    const end = ticksOf(await item.getEndTime());
    const inPoint = ticksOf(await item.getInPoint());
    byStart.set(start, { end, inPoint });
  }

  let matched = 0;
  let wrongLength = 0;
  let wrongSync = 0;
  let missing = 0;
  for (const s of plan.segments) {
    const found = byStart.get(ticksOf(s.start));
    if (!found) missing++;
    else if (found.end !== ticksOf(s.end)) wrongLength++;
    else if (found.inPoint !== ticksOf(s.segIn)) wrongSync++;
    else matched++;
  }
  return { matched, wrongLength, wrongSync, missing };
}

// ---------------------------------------------------------------------------
// Main button
// ---------------------------------------------------------------------------

function readOptions() {
  return {
    videoTrack: state.videoTrack,
    srcAudioTrack: state.srcAudioTrack,
    dstAudioTrack: state.dstAudioTrack,
    muteOriginal: byId("muteOriginal").checked,
    onlySelected: byId("onlySelected").checked,
    includeDisabled: byId("includeDisabled").checked,
  };
}

async function onConformClick() {
  const btn = byId("conformBtn");
  const opts = readOptions();

  if (!state.armed) {
    // Analyze pass: build the plan and show what would happen.
    clearLog();
    btn.disabled = true;
    try {
      const plan = await buildPlan(opts);
      describePlan(plan, opts);
      arm(plan.segments.length);
      log("Review the notes above, then click again to run.", "ok");
    } catch (err) {
      log(String(err.message || err), "error");
      disarm();
    } finally {
      btn.disabled = false;
    }
    return;
  }

  // Confirm pass: rebuild the plan fresh (the timeline may have changed) and run.
  disarm();
  btn.disabled = true;
  try {
    log("Working…");
    await uiTick();
    const plan = await buildPlan(opts);
    const t0 = Date.now();
    await executePlan(plan, opts);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);

    const v = await verifyPlan(plan, opts);
    if (v.matched === plan.segments.length) {
      log("Done. Created " + v.matched + " matching audio segments on A" +
          (opts.dstAudioTrack + 1) + " in " + secs + "s.", "ok");
    } else {
      log("Finished in " + secs + "s, but verification found problems:", "warn");
      log(v.matched + " segments match exactly, " + v.wrongLength +
          " have the wrong length, " + v.wrongSync +
          " are out of sync (wrong source offset), " + v.missing + " are missing.", "warn");
    }
    if (opts.muteOriginal && !plan.sameTrack) {
      log("Original clip on A" + (opts.srcAudioTrack + 1) + " muted (not deleted).");
    }
    log("Tip: to link pairs, select the clips on V" + (opts.videoTrack + 1) +
        " and A" + (opts.dstAudioTrack + 1) + " and use Clip > Group.");
  } catch (err) {
    log(String(err.message || err), "error");
  } finally {
    btn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

function wirePicker(id, key) {
  byId(id).addEventListener("change", (event) => {
    const value = Number(event.target.value);
    if (!Number.isNaN(value)) state[key] = value;
    disarm();
  });
}

function init() {
  wirePicker("videoTrack", "videoTrack");
  wirePicker("srcAudioTrack", "srcAudioTrack");
  wirePicker("dstAudioTrack", "dstAudioTrack");
  ["muteOriginal", "onlySelected", "includeDisabled"].forEach((id) => {
    byId(id).addEventListener("change", disarm);
  });
  byId("refreshBtn").addEventListener("click", refreshTracks);
  byId("conformBtn").addEventListener("click", onConformClick);
  refreshTracks();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
