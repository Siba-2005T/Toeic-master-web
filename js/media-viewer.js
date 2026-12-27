/**
 * Trình phát Audio & Trình xem Tài liệu PDF/Ảnh (window.MediaViewer)
 * - Hỗ trợ tốc độ 0.75x - 1.5x, tua -5s/+5s, Lặp đoạn A-B
 * - Chế độ Mobile (< 768px):
 *   + Render PDF trực tiếp ra danh sách trang Canvas cuộn mượt (qua pdf.min.js nội bộ)
 *     kèm thanh nổi "Tr. X/Y  -  100%  +" giống hệt ứng dụng Android .APK
 *   + Thanh Audio gọn 1 dòng dưới đáy kèm ngăn bung (drawer) chỉnh tốc độ & lặp A-B
 * - Chế độ Laptop/Desktop (>= 768px): Giữ nguyên bố cục chuẩn Split-View & iframe PDF
 * - Quản lý vòng đời URL.revokeObjectURL & hủy PDF task để tránh rò rỉ bộ nhớ trên iOS/Android
 */
(function (global) {
  'use strict';

  const SPEED_OPTIONS = [0.75, 0.85, 1.0, 1.2, 1.5];

  if (global.pdfjsLib && global.pdfjsLib.GlobalWorkerOptions) {
    global.pdfjsLib.GlobalWorkerOptions.workerSrc = 'js/vendor/pdf.worker.min.js';
  }

  const state = {
    localUrls: {
      audio: null,
      lcPdf: null,
      rcPdf: null,
      explLcPdf: null,
      explRcPdf: null,
      images: []
    },
    localNames: {
      audio: '',
      lcPdf: '',
      rcPdf: '',
      explLcPdf: '',
      explRcPdf: '',
      images: ''
    },
    audioContainer: null,
    audioEl: null,
    audioOpts: null,
    audioSpeed: 1.0,
    mobileAudioDrawerOpen: false,
    abLoop: {
      pointA: null,
      pointB: null,
      enabled: false
    },
    docContainer: null,
    docOpts: null,
    activeDocTab: 'lc', // 'lc' | 'rc' | 'explLc' | 'explRc' | 'images'
    pdfZoom: 1.0,
    pdfCurrentPage: 1,
    pdfTotalPages: 0,
    activePdfTask: null,
    activePdfDoc: null,
    activePdfObserver: null
  };

  function isMobileViewport() {
    try {
      return (global.innerWidth || document.documentElement.clientWidth || 1024) < 768;
    } catch (e) {
      return false;
    }
  }

  function esc(str) {
    if (global.ToeicStorage && typeof global.ToeicStorage.escapeHTML === 'function') {
      return global.ToeicStorage.escapeHTML(str);
    }
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function icon(name, cls) {
    if (global.Icons && typeof global.Icons.svg === 'function') {
      return global.Icons.svg(name, cls || 'icon');
    }
    return '';
  }

  function formatTime(sec) {
    if (sec === null || sec === undefined || isNaN(sec) || !isFinite(sec)) {
      return '00:00';
    }
    const total = Math.max(0, Math.floor(sec));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = m < 10 ? '0' + m : String(m);
    const ss = s < 10 ? '0' + s : String(s);
    return h > 0 ? (h + ':' + mm + ':' + ss) : (mm + ':' + ss);
  }

  function resolveUrl(relPath) {
    if (!relPath) return null;
    if (global.ToeicData && typeof global.ToeicData.resolveMediaUrl === 'function') {
      return global.ToeicData.resolveMediaUrl(relPath);
    }
    if (typeof global.resolveMediaUrl === 'function') {
      return global.resolveMediaUrl(relPath);
    }
    return relPath;
  }

  function destroyActivePdfSession() {
    if (state.activePdfObserver) {
      try { state.activePdfObserver.disconnect(); } catch (e) {}
      state.activePdfObserver = null;
    }
    if (state.activePdfTask) {
      try { state.activePdfTask.destroy(); } catch (e) {}
      state.activePdfTask = null;
    }
    if (state.activePdfDoc) {
      try { state.activePdfDoc.destroy(); } catch (e) {}
      state.activePdfDoc = null;
    }
  }

  function revokeSlot(slot) {
    if (slot === 'images') {
      if (Array.isArray(state.localUrls.images)) {
        state.localUrls.images.forEach(function (u) {
          try { if (u) URL.revokeObjectURL(u); } catch (e) {}
        });
      }
      state.localUrls.images = [];
      state.localNames.images = '';
      return;
    }

    if (state.localUrls[slot]) {
      try { URL.revokeObjectURL(state.localUrls[slot]); } catch (e) {}
      state.localUrls[slot] = null;
      state.localNames[slot] = '';
    }
  }

  function notifyDocTabChanged() {
    if (state.docOpts && typeof state.docOpts.onTabChange === 'function') {
      try { state.docOpts.onTabChange(state.activeDocTab); } catch (e) {}
    }
  }

  function setLocalFile(slot, fileOrFiles) {
    if (!fileOrFiles) return null;

    if (slot === 'images') {
      revokeSlot('images');
      const files = Array.isArray(fileOrFiles) ? fileOrFiles : Array.from(fileOrFiles);
      const urls = [];
      for (let i = 0; i < files.length; i++) {
        if (files[i]) {
          urls.push(URL.createObjectURL(files[i]));
        }
      }
      state.localUrls.images = urls;
      state.localNames.images = files.length > 0 ? (files.length + ' ảnh đã chọn') : '';
      if (state.docContainer && state.docOpts) {
        state.activeDocTab = 'images';
        notifyDocTabChanged();
        renderDocUI();
      }
      return urls;
    }

    const validSlots = ['audio', 'lcPdf', 'rcPdf', 'explLcPdf', 'explRcPdf'];
    if (validSlots.indexOf(slot) === -1) return null;

    const file = (fileOrFiles && fileOrFiles.length !== undefined && !fileOrFiles.name)
      ? fileOrFiles[0]
      : fileOrFiles;
    if (!file) return null;

    revokeSlot(slot);
    const objUrl = URL.createObjectURL(file);
    state.localUrls[slot] = objUrl;
    state.localNames[slot] = file.name || 'Tệp cục bộ';

    if (slot === 'audio' && state.audioContainer && state.audioOpts) {
      state.abLoop = { pointA: null, pointB: null, enabled: false };
      renderAudioUI();
    } else if (slot !== 'audio' && state.docContainer && state.docOpts) {
      const tabMap = {
        lcPdf: 'lc',
        rcPdf: 'rc',
        explLcPdf: 'explLc',
        explRcPdf: 'explRc'
      };
      if (tabMap[slot]) {
        state.activeDocTab = tabMap[slot];
        notifyDocTabChanged();
      }
      renderDocUI();
    }

    return objUrl;
  }

  function cleanup() {
    destroyActivePdfSession();
    if (state.audioEl) {
      try {
        state.audioEl.pause();
        state.audioEl.removeAttribute('src');
        state.audioEl.load();
      } catch (e) {}
    }
    if (state.docContainer) {
      const iframe = state.docContainer.querySelector('iframe');
      if (iframe) {
        try { iframe.src = 'about:blank'; } catch (e) {}
      }
    }

    revokeSlot('audio');
    revokeSlot('lcPdf');
    revokeSlot('rcPdf');
    revokeSlot('explLcPdf');
    revokeSlot('explRcPdf');
    revokeSlot('images');

    state.abLoop = { pointA: null, pointB: null, enabled: false };
    state.mobileAudioDrawerOpen = false;
    state.pdfZoom = 1.0;
    state.audioContainer = null;
    state.audioEl = null;
    state.audioOpts = null;
    state.docContainer = null;
    state.docOpts = null;
  }

  // ===================== AUDIO PLAYER =====================
  function mountAudio(containerEl, opts) {
    if (!containerEl) return;
    state.audioContainer = containerEl;
    state.audioOpts = Object.assign({ audioPath: '', title: 'Audio Nghe' }, opts || {});
    state.abLoop = { pointA: null, pointB: null, enabled: false };
    state.mobileAudioDrawerOpen = false;
    renderAudioUI();
  }

  function getEffectiveAudioUrl() {
    if (state.localUrls.audio) return state.localUrls.audio;
    if (state.audioOpts && state.audioOpts.audioPath) {
      return resolveUrl(state.audioOpts.audioPath);
    }
    return null;
  }

  function renderAudioUI() {
    const container = state.audioContainer;
    if (!container) return;

    const effectiveUrl = getEffectiveAudioUrl();
    const isLocal = Boolean(state.localUrls.audio);
    const title = (state.audioOpts && state.audioOpts.title) || 'Audio Listening';
    const hasSource = Boolean(effectiveUrl);

    const aLabel = state.abLoop.pointA !== null ? formatTime(state.abLoop.pointA) : '--:--';
    const bLabel = state.abLoop.pointB !== null ? formatTime(state.abLoop.pointB) : '--:--';

    container.innerHTML = ''
      + '<div class="audio-box' + (state.mobileAudioDrawerOpen ? ' drawer-open' : '') + '" data-testid="audio-player-box">'
      // Desktop Header Row (hidden on compact mobile via CSS)
      + '  <div class="audio-top-row desktop-only-flex">'
      + '    <div class="audio-title">'
      +        icon('headphones', 'icon-sm')
      + '      <span>' + esc(title) + (isLocal ? ' • ' + esc(state.localNames.audio) : '') + '</span>'
      + '    </div>'
      + '    <span class="audio-time" id="mv-audio-time-desktop">00:00 / 00:00</span>'
      + '  </div>'

      // Mobile Expandable Drawer (Speed + A-B Loop + Local MP3 picker, shown above main bar when toggled on mobile; always inline on desktop)
      + '  <div class="audio-extra-drawer" id="mv-audio-drawer">'
      + '    <div class="audio-speed-group" aria-label="Tốc độ phát">'
      + SPEED_OPTIONS.map(function (spd) {
        const active = Math.abs(state.audioSpeed - spd) < 0.01;
        return '<button type="button" class="mini-pill-btn mv-speed-btn' + (active ? ' active' : '') + '" data-speed="' + spd + '">' + spd + 'x</button>';
      }).join('')
      + '    </div>'
      + '    <div class="audio-ab-group">'
      + '      <span class="text-xs text-muted font-bold" style="margin-right:2px;">A-B:</span>'
      + '      <button type="button" class="mini-pill-btn" id="mv-ab-set-a"' + (hasSource ? '' : ' disabled') + '>A (' + aLabel + ')</button>'
      + '      <button type="button" class="mini-pill-btn" id="mv-ab-set-b"' + (hasSource ? '' : ' disabled') + '>B (' + bLabel + ')</button>'
      + '      <button type="button" class="mini-pill-btn' + (state.abLoop.enabled ? ' ab-active' : '') + '" id="mv-ab-toggle"' + (hasSource ? '' : ' disabled') + '>'
      +          icon('repeat', 'icon-sm') + ' <span>' + (state.abLoop.enabled ? 'Đang lặp' : 'Lặp') + '</span>'
      + '      </button>'
      + '      <button type="button" class="mini-pill-btn" id="mv-ab-clear"' + (hasSource ? '' : ' disabled') + '>Xóa</button>'
      + '      <label class="mini-pill-btn mobile-only-inline-flex" style="align-items:center;gap:4px;cursor:pointer;" title="Chọn file Audio MP3 từ thiết bị">'
      +          icon('folder', 'icon-sm')
      + '        <span>MP3</span>'
      + '      </label>'
      + '    </div>'
      + '  </div>'

      // Progress Slider (or compact pick-MP3 prompt when offline without source)
      + (hasSource
        ? '  <input type="range" id="mv-audio-range" class="audio-range" min="0" max="100" value="0" step="0.1" aria-label="Tiến độ audio"/>'
        : '  <div class="audio-offline-bar">'
          + '    <span class="text-xs text-muted">' + icon('info', 'icon-sm') + ' Chưa có nguồn Audio (chọn MP3 từ máy để nghe)</span>'
          + '    <label class="btn btn-amber btn-sm" style="min-height:36px;padding:4px 10px;cursor:pointer;">'
          +        icon('folder', 'icon-sm') + '<span>Chọn MP3</span>'
          + '      <input type="file" id="mv-audio-file-input-offline" accept="audio/*" class="sr-only"/>'
          + '    </label>'
          + '  </div>'
      )

      // Primary Compact APK-Style Transport Row
      + '  <div class="audio-controls-row">'
      + '    <div class="audio-transport">'
      + '      <button type="button" class="audio-play-btn" id="mv-audio-play" data-testid="audio-play-btn" title="Phát hoặc Tạm dừng" aria-label="Phát hoặc Tạm dừng"' + (hasSource ? '' : ' disabled') + '>'
      +          icon('play', 'icon')
      + '        <span class="play-btn-label">Phát</span>'
      + '      </button>'
      + '      <button type="button" class="mini-pill-btn" id="mv-audio-rew" title="Tua lùi 5 giây" aria-label="Tua lùi 5 giây"' + (hasSource ? '' : ' disabled') + '>-5s</button>'
      + '      <button type="button" class="mini-pill-btn" id="mv-audio-fwd" title="Tua tới 5 giây" aria-label="Tua tới 5 giây"' + (hasSource ? '' : ' disabled') + '>+5s</button>'
      + '      <label class="mini-pill-btn desktop-only-inline-flex" style="align-items:center;gap:4px;cursor:pointer;" title="Chọn file Audio MP3 từ thiết bị">'
      +          icon('folder', 'icon-sm')
      + '        <span>Chọn MP3</span>'
      + '        <input type="file" id="mv-audio-file-input" accept="audio/*" class="sr-only"/>'
      + '      </label>'
      + '    </div>'
      + '    <div class="audio-right-meta">'
      + '      <span class="audio-time" id="mv-audio-time">00:00 / 00:00</span>'
      + '      <button type="button" class="mini-pill-btn mobile-only-inline-flex' + (state.mobileAudioDrawerOpen || state.abLoop.enabled ? ' ab-active' : '') + '" id="mv-audio-drawer-toggle" aria-label="Mở tùy chọn tốc độ và lặp A-B">'
      + '        <span id="mv-drawer-toggle-txt">' + state.audioSpeed + 'x' + (state.abLoop.enabled ? ' • A-B' : '') + '</span>'
      +          icon(state.mobileAudioDrawerOpen ? 'chevron-down' : 'chevron-up', 'icon-sm')
      + '      </button>'
      + '    </div>'
      + '  </div>'

      + '  <audio id="mv-audio-element" preload="metadata"></audio>'
      + '</div>';

    const audioEl = container.querySelector('#mv-audio-element');
    state.audioEl = audioEl;

    if (hasSource && effectiveUrl) {
      audioEl.src = effectiveUrl;
      audioEl.playbackRate = state.audioSpeed;
    }

    const playBtn = container.querySelector('#mv-audio-play');
    const rewBtn = container.querySelector('#mv-audio-rew');
    const fwdBtn = container.querySelector('#mv-audio-fwd');
    const rangeEl = container.querySelector('#mv-audio-range');
    const timeEl = container.querySelector('#mv-audio-time');
    const timeDesktopEl = container.querySelector('#mv-audio-time-desktop');
    const fileInput = container.querySelector('#mv-audio-file-input');
    const fileInputOffline = container.querySelector('#mv-audio-file-input-offline');
    const drawerToggleBtn = container.querySelector('#mv-audio-drawer-toggle');
    const drawerToggleTxt = container.querySelector('#mv-drawer-toggle-txt');

    // Mobile MP3 label in drawer triggers #mv-audio-file-input
    const drawerMp3Label = container.querySelector('#mv-audio-drawer label');
    if (drawerMp3Label && fileInput) {
      drawerMp3Label.addEventListener('click', function (e) {
        e.preventDefault();
        fileInput.click();
      });
    }

    const btnSetA = container.querySelector('#mv-ab-set-a');
    const btnSetB = container.querySelector('#mv-ab-set-b');
    const btnToggleAB = container.querySelector('#mv-ab-toggle');
    const btnClearAB = container.querySelector('#mv-ab-clear');

    function syncPlayIcon() {
      if (!playBtn || !audioEl) return;
      const paused = audioEl.paused;
      playBtn.innerHTML = icon(paused ? 'play' : 'pause', 'icon')
        + '<span class="play-btn-label">' + (paused ? 'Phát' : 'Dừng') + '</span>';
    }

    function updateTimeText(cur, dur) {
      const txt = formatTime(cur) + ' / ' + formatTime(dur);
      if (timeEl) timeEl.textContent = txt;
      if (timeDesktopEl) timeDesktopEl.textContent = txt;
    }

    function syncDrawerBadge() {
      if (drawerToggleTxt) {
        drawerToggleTxt.textContent = state.audioSpeed + 'x' + (state.abLoop.enabled ? ' • A-B' : '');
      }
      if (drawerToggleBtn) {
        drawerToggleBtn.classList.toggle('ab-active', state.mobileAudioDrawerOpen || state.abLoop.enabled);
      }
    }

    function updateABButtonsUI() {
      const aTxt = state.abLoop.pointA !== null ? formatTime(state.abLoop.pointA) : '--:--';
      const bTxt = state.abLoop.pointB !== null ? formatTime(state.abLoop.pointB) : '--:--';
      if (btnSetA) btnSetA.textContent = 'A (' + aTxt + ')';
      if (btnSetB) btnSetB.textContent = 'B (' + bTxt + ')';
      if (btnToggleAB) {
        btnToggleAB.classList.toggle('ab-active', state.abLoop.enabled);
        btnToggleAB.innerHTML = icon('repeat', 'icon-sm') + ' <span>' + (state.abLoop.enabled ? 'Đang lặp' : 'Lặp') + '</span>';
      }
      syncDrawerBadge();
    }

    if (drawerToggleBtn) {
      drawerToggleBtn.addEventListener('click', function () {
        state.mobileAudioDrawerOpen = !state.mobileAudioDrawerOpen;
        const box = container.querySelector('.audio-box');
        if (box) box.classList.toggle('drawer-open', state.mobileAudioDrawerOpen);
        drawerToggleBtn.innerHTML = '<span id="mv-drawer-toggle-txt">'
          + state.audioSpeed + 'x' + (state.abLoop.enabled ? ' • A-B' : '')
          + '</span>'
          + icon(state.mobileAudioDrawerOpen ? 'chevron-down' : 'chevron-up', 'icon-sm');
      });
    }

    let isScrubbing = false;

    if (playBtn) {
      playBtn.addEventListener('click', function () { toggleAudioPlay(); });
    }
    if (rewBtn) {
      rewBtn.addEventListener('click', function () { seekAudioDelta(-5); });
    }
    if (fwdBtn) {
      fwdBtn.addEventListener('click', function () { seekAudioDelta(5); });
    }

    container.querySelectorAll('.mv-speed-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const spd = parseFloat(btn.getAttribute('data-speed')) || 1.0;
        state.audioSpeed = spd;
        if (state.audioEl) {
          state.audioEl.playbackRate = spd;
        }
        container.querySelectorAll('.mv-speed-btn').forEach(function (b) {
          b.classList.toggle('active', b === btn);
        });
        syncDrawerBadge();
      });
    });

    if (rangeEl && audioEl) {
      rangeEl.addEventListener('mousedown', function () { isScrubbing = true; });
      rangeEl.addEventListener('touchstart', function () { isScrubbing = true; }, { passive: true });
      rangeEl.addEventListener('input', function () {
        if (audioEl.duration) {
          const target = (parseFloat(rangeEl.value) / 100) * audioEl.duration;
          updateTimeText(target, audioEl.duration);
        }
      });
      rangeEl.addEventListener('change', function () {
        if (audioEl.duration) {
          audioEl.currentTime = (parseFloat(rangeEl.value) / 100) * audioEl.duration;
        }
        isScrubbing = false;
      });
      rangeEl.addEventListener('mouseup', function () { isScrubbing = false; });
      rangeEl.addEventListener('touchend', function () { isScrubbing = false; });
    }

    if (audioEl) {
      audioEl.addEventListener('play', syncPlayIcon);
      audioEl.addEventListener('pause', syncPlayIcon);
      audioEl.addEventListener('loadedmetadata', function () {
        updateTimeText(audioEl.currentTime || 0, audioEl.duration || 0);
      });
      audioEl.addEventListener('timeupdate', function () {
        if (state.abLoop.enabled && state.abLoop.pointA !== null && state.abLoop.pointB !== null && state.abLoop.pointB > state.abLoop.pointA) {
          if (audioEl.currentTime >= state.abLoop.pointB || audioEl.currentTime < state.abLoop.pointA) {
            audioEl.currentTime = state.abLoop.pointA;
          }
        }
        if (audioEl.duration && !isScrubbing) {
          if (rangeEl) rangeEl.value = String((audioEl.currentTime / audioEl.duration) * 100);
          updateTimeText(audioEl.currentTime, audioEl.duration);
        }
      });
    }

    if (btnSetA && audioEl) {
      btnSetA.addEventListener('click', function () {
        state.abLoop.pointA = audioEl.currentTime || 0;
        if (state.abLoop.pointB !== null && state.abLoop.pointB <= state.abLoop.pointA) {
          state.abLoop.pointB = null;
          state.abLoop.enabled = false;
        }
        updateABButtonsUI();
      });
    }

    if (btnSetB && audioEl) {
      btnSetB.addEventListener('click', function () {
        const t = audioEl.currentTime || 0;
        if (state.abLoop.pointA === null) state.abLoop.pointA = 0;
        if (t > state.abLoop.pointA) {
          state.abLoop.pointB = t;
          state.abLoop.enabled = true;
        } else {
          state.abLoop.pointB = Math.min(audioEl.duration || (state.abLoop.pointA + 5), state.abLoop.pointA + 5);
          state.abLoop.enabled = true;
        }
        updateABButtonsUI();
      });
    }

    if (btnToggleAB) {
      btnToggleAB.addEventListener('click', function () {
        if (state.abLoop.pointA === null || state.abLoop.pointB === null || state.abLoop.pointB <= state.abLoop.pointA) {
          if (audioEl && audioEl.duration) {
            state.abLoop.pointA = audioEl.currentTime || 0;
            state.abLoop.pointB = Math.min(audioEl.duration, state.abLoop.pointA + 10);
            state.abLoop.enabled = state.abLoop.pointB > state.abLoop.pointA;
          } else {
            state.abLoop.enabled = false;
          }
        } else {
          state.abLoop.enabled = !state.abLoop.enabled;
        }
        updateABButtonsUI();
      });
    }

    if (btnClearAB) {
      btnClearAB.addEventListener('click', function () {
        state.abLoop = { pointA: null, pointB: null, enabled: false };
        updateABButtonsUI();
      });
    }

    function onPickAudio(e) {
      if (e.target.files && e.target.files.length > 0) {
        setLocalFile('audio', e.target.files[0]);
      }
    }
    if (fileInput) fileInput.addEventListener('change', onPickAudio);
    if (fileInputOffline) fileInputOffline.addEventListener('change', onPickAudio);
  }

  function toggleAudioPlay() {
    if (!state.audioEl || !state.audioEl.src) return;
    if (state.audioEl.paused) {
      state.audioEl.play().catch(function () {});
    } else {
      state.audioEl.pause();
    }
  }

  function seekAudioDelta(deltaSeconds) {
    if (!state.audioEl || !state.audioEl.src || isNaN(state.audioEl.duration) || state.audioEl.duration <= 0) return;
    const target = Math.max(0, Math.min(state.audioEl.duration, state.audioEl.currentTime + deltaSeconds));
    state.audioEl.currentTime = target;
    if (state.audioContainer) {
      const rangeEl = state.audioContainer.querySelector('#mv-audio-range');
      const timeEl = state.audioContainer.querySelector('#mv-audio-time');
      const timeDesktopEl = state.audioContainer.querySelector('#mv-audio-time-desktop');
      const txt = formatTime(target) + ' / ' + formatTime(state.audioEl.duration);
      if (rangeEl) rangeEl.value = String((target / state.audioEl.duration) * 100);
      if (timeEl) timeEl.textContent = txt;
      if (timeDesktopEl) timeDesktopEl.textContent = txt;
    }
  }

  // ===================== DOCUMENT / PDF / IMAGES VIEWER =====================
  function mountDoc(containerEl, opts) {
    if (!containerEl) return;
    state.docContainer = containerEl;
    state.docOpts = Object.assign({
      lcPdf: null,
      rcPdf: null,
      lcExplPdf: null,
      rcExplPdf: null,
      initialTab: 'lc',
      title: 'Tài liệu đề thi',
      onTabChange: null
    }, opts || {});
    state.activeDocTab = state.docOpts.initialTab || 'lc';
    state.pdfZoom = 1.0;
    renderDocUI();
  }

  function setDocTab(tab) {
    const nextTab = tab || 'lc';
    if (state.activeDocTab === nextTab && state.docContainer && state.docContainer.innerHTML) {
      notifyDocTabChanged();
      return;
    }
    state.activeDocTab = nextTab;
    state.pdfZoom = 1.0;
    notifyDocTabChanged();
    if (state.docContainer && state.docOpts) {
      renderDocUI();
    }
  }

  function getAvailableDocTabs() {
    const opts = state.docOpts || {};
    const tabs = [
      { id: 'lc', label: 'Đề LC', iconName: 'headphones' },
      { id: 'rc', label: 'Đề RC', iconName: 'book-open' }
    ];
    if (opts.lcExplPdf || state.localUrls.explLcPdf) {
      tabs.push({ id: 'explLc', label: 'Giải LC', iconName: 'lightbulb' });
    }
    if (opts.rcExplPdf || state.localUrls.explRcPdf) {
      tabs.push({ id: 'explRc', label: 'Giải RC', iconName: 'sparkles' });
    }
    return tabs;
  }

  function getTabSlotAndUrl(tab) {
    const opts = state.docOpts || {};
    if (tab === 'lc') {
      return {
        slot: 'lcPdf',
        label: 'Đề LC (Part 1-4)',
        url: state.localUrls.lcPdf || resolveUrl(opts.lcPdf),
        isLocal: Boolean(state.localUrls.lcPdf)
      };
    }
    if (tab === 'rc') {
      return {
        slot: 'rcPdf',
        label: 'Đề RC (Part 5-7)',
        url: state.localUrls.rcPdf || resolveUrl(opts.rcPdf),
        isLocal: Boolean(state.localUrls.rcPdf)
      };
    }
    if (tab === 'explLc') {
      return {
        slot: 'explLcPdf',
        label: 'Giải thích LC',
        url: state.localUrls.explLcPdf || resolveUrl(opts.lcExplPdf),
        isLocal: Boolean(state.localUrls.explLcPdf)
      };
    }
    if (tab === 'explRc') {
      return {
        slot: 'explRcPdf',
        label: 'Giải thích RC',
        url: state.localUrls.explRcPdf || resolveUrl(opts.rcExplPdf),
        isLocal: Boolean(state.localUrls.explRcPdf)
      };
    }
    return {
      slot: 'images',
      label: 'Ảnh trang đề',
      url: null,
      isLocal: state.localUrls.images.length > 0
    };
  }

  // Mobile Canvas PDF Renderer (APK-like smooth vertical/horizontal scrolling & zoom!)
  function mountMobileCanvasPdf(canvasHostEl, pdfUrl, fallbackIframeUrl, labelText) {
    destroyActivePdfSession();
    if (!canvasHostEl || !global.pdfjsLib) return false;

    canvasHostEl.innerHTML = ''
      + '<div class="apk-pdf-loading" id="mv-pdf-loading">'
      + '  <div class="apk-spinner"></div>'
      + '  <span>Đang mở ' + esc(labelText) + '...</span>'
      + '</div>'
      + '<div class="apk-pdf-scroll" id="mv-pdf-scroll">'
      + '  <div class="apk-pdf-pages-inner" id="mv-pdf-inner" style="width:' + Math.round(state.pdfZoom * 100) + '%;"></div>'
      + '</div>'
      + '<div class="apk-pdf-zoom-pill" id="mv-pdf-zoom-pill">'
      + '  <span id="mv-pdf-page-indicator">Tr.1/--</span>'
      + '  <button type="button" class="apk-zoom-btn" id="mv-zoom-out" aria-label="Thu nhỏ">&minus;</button>'
      + '  <button type="button" class="apk-zoom-pct" id="mv-zoom-reset">' + Math.round(state.pdfZoom * 100) + '%</button>'
      + '  <button type="button" class="apk-zoom-btn" id="mv-zoom-in" aria-label="Phóng to">+</button>'
      + '</div>';

    const loadingEl = canvasHostEl.querySelector('#mv-pdf-loading');
    const scrollEl = canvasHostEl.querySelector('#mv-pdf-scroll');
    const innerEl = canvasHostEl.querySelector('#mv-pdf-inner');
    const pageIndicator = canvasHostEl.querySelector('#mv-pdf-page-indicator');
    const zoomOutBtn = canvasHostEl.querySelector('#mv-zoom-out');
    const zoomResetBtn = canvasHostEl.querySelector('#mv-zoom-reset');
    const zoomInBtn = canvasHostEl.querySelector('#mv-zoom-in');

    function applyZoom(newZoom) {
      state.pdfZoom = Math.max(1.0, Math.min(2.5, Math.round(newZoom * 100) / 100));
      if (innerEl) innerEl.style.width = Math.round(state.pdfZoom * 100) + '%';
      if (zoomResetBtn) zoomResetBtn.textContent = Math.round(state.pdfZoom * 100) + '%';
    }

    if (zoomOutBtn) zoomOutBtn.addEventListener('click', function () { applyZoom(state.pdfZoom - 0.25); });
    if (zoomResetBtn) zoomResetBtn.addEventListener('click', function () { applyZoom(1.0); });
    if (zoomInBtn) zoomInBtn.addEventListener('click', function () { applyZoom(state.pdfZoom + 0.25); });

    let cancelled = false;
    const loadingTask = global.pdfjsLib.getDocument({ url: pdfUrl });
    state.activePdfTask = loadingTask;

    loadingTask.promise.then(function (pdfDoc) {
      if (cancelled || state.activePdfTask !== loadingTask) {
        try { pdfDoc.destroy(); } catch (e) {}
        return;
      }
      state.activePdfDoc = pdfDoc;
      state.pdfTotalPages = pdfDoc.numPages;
      state.pdfCurrentPage = 1;
      if (loadingEl) loadingEl.style.display = 'none';
      if (pageIndicator) pageIndicator.textContent = 'Tr.1/' + pdfDoc.numPages;

      const renderedSet = new Set();

      for (let p = 1; p <= pdfDoc.numPages; p++) {
        const slotDiv = document.createElement('div');
        slotDiv.className = 'apk-pdf-page-slot';
        slotDiv.setAttribute('data-page-num', String(p));
        slotDiv.innerHTML = '<span class="apk-page-placeholder">Trang ' + p + '</span>';
        innerEl.appendChild(slotDiv);
      }

      function renderSinglePage(pageNum, slotEl) {
        if (renderedSet.has(pageNum) || !state.activePdfDoc) return;
        renderedSet.add(pageNum);
        state.activePdfDoc.getPage(pageNum).then(function (page) {
          if (!state.activePdfDoc) return;
          const baseVp = page.getViewport({ scale: 1.0 });
          const targetWidth = 1050; // Crisp 1050px bitmap just like APK PdfHelper (1100px) & safe for iOS RAM
          const scale = targetWidth / Math.max(1, baseVp.width);
          const vp = page.getViewport({ scale: scale });

          const canvas = document.createElement('canvas');
          canvas.className = 'apk-pdf-canvas';
          canvas.width = Math.floor(vp.width);
          canvas.height = Math.floor(vp.height);

          const ctx = canvas.getContext('2d', { alpha: false });
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          slotEl.innerHTML = '';
          slotEl.style.minHeight = '0';
          slotEl.appendChild(canvas);

          page.render({ canvasContext: ctx, viewport: vp }).promise.catch(function () {});
        }).catch(function () {});
      }

      if ('IntersectionObserver' in global) {
        const obs = new IntersectionObserver(function (entries) {
          entries.forEach(function (entry) {
            if (entry.isIntersecting) {
              const pNum = parseInt(entry.target.getAttribute('data-page-num'), 10);
              if (pNum) renderSinglePage(pNum, entry.target);
            }
          });
        }, {
          root: scrollEl,
          rootMargin: '700px 0px'
        });
        state.activePdfObserver = obs;
        innerEl.querySelectorAll('.apk-pdf-page-slot').forEach(function (el) { obs.observe(el); });
      } else {
        innerEl.querySelectorAll('.apk-pdf-page-slot').forEach(function (el) {
          const pNum = parseInt(el.getAttribute('data-page-num'), 10);
          if (pNum <= 5) renderSinglePage(pNum, el);
        });
      }

      if (scrollEl) {
        scrollEl.addEventListener('scroll', function () {
          const slots = innerEl.children;
          const scrollMid = scrollEl.scrollTop + scrollEl.clientHeight * 0.35;
          for (let i = 0; i < slots.length; i++) {
            const el = slots[i];
            if (el.offsetTop + el.offsetHeight >= scrollMid) {
              state.pdfCurrentPage = i + 1;
              if (pageIndicator) pageIndicator.textContent = 'Tr.' + (i + 1) + '/' + pdfDoc.numPages;
              break;
            }
          }
        }, { passive: true });
      }
    }).catch(function () {
      // Fallback sang iframe + nút mở PDF ngoài nếu server media ngoài chặn CORS
      if (cancelled || !canvasHostEl) return;
      canvasHostEl.innerHTML = '<iframe class="doc-iframe" id="mv-doc-iframe" title="' + esc(labelText) + '" src="' + esc(fallbackIframeUrl) + '"></iframe>';
    });

    return true;
  }

  function renderDocUI() {
    destroyActivePdfSession();
    const container = state.docContainer;
    if (!container || !state.docOpts) return;

    const tabs = getAvailableDocTabs().concat([
      { id: 'images', label: 'Ảnh đề (' + state.localUrls.images.length + ')', iconName: 'image' }
    ]);

    const info = getTabSlotAndUrl(state.activeDocTab);
    const isImagesTab = state.activeDocTab === 'images';
    const hasPdfUrl = !isImagesTab && Boolean(info.url);
    const useMobileCanvas = isMobileViewport() && Boolean(global.pdfjsLib) && hasPdfUrl;

    let bodyHtml = '';
    if (isImagesTab) {
      if (state.localUrls.images.length > 0) {
        bodyHtml = '<div class="doc-images-list">'
          + state.localUrls.images.map(function (imgUrl, idx) {
            return '<img class="doc-image-item" src="' + esc(imgUrl) + '" alt="Trang đề ' + (idx + 1) + '"/>';
          }).join('')
          + '</div>';
      } else {
        bodyHtml = ''
          + '<div class="local-picker-panel">'
          +   icon('image', 'icon-xl')
          + '  <h4 style="margin:0;font-size:15px;font-weight:800;">Xem đề bằng ảnh từ máy</h4>'
          + '  <label class="btn btn-primary btn-sm" style="cursor:pointer;">'
          +      icon('upload', 'icon-sm')
          + '    <span>Chọn nhiều ảnh đề</span>'
          + '    <input type="file" id="mv-panel-images-input" accept="image/*" multiple class="sr-only"/>'
          + '  </label>'
          + '</div>';
      }
    } else if (hasPdfUrl) {
      const iframeUrl = info.isLocal ? info.url : (info.url + '#toolbar=1&navpanes=0&scrollbar=1');
      if (useMobileCanvas) {
        bodyHtml = '<div class="apk-pdf-host" id="mv-mobile-pdf-host"></div>';
      } else {
        bodyHtml = '<iframe class="doc-iframe" id="mv-doc-iframe" title="' + esc(info.label) + '" src="' + esc(iframeUrl) + '"></iframe>';
      }
    } else {
      bodyHtml = ''
        + '<div class="local-picker-panel">'
        +   icon('file', 'icon-lg')
        + '  <h4 style="margin:0;font-size:14px;font-weight:800;">Chưa có sẵn file ' + esc(info.label) + '</h4>'
        + '  <div class="flex flex-wrap gap-2" style="justify-content:center;">'
        + '    <label class="btn btn-primary btn-sm" style="cursor:pointer;">'
        +        icon('file', 'icon-sm')
        + '      <span>Chọn PDF từ máy</span>'
        + '      <input type="file" id="mv-panel-pdf-input" accept="application/pdf,.pdf" class="sr-only"/>'
        + '    </label>'
        + '    <label class="btn btn-outline btn-sm" style="cursor:pointer;">'
        +        icon('image', 'icon-sm')
        + '      <span>Chọn ảnh đề</span>'
        + '      <input type="file" id="mv-panel-images-input" accept="image/*" multiple class="sr-only"/>'
        + '    </label>'
        + '  </div>'
        + '</div>';
    }

    container.innerHTML = ''
      // Desktop Doc Toolbar (hidden on compact mobile where tabs live in the unified APK subbar!)
      + '<div class="doc-toolbar">'
      + '  <div class="doc-tabs">'
      + tabs.map(function (t) {
        const active = state.activeDocTab === t.id;
        return '<button type="button" class="doc-tab-btn' + (active ? ' active' : '') + '" data-doc-tab="' + t.id + '">'
          + icon(t.iconName, 'icon-sm')
          + '<span>' + esc(t.label) + '</span>'
          + '</button>';
      }).join('')
      + '  </div>'
      + '  <div class="flex items-center gap-2">'
      + (hasPdfUrl
        ? '<a href="' + esc(info.url) + '" target="_blank" rel="noopener" class="btn btn-sm btn-outline" data-testid="open-pdf-external">'
          + icon('external', 'icon-sm')
          + '<span>Mở PDF bằng trình đọc của máy</span>'
          + '</a>'
        : '')
      + '  </div>'
      + '</div>'
      + '<div class="doc-body">'
      +   bodyHtml
      // Floating mini pick-local-file icon on mobile bottom-left so it takes 0 layout space!
      + '  <label class="apk-pdf-local-fab mobile-only-inline-flex" title="Chọn PDF cục bộ từ máy">'
      +      icon('folder', 'icon-sm')
      + '    <input type="file" id="mv-mobile-fab-pdf" accept="application/pdf,.pdf" class="sr-only"/>'
      + '  </label>'
      + '</div>'
      // Desktop local-file-bar (hidden on mobile via CSS!)
      + '<div class="local-file-bar desktop-only-flex">'
      + (!isImagesTab
        ? '<label class="file-label-btn">'
          + icon('folder', 'icon-sm')
          + '<span>Chọn PDF cục bộ (' + esc(info.label) + ')</span>'
          + '<input type="file" id="mv-bar-pdf-input" accept="application/pdf,.pdf" class="sr-only"/>'
          + '</label>'
        : '')
      + '  <label class="file-label-btn">'
      +      icon('image', 'icon-sm')
      + '    <span>Chọn ảnh trang đề</span>'
      + '    <input type="file" id="mv-bar-images-input" accept="image/*" multiple class="sr-only"/>'
      + '  </label>'
      + '  <span class="text-xs text-muted">File chọn từ máy chỉ dùng trong phiên hiện tại (không tải lên mạng).</span>'
      + '</div>';

    if (useMobileCanvas) {
      const hostEl = container.querySelector('#mv-mobile-pdf-host');
      const fallbackUrl = info.isLocal ? info.url : (info.url + '#toolbar=1&navpanes=0&scrollbar=1');
      mountMobileCanvasPdf(hostEl, info.url, fallbackUrl, info.label);
    }

    container.querySelectorAll('[data-doc-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setDocTab(btn.getAttribute('data-doc-tab'));
      });
    });

    const barPdfInput = container.querySelector('#mv-bar-pdf-input');
    const panelPdfInput = container.querySelector('#mv-panel-pdf-input');
    const mobileFabPdf = container.querySelector('#mv-mobile-fab-pdf');
    const barImgInput = container.querySelector('#mv-bar-images-input');
    const panelImgInput = container.querySelector('#mv-panel-images-input');

    function handlePdfPick(e) {
      if (e.target.files && e.target.files.length > 0) {
        setLocalFile(info.slot === 'images' ? 'lcPdf' : info.slot, e.target.files[0]);
      }
    }

    function handleImagesPick(e) {
      if (e.target.files && e.target.files.length > 0) {
        setLocalFile('images', e.target.files);
      }
    }

    if (barPdfInput) barPdfInput.addEventListener('change', handlePdfPick);
    if (panelPdfInput) panelPdfInput.addEventListener('change', handlePdfPick);
    if (mobileFabPdf) mobileFabPdf.addEventListener('change', handlePdfPick);
    if (barImgInput) barImgInput.addEventListener('change', handleImagesPick);
    if (panelImgInput) panelImgInput.addEventListener('change', handleImagesPick);
  }

  function updateOptions(newOpts) {
    if (!newOpts) return;

    if (state.audioContainer && newOpts.audioPath !== undefined) {
      const prevAudioPath = state.audioOpts ? state.audioOpts.audioPath : undefined;
      const prevAudioTitle = state.audioOpts ? state.audioOpts.title : undefined;
      const nextAudioTitle = newOpts.title || 'Audio Listening';
      if (prevAudioPath !== newOpts.audioPath || prevAudioTitle !== nextAudioTitle) {
        state.audioOpts = Object.assign({}, state.audioOpts || {}, {
          audioPath: newOpts.audioPath,
          title: nextAudioTitle
        });
        renderAudioUI();
      }
    }

    if (state.docContainer) {
      const prevDoc = state.docOpts || {};
      const docChanged = prevDoc.lcPdf !== newOpts.lcPdf
        || prevDoc.rcPdf !== newOpts.rcPdf
        || prevDoc.lcExplPdf !== newOpts.lcExplPdf
        || prevDoc.rcExplPdf !== newOpts.rcExplPdf
        || prevDoc.title !== newOpts.title;
      const nextTab = newOpts.initialTab || state.activeDocTab;

      if (docChanged) {
        state.docOpts = Object.assign({}, prevDoc, newOpts);
        state.activeDocTab = nextTab;
        notifyDocTabChanged();
        renderDocUI();
      } else if (nextTab && nextTab !== state.activeDocTab) {
        setDocTab(nextTab);
      }
    }
  }

  global.MediaViewer = {
    mountAudio: mountAudio,
    mountDoc: mountDoc,
    setLocalFile: setLocalFile,
    setDocTab: setDocTab,
    getActiveDocTab: function () { return state.activeDocTab; },
    getAvailableDocTabs: getAvailableDocTabs,
    toggleAudioPlay: toggleAudioPlay,
    seekAudioDelta: seekAudioDelta,
    updateOptions: updateOptions,
    cleanup: cleanup
  };
})(typeof window !== 'undefined' ? window : globalThis);
