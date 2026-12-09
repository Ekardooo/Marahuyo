/* Marahuyo Studio · Living Photos
   Order loader · MindAR anchors · iOS/Android media unlock · AR recording */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const scene = $('#scene');
  const videos = new Map();            // targetIndex(string) -> <video>
  const S = { order: null, muted: false, autoMuted: false, found: new Set(), unlocked: new Set(),
              mode: 'video', rec: null, chunks: [], audioCtx: null, audioDest: null,
              cv: null, cx: null, compositing: false, snap: false, file: null, url: null, timer: null };
  const orderId = (new URLSearchParams(location.search).get('order') || 'sample-order').trim();
  const KEY = 'ms-unlocked-' + orderId;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  };
  const logo = new Image(); logo.src = 'assets/sun-gold.png';

  /* ---------- small helpers ---------- */
  let toastT;
  function toast(msg, ms = 3200) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
  }
  const status = (m) => { $('#status').textContent = m; };

  /* ---------- 1. Order manifest ---------- */
  async function loadOrder() {
    if (!/^[\w-]{1,64}$/.test(orderId)) throw new Error('bad-id');
    const res = await fetch('orders/' + orderId + '.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('not-found');
    const o = await res.json();
    if (!o.mindTargetFile || !Array.isArray(o.photos) || !o.photos.length) throw new Error('bad-manifest');
    return o;
  }

  /* ---------- 2. A-Frame component: fading video plane on the tracked photo ---------- */
  AFRAME.registerComponent('ms-video', {
    schema: { id: { type: 'string' }, aspect: { type: 'number', default: 1 } },
    init() {
      const T = AFRAME.THREE, v = videos.get(this.data.id);
      this.v = v;
      this.tex = new T.VideoTexture(v);
      this.tex.colorSpace = T.SRGBColorSpace;
      this.mat = new T.MeshBasicMaterial({ map: this.tex, transparent: true, opacity: 0, toneMapped: false });
      this.mesh = new T.Mesh(new T.PlaneGeometry(1, 1 / this.data.aspect), this.mat);
      this.mesh.visible = false;
      this.el.object3D.add(this.mesh);
      this.goal = 0;
      this.fit = () => {               // crop video to photo aspect ("cover")
        if (!v.videoWidth) return;
        const va = v.videoWidth / v.videoHeight, pa = this.data.aspect, t = this.tex;
        t.repeat.set(1, 1); t.offset.set(0, 0);
        if (va > pa) { t.repeat.x = pa / va; t.offset.x = (1 - t.repeat.x) / 2; }
        else { t.repeat.y = va / pa; t.offset.y = (1 - t.repeat.y) / 2; }
      };
      v.addEventListener('loadedmetadata', this.fit); this.fit();
      this.el.addEventListener('targetFound', () => { this.goal = 1; });
      this.el.addEventListener('targetLost', () => { this.goal = 0; this.mat.opacity = 0; });
    },
    tick(t, dt) {
      const m = this.mat, d = this.goal - m.opacity;
      m.opacity = Math.abs(d) > 0.004 ? m.opacity + d * Math.min(1, dt / 140) : this.goal;
      this.mesh.visible = m.opacity > 0.01;
    }
  });

  /* ---------- 3. Build videos + anchors from the manifest ---------- */
  function makeVideo(p) {
    const v = document.createElement('video');
    v.src = new URL(p.videoUrl, location.href).href;
    v.crossOrigin = 'anonymous';        // needed for WebGL + recording; external hosts must send CORS headers
    v.loop = true; v.playsInline = true; v.preload = 'auto';
    v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    v.volume = p.audio && typeof p.audio.volume === 'number' ? p.audio.volume : 1;
    v.dataset.silent = p.audio && p.audio.enabled === false ? '1' : '';
    v.className = 'hidden-media';
    v.addEventListener('error', () => toast('Hindi ma-load ang video · Video could not load: ' + (p.title || '')));
    document.body.appendChild(v);
    return v;
  }

  async function buildScene() {
    const o = S.order;
    if (!scene.hasLoaded) await new Promise((r) => scene.addEventListener('loaded', r, { once: true }));
    scene.setAttribute('mindar-image', {
      imageTargetSrc: new URL(o.mindTargetFile, location.href).href,
      autoStart: false, uiLoading: 'no', uiScanning: 'no', uiError: 'no',
      maxTrack: 2, filterMinCF: 0.0005, filterBeta: 0.005, missTolerance: 8, warmupTolerance: 4
    });
    o.photos.forEach((p) => {
      const id = String(p.targetIndex);
      videos.set(id, makeVideo(p));
      const a = document.createElement('a-entity');
      a.setAttribute('mindar-image-target', { targetIndex: p.targetIndex });
      a.setAttribute('ms-video', { id, aspect: p.aspectRatio || 1 });
      a.addEventListener('targetFound', () => onFound(p));
      a.addEventListener('targetLost', () => onLost(p));
      scene.appendChild(a);
    });
  }

  /* ---------- 4. Tracking handlers ---------- */
  function playVideo(v) {
    v.muted = S.muted || !!v.dataset.silent;
    const pr = v.play();
    if (pr) pr.catch(() => {            // autoplay with sound refused -> fall back to muted
      if (!v.muted) { setMuted(true, true); v.muted = true; }
      v.play().catch(() => {});
    });
  }
  function onFound(p) {
    const id = String(p.targetIndex);
    S.found.add(id);
    playVideo(videos.get(id));
    $('#guide').classList.add('off');
    $('#caption').textContent = [p.title, p.date].filter(Boolean).join(' · ') || 'Marahuyo Studio';
    if (!S.unlocked.has(id)) {
      S.unlocked.add(id); store.set(KEY, JSON.stringify([...S.unlocked])); refreshGallery();
      toast('Nabuksan! · Memory unlocked' + (p.title ? ': ' + p.title : ''));
    }
    if (p.caption) toast(p.caption, 4500);
  }
  function onLost(p) {
    const id = String(p.targetIndex);
    S.found.delete(id);
    videos.get(id).pause();
    if (!S.found.size) { $('#guide').classList.remove('off'); $('#caption').textContent = 'Marahuyo Studio'; }
  }

  /* ---------- 5. Sound ---------- */
  function setMuted(m, auto) {
    S.muted = m; S.autoMuted = !!auto;
    videos.forEach((v) => { v.muted = m || !!v.dataset.silent; });
    $('#ic-sound').hidden = m; $('#ic-muted').hidden = !m;
    $('#mute').setAttribute('aria-pressed', String(m));
    $('#chip').hidden = !auto;
  }
  $('#mute').addEventListener('click', (e) => { e.stopPropagation(); if (S.audioCtx) S.audioCtx.resume(); setMuted(!S.muted, false); });
  $('#ar').addEventListener('click', (e) => {          // tap anywhere on the camera view to unmute
    if (e.target.closest('.bottom, .topbar')) return;
    if (S.muted && S.autoMuted) { if (S.audioCtx) S.audioCtx.resume(); setMuted(false, false); }
  });

  /* Runs INSIDE the Start tap: unlocks every video + the audio graph for later programmatic play. */
  function unlockMedia() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      S.audioCtx = new AC(); S.audioCtx.resume();
      S.audioDest = S.audioCtx.createMediaStreamDestination();
    } catch (e) { S.audioCtx = null; }
    videos.forEach((v) => {
      v.muted = !!v.dataset.silent;
      const pr = v.play();
      if (pr) pr.then(() => { v.pause(); v.currentTime = 0; }).catch(() => {});
      if (S.audioCtx) {
        try { const s = S.audioCtx.createMediaElementSource(v); s.connect(S.audioCtx.destination); s.connect(S.audioDest); }
        catch (e) { /* cross-origin without CORS, or already connected */ }
      }
    });
  }

  /* ---------- 6. Gallery drawer ---------- */
  function buildGallery() {
    const ul = $('#gallery'); ul.innerHTML = '';
    S.order.photos.forEach((p, i) => {
      const li = document.createElement('li'); li.dataset.id = p.targetIndex;
      const th = document.createElement('div'); th.className = 'thumb';
      if (p.thumbnail) { const im = document.createElement('img'); im.src = p.thumbnail; im.alt = ''; th.appendChild(im); }
      else th.textContent = i + 1;
      const t = document.createElement('span'); t.className = 't'; t.textContent = p.title || 'Alaala ' + (i + 1);
      li.append(th, t); ul.appendChild(li);
    });
    refreshGallery();
  }
  function refreshGallery() {
    const total = S.order.photos.length, n = S.unlocked.size;
    $('#progress').textContent = n + ' of ' + total + ' memories unlocked';
    $('#drawer-hint').textContent = n === total ? 'Kumpleto na! Every memory in your pouch is found.' : 'Hanapin ang natitirang alaala sa iyong pouch.';
    document.querySelectorAll('#gallery li').forEach((li) => li.classList.toggle('done', S.unlocked.has(li.dataset.id)));
  }
  $('#drawer-toggle').addEventListener('click', () => {
    const d = $('#drawer'), open = !d.classList.contains('open');
    d.classList.toggle('open', open); $('#drawer-toggle').setAttribute('aria-expanded', String(open));
  });

  /* ---------- 7. Capture: composite = camera feed + WebGL video overlay ---------- */
  const mrOK = !!(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream);
  function pickMime() {
    return ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      .find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
  }
  function hookRenderer() {             // draw the composite right after each WebGL render (buffer is still valid)
    const r = scene.renderer; if (!r || r.__ms) return; r.__ms = true;
    const orig = r.render.bind(r);
    r.render = function (s, c) {
      orig(s, c);
      if (S.compositing || S.snap) drawComposite();
      if (S.snap) { S.snap = false; S.cv.toBlob((b) => b && showPreview(b, 'image'), 'image/jpeg', 0.92); }
    };
  }
  function prepCanvas() {
    const cw = scene.clientWidth, ch = scene.clientHeight, k = 1280 / Math.max(cw, ch);
    if (!S.cv) { S.cv = document.createElement('canvas'); S.cx = S.cv.getContext('2d'); }
    S.cv.width = Math.round(cw * k / 2) * 2; S.cv.height = Math.round(ch * k / 2) * 2;
  }
  function drawComposite() {
    const c = S.cv, g = S.cx, W = c.width, H = c.height, cam = scene.systems['mindar-image-system'].video;
    g.fillStyle = '#261C15'; g.fillRect(0, 0, W, H);
    if (cam && cam.videoWidth) {
      const s = Math.max(W / cam.videoWidth, H / cam.videoHeight), w = cam.videoWidth * s, h = cam.videoHeight * s;
      g.drawImage(cam, (W - w) / 2, (H - h) / 2, w, h);
    }
    g.drawImage(scene.canvas, 0, 0, W, H);
    // Marahuyo watermark (bottom centre)
    const lw = W * 0.12, lh = lw * (logo.naturalHeight / (logo.naturalWidth || 1) || .35);
    g.save(); g.shadowColor = 'rgba(38,28,21,.8)'; g.shadowBlur = W * 0.015;
    if (logo.complete && logo.naturalWidth) g.drawImage(logo, (W - lw) / 2, H - W * 0.115, lw, lh);
    g.fillStyle = '#F5EFE2'; g.textAlign = 'center'; g.font = '700 ' + Math.round(W * 0.034) + 'px Fraunces, Georgia, serif';
    g.fillText('Marahuyo Studio', W / 2, H - W * 0.04); g.restore();
  }

  function startRec() {
    prepCanvas(); S.compositing = true; S.chunks = [];
    const stream = S.cv.captureStream(30);
    if (S.audioDest) S.audioDest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    const mime = pickMime();
    try { S.rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 4e6 } : undefined); }
    catch (e) { S.compositing = false; return fallbackSnapshot(); }
    S.rec.ondataavailable = (e) => { if (e.data && e.data.size) S.chunks.push(e.data); };
    S.rec.onstop = () => { S.compositing = false; clearInterval(S.timer); $('#rec-timer').hidden = true;
      $('#shutter').classList.remove('recording');
      showPreview(new Blob(S.chunks, { type: S.rec.mimeType || mime || 'video/mp4' }), 'video'); };
    S.rec.start(250);
    $('#shutter').classList.add('recording'); $('#rec-timer').hidden = false;
    const t0 = Date.now();
    S.timer = setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000);
      $('#rec-timer span').textContent = '0' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      if (s >= 30) stopRec();           // 30-second cap keeps files small for Stories
    }, 250);
  }
  function stopRec() { if (S.rec && S.rec.state !== 'inactive') S.rec.stop(); }
  function snapshot() { prepCanvas(); S.snap = true; }
  function fallbackSnapshot() {
    toast('Hindi sinusuportahan ang video recording dito. Photo na lang — para sa video, gamitin ang screen recording ng phone.', 6000);
    snapshot();
  }
  $('#shutter').addEventListener('click', () => {
    if (S.mode === 'photo') return snapshot();
    if (!mrOK) return fallbackSnapshot();
    if (S.rec && S.rec.state === 'recording') stopRec(); else startRec();
  });
  function setMode(m) {
    if (S.rec && S.rec.state === 'recording') return;
    S.mode = m;
    $('#mode-video').classList.toggle('on', m === 'video'); $('#mode-photo').classList.toggle('on', m === 'photo');
    $('#mode-video').setAttribute('aria-pressed', String(m === 'video')); $('#mode-photo').setAttribute('aria-pressed', String(m === 'photo'));
    $('#shutter').classList.toggle('video', m === 'video');
    $('#shutter').setAttribute('aria-label', m === 'video' ? 'Record' : 'Take photo');
  }
  $('#mode-video').addEventListener('click', () => { if (!mrOK) { toast('Video recording isn’t supported on this browser. Use Photo, or your phone’s screen recording.', 5000); return setMode('photo'); } setMode('video'); });
  $('#mode-photo').addEventListener('click', () => setMode('photo'));

  /* ---------- 8. Preview / save / share ---------- */
  function showPreview(blob, kind) {
    if (S.url) URL.revokeObjectURL(S.url);
    S.url = URL.createObjectURL(blob);
    const ext = kind === 'image' ? 'jpg' : (blob.type.includes('mp4') ? 'mp4' : 'webm');
    const name = 'marahuyo-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.' + ext;
    S.file = new File([blob], name, { type: blob.type });
    const box = $('#preview-media'); box.innerHTML = '';
    let el;
    if (kind === 'image') { el = new Image(); el.alt = 'Your Marahuyo living photo snapshot'; el.src = S.url; }
    else { el = document.createElement('video'); el.src = S.url; el.controls = true; el.loop = true; el.muted = true; el.autoplay = true; el.playsInline = true; }
    box.appendChild(el);
    const canShare = !!(navigator.canShare && navigator.canShare({ files: [S.file] }));
    $('#share').hidden = !canShare;
    $('#preview-note').textContent = canShare
      ? 'Pindutin ang Share para i-post sa TikTok, IG Stories o Messenger. · Tap Share to post to TikTok, IG Stories or Messenger.'
      : 'I-save ang file, saka i-upload sa TikTok o IG. Kung hindi gumana, gamitin ang screen recording ng phone. · Save it, then upload to TikTok or IG.';
    $('#preview').hidden = false;
  }
  $('#share').addEventListener('click', async () => {
    try { await navigator.share({ files: [S.file], title: 'Marahuyo Studio', text: 'Where Memories find Forever' }); }
    catch (e) { if (e.name !== 'AbortError') toast('Hindi ma-share. Subukan ang Save to phone.'); }
  });
  $('#download').addEventListener('click', () => {
    const a = document.createElement('a'); a.href = S.url; a.download = S.file.name; document.body.appendChild(a); a.click(); a.remove();
    toast('Na-save na! · Saved — check your Files or Downloads.');
  });
  $('#close-preview').addEventListener('click', () => { $('#preview').hidden = true; $('#preview-media').innerHTML = ''; });

  /* ---------- 9. Start ---------- */
  $('#start').addEventListener('click', async () => {
    const btn = $('#start'); btn.disabled = true;
    status('Binubuksan ang camera… Opening camera…');
    unlockMedia();                      // must happen synchronously inside this tap
    try {
      await scene.systems['mindar-image-system'].start();
      hookRenderer();
      setMuted(false, false);
      $('#welcome').classList.add('hide');
      if (!mrOK) setMode('photo');
    } catch (err) {
      const denied = err && (err.name === 'NotAllowedError' || /permission|denied/i.test(String(err.message || err)));
      status(denied
        ? 'Kailangan ang camera. Payagan ito sa browser settings, saka subukan ulit. · Camera access is needed — allow it in your browser settings and try again.'
        : 'May nangyaring mali sa pagbukas ng camera. Subukan ulit, o gamitin ang Safari (iPhone) / Chrome (Android). · Something went wrong opening the camera.');
      btn.disabled = false;
    }
  });

  /* ---------- Boot ---------- */
  (async function init() {
    try { S.order = await loadOrder(); }
    catch (e) {
      status(e.message === 'not-found' || e.message === 'bad-id'
        ? 'Hindi namin mahanap ang order na ito. Pakiscan ulit ang QR card sa pouch mo. · We couldn’t find this order — please scan the QR card in your pouch again.'
        : 'May problema sa order file. Mangyaring makipag-ugnayan sa Marahuyo Studio. · This order file has a problem — please contact Marahuyo Studio.');
      return;
    }
    const name = (S.order.recipientName || '').trim();
    $('#greeting').textContent = name ? 'Para kay ' + name : 'Para sa iyo';
    $('#message').textContent = S.order.message || '';
    try { JSON.parse(store.get(KEY) || '[]').forEach((id) => S.unlocked.add(String(id))); } catch (e) { /* ignore */ }
    buildGallery(); setMode('video');
    status('Inihahanda ang iyong mga alaala… Getting your memories ready…');
    try { await buildScene(); status(''); $('#start').disabled = false; }
    catch (e) { status('Hindi ma-load ang AR engine. Check your internet connection and refresh.'); }
  })();
})();
