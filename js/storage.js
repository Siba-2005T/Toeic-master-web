/**
 * Lõi lưu trữ an toàn & nghiệp vụ học tập hằng ngày (window.ToeicStorage)
 * - Hỗ trợ fallback RAM (Map) khi localStorage ném SecurityError / QuotaExceededError (file://, Private Mode)
 * - Migration idempotent từ dữ liệu cũ (toeic_result_*, toeic_completed_tests)
 * - Streak theo giờ địa phương, Sổ tay câu sai, Ghi chú & Bookmark, Flashcards SM-2, Export/Import JSON an toàn
 */
(function (global) {
  'use strict';

  const KEYS = {
    MIGRATED: 'toeic_v2_migrated',
    HISTORY: 'toeic_v2_history',
    PROFILE: 'toeic_v2_profile',
    MISTAKES: 'toeic_v2_mistakes',
    NOTES: 'toeic_v2_notes',
    FLASHCARDS: 'toeic_v2_flashcards',
    SETTINGS: 'toeic_v2_settings',
    COMPLETED_TESTS: 'toeic_completed_tests',
    RESULT_PREFIX: 'toeic_result_',
    DRAFT_ANSWERS_PREFIX: 'toeic_exam_answers_',
    DRAFT_FLAGS_PREFIX: 'toeic_exam_flags_',
    DRAFT_TIME_PREFIX: 'toeic_exam_time_',
    MEDIA_BASE_URL: 'toeic_media_base_url'
  };

  const DAY_MS = 86400000;
  const memoryStore = new Map();
  let _persistentAvailable = true;

  function probeLocalStorage() {
    try {
      if (typeof global.localStorage === 'undefined' || global.localStorage === null) {
        return false;
      }
      const probeKey = '__toeic_storage_probe__';
      global.localStorage.setItem(probeKey, '1');
      global.localStorage.removeItem(probeKey);
      return true;
    } catch (e) {
      return false;
    }
  }

  _persistentAvailable = probeLocalStorage();

  function safeGet(key, fallback) {
    const defaultVal = fallback === undefined ? null : fallback;
    try {
      if (typeof global.localStorage !== 'undefined' && global.localStorage !== null) {
        const val = global.localStorage.getItem(key);
        if (val !== null) {
          memoryStore.set(key, val);
          return val;
        }
      }
    } catch (e) {
      _persistentAvailable = false;
    }
    return memoryStore.has(key) ? memoryStore.get(key) : defaultVal;
  }

  function safeSet(key, val) {
    const strVal = typeof val === 'string' ? val : JSON.stringify(val);
    memoryStore.set(key, strVal);
    try {
      if (typeof global.localStorage !== 'undefined' && global.localStorage !== null) {
        global.localStorage.setItem(key, strVal);
        _persistentAvailable = true;
        return true;
      }
    } catch (e) {
      _persistentAvailable = false;
    }
    return false;
  }

  function safeRemove(key) {
    memoryStore.delete(key);
    try {
      if (typeof global.localStorage !== 'undefined' && global.localStorage !== null) {
        global.localStorage.removeItem(key);
      }
    } catch (e) {
      _persistentAvailable = false;
    }
  }

  function safeKeys() {
    const keySet = new Set(memoryStore.keys());
    try {
      if (typeof global.localStorage !== 'undefined' && global.localStorage !== null) {
        for (let i = 0; i < global.localStorage.length; i++) {
          const k = global.localStorage.key(i);
          if (k !== null) keySet.add(k);
        }
      }
    } catch (e) {
      _persistentAvailable = false;
    }
    return Array.from(keySet);
  }

  function readJSON(key, fallback) {
    const raw = safeGet(key, null);
    if (raw === null || raw === undefined || raw === '') return fallback;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(key, obj) {
    return safeSet(key, JSON.stringify(obj));
  }

  function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getLocalDateKey(date) {
    let d;
    if (date instanceof Date) {
      d = date;
    } else if (date !== undefined && date !== null) {
      d = new Date(date);
    } else {
      d = new Date();
    }
    if (isNaN(d.getTime())) {
      d = new Date();
    }
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function parseDateKeyToLocalDate(key) {
    const parts = String(key || '').split('-');
    if (parts.length !== 3) return null;
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const d = parseInt(parts[2], 10);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
  }

  function hasDayActivity(entry) {
    if (!entry || typeof entry !== 'object') return false;
    return (Number(entry.questions) || 0) > 0 ||
      (Number(entry.flashcards) || 0) > 0 ||
      (Number(entry.minutes) || 0) > 0;
  }

  function computeStreak(dailyLog, referenceDate) {
    const log = dailyLog && typeof dailyLog === 'object' ? dailyLog : {};
    const ref = referenceDate instanceof Date ? referenceDate : new Date();
    const todayDate = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
    const todayKey = getLocalDateKey(todayDate);
    const yesterdayDate = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - 1);
    const yesterdayKey = getLocalDateKey(yesterdayDate);

    let cursorDate = null;
    if (hasDayActivity(log[todayKey])) {
      cursorDate = todayDate;
    } else if (hasDayActivity(log[yesterdayKey])) {
      cursorDate = yesterdayDate;
    } else {
      return 0;
    }

    let streak = 0;
    while (cursorDate) {
      const k = getLocalDateKey(cursorDate);
      if (!hasDayActivity(log[k])) break;
      streak++;
      cursorDate = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), cursorDate.getDate() - 1);
    }
    return streak;
  }

  function getQuestionPart(qNum) {
    const q = Number(qNum);
    if (global.getPartByQuestion) {
      const p = global.getPartByQuestion(q);
      return p ? p.id : 1;
    }
    if (q <= 6) return 1;
    if (q <= 31) return 2;
    if (q <= 70) return 3;
    if (q <= 100) return 4;
    if (q <= 130) return 5;
    if (q <= 146) return 6;
    return 7;
  }

  function generateId(prefix) {
    return (prefix || 'id') + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  }

  function sanitizeMediaBaseUrl(url) {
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

  function sanitizePlainObject(value) {
    if (value === null || typeof value !== 'object') {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map(sanitizePlainObject);
    }
    const clean = {};
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(value, k)) {
        clean[k] = sanitizePlainObject(value[k]);
      }
    }
    return clean;
  }

  // ===================== PROFILE & DAILY LOG =====================
  function defaultProfile() {
    return {
      targetScore: 750,
      dailyGoalQuestions: 30,
      streak: 0,
      bestStreak: 0,
      lastStudyDate: null,
      flashcardsSeeded: false,
      dailyLog: {}
    };
  }

  function getProfile() {
    const stored = readJSON(KEYS.PROFILE, null);
    const base = defaultProfile();
    if (!stored || typeof stored !== 'object') {
      return base;
    }
    const merged = Object.assign({}, base, stored);
    merged.targetScore = Math.min(990, Math.max(300, Number(merged.targetScore) || 750));
    merged.dailyGoalQuestions = Math.max(5, Number(merged.dailyGoalQuestions) || 30);
    merged.dailyLog = (merged.dailyLog && typeof merged.dailyLog === 'object' && !Array.isArray(merged.dailyLog))
      ? merged.dailyLog
      : {};
    merged.streak = computeStreak(merged.dailyLog);
    merged.bestStreak = Math.max(Number(merged.bestStreak) || 0, merged.streak);
    merged.flashcardsSeeded = Boolean(merged.flashcardsSeeded);
    return merged;
  }

  function saveProfile(p) {
    const current = getProfile();
    const next = Object.assign({}, current, p || {});
    next.targetScore = Math.min(990, Math.max(300, Number(next.targetScore) || 750));
    next.dailyGoalQuestions = Math.max(5, Number(next.dailyGoalQuestions) || 30);
    next.dailyLog = (next.dailyLog && typeof next.dailyLog === 'object' && !Array.isArray(next.dailyLog))
      ? next.dailyLog
      : {};
    next.streak = computeStreak(next.dailyLog);
    next.bestStreak = Math.max(Number(next.bestStreak) || 0, next.streak);
    writeJSON(KEYS.PROFILE, next);
    return next;
  }

  function recordDailyStudy(delta) {
    const d = delta && typeof delta === 'object' ? delta : {};
    const profile = getProfile();
    const todayKey = getLocalDateKey();
    const existing = profile.dailyLog[todayKey] || { questions: 0, flashcards: 0, minutes: 0 };

    profile.dailyLog[todayKey] = {
      questions: (Number(existing.questions) || 0) + Math.max(0, Number(d.questions) || 0),
      flashcards: (Number(existing.flashcards) || 0) + Math.max(0, Number(d.flashcards) || 0),
      minutes: (Number(existing.minutes) || 0) + Math.max(0, Number(d.minutes) || 0)
    };
    profile.lastStudyDate = todayKey;
    profile.streak = computeStreak(profile.dailyLog);
    profile.bestStreak = Math.max(Number(profile.bestStreak) || 0, profile.streak);
    writeJSON(KEYS.PROFILE, profile);
    return profile;
  }

  // ===================== MISTAKES NOTEBOOK =====================
  function getMistakes() {
    const data = readJSON(KEYS.MISTAKES, {});
    return (data && typeof data === 'object' && !Array.isArray(data)) ? data : {};
  }

  function saveMistakesMap(map) {
    writeJSON(KEYS.MISTAKES, map || {});
  }

  function recordMistakesFromAttempt(testId, userAnswers, correctAnswers) {
    const uMap = userAnswers && typeof userAnswers === 'object' ? userAnswers : {};
    const cMap = correctAnswers && typeof correctAnswers === 'object' ? correctAnswers : {};
    const mistakes = getMistakes();
    const nowIso = new Date().toISOString();
    let addedOrUpdated = 0;

    const uKeys = Object.keys(uMap);
    for (let i = 0; i < uKeys.length; i++) {
      const rawKey = uKeys[i];
      let resolvedTestId = testId;
      let qNum;

      if (rawKey.indexOf('__') !== -1) {
        const parts = rawKey.split('__');
        resolvedTestId = parts[0];
        qNum = parseInt(parts[1], 10);
      } else {
        qNum = parseInt(rawKey, 10);
      }

      if (!resolvedTestId || !Number.isFinite(qNum) || qNum < 1 || qNum > 200) continue;

      const userAns = String(uMap[rawKey] || '').trim().toUpperCase();
      let rawCorrect = cMap[rawKey];
      if (rawCorrect === undefined && cMap[resolvedTestId] && typeof cMap[resolvedTestId] === 'object') {
        rawCorrect = cMap[resolvedTestId][qNum];
      }
      if (rawCorrect === undefined) {
        rawCorrect = cMap[qNum];
      }
      const correctAns = String(rawCorrect || '').trim().toUpperCase();

      if (!userAns || !correctAns || userAns === correctAns) continue;

      const itemKey = resolvedTestId + '__' + qNum;
      const existing = mistakes[itemKey];
      mistakes[itemKey] = {
        key: itemKey,
        testId: resolvedTestId,
        qNum: qNum,
        part: getQuestionPart(qNum),
        userAnswer: userAns,
        correctAnswer: correctAns,
        wrongCount: (existing ? Number(existing.wrongCount) || 0 : 0) + 1,
        mastered: false,
        updatedAt: nowIso
      };
      addedOrUpdated++;
    }

    if (addedOrUpdated > 0) {
      saveMistakesMap(mistakes);
    }
    return mistakes;
  }

  function toggleMistakeMastered(key, mastered) {
    const mistakes = getMistakes();
    if (!mistakes[key]) return null;
    const nextMastered = mastered === undefined ? !mistakes[key].mastered : Boolean(mastered);
    mistakes[key] = Object.assign({}, mistakes[key], {
      mastered: nextMastered,
      updatedAt: new Date().toISOString()
    });
    saveMistakesMap(mistakes);
    return mistakes[key];
  }

  // ===================== HISTORY & LEGACY MIGRATION =====================
  function isPlainRecord(item) {
    return Boolean(item) && typeof item === 'object' && !Array.isArray(item);
  }

  function normalizeHistoryRecord(raw) {
    if (!isPlainRecord(raw)) return null;
    const rawScore = isPlainRecord(raw.score) ? raw.score : {};
    const rawPartStats = isPlainRecord(rawScore.partStats) ? rawScore.partStats : {};
    const mode = (raw.mode === 'part' || raw.mode === 'mistakes') ? raw.mode : 'full';
    const parts = Array.isArray(raw.parts)
      ? raw.parts.map(Number).filter(function (n) { return Number.isFinite(n) && n >= 1 && n <= 7; })
      : [1, 2, 3, 4, 5, 6, 7];

    const normalizedScore = Object.assign({}, rawScore, {
      partStats: rawPartStats
    });

    return Object.assign({}, raw, {
      id: raw.id ? String(raw.id) : generateId('att'),
      testId: raw.testId ? String(raw.testId) : '',
      title: raw.title ? String(raw.title) : (raw.testId ? String(raw.testId) : 'Bài luyện tập'),
      mode: mode,
      parts: parts,
      submittedAt: raw.submittedAt ? String(raw.submittedAt) : new Date().toISOString(),
      timeSpentSeconds: Math.max(0, Number(raw.timeSpentSeconds) || 0),
      score: normalizedScore,
      userAnswers: isPlainRecord(raw.userAnswers) ? raw.userAnswers : {},
      correctAnswers: isPlainRecord(raw.correctAnswers) ? raw.correctAnswers : {}
    });
  }

  function sortHistoryDesc(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter(isPlainRecord)
      .slice()
      .sort(function (a, b) {
        const ta = Date.parse(a && a.submittedAt ? a.submittedAt : 0) || 0;
        const tb = Date.parse(b && b.submittedAt ? b.submittedAt : 0) || 0;
        return tb - ta;
      });
  }

  function migrateLegacyDataIfNeeded() {
    if (safeGet(KEYS.MIGRATED) === '1') {
      return { migrated: false, count: 0 };
    }

    const existingHistory = readJSON(KEYS.HISTORY, []);
    const history = Array.isArray(existingHistory)
      ? existingHistory.map(normalizeHistoryRecord).filter(Boolean)
      : [];
    const seenSig = new Set(
      history.map(function (h) {
        return (h.testId || '') + '|' + (h.submittedAt || '') + '|' + (h.mode || 'full');
      })
    );

    const keys = safeKeys();
    let migratedCount = 0;

    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (!k || k.indexOf(KEYS.RESULT_PREFIX) !== 0) continue;
      const testId = k.slice(KEYS.RESULT_PREFIX.length);
      const report = readJSON(k, null);
      if (!report || typeof report !== 'object' || !report.score) continue;

      const resolvedTestId = report.testId || testId;
      const submittedAt = report.submittedAt || new Date().toISOString();
      const sig = resolvedTestId + '|' + submittedAt + '|full';

      if (!seenSig.has(sig)) {
        seenSig.add(sig);
        const normalized = normalizeHistoryRecord({
          id: 'mig_' + resolvedTestId + '_' + Date.parse(submittedAt || Date.now()),
          testId: resolvedTestId,
          title: report.title || resolvedTestId,
          mode: 'full',
          parts: [1, 2, 3, 4, 5, 6, 7],
          submittedAt: submittedAt,
          timeSpentSeconds: Number(report.timeSpentSeconds) || 0,
          score: report.score,
          userAnswers: report.userAnswers || {},
          correctAnswers: report.correctAnswers || {}
        });
        if (normalized) {
          history.push(normalized);
          migratedCount++;
        }
      }

      if (report.userAnswers && report.correctAnswers) {
        recordMistakesFromAttempt(resolvedTestId, report.userAnswers, report.correctAnswers);
      }
    }

    writeJSON(KEYS.HISTORY, sortHistoryDesc(history));
    safeSet(KEYS.MIGRATED, '1');
    return { migrated: true, count: migratedCount };
  }

  function getHistory() {
    migrateLegacyDataIfNeeded();
    const list = readJSON(KEYS.HISTORY, []);
    if (!Array.isArray(list)) return [];
    return sortHistoryDesc(list.map(normalizeHistoryRecord).filter(Boolean));
  }

  function addAttempt(record) {
    migrateLegacyDataIfNeeded();
    const history = getHistory();
    const rec = normalizeHistoryRecord(Object.assign({}, isPlainRecord(record) ? record : {}));
    if (history.some(function (item) { return item.id === rec.id; })) {
      rec.id = rec.id + '_' + Math.random().toString(36).slice(2, 6);
    }
    const updated = sortHistoryDesc([rec].concat(history));
    writeJSON(KEYS.HISTORY, updated);
    return rec;
  }

  // ===================== NOTES & BOOKMARKS =====================
  function getNotes() {
    const notes = readJSON(KEYS.NOTES, {});
    return (notes && typeof notes === 'object' && !Array.isArray(notes)) ? notes : {};
  }

  function saveNote(testId, qNum, payload) {
    const q = Number(qNum);
    if (!testId || !Number.isFinite(q)) return null;
    const key = testId + '__' + q;
    const notes = getNotes();
    const existing = notes[key] || {
      key: key,
      testId: testId,
      qNum: q,
      part: getQuestionPart(q),
      note: '',
      bookmarked: false
    };

    const data = payload && typeof payload === 'object' ? payload : {};
    const nextNote = data.note !== undefined ? String(data.note) : existing.note;
    const nextBookmarked = data.bookmarked !== undefined ? Boolean(data.bookmarked) : Boolean(existing.bookmarked);

    if (!nextNote.trim() && !nextBookmarked) {
      delete notes[key];
      writeJSON(KEYS.NOTES, notes);
      return null;
    }

    const entry = {
      key: key,
      testId: testId,
      qNum: q,
      part: getQuestionPart(q),
      note: nextNote,
      bookmarked: nextBookmarked,
      updatedAt: new Date().toISOString()
    };
    notes[key] = entry;
    writeJSON(KEYS.NOTES, notes);
    return entry;
  }

  // ===================== FLASHCARDS (SM-2) =====================
  const SEED_FLASHCARDS = [
    { word: 'accommodate', meaning: 'đáp ứng, cung cấp chỗ ở / điều chỉnh phù hợp', example: 'The conference room can accommodate up to 120 guests.', part: 5 },
    { word: 'adjourn', meaning: 'hoãn lại, kết thúc (cuộc họp)', example: 'The chairperson decided to adjourn the meeting until Friday.', part: 7 },
    { word: 'complimentary', meaning: 'miễn phí, biếu tặng; khen ngợi', example: 'Hotel guests receive complimentary breakfast every morning.', part: 5 },
    { word: 'confidential', meaning: 'bảo mật, tuyệt mật', example: 'Please keep all client financial records strictly confidential.', part: 6 },
    { word: 'consecutive', meaning: 'liên tiếp, liền kề', example: 'Sales have increased for four consecutive quarters.', part: 5 },
    { word: 'discrepancy', meaning: 'sự khác biệt, sai lệch (số liệu/hóa đơn)', example: 'Accounting noticed a discrepancy between the invoice and the receipt.', part: 7 },
    { word: 'eligible', meaning: 'đủ điều kiện, thích hợp', example: 'Full-time employees are eligible for the annual bonus program.', part: 5 },
    { word: 'expedite', meaning: 'xúc tiến, đẩy nhanh tiến độ', example: 'We paid extra to expedite the shipment before the deadline.', part: 6 },
    { word: 'implement', meaning: 'triển khai, thực hiện', example: 'Management will implement the new safety guidelines next month.', part: 5 },
    { word: 'itinerary', meaning: 'lịch trình chuyến đi', example: 'Your updated flight itinerary has been sent to your email.', part: 7 },
    { word: 'mandatory', meaning: 'bắt buộc', example: 'Attendance at the cybersecurity briefing is mandatory for all staff.', part: 5 },
    { word: 'negotiate', meaning: 'đàm phán, thương lượng', example: 'Both companies met to negotiate the terms of the merger.', part: 7 },
    { word: 'preliminary', meaning: 'sơ bộ, ban đầu', example: 'The preliminary survey results look very promising.', part: 6 },
    { word: 'reimburse', meaning: 'hoàn trả, bồi hoàn chi phí', example: 'The firm will reimburse employees for approved travel expenses.', part: 5 },
    { word: 'tentative', meaning: 'dự kiến, tạm thời (có thể thay đổi)', example: 'We have set a tentative launch date for the new software.', part: 7 }
  ];

  function normalizeFlashcard(raw) {
    if (!isPlainRecord(raw)) return null;
    const now = Date.now();
    const wordVal = String(
      raw.word !== undefined ? raw.word : (raw.front !== undefined ? raw.front : '')
    ).trim();
    const meaningVal = String(
      raw.meaning !== undefined ? raw.meaning : (raw.back !== undefined ? raw.back : '')
    ).trim();
    const dueNum = Number(raw.dueAt);
    const createdNum = Number(raw.createdAt);
    const updatedNum = Number(raw.updatedAt);
    const efNum = Number(raw.easeFactor);

    return {
      id: raw.id ? String(raw.id) : generateId('fc'),
      word: wordVal,
      front: wordVal,
      meaning: meaningVal,
      back: meaningVal,
      example: String(raw.example || '').trim(),
      part: raw.part ? (Number(raw.part) || null) : null,
      testId: raw.testId ? String(raw.testId) : null,
      qNum: raw.qNum ? (Number(raw.qNum) || null) : null,
      box: Math.max(0, Number(raw.box) || 0),
      intervalDays: Math.max(0, Number(raw.intervalDays) || 0),
      easeFactor: Number.isFinite(efNum) ? Math.min(3.0, Math.max(1.3, efNum)) : 2.5,
      dueAt: Number.isFinite(dueNum) && dueNum > 0 ? dueNum : now,
      createdAt: Number.isFinite(createdNum) && createdNum > 0 ? createdNum : now,
      updatedAt: Number.isFinite(updatedNum) && updatedNum > 0 ? updatedNum : now
    };
  }

  function ensureFlashcardsSeeded() {
    const profile = getProfile();
    const raw = safeGet(KEYS.FLASHCARDS, null);
    let list = null;
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          list = parsed.map(normalizeFlashcard).filter(Boolean);
        }
      } catch (e) {
        list = null;
      }
    }

    if (!profile.flashcardsSeeded && (!list || list.length === 0)) {
      const now = Date.now();
      const seeded = SEED_FLASHCARDS.map(function (item, idx) {
        return {
          id: 'seed_' + (idx + 1),
          word: item.word,
          front: item.word,
          meaning: item.meaning,
          back: item.meaning,
          example: item.example,
          part: item.part || 5,
          testId: null,
          qNum: null,
          box: 0,
          intervalDays: 0,
          easeFactor: 2.5,
          dueAt: now,
          createdAt: now,
          updatedAt: now
        };
      });
      writeJSON(KEYS.FLASHCARDS, seeded);
      saveProfile({ flashcardsSeeded: true });
      return seeded;
    }

    if (!profile.flashcardsSeeded && list && list.length > 0) {
      saveProfile({ flashcardsSeeded: true });
    }

    return Array.isArray(list) ? list : [];
  }

  function getFlashcards() {
    return ensureFlashcardsSeeded();
  }

  function upsertFlashcard(card) {
    const list = getFlashcards().slice();
    const input = isPlainRecord(card) ? card : {};
    const now = Date.now();
    const cardId = input.id ? String(input.id) : generateId('fc');
    const idx = list.findIndex(function (c) { return c.id === cardId; });

    const prev = idx >= 0 ? list[idx] : {};
    const wordRaw = input.word !== undefined
      ? input.word
      : (input.front !== undefined ? input.front : (prev.word !== undefined ? prev.word : (prev.front || '')));
    const meaningRaw = input.meaning !== undefined
      ? input.meaning
      : (input.back !== undefined ? input.back : (prev.meaning !== undefined ? prev.meaning : (prev.back || '')));

    const nextCard = normalizeFlashcard({
      id: cardId,
      word: String(wordRaw).trim(),
      meaning: String(meaningRaw).trim(),
      example: String(input.example !== undefined ? input.example : (prev.example || '')).trim(),
      part: input.part !== undefined ? (input.part ? Number(input.part) : null) : (prev.part || null),
      testId: input.testId !== undefined ? input.testId : (prev.testId || null),
      qNum: input.qNum !== undefined ? (input.qNum ? Number(input.qNum) : null) : (prev.qNum || null),
      box: input.box !== undefined ? Number(input.box) : (Number(prev.box) || 0),
      intervalDays: input.intervalDays !== undefined ? Number(input.intervalDays) : (Number(prev.intervalDays) || 0),
      easeFactor: input.easeFactor !== undefined ? Number(input.easeFactor) : (Number(prev.easeFactor) || 2.5),
      dueAt: input.dueAt !== undefined ? Number(input.dueAt) : (Number(prev.dueAt) || now),
      createdAt: Number(prev.createdAt) || Number(input.createdAt) || now,
      updatedAt: now
    });

    if (idx >= 0) {
      list[idx] = nextCard;
    } else {
      list.unshift(nextCard);
    }
    writeJSON(KEYS.FLASHCARDS, list);
    return nextCard;
  }

  function deleteFlashcard(id) {
    const list = getFlashcards();
    const next = list.filter(function (c) { return c.id !== id; });
    writeJSON(KEYS.FLASHCARDS, next);
    if (!getProfile().flashcardsSeeded) {
      saveProfile({ flashcardsSeeded: true });
    }
    return next;
  }

  function reviewFlashcard(id, grade) {
    const list = getFlashcards().slice();
    const idx = list.findIndex(function (c) { return c.id === id; });
    if (idx < 0) return null;

    const card = list[idx];
    const prevBox = Number(card.box) || 0;
    const prevInterval = Number(card.intervalDays) || 0;
    const ef = Number(card.easeFactor) || 2.5;
    const now = Date.now();

    let box = prevBox;
    let intervalDays = prevInterval;
    let easeFactor = ef;
    let dueAt = now;

    if (grade === 'again') {
      box = 0;
      intervalDays = 0;
      easeFactor = Math.max(1.3, +(ef - 0.2).toFixed(2));
      dueAt = now + 10 * 60 * 1000;
    } else if (grade === 'hard') {
      box = prevBox + 1;
      intervalDays = prevBox === 0 ? 1 : Math.max(1, Math.round(prevInterval * 1.2));
      easeFactor = Math.max(1.3, +(ef - 0.15).toFixed(2));
      dueAt = now + intervalDays * DAY_MS;
    } else if (grade === 'easy') {
      box = prevBox + 1;
      intervalDays = prevBox === 0 ? 4 : Math.round(Math.max(1, prevInterval) * ef * 1.3);
      easeFactor = Math.min(3.0, +(ef + 0.15).toFixed(2));
      dueAt = now + intervalDays * DAY_MS;
    } else {
      // 'good' (mặc định)
      box = prevBox + 1;
      if (prevBox === 0) intervalDays = 1;
      else if (prevBox === 1) intervalDays = 3;
      else intervalDays = Math.round(Math.max(1, prevInterval) * ef);
      easeFactor = ef;
      dueAt = now + intervalDays * DAY_MS;
    }

    const updated = Object.assign({}, card, {
      box: box,
      intervalDays: intervalDays,
      easeFactor: easeFactor,
      dueAt: dueAt,
      updatedAt: now
    });
    list[idx] = updated;
    writeJSON(KEYS.FLASHCARDS, list);
    recordDailyStudy({ flashcards: 1 });
    return updated;
  }

  // ===================== SETTINGS =====================
  function defaultSettings() {
    return {
      theme: 'light',
      fontSize: 'md',
      instantCheckDefault: false,
      mediaBaseUrl: ''
    };
  }

  function getSettings() {
    const stored = readJSON(KEYS.SETTINGS, null);
    const base = defaultSettings();
    const savedMedia = sanitizeMediaBaseUrl(safeGet(KEYS.MEDIA_BASE_URL, ''));
    if (savedMedia && (!stored || !stored.mediaBaseUrl)) {
      base.mediaBaseUrl = savedMedia;
    }
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return base;
    const merged = Object.assign({}, base, stored);
    merged.theme = merged.theme === 'dark' ? 'dark' : 'light';
    merged.fontSize = (merged.fontSize === 'sm' || merged.fontSize === 'lg') ? merged.fontSize : 'md';
    merged.instantCheckDefault = Boolean(merged.instantCheckDefault);
    merged.mediaBaseUrl = sanitizeMediaBaseUrl(merged.mediaBaseUrl);
    return merged;
  }

  function saveSettings(s) {
    const input = isPlainRecord(s) ? s : {};
    const next = Object.assign({}, getSettings(), input);
    next.theme = next.theme === 'dark' ? 'dark' : 'light';
    next.fontSize = (next.fontSize === 'sm' || next.fontSize === 'lg') ? next.fontSize : 'md';
    next.instantCheckDefault = Boolean(next.instantCheckDefault);
    next.mediaBaseUrl = sanitizeMediaBaseUrl(next.mediaBaseUrl);
    writeJSON(KEYS.SETTINGS, next);
    if (Object.prototype.hasOwnProperty.call(input, 'mediaBaseUrl')) {
      if (next.mediaBaseUrl) safeSet(KEYS.MEDIA_BASE_URL, next.mediaBaseUrl);
      else safeRemove(KEYS.MEDIA_BASE_URL);
      if (typeof global !== 'undefined') {
        global.MEDIA_BASE_URL = next.mediaBaseUrl;
      }
    }
    return next;
  }

  // ===================== EXPORT / IMPORT / RESET =====================
  function collectLegacyResults() {
    const results = {};
    const keys = safeKeys();
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k && k.indexOf(KEYS.RESULT_PREFIX) === 0) {
        const testId = k.slice(KEYS.RESULT_PREFIX.length);
        const val = readJSON(k, null);
        if (val && typeof val === 'object') {
          results[testId] = val;
        }
      }
    }
    return results;
  }

  function exportAllJSON() {
    migrateLegacyDataIfNeeded();
    const completed = readJSON(KEYS.COMPLETED_TESTS, []);
    const payload = {
      app: 'toeic-master',
      version: 2,
      exportedAt: new Date().toISOString(),
      data: {
        profile: getProfile(),
        settings: getSettings(),
        history: getHistory(),
        mistakes: getMistakes(),
        notes: getNotes(),
        flashcards: getFlashcards(),
        results: collectLegacyResults(),
        completedTests: Array.isArray(completed) ? completed : []
      }
    };
    return JSON.stringify(payload, null, 2);
  }

  function getNewerTimestamp(a, b, fields) {
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i];
      const va = a && a[f] ? (typeof a[f] === 'number' ? a[f] : Date.parse(a[f]) || 0) : 0;
      const vb = b && b[f] ? (typeof b[f] === 'number' ? b[f] : Date.parse(b[f]) || 0) : 0;
      if (va !== vb) return va >= vb ? a : b;
    }
    return a;
  }

  function importAllJSON(jsonStr, mode) {
    const importMode = mode === 'replace' ? 'replace' : 'merge';
    let parsedRaw;
    try {
      parsedRaw = JSON.parse(jsonStr);
    } catch (e) {
      throw new Error('Dữ liệu JSON không hợp lệ.');
    }
    const parsed = sanitizePlainObject(parsedRaw);
    if (!parsed || parsed.app !== 'toeic-master' || !parsed.data || typeof parsed.data !== 'object') {
      throw new Error('Tệp sao lưu không đúng định dạng TOEIC Master.');
    }

    const incoming = parsed.data;
    if (isPlainRecord(incoming.settings)) {
      incoming.settings.mediaBaseUrl = sanitizeMediaBaseUrl(incoming.settings.mediaBaseUrl);
    }

    if (importMode === 'replace') {
      resetAllData();

      if (isPlainRecord(incoming.settings)) {
        saveSettings(incoming.settings);
      }

      const inProfile = Object.assign({}, defaultProfile(), isPlainRecord(incoming.profile) ? incoming.profile : {});
      inProfile.dailyLog = isPlainRecord(inProfile.dailyLog) ? inProfile.dailyLog : {};
      inProfile.streak = computeStreak(inProfile.dailyLog);
      inProfile.bestStreak = Math.max(Number(inProfile.bestStreak) || 0, inProfile.streak);
      inProfile.flashcardsSeeded = true;
      writeJSON(KEYS.PROFILE, inProfile);

      const inHistory = Array.isArray(incoming.history)
        ? sortHistoryDesc(incoming.history.map(normalizeHistoryRecord).filter(Boolean))
        : [];
      writeJSON(KEYS.HISTORY, inHistory);

      const rawMistakes = isPlainRecord(incoming.mistakes) ? incoming.mistakes : {};
      const inMistakes = {};
      Object.keys(rawMistakes).forEach(function (k) {
        if (isPlainRecord(rawMistakes[k])) inMistakes[k] = rawMistakes[k];
      });
      writeJSON(KEYS.MISTAKES, inMistakes);

      const rawNotes = isPlainRecord(incoming.notes) ? incoming.notes : {};
      const inNotes = {};
      Object.keys(rawNotes).forEach(function (k) {
        if (isPlainRecord(rawNotes[k])) inNotes[k] = rawNotes[k];
      });
      writeJSON(KEYS.NOTES, inNotes);

      const inFlashcards = Array.isArray(incoming.flashcards)
        ? incoming.flashcards.map(normalizeFlashcard).filter(Boolean)
        : [];
      writeJSON(KEYS.FLASHCARDS, inFlashcards);

      const inResults = isPlainRecord(incoming.results) ? incoming.results : {};
      const resultIds = Object.keys(inResults);
      for (let i = 0; i < resultIds.length; i++) {
        const tid = resultIds[i];
        if (isPlainRecord(inResults[tid])) {
          writeJSON(KEYS.RESULT_PREFIX + tid, inResults[tid]);
        }
      }

      const completedSet = new Set(
        (Array.isArray(incoming.completedTests) ? incoming.completedTests : [])
          .filter(function (x) { return typeof x === 'string' && x; })
      );
      resultIds.forEach(function (tid) {
        if (isPlainRecord(inResults[tid])) completedSet.add(tid);
      });
      inHistory.forEach(function (h) {
        if (h && h.mode === 'full' && h.testId) completedSet.add(h.testId);
      });
      writeJSON(KEYS.COMPLETED_TESTS, Array.from(completedSet));
      safeSet(KEYS.MIGRATED, '1');

      return { ok: true, mode: 'replace' };
    }

    // MODE: MERGE
    // 1. History: dedupe by id, sort desc
    const curHistory = getHistory();
    const inHistory = Array.isArray(incoming.history)
      ? incoming.history.map(normalizeHistoryRecord).filter(Boolean)
      : [];
    const histMap = new Map();
    curHistory.forEach(function (h) {
      if (h && h.id) histMap.set(h.id, h);
    });
    inHistory.forEach(function (h) {
      if (!h || !h.id) return;
      if (!histMap.has(h.id)) {
        histMap.set(h.id, h);
      } else {
        histMap.set(h.id, getNewerTimestamp(histMap.get(h.id), h, ['submittedAt']));
      }
    });
    const mergedHistory = sortHistoryDesc(Array.from(histMap.values()));
    writeJSON(KEYS.HISTORY, mergedHistory);

    // 2. Results & completedTests
    const curResults = collectLegacyResults();
    const inResults = isPlainRecord(incoming.results) ? incoming.results : {};
    const allTestIds = new Set(Object.keys(curResults).concat(Object.keys(inResults)));
    allTestIds.forEach(function (tid) {
      const a = isPlainRecord(curResults[tid]) ? curResults[tid] : null;
      const b = isPlainRecord(inResults[tid]) ? inResults[tid] : null;
      const winner = (a && b) ? getNewerTimestamp(a, b, ['submittedAt']) : (a || b);
      if (winner) writeJSON(KEYS.RESULT_PREFIX + tid, winner);
    });

    const curCompleted = readJSON(KEYS.COMPLETED_TESTS, []);
    const inCompleted = Array.isArray(incoming.completedTests) ? incoming.completedTests : [];
    const completedUnion = new Set(
      (Array.isArray(curCompleted) ? curCompleted : [])
        .concat(inCompleted)
        .concat(Array.from(allTestIds))
        .filter(function (x) { return typeof x === 'string' && x; })
    );
    writeJSON(KEYS.COMPLETED_TESTS, Array.from(completedUnion));

    // 3. Mistakes: merge by key, newer updatedAt, wrongCount = max
    const curMistakes = getMistakes();
    const inMistakes = isPlainRecord(incoming.mistakes) ? incoming.mistakes : {};
    const mistakeKeys = new Set(Object.keys(curMistakes).concat(Object.keys(inMistakes)));
    const mergedMistakes = {};
    mistakeKeys.forEach(function (k) {
      const a = isPlainRecord(curMistakes[k]) ? curMistakes[k] : null;
      const b = isPlainRecord(inMistakes[k]) ? inMistakes[k] : null;
      if (a && b) {
        const newer = getNewerTimestamp(a, b, ['updatedAt']);
        mergedMistakes[k] = Object.assign({}, newer, {
          wrongCount: Math.max(Number(a.wrongCount) || 0, Number(b.wrongCount) || 0)
        });
      } else if (a || b) {
        mergedMistakes[k] = a || b;
      }
    });
    writeJSON(KEYS.MISTAKES, mergedMistakes);

    // 4. Notes: merge by key, newer updatedAt
    const curNotes = getNotes();
    const inNotes = isPlainRecord(incoming.notes) ? incoming.notes : {};
    const noteKeys = new Set(Object.keys(curNotes).concat(Object.keys(inNotes)));
    const mergedNotes = {};
    noteKeys.forEach(function (k) {
      const a = isPlainRecord(curNotes[k]) ? curNotes[k] : null;
      const b = isPlainRecord(inNotes[k]) ? inNotes[k] : null;
      if (a || b) {
        mergedNotes[k] = (a && b) ? getNewerTimestamp(a, b, ['updatedAt']) : (a || b);
      }
    });
    writeJSON(KEYS.NOTES, mergedNotes);

    // 5. Flashcards: merge by id, newer updatedAt/createdAt/dueAt or higher box
    const rawCurCards = safeGet(KEYS.FLASHCARDS, null);
    const curCards = (rawCurCards === null && isPlainRecord(incoming.profile) && incoming.profile.flashcardsSeeded)
      ? []
      : getFlashcards();
    const inCards = Array.isArray(incoming.flashcards)
      ? incoming.flashcards.map(normalizeFlashcard).filter(Boolean)
      : [];
    const cardMap = new Map();
    curCards.forEach(function (c) {
      if (c && c.id) cardMap.set(c.id, c);
    });
    inCards.forEach(function (c) {
      if (!c || !c.id) return;
      if (!cardMap.has(c.id)) {
        cardMap.set(c.id, c);
      } else {
        const existing = cardMap.get(c.id);
        const ta = Number(existing.updatedAt || existing.dueAt || existing.createdAt) || 0;
        const tb = Number(c.updatedAt || c.dueAt || c.createdAt) || 0;
        if (tb > ta || (tb === ta && (Number(c.box) || 0) > (Number(existing.box) || 0))) {
          cardMap.set(c.id, c);
        }
      }
    });
    writeJSON(KEYS.FLASHCARDS, Array.from(cardMap.values()));

    // 6. Profile: merge dailyLog max per date, recompute streak
    const curProfile = getProfile();
    const inProfile = isPlainRecord(incoming.profile) ? incoming.profile : {};
    const curLog = curProfile.dailyLog || {};
    const inLog = isPlainRecord(inProfile.dailyLog) ? inProfile.dailyLog : {};
    const allDates = new Set(Object.keys(curLog).concat(Object.keys(inLog)));
    const mergedLog = {};
    allDates.forEach(function (dKey) {
      const a = isPlainRecord(curLog[dKey]) ? curLog[dKey] : {};
      const b = isPlainRecord(inLog[dKey]) ? inLog[dKey] : {};
      mergedLog[dKey] = {
        questions: Math.max(Number(a.questions) || 0, Number(b.questions) || 0),
        flashcards: Math.max(Number(a.flashcards) || 0, Number(b.flashcards) || 0),
        minutes: Math.max(Number(a.minutes) || 0, Number(b.minutes) || 0)
      };
    });
    const nextStreak = computeStreak(mergedLog);
    const mergedProfile = {
      targetScore: Math.max(Number(curProfile.targetScore) || 750, Number(inProfile.targetScore) || 750),
      dailyGoalQuestions: Math.max(Number(curProfile.dailyGoalQuestions) || 30, Number(inProfile.dailyGoalQuestions) || 30),
      streak: nextStreak,
      bestStreak: Math.max(Number(curProfile.bestStreak) || 0, Number(inProfile.bestStreak) || 0, nextStreak),
      lastStudyDate: curProfile.lastStudyDate || inProfile.lastStudyDate || null,
      flashcardsSeeded: Boolean(curProfile.flashcardsSeeded || inProfile.flashcardsSeeded || cardMap.size > 0),
      dailyLog: mergedLog
    };
    writeJSON(KEYS.PROFILE, mergedProfile);
    safeSet(KEYS.MIGRATED, '1');

    // Settings kept on merge, but ensure current settings.mediaBaseUrl is sanitized
    saveSettings(getSettings());
    return { ok: true, mode: 'merge' };
  }

  function resetHistoryOnly() {
    const keys = safeKeys();
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (!k) continue;
      if (
        k.indexOf(KEYS.RESULT_PREFIX) === 0 ||
        k.indexOf(KEYS.DRAFT_ANSWERS_PREFIX) === 0 ||
        k.indexOf(KEYS.DRAFT_FLAGS_PREFIX) === 0 ||
        k.indexOf(KEYS.DRAFT_TIME_PREFIX) === 0 ||
        k === KEYS.COMPLETED_TESTS ||
        k === KEYS.HISTORY ||
        k === KEYS.MISTAKES ||
        k === KEYS.MIGRATED
      ) {
        safeRemove(k);
      }
    }
    const profile = getProfile();
    profile.streak = 0;
    profile.bestStreak = 0;
    profile.lastStudyDate = null;
    profile.dailyLog = {};
    writeJSON(KEYS.PROFILE, profile);
  }

  function resetAllData() {
    const keys = safeKeys();
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k && k.indexOf('toeic_') === 0) {
        safeRemove(k);
      }
    }
    if (typeof global !== 'undefined') {
      global.MEDIA_BASE_URL = '';
    }
  }

  const ToeicStorage = {
    get isPersistentStorageAvailable() {
      return _persistentAvailable && probeLocalStorage();
    },
    safeGet: safeGet,
    safeSet: safeSet,
    safeRemove: safeRemove,
    safeKeys: safeKeys,
    escapeHTML: escapeHTML,
    sanitizeMediaBaseUrl: sanitizeMediaBaseUrl,
    getLocalDateKey: getLocalDateKey,
    migrateLegacyDataIfNeeded: migrateLegacyDataIfNeeded,
    getHistory: getHistory,
    addAttempt: addAttempt,
    getProfile: getProfile,
    saveProfile: saveProfile,
    recordDailyStudy: recordDailyStudy,
    getMistakes: getMistakes,
    recordMistakesFromAttempt: recordMistakesFromAttempt,
    toggleMistakeMastered: toggleMistakeMastered,
    getNotes: getNotes,
    saveNote: saveNote,
    getFlashcards: getFlashcards,
    upsertFlashcard: upsertFlashcard,
    deleteFlashcard: deleteFlashcard,
    reviewFlashcard: reviewFlashcard,
    getSettings: getSettings,
    saveSettings: saveSettings,
    exportAllJSON: exportAllJSON,
    importAllJSON: importAllJSON,
    resetHistoryOnly: resetHistoryOnly,
    resetAllData: resetAllData
  };

  global.ToeicStorage = ToeicStorage;
})(typeof window !== 'undefined' ? window : globalThis);
