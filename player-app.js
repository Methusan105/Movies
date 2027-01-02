// ============================================================
// Every film page loads this instead of carrying its own copy of the player.
// The page supplies only `var sources = [...]`; this wires video.js, the
// keyboard, progress save/load, part switching, dead-part recovery and the
// footer buttons.
//
// A film is usually several numbered MP4s. Next/Previous move between them the
// way they move between episodes on the series site, and Watch Progress says
// which file is playing.
// ============================================================
(function () {
  'use strict';

  var video = document.getElementById('my-video');
  if (!video) return;

  var allSources = (typeof window.sources !== 'undefined' && window.sources) || [];
  var currentSourceIndex = typeof window.currentSourceIndex === 'number' ? window.currentSourceIndex : 0;
  if (!allSources.length) {
    var first = video.querySelector('source');
    if (first) allSources = [{ src: first.src, type: 'video/mp4' }];
  }
  currentSourceIndex = Math.min(Math.max(currentSourceIndex, 0), Math.max(allSources.length - 1, 0));

  var player = videojs('my-video', {
    autoplay: false,
    responsive: true,
    fluid: true,
    sources: allSources.length ? [allSources[currentSourceIndex]] : []
  });
  window.player = player;

  var pageLoadTime = new Date().getTime();
  var saveInterval = 120000;
  var isVideoPaused = false;

  // ---- shared state ---------------------------------------------------
  var loadGraceMs = 10000;
  var recoveryAttempts = 0;
  var recoveryMax = 3;
  var recovering = false;
  var pendingSeek = null;
  var lastKnownProgress = 0;
  var progressReady = false;
  var pendingRecovery = null;

  function playerOwnsKey(event) {
    var el = event.target;
    if (el && el.nodeType === 1) {
      var tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return false;
    }
    return !document.getElementById('seriesAuthOverlay');
  }

  document.addEventListener('keydown', function (event) {
    if (!playerOwnsKey(event)) return;
    if (event.key === ' ') { event.preventDefault(); togglePause(); }
    if (event.key === 'f' || event.key === 'F') { fullscr(); }
    if (event.key === 'ArrowLeft') { seekBackward(); }
    if (event.key === 'ArrowRight') { seekForward(); }
    if (event.key === 'm' || event.key === 'M') { toggleMute(); }
    if (event.key === 'c' || event.key === 'C') { toggleCaptions(); }
    if (event.key === 'ArrowUp') { volumeUp(); }
    if (event.key === 'ArrowDown') { volumeDown(); }
    if (event.key === 'n' || event.key === 'N') { stepPart(1); }
    if (event.key === 'p' || event.key === 'P') { stepPart(-1); }
    if (event.key === 'r' || event.key === 'R') { reloadSource(); }
    if (event.key === 'v' || event.key === 'V') { toggleProgress(); }
  });

  function togglePause() { if (player.paused()) player.play(); else player.pause(); }
  function fullscr() { if (player.isFullscreen()) player.exitFullscreen(); else player.requestFullscreen(); }
  function seekForward() { player.currentTime(player.currentTime() + 5); }
  function seekBackward() { player.currentTime(player.currentTime() - 5); }
  // Volume changes are audible but invisible: without this, up and down sound
  // like nothing happened at all when the room is quiet or the file is loud.
  var volumeNotice = null;
  var volumeTimer = null;

  function showVolume() {
    var muted = player.muted();
    var percent = Math.round(player.volume() * 100);
    if (!volumeNotice) {
      volumeNotice = document.createElement('div');
      volumeNotice.id = 'volume-notice';
      volumeNotice.className = 'volume-notice';
      volumeNotice.setAttribute('role', 'status');
      overlayHost().appendChild(volumeNotice);
    }
    volumeNotice.textContent = muted ? 'Muted' : 'Volume ' + percent + '%';
    if (volumeTimer) clearTimeout(volumeTimer);
    volumeTimer = setTimeout(function () {
      if (volumeNotice) { volumeNotice.remove(); volumeNotice = null; }
    }, 1800);
  }

  function toggleMute() { player.muted(!player.muted()); showVolume(); }
  function toggleCaptions() {
    var tracks = player.textTracks();
    for (var i = 0; i < tracks.length; i++) {
      if (tracks[i].kind === 'captions' || tracks[i].kind === 'subtitles') {
        tracks[i].mode = (tracks[i].mode === 'showing') ? 'hidden' : 'showing';
      }
    }
  }
  function volumeUp() { player.volume(Math.min(1, player.volume() + 0.1)); showVolume(); }
  function volumeDown() { player.volume(Math.max(0, player.volume() - 0.1)); showVolume(); }

  // ---- moving between the parts of one film ---------------------------
  function partName(index) {
    var src = allSources[index] && allSources[index].src;
    if (!src) return '';
    return src.split('/').pop().split('?')[0];
  }

  function playPart(index, seekTo) {
    if (index < 0 || index >= allSources.length) return;
    currentSourceIndex = index;
    window.currentSourceIndex = index;
    recovering = false;
    recoveryAttempts = 0;
    pendingSeek = (typeof seekTo === 'number' && seekTo > 0) ? seekTo : 0;
    player.src(allSources[index]);
    // A part that ends leaves the player paused, so 'ended' used to load the
    // next part and stop there. Switching is a request to keep watching: start
    // it, muted if that is the only way the browser will allow it.
    autoplayFromHere(true);
    persistPosition(pendingSeek, index);
    showPartNotice('Part ' + (index + 1) + ' of ' + allSources.length + ' \u00b7 ' + partName(index));
  }

  function stepPart(delta) {
    var target = currentSourceIndex + delta;
    if (target < 0) {
      showPartNotice('This is the first part');
      return;
    }
    if (target >= allSources.length) {
      showPartNotice('This is the last part');
      return;
    }
    playPart(target, 0);
  }

  // ---- overlays -------------------------------------------------------
  // Fullscreen moves only the player element onto the screen, so anything
  // parked beside it would vanish exactly when it is needed.
  function overlayHost() {
    if (player && typeof player.el === 'function' && player.el()) return player.el();
    return document.querySelector('.video-container') || document.body;
  }

  var partNotice = null;
  function showPartNotice(text) {
    if (partNotice) partNotice.remove();
    partNotice = document.createElement('p');
    partNotice.className = 'part-notice';
    partNotice.setAttribute('role', 'status');
    partNotice.textContent = text;
    overlayHost().appendChild(partNotice);
    setTimeout(function () { if (partNotice) { partNotice.remove(); partNotice = null; } }, 2600);
  }

  var progressBadge = null;
  function toggleProgress() {
    if (progressBadge) { progressBadge.remove(); progressBadge = null; return; }
    progressBadge = document.createElement('div');
    progressBadge.id = 'progress-badge';
    progressBadge.className = 'progress-badge';
    progressBadge.setAttribute('role', 'status');
    overlayHost().appendChild(progressBadge);
    renderProgress();
  }

  // ---- how long the film is -------------------------------------------
  // Every part has its own runtime and the film's length is their sum. A badge
  // that says "of 20:15" is talking about one part of eight; the viewer wants
  // to know how far through the film they are, so each part's length is read
  // from its metadata once, remembered, and added up.
  var DURATION_KEY = 'moviePartDurations';
  var partDurations = {};

  function readDurationCache() {
    try { return JSON.parse(localStorage.getItem(DURATION_KEY) || '{}') || {}; }
    catch (e) { return {}; }
  }

  function rememberDuration(src, seconds) {
    if (!src || !seconds || !isFinite(seconds) || seconds < 1) return;
    partDurations[src] = seconds;
    var cache = readDurationCache();
    cache[src] = seconds;
    var keys = Object.keys(cache);
    if (keys.length > 600) delete cache[keys[0]];
    try { localStorage.setItem(DURATION_KEY, JSON.stringify(cache)); } catch (e) {}
    if (progressBadge) renderProgress();
  }

  // One at a time, attached to the page: a TV browser can be slow to answer a
  // stack of detached media elements, and a part whose length never arrives
  // leaves the whole total unknown. Each probe is 1px and invisible, and is
  // removed the moment its metadata lands.
  var probeQueue = [];
  var probesActive = 0;
  var PROBE_LIMIT = 3;

  function probePartDurations() {
    partDurations = readDurationCache();
    // Each page carries the length of its parts, measured when the page was
    // written, so the film's total is known the instant it opens rather than
    // after a round of metadata reads. The probes below only fill gaps.
    var built = (window.partDurations && window.partDurations.length) ? window.partDurations : [];
    allSources.forEach(function (source, index) {
      if (!partDurations[source.src] && built[index] > 0) partDurations[source.src] = built[index];
    });
    probeQueue = allSources.filter(function (source) {
      return source.src && !partDurations[source.src];
    });
    probesActive = 0;
    pumpProbes();
  }

  function pumpProbes() {
    while (probesActive < PROBE_LIMIT && probeQueue.length) {
      var source = probeQueue.shift();
      if (partDurations[source.src]) continue;
      probeNext(source);
    }
  }

  function probeNext(source) {
    probesActive += 1;

    var probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    probe.setAttribute('playsinline', '');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.position = 'fixed';
    probe.style.left = '-2px';
    probe.style.top = '-2px';
    probe.style.width = '1px';
    probe.style.height = '1px';
    probe.style.opacity = '0';
    probe.style.pointerEvents = 'none';

    var done = false;
    var timer = null;
    function finish() {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      probe.removeAttribute('src');
      try { probe.load(); } catch (e) {}
      if (probe.parentNode) probe.parentNode.removeChild(probe);
      probesActive -= 1;
      setTimeout(pumpProbes, 120);
    }
    probe.addEventListener('loadedmetadata', function () {
      rememberDuration(source.src, probe.duration);
      finish();
    });
    probe.addEventListener('error', function () {
      // A busy TV can refuse the first try; give it one more before giving up.
      if (!partDurations[source.src] && !source._retried) {
        source._retried = true;
        probeQueue.push(source);
      }
      finish();
    });
    timer = setTimeout(function () {
      if (!partDurations[source.src] && !source._retried) {
        source._retried = true;
        probeQueue.push(source);
      }
      finish();
    }, 20000);
    (document.body || document.documentElement).appendChild(probe);
    probe.src = source.src;
  }

  function filmDuration() {
    if (!allSources.length) return null;
    var total = 0;
    for (var i = 0; i < allSources.length; i++) {
      var d = partDurations[allSources[i].src];
      if (!d || !isFinite(d)) return null;
      total += d;
    }
    return total;
  }

  function filmPosition() {
    var before = 0;
    for (var i = 0; i < currentSourceIndex; i++) {
      var d = partDurations[allSources[i].src];
      if (!d || !isFinite(d)) return null;
      before += d;
    }
    return before + (video.currentTime || 0);
  }

  function renderProgress() {
    if (!progressBadge) return;
    var pos = video.currentTime || 0;
    var partTotal = typeof player.duration === 'function' ? player.duration() : 0;
    var whole = filmDuration();
    var wholePos = filmPosition();
    var text = formatClock(pos);
    if (whole && wholePos != null) {
      text = formatClock(wholePos) + ' of ' + formatClock(whole) + ' \u00b7 ' + Math.round((wholePos / whole) * 100) + '%';
    } else if (partTotal && isFinite(partTotal)) {
      text = formatClock(pos) + ' of ' + formatClock(partTotal) + ' \u00b7 ' + Math.round((pos / partTotal) * 100) + '%';
    }
    if (allSources.length > 1) {
      text += ' \u00b7 part ' + (currentSourceIndex + 1) + '/' + allSources.length + ' \u00b7 ' + partName(currentSourceIndex);
    } else if (allSources.length === 1) {
      text += ' \u00b7 ' + partName(0);
    }
    progressBadge.textContent = text;
  }

  function showMutedNotice() {
    if (document.getElementById('mutedNotice')) return;
    var note = document.createElement('p');
    note.id = 'mutedNotice';
    note.className = 'muted-notice';
    note.setAttribute('role', 'status');
    note.textContent = 'Started muted \u2014 press M for sound.';
    overlayHost().appendChild(note);
    setTimeout(function () { if (note.parentNode) note.remove(); }, 8000);
  }

  function autoplayFromHere(force) {
    if (recovering) return;
    if (!force && !video.paused && !video.ended) return;
    var started = player.play();
    if (!started || !started.catch) return;
    started.catch(function () {
      if (video.muted) return;
      // A browser that refuses sound without a gesture still allows a muted
      // start; say so rather than leave a still frame.
      video.muted(true);
      var retry = player.play();
      if (retry && retry.catch) retry.catch(function () {});
      showMutedNotice();
    });
  }

  function formatClock(seconds) {
    var total = Math.max(0, Math.round(seconds || 0));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return h ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
  }

  // ---- progress -------------------------------------------------------
  document.addEventListener('DOMContentLoaded', function () {
    // Guests watch straight away; progress is local until a gist is connected.
    SeriesAuth.require(function () {
      player.ready(function () { restoreSession(); });
      SeriesAuth.fetchProgress(SeriesAuth.get(), function (saved) {
        if (saved && saved.progress) {
          var part = typeof saved.part === 'number' ? saved.part : 0;
          var split = allSources.length > 1 && allSources[part];
          if (split && part !== currentSourceIndex) {
            player.src(allSources[part]);
            currentSourceIndex = part;
            window.currentSourceIndex = part;
          }
          lastKnownProgress = parseFloat(saved.progress) || 0;
          pendingSeek = lastKnownProgress;
          if (video.readyState >= 1) { seekTo(pendingSeek); pendingSeek = null; }
        }
        markProgressReady();
        // A film nobody has watched yet has no saved position, and that used to
        // be the end of the callback: the page loaded and sat there.
        autoplayFromHere();
      });
      setTimeout(markProgressReady, 3000);
      setInterval(saveProgress, saveInterval);
      window.addEventListener('pagehide', saveProgress);
      window.addEventListener('beforeunload', saveProgress);
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') saveProgress();
      });
    });
  });

  function restoreSession() { /* the fetch above does the work once the player exists */ }

  function saveProgress() {
    if (recovering) return;
    persistPosition(video.currentTime);
  }

  function persistPosition(pos, index) {
    SeriesAuth.writeProgress(SeriesAuth.get(), {
      'progress': pos,
      'url': window.location.href,
      'duration': typeof player.duration === 'function' ? player.duration() : null,
      'part': typeof index === 'number' ? index : (typeof currentSourceIndex === 'number' ? currentSourceIndex : null),
      'timeOnPage': (new Date().getTime() - pageLoadTime) / 1000
    });
  }

  function seekTo(t) {
    if (typeof t !== 'number' || !isFinite(t) || t < 0) return;
    try { video.currentTime = t; } catch (e) { pendingSeek = t; }
  }

  // ---- dead part recovery ---------------------------------------------
  // A missing part is the common failure here, so try the next one before
  // giving up: the viewer loses a join rather than the film.
  function recoverFromDeadSource(reason) {
    if (!progressReady) { pendingRecovery = reason; return; }
    if (recovering) return;
    recovering = true;
    var savedPos = video.currentTime || lastKnownProgress || 0;
    persistPosition(savedPos);
    console.warn('Dead video source (' + reason + '); saved ' + Math.round(savedPos) + 's.');
    if (allSources.length > 1 && currentSourceIndex + 1 < allSources.length) {
      showPartNotice('Part ' + (currentSourceIndex + 1) + ' is not loading \u2014 moving to part ' + (currentSourceIndex + 2));
      setTimeout(function () { recovering = false; playPart(currentSourceIndex + 1, 0); }, 1200);
      return;
    }
    refreshAndRestore(savedPos);
  }

  function refreshAndRestore(savedPos) {
    pendingSeek = null;
    video.load();
    var target = savedPos > 0 ? savedPos : lastKnownProgress;
    if (target) { pendingSeek = target; seekTo(target); }
    var p = video.play();
    if (p && p.catch) p.catch(function () {});

    var waited = 0;
    var poll = setInterval(function () {
      if (video.readyState >= 1) {
        clearInterval(poll);
        recovering = false;
        recoveryAttempts = 0;
      } else if (video.error) {
        clearInterval(poll);
        retryOrGiveUp(savedPos);
      } else if ((waited += 400) >= 10000) {
        clearInterval(poll);
        retryOrGiveUp(savedPos);
      }
    }, 400);
  }

  function retryOrGiveUp(savedPos) {
    recoveryAttempts += 1;
    if (recoveryAttempts < recoveryMax) {
      setTimeout(function () { refreshAndRestore(savedPos); }, recoveryAttempts * 2000);
    } else {
      recovering = false;
      showSourceError(savedPos);
    }
  }

  function showSourceError(savedPos) {
    if (document.getElementById('sourceError')) return;
    var box = document.createElement('div');
    box.id = 'sourceError';
    box.className = 'source-error';
    box.setAttribute('role', 'alert');
    box.innerHTML = [
      '<strong>This part won\u2019t play right now.</strong>',
      '<span>Your place is saved at ' + formatClock(savedPos) + '. Try again in a moment.</span>'
    ].join('');
    var retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Try again';
    retry.className = 'source-error-retry';
    retry.addEventListener('click', function () {
      box.remove();
      recoveryAttempts = 0;
      refreshAndRestore(savedPos);
    });
    box.appendChild(retry);
    overlayHost().appendChild(box);
  }

  player.on('loadedmetadata', function () {
    if (pendingSeek != null) { seekTo(pendingSeek); pendingSeek = null; }
    recoveryAttempts = 0;
    recovering = false;
    var src = allSources[currentSourceIndex] && allSources[currentSourceIndex].src;
    rememberDuration(src, typeof player.duration === 'function' ? player.duration() : video.duration);
  });

  probePartDurations();

  player.on('ended', function () {
    if (currentSourceIndex + 1 < allSources.length) {
      playPart(currentSourceIndex + 1, 0);
    }
  });

  player.on('timeupdate', function () {
    if (video.paused && !isVideoPaused) { isVideoPaused = true; saveProgress(); }
    renderProgress();
  });
  player.on('play', function () { isVideoPaused = false; });

  player.on('error', function () {
    if (video.error && (video.error.code === 2 || video.error.code === 3 || video.error.code === 4)) {
      recoverFromDeadSource('media error ' + video.error.code);
    }
  });

  setTimeout(function () {
    if (!video.error && video.readyState < 1) recoverFromDeadSource('no media data after load');
  }, loadGraceMs);

  function markProgressReady() {
    if (progressReady) return;
    progressReady = true;
    if (pendingRecovery) {
      var reason = pendingRecovery;
      pendingRecovery = null;
      recoverFromDeadSource(reason);
    }
  }

  function reloadSource() {
    if (typeof window.refreshVideo === 'function') { window.refreshVideo(); return; }
    video.load();
    var resumed = video.play();
    if (resumed && resumed.catch) resumed.catch(function () {});
  }

  window.refreshVideo = function () {
    var savedPos = video.currentTime || lastKnownProgress || 0;
    persistPosition(savedPos);
    recovering = false;
    recoveryAttempts = 0;
    refreshAndRestore(savedPos);
  };

  // ---- download -------------------------------------------------------
  function downloadVideo() {
    var src = allSources[currentSourceIndex] && allSources[currentSourceIndex].src;
    if (!src) { alert('No video source found'); return; }
    var a = document.createElement('a');
    a.href = src;
    a.download = src.split('/').pop().split('?')[0] || 'video.mp4';
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
  window.downloadVideo = downloadVideo;

  // ---- written into the page rather than into every film by hand -------
  (function addSaveNote() {
    function insert() {
      var hint = document.querySelector('.video-container .hint');
      if (!hint || document.getElementById('save-note')) return;
      var note = document.createElement('p');
      note.id = 'save-note';
      note.className = 'save-note';
      note.textContent = 'Your place is saved when you pause and every 2 minutes while you watch \u2014 to your account, or to this browser if you are signed out.';
      hint.insertAdjacentElement('beforebegin', note);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', insert);
    else insert();
  })();

  (function addRefreshButton() {
    function insert() {
      var download = document.querySelector('.player-footer .preload-btn');
      if (!download || document.getElementById('refresh-video')) return;
      var button = document.createElement('button');
      button.id = 'refresh-video';
      button.type = 'button';
      button.className = 'refresh-btn';
      button.textContent = 'Refresh Video';
      button.addEventListener('click', function () {
        button.disabled = true;
        button.textContent = 'Refreshing\u2026';
        window.refreshVideo();
        setTimeout(function () {
          button.disabled = false;
          button.textContent = 'Refresh Video';
        }, 6000);
      });
      download.insertAdjacentElement('afterend', button);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', insert);
    else insert();
  })();

  (function addProgressButton() {
    function insert() {
      // Only on a TV: the remote has no V key. On a desktop the shortcut is
      // there and the footer stays as short as it was.
      if (!document.documentElement.classList.contains('device-tv')) return;
      var footer = document.querySelector('.player-footer');
      if (!footer || document.getElementById('progress-btn')) return;
      var button = document.createElement('button');
      button.id = 'progress-btn';
      button.type = 'button';
      button.className = 'progress-btn';
      button.textContent = 'Watch Progress';
      button.addEventListener('click', toggleProgress);
      footer.appendChild(button);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', insert);
    else insert();
  })();

  (function addPartButtons() {
    function insert() {
      var footer = document.querySelector('.player-footer');
      if (!footer || allSources.length < 2 || document.getElementById('prev-part')) return;
      var prev = document.createElement('button');
      prev.id = 'prev-part';
      prev.type = 'button';
      prev.className = 'part-btn';
      prev.textContent = '\u2190 Previous Part';
      prev.addEventListener('click', function () { stepPart(-1); });
      var next = document.createElement('button');
      next.id = 'next-part';
      next.type = 'button';
      next.className = 'part-btn';
      next.textContent = 'Next Part \u2192';
      next.addEventListener('click', function () { stepPart(1); });
      footer.insertAdjacentElement('afterbegin', prev);
      footer.appendChild(next);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', insert);
    else insert();
  })();
})();
