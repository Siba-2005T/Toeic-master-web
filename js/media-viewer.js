/**
 * Trình phát Audio & Trình xem Tài liệu PDF/Ảnh (window.MediaViewer)
 * - Hỗ trợ tốc độ 0.75x - 1.5x, tua -5s/+5s, Lặp đoạn A-B
 * - Hỗ trợ chọn file Audio, PDF, và nhiều Ảnh chụp đề từ bộ nhớ máy (ObjectURL)
 * - Quản lý vòng đời URL.revokeObjectURL để tránh rò rỉ bộ nhớ trên iOS/Android
 * - Không gán /media/... vào src khi resolveMediaUrl trả về null (file:// offline)
 */
(function (global) {
  'use strict';

  const SPEED_OPTIONS = [0.75, 0.85, 1.0, 1.2, 1.5];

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
    abLoop: {
      pointA: null,
      pointB: null,
      enabled: false
    },
    docContainer: null,
    docOpts: null,
    activeDocTab: 'lc' // 'lc' | 'rc' | 'explLc' | 'explRc' | 'images'
  };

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
      if (tabMap[slot]) state.activeDocTab = tabMap[slot];
      renderDocUI();
    }

    return objUrl;
  }

  function cleanup() {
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
      + '<div class="audio-box" data-testid="audio-player-box">'
      + '  <div class="audio-top-row">'
      + '    <div class="audio-title">'
      +        icon('headphones', 'icon-sm')
      + '      <span>' + esc(title) + (isLocal ? ' • ' + esc(state.localNames.audio) : '') + '</span>'
      + '    </div>'
      + '    <span class="audio-time" id="mv-audio-time">00:00 / 00:00</span>'
      + '  </div>'
      + (hasSource
        ? '  <input type="range" id="mv-audio-range" class="audio-range" min="0" max="100" value="0" step="0.1" aria-label="Tiến độ audio"/>'
        : '  <div class="banner-warn" style="padding:10px 12px;font-size:12.5px;">'
          + icon('info', 'icon-sm')
          + '<span>Đang chạy ngoại tuyến: hãy chọn file Audio MP3 từ máy để nghe và luyện tập.</span>'
          + '</div>'
      )
      + '  <div class="audio-controls-row">'
      + '    <div class="audio-transport">'
      + '      <button type="button" class="mini-pill-btn" id="mv-audio-rew" title="Tua lùi 5 giây" aria-label="Tua lùi 5 giây"' + (hasSource ? '' : ' disabled') + '>' + icon('replay', 'icon-sm') + '</button>'
      + '      <button type="button" class="audio-play-btn" id="mv-audio-play" data-testid="audio-play-btn" title="Phát hoặc Tạm dừng" aria-label="Phát hoặc Tạm dừng"' + (hasSource ? '' : ' disabled') + '>' + icon('play', 'icon') + '</button>'
      + '      <button type="button" class="mini-pill-btn" id="mv-audio-fwd" title="Tua tới 5 giây" aria-label="Tua tới 5 giây"' + (hasSource ? '' : ' disabled') + '>' + icon('forward', 'icon-sm') + '</button>'
      + '      <label class="mini-pill-btn" style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;" title="Chọn file Audio MP3 từ thiết bị">'
      +          icon('folder', 'icon-sm')
      + '        <span>Chọn MP3</span>'
      + '        <input type="file" id="mv-audio-file-input" accept="audio/*" class="sr-only"/>'
      + '      </label>'
      + '    </div>'
      + '    <div class="audio-speed-group" aria-label="Tốc độ phát">'
      + SPEED_OPTIONS.map(function (spd) {
        const active = Math.abs(state.audioSpeed - spd) < 0.01;
        return '<button type="button" class="mini-pill-btn mv-speed-btn' + (active ? ' active' : '') + '" data-speed="' + spd + '">' + spd + 'x</button>';
      }).join('')
      + '    </div>'
      + '  </div>'
      + '  <div class="audio-ab-group">'
      + '    <span class="text-xs text-muted font-bold" style="margin-right:4px;">Lặp A-B:</span>'
      + '    <button type="button" class="mini-pill-btn" id="mv-ab-set-a"' + (hasSource ? '' : ' disabled') + '>Đặt A (' + aLabel + ')</button>'
      + '    <button type="button" class="mini-pill-btn" id="mv-ab-set-b"' + (hasSource ? '' : ' disabled') + '>Đặt B (' + bLabel + ')</button>'
      + '    <button type="button" class="mini-pill-btn' + (state.abLoop.enabled ? ' ab-active' : '') + '" id="mv-ab-toggle"' + (hasSource ? '' : ' disabled') + '>'
      +        icon('repeat', 'icon-sm') + ' <span>' + (state.abLoop.enabled ? 'Đang lặp' : 'Bật lặp') + '</span>'
      + '    </button>'
      + '    <button type="button" class="mini-pill-btn" id="mv-ab-clear"' + (hasSource ? '' : ' disabled') + '>Xóa A-B</button>'
      + '  </div>'
      + (isLocal
        ? '<div class="text-xs text-muted">File chọn từ máy được phát trực tiếp trong phiên hiện tại (không tải lên mạng) và cần chọn lại nếu tải lại trang.</div>'
        : '')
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
    const fileInput = container.querySelector('#mv-audio-file-input');

    const btnSetA = container.querySelector('#mv-ab-set-a');
    const btnSetB = container.querySelector('#mv-ab-set-b');
    const btnToggleAB = container.querySelector('#mv-ab-toggle');
    const btnClearAB = container.querySelector('#mv-ab-clear');

    function syncPlayIcon() {
      if (!playBtn || !audioEl) return;
      playBtn.innerHTML = audioEl.paused ? icon('play', 'icon') : icon('pause', 'icon');
    }

    function updateTimeText(cur, dur) {
      if (timeEl) {
        timeEl.textContent = formatTime(cur) + ' / ' + formatTime(dur);
      }
    }

    function updateABButtonsUI() {
      const aTxt = state.abLoop.pointA !== null ? formatTime(state.abLoop.pointA) : '--:--';
      const bTxt = state.abLoop.pointB !== null ? formatTime(state.abLoop.pointB) : '--:--';
      if (btnSetA) btnSetA.textContent = 'Đặt A (' + aTxt + ')';
      if (btnSetB) btnSetB.textContent = 'Đặt B (' + bTxt + ')';
      if (btnToggleAB) {
        btnToggleAB.classList.toggle('ab-active', state.abLoop.enabled);
        btnToggleAB.innerHTML = icon('repeat', 'icon-sm') + ' <span>' + (state.abLoop.enabled ? 'Đang lặp' : 'Bật lặp') + '</span>';
      }
    }

    let isScrubbing = false;

    if (playBtn) {
      playBtn.addEventListener('click', function () {
        toggleAudioPlay();
      });
    }

    if (rewBtn) {
      rewBtn.addEventListener('click', function () {
        seekAudioDelta(-5);
      });
    }

    if (fwdBtn) {
      fwdBtn.addEventListener('click', function () {
        seekAudioDelta(5);
      });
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
        if (state.abLoop.pointA === null) {
          state.abLoop.pointA = 0;
        }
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

    if (fileInput) {
      fileInput.addEventListener('change', function (e) {
        if (e.target.files && e.target.files.length > 0) {
          setLocalFile('audio', e.target.files[0]);
        }
      });
    }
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
      if (rangeEl) rangeEl.value = String((target / state.audioEl.duration) * 100);
      if (timeEl) timeEl.textContent = formatTime(target) + ' / ' + formatTime(state.audioEl.duration);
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
      title: 'Tài liệu đề thi'
    }, opts || {});
    state.activeDocTab = state.docOpts.initialTab || 'lc';
    renderDocUI();
  }

  function setDocTab(tab) {
    state.activeDocTab = tab || 'lc';
    if (state.docContainer && state.docOpts) {
      renderDocUI();
    }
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

  function renderDocUI() {
    const container = state.docContainer;
    if (!container || !state.docOpts) return;

    const opts = state.docOpts;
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
    tabs.push({ id: 'images', label: 'Ảnh đề (' + state.localUrls.images.length + ')', iconName: 'image' });

    const info = getTabSlotAndUrl(state.activeDocTab);
    const isImagesTab = state.activeDocTab === 'images';
    const hasPdfUrl = !isImagesTab && Boolean(info.url);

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
          + '  <h4 style="margin:0;font-size:16px;font-weight:800;">Xem đề thi bằng bộ ảnh từ máy</h4>'
          + '  <p class="text-sm text-muted" style="margin:0;">Hữu ích trên điện thoại Android/iOS: chọn nhiều ảnh chụp trang đề để cuộn dọc mượt và phóng to rõ nét.</p>'
          + '  <label class="btn btn-primary" style="cursor:pointer;">'
          +      icon('upload', 'icon-sm')
          + '    <span>Chọn nhiều ảnh đề</span>'
          + '    <input type="file" id="mv-panel-images-input" accept="image/*" multiple class="sr-only"/>'
          + '  </label>'
          + '  <p class="text-xs text-muted" style="margin:0;">File chọn từ máy được phát trực tiếp trong phiên hiện tại (không tải lên mạng) và cần chọn lại nếu tải lại trang.</p>'
          + '</div>';
      }
    } else if (hasPdfUrl) {
      const iframeUrl = info.isLocal ? info.url : (info.url + '#toolbar=1&navpanes=0&scrollbar=1');
      bodyHtml = '<iframe class="doc-iframe" id="mv-doc-iframe" title="' + esc(info.label) + '" src="' + esc(iframeUrl) + '"></iframe>';
    } else {
      bodyHtml = ''
        + '<div class="local-picker-panel">'
        +   icon('file', 'icon-xl')
        + '  <h4 style="margin:0;font-size:16px;font-weight:800;">Chưa có đường dẫn máy chủ cho ' + esc(info.label) + '</h4>'
        + '  <p class="text-sm text-muted" style="margin:0;">Khi mở file HTML độc lập ngoại tuyến trên điện thoại/máy tính, bạn có thể chọn trực tiếp file PDF hoặc ảnh chụp trang đề từ máy, hoặc sử dụng bảng đáp án & chấm điểm ngay bên cạnh.</p>'
        + '  <div class="flex flex-wrap gap-2" style="justify-content:center;">'
        + '    <label class="btn btn-primary" style="cursor:pointer;">'
        +        icon('file', 'icon-sm')
        + '      <span>Chọn PDF (' + esc(info.label) + ')</span>'
        + '      <input type="file" id="mv-panel-pdf-input" accept="application/pdf,.pdf" class="sr-only"/>'
        + '    </label>'
        + '    <label class="btn btn-outline" style="cursor:pointer;">'
        +        icon('image', 'icon-sm')
        + '      <span>Hoặc chọn nhiều ảnh đề</span>'
        + '      <input type="file" id="mv-panel-images-input" accept="image/*" multiple class="sr-only"/>'
        + '    </label>'
        + '  </div>'
        + '  <p class="text-xs text-muted" style="margin:0;">File chọn từ máy được phát trực tiếp trong phiên hiện tại (không tải lên mạng) và cần chọn lại nếu tải lại trang.</p>'
        + '</div>';
    }

    container.innerHTML = ''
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
      + '<div class="doc-body">' + bodyHtml + '</div>'
      + '<div class="local-file-bar">'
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

    container.querySelectorAll('[data-doc-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setDocTab(btn.getAttribute('data-doc-tab'));
      });
    });

    const barPdfInput = container.querySelector('#mv-bar-pdf-input');
    const panelPdfInput = container.querySelector('#mv-panel-pdf-input');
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
    toggleAudioPlay: toggleAudioPlay,
    seekAudioDelta: seekAudioDelta,
    updateOptions: updateOptions,
    cleanup: cleanup
  };
})(typeof window !== 'undefined' ? window : globalThis);