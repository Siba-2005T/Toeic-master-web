/**
 * Ứng dụng TOEIC Master SPA hợp nhất (window.SpaApp)
 * Hỗ trợ đầy đủ cả Multi-page HTTP (web_app/*.html) lẫn Standalone 1-file (file:// / content://)
 * Zero CDN, chống XSS tuyệt đối qua ToeicStorage.escapeHTML, hỗ trợ Desktop & Mobile Android/iOS
 */
(function (global) {
  'use strict';

  const appState = {
    rootEl: null,
    isStandalone: false,
    currentView: 'dashboard',
    params: {},
    standaloneDownloadAvailable: false,
    standaloneProbeDone: false,
    fullApkAvailable: true,
    fullApkUrl: 'https://github.com/Siba-2005T/Toeic-master-web/releases/download/v2.1.0/ToeicMaster_Full_20_De.apk',
    deferredInstallPrompt: null,

    // Dashboard state
    dashFilter: 'all',
    dashSearch: '',

    // Notebook state
    nbTestFilter: 'all',
    nbPartFilter: 'all',
    nbStatusFilter: 'all',
    nbSearch: '',

    // Flashcards state
    fcTab: 'review', // 'review' | 'list'
    fcPartFilter: 'all',
    fcDueOnly: false,
    fcSearch: '',
    fcReviewAllMode: false,
    fcFlipped: false,
    fcSessionDone: 0,

    // Exam state
    exam: null,
    // Review state
    review: null
  };

  let examTimerHandle = null;
  let globalKeydownAttached = false;
  let expectedProgrammaticHash = null;

  // ===================== HELPERS =====================
  function getSafeHistory() {
    const raw = global.ToeicStorage.getHistory();
    return Array.isArray(raw) ? raw.filter(function (h) { return h && typeof h === 'object'; }) : [];
  }

  function getSafeFlashcards() {
    const raw = global.ToeicStorage.getFlashcards();
    return Array.isArray(raw) ? raw.filter(function (c) { return c && typeof c === 'object'; }) : [];
  }

  function getSafeMistakesMap() {
    const raw = global.ToeicStorage.getMistakes();
    const out = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      Object.keys(raw).forEach(function (k) {
        const m = raw[k];
        if (m && typeof m === 'object' && m.testId && m.qNum) {
          out[k] = m;
        }
      });
    }
    return out;
  }

  function getSafeNotesMap() {
    const raw = global.ToeicStorage.getNotes();
    const out = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      Object.keys(raw).forEach(function (k) {
        const n = raw[k];
        if (n && typeof n === 'object' && n.testId && n.qNum) {
          out[k] = n;
        }
      });
    }
    return out;
  }
  function esc(str) {
    return global.ToeicStorage.escapeHTML(str);
  }

  function icon(name, cls) {
    return global.Icons ? global.Icons.svg(name, cls || 'icon') : '';
  }

  function getPartsDict() {
    return global.TOEIC_PARTS || (global.ToeicScore && global.ToeicScore.TOEIC_PARTS) || {};
  }

  function getPartInfo(qNum) {
    if (global.getPartByQuestion) return global.getPartByQuestion(qNum);
    if (global.ToeicScore && global.ToeicScore.getPartByQuestion) return global.ToeicScore.getPartByQuestion(qNum);
    return null;
  }

  function applyThemeAndFont() {
    const settings = global.ToeicStorage.getSettings();
    const html = document.documentElement;
    html.setAttribute('data-theme', settings.theme === 'dark' ? 'dark' : 'light');
    html.setAttribute('data-font-size', settings.fontSize || 'md');
    if (settings.mediaBaseUrl && !isLocalHostOrFile()) {
      global.MEDIA_BASE_URL = settings.mediaBaseUrl;
    }
  }

  function isLocalHostOrFile() {
    try {
      const proto = global.location.protocol;
      const host = global.location.hostname;
      return proto === 'file:' || proto === 'content:' || host === 'localhost' || host === '127.0.0.1';
    } catch (e) {
      return false;
    }
  }

  function isHttpProtocol() {
    try {
      const proto = global.location.protocol;
      return proto === 'http:' || proto === 'https:';
    } catch (e) {
      return false;
    }
  }

  function formatDurationMMSS(sec) {
    const total = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function formatDateVN(isoOrMs) {
    if (!isoOrMs) return '--';
    try {
      const d = new Date(isoOrMs);
      if (isNaN(d.getTime())) return '--';
      return d.toLocaleString('vi-VN', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });
    } catch (e) {
      return '--';
    }
  }

  function ensureToastContainer() {
    let el = document.getElementById('spa-toast-container');
    if (!el) {
      el = document.createElement('div');
      el.id = 'spa-toast-container';
      el.className = 'toast-container';
      document.body.appendChild(el);
    }
    return el;
  }

  function showToast(message, type) {
    const container = ensureToastContainer();
    const t = document.createElement('div');
    const kind = type || 'info';
    t.className = 'toast ' + kind;
    const iconName = kind === 'success' ? 'check-circle' : (kind === 'error' ? 'close-circle' : (kind === 'warn' ? 'alert' : 'info'));
    t.innerHTML = icon(iconName, 'icon') + '<span>' + esc(message) + '</span>';
    container.appendChild(t);
    setTimeout(function () {
      if (t.parentNode) t.parentNode.removeChild(t);
    }, 3400);
  }

  function closeAllModals() {
    const existing = document.getElementById('spa-modal-backdrop');
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
  }

  function openModal(opts) {
    closeAllModals();
    const backdrop = document.createElement('div');
    backdrop.id = 'spa-modal-backdrop';
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');

    const card = document.createElement('div');
    card.className = 'modal-card' + (opts.wide ? ' wide' : '');
    card.innerHTML = ''
      + '<div class="modal-head">'
      + '  <h3 style="margin:0;font-size:16px;font-weight:800;">' + esc(opts.title || '') + '</h3>'
      + '  <button type="button" class="icon-btn" id="spa-modal-close" aria-label="Đóng">' + icon('close', 'icon') + '</button>'
      + '</div>'
      + '<div class="modal-body" id="spa-modal-body">' + (opts.bodyHtml || '') + '</div>'
      + (opts.footerHtml ? '<div class="modal-foot" id="spa-modal-foot">' + opts.footerHtml + '</div>' : '');

    backdrop.appendChild(card);
    document.body.appendChild(backdrop);

    const closeBtn = card.querySelector('#spa-modal-close');
    if (closeBtn) closeBtn.addEventListener('click', closeAllModals);
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop && opts.closeOnBackdrop !== false) {
        closeAllModals();
      }
    });

    if (typeof opts.onMount === 'function') {
      opts.onMount(card, closeAllModals);
    }
    return card;
  }

  function confirmModal(opts) {
    openModal({
      title: opts.title || 'Xác nhận',
      bodyHtml: '<p style="margin:0;font-size:14px;line-height:1.6;">' + esc(opts.message || '') + '</p>',
      footerHtml: ''
        + '<button type="button" class="btn btn-secondary" id="spa-confirm-cancel">' + esc(opts.cancelText || 'Hủy') + '</button>'
        + '<button type="button" class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" id="spa-confirm-ok" data-testid="' + esc(opts.okTestId || 'modal-confirm-ok') + '">' + esc(opts.okText || 'Đồng ý') + '</button>',
      onMount: function (card, close) {
        card.querySelector('#spa-confirm-cancel').addEventListener('click', close);
        card.querySelector('#spa-confirm-ok').addEventListener('click', function () {
          close();
          if (typeof opts.onConfirm === 'function') opts.onConfirm();
        });
      }
    });
  }

  // ===================== ROUTING =====================
  function parseQueryString(qs) {
    const out = {};
    if (!qs) return out;
    const clean = qs.charAt(0) === '?' ? qs.slice(1) : qs;
    if (!clean) return out;
    const pairs = clean.split('&');
    for (let i = 0; i < pairs.length; i++) {
      const idx = pairs[i].indexOf('=');
      if (idx === -1) {
        const k = decodeURIComponent(pairs[i] || '').trim();
        if (k) out[k] = '';
      } else {
        const k = decodeURIComponent(pairs[i].slice(0, idx) || '').trim();
        const v = decodeURIComponent(pairs[i].slice(idx + 1) || '');
        if (k) out[k] = v;
      }
    }
    return out;
  }

  function parseRouteFromLocation(initialView) {
    const hash = (global.location && global.location.hash) || '';
    if (hash && hash.length > 1) {
      const raw = hash.slice(1);
      const qIdx = raw.indexOf('?');
      const viewName = (qIdx >= 0 ? raw.slice(0, qIdx) : raw).trim().toLowerCase();
      const params = qIdx >= 0 ? parseQueryString(raw.slice(qIdx + 1)) : {};
      const validViews = ['dashboard', 'exam', 'result', 'review', 'notebook', 'flashcards', 'analytics', 'settings'];
      if (validViews.indexOf(viewName) !== -1) {
        return { view: viewName, params: params };
      }
    }
    const searchParams = parseQueryString((global.location && global.location.search) || '');
    return {
      view: initialView || 'dashboard',
      params: searchParams
    };
  }

  function buildHash(view, params) {
    const p = params || {};
    const keys = Object.keys(p).filter(function (k) {
      return p[k] !== undefined && p[k] !== null && p[k] !== '';
    });
    if (keys.length === 0) return '#' + view;
    const qs = keys.map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(String(p[k]));
    }).join('&');
    return '#' + view + '?' + qs;
  }

  function clearExamRuntime() {
    if (examTimerHandle) {
      clearInterval(examTimerHandle);
      examTimerHandle = null;
    }
    if (global.MediaViewer && typeof global.MediaViewer.cleanup === 'function') {
      global.MediaViewer.cleanup();
    }
  }

  function navigate(view, params, skipHashUpdate) {
    const targetView = view || 'dashboard';
    const targetParams = params || {};

    if (appState.currentView === 'exam' || appState.currentView === 'review') {
      clearExamRuntime();
    }

    appState.currentView = targetView;
    appState.params = targetParams;
    closeAllModals();

    if (!skipHashUpdate) {
      const nextHash = buildHash(targetView, targetParams);
      if (global.location.hash !== nextHash) {
        expectedProgrammaticHash = nextHash;
        global.location.hash = nextHash;
      }
    }

    renderCurrentView();
    try { global.scrollTo(0, 0); } catch (e) {}
  }

  function probeStandaloneDownload() {
    if (appState.standaloneProbeDone) return;
    appState.standaloneProbeDone = true;
    if (!isHttpProtocol()) {
      appState.standaloneDownloadAvailable = false;
      return;
    }
    fetch('/toeic_standalone.html', { method: 'HEAD' })
      .then(function (res) {
        appState.standaloneDownloadAvailable = Boolean(res && res.ok);
        if (appState.currentView === 'dashboard') {
          const slot = document.getElementById('standalone-download-slot');
          if (slot) slot.innerHTML = renderStandaloneDownloadButton();
        }
      })
      .catch(function () {
        appState.standaloneDownloadAvailable = false;
      });

    fetch('/api/config')
      .then(function (res) { return res && res.ok ? res.json() : null; })
      .then(function (cfg) {
        if (cfg && typeof cfg === 'object') {
          if (typeof cfg.hasFullApk === 'boolean') {
            appState.fullApkAvailable = cfg.hasFullApk;
          }
          if (typeof cfg.fullApkUrl === 'string' && cfg.fullApkUrl.trim()) {
            appState.fullApkUrl = cfg.fullApkUrl.trim();
          }
          if (appState.currentView === 'dashboard') {
            const slot = document.getElementById('standalone-download-slot');
            if (slot) slot.innerHTML = renderStandaloneDownloadButton();
          }
        }
      })
      .catch(function () {});
  }

  function openInstallAppModal() {
    const hasNativePrompt = Boolean(appState.deferredInstallPrompt);
    const apkHref = esc(appState.fullApkUrl || 'https://github.com/Siba-2005T/Toeic-master-web/releases/download/v2.1.0/ToeicMaster_Full_20_De.apk');
    const bodyHtml = ''
      + '<div style="display:flex;flex-direction:column;gap:14px;">'
      + '  <div class="card" style="padding:14px;border:1.5px solid var(--primary);">'
      + '    <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">'
      +        icon('smartphone', 'icon')
      + '      <strong style="font-size:15px;">1. Điện thoại Android — Bản .APK Đầy Đủ 20 Đề (Có sẵn PDF &amp; MP3)</strong>'
      + '    </div>'
      + '    <p class="text-xs text-muted" style="margin:0 0 10px;line-height:1.55;">Bản cài đặt <strong>TOEIC Master v2.1 Full Offline (~552 MB)</strong> đã tích hợp sẵn <strong>100% Đề Reading, Đề Listening, Lời giải chi tiết và Audio MP3 của cả 20 đề ETS 2024 &amp; ETS 2025</strong> bên trong ứng dụng. Tải về cài đặt là vào thi ngay, không cần tải thêm bất kỳ tệp nào và không cần mạng!</p>'
      + '    <div style="display:flex;flex-wrap:wrap;gap:8px;">'
      + '      <a href="' + apkHref + '" download="ToeicMaster_Full_20_De.apk" class="btn btn-primary btn-sm" data-testid="download-full-apk-btn">'
      +          icon('download', 'icon-sm') + '<span>Tải APK Đầy Đủ 20 Đề (~552 MB — Đủ PDF &amp; Audio)</span></a>'
      + '    </div>'
      + '  </div>'

      + '  <div class="card" style="padding:14px;">'
      + '    <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">'
      +        icon('sparkles', 'icon')
      + '      <strong style="font-size:15px;">2. iPhone / iPad (iOS) &amp; Android — Cài App lên Màn hình chính</strong>'
      + '    </div>'
      + '    <p class="text-xs text-muted" style="margin:0 0 8px;line-height:1.55;">iOS không dùng file <code>.apk</code>, nhưng bạn có thể cài trực tiếp trang này thành <strong>Ứng dụng toàn màn hình (PWA)</strong> có icon riêng ngoài màn hình chính và dùng được cả khi tắt mạng:</p>'
      + '    <ol class="text-xs" style="margin:0 0 10px;padding-left:18px;line-height:1.65;">'
      + '      <li>Trên <strong>iPhone / iPad (Safari)</strong>: Nhấn nút <strong>Chia sẻ (Share)</strong> ở thanh dưới trình duyệt &rarr; chọn <strong>&ldquo;Thêm vào MH chính&rdquo; (Add to Home Screen)</strong> &rarr; nhấn <strong>Thêm</strong>.</li>'
      + '      <li>Trên <strong>Android (Chrome)</strong>: Nhấn menu <strong>&#8942;</strong> góc phải &rarr; chọn <strong>&ldquo;Cài đặt ứng dụng&rdquo; (Install app)</strong>.</li>'
      + '    </ol>'
      + (hasNativePrompt
        ? '<button type="button" class="btn btn-primary btn-sm" id="btn-trigger-pwa-prompt">' + icon('download', 'icon-sm') + '<span>Cài đặt Ứng dụng ngay (1 chạm)</span></button>'
        : '')
      + '  </div>'

      + (appState.standaloneDownloadAvailable
        ? '<div class="card" style="padding:14px;">'
          + '  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">'
          + '    <div><strong style="font-size:14px;">3. File HTML Độc lập 1-file (~320 KB)</strong><p class="text-xs text-muted" style="margin:2px 0 0;">Mở trực tiếp trong ứng dụng Tệp (Files) không cần mạng.</p></div>'
          + '    <a href="/toeic_standalone.html" download="toeic_standalone.html" class="btn btn-secondary btn-sm">' + icon('file', 'icon-sm') + '<span>Tải file .HTML</span></a>'
          + '  </div>'
          + '</div>'
        : '')
      + '</div>';

    openModal({
      title: 'Tải & Cài đặt Ứng dụng TOEIC Master',
      wide: true,
      bodyHtml: bodyHtml,
      footerHtml: '<button type="button" class="btn btn-secondary" id="btn-close-install-modal">Đóng</button>',
      onMount: function (card, close) {
        const cBtn = card.querySelector('#btn-close-install-modal');
        if (cBtn) cBtn.addEventListener('click', close);
        const pwaBtn = card.querySelector('#btn-trigger-pwa-prompt');
        if (pwaBtn && appState.deferredInstallPrompt) {
          pwaBtn.addEventListener('click', function () {
            const promptEvent = appState.deferredInstallPrompt;
            appState.deferredInstallPrompt = null;
            promptEvent.prompt();
            close();
          });
        }
      }
    });
  }

  function renderStandaloneDownloadButton() {
    if (!isHttpProtocol()) return '';
    const parts = [];
    parts.push(
      '<button type="button" class="btn btn-amber btn-sm" data-open-install-app="1" data-testid="install-app-btn">'
      + icon('download', 'icon-sm')
      + '<span>Tải App (.APK Full 20 Đề / iOS)</span>'
      + '</button>'
    );
    if (appState.standaloneDownloadAvailable) {
      parts.push(
        '<a href="/toeic_standalone.html" download="toeic_standalone.html" class="btn btn-secondary btn-sm" style="background:rgba(255,255,255,0.16);color:#fff;border-color:rgba(255,255,255,0.3);" data-testid="download-standalone-btn">'
        + icon('smartphone', 'icon-sm')
        + '<span>Bản HTML Offline</span>'
        + '</a>'
      );
    }
    return '<div style="display:flex;flex-wrap:wrap;gap:8px;">' + parts.join('') + '</div>';
  }

  // ===================== SHELL CHUNG =====================
  function renderShell(activeNav, bodyHtml) {
    const settings = global.ToeicStorage.getSettings();
    const profile = global.ToeicStorage.getProfile();
    const isDark = settings.theme === 'dark';
    const navItems = [
      { id: 'dashboard', label: 'Đề thi', desktopLabel: 'Tổng quan', iconName: 'dashboard' },
      { id: 'notebook', label: 'Sổ tay', desktopLabel: 'Sổ tay', iconName: 'book' },
      { id: 'flashcards', label: 'Từ vựng', desktopLabel: 'Flashcards', iconName: 'cards' },
      { id: 'analytics', label: 'Thống kê', desktopLabel: 'Thống kê', iconName: 'analytics' },
      { id: 'settings', label: 'Cá nhân', desktopLabel: 'Cài đặt', iconName: 'settings' }
    ];
    const mobileSubTitles = {
      dashboard: 'Kho đề thi thực chiến',
      notebook: 'Sổ tay câu sai & Ghi chú',
      flashcards: 'Flashcards từ vựng SM-2',
      analytics: 'Thống kê tiến độ',
      settings: 'Mục tiêu & Cá nhân'
    };

    const storageWarning = !global.ToeicStorage.isPersistentStorageAvailable
      ? '<div class="banner-warn" data-testid="storage-warning-banner">'
        + icon('alert', 'icon-md')
        + '<div>Trình duyệt đang giới hạn lưu trữ cục bộ (Private Mode hoặc file://). Tiến độ hiện tại được lưu tạm trong phiên; hãy vào <strong>Cài đặt → Export JSON</strong> để sao lưu trước khi đóng tab.</div>'
        + '</div>'
      : '';

    appState.rootEl.innerHTML = ''
      + '<div class="app-shell">'
      + '  <header class="top-header">'
      + '    <div class="top-header-inner">'
      + '      <button type="button" class="brand-btn" id="spa-brand-home">'
      + '        <div class="brand-logo"><span class="apk-t-mark mobile-only-inline">T</span><span class="desktop-only-inline">' + icon('school', 'icon-lg') + '</span></div>'
      + '        <div class="brand-text-wrap">'
      + '          <span class="brand-sub"><span class="mobile-only-inline">TOEIC MASTER PRO</span><span class="desktop-only-inline">Luyện thi chuẩn ETS</span></span>'
      + '          <span class="brand-title"><span class="mobile-only-inline">' + esc(mobileSubTitles[activeNav] || 'TOEIC Master') + '</span><span class="desktop-only-inline">TOEIC Master</span></span>'
      + '        </div>'
      + '      </button>'
      + '      <nav class="desktop-nav" aria-label="Điều hướng chính">'
      + navItems.map(function (item) {
        const active = activeNav === item.id;
        return '<button type="button" class="nav-item' + (active ? ' active' : '') + '" data-nav="' + item.id + '" data-testid="nav-' + item.id + '">'
          + icon(item.iconName, 'icon-sm')
          + '<span>' + item.desktopLabel + '</span>'
          + '</button>';
      }).join('')
      + '      </nav>'
      + '      <div class="header-actions">'
      + '        <span class="apk-streak-pill mobile-only-inline-flex">Streak: ' + (profile.streak || 0) + ' ngày</span>'
      + '        <button type="button" class="icon-btn" id="spa-theme-toggle" data-testid="theme-toggle" title="' + (isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối') + '" aria-label="Đổi giao diện Sáng/Tối">'
      +            icon(isDark ? 'sun' : 'moon', 'icon')
      + '        </button>'
      + '      </div>'
      + '    </div>'
      + '  </header>'
      + '  <main class="main-content">'
      +      storageWarning
      +      bodyHtml
      + '  </main>'
      + '  <nav class="mobile-bottom-nav" aria-label="Menu di động">'
      + navItems.map(function (item) {
        const active = activeNav === item.id;
        return '<button type="button" class="mobile-nav-btn' + (active ? ' active' : '') + '" data-nav="' + item.id + '" data-testid="mobile-nav-' + item.id + '">'
          + icon(item.iconName, 'icon-md')
          + '<span>' + item.label + '</span>'
          + '</button>';
      }).join('')
      + '  </nav>'
      + '</div>';

    const brandHome = appState.rootEl.querySelector('#spa-brand-home');
    if (brandHome) {
      brandHome.addEventListener('click', function () { navigate('dashboard'); });
    }

    appState.rootEl.querySelectorAll('[data-nav]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        navigate(btn.getAttribute('data-nav'));
      });
    });

    const themeBtn = appState.rootEl.querySelector('#spa-theme-toggle');
    if (themeBtn) {
      themeBtn.addEventListener('click', function () {
        const cur = global.ToeicStorage.getSettings();
        const nextTheme = cur.theme === 'dark' ? 'light' : 'dark';
        global.ToeicStorage.saveSettings({ theme: nextTheme });
        applyThemeAndFont();
        renderCurrentView();
      });
    }
  }

  // ===================== VIEW 1: DASHBOARD =====================
  function renderDashboard() {
    document.title = 'TOEIC Master - Nền tảng luyện thi ETS 2024 & 2025';
    const profile = global.ToeicStorage.getProfile();
    const history = getSafeHistory();
    const mistakesMap = getSafeMistakesMap();
    const flashcards = getSafeFlashcards();
    const todayKey = global.ToeicStorage.getLocalDateKey();
    const todayEntry = (profile.dailyLog && profile.dailyLog[todayKey]) || { questions: 0, flashcards: 0, minutes: 0 };

    const fullAttempts = history.filter(function (h) { return (!h.mode || h.mode === 'full') && h.score; });
    let highestFullScore = 0;
    let sumFullScore = 0;
    const completedTestSet = new Set();

    fullAttempts.forEach(function (h) {
      const sc = Number(h.score.totalScaled) || 0;
      if (sc > highestFullScore) highestFullScore = sc;
      sumFullScore += sc;
      if (h.testId) completedTestSet.add(h.testId);
    });

    // Fallback kiểm tra getTestProgress cho các đề đã làm
    global.TOEIC_TESTS.forEach(function (t) {
      const p = global.ToeicData.getTestProgress(t.id);
      if (p && p.score) {
        completedTestSet.add(t.id);
        const sc = Number(p.bestScore || p.score.totalScaled) || 0;
        if (sc > highestFullScore) highestFullScore = sc;
      }
    });

    const completedCount = completedTestSet.size;
    const avgFullScore = fullAttempts.length > 0 ? Math.round(sumFullScore / fullAttempts.length) : 0;

    // Đếm lỗi sai chưa thuộc & flashcard đến hạn
    const unmasteredMistakes = Object.keys(mistakesMap).filter(function (k) {
      return mistakesMap[k] && !mistakesMap[k].mastered;
    });
    const nowMs = Date.now();
    const dueCards = flashcards.filter(function (c) { return (Number(c.dueAt) || 0) <= nowMs; });

    // Tính Part yếu nhất từ lịch sử
    const partTotals = {};
    for (let p = 1; p <= 7; p++) partTotals[p] = { correct: 0, total: 0 };
    history.forEach(function (att) {
      if (att && att.score && att.score.partStats) {
        for (let p = 1; p <= 7; p++) {
          const ps = att.score.partStats[p];
          if (ps && ps.total > 0 && (ps.correct + ps.incorrect > 0)) {
            partTotals[p].correct += ps.correct;
            partTotals[p].total += (ps.correct + ps.incorrect);
          }
        }
      }
    });

    let weakestPart = null;
    let weakestPct = 101;
    for (let p = 1; p <= 7; p++) {
      if (partTotals[p].total >= 3) {
        const pct = Math.round((partTotals[p].correct / partTotals[p].total) * 100);
        if (pct < weakestPct) {
          weakestPct = pct;
          weakestPart = p;
        }
      }
    }

    const targetPct = Math.min(100, Math.round((highestFullScore / (profile.targetScore || 750)) * 100));
    const dailyPct = Math.min(100, Math.round(((todayEntry.questions || 0) / (profile.dailyGoalQuestions || 30)) * 100));

    // Lọc danh sách 20 đề
    const queryLower = appState.dashSearch.trim().toLowerCase();
    const filteredTests = global.TOEIC_TESTS.filter(function (test) {
      const prog = global.ToeicData.getTestProgress(test.id);
      const isDone = Boolean(prog && prog.score);
      let okFilter = true;
      if (appState.dashFilter === 'ets2024') okFilter = test.series === 'ETS 2024';
      else if (appState.dashFilter === 'ets2025') okFilter = test.series === 'ETS 2025';
      else if (appState.dashFilter === 'completed') okFilter = isDone;
      else if (appState.dashFilter === 'uncompleted') okFilter = !isDone;

      let okSearch = true;
      if (queryLower) {
        okSearch = test.title.toLowerCase().indexOf(queryLower) !== -1
          || test.series.toLowerCase().indexOf(queryLower) !== -1
          || ('test ' + test.testNum).indexOf(queryLower) !== -1;
      }
      return okFilter && okSearch;
    });

    const partsDict = getPartsDict();
    const weakPartName = weakestPart && partsDict[weakestPart] ? partsDict[weakestPart].shortName : null;

    const bodyHtml = ''
      + '<section class="hero-banner">'
      + '  <div class="hero-top">'
      + '    <div>'
      + '      <span class="badge" style="background:rgba(255,255,255,0.16);color:#FCD34D;">' + icon('target', 'icon-sm') + ' Mục tiêu: ' + profile.targetScore + ' điểm</span>'
      + '      <h1 class="hero-title">Luyện thi TOEIC thực chiến mỗi ngày</h1>'
      + '      <p class="hero-sub">Kho 20 đề ETS 2024 & 2025 chuẩn format, chấm điểm 990 tự động và theo dõi lộ trình cá nhân.</p>'
      + '    </div>'
      + '    <div id="standalone-download-slot">' + renderStandaloneDownloadButton() + '</div>'
      + '  </div>'
      + '  <div class="hero-metrics">'
      + '    <div class="hero-metric-box">'
      + '      <span class="hero-metric-label">Điểm cao nhất / Mục tiêu</span>'
      + '      <span class="hero-metric-value">' + (highestFullScore > 0 ? highestFullScore : '--') + ' / ' + profile.targetScore + '</span>'
      + '      <div class="progress-track mt-2"><div class="progress-fill" style="width:' + targetPct + '%"></div></div>'
      + '    </div>'
      + '    <div class="hero-metric-box">'
      + '      <span class="hero-metric-label">Chuỗi ngày học (Streak)</span>'
      + '      <span class="hero-metric-value">' + icon('flame', 'icon-md') + ' ' + profile.streak + ' ngày</span>'
      + '      <span class="text-xs" style="color:#CBD5E1;">Kỷ lục: ' + profile.bestStreak + ' ngày</span>'
      + '    </div>'
      + '    <div class="hero-metric-box">'
      + '      <span class="hero-metric-label">Tiến độ hôm nay</span>'
      + '      <span class="hero-metric-value">' + (todayEntry.questions || 0) + ' / ' + profile.dailyGoalQuestions + ' câu</span>'
      + '      <div class="progress-track mt-2"><div class="progress-fill" style="width:' + dailyPct + '%"></div></div>'
      + '    </div>'
      + '  </div>'
      + '</section>'

      // Smart Suggestion & Quick Practice
      + '<section class="quick-actions-grid">'
      + '  <div class="card quick-card">'
      + '    <div class="quick-card-head">'
      + '      <div class="quick-icon" style="background:var(--primary-soft);color:var(--primary);">' + icon('layers', 'icon-lg') + '</div>'
      + '      <div>'
      + '        <h3 style="margin:0;font-size:15px;font-weight:800;">Luyện theo từng Part</h3>'
      + '        <p class="text-xs text-muted" style="margin:2px 0 0;">Chọn đề & tập trung Part 1–7, hỗ trợ Kiểm tra tức thì.</p>'
      + '      </div>'
      + '    </div>'
      + '    <button type="button" class="btn btn-primary w-full" id="btn-open-part-practice" data-testid="practice-part-btn">'
      +        icon('bolt', 'icon-sm') + '<span>Chọn Part để luyện</span>'
      + '    </button>'
      + '  </div>'

      + '  <div class="card quick-card">'
      + '    <div class="quick-card-head">'
      + '      <div class="quick-icon" style="background:var(--danger-soft);color:var(--danger);">' + icon('alert', 'icon-lg') + '</div>'
      + '      <div>'
      + '        <h3 style="margin:0;font-size:15px;font-weight:800;">Luyện lại câu đã sai</h3>'
      + '        <p class="text-xs text-muted" style="margin:2px 0 0;">Hiện có <strong>' + unmasteredMistakes.length + '</strong> câu cần khắc phục trong Sổ tay.</p>'
      + '      </div>'
      + '    </div>'
      + '    <button type="button" class="btn btn-outline w-full" id="btn-practice-mistakes" data-testid="practice-mistakes-btn">'
      +        icon('refresh', 'icon-sm') + '<span>Ôn ' + unmasteredMistakes.length + ' câu sai ngay</span>'
      + '    </button>'
      + '  </div>'

      + '  <div class="card quick-card">'
      + '    <div class="quick-card-head">'
      + '      <div class="quick-icon" style="background:var(--amber-soft);color:var(--amber-text);">' + icon('lightbulb', 'icon-lg') + '</div>'
      + '      <div>'
      + '        <h3 style="margin:0;font-size:15px;font-weight:800;">Gợi ý thông minh hôm nay</h3>'
      + '        <p class="text-xs text-muted" style="margin:2px 0 0;">'
      + (weakPartName
        ? 'Part cần cải thiện: <strong>' + esc(weakPartName) + ' (' + weakestPct + '% đúng)</strong>.'
        : 'Bạn có <strong>' + dueCards.length + '</strong> flashcard từ vựng đến hạn ôn tập.')
      + '        </p>'
      + '      </div>'
      + '    </div>'
      + (weakPartName
        ? '<button type="button" class="btn btn-amber w-full" id="btn-smart-weak-part" data-weak-part="' + weakestPart + '">' + icon('sparkles', 'icon-sm') + '<span>Luyện ngay ' + esc(weakPartName) + '</span></button>'
        : '<button type="button" class="btn btn-amber w-full" id="btn-smart-flashcards">' + icon('cards', 'icon-sm') + '<span>Ôn ' + dueCards.length + ' Flashcards</span></button>')
      + '  </div>'
      + '</section>'

      // Stats 4 cards
      + '<section class="stats-grid-4">'
      + '  <div class="card stat-card"><div class="quick-icon" style="background:var(--primary-soft);color:var(--primary);">' + icon('book-open', 'icon') + '</div><div><p class="stat-label">Kho đề thi</p><p class="stat-val">' + global.TOEIC_TESTS.length + ' Đề</p></div></div>'
      + '  <div class="card stat-card"><div class="quick-icon" style="background:var(--success-soft);color:var(--success-text);">' + icon('check-circle', 'icon') + '</div><div><p class="stat-label">Đã hoàn thành</p><p class="stat-val">' + completedCount + ' / ' + global.TOEIC_TESTS.length + '</p></div></div>'
      + '  <div class="card stat-card"><div class="quick-icon" style="background:var(--amber-soft);color:var(--amber-text);">' + icon('trophy', 'icon') + '</div><div><p class="stat-label">Điểm cao nhất</p><p class="stat-val">' + (highestFullScore > 0 ? highestFullScore : '--') + ' / 990</p></div></div>'
      + '  <div class="card stat-card"><div class="quick-icon" style="background:var(--secondary-soft);color:var(--secondary-text);">' + icon('analytics', 'icon') + '</div><div><p class="stat-label">Điểm trung bình</p><p class="stat-val">' + (avgFullScore > 0 ? avgFullScore : '--') + ' / 990</p></div></div>'
      + '</section>'

      // Filter & Search toolbar
      + '<section class="card toolbar-card">'
      + '  <div class="chip-row">'
      + [
        { id: 'all', label: 'Tất cả (20)' },
        { id: 'ets2024', label: 'ETS 2024 (10)' },
        { id: 'ets2025', label: 'ETS 2025 (10)' },
        { id: 'completed', label: 'Đã làm' },
        { id: 'uncompleted', label: 'Chưa làm' }
      ].map(function (f) {
        return '<button type="button" class="chip-btn' + (appState.dashFilter === f.id ? ' active' : '') + '" data-dash-filter="' + f.id + '">' + f.label + '</button>';
      }).join('')
      + '  </div>'
      + '  <div class="search-wrap">'
      + '    <span class="search-icon">' + icon('search', 'icon-sm') + '</span>'
      + '    <input type="text" id="dash-search-input" data-testid="dashboard-search" class="input" placeholder="Tìm đề thi (Test 1, 2025...)" value="' + esc(appState.dashSearch) + '"/>'
      + '  </div>'
      + '</section>'

      // Test grid
      + '<section>'
      + (filteredTests.length > 0
        ? '<div class="test-grid" id="dash-test-grid">'
          + filteredTests.map(function (test) {
            const prog = global.ToeicData.getTestProgress(test.id);
            const isDone = Boolean(prog && prog.score);
            const best = isDone ? (prog.bestScore || prog.score.totalScaled || 0) : 0;
            const attempts = isDone ? (prog.attemptCount || 1) : 0;
            const seriesClass = test.series === 'ETS 2025' ? 'badge-cyan' : 'badge-primary';

            return '<article class="card card-hover test-card" data-testid="test-card-' + test.id + '">'
              + '<div>'
              + '  <div class="flex items-center justify-between gap-2 mb-2">'
              + '    <span class="badge ' + seriesClass + '">' + esc(test.series) + '</span>'
              + (isDone
                ? '<span class="badge badge-success">' + icon('check-circle', 'icon-sm') + ' Đã làm (' + attempts + ' lần)</span>'
                : '<span class="badge badge-neutral">Chưa làm</span>')
              + '  </div>'
              + '  <h3 style="margin:0;font-size:16px;font-weight:800;">' + esc(test.title) + '</h3>'
              + '  <div class="test-card-meta">'
              + '    <span>' + icon('list', 'icon-sm') + ' 200 câu</span>'
              + '    <span>' + icon('timer', 'icon-sm') + ' 120 phút</span>'
              + (test.lcExplPdf ? '<span>' + icon('lightbulb', 'icon-sm') + ' Có giải chi tiết</span>' : '')
              + '  </div>'
              + (isDone
                ? '<div class="test-card-score-box mt-3">'
                  + '  <div><span class="text-xs text-muted font-bold" style="display:block;">ĐIỂM CAO NHẤT</span><strong class="font-mono" style="font-size:20px;color:var(--success-text);">' + best + ' <span class="text-xs text-muted">/ 990</span></strong></div>'
                  + '  <div class="text-xs text-muted" style="text-align:right;">LC: <strong>' + prog.score.lcScaled + '</strong><br/>RC: <strong>' + prog.score.rcScaled + '</strong></div>'
                  + '</div>'
                : '<div class="test-card-score-box mt-3"><span class="text-xs text-muted">' + icon('headphones', 'icon-sm') + ' Đầy đủ Listening, Reading & quy đổi chuẩn 990.</span></div>')
              + '</div>'
              + '<div class="test-card-actions">'
              + (isDone
                ? '<button type="button" class="btn btn-secondary btn-sm" data-action="result" data-test="' + test.id + '" data-testid="btn-result-' + test.id + '">Kết quả</button>'
                  + '<button type="button" class="btn btn-outline btn-sm" data-action="part" data-test="' + test.id + '">Luyện Part</button>'
                  + '<button type="button" class="btn btn-primary btn-sm" data-action="exam" data-test="' + test.id + '" data-testid="btn-start-' + test.id + '">Làm lại</button>'
                : '<button type="button" class="btn btn-outline btn-sm" data-action="part" data-test="' + test.id + '">Luyện Part</button>'
                  + '<button type="button" class="btn btn-primary btn-sm" data-action="exam" data-test="' + test.id + '" data-testid="btn-start-' + test.id + '">Bắt đầu thi ' + icon('arrow-right', 'icon-sm') + '</button>')
              + '</div>'
              + '</article>';
          }).join('')
          + '</div>'
        : '<div class="card" style="text-align:center;padding:36px 16px;">'
          + icon('search', 'icon-xl')
          + '<h4 style="margin:10px 0 4px;">Không tìm thấy đề thi phù hợp</h4>'
          + '<p class="text-sm text-muted" style="margin:0;">Hãy thử chọn bộ lọc hoặc từ khóa khác.</p>'
          + '</div>')
      + '</section>';

    renderShell('dashboard', bodyHtml);

    // Events
    appState.rootEl.querySelectorAll('[data-dash-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        appState.dashFilter = btn.getAttribute('data-dash-filter');
        renderDashboard();
      });
    });

    const searchInput = appState.rootEl.querySelector('#dash-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', function (e) {
        const pos = e.target.selectionStart;
        appState.dashSearch = e.target.value;
        renderDashboard();
        const nextInput = document.getElementById('dash-search-input');
        if (nextInput) {
          nextInput.focus();
          try { nextInput.setSelectionRange(pos, pos); } catch (err) {}
        }
      });
    }

    appState.rootEl.querySelectorAll('[data-action]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const action = btn.getAttribute('data-action');
        const tid = btn.getAttribute('data-test');
        if (action === 'exam') {
          navigate('exam', { test: tid, mode: 'full' });
        } else if (action === 'result') {
          navigate('result', { test: tid });
        } else if (action === 'part') {
          openPartPracticeModal(tid);
        }
      });
    });

    const btnPart = appState.rootEl.querySelector('#btn-open-part-practice');
    if (btnPart) btnPart.addEventListener('click', function () { openPartPracticeModal('ETS_2024_1'); });

    const btnMistakes = appState.rootEl.querySelector('#btn-practice-mistakes');
    if (btnMistakes) {
      btnMistakes.addEventListener('click', function () {
        if (unmasteredMistakes.length === 0) {
          showToast('Bạn chưa có câu sai nào cần ôn trong Sổ tay!', 'info');
          return;
        }
        navigate('exam', { mode: 'mistakes' });
      });
    }

    const btnWeak = appState.rootEl.querySelector('#btn-smart-weak-part');
    if (btnWeak) {
      btnWeak.addEventListener('click', function () {
        const wp = btnWeak.getAttribute('data-weak-part') || '5';
        openPartPracticeModal('ETS_2024_1', [parseInt(wp, 10)]);
      });
    }

    const btnSmartFc = appState.rootEl.querySelector('#btn-smart-flashcards');
    if (btnSmartFc) {
      btnSmartFc.addEventListener('click', function () { navigate('flashcards'); });
    }
  }

  function openPartPracticeModal(defaultTestId, preselectedParts) {
    const partsDict = getPartsDict();
    const settings = global.ToeicStorage.getSettings();
    const chosenParts = new Set(Array.isArray(preselectedParts) && preselectedParts.length ? preselectedParts : [5]);

    const bodyHtml = ''
      + '<div>'
      + '  <label class="text-xs font-bold text-muted" for="pp-test-select" style="display:block;margin-bottom:6px;">Chọn đề thi</label>'
      + '  <select id="pp-test-select" class="select">'
      + global.TOEIC_TESTS.map(function (t) {
        return '<option value="' + t.id + '"' + (t.id === defaultTestId ? ' selected' : '') + '>' + esc(t.title) + '</option>';
      }).join('')
      + '  </select>'
      + '</div>'
      + '<div>'
      + '  <span class="text-xs font-bold text-muted" style="display:block;margin-bottom:8px;">Chọn các Part muốn luyện</span>'
      + '  <div class="grid-2">'
      + [1, 2, 3, 4, 5, 6, 7].map(function (p) {
        const info = partsDict[p];
        const checked = chosenParts.has(p);
        return '<label style="display:flex;align-items:center;gap:8px;padding:10px 12px;border:1px solid var(--border-color);border-radius:10px;cursor:pointer;min-height:44px;">'
          + '<input type="checkbox" class="pp-part-chk" value="' + p + '"' + (checked ? ' checked' : '') + ' style="width:18px;height:18px;"/>'
          + '<span class="text-sm font-bold">' + esc(info.shortName) + ' <span class="text-xs text-muted">(' + info.count + ' câu)</span></span>'
          + '</label>';
      }).join('')
      + '  </div>'
      + '</div>'
      + '<label style="display:flex;align-items:center;gap:10px;padding:12px;background:var(--bg-surface-alt);border-radius:12px;cursor:pointer;">'
      + '  <input type="checkbox" id="pp-instant-chk"' + (settings.instantCheckDefault ? ' checked' : '') + ' style="width:18px;height:18px;"/>'
      + '  <div><strong class="text-sm" style="display:block;">Bật Kiểm tra tức thì (Instant Check)</strong><span class="text-xs text-muted">Xem ngay đúng/sai sau khi chọn đáp án & khóa câu đó trong phiên.</span></div>'
      + '</label>';

    openModal({
      title: 'Thiết lập phiên Luyện theo Part',
      bodyHtml: bodyHtml,
      footerHtml: ''
        + '<button type="button" class="btn btn-secondary" id="pp-cancel">Hủy</button>'
        + '<button type="button" class="btn btn-primary" id="pp-start" data-testid="pp-start-btn">Bắt đầu luyện tập</button>',
      onMount: function (card, close) {
        card.querySelector('#pp-cancel').addEventListener('click', close);
        card.querySelector('#pp-start').addEventListener('click', function () {
          const tid = card.querySelector('#pp-test-select').value;
          const parts = [];
          card.querySelectorAll('.pp-part-chk:checked').forEach(function (chk) {
            parts.push(chk.value);
          });
          if (parts.length === 0) {
            showToast('Vui lòng chọn ít nhất 1 Part để luyện tập.', 'warn');
            return;
          }
          const instant = card.querySelector('#pp-instant-chk').checked ? '1' : '0';
          close();
          navigate('exam', { test: tid, mode: 'part', parts: parts.join(','), instant: instant });
        });
      }
    });
  }

  // ===================== VIEW 2: EXAM (FULL / PART / MISTAKES) =====================
  function buildExamSession(params) {
    const mode = (params.mode === 'part' || params.mode === 'mistakes') ? params.mode : 'full';
    const testId = params.test || 'ETS_2024_1';
    const testObj = global.ToeicData.getTestById(testId);
    const partsDict = getPartsDict();

    if (mode === 'full') {
      if (!testObj) return { error: 'Không tìm thấy mã đề thi "' + testId + '".' };
      const questions = [];
      for (let q = 1; q <= 200; q++) {
        const pInfo = getPartInfo(q) || partsDict[1];
        questions.push({
          key: String(q),
          testId: testObj.id,
          qNum: q,
          part: pInfo.id,
          testTitle: testObj.title
        });
      }

      let savedAns = {};
      let savedFlags = [];
      let savedTime = 120 * 60;
      try {
        const rawA = global.ToeicStorage.safeGet('toeic_exam_answers_' + testObj.id);
        if (rawA) savedAns = JSON.parse(rawA) || {};
        const rawF = global.ToeicStorage.safeGet('toeic_exam_flags_' + testObj.id);
        if (rawF) savedFlags = JSON.parse(rawF) || [];
        const rawT = global.ToeicStorage.safeGet('toeic_exam_time_' + testObj.id);
        if (rawT) {
          const parsedT = parseInt(rawT, 10);
          if (Number.isFinite(parsedT) && parsedT > 0) savedTime = parsedT;
        }
      } catch (e) {}

      return {
        mode: 'full',
        testId: testObj.id,
        testObj: testObj,
        title: testObj.title,
        subtitle: 'Phòng thi Full Test • 200 câu • 120 phút',
        questions: questions,
        userAnswers: savedAns,
        flagged: new Set(savedFlags.map(String)),
        checked: new Set(),
        correctCache: {},
        instantCheck: false,
        secondsLeft: savedTime,
        elapsedSeconds: 0,
        activeItemKey: questions[0].key,
        activeMediaTestId: testObj.id,
        qFilter: 'all',
        mobilePane: 'split', // 'split' | 'media' | 'omr' (mặc định Chia đôi giống APK!)
        openNoteKeys: new Set()
      };
    }

    if (mode === 'part') {
      if (!testObj) return { error: 'Không tìm thấy mã đề thi "' + testId + '".' };
      const rawParts = String(params.parts || '5').split(',').map(function (x) { return parseInt(x, 10); })
        .filter(function (n) { return n >= 1 && n <= 7; });
      const uniqueParts = Array.from(new Set(rawParts)).sort(function (a, b) { return a - b; });
      if (uniqueParts.length === 0) uniqueParts.push(5);

      const questions = [];
      uniqueParts.forEach(function (pId) {
        const pInfo = partsDict[pId];
        if (!pInfo) return;
        for (let q = pInfo.start; q <= pInfo.end; q++) {
          questions.push({
            key: String(q),
            testId: testObj.id,
            qNum: q,
            part: pId,
            testTitle: testObj.title
          });
        }
      });

      const partLabels = uniqueParts.map(function (p) { return 'Part ' + p; }).join(', ');
      const settings = global.ToeicStorage.getSettings();
      const instant = params.instant !== undefined ? (params.instant === '1' || params.instant === 'true') : settings.instantCheckDefault;

      return {
        mode: 'part',
        testId: testObj.id,
        testObj: testObj,
        selectedParts: uniqueParts,
        title: testObj.title + ' (' + partLabels + ')',
        subtitle: 'Luyện theo Part • ' + questions.length + ' câu',
        questions: questions,
        userAnswers: {},
        flagged: new Set(),
        checked: new Set(),
        correctCache: {},
        instantCheck: instant,
        secondsLeft: null,
        elapsedSeconds: 0,
        activeItemKey: questions[0].key,
        activeMediaTestId: testObj.id,
        qFilter: 'all',
        mobilePane: 'split',
        openNoteKeys: new Set()
      };
    }

    // mode === 'mistakes'
    const mistakesMap = getSafeMistakesMap();
    const filterTest = params.test || '';
    let customKeys = [];
    if (params.keys) {
      customKeys = String(params.keys).split(',').filter(Boolean);
    }

    let entries = Object.values(mistakesMap).filter(function (m) {
      if (!m || !m.testId || !m.qNum) return false;
      if (customKeys.length > 0) return customKeys.indexOf(m.key) !== -1;
      if (filterTest && m.testId !== filterTest) return false;
      return !m.mastered;
    });

    if (entries.length === 0 && filterTest) {
      entries = Object.values(mistakesMap).filter(function (m) { return m && m.testId === filterTest; });
    }

    entries.sort(function (a, b) {
      if (a.testId !== b.testId) return a.testId.localeCompare(b.testId);
      return a.qNum - b.qNum;
    });

    if (entries.length === 0) {
      return { error: 'Không có câu sai nào để luyện lại.' };
    }

    const questions = entries.map(function (m) {
      const t = global.ToeicData.getTestById(m.testId);
      const pInfo = getPartInfo(m.qNum);
      return {
        key: m.testId + '__' + m.qNum,
        testId: m.testId,
        qNum: m.qNum,
        part: m.part || (pInfo ? pInfo.id : 1),
        testTitle: t ? t.title : m.testId
      };
    });

    const firstTestObj = global.ToeicData.getTestById(questions[0].testId) || global.TOEIC_TESTS[0];
    return {
      mode: 'mistakes',
      testId: filterTest || 'MIXED',
      testObj: firstTestObj,
      title: filterTest ? ('Ôn câu sai - ' + (firstTestObj ? firstTestObj.title : filterTest)) : 'Luyện lại các câu đã sai',
      subtitle: 'Chế độ khắc phục lỗi sai • ' + questions.length + ' câu',
      questions: questions,
      userAnswers: {},
      flagged: new Set(),
      checked: new Set(),
      correctCache: {},
      instantCheck: params.instant !== '0',
      secondsLeft: null,
      elapsedSeconds: 0,
      activeItemKey: questions[0].key,
      activeMediaTestId: firstTestObj ? firstTestObj.id : null,
      qFilter: 'all',
      mobilePane: 'split',
      openNoteKeys: new Set()
    };
  }

  function renderExam(params) {
    clearExamRuntime();
    const session = buildExamSession(params || {});
    if (session.error) {
      renderFallbackView('Không thể mở phòng thi', session.error, [
        { label: 'Về Tổng quan', action: function () { navigate('dashboard'); }, primary: true },
        { label: 'Mở Sổ tay câu sai', action: function () { navigate('notebook'); } }
      ]);
      return;
    }

    appState.exam = session;
    document.title = session.title + ' - TOEIC Master';

    // Preload đáp án nếu là instantCheck để phản hồi tức thì
    if (session.instantCheck || session.mode !== 'full') {
      preloadSessionAnswers(session);
    }

    const totalQ = session.questions.length;
    const partsPresent = Array.from(new Set(session.questions.map(function (q) { return q.part; }))).sort(function (a, b) { return a - b; });
    const partsDict = getPartsDict();
    const firstPart = partsPresent[0] || 1;
    const initialDocTab = firstPart <= 4 ? 'lc' : 'rc';

    appState.rootEl.innerHTML = ''
      + '<div class="workspace-shell" data-testid="exam-workspace">'
      + '  <header class="workspace-header">'
      + '    <div class="workspace-title-group">'
      + '      <button type="button" class="icon-btn" id="exam-btn-back" data-testid="exam-back-btn" title="Quay lại">' + icon('close', 'icon') + '</button>'
      + '      <div style="min-width:0;">'
      + '        <h1 class="workspace-title">' + esc(session.title) + '</h1>'
      + '        <span class="workspace-subtitle" id="exam-header-sub">' + esc(session.subtitle) + '</span>'
      + '      </div>'
      + '    </div>'
      + '    <div class="workspace-header-actions">'
      + '      <div class="timer-pill" id="exam-timer-pill">'
      +          icon('timer', 'icon-sm')
      + '        <span id="exam-timer-text">' + (session.mode === 'full' ? formatDurationMMSS(session.secondsLeft) : '00:00') + '</span>'
      + '      </div>'
      + '      <button type="button" class="btn btn-secondary btn-sm" id="exam-btn-matrix" data-testid="exam-matrix-btn" title="Ma trận câu hỏi">'
      +          icon('matrix', 'icon-sm')
      + '        <span id="exam-answered-badge">0/' + totalQ + '</span>'
      + '      </button>'
      + '      <button type="button" class="btn btn-primary btn-sm" id="exam-btn-submit" data-testid="exam-submit-btn">'
      +          icon('check', 'icon-sm')
      + '        <span>Nộp bài</span>'
      + '      </button>'
      + '    </div>'
      + '  </header>'

      // Thanh điều khiển Mobile chuẩn APK: Trái [Đề LC | Đề RC], Phải [Chia đôi | Chỉ Đề | Phiếu TL]
      + '  <div class="mobile-pane-tabs apk-subbar" role="tablist">'
      + '    <div class="apk-doc-chips">'
      + '      <button type="button" class="apk-sub-chip' + (initialDocTab === 'lc' ? ' active' : '') + '" data-mobile-doc="lc">Đề LC</button>'
      + '      <button type="button" class="apk-sub-chip' + (initialDocTab === 'rc' ? ' active' : '') + '" data-mobile-doc="rc">Đề RC</button>'
      + '    </div>'
      + '    <div class="apk-layout-chips">'
      + '      <button type="button" class="mobile-pane-tab apk-mode-chip active" data-pane-tab="split" data-testid="mobile-tab-split">Chia đôi</button>'
      + '      <button type="button" class="mobile-pane-tab apk-mode-chip" data-pane-tab="media" data-testid="mobile-tab-media">Chỉ Đề</button>'
      + '      <button type="button" class="mobile-pane-tab apk-mode-chip" data-pane-tab="omr" data-testid="mobile-tab-omr">Phiếu TL</button>'
      + '    </div>'
      + '  </div>'

      + '  <div class="workspace-split mode-split" id="exam-workspace-split">'
      + '    <section class="pane-media" id="exam-pane-media"></section>'
      + '    <div class="pane-right-wrap">'
      + '      <div class="workspace-audio-dock" id="exam-audio-mount"></div>'
      + '      <section class="pane-omr" id="exam-pane-omr">'
      + '        <div class="part-nav-bar" id="exam-part-pills">'
      + partsPresent.map(function (pId) {
        const pInfo = partsDict[pId];
        const pRange = pInfo ? (' (' + pInfo.start + '-' + pInfo.end + ')') : '';
        return '<button type="button" class="mini-pill-btn" data-jump-part="' + pId + '">P' + pId + pRange + '</button>';
      }).join('')
      + '        </div>'
      + '        <div class="filter-subbar">'
      + '          <div class="flex items-center gap-2">'
      + '            <button type="button" class="mini-pill-btn active" data-exam-qfilter="all">Tất cả</button>'
      + '            <button type="button" class="mini-pill-btn" data-exam-qfilter="unanswered">Chưa làm</button>'
      + '            <button type="button" class="mini-pill-btn" data-exam-qfilter="flagged">Đánh dấu</button>'
      + '          </div>'
      + (session.mode !== 'full'
        ? '<label class="text-xs font-bold flex items-center gap-2" style="cursor:pointer;white-space:nowrap;">'
          + '<input type="checkbox" id="exam-instant-toggle"' + (session.instantCheck ? ' checked' : '') + '/>'
          + '<span>Kiểm tra ngay</span>'
          + '</label>'
        : '<span class="text-xs text-muted desktop-only-inline" style="white-space:nowrap;" title="Phím tắt: 1-4/A-D chọn, N/P chuyển câu, F cắm cờ, Space nghe">' + icon('keyboard', 'icon-sm') + ' 1-4, N/P, F, Space</span>')
      + '        </div>'
      + '        <div class="questions-scroll" id="exam-questions-list"></div>'
      + '      </section>'
      + '    </div>'
      + '  </div>'

      // Giữ DOM ẩn cho dock cũ để không gãy selector nếu được tham chiếu
      + '  <div class="mobile-exam-dock hidden" data-testid="mobile-exam-dock">'
      + '    <button type="button" class="btn btn-secondary btn-sm" id="dock-prev-btn">' + icon('chevron-left', 'icon-sm') + '<span>Trước</span></button>'
      + '    <button type="button" class="btn btn-outline btn-sm" id="dock-flag-btn">' + icon('flag', 'icon-sm') + '<span>Cờ</span></button>'
      + '    <button type="button" class="btn btn-outline btn-sm" id="dock-matrix-btn">' + icon('grid', 'icon-sm') + '<span>Lưới</span></button>'
      + '    <button type="button" class="btn btn-primary btn-sm" id="dock-next-btn"><span>Sau</span>' + icon('chevron-right', 'icon-sm') + '</button>'
      + '  </div>'
      + '</div>';

    // Mount MediaViewer
    const mediaTest = session.testObj || global.TOEIC_TESTS[0];
    const docMount = appState.rootEl.querySelector('#exam-pane-media');
    const audioMount = appState.rootEl.querySelector('#exam-audio-mount');

    function syncMobileDocButtons(activeTab) {
      appState.rootEl.querySelectorAll('[data-mobile-doc]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-mobile-doc') === activeTab);
      });
    }

    global.MediaViewer.mountDoc(docMount, {
      lcPdf: mediaTest.lcPdf,
      rcPdf: mediaTest.rcPdf,
      lcExplPdf: null,
      rcExplPdf: null,
      initialTab: initialDocTab,
      title: mediaTest.title,
      onTabChange: syncMobileDocButtons
    });

    global.MediaViewer.mountAudio(audioMount, {
      audioPath: mediaTest.audio,
      title: mediaTest.title + ' - Audio'
    });

    appState.rootEl.querySelectorAll('[data-mobile-doc]').forEach(function (docBtn) {
      docBtn.addEventListener('click', function () {
        const targetDoc = docBtn.getAttribute('data-mobile-doc');
        global.MediaViewer.setDocTab(targetDoc);
        syncMobileDocButtons(targetDoc);
        if (session.mobilePane === 'omr') {
          setExamMobilePane('split');
        }
      });
    });

    // Render questions & update badge
    renderExamQuestionsList();
    updateExamAnsweredBadge();
    startExamTimer();

    // Events
    appState.rootEl.querySelectorAll('[data-pane-tab]').forEach(function (tabBtn) {
      tabBtn.addEventListener('click', function () {
        const pane = tabBtn.getAttribute('data-pane-tab');
        setExamMobilePane(pane);
      });
    });

    appState.rootEl.querySelectorAll('[data-jump-part]').forEach(function (pill) {
      pill.addEventListener('click', function () {
        const pId = parseInt(pill.getAttribute('data-jump-part'), 10);
        if (pId <= 4) global.MediaViewer.setDocTab('lc');
        else global.MediaViewer.setDocTab('rc');
        const firstInPart = session.questions.find(function (q) { return q.part === pId; });
        if (firstInPart) {
          focusQuestionCard(firstInPart.key, true);
        }
      });
    });

    appState.rootEl.querySelectorAll('[data-exam-qfilter]').forEach(function (fBtn) {
      fBtn.addEventListener('click', function () {
        session.qFilter = fBtn.getAttribute('data-exam-qfilter');
        appState.rootEl.querySelectorAll('[data-exam-qfilter]').forEach(function (b) {
          b.classList.toggle('active', b === fBtn);
        });
        renderExamQuestionsList();
      });
    });

    const instantToggle = appState.rootEl.querySelector('#exam-instant-toggle');
    if (instantToggle) {
      instantToggle.addEventListener('change', function () {
        session.instantCheck = instantToggle.checked;
        if (session.instantCheck) preloadSessionAnswers(session);
      });
    }

    appState.rootEl.querySelector('#exam-btn-matrix').addEventListener('click', openExamMatrixModal);
    appState.rootEl.querySelector('#dock-matrix-btn').addEventListener('click', openExamMatrixModal);
    appState.rootEl.querySelector('#exam-btn-submit').addEventListener('click', openExamSubmitModal);

    appState.rootEl.querySelector('#dock-prev-btn').addEventListener('click', function () { moveActiveQuestion(-1); });
    appState.rootEl.querySelector('#dock-next-btn').addEventListener('click', function () { moveActiveQuestion(1); });
    appState.rootEl.querySelector('#dock-flag-btn').addEventListener('click', function () { toggleFlag(session.activeItemKey); });

    appState.rootEl.querySelector('#exam-btn-back').addEventListener('click', function () {
      const answeredCount = Object.keys(session.userAnswers).length;
      if (answeredCount > 0) {
        confirmModal({
          title: 'Rời phòng thi?',
          message: session.mode === 'full'
            ? 'Bài làm Full Test của bạn đã được lưu nháp tự động. Bạn có muốn quay lại Tổng quan không?'
            : 'Tiến độ phiên luyện tập hiện tại chưa nộp sẽ không được lưu. Bạn muốn quay lại Tổng quan?',
          okText: 'Về Tổng quan',
          cancelText: 'Tiếp tục làm bài',
          onConfirm: function () { navigate('dashboard'); }
        });
      } else {
        navigate('dashboard');
      }
    });
  }

  function setExamMobilePane(pane) {
    if (!appState.exam) return;
    const nextPane = pane || 'split';
    appState.exam.mobilePane = nextPane;
    const splitWrap = document.getElementById('exam-workspace-split');
    const mediaPane = document.getElementById('exam-pane-media');
    const omrPane = document.getElementById('exam-pane-omr');
    if (splitWrap) {
      splitWrap.classList.remove('mode-split', 'mode-media', 'mode-omr');
      splitWrap.classList.add('mode-' + nextPane);
    }
    if (mediaPane) mediaPane.classList.toggle('pane-hidden-mobile', nextPane === 'omr');
    if (omrPane) omrPane.classList.toggle('pane-hidden-mobile', nextPane === 'media');
    document.querySelectorAll('[data-pane-tab]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-pane-tab') === nextPane);
    });
  }

  async function preloadSessionAnswers(session) {
    const testIds = Array.from(new Set(session.questions.map(function (q) { return q.testId; })));
    for (let i = 0; i < testIds.length; i++) {
      const tid = testIds[i];
      if (session.correctCache[tid]) continue;
      const t = global.ToeicData.getTestById(tid);
      if (!t) continue;
      const ans = await global.ToeicData.loadTestAnswers(t);
      if (ans) session.correctCache[tid] = ans;
    }
  }

  function startExamTimer() {
    if (examTimerHandle) clearInterval(examTimerHandle);
    const session = appState.exam;
    if (!session) return;

    function updateDisplay() {
      const textEl = document.getElementById('exam-timer-text');
      const pillEl = document.getElementById('exam-timer-pill');
      if (!textEl || !pillEl) return;

      if (session.mode === 'full') {
        textEl.textContent = formatDurationMMSS(session.secondsLeft);
        pillEl.classList.toggle('warning', session.secondsLeft <= 300 && session.secondsLeft > 120);
        pillEl.classList.toggle('critical', session.secondsLeft <= 120);
      } else {
        textEl.textContent = formatDurationMMSS(session.elapsedSeconds);
      }
    }

    updateDisplay();
    examTimerHandle = setInterval(function () {
      if (!appState.exam || appState.currentView !== 'exam') {
        clearInterval(examTimerHandle);
        return;
      }
      session.elapsedSeconds++;
      if (session.mode === 'full') {
        if (session.secondsLeft > 0) {
          session.secondsLeft--;
          if (session.secondsLeft % 10 === 0) {
            global.ToeicStorage.safeSet('toeic_exam_time_' + session.testId, String(session.secondsLeft));
          }
        }
        updateDisplay();
        if (session.secondsLeft <= 0) {
          clearInterval(examTimerHandle);
          showToast('Đã hết 120 phút! Đang tự động nộp bài...', 'warn');
          executeExamSubmit();
        }
      } else {
        updateDisplay();
      }
    }, 1000);
  }

  function renderExamQuestionsList() {
    const container = document.getElementById('exam-questions-list');
    const session = appState.exam;
    if (!container || !session) return;

    const partsDict = getPartsDict();
    const notesMap = global.ToeicStorage.getNotes();

    const filtered = session.questions.filter(function (q) {
      if (session.qFilter === 'unanswered') return !session.userAnswers[q.key];
      if (session.qFilter === 'flagged') return session.flagged.has(q.key);
      return true;
    });

    if (filtered.length === 0) {
      container.innerHTML = '<div style="text-align:center;padding:32px 12px;" class="text-muted text-sm">Không có câu hỏi nào trong bộ lọc này.</div>';
      return;
    }

    let lastGroupKey = '';
    const htmlParts = [];

    for (let i = 0; i < filtered.length; i++) {
      const item = filtered[i];
      const groupKey = session.mode === 'mistakes' ? (item.testId + '_P' + item.part) : ('P' + item.part);
      if (groupKey !== lastGroupKey) {
        lastGroupKey = groupKey;
        const pInfo = partsDict[item.part];
        const headerTitle = session.mode === 'mistakes'
          ? (item.testTitle + ' • ' + (pInfo ? pInfo.shortName : 'Part ' + item.part))
          : (pInfo ? pInfo.name : ('Part ' + item.part));
        htmlParts.push('<div class="part-sticky-header"><span>' + esc(headerTitle) + '</span></div>');
      }

      const opts = item.part === 2 ? ['A', 'B', 'C'] : ['A', 'B', 'C', 'D'];
      const chosen = session.userAnswers[item.key] || '';
      const isFlagged = session.flagged.has(item.key);
      const isChecked = session.checked.has(item.key);
      const isActive = session.activeItemKey === item.key;

      let correctAns = '';
      if (isChecked && session.correctCache[item.testId]) {
        correctAns = String(session.correctCache[item.testId][item.qNum] || '').toUpperCase();
      }
      const isRight = isChecked && correctAns && chosen === correctAns;
      const isWrong = isChecked && chosen && correctAns && chosen !== correctAns;

      let cardStateCls = '';
      if (isChecked) cardStateCls = isRight ? ' correct' : (isWrong ? ' incorrect' : '');
      else if (isFlagged) cardStateCls = ' flagged';

      const noteKey = item.testId + '__' + item.qNum;
      const savedNote = notesMap[noteKey] ? notesMap[noteKey].note : '';
      const noteOpen = session.openNoteKeys.has(item.key);

      htmlParts.push(''
        + '<div class="q-card' + cardStateCls + (isActive ? ' active-q' : '') + '" id="question-card-' + esc(item.key) + '" data-qkey="' + esc(item.key) + '">'
        + '  <div class="q-card-head">'
        + '    <div class="q-title">'
        + '      <span>Câu ' + item.qNum + '</span>'
        + (session.mode === 'mistakes'
          ? '<span class="badge badge-neutral">' + esc(item.testTitle) + ' • P' + item.part + '</span>'
          : '')
        + (chosen
          ? '<span class="badge badge-primary">Đã chọn: ' + esc(chosen) + '</span>'
          : '<span class="badge badge-neutral">Chưa chọn</span>')
        + (isChecked && correctAns
          ? (isRight
            ? '<span class="badge badge-success">Đúng</span>'
            : '<span class="badge badge-danger">Sai • Đáp án: ' + esc(correctAns) + '</span>')
          : '')
        + '    </div>'
        + '    <div class="flex items-center gap-2">'
        + (session.mode === 'mistakes'
          ? '<button type="button" class="mini-pill-btn btn-switch-media" data-test-id="' + esc(item.testId) + '" data-part="' + item.part + '" title="Mở tài liệu & audio của đề này">' + icon('book-open', 'icon-sm') + '</button>'
          : '')
        + (session.mode !== 'full' && !isChecked
          ? '<button type="button" class="mini-pill-btn btn-check-one" data-qkey="' + esc(item.key) + '" title="Kiểm tra câu này">Kiểm tra</button>'
          : '')
        + '      <button type="button" class="mini-pill-btn btn-toggle-note" data-qkey="' + esc(item.key) + '" title="Ghi chú câu này">' + icon('note', 'icon-sm') + '</button>'
        + '      <button type="button" class="mini-pill-btn btn-flag-q' + (isFlagged ? ' ab-active' : '') + '" data-qkey="' + esc(item.key) + '" aria-label="Cắm cờ câu ' + item.qNum + '">' + icon(isFlagged ? 'bookmark-filled' : 'bookmark', 'icon-sm') + '</button>'
        + '    </div>'
        + '  </div>'
        + '  <div class="q-options-grid cols-' + opts.length + '">'
        + opts.map(function (opt) {
          let cls = 'opt-btn';
          if (isChecked) {
            if (opt === correctAns) cls += ' correct-choice';
            else if (opt === chosen) cls += ' wrong-choice';
          } else if (chosen === opt) {
            cls += ' selected';
          }
          return '<button type="button" class="' + cls + '" data-opt-key="' + esc(item.key) + '" data-opt="' + opt + '" data-testid="opt-' + esc(item.key) + '-' + opt + '"' + (isChecked ? ' disabled' : '') + '>' + opt + '</button>';
        }).join('')
        + '  </div>'
        + (noteOpen
          ? '<div class="q-note-box">'
            + '  <textarea class="textarea q-note-input" data-note-test="' + esc(item.testId) + '" data-note-q="' + item.qNum + '" placeholder="Nhập ghi chú nhanh cho câu ' + item.qNum + '...">' + esc(savedNote) + '</textarea>'
            + '  <div class="flex items-center justify-between gap-2">'
            + '    <span class="text-xs text-muted">Tự động lưu vào Sổ tay.</span>'
            + '    <button type="button" class="btn btn-primary btn-sm btn-save-qnote" data-qkey="' + esc(item.key) + '" data-note-test="' + esc(item.testId) + '" data-note-q="' + item.qNum + '">Lưu ghi chú</button>'
            + '  </div>'
            + '</div>'
          : '')
        + '</div>');
    }

    container.innerHTML = htmlParts.join('');

    // Attach listeners
    container.querySelectorAll('[data-opt-key]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const key = btn.getAttribute('data-opt-key');
        const opt = btn.getAttribute('data-opt');
        selectExamAnswer(key, opt);
      });
    });

    container.querySelectorAll('.btn-flag-q').forEach(function (btn) {
      btn.addEventListener('click', function () {
        toggleFlag(btn.getAttribute('data-qkey'));
      });
    });

    container.querySelectorAll('.btn-check-one').forEach(function (btn) {
      btn.addEventListener('click', function () {
        checkSingleQuestion(btn.getAttribute('data-qkey'));
      });
    });

    container.querySelectorAll('.btn-toggle-note').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const key = btn.getAttribute('data-qkey');
        if (session.openNoteKeys.has(key)) session.openNoteKeys.delete(key);
        else session.openNoteKeys.add(key);
        renderExamQuestionsList();
      });
    });

    container.querySelectorAll('.btn-save-qnote').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const key = btn.getAttribute('data-qkey');
        const tid = btn.getAttribute('data-note-test');
        const qn = parseInt(btn.getAttribute('data-note-q'), 10);
        const card = document.getElementById('question-card-' + key);
        const ta = card ? card.querySelector('.q-note-input') : null;
        if (ta) {
          global.ToeicStorage.saveNote(tid, qn, { note: ta.value });
          showToast('Đã lưu ghi chú cho câu ' + qn, 'success');
        }
      });
    });

    container.querySelectorAll('.btn-switch-media').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const tid = btn.getAttribute('data-test-id');
        const p = parseInt(btn.getAttribute('data-part'), 10);
        switchMistakeMediaToTest(tid, p);
        setExamMobilePane('media');
      });
    });
  }

  function switchMistakeMediaToTest(tid, part) {
    const session = appState.exam;
    if (!session) return;
    const tObj = global.ToeicData.getTestById(tid);
    if (!tObj) return;
    session.activeMediaTestId = tid;
    global.MediaViewer.updateOptions({
      audioPath: tObj.audio,
      lcPdf: tObj.lcPdf,
      rcPdf: tObj.rcPdf,
      initialTab: part <= 4 ? 'lc' : 'rc',
      title: tObj.title
    });
  }

  function updateQuestionCardInPlace(itemKey) {
    const session = appState.exam;
    if (!session || !itemKey) return;
    if (session.qFilter !== 'all') {
      renderExamQuestionsList();
      return;
    }
    const item = session.questions.find(function (q) { return q.key === itemKey; });
    const card = document.getElementById('question-card-' + itemKey);
    if (!item || !card) {
      renderExamQuestionsList();
      return;
    }

    const opts = item.part === 2 ? ['A', 'B', 'C'] : ['A', 'B', 'C', 'D'];
    const chosen = session.userAnswers[item.key] || '';
    const isFlagged = session.flagged.has(item.key);
    const isChecked = session.checked.has(item.key);
    const isActive = session.activeItemKey === item.key;

    let correctAns = '';
    if (isChecked && session.correctCache[item.testId]) {
      correctAns = String(session.correctCache[item.testId][item.qNum] || '').toUpperCase();
    }
    const isRight = isChecked && correctAns && chosen === correctAns;
    const isWrong = isChecked && chosen && correctAns && chosen !== correctAns;

    card.className = 'q-card'
      + (isChecked ? (isRight ? ' correct' : (isWrong ? ' incorrect' : '')) : (isFlagged ? ' flagged' : ''))
      + (isActive ? ' active-q' : '');

    // Update status badges in title
    const titleEl = card.querySelector('.q-title');
    if (titleEl) {
      titleEl.innerHTML = ''
        + '<span>Câu ' + item.qNum + '</span>'
        + (session.mode === 'mistakes'
          ? '<span class="badge badge-neutral">' + esc(item.testTitle) + ' • P' + item.part + '</span>'
          : '')
        + (chosen
          ? '<span class="badge badge-primary">Đã chọn: ' + esc(chosen) + '</span>'
          : '<span class="badge badge-neutral">Chưa chọn</span>')
        + (isChecked && correctAns
          ? (isRight
            ? '<span class="badge badge-success">Đúng</span>'
            : '<span class="badge badge-danger">Sai • Đáp án: ' + esc(correctAns) + '</span>')
          : '');
    }

    const flagBtn = card.querySelector('.btn-flag-q');
    if (flagBtn) {
      flagBtn.classList.toggle('ab-active', isFlagged);
      flagBtn.innerHTML = icon(isFlagged ? 'bookmark-filled' : 'bookmark', 'icon-sm');
    }

    const checkBtn = card.querySelector('.btn-check-one');
    if (checkBtn && isChecked) {
      checkBtn.remove();
    }

    card.querySelectorAll('[data-opt-key]').forEach(function (btn) {
      const opt = btn.getAttribute('data-opt');
      let cls = 'opt-btn';
      if (isChecked) {
        if (opt === correctAns) cls += ' correct-choice';
        else if (opt === chosen) cls += ' wrong-choice';
        btn.disabled = true;
      } else {
        if (chosen === opt) cls += ' selected';
        btn.disabled = false;
      }
      btn.className = cls;
    });
  }

  async function checkSingleQuestion(itemKey) {
    const session = appState.exam;
    if (!session || session.checked.has(itemKey)) return;
    const item = session.questions.find(function (q) { return q.key === itemKey; });
    if (!item) return;

    if (!session.userAnswers[itemKey]) {
      showToast('Hãy chọn 1 đáp án trước khi kiểm tra.', 'warn');
      return;
    }

    if (!session.correctCache[item.testId]) {
      const tObj = global.ToeicData.getTestById(item.testId);
      const loaded = tObj ? await global.ToeicData.loadTestAnswers(tObj) : null;
      if (!loaded) {
        showToast('Không thể tải bộ đáp án chuẩn để kiểm tra.', 'error');
        return;
      }
      session.correctCache[item.testId] = loaded;
    }

    session.checked.add(itemKey);
    updateQuestionCardInPlace(itemKey);
  }

  function selectExamAnswer(itemKey, opt) {
    const session = appState.exam;
    if (!session || session.checked.has(itemKey)) return;

    const prevActive = session.activeItemKey;
    session.activeItemKey = itemKey;

    const item = session.questions.find(function (q) { return q.key === itemKey; });
    if (!item) return;
    if (item.part === 2 && opt === 'D') return;

    if (session.userAnswers[itemKey] === opt && !session.instantCheck) {
      delete session.userAnswers[itemKey];
    } else {
      session.userAnswers[itemKey] = opt;
    }

    if (session.mode === 'full') {
      global.ToeicStorage.safeSet('toeic_exam_answers_' + session.testId, JSON.stringify(session.userAnswers));
    }

    updateExamAnsweredBadge();
    if (prevActive && prevActive !== itemKey) {
      const prevCard = document.getElementById('question-card-' + prevActive);
      if (prevCard) prevCard.classList.remove('active-q');
    }

    if (session.instantCheck && session.userAnswers[itemKey]) {
      checkSingleQuestion(itemKey);
    } else {
      updateQuestionCardInPlace(itemKey);
    }
  }

  function toggleFlag(itemKey) {
    const session = appState.exam;
    if (!session || !itemKey) return;
    if (session.flagged.has(itemKey)) session.flagged.delete(itemKey);
    else session.flagged.add(itemKey);

    if (session.mode === 'full') {
      global.ToeicStorage.safeSet('toeic_exam_flags_' + session.testId, JSON.stringify(Array.from(session.flagged)));
    }
    updateQuestionCardInPlace(itemKey);
  }

  function updateExamAnsweredBadge() {
    const session = appState.exam;
    const el = document.getElementById('exam-answered-badge');
    if (el && session) {
      el.textContent = Object.keys(session.userAnswers).length + '/' + session.questions.length;
    }
  }

  function focusQuestionCard(itemKey, scrollSmooth) {
    const session = appState.exam;
    if (!session) return;
    const prevActive = session.activeItemKey;
    session.activeItemKey = itemKey;
    const item = session.questions.find(function (q) { return q.key === itemKey; });
    if (item) {
      if (session.mode === 'mistakes' && session.activeMediaTestId !== item.testId) {
        switchMistakeMediaToTest(item.testId, item.part);
      } else {
        global.MediaViewer.setDocTab(item.part <= 4 ? 'lc' : 'rc');
      }
    }
    if (prevActive && prevActive !== itemKey) {
      const prevCard = document.getElementById('question-card-' + prevActive);
      if (prevCard) prevCard.classList.remove('active-q');
    }
    const card = document.getElementById('question-card-' + itemKey);
    if (card) {
      card.classList.add('active-q');
      card.scrollIntoView({ behavior: scrollSmooth ? 'smooth' : 'auto', block: 'center' });
    } else {
      renderExamQuestionsList();
      const reloaded = document.getElementById('question-card-' + itemKey);
      if (reloaded) reloaded.scrollIntoView({ behavior: scrollSmooth ? 'smooth' : 'auto', block: 'center' });
    }
  }

  function moveActiveQuestion(delta) {
    const session = appState.exam;
    if (!session || session.questions.length === 0) return;
    const idx = session.questions.findIndex(function (q) { return q.key === session.activeItemKey; });
    const curIdx = idx >= 0 ? idx : 0;
    const nextIdx = Math.max(0, Math.min(session.questions.length - 1, curIdx + delta));
    focusQuestionCard(session.questions[nextIdx].key, true);
  }

  function openExamMatrixModal() {
    const session = appState.exam;
    if (!session) return;
    const partsDict = getPartsDict();

    const groups = new Map();
    session.questions.forEach(function (q) {
      const gKey = session.mode === 'mistakes' ? (q.testId + ' • Part ' + q.part) : (partsDict[q.part] ? partsDict[q.part].shortName : ('Part ' + q.part));
      if (!groups.has(gKey)) groups.set(gKey, []);
      groups.get(gKey).push(q);
    });

    let bodyHtml = '<div class="flex items-center gap-3 flex-wrap text-xs font-bold">'
      + '<span class="badge badge-primary">Đã chọn</span>'
      + '<span class="badge badge-amber">Đánh dấu</span>'
      + '<span class="badge badge-neutral">Chưa chọn</span>'
      + '</div>';

    groups.forEach(function (items, label) {
      bodyHtml += '<div>'
        + '<h4 style="margin:0 0 8px;font-size:13px;font-weight:800;">' + esc(label) + '</h4>'
        + '<div class="matrix-grid">'
        + items.map(function (item) {
          const isFlag = session.flagged.has(item.key);
          const hasAns = Boolean(session.userAnswers[item.key]);
          const cls = 'matrix-cell' + (isFlag ? ' flagged' : (hasAns ? ' answered' : ''));
          return '<button type="button" class="' + cls + '" id="matrix-btn-' + esc(item.key) + '" data-matrix-key="' + esc(item.key) + '">' + item.qNum + '</button>';
        }).join('')
        + '</div>'
        + '</div>';
    });

    openModal({
      title: 'Ma trận ' + session.questions.length + ' câu hỏi',
      wide: true,
      bodyHtml: bodyHtml,
      onMount: function (card, close) {
        card.querySelectorAll('[data-matrix-key]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            const key = btn.getAttribute('data-matrix-key');
            close();
            if (session.mobilePane === 'media') {
              setExamMobilePane('split');
            }
            focusQuestionCard(key, true);
          });
        });
      }
    });
  }

  function openExamSubmitModal() {
    const session = appState.exam;
    if (!session) return;
    const total = session.questions.length;
    const answered = Object.keys(session.userAnswers).length;
    const unanswered = total - answered;

    const bodyHtml = ''
      + '<div class="card" style="background:var(--bg-surface-alt);">'
      + '  <div class="flex items-center justify-between mb-2"><span class="text-sm text-muted">Đã hoàn thành:</span><strong style="color:var(--success-text);">' + answered + ' / ' + total + ' câu</strong></div>'
      + '  <div class="flex items-center justify-between mb-2"><span class="text-sm text-muted">Chưa chọn đáp án:</span><strong style="color:var(--danger-text);">' + unanswered + ' câu</strong></div>'
      + '  <div class="flex items-center justify-between"><span class="text-sm text-muted">' + (session.mode === 'full' ? 'Thời gian còn lại:' : 'Thời gian đã làm:') + '</span><strong>' + (session.mode === 'full' ? formatDurationMMSS(session.secondsLeft) : formatDurationMMSS(session.elapsedSeconds)) + '</strong></div>'
      + '</div>';

    openModal({
      title: 'Xác nhận nộp bài?',
      bodyHtml: bodyHtml,
      footerHtml: ''
        + '<button type="button" class="btn btn-secondary" id="submit-cancel-btn">Tiếp tục làm bài</button>'
        + '<button type="button" class="btn btn-success" id="submit-confirm-btn" data-testid="exam-confirm-submit">Nộp bài ngay</button>',
      onMount: function (card, close) {
        card.querySelector('#submit-cancel-btn').addEventListener('click', close);
        card.querySelector('#submit-confirm-btn').addEventListener('click', function () {
          close();
          executeExamSubmit();
        });
      }
    });
  }

  async function executeExamSubmit() {
    const session = appState.exam;
    if (!session) return;
    if (examTimerHandle) {
      clearInterval(examTimerHandle);
      examTimerHandle = null;
    }

    // Load tất cả đáp án cần thiết và kiểm tra fail-safe
    const neededTestIds = Array.from(new Set(session.questions.map(function (q) { return q.testId; })));
    const answersByTest = {};

    for (let i = 0; i < neededTestIds.length; i++) {
      const tid = neededTestIds[i];
      const tObj = global.ToeicData.getTestById(tid);
      const ans = session.correctCache[tid] || (tObj ? await global.ToeicData.loadTestAnswers(tObj) : null);
      if (!ans || typeof ans !== 'object' || Object.keys(ans).length === 0) {
        openModal({
          title: 'Lỗi tải bộ đáp án chuẩn',
          bodyHtml: '<p style="margin:0;color:var(--danger-text);font-weight:700;">Không thể tải bộ đáp án cho "' + esc(tid) + '". Hệ thống đã HỦY chấm điểm để tránh lưu kết quả 0 điểm sai lệch.</p><p class="text-sm text-muted" style="margin:8px 0 0;">Vui lòng kiểm tra lại kết nối máy chủ hoặc sử dụng bản HTML độc lập đã nhúng sẵn đáp án.</p>',
          footerHtml: '<button type="button" class="btn btn-primary" id="err-ans-ok">Đã hiểu</button>',
          onMount: function (card, close) {
            card.querySelector('#err-ans-ok').addEventListener('click', close);
          }
        });
        return;
      }
      answersByTest[tid] = ans;
    }

    const timeSpentSeconds = session.mode === 'full'
      ? Math.max(1, (120 * 60) - (session.secondsLeft || 0))
      : Math.max(1, session.elapsedSeconds || 1);
    const studyMinutes = Math.max(1, Math.round(timeSpentSeconds / 60));
    const answeredCount = Object.keys(session.userAnswers).length;

    if (session.mode === 'full') {
      const correctAnswers = answersByTest[session.testId];
      const scoreResult = global.ToeicScore.calculateToeicScore(session.userAnswers, correctAnswers);
      const nowIso = new Date().toISOString();

      const finalReport = {
        testId: session.testId,
        title: session.title,
        submittedAt: nowIso,
        timeSpentSeconds: timeSpentSeconds,
        userAnswers: Object.assign({}, session.userAnswers),
        correctAnswers: correctAnswers,
        score: scoreResult
      };

      global.ToeicData.saveTestResult(session.testId, finalReport);
      const attempt = global.ToeicStorage.addAttempt({
        testId: session.testId,
        title: session.title,
        mode: 'full',
        parts: [1, 2, 3, 4, 5, 6, 7],
        submittedAt: nowIso,
        timeSpentSeconds: timeSpentSeconds,
        score: scoreResult,
        userAnswers: finalReport.userAnswers,
        correctAnswers: correctAnswers
      });

      global.ToeicStorage.recordMistakesFromAttempt(session.testId, session.userAnswers, correctAnswers);
      global.ToeicStorage.recordDailyStudy({ questions: answeredCount, minutes: studyMinutes });

      global.ToeicStorage.safeRemove('toeic_exam_answers_' + session.testId);
      global.ToeicStorage.safeRemove('toeic_exam_flags_' + session.testId);
      global.ToeicStorage.safeRemove('toeic_exam_time_' + session.testId);

      navigate('result', { test: session.testId, attempt: attempt.id });
      return;
    }

    // Mode 'part' hoặc 'mistakes'
    const practiceCorrectMap = {};
    session.questions.forEach(function (q) {
      const testAns = answersByTest[q.testId];
      practiceCorrectMap[q.key] = testAns ? testAns[q.qNum] : '';
    });

    const practiceScore = global.ToeicScore.calculatePracticeScore(session.questions, session.userAnswers, practiceCorrectMap);
    const nowIso = new Date().toISOString();

    const attempt = global.ToeicStorage.addAttempt({
      testId: session.testId,
      title: session.title,
      mode: session.mode,
      parts: session.selectedParts || Array.from(new Set(session.questions.map(function (q) { return q.part; }))),
      submittedAt: nowIso,
      timeSpentSeconds: timeSpentSeconds,
      questionsMeta: session.questions,
      score: practiceScore,
      userAnswers: Object.assign({}, session.userAnswers),
      correctAnswers: practiceCorrectMap
    });

    global.ToeicStorage.recordMistakesFromAttempt(session.testId, session.userAnswers, practiceCorrectMap);
    global.ToeicStorage.recordDailyStudy({ questions: answeredCount, minutes: studyMinutes });

    navigate('result', { test: session.testId, attempt: attempt.id });
  }

  // ===================== VIEW 3: RESULT =====================
  function findTargetAttempt(params) {
    const history = getSafeHistory();
    if (params.attempt) {
      const found = history.find(function (h) { return h && h.id === params.attempt; });
      if (found) return found;
    }
    if (params.test) {
      const byTest = history.find(function (h) { return h && h.testId === params.test; });
      if (byTest) return byTest;
      const legacy = global.ToeicData.getTestProgress(params.test);
      if (legacy && legacy.score) {
        return {
          id: '',
          testId: params.test,
          title: legacy.title || params.test,
          mode: 'full',
          submittedAt: legacy.submittedAt,
          timeSpentSeconds: legacy.timeSpentSeconds,
          score: legacy.score,
          userAnswers: legacy.userAnswers || {},
          correctAnswers: legacy.correctAnswers || {}
        };
      }
    }
    return null;
  }

  function renderFallbackView(title, message, actions) {
    const btnsHtml = (actions || []).map(function (act, idx) {
      return '<button type="button" class="btn ' + (act.primary ? 'btn-primary' : 'btn-outline') + '" data-fb-act="' + idx + '">' + esc(act.label) + '</button>';
    }).join('');

    renderShell('dashboard', ''
      + '<div class="card" style="max-width:560px;margin:24px auto;text-align:center;padding:32px 20px;" data-testid="fallback-view">'
      + '  <div style="color:var(--amber);margin-bottom:12px;">' + icon('info', 'icon-xl') + '</div>'
      + '  <h2 style="margin:0 0 8px;font-size:20px;font-weight:800;">' + esc(title) + '</h2>'
      + '  <p class="text-sm text-muted" style="margin:0 0 20px;">' + esc(message) + '</p>'
      + '  <div class="flex flex-wrap gap-2" style="justify-content:center;">' + btnsHtml + '</div>'
      + '</div>');

    appState.rootEl.querySelectorAll('[data-fb-act]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const idx = parseInt(btn.getAttribute('data-fb-act'), 10);
        if (actions[idx] && typeof actions[idx].action === 'function') actions[idx].action();
      });
    });
  }

  function renderResult(params) {
    const attempt = findTargetAttempt(params || {});
    const testId = (params && params.test) || (attempt && attempt.testId) || '';
    const testObj = testId ? global.ToeicData.getTestById(testId) : null;

    if (!attempt || !attempt.score) {
      const fbActions = [
        { label: 'Về Tổng quan', action: function () { navigate('dashboard'); }, primary: !testObj }
      ];
      if (testObj) {
        fbActions.unshift({
          label: 'Bắt đầu làm ' + testObj.title,
          action: function () { navigate('exam', { test: testObj.id, mode: 'full' }); },
          primary: true
        });
      }
      renderFallbackView(
        'Chưa có dữ liệu kết quả',
        testObj
          ? ('Bạn chưa hoàn thành bài thi "' + testObj.title + '" hoặc kết quả đã bị xóa.')
          : 'Không tìm thấy thông tin bài thi hoặc kết quả bạn yêu cầu.',
        fbActions
      );
      return;
    }

    const score = attempt.score;
    const isFull = (!attempt.mode || attempt.mode === 'full') && score.totalScaled !== undefined;
    document.title = 'Kết quả: ' + (attempt.title || testId) + ' - TOEIC Master';

    let evalText = '';
    if (isFull) {
      if (score.totalScaled >= 850) evalText = 'Xuất sắc! Trình độ cấp cao (CEFR C1), sẵn sàng giao tiếp & làm việc quốc tế.';
      else if (score.totalScaled >= 750) evalText = 'Rất tốt! Đạt trình độ chuyên nghiệp (CEFR B2).';
      else if (score.totalScaled >= 600) evalText = 'Tốt! Đạt chuẩn đầu ra Đại học và yêu cầu tuyển dụng phổ biến (CEFR B1–B2).';
      else if (score.totalScaled >= 450) evalText = 'Trung bình khá. Cần củng cố thêm vốn từ và tốc độ đọc hiểu.';
      else evalText = 'Cần luyện thêm! Hãy xem lại các câu sai trong Sổ tay để cải thiện nhanh.';
    } else {
      evalText = 'Bạn đã trả lời đúng ' + score.correct + '/' + score.total + ' câu (' + score.accuracyPct + '%).';
    }

    const timeSpent = Number(attempt.timeSpentSeconds) || 0;
    const timeMin = Math.floor(timeSpent / 60);
    const timeSec = timeSpent % 60;

    // Lịch sử các lần thi của đề này
    const sameTestHistory = getSafeHistory().filter(function (h) {
      return h && h.testId === attempt.testId;
    }).slice(0, 8);

    // Đếm câu sai trong attempt này
    const wrongItemsInAttempt = [];
    const uMap = attempt.userAnswers || {};
    const cMap = attempt.correctAnswers || {};
    if (isFull) {
      for (let q = 1; q <= 200; q++) {
        const u = String(uMap[q] || '').toUpperCase();
        const c = String(cMap[q] || '').toUpperCase();
        if (u && c && u !== c) wrongItemsInAttempt.push(attempt.testId + '__' + q);
      }
    } else if (Array.isArray(attempt.questionsMeta)) {
      attempt.questionsMeta.forEach(function (qm) {
        const u = String(uMap[qm.key] || '').toUpperCase();
        const c = String(cMap[qm.key] || '').toUpperCase();
        if (u && c && u !== c) wrongItemsInAttempt.push(qm.testId + '__' + qm.qNum);
      });
    }

    const partCardsHtml = [];
    for (let p = 1; p <= 7; p++) {
      const pStat = score.partStats && score.partStats[p];
      if (!pStat || pStat.total === 0) continue;
      const pct = Math.round((pStat.correct / pStat.total) * 100);
      const barColor = pct < 60 ? 'var(--danger)' : (pct < 80 ? 'var(--amber)' : 'var(--success)');
      partCardsHtml.push(''
        + '<div class="card" style="background:var(--bg-surface-alt);">'
        + '  <div class="flex items-center justify-between gap-2 mb-2">'
        + '    <div><span class="text-xs font-bold text-muted">' + esc(pStat.section) + '</span><h4 style="margin:0;font-size:14px;font-weight:800;">' + esc(pStat.name) + '</h4></div>'
        + '    <div style="text-align:right;"><strong style="font-size:16px;color:' + barColor + ';">' + pct + '%</strong><span class="text-xs text-muted" style="display:block;">' + pStat.correct + '/' + pStat.total + ' đúng</span></div>'
        + '  </div>'
        + '  <div class="progress-track"><div class="progress-fill" style="width:' + pct + '%;background:' + barColor + ';"></div></div>'
        + '  <div class="flex items-center justify-between text-xs text-muted mt-2">'
        + '    <span>Đúng: <strong>' + pStat.correct + '</strong></span>'
        + '    <span>Sai: <strong>' + pStat.incorrect + '</strong></span>'
        + '    <span>Chưa làm: <strong>' + pStat.unanswered + '</strong></span>'
        + '  </div>'
        + '</div>');
    }

    const bodyHtml = ''
      + '<section class="score-hero" data-testid="result-score-hero">'
      + '  <div class="score-hero-grid">'
      + '    <div>'
      + '      <span class="badge" style="background:rgba(255,255,255,0.14);color:#6EE7B7;">' + icon('check-circle', 'icon-sm') + ' ' + esc(attempt.title || testId) + '</span>'
      + '      <div class="mt-3">'
      + '        <span class="text-xs font-bold" style="color:#CBD5E1;text-transform:uppercase;">' + (isFull ? 'Tổng điểm TOEIC quy đổi' : 'Độ chính xác phiên luyện tập') + '</span>'
      + '        <div class="flex items-center gap-2 mt-2">'
      + '          <span class="score-big" data-testid="result-total-score">' + (isFull ? score.totalScaled : (score.accuracyPct + '%')) + '</span>'
      + '          <span style="font-size:20px;color:#94A3B8;font-weight:700;">' + (isFull ? '/ 990' : ('(' + score.correct + '/' + score.total + ')')) + '</span>'
      + '        </div>'
      + '        <p style="margin:10px 0 0;font-size:14px;color:#E2E8F0;">' + esc(evalText) + '</p>'
      + '      </div>'
      + '    </div>'
      + (isFull
        ? '<div class="score-sub-cards">'
          + '  <div class="score-sub-box"><span class="text-xs" style="color:#CBD5E1;">LISTENING</span><div class="font-mono" style="font-size:28px;font-weight:800;margin:4px 0;">' + score.lcScaled + '</div><span class="badge badge-success">' + score.lcCorrect + '/100 đúng</span></div>'
          + '  <div class="score-sub-box"><span class="text-xs" style="color:#CBD5E1;">READING</span><div class="font-mono" style="font-size:28px;font-weight:800;margin:4px 0;">' + score.rcScaled + '</div><span class="badge badge-success">' + score.rcCorrect + '/100 đúng</span></div>'
          + '</div>'
        : '<div class="score-sub-cards">'
          + '  <div class="score-sub-box"><span class="text-xs" style="color:#CBD5E1;">CÂU ĐÚNG</span><div class="font-mono" style="font-size:28px;font-weight:800;color:#6EE7B7;">' + score.correct + '</div></div>'
          + '  <div class="score-sub-box"><span class="text-xs" style="color:#CBD5E1;">CÂU SAI</span><div class="font-mono" style="font-size:28px;font-weight:800;color:#FCA5A5;">' + score.incorrect + '</div></div>'
          + '</div>')
      + '  </div>'
      + '  <div class="flex flex-wrap justify-between gap-2 text-xs mt-3" style="padding-top:14px;border-top:1px solid rgba(255,255,255,0.14);color:#CBD5E1;">'
      + '    <span>Ngày nộp: ' + esc(formatDateVN(attempt.submittedAt)) + '</span>'
      + '    <span>Thời gian làm: ' + timeMin + ' phút ' + timeSec + ' giây</span>'
      + '  </div>'
      + '</section>'

      + '<section class="flex flex-wrap gap-3">'
      + '  <button type="button" class="btn btn-primary" id="res-btn-review" data-testid="result-review-btn">' + icon('eye', 'icon-sm') + '<span>Xem lại đáp án & Giải thích</span></button>'
      + (wrongItemsInAttempt.length > 0
        ? '<button type="button" class="btn btn-amber" id="res-btn-retry-wrong">' + icon('refresh', 'icon-sm') + '<span>Luyện lại ' + wrongItemsInAttempt.length + ' câu sai</span></button>'
        : '')
      + (testObj
        ? '<button type="button" class="btn btn-outline" id="res-btn-retake">' + icon('bolt', 'icon-sm') + '<span>Làm lại bài này</span></button>'
        : '')
      + '  <button type="button" class="btn btn-secondary" id="res-btn-home">' + icon('home', 'icon-sm') + '<span>Về Tổng quan</span></button>'
      + '</section>'

      + '<section class="card">'
      + '  <h3 style="margin:0 0 14px;font-size:17px;font-weight:800;">Phân tích chi tiết theo Part</h3>'
      + '  <div class="parts-grid">' + partCardsHtml.join('') + '</div>'
      + '</section>'

      + (sameTestHistory.length > 0
        ? '<section class="card">'
          + '  <h3 style="margin:0 0 12px;font-size:16px;font-weight:800;">Lịch sử các lần làm bài này</h3>'
          + '  <div class="flex flex-col gap-2">'
          + sameTestHistory.map(function (h) {
            const sc = h.score && h.score.totalScaled !== undefined ? (h.score.totalScaled + ' / 990') : ((h.score ? h.score.accuracyPct : 0) + '%');
            return '<div class="flex items-center justify-between gap-2" style="padding:10px 12px;border-radius:10px;background:var(--bg-surface-alt);">'
              + '<div><strong class="text-sm">' + esc(formatDateVN(h.submittedAt)) + '</strong> <span class="badge badge-neutral">' + esc(h.mode || 'full') + '</span></div>'
              + '<div class="flex items-center gap-2"><strong class="font-mono">' + esc(sc) + '</strong>'
              + '<button type="button" class="btn btn-secondary btn-sm" data-open-attempt="' + esc(h.id) + '" data-open-test="' + esc(h.testId) + '">Xem</button></div>'
              + '</div>';
          }).join('')
          + '  </div>'
          + '</section>'
        : '');

    renderShell('dashboard', bodyHtml);

    appState.rootEl.querySelector('#res-btn-review').addEventListener('click', function () {
      navigate('review', { test: attempt.testId, attempt: attempt.id });
    });
    const btnRetryWrong = appState.rootEl.querySelector('#res-btn-retry-wrong');
    if (btnRetryWrong) {
      btnRetryWrong.addEventListener('click', function () {
        navigate('exam', { mode: 'mistakes', test: attempt.testId, keys: wrongItemsInAttempt.join(',') });
      });
    }
    const btnRetake = appState.rootEl.querySelector('#res-btn-retake');
    if (btnRetake) {
      btnRetake.addEventListener('click', function () {
        navigate('exam', { test: testObj.id, mode: 'full' });
      });
    }
    appState.rootEl.querySelector('#res-btn-home').addEventListener('click', function () {
      navigate('dashboard');
    });
    appState.rootEl.querySelectorAll('[data-open-attempt]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        navigate('result', { test: btn.getAttribute('data-open-test'), attempt: btn.getAttribute('data-open-attempt') });
      });
    });
  }

  // ===================== VIEW 4: REVIEW =====================
  function renderReview(params) {
    clearExamRuntime();
    const attempt = findTargetAttempt(params || {});
    const testId = (params && params.test) || (attempt && attempt.testId) || '';
    const testObj = testId ? global.ToeicData.getTestById(testId) : null;

    if (!attempt || !attempt.score) {
      const fbActions = [
        { label: 'Về Tổng quan', action: function () { navigate('dashboard'); }, primary: !testObj }
      ];
      if (testObj) {
        fbActions.unshift({
          label: 'Làm bài ' + testObj.title,
          action: function () { navigate('exam', { test: testObj.id, mode: 'full' }); },
          primary: true
        });
      }
      renderFallbackView(
        'Chưa có bài làm để xem lại',
        'Bạn cần hoàn thành ít nhất 1 lần làm bài trước khi xem lại đáp án chi tiết.',
        fbActions
      );
      return;
    }

    const uMap = attempt.userAnswers || {};
    const cMap = attempt.correctAnswers || {};
    const items = [];

    if (Array.isArray(attempt.questionsMeta) && attempt.questionsMeta.length > 0) {
      attempt.questionsMeta.forEach(function (qm) {
        items.push({
          key: qm.key,
          testId: qm.testId,
          qNum: qm.qNum,
          part: qm.part,
          testTitle: qm.testTitle || qm.testId,
          userAns: String(uMap[qm.key] || '').trim().toUpperCase(),
          correctAns: String(cMap[qm.key] || '').trim().toUpperCase()
        });
      });
    } else {
      for (let q = 1; q <= 200; q++) {
        const pInfo = getPartInfo(q);
        items.push({
          key: String(q),
          testId: attempt.testId,
          qNum: q,
          part: pInfo ? pInfo.id : 1,
          testTitle: attempt.title || attempt.testId,
          userAns: String(uMap[q] || '').trim().toUpperCase(),
          correctAns: String(cMap[q] || '').trim().toUpperCase()
        });
      }
    }

    appState.review = {
      attempt: attempt,
      testObj: testObj || global.ToeicData.getTestById(items[0] ? items[0].testId : 'ETS_2024_1'),
      items: items,
      filter: 'all', // 'all' | 'incorrect' | 'correct' | 'unanswered' | 'bookmarked'
      mobilePane: 'split',
      openNoteKeys: new Set()
    };

    document.title = 'Xem lại: ' + (attempt.title || testId) + ' - TOEIC Master';

    let cCorrect = 0;
    let cIncorrect = 0;
    let cUnanswered = 0;
    items.forEach(function (it) {
      if (!it.userAns) cUnanswered++;
      else if (it.userAns === it.correctAns) cCorrect++;
      else cIncorrect++;
    });

    const mTest = appState.review.testObj || global.TOEIC_TESTS[0];
    const hasRevExpl = Boolean(mTest && (mTest.lcExplPdf || mTest.rcExplPdf));
    const initRevDoc = hasRevExpl ? 'explLc' : 'lc';

    appState.rootEl.innerHTML = ''
      + '<div class="workspace-shell" data-testid="review-workspace">'
      + '  <header class="workspace-header">'
      + '    <div class="workspace-title-group">'
      + '      <button type="button" class="icon-btn" id="rev-btn-back" title="Quay lại kết quả">' + icon('arrow-left', 'icon') + '</button>'
      + '      <div style="min-width:0;">'
      + '        <h1 class="workspace-title">' + esc(attempt.title || testId) + '</h1>'
      + '        <span class="workspace-subtitle">Đúng ' + cCorrect + ' • Sai ' + cIncorrect + ' • Trống ' + cUnanswered + '</span>'
      + '      </div>'
      + '    </div>'
      + '    <div class="workspace-header-actions">'
      + '      <button type="button" class="btn btn-secondary btn-sm" id="rev-btn-notebook">' + icon('book', 'icon-sm') + '<span>Sổ tay</span></button>'
      + '    </div>'
      + '  </header>'

      // Thanh điều khiển Mobile chuẩn APK cho màn Xem lại
      + '  <div class="mobile-pane-tabs apk-subbar" role="tablist">'
      + '    <div class="apk-doc-chips">'
      + '      <button type="button" class="apk-sub-chip' + (initRevDoc === 'lc' ? ' active' : '') + '" data-rev-doc="lc">Đề LC</button>'
      + '      <button type="button" class="apk-sub-chip" data-rev-doc="rc">Đề RC</button>'
      + (mTest && mTest.lcExplPdf ? '<button type="button" class="apk-sub-chip' + (initRevDoc === 'explLc' ? ' active' : '') + '" data-rev-doc="explLc">Giải LC</button>' : '')
      + (mTest && mTest.rcExplPdf ? '<button type="button" class="apk-sub-chip" data-rev-doc="explRc">Giải RC</button>' : '')
      + '    </div>'
      + '    <div class="apk-layout-chips">'
      + '      <button type="button" class="mobile-pane-tab apk-mode-chip active" data-rev-pane="split">Chia đôi</button>'
      + '      <button type="button" class="mobile-pane-tab apk-mode-chip" data-rev-pane="media">Chỉ Đề</button>'
      + '      <button type="button" class="mobile-pane-tab apk-mode-chip" data-rev-pane="omr">Đáp án</button>'
      + '    </div>'
      + '  </div>'

      + '  <div class="workspace-split mode-split" id="rev-workspace-split">'
      + '    <section class="pane-media" id="rev-pane-media"></section>'
      + '    <div class="pane-right-wrap">'
      + '      <div class="workspace-audio-dock" id="rev-audio-mount"></div>'
      + '      <section class="pane-omr" id="rev-pane-omr">'
      + '        <div class="filter-subbar">'
      + '          <div class="flex items-center gap-2">'
      + '            <button type="button" class="mini-pill-btn active" data-rev-filter="all">Tất cả (' + items.length + ')</button>'
      + '            <button type="button" class="mini-pill-btn" data-rev-filter="incorrect">Sai (' + cIncorrect + ')</button>'
      + '            <button type="button" class="mini-pill-btn" data-rev-filter="correct">Đúng (' + cCorrect + ')</button>'
      + '            <button type="button" class="mini-pill-btn" data-rev-filter="unanswered">Trống (' + cUnanswered + ')</button>'
      + '            <button type="button" class="mini-pill-btn" data-rev-filter="bookmarked">Đã lưu</button>'
      + '          </div>'
      + '        </div>'
      + '        <div class="questions-scroll" id="rev-questions-list"></div>'
      + '      </section>'
      + '    </div>'
      + '  </div>'
      + '</div>';

    function syncRevMobileDocBtns(activeTab) {
      appState.rootEl.querySelectorAll('[data-rev-doc]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-rev-doc') === activeTab);
      });
    }

    global.MediaViewer.mountDoc(appState.rootEl.querySelector('#rev-pane-media'), {
      lcPdf: mTest.lcPdf,
      rcPdf: mTest.rcPdf,
      lcExplPdf: mTest.lcExplPdf,
      rcExplPdf: mTest.rcExplPdf,
      initialTab: initRevDoc,
      title: mTest.title,
      onTabChange: syncRevMobileDocBtns
    });

    global.MediaViewer.mountAudio(appState.rootEl.querySelector('#rev-audio-mount'), {
      audioPath: mTest.audio,
      title: mTest.title + ' - Audio Nghe Lại'
    });

    appState.rootEl.querySelectorAll('[data-rev-doc]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const t = btn.getAttribute('data-rev-doc');
        global.MediaViewer.setDocTab(t);
        syncRevMobileDocBtns(t);
        if (appState.review.mobilePane === 'omr') {
          setRevMobilePane('split');
        }
      });
    });

    function setRevMobilePane(pane) {
      const next = pane || 'split';
      appState.review.mobilePane = next;
      const splitEl = document.getElementById('rev-workspace-split');
      if (splitEl) {
        splitEl.classList.remove('mode-split', 'mode-media', 'mode-omr');
        splitEl.classList.add('mode-' + next);
      }
      document.getElementById('rev-pane-media').classList.toggle('pane-hidden-mobile', next === 'omr');
      document.getElementById('rev-pane-omr').classList.toggle('pane-hidden-mobile', next === 'media');
      appState.rootEl.querySelectorAll('[data-rev-pane]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-rev-pane') === next);
      });
    }

    renderReviewQuestionsList();

    appState.rootEl.querySelector('#rev-btn-back').addEventListener('click', function () {
      navigate('result', { test: attempt.testId, attempt: attempt.id });
    });
    appState.rootEl.querySelector('#rev-btn-notebook').addEventListener('click', function () {
      navigate('notebook');
    });

    appState.rootEl.querySelectorAll('[data-rev-pane]').forEach(function (tabBtn) {
      tabBtn.addEventListener('click', function () {
        setRevMobilePane(tabBtn.getAttribute('data-rev-pane'));
      });
    });

    appState.rootEl.querySelectorAll('[data-rev-filter]').forEach(function (fBtn) {
      fBtn.addEventListener('click', function () {
        appState.review.filter = fBtn.getAttribute('data-rev-filter');
        appState.rootEl.querySelectorAll('[data-rev-filter]').forEach(function (b) {
          b.classList.toggle('active', b === fBtn);
        });
        renderReviewQuestionsList();
      });
    });
  }

  function renderReviewQuestionsList() {
    const container = document.getElementById('rev-questions-list');
    const rev = appState.review;
    if (!container || !rev) return;

    const notesMap = getSafeNotesMap();
    const mistakesMap = getSafeMistakesMap();

    const filtered = rev.items.filter(function (it) {
      const noteKey = it.testId + '__' + it.qNum;
      const isBookmarked = Boolean(notesMap[noteKey] && notesMap[noteKey].bookmarked);
      const status = !it.userAns ? 'unanswered' : (it.userAns === it.correctAns ? 'correct' : 'incorrect');
      if (rev.filter === 'all') return true;
      if (rev.filter === 'bookmarked') return isBookmarked;
      return status === rev.filter;
    });

    if (filtered.length === 0) {
      container.innerHTML = '<div style="text-align:center;padding:36px 12px;" class="text-muted text-sm">Không có câu hỏi nào trong mục lọc này.</div>';
      return;
    }

    container.innerHTML = filtered.map(function (it) {
      const opts = it.part === 2 ? ['A', 'B', 'C'] : ['A', 'B', 'C', 'D'];
      const status = !it.userAns ? 'unanswered' : (it.userAns === it.correctAns ? 'correct' : 'incorrect');
      const cardCls = status === 'correct' ? ' correct' : (status === 'incorrect' ? ' incorrect' : '');
      const noteKey = it.testId + '__' + it.qNum;
      const noteEntry = notesMap[noteKey] || { note: '', bookmarked: false };
      const mistakeEntry = mistakesMap[noteKey];
      const tObj = global.ToeicData.getTestById(it.testId);
      const hasExpl = tObj && (it.qNum <= 100 ? Boolean(tObj.lcExplPdf) : Boolean(tObj.rcExplPdf));

      const noteOpenMobile = Boolean(noteEntry.note) || (rev.openNoteKeys && rev.openNoteKeys.has(noteKey));

      return '<div class="q-card rev-q-card' + cardCls + (noteOpenMobile ? ' mobile-note-open' : '') + '" data-rev-item="' + esc(noteKey) + '">'
        + '  <div class="q-card-head">'
        + '    <div class="q-title">'
        + '      <span>Câu ' + it.qNum + '</span>'
        + '      <span class="badge badge-neutral desktop-only-inline-flex">Part ' + it.part + '</span>'
        + (status === 'correct'
          ? '<span class="badge badge-success">Đúng</span>'
          : (status === 'incorrect'
            ? '<span class="badge badge-danger">Sai</span>'
            : '<span class="badge badge-neutral">Trống</span>'))
        + '    </div>'
        + '    <div class="flex items-center gap-2">'
        + '      <button type="button" class="mini-pill-btn rev-jump-doc desktop-only-inline-flex" data-test="' + esc(it.testId) + '" data-tab="' + (it.qNum <= 100 ? 'lc' : 'rc') + '">Đề</button>'
        + (hasExpl
          ? '<button type="button" class="mini-pill-btn rev-jump-doc desktop-only-inline-flex" data-test="' + esc(it.testId) + '" data-tab="' + (it.qNum <= 100 ? 'explLc' : 'explRc') + '">Giải</button>'
          : '')
        + '      <button type="button" class="mini-pill-btn rev-btn-bookmark' + (noteEntry.bookmarked ? ' ab-active' : '') + '" data-test="' + esc(it.testId) + '" data-q="' + it.qNum + '" title="Bookmark">' + icon(noteEntry.bookmarked ? 'bookmark-filled' : 'bookmark', 'icon-sm') + '</button>'
        + '      <button type="button" class="mini-pill-btn rev-mobile-note-toggle mobile-only-inline-flex' + (noteOpenMobile ? ' active' : '') + '" data-note-key="' + esc(noteKey) + '" title="Ghi chú">' + icon('edit', 'icon-sm') + '</button>'
        + '      <button type="button" class="mini-pill-btn rev-add-fc-mini mobile-only-inline-flex" data-test="' + esc(it.testId) + '" data-part="' + it.part + '" data-q="' + it.qNum + '" title="Thêm Flashcard">' + icon('plus', 'icon-sm') + '</button>'
        + '    </div>'
        + '  </div>'
        + '  <div class="q-options-grid cols-' + opts.length + '">'
        + opts.map(function (opt) {
          let cls = 'opt-btn';
          let lbl = opt;
          if (opt === it.correctAns) {
            cls += ' correct-choice';
            lbl = opt;
          } else if (opt === it.userAns) {
            cls += ' wrong-choice';
            lbl = opt;
          }
          return '<div class="' + cls + '">' + lbl + '</div>';
        }).join('')
        + '  </div>'
        + '  <div class="flex items-center justify-between text-xs text-muted mt-2 desktop-only-flex">'
        + '    <span>Bạn chọn: <strong>' + esc(it.userAns || '—') + '</strong></span>'
        + '    <span>Đáp án chuẩn: <strong style="color:var(--success-text);">' + esc(it.correctAns || '?') + '</strong></span>'
        + '  </div>'
        + '  <div class="q-note-box rev-note-box">'
        + '    <textarea class="textarea rev-note-ta" data-test="' + esc(it.testId) + '" data-q="' + it.qNum + '" placeholder="Ghi chú từ vựng / cấu trúc ngữ pháp câu ' + it.qNum + '...">' + esc(noteEntry.note) + '</textarea>'
        + '    <div class="flex flex-wrap items-center justify-between gap-2">'
        + '      <div class="flex flex-wrap gap-2">'
        + '        <button type="button" class="btn btn-secondary btn-sm rev-add-fc" data-test="' + esc(it.testId) + '" data-part="' + it.part + '" data-q="' + it.qNum + '">' + icon('plus', 'icon-sm') + '<span>Flashcard</span></button>'
        + (mistakeEntry
          ? '<button type="button" class="btn ' + (mistakeEntry.mastered ? 'btn-success' : 'btn-outline') + ' btn-sm rev-toggle-mastered" data-key="' + esc(noteKey) + '">' + (mistakeEntry.mastered ? 'Đã khắc phục ✓' : 'Đánh dấu đã khắc phục') + '</button>'
          : '')
        + '      </div>'
        + '      <button type="button" class="btn btn-primary btn-sm rev-save-note" data-test="' + esc(it.testId) + '" data-q="' + it.qNum + '">Lưu ghi chú</button>'
        + '    </div>'
        + '  </div>'
        + '</div>';
    }).join('');

    // Listeners
    container.querySelectorAll('.rev-jump-doc').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const tid = btn.getAttribute('data-test');
        const tab = btn.getAttribute('data-tab');
        const t = global.ToeicData.getTestById(tid);
        if (t && appState.review && (!appState.review.testObj || appState.review.testObj.id !== t.id)) {
          appState.review.testObj = t;
          global.MediaViewer.updateOptions({
            audioPath: t.audio,
            lcPdf: t.lcPdf,
            rcPdf: t.rcPdf,
            lcExplPdf: t.lcExplPdf,
            rcExplPdf: t.rcExplPdf,
            initialTab: tab,
            title: t.title
          });
        } else {
          global.MediaViewer.setDocTab(tab);
        }
        document.getElementById('rev-pane-media').classList.remove('pane-hidden-mobile');
        document.getElementById('rev-pane-omr').classList.add('pane-hidden-mobile');
        appState.rootEl.querySelectorAll('[data-rev-pane]').forEach(function (b) {
          b.classList.toggle('active', b.getAttribute('data-rev-pane') === 'media');
        });
      });
    });

    container.querySelectorAll('.rev-btn-bookmark').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const tid = btn.getAttribute('data-test');
        const q = parseInt(btn.getAttribute('data-q'), 10);
        const curNotes = global.ToeicStorage.getNotes();
        const k = tid + '__' + q;
        const nextBk = !(curNotes[k] && curNotes[k].bookmarked);
        global.ToeicStorage.saveNote(tid, q, { bookmarked: nextBk });
        showToast(nextBk ? 'Đã thêm vào Bookmark' : 'Đã bỏ Bookmark', 'success');
        renderReviewQuestionsList();
      });
    });

    container.querySelectorAll('.rev-save-note').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const tid = btn.getAttribute('data-test');
        const q = parseInt(btn.getAttribute('data-q'), 10);
        const card = btn.closest('.q-card');
        const ta = card ? card.querySelector('.rev-note-ta') : null;
        if (ta) {
          global.ToeicStorage.saveNote(tid, q, { note: ta.value });
          showToast('Đã lưu ghi chú câu ' + q, 'success');
        }
      });
    });

    container.querySelectorAll('.rev-toggle-mastered').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const key = btn.getAttribute('data-key');
        global.ToeicStorage.toggleMistakeMastered(key);
        renderReviewQuestionsList();
      });
    });

    container.querySelectorAll('.rev-add-fc, .rev-add-fc-mini').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openFlashcardEditorModal({
          testId: btn.getAttribute('data-test'),
          part: parseInt(btn.getAttribute('data-part'), 10),
          qNum: parseInt(btn.getAttribute('data-q'), 10)
        });
      });
    });

    container.querySelectorAll('.rev-mobile-note-toggle').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const nk = btn.getAttribute('data-note-key');
        if (!rev.openNoteKeys) rev.openNoteKeys = new Set();
        if (rev.openNoteKeys.has(nk)) rev.openNoteKeys.delete(nk);
        else rev.openNoteKeys.add(nk);
        const card = btn.closest('.rev-q-card');
        if (card) {
          const isOpen = rev.openNoteKeys.has(nk);
          card.classList.toggle('mobile-note-open', isOpen);
          btn.classList.toggle('active', isOpen);
        }
      });
    });
  }

  // ===================== VIEW 5: NOTEBOOK =====================
  function renderNotebook() {
    document.title = 'Sổ tay câu sai & Bookmark - TOEIC Master';
    const mistakesMap = getSafeMistakesMap();
    const notesMap = getSafeNotesMap();

    const mergedMap = new Map();
    Object.values(mistakesMap).forEach(function (m) {
      if (!m || !m.key) return;
      mergedMap.set(m.key, {
        key: m.key,
        testId: m.testId,
        qNum: m.qNum,
        part: m.part,
        isMistake: true,
        userAnswer: m.userAnswer,
        correctAnswer: m.correctAnswer,
        wrongCount: m.wrongCount || 1,
        mastered: Boolean(m.mastered),
        note: '',
        bookmarked: false,
        updatedAt: m.updatedAt || ''
      });
    });

    Object.values(notesMap).forEach(function (n) {
      if (!n || !n.key) return;
      const existing = mergedMap.get(n.key);
      if (existing) {
        existing.note = n.note || '';
        existing.bookmarked = Boolean(n.bookmarked);
        if (n.updatedAt && (!existing.updatedAt || n.updatedAt > existing.updatedAt)) {
          existing.updatedAt = n.updatedAt;
        }
      } else {
        mergedMap.set(n.key, {
          key: n.key,
          testId: n.testId,
          qNum: n.qNum,
          part: n.part,
          isMistake: false,
          userAnswer: '',
          correctAnswer: '',
          wrongCount: 0,
          mastered: true,
          note: n.note || '',
          bookmarked: Boolean(n.bookmarked),
          updatedAt: n.updatedAt || ''
        });
      }
    });

    const allItems = Array.from(mergedMap.values()).sort(function (a, b) {
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });

    const qLower = appState.nbSearch.trim().toLowerCase();
    const filtered = allItems.filter(function (it) {
      if (appState.nbTestFilter !== 'all' && it.testId !== appState.nbTestFilter) return false;
      if (appState.nbPartFilter !== 'all' && String(it.part) !== appState.nbPartFilter) return false;
      if (appState.nbStatusFilter === 'need_review' && (!it.isMistake || it.mastered)) return false;
      if (appState.nbStatusFilter === 'mastered' && (!it.isMistake || !it.mastered)) return false;
      if (appState.nbStatusFilter === 'bookmarked' && !it.bookmarked) return false;
      if (qLower) {
        const hay = (it.testId + ' cau ' + it.qNum + ' part ' + it.part + ' ' + it.note).toLowerCase();
        if (hay.indexOf(qLower) === -1) return false;
      }
      return true;
    });

    const mistakeKeysToPractice = filtered.filter(function (it) { return it.isMistake; }).map(function (it) { return it.key; });

    const bodyHtml = ''
      + '<section class="card flex flex-wrap items-center justify-between gap-3">'
      + '  <div>'
      + '    <h2 style="margin:0;font-size:20px;font-weight:800;">Sổ tay câu sai & Ghi chú</h2>'
      + '    <p class="text-sm text-muted" style="margin:4px 0 0;">Tổng hợp các câu làm sai, bookmark và ghi chú cá nhân qua mọi đề thi.</p>'
      + '  </div>'
      + '  <button type="button" class="btn btn-primary" id="nb-practice-btn" data-testid="notebook-practice-btn"' + (mistakeKeysToPractice.length === 0 ? ' disabled' : '') + '>'
      +      icon('bolt', 'icon-sm') + '<span>Luyện lại tập câu này (' + mistakeKeysToPractice.length + ')</span>'
      + '  </button>'
      + '</section>'

      + '<section class="card grid-2">'
      + '  <div class="flex flex-wrap gap-2">'
      + '    <select id="nb-test-filter" class="select" style="flex:1;min-width:150px;">'
      + '      <option value="all">Tất cả các đề</option>'
      + global.TOEIC_TESTS.map(function (t) {
        return '<option value="' + t.id + '"' + (appState.nbTestFilter === t.id ? ' selected' : '') + '>' + esc(t.title) + '</option>';
      }).join('')
      + '    </select>'
      + '    <select id="nb-part-filter" class="select" style="width:130px;">'
      + '      <option value="all">Mọi Part</option>'
      + [1, 2, 3, 4, 5, 6, 7].map(function (p) {
        return '<option value="' + p + '"' + (appState.nbPartFilter === String(p) ? ' selected' : '') + '>Part ' + p + '</option>';
      }).join('')
      + '    </select>'
      + '  </div>'
      + '  <div class="flex flex-wrap gap-2">'
      + '    <select id="nb-status-filter" class="select" style="width:160px;">'
      + '      <option value="all"' + (appState.nbStatusFilter === 'all' ? ' selected' : '') + '>Mọi trạng thái</option>'
      + '      <option value="need_review"' + (appState.nbStatusFilter === 'need_review' ? ' selected' : '') + '>Cần ôn</option>'
      + '      <option value="mastered"' + (appState.nbStatusFilter === 'mastered' ? ' selected' : '') + '>Đã thuộc</option>'
      + '      <option value="bookmarked"' + (appState.nbStatusFilter === 'bookmarked' ? ' selected' : '') + '>Đã Bookmark</option>'
      + '    </select>'
      + '    <input type="text" id="nb-search-input" class="input" style="flex:1;min-width:160px;" placeholder="Tìm ghi chú, số câu..." value="' + esc(appState.nbSearch) + '"/>'
      + '  </div>'
      + '</section>'

      + '<section class="flex flex-col gap-3">'
      + (filtered.length > 0
        ? filtered.map(function (it) {
          const tObj = global.ToeicData.getTestById(it.testId);
          return '<article class="card" data-testid="notebook-item-' + esc(it.key) + '">'
            + '  <div class="flex flex-wrap items-center justify-between gap-2 mb-2">'
            + '    <div class="flex flex-wrap items-center gap-2">'
            + '      <span class="badge badge-primary">' + esc(tObj ? tObj.title : it.testId) + '</span>'
            + '      <span class="badge badge-neutral">Part ' + it.part + ' • Câu ' + it.qNum + '</span>'
            + (it.isMistake
              ? (it.mastered
                ? '<span class="badge badge-success">Đã thuộc</span>'
                : '<span class="badge badge-danger">Sai ' + it.wrongCount + ' lần</span>')
              : '')
            + (it.bookmarked ? '<span class="badge badge-amber">Bookmark</span>' : '')
            + '    </div>'
            + '    <div class="flex items-center gap-2">'
            + (it.isMistake
              ? '<button type="button" class="btn btn-sm ' + (it.mastered ? 'btn-success' : 'btn-outline') + ' nb-toggle-mastered" data-key="' + esc(it.key) + '">'
                + (it.mastered ? 'Đã thuộc ✓' : 'Đánh dấu đã thuộc') + '</button>'
              : '')
            + '      <button type="button" class="btn btn-secondary btn-sm nb-add-fc" data-test="' + esc(it.testId) + '" data-part="' + it.part + '" data-q="' + it.qNum + '">+ Flashcard</button>'
            + '    </div>'
            + '  </div>'
            + (it.isMistake
              ? '<p class="text-sm" style="margin:6px 0;">Bạn từng chọn: <strong style="color:var(--danger-text);">' + esc(it.userAnswer || '—') + '</strong> • Đáp án chuẩn: <strong style="color:var(--success-text);">' + esc(it.correctAnswer || '?') + '</strong></p>'
              : '')
            + '  <div class="mt-2 flex flex-col gap-2">'
            + '    <textarea class="textarea nb-note-ta" data-test="' + esc(it.testId) + '" data-q="' + it.qNum + '" placeholder="Thêm ghi chú kiến thức cần nhớ...">' + esc(it.note) + '</textarea>'
            + '    <div class="flex justify-between items-center gap-2">'
            + '      <button type="button" class="btn btn-outline btn-sm nb-toggle-bk" data-test="' + esc(it.testId) + '" data-q="' + it.qNum + '" data-bk="' + (it.bookmarked ? '1' : '0') + '">' + (it.bookmarked ? 'Bỏ Bookmark' : 'Bookmark') + '</button>'
            + '      <button type="button" class="btn btn-primary btn-sm nb-save-note" data-test="' + esc(it.testId) + '" data-q="' + it.qNum + '">Lưu ghi chú</button>'
            + '    </div>'
            + '  </div>'
            + '</article>';
        }).join('')
        : '<div class="card" style="text-align:center;padding:36px 16px;">'
          + icon('book', 'icon-xl')
          + '<h4 style="margin:10px 0 4px;">Sổ tay đang trống hoặc không có kết quả phù hợp</h4>'
          + '<p class="text-sm text-muted" style="margin:0;">Các câu làm sai hoặc được Bookmark trong bài thi sẽ tự động xuất hiện tại đây.</p>'
          + '</div>')
      + '</section>';

    renderShell('notebook', bodyHtml);

    appState.rootEl.querySelector('#nb-test-filter').addEventListener('change', function (e) {
      appState.nbTestFilter = e.target.value;
      renderNotebook();
    });
    appState.rootEl.querySelector('#nb-part-filter').addEventListener('change', function (e) {
      appState.nbPartFilter = e.target.value;
      renderNotebook();
    });
    appState.rootEl.querySelector('#nb-status-filter').addEventListener('change', function (e) {
      appState.nbStatusFilter = e.target.value;
      renderNotebook();
    });
    appState.rootEl.querySelector('#nb-search-input').addEventListener('input', function (e) {
      const pos = e.target.selectionStart;
      appState.nbSearch = e.target.value;
      renderNotebook();
      const inp = document.getElementById('nb-search-input');
      if (inp) {
        inp.focus();
        try { inp.setSelectionRange(pos, pos); } catch (err) {}
      }
    });

    const btnPractice = appState.rootEl.querySelector('#nb-practice-btn');
    if (btnPractice) {
      btnPractice.addEventListener('click', function () {
        if (mistakeKeysToPractice.length === 0) return;
        navigate('exam', { mode: 'mistakes', keys: mistakeKeysToPractice.join(',') });
      });
    }

    appState.rootEl.querySelectorAll('.nb-toggle-mastered').forEach(function (btn) {
      btn.addEventListener('click', function () {
        global.ToeicStorage.toggleMistakeMastered(btn.getAttribute('data-key'));
        renderNotebook();
      });
    });

    appState.rootEl.querySelectorAll('.nb-save-note').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const card = btn.closest('article');
        const ta = card ? card.querySelector('.nb-note-ta') : null;
        if (ta) {
          global.ToeicStorage.saveNote(btn.getAttribute('data-test'), parseInt(btn.getAttribute('data-q'), 10), { note: ta.value });
          showToast('Đã lưu ghi chú!', 'success');
        }
      });
    });

    appState.rootEl.querySelectorAll('.nb-toggle-bk').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const curBk = btn.getAttribute('data-bk') === '1';
        global.ToeicStorage.saveNote(btn.getAttribute('data-test'), parseInt(btn.getAttribute('data-q'), 10), { bookmarked: !curBk });
        renderNotebook();
      });
    });

    appState.rootEl.querySelectorAll('.nb-add-fc').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openFlashcardEditorModal({
          testId: btn.getAttribute('data-test'),
          part: parseInt(btn.getAttribute('data-part'), 10),
          qNum: parseInt(btn.getAttribute('data-q'), 10)
        });
      });
    });
  }

  // ===================== VIEW 6: FLASHCARDS (SM-2) =====================
  function openFlashcardEditorModal(cardOrDefaults, onSaved) {
    const c = cardOrDefaults || {};
    const isEdit = Boolean(c.id);
    const bodyHtml = ''
      + '<div><label class="text-xs font-bold text-muted" style="display:block;margin-bottom:4px;">Từ vựng / Cụm từ *</label>'
      + '<input type="text" id="fc-inp-word" class="input" placeholder="Ví dụ: accommodate" value="' + esc(c.word || '') + '"/></div>'
      + '<div><label class="text-xs font-bold text-muted" style="display:block;margin-bottom:4px;">Nghĩa tiếng Việt *</label>'
      + '<input type="text" id="fc-inp-meaning" class="input" placeholder="Ví dụ: đáp ứng, điều chỉnh phù hợp" value="' + esc(c.meaning || '') + '"/></div>'
      + '<div><label class="text-xs font-bold text-muted" style="display:block;margin-bottom:4px;">Ví dụ ngữ cảnh</label>'
      + '<textarea id="fc-inp-example" class="textarea" placeholder="Câu ví dụ TOEIC...">' + esc(c.example || '') + '</textarea></div>'
      + '<div class="grid-2">'
      + '  <div><label class="text-xs font-bold text-muted" style="display:block;margin-bottom:4px;">Part liên quan</label>'
      + '  <select id="fc-inp-part" class="select">'
      + '    <option value="">Chung</option>'
      + [1, 2, 3, 4, 5, 6, 7].map(function (p) {
        return '<option value="' + p + '"' + (Number(c.part) === p ? ' selected' : '') + '>Part ' + p + '</option>';
      }).join('')
      + '  </select></div>'
      + '  <div><label class="text-xs font-bold text-muted" style="display:block;margin-bottom:4px;">Gắn Đề / Câu (tùy chọn)</label>'
      + '  <input type="text" id="fc-inp-ref" class="input" value="' + esc((c.testId || '') + (c.qNum ? (' #' + c.qNum) : '')) + '" readonly/></div>'
      + '</div>';

    openModal({
      title: isEdit ? 'Chỉnh sửa Flashcard' : 'Tạo Flashcard mới',
      bodyHtml: bodyHtml,
      footerHtml: ''
        + '<button type="button" class="btn btn-secondary" id="fc-cancel">Hủy</button>'
        + '<button type="button" class="btn btn-primary" id="fc-save" data-testid="fc-save-btn">Lưu thẻ</button>',
      onMount: function (card, close) {
        card.querySelector('#fc-cancel').addEventListener('click', close);
        card.querySelector('#fc-save').addEventListener('click', function () {
          const word = card.querySelector('#fc-inp-word').value.trim();
          const meaning = card.querySelector('#fc-inp-meaning').value.trim();
          const example = card.querySelector('#fc-inp-example').value.trim();
          const partVal = card.querySelector('#fc-inp-part').value;
          if (!word || !meaning) {
            showToast('Vui lòng nhập đầy đủ Từ vựng và Nghĩa.', 'warn');
            return;
          }
          global.ToeicStorage.upsertFlashcard({
            id: c.id || undefined,
            word: word,
            meaning: meaning,
            example: example,
            part: partVal ? parseInt(partVal, 10) : null,
            testId: c.testId || null,
            qNum: c.qNum || null
          });
          close();
          showToast(isEdit ? 'Đã cập nhật Flashcard!' : 'Đã thêm Flashcard mới!', 'success');
          if (typeof onSaved === 'function') onSaved();
          else if (appState.currentView === 'flashcards') renderFlashcards();
        });
      }
    });
  }

  function renderFlashcards() {
    document.title = 'Flashcards Từ vựng SM-2 - TOEIC Master';
    const allCards = getSafeFlashcards();
    const nowMs = Date.now();
    const dueCards = allCards.filter(function (c) { return (Number(c.dueAt) || 0) <= nowMs; });
    const masteredCards = allCards.filter(function (c) { return (Number(c.box) || 0) >= 3; });

    const queueCards = appState.fcReviewAllMode ? allCards : dueCards;
    const currentCard = queueCards.length > 0 ? queueCards[0] : null;

    const qLower = appState.fcSearch.trim().toLowerCase();
    const listFiltered = allCards.filter(function (c) {
      if (appState.fcPartFilter !== 'all' && String(c.part || '') !== appState.fcPartFilter) return false;
      if (appState.fcDueOnly && (Number(c.dueAt) || 0) > nowMs) return false;
      if (qLower) {
        const hay = (c.word + ' ' + c.meaning + ' ' + (c.example || '')).toLowerCase();
        if (hay.indexOf(qLower) === -1) return false;
      }
      return true;
    });

    let tabBody = '';
    if (appState.fcTab === 'review') {
      if (currentCard) {
        tabBody = ''
          + '<div class="flashcard-stage">'
          + '  <div class="flex items-center justify-between gap-2">'
          + '    <span class="text-sm font-bold text-muted">' + (appState.fcReviewAllMode ? ('Đang ôn tự do • Còn ' + queueCards.length + ' thẻ') : ('Cần ôn hôm nay: ' + dueCards.length + ' thẻ')) + '</span>'
          + '    <label class="text-xs font-bold flex items-center gap-2" style="cursor:pointer;"><input type="checkbox" id="fc-review-all-chk"' + (appState.fcReviewAllMode ? ' checked' : '') + '/> Ôn cả thẻ chưa đến hạn</label>'
          + '  </div>'
          + '  <div class="flashcard-box" id="fc-flip-card" data-testid="fc-card-box">'
          + '    <div class="flex items-center gap-2">'
          + (currentCard.part ? '<span class="badge badge-primary">Part ' + currentCard.part + '</span>' : '')
          + '      <span class="badge badge-neutral">Box ' + (currentCard.box || 0) + '</span>'
          + '    </div>'
          + '    <div class="flashcard-word">' + esc(currentCard.word) + '</div>'
          + (appState.fcFlipped
            ? '<div class="flashcard-meaning">' + esc(currentCard.meaning) + '</div>'
              + (currentCard.example ? '<div class="flashcard-example">"' + esc(currentCard.example) + '"</div>' : '')
            : '<p class="text-sm text-muted" style="margin:8px 0 0;">Chạm vào thẻ để xem nghĩa & ví dụ</p>')
          + '  </div>'
          + (!appState.fcFlipped
            ? '<button type="button" class="btn btn-primary w-full" id="fc-btn-reveal" data-testid="fc-reveal-btn">Lật thẻ xem đáp án</button>'
            : '<div class="sm2-actions">'
              + '  <button type="button" class="btn btn-danger-outline" data-sm2="again" data-testid="sm2-again">Quên (10p)</button>'
              + '  <button type="button" class="btn btn-amber" data-sm2="hard" data-testid="sm2-hard">Khó</button>'
              + '  <button type="button" class="btn btn-primary" data-sm2="good" data-testid="sm2-good">Nhớ</button>'
              + '  <button type="button" class="btn btn-success" data-sm2="easy" data-testid="sm2-easy">Rất dễ</button>'
              + '</div>')
          + '</div>';
      } else {
        tabBody = ''
          + '<div class="card" style="text-align:center;padding:36px 18px;">'
          +   icon('trophy', 'icon-xl')
          + '  <h3 style="margin:10px 0 6px;">Tuyệt vời! Bạn đã ôn hết thẻ đến hạn</h3>'
          + '  <p class="text-sm text-muted" style="margin:0 0 18px;">Đã ôn trong phiên: <strong>' + appState.fcSessionDone + '</strong> thẻ.</p>'
          + '  <div class="flex flex-wrap gap-2" style="justify-content:center;">'
          + (allCards.length > 0 ? '<button type="button" class="btn btn-outline" id="fc-btn-practice-all">Ôn tập tất cả ' + allCards.length + ' thẻ</button>' : '')
          + '    <button type="button" class="btn btn-primary" id="fc-empty-add">+ Thêm thẻ mới</button>'
          + '  </div>'
          + '</div>';
      }
    } else {
      tabBody = ''
        + '<div class="card flex flex-wrap items-center gap-2">'
        + '  <select id="fc-part-filter" class="select" style="width:130px;">'
        + '    <option value="all">Mọi Part</option>'
        + [1, 2, 3, 4, 5, 6, 7].map(function (p) {
          return '<option value="' + p + '"' + (appState.fcPartFilter === String(p) ? ' selected' : '') + '>Part ' + p + '</option>';
        }).join('')
        + '  </select>'
        + '  <label class="text-sm font-bold flex items-center gap-2" style="min-height:44px;padding:0 8px;cursor:pointer;"><input type="checkbox" id="fc-due-only"' + (appState.fcDueOnly ? ' checked' : '') + '/> Đến hạn</label>'
        + '  <input type="text" id="fc-search-input" class="input" style="flex:1;min-width:180px;" placeholder="Tìm từ vựng, nghĩa..." value="' + esc(appState.fcSearch) + '"/>'
        + '</div>'
        + '<div class="grid-2">'
        + (listFiltered.length > 0
          ? listFiltered.map(function (c) {
            const isDue = (Number(c.dueAt) || 0) <= nowMs;
            return '<article class="card flex flex-col justify-between gap-2" data-testid="fc-list-item-' + esc(c.id) + '">'
              + '<div>'
              + '  <div class="flex items-center justify-between gap-2 mb-2">'
              + '    <div class="flex gap-2">'
              + (c.part ? '<span class="badge badge-primary">Part ' + c.part + '</span>' : '')
              + '      <span class="badge ' + (isDue ? 'badge-amber' : 'badge-success') + '">' + (isDue ? 'Đến hạn' : ('Box ' + (c.box || 0))) + '</span>'
              + '    </div>'
              + '    <div class="flex gap-2">'
              + '      <button type="button" class="mini-pill-btn fc-edit-btn" data-id="' + esc(c.id) + '" title="Sửa">' + icon('edit', 'icon-sm') + '</button>'
              + '      <button type="button" class="mini-pill-btn fc-del-btn" data-id="' + esc(c.id) + '" title="Xóa">' + icon('trash', 'icon-sm') + '</button>'
              + '    </div>'
              + '  </div>'
              + '  <h4 style="margin:0;font-size:17px;font-weight:800;">' + esc(c.word) + '</h4>'
              + '  <p style="margin:4px 0;font-size:14px;font-weight:600;color:var(--primary-light);">' + esc(c.meaning) + '</p>'
              + (c.example ? '<p class="text-xs text-muted" style="margin:0;font-style:italic;">' + esc(c.example) + '</p>' : '')
              + '</div>'
              + '</article>';
          }).join('')
          : '<div class="card" style="grid-column:1/-1;text-align:center;padding:28px;">Không có thẻ từ vựng nào phù hợp.</div>')
        + '</div>';
    }

    const bodyHtml = ''
      + '<section class="card flex flex-wrap items-center justify-between gap-3">'
      + '  <div>'
      + '    <h2 style="margin:0;font-size:20px;font-weight:800;">Flashcards từ vựng (SM-2)</h2>'
      + '    <p class="text-sm text-muted" style="margin:4px 0 0;">Tổng: <strong>' + allCards.length + '</strong> • Đến hạn: <strong>' + dueCards.length + '</strong> • Đã thuộc (Box 3+): <strong>' + masteredCards.length + '</strong></p>'
      + '  </div>'
      + '  <div class="flex flex-wrap gap-2">'
      + '    <button type="button" class="btn btn-sm ' + (appState.fcTab === 'review' ? 'btn-primary' : 'btn-secondary') + '" data-fc-tab="review">Ôn tập</button>'
      + '    <button type="button" class="btn btn-sm ' + (appState.fcTab === 'list' ? 'btn-primary' : 'btn-secondary') + '" data-fc-tab="list">Danh sách (' + allCards.length + ')</button>'
      + '    <button type="button" class="btn btn-success btn-sm" id="fc-add-new-btn" data-testid="fc-add-btn">' + icon('plus', 'icon-sm') + '<span>Thêm thẻ</span></button>'
      + '  </div>'
      + '</section>'
      + tabBody;

    renderShell('flashcards', bodyHtml);

    appState.rootEl.querySelectorAll('[data-fc-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        appState.fcTab = btn.getAttribute('data-fc-tab');
        appState.fcFlipped = false;
        renderFlashcards();
      });
    });

    appState.rootEl.querySelector('#fc-add-new-btn').addEventListener('click', function () {
      openFlashcardEditorModal({}, function () { renderFlashcards(); });
    });

    const emptyAdd = appState.rootEl.querySelector('#fc-empty-add');
    if (emptyAdd) emptyAdd.addEventListener('click', function () { openFlashcardEditorModal({}, renderFlashcards); });

    const flipBox = appState.rootEl.querySelector('#fc-flip-card');
    const revealBtn = appState.rootEl.querySelector('#fc-btn-reveal');
    function doFlip() {
      appState.fcFlipped = !appState.fcFlipped;
      renderFlashcards();
    }
    if (flipBox) flipBox.addEventListener('click', doFlip);
    if (revealBtn) revealBtn.addEventListener('click', function () {
      appState.fcFlipped = true;
      renderFlashcards();
    });

    appState.rootEl.querySelectorAll('[data-sm2]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!currentCard) return;
        const grade = btn.getAttribute('data-sm2');
        global.ToeicStorage.reviewFlashcard(currentCard.id, grade);
        appState.fcSessionDone++;
        appState.fcFlipped = false;
        renderFlashcards();
      });
    });

    const revAllChk = appState.rootEl.querySelector('#fc-review-all-chk');
    if (revAllChk) revAllChk.addEventListener('change', function () {
      appState.fcReviewAllMode = revAllChk.checked;
      appState.fcFlipped = false;
      renderFlashcards();
    });

    const btnPracAll = appState.rootEl.querySelector('#fc-btn-practice-all');
    if (btnPracAll) btnPracAll.addEventListener('click', function () {
      appState.fcReviewAllMode = true;
      appState.fcFlipped = false;
      renderFlashcards();
    });

    const partSel = appState.rootEl.querySelector('#fc-part-filter');
    if (partSel) partSel.addEventListener('change', function (e) {
      appState.fcPartFilter = e.target.value;
      renderFlashcards();
    });

    const dueChk = appState.rootEl.querySelector('#fc-due-only');
    if (dueChk) dueChk.addEventListener('change', function () {
      appState.fcDueOnly = dueChk.checked;
      renderFlashcards();
    });

    const fcSearch = appState.rootEl.querySelector('#fc-search-input');
    if (fcSearch) fcSearch.addEventListener('input', function (e) {
      const pos = e.target.selectionStart;
      appState.fcSearch = e.target.value;
      renderFlashcards();
      const inp = document.getElementById('fc-search-input');
      if (inp) {
        inp.focus();
        try { inp.setSelectionRange(pos, pos); } catch (err) {}
      }
    });

    appState.rootEl.querySelectorAll('.fc-edit-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const card = allCards.find(function (x) { return x.id === btn.getAttribute('data-id'); });
        if (card) openFlashcardEditorModal(card, renderFlashcards);
      });
    });

    appState.rootEl.querySelectorAll('.fc-del-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const id = btn.getAttribute('data-id');
        confirmModal({
          title: 'Xóa Flashcard?',
          message: 'Bạn có chắc muốn xóa thẻ từ vựng này không?',
          danger: true,
          okText: 'Xóa thẻ',
          onConfirm: function () {
            global.ToeicStorage.deleteFlashcard(id);
            renderFlashcards();
            showToast('Đã xóa thẻ từ vựng.', 'success');
          }
        });
      });
    });
  }

  // ===================== VIEW 7: ANALYTICS =====================
  function buildScoreTrendSvg(fullAttempts) {
    const recent = fullAttempts.slice(0, 12).reverse();
    if (recent.length === 0) {
      return '<p class="text-sm text-muted">Chưa có bài Full Test nào để vẽ biểu đồ xu hướng điểm 990.</p>';
    }
    const w = 640;
    const h = 220;
    const padL = 44;
    const padR = 20;
    const padT = 20;
    const padB = 34;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const points = recent.map(function (att, idx) {
      const x = recent.length === 1 ? (padL + plotW / 2) : (padL + (idx / (recent.length - 1)) * plotW);
      const val = Number(att.score && att.score.totalScaled) || 0;
      const y = padT + plotH - (Math.min(990, Math.max(0, val)) / 990) * plotH;
      return { x: Math.round(x), y: Math.round(y), val: val, label: '#' + (idx + 1) };
    });

    const polyStr = points.map(function (p) { return p.x + ',' + p.y; }).join(' ');
    const gridLines = [300, 600, 900].map(function (v) {
      const gy = Math.round(padT + plotH - (v / 990) * plotH);
      return '<line x1="' + padL + '" y1="' + gy + '" x2="' + (w - padR) + '" y2="' + gy + '" stroke="var(--border-color)" stroke-dasharray="4 4"/>'
        + '<text x="' + (padL - 8) + '" y="' + (gy + 4) + '" text-anchor="end" font-size="11" fill="var(--text-muted)">' + v + '</text>';
    }).join('');

    const dots = points.map(function (p) {
      return '<circle cx="' + p.x + '" cy="' + p.y + '" r="5" fill="var(--primary)" stroke="#FFFFFF" stroke-width="2"/>'
        + '<text x="' + p.x + '" y="' + (p.y - 10) + '" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text-primary)">' + p.val + '</text>'
        + '<text x="' + p.x + '" y="' + (h - 10) + '" text-anchor="middle" font-size="11" fill="var(--text-muted)">' + p.label + '</text>';
    }).join('');

    return '<div class="chart-wrap"><svg class="chart-svg" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Biểu đồ xu hướng điểm TOEIC">'
      + gridLines
      + (points.length > 1 ? '<polyline fill="none" stroke="var(--primary-light)" stroke-width="3" points="' + polyStr + '"/>' : '')
      + dots
      + '</svg></div>';
  }

  function buildPartAccuracySvg(partStats) {
    const w = 640;
    const h = 230;
    const padL = 36;
    const padR = 16;
    const padT = 20;
    const padB = 34;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const barSlot = plotW / 7;
    const barW = Math.min(44, barSlot * 0.6);

    const bars = [];
    for (let p = 1; p <= 7; p++) {
      const st = partStats[p];
      const pct = st.total > 0 ? Math.round((st.correct / st.total) * 100) : 0;
      const barH = Math.round((pct / 100) * plotH);
      const bx = Math.round(padL + (p - 1) * barSlot + (barSlot - barW) / 2);
      const by = Math.round(padT + plotH - barH);
      const color = st.total === 0 ? 'var(--bg-muted)' : (pct < 60 ? 'var(--danger)' : (pct < 80 ? 'var(--amber)' : 'var(--success)'));

      bars.push('<rect x="' + bx + '" y="' + by + '" width="' + barW + '" height="' + Math.max(4, barH) + '" rx="6" fill="' + color + '"/>');
      bars.push('<text x="' + (bx + barW / 2) + '" y="' + (by - 6) + '" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text-primary)">' + (st.total > 0 ? (pct + '%') : '--') + '</text>');
      bars.push('<text x="' + (bx + barW / 2) + '" y="' + (h - 10) + '" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text-muted)">P' + p + '</text>');
    }

    return '<div class="chart-wrap"><svg class="chart-svg" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Biểu đồ tỷ lệ đúng theo Part">'
      + '<line x1="' + padL + '" y1="' + (padT + plotH) + '" x2="' + (w - padR) + '" y2="' + (padT + plotH) + '" stroke="var(--border-strong)"/>'
      + bars.join('')
      + '</svg></div>';
  }

  function renderAnalytics() {
    document.title = 'Thống kê & Tiến bộ - TOEIC Master';
    const history = getSafeHistory();
    const fullAttempts = history.filter(function (h) { return (!h.mode || h.mode === 'full') && h.score; });

    const partAgg = {};
    for (let p = 1; p <= 7; p++) partAgg[p] = { correct: 0, total: 0 };

    let totalQuestionsAnswered = 0;
    history.forEach(function (att) {
      if (att && att.score && att.score.partStats) {
        for (let p = 1; p <= 7; p++) {
          const ps = att.score.partStats[p];
          if (ps) {
            const done = (ps.correct || 0) + (ps.incorrect || 0);
            partAgg[p].correct += (ps.correct || 0);
            partAgg[p].total += done;
            totalQuestionsAnswered += done;
          }
        }
      }
    });

    let highest = 0;
    let sum = 0;
    fullAttempts.forEach(function (h) {
      const sc = Number(h.score.totalScaled) || 0;
      if (sc > highest) highest = sc;
      sum += sc;
    });

    const bodyHtml = ''
      + '<section class="stats-grid-4">'
      + '  <div class="card stat-card"><div class="quick-icon" style="background:var(--primary-soft);color:var(--primary);">' + icon('list', 'icon') + '</div><div><p class="stat-label">Tổng lượt làm bài</p><p class="stat-val">' + history.length + '</p></div></div>'
      + '  <div class="card stat-card"><div class="quick-icon" style="background:var(--amber-soft);color:var(--amber-text);">' + icon('trophy', 'icon') + '</div><div><p class="stat-label">Full Test cao nhất</p><p class="stat-val">' + (highest || '--') + '</p></div></div>'
      + '  <div class="card stat-card"><div class="quick-icon" style="background:var(--secondary-soft);color:var(--secondary-text);">' + icon('analytics', 'icon') + '</div><div><p class="stat-label">Trung bình Full Test</p><p class="stat-val">' + (fullAttempts.length ? Math.round(sum / fullAttempts.length) : '--') + '</p></div></div>'
      + '  <div class="card stat-card"><div class="quick-icon" style="background:var(--success-soft);color:var(--success-text);">' + icon('check-circle', 'icon') + '</div><div><p class="stat-label">Tổng câu đã chấm</p><p class="stat-val">' + totalQuestionsAnswered + '</p></div></div>'
      + '</section>'

      + '<section class="grid-2">'
      + '  <div class="card"><h3 style="margin:0 0 12px;font-size:16px;font-weight:800;">Xu hướng điểm Full Test</h3>' + buildScoreTrendSvg(fullAttempts) + '</div>'
      + '  <div class="card"><h3 style="margin:0 0 12px;font-size:16px;font-weight:800;">Tỷ lệ chính xác từng Part 1–7</h3>' + buildPartAccuracySvg(partAgg) + '</div>'
      + '</section>'

      + '<section class="card">'
      + '  <h3 style="margin:0 0 12px;font-size:16px;font-weight:800;">Lịch sử các lần thi & luyện tập</h3>'
      + (history.length > 0
        ? '<div class="flex flex-col gap-2">'
          + history.slice(0, 30).map(function (h) {
            const scText = h.score && h.score.totalScaled !== undefined
              ? (h.score.totalScaled + ' / 990')
              : ((h.score ? h.score.accuracyPct : 0) + '% (' + (h.score ? h.score.correct : 0) + '/' + (h.score ? h.score.total : 0) + ')');
            return '<div class="flex flex-wrap items-center justify-between gap-2" style="padding:12px;border-radius:12px;background:var(--bg-surface-alt);">'
              + '<div>'
              + '  <strong class="text-sm">' + esc(h.title || h.testId) + '</strong> '
              + '  <span class="badge badge-neutral">' + esc(h.mode || 'full') + '</span>'
              + '  <div class="text-xs text-muted mt-1">' + esc(formatDateVN(h.submittedAt)) + '</div>'
              + '</div>'
              + '<div class="flex items-center gap-2">'
              + '  <strong class="font-mono">' + esc(scText) + '</strong>'
              + '  <button type="button" class="btn btn-secondary btn-sm ana-open-res" data-test="' + esc(h.testId) + '" data-attempt="' + esc(h.id) + '">Chi tiết</button>'
              + '</div>'
              + '</div>';
          }).join('')
          + '</div>'
        : '<p class="text-sm text-muted" style="margin:0;">Chưa có lịch sử làm bài. Hãy hoàn thành một đề thi hoặc phiên luyện tập.</p>')
      + '</section>';

    renderShell('analytics', bodyHtml);

    appState.rootEl.querySelectorAll('.ana-open-res').forEach(function (btn) {
      btn.addEventListener('click', function () {
        navigate('result', { test: btn.getAttribute('data-test'), attempt: btn.getAttribute('data-attempt') });
      });
    });
  }

  // ===================== VIEW 8: SETTINGS =====================
  function renderSettings() {
    document.title = 'Cài đặt & Sao lưu dữ liệu - TOEIC Master';
    const profile = global.ToeicStorage.getProfile();
    const settings = global.ToeicStorage.getSettings();

    const bodyHtml = ''
      + '<section class="card">'
      + '  <h2 style="margin:0 0 14px;font-size:19px;font-weight:800;">Mục tiêu & Giao diện</h2>'
      + '  <div class="grid-2">'
      + '    <div>'
      + '      <label class="text-xs font-bold text-muted" for="set-target-score" style="display:block;margin-bottom:6px;">Mục tiêu điểm TOEIC (300 - 990)</label>'
      + '      <input type="number" id="set-target-score" class="input" min="300" max="990" step="5" value="' + profile.targetScore + '"/>'
      + '    </div>'
      + '    <div>'
      + '      <label class="text-xs font-bold text-muted" for="set-daily-goal" style="display:block;margin-bottom:6px;">Mục tiêu số câu / ngày</label>'
      + '      <input type="number" id="set-daily-goal" class="input" min="5" max="200" step="5" value="' + profile.dailyGoalQuestions + '"/>'
      + '    </div>'
      + '    <div>'
      + '      <label class="text-xs font-bold text-muted" for="set-theme" style="display:block;margin-bottom:6px;">Chế độ hiển thị</label>'
      + '      <select id="set-theme" class="select">'
      + '        <option value="light"' + (settings.theme === 'light' ? ' selected' : '') + '>Giao diện Sáng (Light)</option>'
      + '        <option value="dark"' + (settings.theme === 'dark' ? ' selected' : '') + '>Giao diện Tối (Dark)</option>'
      + '      </select>'
      + '    </div>'
      + '    <div>'
      + '      <label class="text-xs font-bold text-muted" for="set-fontsize" style="display:block;margin-bottom:6px;">Cỡ chữ đọc câu hỏi</label>'
      + '      <select id="set-fontsize" class="select">'
      + '        <option value="sm"' + (settings.fontSize === 'sm' ? ' selected' : '') + '>Nhỏ (14px)</option>'
      + '        <option value="md"' + (settings.fontSize === 'md' ? ' selected' : '') + '>Vừa (16px)</option>'
      + '        <option value="lg"' + (settings.fontSize === 'lg' ? ' selected' : '') + '>Lớn (18px)</option>'
      + '      </select>'
      + '    </div>'
      + '  </div>'
      + '  <div class="mt-3">'
      + '    <label class="text-xs font-bold text-muted" for="set-media-url" style="display:block;margin-bottom:6px;">Media Server URL (tùy chọn khi tách server Audio/PDF)</label>'
      + '    <input type="text" id="set-media-url" class="input" placeholder="Ví dụ: http://192.168.1.10:8000" value="' + esc(settings.mediaBaseUrl || '') + '"/>'
      + '  </div>'
      + '  <label class="flex items-center gap-2 mt-3" style="cursor:pointer;">'
      + '    <input type="checkbox" id="set-instant-default"' + (settings.instantCheckDefault ? ' checked' : '') + ' style="width:18px;height:18px;"/>'
      + '    <span class="text-sm font-bold">Mặc định bật Kiểm tra tức thì khi Luyện theo Part</span>'
      + '  </label>'
      + '  <div class="mt-3">'
      + '    <button type="button" class="btn btn-primary" id="set-save-btn" data-testid="settings-save-btn">' + icon('check', 'icon-sm') + '<span>Lưu cài đặt</span></button>'
      + '  </div>'
      + '</section>'

      + '<section class="card">'
      + '  <h2 style="margin:0 0 8px;font-size:19px;font-weight:800;">Sao lưu & Khôi phục dữ liệu (JSON)</h2>'
      + '  <p class="text-sm text-muted" style="margin:0 0 14px;">Xuất toàn bộ lịch sử, sổ tay câu sai, ghi chú và flashcards thành 1 file để chuyển sang điện thoại Android/iOS hoặc khôi phục khi cần.</p>'
      + '  <div class="flex flex-wrap items-center gap-3">'
      + '    <button type="button" class="btn btn-primary" id="set-export-btn" data-testid="export-json-btn">' + icon('download', 'icon-sm') + '<span>Export JSON Backup</span></button>'
      + '    <select id="set-import-mode" class="select" style="width:220px;">'
      + '      <option value="merge">Gộp thông minh (Merge)</option>'
      + '      <option value="replace">Thay thế toàn bộ (Replace)</option>'
      + '    </select>'
      + '    <label class="file-label-btn" data-testid="import-json-label">'
      +        icon('upload', 'icon-sm')
      + '      <span>Import JSON Backup</span>'
      + '      <input type="file" id="set-import-file" accept=".json,application/json" class="sr-only" data-testid="import-json-input"/>'
      + '    </label>'
      + '  </div>'
      + '</section>'

      + '<section class="card">'
      + '  <h2 style="margin:0 0 8px;font-size:19px;font-weight:800;color:var(--danger-text);">Vùng đặt lại dữ liệu</h2>'
      + '  <p class="text-sm text-muted" style="margin:0 0 14px;">Chọn xóa riêng lịch sử bài thi (giữ lại Flashcards & Ghi chú) hoặc xóa sạch toàn bộ dữ liệu ứng dụng.</p>'
      + '  <div class="flex flex-wrap gap-3">'
      + '    <button type="button" class="btn btn-amber" id="set-reset-history-btn" data-testid="reset-history-btn">' + icon('refresh', 'icon-sm') + '<span>Xóa lịch sử & nháp</span></button>'
      + '    <button type="button" class="btn btn-danger-outline" id="set-reset-all-btn" data-testid="reset-all-btn">' + icon('trash', 'icon-sm') + '<span>Xóa toàn bộ dữ liệu</span></button>'
      + '  </div>'
      + '</section>';

    renderShell('settings', bodyHtml);

    appState.rootEl.querySelector('#set-save-btn').addEventListener('click', function () {
      const targetScore = parseInt(document.getElementById('set-target-score').value, 10) || 750;
      const dailyGoal = parseInt(document.getElementById('set-daily-goal').value, 10) || 30;
      const theme = document.getElementById('set-theme').value;
      const fontSize = document.getElementById('set-fontsize').value;
      const mediaUrl = document.getElementById('set-media-url').value.trim();
      const instantDefault = document.getElementById('set-instant-default').checked;

      global.ToeicStorage.saveProfile({ targetScore: targetScore, dailyGoalQuestions: dailyGoal });
      global.ToeicStorage.saveSettings({
        theme: theme,
        fontSize: fontSize,
        mediaBaseUrl: mediaUrl,
        instantCheckDefault: instantDefault
      });
      applyThemeAndFont();
      showToast('Đã lưu cài đặt thành công!', 'success');
      renderSettings();
    });

    appState.rootEl.querySelector('#set-export-btn').addEventListener('click', function () {
      const jsonStr = global.ToeicStorage.exportAllJSON();
      const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'toeic_master_export_v2.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      showToast('Đã xuất tệp sao lưu JSON!', 'success');
    });

    appState.rootEl.querySelector('#set-import-file').addEventListener('change', function (e) {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const mode = document.getElementById('set-import-mode').value;
      const reader = new FileReader();
      reader.onload = function () {
        try {
          global.ToeicStorage.importAllJSON(String(reader.result || ''), mode);
          applyThemeAndFont();
          showToast('Khôi phục dữ liệu (' + mode + ') thành công!', 'success');
          renderSettings();
        } catch (err) {
          showToast(err && err.message ? err.message : 'Lỗi đọc file sao lưu JSON.', 'error');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    appState.rootEl.querySelector('#set-reset-history-btn').addEventListener('click', function () {
      confirmModal({
        title: 'Xóa lịch sử làm bài & nháp?',
        message: 'Lịch sử điểm, các bài đang làm dở, Sổ tay câu sai và Streak sẽ bị xóa. Flashcard từ vựng, Ghi chú và Cài đặt vẫn được giữ nguyên.',
        danger: true,
        okText: 'Xóa lịch sử',
        okTestId: 'confirm-reset-history',
        onConfirm: function () {
          global.ToeicStorage.resetHistoryOnly();
          showToast('Đã xóa lịch sử làm bài & nháp!', 'success');
          renderSettings();
        }
      });
    });

    appState.rootEl.querySelector('#set-reset-all-btn').addEventListener('click', function () {
      confirmModal({
        title: 'Xóa toàn bộ dữ liệu ứng dụng?',
        message: 'Tất cả lịch sử, sổ tay, flashcards, ghi chú và cài đặt sẽ bị xóa hoàn toàn khỏi trình duyệt này.',
        danger: true,
        okText: 'Xóa tất cả',
        okTestId: 'confirm-reset-all',
        onConfirm: function () {
          global.ToeicStorage.resetAllData();
          applyThemeAndFont();
          showToast('Đã đặt lại toàn bộ ứng dụng!', 'success');
          renderSettings();
        }
      });
    });
  }

  // ===================== KEYBOARD SHORTCUTS (DESKTOP) =====================
  function attachGlobalShortcuts() {
    if (globalKeydownAttached) return;
    globalKeydownAttached = true;

    document.addEventListener('keydown', function (e) {
      if (appState.currentView !== 'exam' || !appState.exam) return;
      if (document.getElementById('spa-modal-backdrop')) {
        if (e.key === 'Escape') closeAllModals();
        return;
      }

      const activeTag = (document.activeElement && document.activeElement.tagName || '').toUpperCase();
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') {
        return;
      }

      const key = e.key;
      const upper = key.toUpperCase();

      if (key === ' ') {
        e.preventDefault();
        global.MediaViewer.toggleAudioPlay();
        return;
      }
      if (key === 'ArrowLeft') {
        e.preventDefault();
        global.MediaViewer.seekAudioDelta(-5);
        return;
      }
      if (key === 'ArrowRight') {
        e.preventDefault();
        global.MediaViewer.seekAudioDelta(5);
        return;
      }
      if (key === 'ArrowDown' || upper === 'N') {
        e.preventDefault();
        moveActiveQuestion(1);
        return;
      }
      if (key === 'ArrowUp' || upper === 'P') {
        e.preventDefault();
        moveActiveQuestion(-1);
        return;
      }
      if (upper === 'F') {
        e.preventDefault();
        toggleFlag(appState.exam.activeItemKey);
        return;
      }

      const optMap = { '1': 'A', 'A': 'A', '2': 'B', 'B': 'B', '3': 'C', 'C': 'C', '4': 'D', 'D': 'D' };
      if (optMap[upper]) {
        e.preventDefault();
        selectExamAnswer(appState.exam.activeItemKey, optMap[upper]);
      }
    });
  }

  // ===================== DISPATCHER & INIT =====================
  function renderCurrentView() {
    if (!appState.rootEl) return;
    const v = appState.currentView;
    const p = appState.params;

    if (v === 'exam') renderExam(p);
    else if (v === 'result') renderResult(p);
    else if (v === 'review') renderReview(p);
    else if (v === 'notebook') renderNotebook();
    else if (v === 'flashcards') renderFlashcards();
    else if (v === 'analytics') renderAnalytics();
    else if (v === 'settings') renderSettings();
    else renderDashboard();
  }

  async function init(options) {
    const opts = options || {};
    const rootSel = opts.rootSelector || '#app-root';
    appState.rootEl = document.querySelector(rootSel);
    if (!appState.rootEl) return;

    appState.isStandalone = Boolean(opts.isStandalone);
    applyThemeAndFont();
    global.ToeicStorage.migrateLegacyDataIfNeeded();

    if (global.mediaReadyPromise) {
      try { await global.mediaReadyPromise; } catch (e) {}
    }

    const initial = parseRouteFromLocation(opts.initialView || 'dashboard');
    appState.currentView = initial.view;
    appState.params = initial.params;

    attachGlobalShortcuts();
    probeStandaloneDownload();

    if (!global.__TOEIC_INSTALL_BOUND__) {
      global.__TOEIC_INSTALL_BOUND__ = true;
      global.addEventListener('beforeinstallprompt', function (e) {
        e.preventDefault();
        appState.deferredInstallPrompt = e;
      });
      document.addEventListener('click', function (e) {
        const trigger = e.target && e.target.closest ? e.target.closest('[data-open-install-app]') : null;
        if (trigger) {
          e.preventDefault();
          openInstallAppModal();
        }
      });
      if (
        isHttpProtocol() &&
        'serviceWorker' in navigator &&
        (global.location.protocol === 'https:' || global.location.hostname === 'localhost')
      ) {
        navigator.serviceWorker.register('/sw.js').catch(function () {});
      }
    }

    global.addEventListener('hashchange', function () {
      if (expectedProgrammaticHash !== null && global.location.hash === expectedProgrammaticHash) {
        expectedProgrammaticHash = null;
        return;
      }
      expectedProgrammaticHash = null;
      const next = parseRouteFromLocation(opts.initialView || 'dashboard');
      navigate(next.view, next.params, true);
    });

    renderCurrentView();
  }

  global.SpaApp = {
    init: init,
    navigate: function (view, params) { navigate(view, params, false); },
    getState: function () {
      return {
        currentView: appState.currentView,
        params: Object.assign({}, appState.params),
        isStandalone: appState.isStandalone
      };
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);