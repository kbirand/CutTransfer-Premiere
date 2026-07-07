/*
 * CutTransfer Linker — link each video clip to the audio clip that starts at
 * the same tick on the chosen audio track (the segments CutTransfer created).
 *
 * Uses trackItem.setSelected() + sequence.linkSelection(), the only scripting
 * path Premiere exposes for linking.
 */

function ctDeselectAll(seq) {
    var t, c, track;
    for (t = 0; t < seq.videoTracks.numTracks; t++) {
        track = seq.videoTracks[t];
        for (c = 0; c < track.clips.numItems; c++) {
            track.clips[c].setSelected(0, 0);
        }
    }
    for (t = 0; t < seq.audioTracks.numTracks; t++) {
        track = seq.audioTracks[t];
        for (c = 0; c < track.clips.numItems; c++) {
            track.clips[c].setSelected(0, 0);
        }
    }
}

function ctLinkPair(seq, v, a, updateUI) {
    v.setSelected(1, updateUI);
    a.setSelected(1, updateUI);
    var ok = false;
    try { ok = seq.linkSelection(); } catch (e) { ok = false; }
    v.setSelected(0, updateUI);
    a.setSelected(0, updateUI);
    return ok;
}

function ctLinkMatching(videoTrackIndex, audioTrackIndex) {
    try {
        var seq = app.project.activeSequence;
        if (!seq) return 'ERR|No active sequence.';

        var vt = seq.videoTracks[videoTrackIndex];
        var at = seq.audioTracks[audioTrackIndex];
        if (!vt) return 'ERR|Video track V' + (videoTrackIndex + 1) + ' not found.';
        if (!at) return 'ERR|Audio track A' + (audioTrackIndex + 1) + ' not found.';
        if (vt.clips.numItems === 0) return 'ERR|No clips on V' + (videoTrackIndex + 1) + '.';
        if (at.clips.numItems === 0) return 'ERR|No clips on A' + (audioTrackIndex + 1) + '.';

        // Index audio clips by their exact start ticks.
        var audioByStart = {};
        var i;
        for (i = 0; i < at.clips.numItems; i++) {
            var clip = at.clips[i];
            audioByStart[String(clip.start.ticks)] = clip;
        }

        ctDeselectAll(seq);

        var linked = 0;
        var unmatched = 0;
        var failed = 0;
        var uiFlag = 0; // fast path; escalate to 1 if the first link fails

        for (i = 0; i < vt.clips.numItems; i++) {
            var v = vt.clips[i];
            var a = audioByStart[String(v.start.ticks)];
            if (!a) { unmatched++; continue; }

            var ok = ctLinkPair(seq, v, a, uiFlag);
            if (!ok && uiFlag === 0) {
                // Some builds want real UI selection updates — retry slower.
                uiFlag = 1;
                ok = ctLinkPair(seq, v, a, uiFlag);
            }
            if (ok) linked++; else failed++;
        }

        ctDeselectAll(seq);

        var msg = 'OK|Linked ' + linked + ' video/audio pairs.';
        if (unmatched > 0) msg += ' ' + unmatched + ' video clips had no audio clip starting at the same time.';
        if (failed > 0) msg += ' ' + failed + ' pairs could not be linked (already linked to something else?).';
        return msg;
    } catch (err) {
        return 'ERR|' + err.toString();
    }
}

function ctGetTrackCounts() {
    try {
        var seq = app.project.activeSequence;
        if (!seq) return 'ERR|No active sequence.';
        return 'OK|' + seq.name + '|' + seq.videoTracks.numTracks + '|' + seq.audioTracks.numTracks;
    } catch (err) {
        return 'ERR|' + err.toString();
    }
}
