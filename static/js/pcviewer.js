/* Point-cloud viewer for the Uni3D supplementary page.
 * three.js r147 (classic scripts) so that the page also works when opened from disk (file://):
 * each point cloud is a <script> that calls uni3dRegisterCloud(id, meta) with gzip + base64 data
 * (16-bit quantized xyz planes, then 8-bit rgb planes).
 */
(function () {
  'use strict';
  var pending = {}, cache = {};

  window.uni3dRegisterCloud = function (id, meta) {
    var cb = pending[id];
    if (cb) { delete pending[id]; cb(meta); }
  };

  function loadScript(id) {
    return new Promise(function (resolve, reject) {
      pending[id] = resolve;
      var s = document.createElement('script');
      s.src = 'static/pointclouds/' + id + '.js';
      s.async = true;
      s.onerror = function () { delete pending[id]; reject(new Error('Could not load ' + s.src)); };
      document.head.appendChild(s);
    });
  }

  function inflate(b64) {
    if (typeof DecompressionStream === 'undefined') {
      return Promise.reject(new Error('This browser cannot decompress the point clouds (DecompressionStream is missing). Please use a recent Chrome, Edge, Firefox or Safari.'));
    }
    var bin = atob(b64), n = bin.length, u8 = new Uint8Array(n);
    for (var i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
    var stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).arrayBuffer();
  }

  function loadCloud(id) {
    if (!cache[id]) {
      cache[id] = loadScript(id).then(function (meta) {
        return inflate(meta.data).then(function (buf) {
          var n = meta.n, q = new Uint16Array(buf, 0, 3 * n), col = new Uint8Array(buf, 6 * n, 3 * n);
          var pos = new Float32Array(3 * n), rgb = new Uint8Array(3 * n);
          for (var a = 0; a < 3; a++) {
            var lo = meta.lo[a], s = (meta.hi[a] - meta.lo[a]) / 65535, off = a * n;
            for (var i = 0; i < n; i++) {
              pos[3 * i + a] = lo + q[off + i] * s;
              rgb[3 * i + a] = col[off + i];
            }
          }
          meta.data = null;
          var g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
          g.setAttribute('color', new THREE.BufferAttribute(rgb, 3, true));
          g.computeBoundingSphere();
          return { geometry: g, voxel: meta.voxel, n: n };
        });
      });
      cache[id].catch(function () { delete cache[id]; });
    }
    return cache[id];
  }

  function Viewer(el, opts) {
    opts = opts || {};
    var self = this;
    this.el = el;
    this.aspect = opts.aspect || 1;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0xffffff, 1);
    el.appendChild(this.renderer.domElement);
    this.status = document.createElement('div');
    this.status.className = 'pc-status';
    el.appendChild(this.status);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(55, this.aspect, 0.005, 200);
    this.material = new THREE.PointsMaterial({ size: 0.01, vertexColors: true, sizeAttenuation: true });
    this.points = null;
    this.controls = null;
    this.peers = [];
    this.baseSize = 0.01;
    this.sizeScale = 1;
    this.view = null;
    this.needsRender = true;
    this.syncing = false;
    if (window.ResizeObserver) new ResizeObserver(function () { self.resize(); }).observe(el);
    else window.addEventListener('resize', function () { self.resize(); });
    this.resize();
    (function loop() {
      requestAnimationFrame(loop);
      if (self.controls) self.controls.update();
      if (self.needsRender) { self.needsRender = false; self.renderer.render(self.scene, self.camera); }
    })();
  }

  Viewer.prototype.resize = function () {
    // The box's own height (from CSS aspect-ratio, or a stretched grid row); the aspect option is only a fallback.
    var w = Math.max(1, this.el.clientWidth), h = Math.max(1, this.el.clientHeight || Math.round(w / this.aspect));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.needsRender = true;
  };

  Viewer.prototype.setStatus = function (msg) {
    this.status.textContent = msg || '';
    this.status.style.display = msg ? 'flex' : 'none';
  };

  Viewer.prototype.setView = function (view) {
    var self = this;
    this.view = view;
    if (this.controls) this.controls.dispose();
    var c = this.camera;
    c.up.set(view.up[0], view.up[1], view.up[2]);
    c.position.set(view.position[0], view.position[1], view.position[2]);
    c.fov = view.fov;
    c.updateProjectionMatrix();
    // OrbitControls fixes its orbit axis from camera.up when it is created, so it is rebuilt per view.
    var ctl = new THREE.OrbitControls(c, this.renderer.domElement);
    ctl.target.set(view.target[0], view.target[1], view.target[2]);
    ctl.enableDamping = true;
    ctl.dampingFactor = 0.15;
    ctl.rotateSpeed = 0.6;
    ctl.zoomSpeed = 0.8;
    ctl.panSpeed = 0.8;
    ctl.screenSpacePanning = true;
    ctl.update();
    ctl.addEventListener('change', function () {
      self.needsRender = true;
      if (!self.syncing) self.peers.forEach(function (p) { p.copyCameraFrom(self); });
    });
    this.controls = ctl;
    this.needsRender = true;
  };

  Viewer.prototype.copyCameraFrom = function (src) {
    if (!this.controls) return;
    this.syncing = true;
    this.camera.position.copy(src.camera.position);
    this.camera.quaternion.copy(src.camera.quaternion);
    this.controls.target.copy(src.controls.target);
    this.camera.updateMatrixWorld();
    this.needsRender = true;
    this.syncing = false;
  };

  Viewer.prototype.resetView = function () { if (this.view) this.setView(this.view); };

  Viewer.prototype.setCloud = function (cloud, baseSize) {
    if (this.points) this.scene.remove(this.points);
    this.baseSize = baseSize || (cloud.voxel * 1.6);
    this.material.size = this.baseSize * this.sizeScale;
    this.points = new THREE.Points(cloud.geometry, this.material);
    this.scene.add(this.points);
    this.needsRender = true;
  };

  Viewer.prototype.clear = function () {
    if (this.points) { this.scene.remove(this.points); this.points = null; }
    this.needsRender = true;
  };

  Viewer.prototype.setSizeScale = function (s) {
    this.sizeScale = s;
    this.material.size = this.baseSize * s;
    this.needsRender = true;
  };

  function link(viewers) {
    viewers.forEach(function (v) { v.peers = viewers.filter(function (o) { return o !== v; }); });
  }

  window.Uni3DViewer = { Viewer: Viewer, loadCloud: loadCloud, link: link };
})();
