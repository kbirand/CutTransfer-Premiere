var csInterface = new CSInterface();

function setStatus(text, cls) {
    var el = document.getElementById('status');
    el.textContent = text;
    el.className = cls || '';
}

function refreshInfo() {
    csInterface.evalScript('ctGetTrackCounts()', function (result) {
        var parts = String(result).split('|');
        if (parts[0] === 'OK') {
            setStatus('Sequence: ' + parts[1] + ' — ' + parts[2] + ' video / ' + parts[3] + ' audio tracks.');
        } else {
            setStatus(parts[1] || 'Could not read the sequence.', 'error');
        }
    });
}

function linkPairs() {
    var v = parseInt(document.getElementById('videoTrack').value, 10);
    var a = parseInt(document.getElementById('audioTrack').value, 10);
    if (isNaN(v) || v < 1 || isNaN(a) || a < 1) {
        setStatus('Enter track numbers as shown in the timeline (V1 = 1, A2 = 2).', 'error');
        return;
    }
    var btn = document.getElementById('linkBtn');
    btn.disabled = true;
    setStatus('Linking… this can take a little while on big timelines.');

    csInterface.evalScript('ctLinkMatching(' + (v - 1) + ',' + (a - 1) + ')', function (result) {
        btn.disabled = false;
        var parts = String(result).split('|');
        setStatus(parts[1] || String(result), parts[0] === 'OK' ? 'ok' : 'error');
    });
}

document.getElementById('linkBtn').addEventListener('click', linkPairs);
document.getElementById('refreshBtn').addEventListener('click', refreshInfo);
refreshInfo();
