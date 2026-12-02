/* Page logic for the Uni3D supplementary page: reconstruction comparison (4 synchronized viewers),
 * the "more reconstructions" viewer, the NVS comparison (4 videos in lockstep), and videos that only play while visible. */
(function () {
  'use strict';
  var PAGE = window.UNI3D_PAGE;
  var V = window.Uni3DViewer;

  function fmtError(err) { return 'Could not load the point cloud. ' + (err && err.message ? err.message : ''); }

  function webglOK() {
    try { var c = document.createElement('canvas'); return !!(c.getContext('webgl') || c.getContext('experimental-webgl')); }
    catch (e) { return false; }
  }

  // ---------------------------------------------------------------- reconstruction comparison
  function initComparison() {
    var els = Array.prototype.slice.call(document.querySelectorAll('#recon-comparison .pc-viewer'));
    if (!els.length) return;
    var viewers = els.map(function (el) { return new V.Viewer(el, { aspect: 1 }); });
    viewers.forEach(function (v, i) { v.method = els[i].getAttribute('data-method'); });
    V.link(viewers);
    var current = -1, token = 0;

    function show(idx) {
      if (idx === current) return;
      current = idx;
      var my = ++token, s = PAGE.comp[idx];
      document.querySelectorAll('#recon-comparison .comp-picker .thumb').forEach(function (b) {
        b.classList.toggle('is-active', +b.getAttribute('data-comp') === idx);
      });
      viewers.forEach(function (v) {
        v.clear();
        v.setView(s.view);
        v.setStatus('Loading…');
        V.loadCloud(s.clouds[v.method]).then(function (cloud) {
          if (my !== token) return;
          v.setCloud(cloud, s.base_size);
          v.setStatus('');
        }, function (err) { if (my === token) v.setStatus(fmtError(err)); });
      });
    }

    document.querySelectorAll('#recon-comparison .comp-picker .thumb').forEach(function (b) {
      b.addEventListener('click', function () { show(+b.getAttribute('data-comp')); });
    });
    var slider = document.querySelector('[data-size-for="comp"]');
    slider.addEventListener('input', function () { viewers.forEach(function (v) { v.setSizeScale(+slider.value); }); });
    document.querySelector('[data-reset-for="comp"]').addEventListener('click', function () {
      viewers.forEach(function (v) { v.resetView(); });
    });

    // Load the first scene when the section comes close to the screen.
    whenNear(document.getElementById('recon-comparison'), function () { show(0); });
  }

  // ---------------------------------------------------------------- more reconstructions
  function initMore() {
    var el = document.getElementById('more-viewer');
    if (!el) return;
    var viewer = new V.Viewer(el, { aspect: 4 / 3 });
    var token = 0, current = null;

    function show(k) {
      if (k === current) return;
      current = k;
      var my = ++token, s = PAGE.more[k];
      document.querySelectorAll('#more-recon .thumb').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-more') === k); });
      viewer.clear();
      viewer.setView(s.view);
      viewer.setStatus('Loading…');
      V.loadCloud(s.cloud).then(function (cloud) {
        if (my !== token) return;
        viewer.setCloud(cloud);
        viewer.setStatus('');
      }, function (err) { if (my === token) viewer.setStatus(fmtError(err)); });
    }

    document.querySelectorAll('#more-recon .thumb').forEach(function (b) {
      b.addEventListener('click', function () { show(b.getAttribute('data-more')); });
    });
    var slider = document.querySelector('[data-size-for="more"]');
    slider.addEventListener('input', function () { viewer.setSizeScale(+slider.value); });
    document.querySelector('[data-reset-for="more"]').addEventListener('click', function () { viewer.resetView(); });
    whenNear(document.getElementById('more-recon'), function () { show(PAGE.more_first); });
  }

  // ---------------------------------------------------------------- NVS comparison: four videos in lockstep
  // The first video (ground truth) is the clock. The others are pulled back to it when they drift by more than about a
  // frame; none loops on its own: when the clock ends, all four restart together. Dragging the frame slider pauses all.
  function initNvsComparison() {
    var sec = document.getElementById('nvs-comparison');
    if (!sec || !PAGE.nvs_comp) return;
    var vids = Array.prototype.slice.call(sec.querySelectorAll('video.nvs-comp-video'));
    var clock = vids[0];
    var btn = sec.querySelector('[data-nvs-play]'), seek = sec.querySelector('[data-nvs-seek]');
    var label = sec.querySelector('[data-nvs-frame]');
    var current = -1, token = 0, ready = false, visible = false, userPaused = false, s = null;

    function playing() { return ready && visible && !userPaused; }
    function update() {
      vids.forEach(function (v) {
        if (playing()) { var p = v.play(); if (p && p.catch) p.catch(function () {}); } else { v.pause(); }
      });
      btn.textContent = userPaused ? 'Play' : 'Pause';
    }
    function showFrame(i) { seek.value = i; label.textContent = (i + 1) + ' / ' + s.frames; }
    function seekAll(t) { vids.forEach(function (v) { v.currentTime = t; }); }

    function show(idx) {
      if (idx === current) return;
      current = idx;
      var my = ++token, pending = vids.length;
      s = PAGE.nvs_comp[idx];
      ready = false; userPaused = false;
      sec.querySelectorAll('.comp-picker .thumb').forEach(function (b) {
        b.classList.toggle('is-active', +b.getAttribute('data-nvs') === idx);
      });
      seek.max = s.frames - 1;
      showFrame(0);
      vids.forEach(function (v) {
        v.pause();
        v.width = s.w; v.height = s.h;
        v.addEventListener('canplay', function once() {
          v.removeEventListener('canplay', once);
          if (my !== token) return;
          if (--pending === 0) { ready = true; seekAll(0); update(); }
        });
        v.preload = 'auto';
        v.src = s.videos[v.getAttribute('data-method')];
        v.load();
      });
      update();
    }

    clock.addEventListener('timeupdate', function () {
      if (!ready) return;
      var t = clock.currentTime;
      showFrame(Math.min(s.frames - 1, Math.floor(t * s.fps)));
      if (clock.paused) return;
      vids.forEach(function (v) {
        if (v !== clock && !v.seeking && Math.abs(v.currentTime - t) > 1.2 / s.fps) v.currentTime = t;
      });
    });
    clock.addEventListener('ended', function () { seekAll(0); update(); });
    btn.addEventListener('click', function () {
      userPaused = !userPaused;
      if (!userPaused && clock.ended) seekAll(0);
      update();
    });
    seek.addEventListener('input', function () {
      if (!ready) return;
      userPaused = true; update();
      var i = +seek.value;
      showFrame(i);
      seekAll((i + 0.5) / s.fps);              // middle of frame i
    });
    sec.querySelectorAll('.comp-picker .thumb').forEach(function (b) {
      b.addEventListener('click', function () { show(+b.getAttribute('data-nvs')); });
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting; update();
      }, { threshold: 0.01 }).observe(sec.querySelector('.comp-viewers'));
    } else {
      visible = true;
    }
    whenNear(sec, function () { show(0); });
  }

  // ---------------------------------------------------------------- videos: load when near, play only when visible
  function initVideos() {
    var vids = Array.prototype.slice.call(document.querySelectorAll('video.lazy-video'));
    if (!('IntersectionObserver' in window)) {
      vids.forEach(function (v) { v.src = v.getAttribute('data-src'); v.play(); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var v = en.target;
        if (en.isIntersecting) {
          if (!v.getAttribute('src')) { v.src = v.getAttribute('data-src'); v.preload = 'auto'; }
          var p = v.play(); if (p && p.catch) p.catch(function () {});
        } else if (!v.paused) {
          v.pause();
        }
      });
    }, { rootMargin: '200px 0px', threshold: 0.01 });
    vids.forEach(function (v) { io.observe(v); });
  }

  function whenNear(el, fn) {
    if (!('IntersectionObserver' in window)) { fn(); return; }
    var done = false;
    var io = new IntersectionObserver(function (entries) {
      if (!done && entries.some(function (e) { return e.isIntersecting; })) { done = true; io.disconnect(); fn(); }
    }, { rootMargin: '600px 0px' });
    io.observe(el);
  }

  // ---------------------------------------------------------------- BibTeX copy button (public page only)
  function initBibtex() {
    var btn = document.querySelector('[data-copy-bibtex]'), code = document.querySelector('pre.bibtex code');
    if (!btn || !code) return;
    function done() { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy'; }, 1500); }
    function selectText() {   // fallback: select the entry and try the legacy copy command
      var r = document.createRange(), s = window.getSelection();
      r.selectNodeContents(code); s.removeAllRanges(); s.addRange(r);
      try { if (document.execCommand('copy')) done(); } catch (e) { /* the entry stays selected */ }
    }
    btn.addEventListener('click', function () {
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(code.textContent).then(done, selectText);
      else selectText();
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    initVideos();
    initNvsComparison();
    initBibtex();
    if (!webglOK()) {
      document.querySelectorAll('.pc-viewer').forEach(function (el) {
        el.innerHTML = '<div class="pc-status" style="display:flex">WebGL is not available in this browser, so the point clouds cannot be shown.</div>';
      });
      return;
    }
    initComparison();
    initMore();
  });
})();
