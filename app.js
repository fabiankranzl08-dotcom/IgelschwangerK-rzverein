/* ============================================================
   IGELSCHWANG KÜRZVEREIN — app.js  (STABLE v2.0)
   ============================================================
   FIXES:
   1. Timer-Crash:       clearInterval vor JEDEM startTimer(); nur ein aktiver Interval
   2. Endlosschleife:    generateWrongAnswers mit maxRetries + Fallback-System
   3. Button-Highlight:  data-num / data-den Attribute statt querySelector('.frac-num')
   4. Home Memory Leak:  countdownInterval global verwaltet, nur ein Interval
   5. Flashlight Mode:   vollständige Integration, kein State-Leak
   6. State/Achievement: loadState mit defensiver Validierung + Array-Check
   7. Timer UI (Free):   Balken zeigt "voll" im Free-Modus, animiert nur bei Timed
   ============================================================ */

'use strict';

// ──────────────────────────────────────────────
// STATE
// ──────────────────────────────────────────────
const DEFAULT_STATE = {
  xp: 0,
  level: 1,
  totalSolved: 0,
  correctAnswers: 0,
  bestStreak: 0,
  totalTime: 0,
  achievements: [],
  hardcoreStarted: false,
  profileName: 'Kürz-Athlet',
  profileAvatar: '🦔',
  joinDate: new Date().toISOString(),
};

// FIX #6: Defensive loadState mit Array-Validierung
function loadState() {
  try {
    const raw = localStorage.getItem('kuerz_state');
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw);
    const merged = { ...DEFAULT_STATE, ...parsed };
    // Sicherstellen dass achievements ein Array ist
    if (!Array.isArray(merged.achievements)) merged.achievements = [];
    // Sicherstellen dass numerische Felder numbers sind
    const numFields = ['xp','level','totalSolved','correctAnswers','bestStreak','totalTime'];
    numFields.forEach(f => {
      if (typeof merged[f] !== 'number' || isNaN(merged[f])) merged[f] = DEFAULT_STATE[f];
    });
    return merged;
  } catch (e) {
    console.warn('loadState error, using defaults:', e);
    return { ...DEFAULT_STATE };
  }
}

let state = loadState();
let currentPage = 'home';

// Training session
let training = {
  active: false,
  mode: 'free',      // free | timed | hardcore
  question: null,
  score: 0,
  streak: 0,
  timer: null,       // FIX #1: Einziger Timer-Handle
  timeLeft: 30,
  totalTime: 30,
  answered: false,
};

// FIX #4: Globaler Countdown-Handle
let countdownInterval = null;

// Countdown to next competition
const NEXT_COMPETITION = new Date('2025-09-13T10:00:00');

// ──────────────────────────────────────────────
// UTILITY
// ──────────────────────────────────────────────
function gcd(a, b) {
  a = Math.abs(a); b = Math.abs(b);
  return b === 0 ? a : gcd(b, a % b);
}

function reduceFraction(num, den) {
  const g = gcd(Math.abs(num), Math.abs(den));
  return { num: num / g, den: den / g };
}

function generateFraction(difficulty) {
  let num, den, factor;
  try {
    if (difficulty === 'easy') {
      factor = [2,3,4,5,6][Math.floor(Math.random()*5)];
      num = (1 + Math.floor(Math.random()*6)) * factor;
      den = (2 + Math.floor(Math.random()*6)) * factor;
    } else if (difficulty === 'medium') {
      factor = [2,3,4,5,6,7,8][Math.floor(Math.random()*7)];
      num = (2 + Math.floor(Math.random()*10)) * factor;
      den = (3 + Math.floor(Math.random()*10)) * factor;
    } else {
      factor = [6,7,8,9,10,11,12][Math.floor(Math.random()*7)];
      num = (5 + Math.floor(Math.random()*20)) * factor;
      den = (5 + Math.floor(Math.random()*20)) * factor;
      if (num === den) den += factor;
    }
    if (num === 0) num = factor;
    if (den === 0) den = factor;
    const reduced = reduceFraction(num, den);
    return { num, den, reducedNum: reduced.num, reducedDen: reduced.den };
  } catch (e) {
    // Fallback-Bruch
    return { num: 12, den: 18, reducedNum: 2, reducedDen: 3 };
  }
}

// FIX #2: generateWrongAnswers mit maxRetries und garantiertem Fallback
function generateWrongAnswers(correct, count = 3) {
  const wrongs = new Map(); // key → {num, den}
  const correctKey = `${correct.reducedNum}/${correct.reducedDen}`;
  const MAX_RETRIES = 200;
  let attempts = 0;

  while (wrongs.size < count && attempts < MAX_RETRIES) {
    attempts++;
    // Größerer Suchraum: ±4 statt ±2; zusätzlich Multiplikatoren für kleine Brüche
    const range = 4;
    let wNum = correct.reducedNum + Math.floor(Math.random() * (range * 2 + 1)) - range;
    let wDen = correct.reducedDen + Math.floor(Math.random() * (range * 2 + 1)) - range;
    wNum = Math.max(1, wNum);
    wDen = Math.max(2, wDen); // Nenner mindestens 2
    if (wNum === wDen) continue; // Ganzzahl 1 vermeiden (könnte korrekt sein)

    // Sicherstellen dass die falsche Antwort selbst bereits gekürzt ist
    // (sonst verwirrend), aber nicht gleich der richtigen
    const g = gcd(wNum, wDen);
    const rNum = wNum / g;
    const rDen = wDen / g;
    const key = `${rNum}/${rDen}`;
    if (key === correctKey) continue;
    if (!wrongs.has(key)) wrongs.set(key, { num: rNum, den: rDen });
  }

  // FIX #2: Fallback wenn zu wenige gefunden (z.B. bei 1/2)
  if (wrongs.size < count) {
    const fallbacks = [
      { num: correct.reducedNum + 1, den: correct.reducedDen + 1 },
      { num: correct.reducedNum + 2, den: correct.reducedDen },
      { num: correct.reducedNum,     den: correct.reducedDen + 2 },
      { num: correct.reducedNum + 1, den: correct.reducedDen - 1 || 1 },
      { num: correct.reducedNum + 3, den: correct.reducedDen + 2 },
    ];
    for (const fb of fallbacks) {
      if (wrongs.size >= count) break;
      if (fb.num < 1 || fb.den < 1) continue;
      const key = `${fb.num}/${fb.den}`;
      if (key === correctKey || wrongs.has(key)) continue;
      wrongs.set(key, fb);
    }
  }

  return Array.from(wrongs.values()).slice(0, count);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function saveState() {
  try {
    localStorage.setItem('kuerz_state', JSON.stringify(state));
  } catch (e) {
    console.warn('saveState error:', e);
  }
}

function xpForLevel(lvl) { return lvl * 150; }

function addXP(amount) {
  try {
    state.xp += amount;
    const needed = xpForLevel(state.level);
    if (state.xp >= needed) {
      state.xp -= needed;
      state.level++;
      showToast(`🎉 Level ${state.level} erreicht! Igelschwang-Würdig!`);
      if (navigator.vibrate) navigator.vibrate([200,100,200,100,300]);
    }
    saveState();
    updateHeaderXP();
  } catch (e) {
    console.warn('addXP error:', e);
  }
}

function updateHeaderXP() {
  const el = document.getElementById('header-xp');
  if (el) el.textContent = `⚡ ${state.xp} XP`;
}

function showToast(msg, duration = 2800) {
  try {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), duration);
  } catch (e) {}
}

function spawnXPPopup(amount, anchor) {
  try {
    const el = document.createElement('div');
    el.className = 'xp-popup';
    el.textContent = `+${amount} XP`;
    const rect = anchor?.getBoundingClientRect();
    el.style.left = (rect ? rect.left + rect.width / 2 : window.innerWidth / 2) + 'px';
    el.style.top  = (rect ? rect.top : 200) + 'px';
    document.body.appendChild(el);
    setTimeout(() => { if (el.parentNode) el.remove(); }, 1300);
  } catch (e) {}
}

function vibrate(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
}

// ──────────────────────────────────────────────
// NAVIGATION
// ──────────────────────────────────────────────
function navigateTo(page) {
  try {
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    const pg = document.getElementById('page-' + page);
    if (pg) pg.classList.add('active');
    const nav = document.querySelector(`.nav-item[data-page="${page}"]`);
    if (nav) nav.classList.add('active');
    currentPage = page;
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (page === 'home')         renderHome();
    if (page === 'leaderboard')  renderLeaderboard();
    if (page === 'profile')      renderProfile();
    if (page === 'achievements') renderAchievements();
  } catch (e) {
    console.error('navigateTo error:', e);
  }
}

// ──────────────────────────────────────────────
// HOME PAGE
// ──────────────────────────────────────────────

// FIX #4: Nur ein Countdown-Interval gleichzeitig
function renderHome() {
  updateCountdown();
  if (countdownInterval) clearInterval(countdownInterval);
  countdownInterval = setInterval(updateCountdown, 1000);

  // Quick Stats aktualisieren
  const qs = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  qs('qs-solved', state.totalSolved);
  qs('qs-level',  state.level);
  qs('qs-streak', state.bestStreak);
}

function updateCountdown() {
  try {
    const now  = new Date();
    const diff = NEXT_COMPETITION - now;
    const fmt  = n => String(Math.max(0, n)).padStart(2, '0');
    const set  = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = fmt(v); };

    if (diff <= 0) {
      ['cd-days','cd-hours','cd-mins','cd-secs'].forEach(id => set(id, 0));
      return;
    }
    set('cd-days',  Math.floor(diff / 86400000));
    set('cd-hours', Math.floor((diff % 86400000) / 3600000));
    set('cd-mins',  Math.floor((diff % 3600000) / 60000));
    set('cd-secs',  Math.floor((diff % 60000) / 1000));
  } catch (e) {}
}

// ──────────────────────────────────────────────
// TRAINING
// ──────────────────────────────────────────────
let selectedMode = 'free';
let selectedDiff = 'medium';

function selectMode(mode) {
  selectedMode = mode;
  document.querySelectorAll('.mode-card').forEach(c => {
    c.classList.toggle('selected', c.dataset.mode === mode);
  });
}

function selectDiff(diff) {
  selectedDiff = diff;
  document.querySelectorAll('.chip[data-diff]').forEach(c => {
    c.classList.toggle('active', c.dataset.diff === diff);
  });
}

function startTraining() {
  // FIX #5: Flashlight-Modus öffnet direkt, kein Arena-Start
  if (selectedMode === 'flashlight') {
    openFlashlight();
    return;
  }

  // FIX #1: Alten Timer immer zuerst stoppen
  clearInterval(training.timer);
  training.timer = null;

  training.active   = true;
  training.mode     = selectedMode;
  training.score    = 0;
  training.streak   = 0;
  training.answered = false;
  training.timeLeft = selectedMode === 'hardcore' ? 15 : 30;
  training.totalTime = training.timeLeft;

  // Hardcore-Achievement tracken
  if (selectedMode === 'hardcore' && !state.hardcoreStarted) {
    state.hardcoreStarted = true;
    saveState();
  }

  const setup = document.getElementById('training-setup');
  const arena = document.getElementById('fraction-arena');
  if (setup) setup.style.display = 'none';
  if (arena) arena.classList.add('active');

  updateArenaUI();
  nextQuestion(); // nextQuestion ruft resetTimer auf, der Timer wird dort gestartet
}

// FIX #1 + #7: Einziger zentraler Timer-Start
function startTimer() {
  // Immer zuerst stoppen — verhindert mehrere parallele Intervals
  clearInterval(training.timer);
  training.timer = null;

  // Im Free-Modus keinen Timer laufen lassen
  if (training.mode === 'free') {
    // FIX #7: Balken auf 100% setzen und nicht animieren
    const fill = document.getElementById('timer-fill');
    if (fill) {
      fill.style.width = '100%';
      fill.classList.remove('urgent');
    }
    return;
  }

  training.timer = setInterval(() => {
    try {
      training.timeLeft -= 0.1;
      const pct  = Math.max(0, (training.timeLeft / training.totalTime) * 100);
      const fill = document.getElementById('timer-fill');
      if (fill) {
        fill.style.width = pct + '%';
        fill.classList.toggle('urgent', pct < 25);
      }
      if (training.timeLeft <= 0) {
        clearInterval(training.timer);
        training.timer = null;
        timeUp();
      }
    } catch (e) {
      clearInterval(training.timer);
      training.timer = null;
    }
  }, 100);
}

function resetTimer() {
  training.timeLeft = training.totalTime;
  const fill = document.getElementById('timer-fill');
  if (fill) {
    fill.style.width = '100%';
    fill.classList.remove('urgent');
  }
  startTimer(); // startet nur wenn nicht Free-Modus
}

function timeUp() {
  // Guard: Nicht ausführen wenn bereits beantwortet oder Training inaktiv
  if (training.answered || !training.active) return;
  training.streak = 0;
  state.totalSolved++;
  saveState();
  updateArenaUI();
  showToast('⏱ Zeit abgelaufen!');
  vibrate([300]);
  // FIX #1: kein rekursiver Timer-Start hier; nextQuestion übernimmt
  setTimeout(() => {
    if (training.active) nextQuestion();
  }, 800);
}

function nextQuestion() {
  // FIX #1: Timer IMMER stoppen bevor neue Frage und neuer Timer
  clearInterval(training.timer);
  training.timer = null;

  training.answered = false;

  try {
    training.question = generateFraction(selectedDiff);
  } catch (e) {
    training.question = { num: 12, den: 18, reducedNum: 2, reducedDen: 3 };
  }
  const q = training.question;

  // Bruch anzeigen
  const fracNum = document.getElementById('frac-num');
  const fracDen = document.getElementById('frac-den');
  if (fracNum) fracNum.textContent = q.num;
  if (fracDen) fracDen.textContent = q.den;

  // Antworten aufbauen
  const correct = { num: q.reducedNum, den: q.reducedDen };
  let wrongs;
  try {
    wrongs = generateWrongAnswers(correct);
  } catch (e) {
    wrongs = [
      { num: correct.num + 1, den: correct.den + 1 },
      { num: correct.num + 2, den: correct.den },
      { num: correct.num,     den: correct.den + 2 },
    ];
  }
  const all = shuffle([...wrongs, correct]);

  const grid = document.getElementById('answer-grid');
  if (!grid) return;
  grid.innerHTML = '';

  all.forEach(ans => {
    const btn = document.createElement('button');
    btn.className = 'answer-btn';
    // FIX #3: data-Attribute statt querySelector('.frac-num') für eindeutige Selektion
    btn.dataset.ansNum = ans.num;
    btn.dataset.ansDen = ans.den;
    btn.innerHTML = `<div class="frac-wrap"><span class="frac-num-ans">${ans.num}</span><span class="frac-den-ans">${ans.den}</span></div>`;
    btn.addEventListener('click', () => checkAnswer(btn, ans, correct));
    grid.appendChild(btn);
  });

  resetTimer(); // Timer nach dem DOM-Update starten
}

function checkAnswer(btn, answer, correct) {
  if (training.answered || !training.active) return;
  training.answered = true;

  // FIX #1: Timer sofort stoppen
  clearInterval(training.timer);
  training.timer = null;

  const isCorrect = answer.num === correct.num && answer.den === correct.den;

  if (isCorrect) {
    btn.classList.add('correct');
    training.score++;
    training.streak++;
    state.totalSolved++;
    state.correctAnswers++;
    if (training.streak > state.bestStreak) state.bestStreak = training.streak;

    // FIX #5: XP-Berechnung vollständig für alle Modi
    const baseXP = training.mode === 'hardcore' ? 30 : training.mode === 'timed' ? 20 : 10;
    const bonusXP = training.streak >= 5 ? 15 : training.streak >= 3 ? 8 : 0;
    const totalXP = baseXP + bonusXP;
    spawnXPPopup(totalXP, btn);
    addXP(totalXP);
    vibrate([60, 30, 60]);
  } else {
    btn.classList.add('wrong');
    training.streak = 0;
    state.totalSolved++;
    vibrate([300]);

    // FIX #3: Korrekte Antwort über data-Attribute finden (kein querySelector('.frac-num'))
    const allBtns = document.querySelectorAll('#answer-grid .answer-btn');
    allBtns.forEach(b => {
      const bNum = parseInt(b.dataset.ansNum, 10);
      const bDen = parseInt(b.dataset.ansDen, 10);
      if (bNum === correct.num && bDen === correct.den) {
        b.classList.add('correct');
      }
    });
  }

  saveState();
  checkAchievements();
  updateArenaUI();

  setTimeout(() => {
    if (training.active) nextQuestion();
  }, 1200);
}

function updateArenaUI() {
  const el = id => document.getElementById(id);
  if (el('arena-score'))  el('arena-score').textContent  = training.score;
  if (el('arena-streak')) el('arena-streak').textContent = training.streak;
  if (el('arena-total'))  el('arena-total').textContent  = state.totalSolved;
}

function stopTraining() {
  // FIX #1: Timer sauber stoppen
  clearInterval(training.timer);
  training.timer   = null;
  training.active  = false;
  training.answered = true; // timeUp/nextQuestion-Callbacks ignorieren

  const arena = document.getElementById('fraction-arena');
  const setup = document.getElementById('training-setup');
  if (arena) arena.classList.remove('active');
  if (setup) setup.style.display = 'block';

  if (training.score > 0) showToast(`✅ Super! ${training.score} Brüche gekürzt!`);
}

// ──────────────────────────────────────────────
// LEADERBOARD
// ──────────────────────────────────────────────
const MOCK_PLAYERS = [
  { name: 'Heinz Bruchmeister', avatar: '🦔', score: 9870, time: '0.8s', acc: '99%', country: '🇦🇹 Wien', rank: 'Igelschwang Elite' },
  { name: 'Gretl Kürzsimone',   avatar: '🐾', score: 8540, time: '1.1s', acc: '97%', country: '🇦🇹 Graz', rank: 'Kürzmeister' },
  { name: 'Franz Dezimator',    avatar: '🏆', score: 7200, time: '1.3s', acc: '95%', country: '🇦🇹 Linz', rank: 'Kürzmeister' },
  { name: 'Vroni Primzahl',     avatar: '⚡', score: 6100, time: '1.5s', acc: '94%', country: '🇩🇪 München', rank: 'Fortgeschritten' },
  { name: 'Max Kgv',            avatar: '🎯', score: 5400, time: '1.7s', acc: '91%', country: '🇦🇹 Salzburg', rank: 'Fortgeschritten' },
  { name: 'Lotte Ggter',        avatar: '🌟', score: 4200, time: '2.0s', acc: '88%', country: '🇨🇭 Zürich', rank: 'Aufsteiger' },
];

let lbTab = 'score';

function renderLeaderboard() {
  try {
    const players = [...MOCK_PLAYERS, {
      name:   state.profileName,
      avatar: state.profileAvatar,
      score:  state.xp + state.totalSolved * 10,
      time:   '2.5s',
      acc:    state.totalSolved > 0 ? Math.round(state.correctAnswers / state.totalSolved * 100) + '%' : '—',
      country: '🇦🇹 Linz',
      rank:   'Aufsteiger',
      isMe:   true,
    }];

    if (lbTab === 'score')     players.sort((a, b) => b.score - a.score);
    else if (lbTab === 'acc')  players.sort((a, b) => parseFloat(b.acc || 0) - parseFloat(a.acc || 0));
    else                       players.sort((a, b) => parseFloat(a.time) - parseFloat(b.time));

    const container = document.getElementById('lb-list');
    if (!container) return;
    container.innerHTML = '';

    players.forEach((p, i) => {
      const rankClass = i === 0 ? 'top1' : i === 1 ? 'top2' : i === 2 ? 'top3' : '';
      const rankIcon  = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`;
      const rankColorClass = i === 0 ? 'r1' : i === 1 ? 'r2' : i === 2 ? 'r3' : '';
      const isMe = p.isMe || p.name === state.profileName;

      const row = document.createElement('div');
      row.className = `lb-row ${rankClass}`;
      if (isMe) row.style.border = '1.5px solid var(--green-light)';
      row.innerHTML = `
        <div class="lb-rank ${rankColorClass}">${rankIcon}</div>
        <div class="lb-avatar">${p.avatar}</div>
        <div class="lb-info">
          <div class="lb-name">${escapeHtml(p.name)}${isMe ? ' <span style="color:var(--green-light);font-size:11px">● Du</span>' : ''}</div>
          <div class="lb-meta">${p.country} · ${p.rank}</div>
        </div>
        <div class="lb-score">
          <div>${lbTab === 'score' ? p.score + 'pts' : lbTab === 'acc' ? p.acc : p.time}</div>
          <div class="lb-score-sub">${lbTab === 'score' ? 'Punkte' : lbTab === 'acc' ? 'Genauigkeit' : 'Ø Zeit'}</div>
        </div>
      `;
      container.appendChild(row);
    });
  } catch (e) {
    console.error('renderLeaderboard error:', e);
  }
}

function switchLbTab(tab) {
  lbTab = tab;
  document.querySelectorAll('#leaderboard .tab-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  renderLeaderboard();
}

// ──────────────────────────────────────────────
// PROFILE
// ──────────────────────────────────────────────
function renderProfile() {
  try {
    const accuracy = state.totalSolved > 0
      ? Math.round(state.correctAnswers / state.totalSolved * 100) : 0;

    const rankTitles = ['Anfänger', 'Aufsteiger', 'Fortgeschritten', 'Kürzmeister', 'Igelschwang Elite', 'Legende'];
    const rank = rankTitles[Math.min(state.level - 1, rankTitles.length - 1)] || 'Legende';
    const xpNeeded = xpForLevel(state.level);
    const xpPct = Math.min(100, Math.round(state.xp / xpNeeded * 100));

    setHtml('profile-avatar-el', state.profileAvatar);
    setHtml('profile-name-el',   escapeHtml(state.profileName));
    setHtml('profile-rank-el',   rank);
    setHtml('stat-solved',   state.totalSolved);
    setHtml('stat-accuracy', accuracy + '%');
    setHtml('stat-level',    state.level);
    setHtml('stat-xp',       state.xp);
    setHtml('stat-streak',   state.bestStreak);

    try {
      setHtml('stat-joined', new Date(state.joinDate).toLocaleDateString('de-AT', { month: 'short', year: 'numeric' }));
    } catch (e) {
      setHtml('stat-joined', '—');
    }

    setHtml('xp-progress-label', `${state.xp} / ${xpNeeded} XP (Level ${state.level + 1})`);

    const xpBar = document.getElementById('profile-xp-bar');
    if (xpBar) xpBar.style.width = xpPct + '%';
  } catch (e) {
    console.error('renderProfile error:', e);
  }
}

function setHtml(id, val) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = val;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function changeAvatar() {
  const avatars = ['🦔','🎯','⚡','🏆','🌟','🐾','👑','🔥','💎','🦁','🦊','🐉'];
  const idx = avatars.indexOf(state.profileAvatar);
  state.profileAvatar = avatars[(idx + 1) % avatars.length];
  saveState();
  renderProfile();
}

function saveName() {
  const input = document.getElementById('name-input');
  if (input && input.value.trim()) {
    state.profileName = input.value.trim().substring(0, 24);
    saveState();
    renderProfile();
    showToast('✅ Name gespeichert!');
    input.value = '';
  }
}

// ──────────────────────────────────────────────
// ACHIEVEMENTS
// ──────────────────────────────────────────────
const ALL_ACHIEVEMENTS = [
  { id: 'first_fraction', icon: '🎉', name: 'Erste Kürzung',    desc: '1 Bruch erfolgreich gekürzt',       check: s => s.totalSolved >= 1 },
  { id: 'ten_fractions',  icon: '🔟', name: '10-er Kürzung',    desc: '10 Brüche gekürzt',                 check: s => s.totalSolved >= 10 },
  { id: 'hundred',        icon: '💯', name: '100 Brüche',       desc: '100 Brüche gekürzt – Respekt!',     check: s => s.totalSolved >= 100 },
  { id: 'streak5',        icon: '🔥', name: 'Feuerserie',       desc: '5 korrekte Antworten in Folge',     check: s => s.bestStreak >= 5 },
  { id: 'streak10',       icon: '⚡', name: 'Blitzserie',       desc: '10 korrekte Antworten in Folge',    check: s => s.bestStreak >= 10 },
  { id: 'accuracy90',     icon: '🎯', name: 'Scharfschütze',    desc: '90%+ Genauigkeit (min. 20 Brüche)', check: s => s.totalSolved >= 20 && s.correctAnswers / s.totalSolved >= 0.9 },
  { id: 'level5',         icon: '🌟', name: 'Aufsteiger',       desc: 'Level 5 erreicht',                  check: s => s.level >= 5 },
  { id: 'level10',        icon: '👑', name: 'Kürzmeister',      desc: 'Level 10 erreicht',                 check: s => s.level >= 10 },
  { id: 'elite',          icon: '💎', name: 'Igelschwang Elite',desc: 'Level 20 erreicht',                 check: s => s.level >= 20 },
  { id: 'hardcore_start', icon: '💀', name: 'Hardcore-Heini',   desc: 'Erstes Hardcore-Training',          check: s => s.hardcoreStarted },
  { id: 'five_hundred',   icon: '🏆', name: 'Kürzlegende',      desc: '500 Brüche gekürzt',                check: s => s.totalSolved >= 500 },
  { id: 'perfect10',      icon: '🦔', name: 'Igelperfekt',      desc: '10 richtige ohne Fehler',           check: s => s.bestStreak >= 10 },
];

function checkAchievements() {
  try {
    // FIX #6: Defensive Array-Prüfung
    if (!Array.isArray(state.achievements)) state.achievements = [];

    ALL_ACHIEVEMENTS.forEach(ach => {
      try {
        if (!state.achievements.includes(ach.id) && ach.check(state)) {
          state.achievements.push(ach.id);
          saveState();
          setTimeout(() => {
            showToast(`🏅 Erfolg freigeschaltet: "${ach.name}"!`, 3500);
            vibrate([100, 50, 100, 50, 200]);
          }, 500);
        }
      } catch (e) {}
    });
  } catch (e) {
    console.warn('checkAchievements error:', e);
  }
}

function renderAchievements() {
  try {
    const container = document.getElementById('ach-grid');
    if (!container) return;
    container.innerHTML = '';

    // FIX #6: Defensive Array-Prüfung
    const unlocked = Array.isArray(state.achievements) ? state.achievements : [];

    ALL_ACHIEVEMENTS.forEach(ach => {
      const isUnlocked = unlocked.includes(ach.id);
      const card = document.createElement('div');
      card.className = `ach-card ${isUnlocked ? 'unlocked' : 'locked'}`;
      card.innerHTML = `
        ${isUnlocked ? '<span class="ach-unlocked-badge">✅</span>' : ''}
        <div class="ach-icon">${ach.icon}</div>
        <div class="ach-name">${escapeHtml(ach.name)}</div>
        <div class="ach-desc">${escapeHtml(ach.desc)}</div>
      `;
      container.appendChild(card);
    });
  } catch (e) {
    console.error('renderAchievements error:', e);
  }
}

// ──────────────────────────────────────────────
// COMPETITION (Simulation)
// ──────────────────────────────────────────────
const OPPONENTS = [
  { name: 'HansBruch99',  avatar: '🤖', rating: 1450, country: '🇩🇪', specialty: 'Serien-Kürzer' },
  { name: 'ViennaFrac',   avatar: '🎯', rating: 1380, country: '🇦🇹', specialty: 'Speed-Kürzer' },
  { name: 'GrazMath',     avatar: '⚡', rating: 1520, country: '🇦🇹', specialty: 'Hardcore-Experte' },
  { name: 'ZüriBot',      avatar: '🦊', rating: 1290, country: '🇨🇭', specialty: 'Genauigkeits-Ass' },
  { name: 'MünchenFrax',  avatar: '🔥', rating: 1600, country: '🇩🇪', specialty: 'Igelschwang-Fan' },
];

function renderOpponents() {
  try {
    const container = document.getElementById('opponents-list');
    if (!container) return;
    container.innerHTML = '';
    OPPONENTS.forEach((opp, i) => {
      const myRating  = 1200 + state.level * 15;
      const diff      = opp.rating - myRating;
      const diffLabel = diff > 0
        ? `<span style="color:var(--danger)">+${diff}</span>`
        : `<span style="color:var(--green-light)">${diff}</span>`;

      const card = document.createElement('div');
      card.className = 'opponent-card';
      card.innerHTML = `
        <div class="opp-avatar">${opp.avatar}</div>
        <div class="opp-info" style="flex:1">
          <div class="opp-name">${escapeHtml(opp.name)}</div>
          <div class="opp-rating">⭐ ${opp.rating} ELO · ${diffLabel}</div>
          <div class="opp-country">${opp.country} · ${escapeHtml(opp.specialty)}</div>
        </div>
        <div class="opp-challenge">
          <button class="btn btn-sm btn-outline" onclick="challengeOpponent('${escapeHtml(opp.name)}', ${i})">DUELL</button>
        </div>
      `;
      container.appendChild(card);
    });
  } catch (e) {
    console.error('renderOpponents error:', e);
  }
}

function challengeOpponent(name, idx) {
  vibrate([100, 50, 100]);
  showToast(`🥊 Duell gegen ${name} läuft… Kommt im nächsten Update! 😅`);
}

// ──────────────────────────────────────────────
// FLASHLIGHT MODE (FIX #5: vollständige Integration)
// ──────────────────────────────────────────────
function openFlashlight() {
  try {
    const overlay = document.getElementById('flashlight-overlay');
    if (!overlay) return;
    overlay.classList.add('on');
    if (navigator.vibrate) navigator.vibrate([50]);
    newFlashlightTask();
  } catch (e) {
    console.error('openFlashlight error:', e);
  }
}

function newFlashlightTask() {
  try {
    const q  = generateFraction(selectedDiff);
    const el = document.getElementById('flashlight-task');
    if (!el) return;
    el.innerHTML = `
      <div style="margin-bottom:12px;font-size:14px;letter-spacing:3px;color:#aaa;font-family:var(--font-ui)">KÜRZE DIESEN BRUCH</div>
      <div style="font-size:clamp(40px,15vw,80px)">${q.num} / ${q.den}</div>
      <div id="fl-ans" style="margin-top:20px;font-size:14px;color:transparent;font-family:var(--font-ui);cursor:pointer;transition:color 0.3s"
           onclick="this.style.color='#fff'">Tippe zum Aufdecken: ${q.reducedNum} / ${q.reducedDen}</div>
      <button onclick="newFlashlightTask()"
              style="margin-top:28px;padding:12px 28px;background:rgba(255,255,255,0.1);border:1px solid #666;color:#fff;
                     font-family:var(--font-ui);font-size:14px;font-weight:700;letter-spacing:2px;text-transform:uppercase;
                     border-radius:40px;cursor:pointer">NEUE AUFGABE</button>`;
  } catch (e) {
    console.error('newFlashlightTask error:', e);
  }
}

function closeFlashlight() {
  const overlay = document.getElementById('flashlight-overlay');
  if (overlay) overlay.classList.remove('on');
}

// ──────────────────────────────────────────────
// PUSH NOTIFICATIONS
// ──────────────────────────────────────────────
async function requestNotifications() {
  if (!('Notification' in window)) {
    showToast('❌ Benachrichtigungen nicht unterstützt');
    return;
  }
  try {
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      showToast('🔔 Benachrichtigungen aktiviert!');
      setTimeout(() => {
        try {
          new Notification('Igelschwang Kürzverein 🦔', {
            body: 'Zeit fürs Kürzen! Dein Training wartet.',
            icon: 'icons/icon-192.png'
          });
        } catch (e) {}
      }, 2000);
    } else {
      showToast('Benachrichtigungen abgelehnt');
    }
  } catch (e) {
    showToast('Fehler beim Anfordern von Benachrichtigungen');
  }
}

// ──────────────────────────────────────────────
// INSTALL PROMPT
// ──────────────────────────────────────────────
let deferredInstallPrompt = null;

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  const banner = document.getElementById('install-banner');
  if (banner) banner.style.display = 'flex';
});

function installApp() {
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    deferredInstallPrompt.userChoice.then(choice => {
      if (choice.outcome === 'accepted') showToast('🎉 App installiert! Igelschwang-Würdig!');
      deferredInstallPrompt = null;
      const banner = document.getElementById('install-banner');
      if (banner) banner.style.display = 'none';
    }).catch(() => {});
  } else {
    showToast('Füge diese Seite zum Homescreen hinzu (Browser-Menü)');
  }
}

// ──────────────────────────────────────────────
// ONLINE / OFFLINE
// ──────────────────────────────────────────────
function updateOnlineStatus() {
  const banner = document.getElementById('offline-banner');
  if (banner) banner.classList.toggle('show', !navigator.onLine);
}

window.addEventListener('online',  updateOnlineStatus);
window.addEventListener('offline', updateOnlineStatus);

// ──────────────────────────────────────────────
// SERVICE WORKER
// ──────────────────────────────────────────────
async function registerSW() {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('sw.js');
    } catch (e) {
      console.warn('SW registration failed:', e);
    }
  }
}

// ──────────────────────────────────────────────
// URL PARAM ROUTING
// ──────────────────────────────────────────────
function checkURLParams() {
  try {
    const params = new URLSearchParams(window.location.search);
    const page   = params.get('page');
    if (page) navigateTo(page);
  } catch (e) {}
}

// ──────────────────────────────────────────────
// GLOBAL ERROR HANDLER (verhindert White Screen)
// ──────────────────────────────────────────────
window.addEventListener('error', e => {
  console.error('Global error:', e.message, e.filename, e.lineno);
  // Kein White Screen – App läuft weiter
});

window.addEventListener('unhandledrejection', e => {
  console.warn('Unhandled promise rejection:', e.reason);
  e.preventDefault(); // verhindert Konsolenflut
});

// ──────────────────────────────────────────────
// INIT
// ──────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  try {
    registerSW();
    updateOnlineStatus();
    updateHeaderXP();
    renderHome();
    renderOpponents();
    checkURLParams();

    selectMode('free');
    selectDiff('medium');
    checkAchievements();
  } catch (e) {
    console.error('Init error:', e);
  }
});
