/**
 * Danh sách 20 đề thi ETS 2024 & ETS 2025 và lớp truy cập dữ liệu / media an toàn
 * Hỗ trợ đầy đủ cả HTTP server (server.py / Vercel) lẫn file:// & content:// (Android / iOS)
 */
(function (global) {
  'use strict';

  function storageGet(key, fallback) {
    if (global.ToeicStorage && typeof global.ToeicStorage.safeGet === 'function') {
      return global.ToeicStorage.safeGet(key, fallback);
    }
    try {
      const v = global.localStorage ? global.localStorage.getItem(key) : null;
      return v !== null ? v : (fallback === undefined ? null : fallback);
    } catch (e) {
      return fallback === undefined ? null : fallback;
    }
  }

  function storageSet(key, val) {
    const strVal = typeof val === 'string' ? val : JSON.stringify(val);
    if (global.ToeicStorage && typeof global.ToeicStorage.safeSet === 'function') {
      return global.ToeicStorage.safeSet(key, strVal);
    }
    try {
      if (global.localStorage) {
        global.localStorage.setItem(key, strVal);
        return true;
      }
    } catch (e) {
      return false;
    }
    return false;
  }

  function isLocalFileProtocol() {
    try {
      const proto = (global.location && global.location.protocol) || '';
      return proto === 'file:' || proto === 'content:';
    } catch (e) {
      return false;
    }
  }

  function sanitizeMediaBaseUrl(url) {
    if (global.ToeicStorage && typeof global.ToeicStorage.sanitizeMediaBaseUrl === 'function') {
      return global.ToeicStorage.sanitizeMediaBaseUrl(url);
    }
    if (typeof url !== 'string') return '';
    const trimmed = url.trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    if (/[\u0000-\u001F\u007F\s<>"']/.test(trimmed)) return '';
    if (!/^https?:\/\/[^\s<>"'\/]+(?:\/[^\s<>"']*)?$/i.test(trimmed)) return '';
    try {
      if (typeof URL === 'function') {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
        if (!parsed.hostname) return '';
      }
    } catch (e) {
      return '';
    }
    return trimmed;
  }

  // Cấu hình URL gốc của file Media (PDF & Audio)
  global.MEDIA_BASE_URL = sanitizeMediaBaseUrl(global.MEDIA_BASE_URL || '');

  global.loadMediaBaseUrl = async function () {
    // 1. Nếu mở trực tiếp qua file:// hoặc content:// (Android/iOS), trả về '' ngay lập tức, KHÔNG gọi fetch('/api/config')
    if (isLocalFileProtocol()) {
      global.MEDIA_BASE_URL = '';
      return '';
    }

    // 2. Nếu là localhost / 127.0.0.1, dùng '' (ưu tiên file nội bộ từ server.py)
    const hostname = (global.location && global.location.hostname) || '';
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      global.MEDIA_BASE_URL = '';
      return '';
    }

    // 3. Nếu người dùng tự cấu hình thủ công trong storage / settings
    const settingsMedia = (global.ToeicStorage && typeof global.ToeicStorage.getSettings === 'function')
      ? sanitizeMediaBaseUrl(global.ToeicStorage.getSettings().mediaBaseUrl)
      : '';
    const saved = sanitizeMediaBaseUrl(storageGet('toeic_media_base_url', ''));
    const chosenSaved = saved || settingsMedia;
    if (chosenSaved) {
      global.MEDIA_BASE_URL = chosenSaved;
      return global.MEDIA_BASE_URL;
    }

    // 4. Tự động lấy từ Vercel Environment Variables (biến MEDIA_BASE_URL) trên http/https
    try {
      const res = await fetch('/api/config');
      if (res && res.ok) {
        const data = await res.json();
        if (data && data.mediaBaseUrl) {
          global.MEDIA_BASE_URL = sanitizeMediaBaseUrl(data.mediaBaseUrl);
          return global.MEDIA_BASE_URL;
        }
      }
    } catch (e) {
      console.warn('Không thể nạp cấu hình từ /api/config:', e);
    }

    global.MEDIA_BASE_URL = sanitizeMediaBaseUrl(global.MEDIA_BASE_URL || '');
    return global.MEDIA_BASE_URL;
  };

  // Gọi ngay lập tức khi nạp data.js
  global.mediaReadyPromise = global.loadMediaBaseUrl();

  const TOEIC_TESTS = [
    // ===================== ETS 2024 =====================
    ...Array.from({ length: 10 }, function (_, i) {
      const num = i + 1;
      const numStr = num < 10 ? '0' + num : String(num);
      return {
        id: 'ETS_2024_' + num,
        title: 'ETS TOEIC 2024 - Test ' + numStr,
        series: 'ETS 2024',
        year: 2024,
        testNum: num,
        difficulty: 'Chuẩn format ETS',
        totalQuestions: 200,
        durationMinutes: 120,
        tags: ['ETS 2024', 'Full Test', 'Có Lời Giải'],
        audio: '/media/ets2024/audio/Test_' + numStr + '.mp3',
        lcPdf: '/media/ets2024/lc/TEST ' + num + ' LC.pdf',
        rcPdf: '/media/ets2024/rc/TEST ' + num + ' RC.pdf',
        lcExplPdf: '/media/ets2024/expl/EXPL_LC_' + num + '.pdf',
        rcExplPdf: '/media/ets2024/expl/EXPL_RC_' + num + '.pdf',
        answersFile: 'data/answers_2024.json',
        answerKey: 'TEST_' + num
      };
    }),

    // ===================== ETS 2025 =====================
    ...Array.from({ length: 10 }, function (_, i) {
      const num = i + 1;
      const numStr = num < 10 ? '0' + num : String(num);
      return {
        id: 'ETS_2025_' + num,
        title: 'ETS TOEIC 2025 - Test ' + numStr,
        series: 'ETS 2025',
        year: 2025,
        testNum: num,
        difficulty: 'Đề mới nhất 2025',
        totalQuestions: 200,
        durationMinutes: 120,
        tags: ['ETS 2025', 'Full Test', 'Mới Nhất'],
        audio: '/media/ets2025/audio/E26-T' + numStr + '-01-merged.mp3',
        lcPdf: '/media/ets2025/lc/ets2025_lc_test_' + num + '.pdf',
        rcPdf: '/media/ets2025/rc/ets2025_rc_test_' + num + '.pdf',
        lcExplPdf: null,
        rcExplPdf: null,
        answersFile: 'data/answers_2025.json',
        answerKey: 'TEST_' + num
      };
    })
  ];

  // Helper lấy đề theo ID
  function getTestById(id) {
    return TOEIC_TESTS.find(function (t) { return t.id === id; }) || null;
  }

  // Helper lấy kết quả & thống kê của đề (kết hợp v2 history và tương thích ngược toeic_result_*)
  function getTestProgress(testId) {
    let legacyReport = null;
    try {
      const saved = storageGet('toeic_result_' + testId, null);
      if (saved) legacyReport = JSON.parse(saved);
    } catch (e) {
      legacyReport = null;
    }

    let fullAttempts = [];
    if (global.ToeicStorage && typeof global.ToeicStorage.getHistory === 'function') {
      try {
        fullAttempts = global.ToeicStorage.getHistory().filter(function (h) {
          return h && h.testId === testId && (!h.mode || h.mode === 'full') && h.score;
        });
      } catch (e) {
        fullAttempts = [];
      }
    }

    const baseReport = legacyReport || (fullAttempts.length > 0 ? fullAttempts[0] : null);
    if (!baseReport) return null;

    let bestScore = baseReport.score ? (Number(baseReport.score.totalScaled) || 0) : 0;
    for (let i = 0; i < fullAttempts.length; i++) {
      const sc = fullAttempts[i].score ? (Number(fullAttempts[i].score.totalScaled) || 0) : 0;
      if (sc > bestScore) bestScore = sc;
    }

    const attemptCount = fullAttempts.length > 0 ? fullAttempts.length : (legacyReport && legacyReport.score ? 1 : 0);

    return Object.assign({}, baseReport, {
      bestScore: bestScore,
      attemptCount: attemptCount
    });
  }

  // Helper lưu kết quả (tương thích ngược toeic_result_* và toeic_completed_tests)
  function saveTestResult(testId, resultData) {
    try {
      storageSet('toeic_result_' + testId, JSON.stringify(resultData));

      let completedList = [];
      try {
        completedList = JSON.parse(storageGet('toeic_completed_tests', '[]') || '[]');
        if (!Array.isArray(completedList)) completedList = [];
      } catch (e) {
        completedList = [];
      }
      if (!completedList.includes(testId)) {
        completedList.push(testId);
        storageSet('toeic_completed_tests', JSON.stringify(completedList));
      }
      return true;
    } catch (e) {
      console.error('Lỗi lưu kết quả bài thi:', e);
      return false;
    }
  }

  // Giải quyết URL media an toàn cho cả HTTP và file://
  function resolveMediaUrl(relPath) {
    if (!relPath) return null;
    const str = String(relPath).trim();
    if (!str) return null;

    if (/^(blob:|data:|https?:\/\/)/i.test(str)) {
      return str;
    }

    const rawBase = global.MEDIA_BASE_URL || '';
    const base = sanitizeMediaBaseUrl(rawBase);
    if (isLocalFileProtocol() && !base) {
      return null;
    }

    const normalizedPath = str.charAt(0) === '/' ? str : '/' + str;
    return base ? (base + normalizedPath) : normalizedPath;
  }

  // Tải đáp án chuẩn: ưu tiên EMBEDDED_ANSWERS, chỉ fetch trên http/https, trả null nếu lỗi
  async function loadTestAnswers(test) {
    if (!test) return null;

    if (
      global.EMBEDDED_ANSWERS &&
      test.answersFile &&
      global.EMBEDDED_ANSWERS[test.answersFile] &&
      test.answerKey &&
      global.EMBEDDED_ANSWERS[test.answersFile][test.answerKey]
    ) {
      const embedded = global.EMBEDDED_ANSWERS[test.answersFile][test.answerKey];
      if (embedded && typeof embedded === 'object' && Object.keys(embedded).length > 0) {
        return embedded;
      }
    }

    if (isLocalFileProtocol()) {
      return null;
    }

    try {
      const res = await fetch(test.answersFile);
      if (!res || !res.ok) return null;
      const allAnswers = await res.json();
      if (allAnswers && test.answerKey && allAnswers[test.answerKey]) {
        const picked = allAnswers[test.answerKey];
        return (picked && typeof picked === 'object' && Object.keys(picked).length > 0) ? picked : null;
      }
      return null;
    } catch (e) {
      console.warn('Không thể tải bộ đáp án:', e);
      return null;
    }
  }

  // Export cho browser (giữ tương thích ngược + ToeicData)
  global.TOEIC_TESTS = TOEIC_TESTS;
  global.getTestById = getTestById;
  global.getTestProgress = getTestProgress;
  global.saveTestResult = saveTestResult;
  global.resolveMediaUrl = resolveMediaUrl;
  global.loadTestAnswers = loadTestAnswers;
  global.ToeicData = {
    TOEIC_TESTS: TOEIC_TESTS,
    getTestById: getTestById,
    getTestProgress: getTestProgress,
    saveTestResult: saveTestResult,
    loadMediaBaseUrl: global.loadMediaBaseUrl,
    loadTestAnswers: loadTestAnswers,
    resolveMediaUrl: resolveMediaUrl,
    isLocalFileProtocol: isLocalFileProtocol,
    sanitizeMediaBaseUrl: sanitizeMediaBaseUrl
  };
})(typeof window !== 'undefined' ? window : globalThis);
