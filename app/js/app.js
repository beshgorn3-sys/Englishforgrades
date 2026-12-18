/* Emar Quest — نسخة مبسّطة: النصوص + النطق + الترجمة + اختبارات النصوص من قاعدة البيانات */
import {
  auth, db, doc, getDocs, setDoc, collection, serverTimestamp,
  studentSignIn, signOut, getConfig
} from "./firebase.js";
import { UNITS, READING_TEXTS, QUESTIONS_SEED, VOCAB_SEED, DEFAULT_CONFIG } from "./data.js";
import { OFFLINE_DICT } from "./dict.js";

/* ======================= أدوات ======================= */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s == null ? "" : s).replace(/\uD83C\uDDF8\uD83C\uDDFE\s?/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const norm = s => String(s || "").toLowerCase().replace(/[.,!?؛،:'"()]+/g, "").replace(/\s+/g, " ").trim();
const shuffle = a => [...a].sort(() => Math.random() - .5);
const withTimeout = (p, ms, fb) => Promise.race([p, new Promise(r => setTimeout(() => r(fb), ms))]);
const ME_KEY = "emar_text_me_v1";

function toast(msg) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = msg; t.classList.add("show");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2400);
}

/* ======================= حالة ======================= */
let config = { ...DEFAULT_CONFIG, ttsGender: "female" };
let me = null, authUser = null, authPromise = null, authFailed = false, questions = [], booted = false, loggingIn = false;
let cur = { screen: "home", unit: 1 };
let curText = null, showAr = false, quiz = null, wordWord = "";
let listenSeq = 0, listenTimer = null, listenPaused = false, listenLabel = "🎧 جاهز للاستماع", listenPctVal = 0;

const textsOf = u => READING_TEXTS[String(u)] || READING_TEXTS[u] || [];
const allTexts = () => UNITS.flatMap(u => textsOf(u.n).map(t => ({ ...t, unit: u.n })));
const isTextHidden = (id) => !!(config.hiddenTexts && config.hiddenTexts[id]);
const visibleTextsOf = (u) => textsOf(u).filter(t => !isTextHidden(t.id));
const cleanQText = (s) => String(s || "").replace(/\s*\(from:[^)]+\)\s*/gi, " ").replace(/\s*\(من نص:[^)]+\)\s*/g, " ").replace(/\s{2,}/g, " ").trim();
function cleanQuestion(q) {
  return { ...q, text: cleanQText(q.text), textAr: cleanQText(q.textAr), explanation: cleanQText(q.explanation) };
}
const qCount = () => Math.max(1, Math.min(100, parseInt(config.readingQuestionsCount, 10) || 10));
const questionsOf = tid => questions.filter(q => q.textId === tid && q.skill === "reading");

/* ======================= بدء ======================= */
async function init() {
  authPromise = studentSignIn().catch(() => null);
  const [cfg, qs, user] = await Promise.all([
    withTimeout(getConfig(DEFAULT_CONFIG), 3500, { ...DEFAULT_CONFIG }),
    withTimeout(loadQuestions(), 3500, null),
    withTimeout(authPromise, 3500, null)
  ]);
  config = { ...DEFAULT_CONFIG, ttsGender: "female", ...(cfg || {}) };
  authUser = user || null;
  authFailed = !authUser;
  if (!questions.length) questions = QUESTIONS_SEED.filter(q => q.skill === "reading" && q.textId).map(cleanQuestion);

  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(ME_KEY) || "null"); } catch (e) {}
  if (cached && (!authUser || cached.id === authUser.uid) && config.appOpen !== false) {
    me = cached;
    boot();
  } else {
    showLogin();
  }
  wireEvents();
  loadVoices();
}

async function loadQuestions() {
  try {
    const snap = await getDocs(collection(db, "questions"));
    const rows = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    questions = rows.filter(q => q.skill === "reading" && q.textId).map(cleanQuestion);
  } catch (e) {
    questions = [];
  }
  return questions;
}

function showLogin(err) {
  $("#loading").classList.add("hide");
  $("#loginScreen").classList.remove("hide");
  $("#shell").classList.remove("on");
  $("#loginBtn").disabled = config.appOpen === false;
  $("#loginHint").textContent = config.appOpen === false
    ? (config.maintenanceMsg || "التطبيق قيد الصيانة، نعود قريباً.")
    : "اسأل معلمك عن كود الصف. (الكود الافتراضي: EMAR-2026)";
  if (err) $("#loginErr").textContent = err;
}

async function doLogin() {
  if (config.appOpen === false) return showLogin(config.maintenanceMsg || "التطبيق قيد الصيانة.");
  const name = $("#inName").value.trim();
  const code = $("#inCode").value.trim();
  if (!name) return $("#loginErr").textContent = "اكتب اسمك أولاً.";
  if (code !== config.accessCode) return $("#loginErr").textContent = "كود الصف غير صحيح.";
  if (loggingIn) return;
  loggingIn = true;
  $("#loginErr").textContent = "جارٍ الاتصال…";
  try {
    const user = authUser || (authFailed ? null : await withTimeout(authPromise, 7000, null));
    authUser = user || null;
    authFailed = !authUser;
    const id = authUser?.uid || "local_" + Math.random().toString(36).slice(2, 9);
    me = {
      id, name, classCode: code,
      createdAt: me?.createdAt || new Date().toISOString(),
      lastActive: new Date().toISOString()
    };
    try { localStorage.setItem(ME_KEY, JSON.stringify(me)); } catch (e) {}
    setDoc(doc(db, "students", id), me).catch(() => {});
    boot();
    toast("أهلاً بك يا " + name + " 👋");
  } catch (e) {
    $("#loginErr").textContent = "تعذّر الدخول: " + e.message;
  } finally {
    loggingIn = false;
  }
}

function boot() {
  if (booted) return;
  booted = true;
  $("#loading").classList.add("hide");
  $("#loginScreen").classList.add("hide");
  $("#shell").classList.add("on");
  me.lastActive = new Date().toISOString();
  try { localStorage.setItem(ME_KEY, JSON.stringify(me)); } catch (e) {}
  go("home");
}

async function logout() {
  try { await signOut(auth); } catch (e) {}
  try { localStorage.removeItem(ME_KEY); } catch (e) {}
  me = null; booted = false;
  $("#shell").classList.remove("on");
  showLogin();
}

/* ======================= تنقل ======================= */
function go(screen, unit) {
  stopListen();
  closeWord();
  $("#readingModal").classList.remove("on");
  $("#quiz").classList.remove("on");
  cur = { screen, unit: unit || cur.unit };
  renderHeader();
  renderScreen();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function renderHeader() {
  $("#hello").textContent = "مرحباً " + String(me?.name || "").split(" ")[0] + " 👋";
  $("#topTitle").textContent = cur.screen === "home" ? "النصوص والاختبارات" : "الوحدة " + cur.unit;
}

function renderScreen() {
  const out = cur.screen === "home" ? screenHome() : screenUnit(cur.unit);
  $("#screen").innerHTML = out;
}

function screenHome() {
  const total = UNITS.reduce((a, u) => a + visibleTextsOf(u.n).length, 0);
  const bank = questions.filter(q => q.textId).length;
  return `
    <div class="page-head">
      <h2>اختر الوحدة</h2>
      <span class="tag">${UNITS.length} وحدات · ${total} نصاً</span>
    </div>
    <div class="banner">
      افتح النص لتقرأه وتستمع إليه وترجمته، ثم اختبر نفسك بأسئلة محفوظة في قاعدة البيانات
      (${bank} سؤالاً متاحاً). يحدّد المدير عدد أسئلة كل نص من لوحة التحكم: <b>${qCount()}</b>.
    </div>
    <div class="units-grid">
      ${UNITS.map(u => {
        const list = visibleTextsOf(u.n);
        return `<div class="unit-card" data-unit="${u.n}" role="button" tabindex="0">
          <div class="unit-num">${u.n}</div>
          <h3>${esc(u.title)}</h3>
          <p>${esc(u.module || "")}</p>
          <div class="hint" style="margin-top:8px">${list.length} نصوص · ${list.reduce((a, t) => a + questionsOf(t.id).length, 0)} سؤالاً</div>
        </div>`;
      }).join("")}
    </div>`;
}

function screenUnit(n) {
  const u = UNITS.find(x => x.n === n) || UNITS[0];
  const list = visibleTextsOf(n);
  if (!cur.textId || !list.find(t => t.id === cur.textId)) cur.textId = list[0]?.id || "";
  const t = list.find(x => x.id === cur.textId) || list[0] || null;
  const have = t ? questionsOf(t.id).length : 0;
  const show = Math.min(qCount(), have);
  return `
    <div class="page-head">
      <button class="back" data-act="goHome" aria-label="رجوع">↩</button>
      <h2>${u.n}. ${esc(u.title)}</h2>
      <span class="tag">${list.length} نصوص</span>
    </div>
    <div class="banner">${esc(u.module || "")} — اختر النص من القائمة ثم افتحه للقراءة أو الاختبار.</div>

    <div class="card" style="margin-bottom:14px">
      <div class="field" style="margin:0">
        <label for="textSelect" style="font-weight:900">النص / الدرس</label>
        <select class="input" id="textSelect" data-act="selectText" style="direction:ltr;text-align:left;font-weight:700">
          ${list.map((x, i) => `<option value="${esc(x.id)}" ${x.id === (t && t.id) ? "selected" : ""}>${i + 1}. ${esc(x.title)} — ${esc(x.book || "")}</option>`).join("")}
        </select>
      </div>
    </div>

    ${t ? `
    <div class="reading-item">
      <div style="display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap">
        <div class="unit-num" style="margin:0;flex:0 0 auto">${list.findIndex(x => x.id === t.id) + 1}</div>
        <div style="flex:1;min-width:220px">
          <b style="font-size:1.02rem;direction:ltr;text-align:left;display:block">${esc(t.title)}</b>
          <div class="hint">${esc(t.titleAr || "")}</div>
          <div class="hint" style="margin-top:4px">${esc(t.book || "")} · ${have} سؤالاً في البنك</div>
        </div>
      </div>
      <div class="row2" style="margin-top:12px;gap:8px">
        <button class="btn primary sm" data-act="openText" data-tid="${esc(t.id)}">📖 قراءة النص</button>
        <button class="btn ghost sm" data-act="quizText" data-tid="${esc(t.id)}" ${have ? "" : "disabled"}>📝 اختبار النص ${have ? "(" + show + ")" : ""}</button>
      </div>
      <div style="margin-top:14px;border-top:1px solid #e2e8f0;padding-top:12px">
        <div class="hint" style="margin-bottom:8px;font-weight:800">تبويبات النص (قريباً سنضيف المزيد):</div>
        <div class="row2" style="gap:8px">
          <span class="tag" style="background:#dbeafe;color:#1d4ed8">📖 النص</span>
          <span class="tag" style="opacity:.65">📝 أسئلة (مفعّل من الزر)</span>
          <span class="tag" style="opacity:.55">＋ تبويب لاحق</span>
        </div>
      </div>
    </div>` : '<div class="card">لا توجد نصوص في هذه الوحدة.</div>'}
  `;
}

/* ======================= قارئ النص ======================= */
function findText(tid) { return allTexts().find(t => t.id === tid) || null; }

function openText(tid) {
  curText = findText(tid);
  if (!curText) return toast("النص غير موجود");
  if (isTextHidden(tid)) return toast("هذا النص غير مفعّل حالياً");
  cur.textId = tid;
  cur.unit = curText.unit || cur.unit;
  showAr = false;
  listenPaused = false;
  listenLabel = "🎧 جاهز للاستماع";
  listenPctVal = 0;
  $("#rdMeta").textContent = `${curText.book || ""} — الوحدة ${curText.unit || ""}`;
  $("#rdTitle").textContent = curText.title || "نص القراءة";
  renderReader();
  $("#readingModal").classList.add("on");
  $("#readingModal").scrollTop = 0;
}

function readerStyle() {
  const s = config || {};
  const size = Math.max(14, Math.min(40, +(s.readerFontSize || 18)));
  const weight = Math.max(300, Math.min(900, +(s.readerFontWeight || 400)));
  const maxw = Math.max(420, Math.min(1400, +(s.readerMaxWidth || 860)));
  const color = String(s.readerFontColor || "#1e293b").trim() || "#1e293b";
  const bg = String(s.readerBg || "#ffffff").trim() || "#ffffff";
  return { size, weight, maxw, color, bg };
}
function applyReaderStyle() {
  const st = readerStyle();
  const modalCard = document.querySelector("#readingModal .overlay-card");
  if (modalCard) modalCard.style.maxWidth = st.maxw + "px";
  const box = $("#readerText");
  if (box) {
    box.style.background = st.bg;
    box.style.color = st.color;
    box.style.maxWidth = "100%";
  }
  const p = $("#readerText p");
  if (p) {
    p.style.fontSize = st.size + "px";
    p.style.fontWeight = String(st.weight);
    p.style.color = st.color;
    p.style.direction = "ltr";
    p.style.textAlign = "left";
    p.style.lineHeight = "2.05";
  }
  const title = $("#readerText .rd-title");
  if (title) { title.style.color = st.color; title.style.direction = "ltr"; title.style.textAlign = "left"; }
}

function renderReader() {
  if (!curText) return;
  const text = curText.text || "النص غير متوفر بعد.";
  const ar = curText.textAr || "الترجمة العربية غير متوفرة لهذا النص.";
  const st = readerStyle();
  const list = visibleTextsOf(curText.unit || cur.unit);
  const selector = list.length ? `
    <div class="card" style="margin:0 0 10px">
      <div class="field" style="margin:0">
        <label for="readerTextSelect" style="font-weight:900">اختر النص / الدرس</label>
        <select class="input" id="readerTextSelect" style="direction:ltr;text-align:left;font-weight:700">
          ${list.map((x, i) => `<option value="${esc(x.id)}" ${x.id === curText.id ? "selected" : ""}>${i + 1}. ${esc(x.title)} — ${esc(x.book || "")}</option>`).join("")}
        </select>
      </div>
      <div class="row2" style="gap:8px;margin-top:10px">
        <span class="tag" style="background:#dbeafe;color:#1d4ed8">📖 النص</span>
        <span class="tag" style="opacity:.55">تبويبات إضافية لاحقاً</span>
      </div>
    </div>` : "";
  $("#rdBody").innerHTML = `
    ${selector}
    <div class="banner" style="margin:0 0 10px">اضغط على أي كلمة إنكليزية لتظهر ترجمتها ونطقها.</div>
    <div class="card" style="margin:0 0 10px">
      <div class="row2">
        <button class="btn primary sm" data-act="rdListen">🔊 استمع</button>
        <button class="btn ghost sm" data-act="rdPause">${listenPaused ? "▶ متابعة" : "⏸ إيقاف مؤقت"}</button>
        <button class="btn ghost sm" data-act="rdStop">⏹ إيقاف</button>
        <button class="btn ${showAr ? "primary" : "ghost"} sm" data-act="rdToggleAr">${showAr ? "إخفاء الترجمة" : "🌐 الترجمة العربية"}</button>
        <span class="hint">سرعة الصوت: ${esc(String(ttsRate()))}x</span>
      </div>
      <div style="margin-top:12px">
        <div class="row2" style="justify-content:space-between;font-size:.86rem;font-weight:800;color:#334155">
          <span id="listenStatus">${esc(listenLabel)}</span><span id="listenPct">${listenPctVal}%</span>
        </div>
        <div style="height:10px;background:#dbeafe;border-radius:999px;overflow:hidden;margin-top:6px">
          <div id="listenFill" style="height:100%;width:${listenPctVal}%;background:linear-gradient(90deg,#2563eb,#60a5fa);transition:width .25s"></div>
        </div>
      </div>
    </div>
    <div class="reader-card" id="readerText" style="background:${esc(st.bg)};color:${esc(st.color)}"><div class="rd-title" style="direction:ltr;text-align:left">${esc(curText.title || "")}</div><p style="direction:ltr;text-align:left;font-size:${st.size}px;font-weight:${st.weight};color:${esc(st.color)};line-height:2.05">${esc(text)}</p></div>
    ${showAr ? `<div class="card" style="margin-top:10px"><div style="font-weight:900;color:#1d4ed8;margin-bottom:8px">الترجمة العربية</div><div style="line-height:2;font-size:15px;white-space:pre-wrap">${esc(ar)}</div></div>` : ""}`;
  $("#rdFoot").innerHTML = `
    <button class="btn amber" data-act="quizText" data-tid="${esc(curText.id)}">📝 اختبار هذا النص</button>
    <button class="btn ghost" data-act="rdClose">إغلاق</button>`;
  applyReaderStyle();
  bindTap($("#readerText p"));
  const sel = $("#readerTextSelect");
  if (sel) sel.onchange = () => { const id = sel.value; if (id && id !== curText.id) { stopListen(); openText(id); } };
}

const WORD_RE = /[A-Za-z][A-Za-z'’-]*/g;
function bindTap(p) {
  if (!p) return;
  const text = p.textContent, words = [];
  let m; WORD_RE.lastIndex = 0;
  while ((m = WORD_RE.exec(text))) words.push({ t: m[0], s: m.index, e: WORD_RE.lastIndex });
  let html = "", cursor = 0;
  for (const w of words) {
    html += esc(text.slice(cursor, w.s));
    html += `<span class="w" data-w="${esc(w.t)}">${esc(w.t)}</span>`;
    cursor = w.e;
  }
  html += esc(text.slice(cursor));
  p.innerHTML = html;
  p.onclick = e => {
    const el = e.target.closest(".w");
    if (!el) return;
    e.stopPropagation();
    $$(".w.active").forEach(x => x.classList.remove("active"));
    el.classList.add("active");
    openWord(el.dataset.w);
  };
}

function wordForms(w) {
  const b = String(w || "").toLowerCase().replace(/[’']/g, "'").replace(/[^a-z']/g, "");
  const out = [b];
  const add = x => { if (x && x.length > 1 && !out.includes(x)) out.push(x); };
  if (b.endsWith("ies") && b.length > 3) add(b.slice(0, -3) + "y");
  if (b.endsWith("ied") && b.length > 3) add(b.slice(0, -3) + "y");
  if (b.endsWith("ing") && b.length > 4) {
    add(b.slice(0, -3)); add(b.slice(0, -3) + "e");
    if (b.length > 5 && b.slice(-4, -3) === b.slice(-5, -4)) add(b.slice(0, -4));
  }
  if (b.endsWith("ed") && b.length > 3) {
    add(b.slice(0, -2)); add(b.slice(0, -1));
    if (b.length > 4 && b.slice(-3, -2) === b.slice(-4, -3)) add(b.slice(0, -3));
  }
  if (b.endsWith("es") && b.length > 4) add(b.slice(0, -2));
  if (b.endsWith("s") && b.length > 3) add(b.slice(0, -1));
  if (b.endsWith("ly") && b.length > 4) add(b.slice(0, -2));
  if (b.endsWith("er") && b.length > 4) { add(b.slice(0, -2)); add(b.slice(0, -1)); }
  if (b.endsWith("est") && b.length > 5) { add(b.slice(0, -3)); add(b.slice(0, -2)); }
  return out;
}

function dictLookup(word) {
  for (const f of wordForms(word)) {
    if (OFFLINE_DICT[f]) return OFFLINE_DICT[f];
    const v = VOCAB_SEED.find(x => String(x.word || "").toLowerCase() === f);
    if (v && v.ar) return v.ar;
  }
  return "";
}

const trCacheKey = w => "emar_tr_" + norm(w);
async function onlineTranslate(word) {
  const cached = localStorage.getItem(trCacheKey(word));
  if (cached) return cached;
  try {
    const r = await fetch("https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=ar&q=" + encodeURIComponent(word));
    const j = await r.json();
    const tr = (Array.isArray(j) ? j[0] : (j?.responseData?.translatedText || "")).toString().trim();
    if (tr && !/MYMEMORY|INVALID|PLEASE SELECT|Sorry/i.test(tr)) {
      localStorage.setItem(trCacheKey(word), tr);
      return tr;
    }
  } catch (e) {}
  return "";
}

function openWord(word) {
  wordWord = word || "";
  const base = wordForms(wordWord).find(f => OFFLINE_DICT[f] || VOCAB_SEED.some(v => String(v.word || "").toLowerCase() === f)) || "";
  const entry = VOCAB_SEED.find(v => String(v.word || "").toLowerCase() === base);
  const ar = dictLookup(wordWord) || localStorage.getItem(trCacheKey(wordWord)) || "";
  $("#pwName").textContent = wordWord;
  $("#pwAr").textContent = ar || "…";
  $("#pwIpa").textContent = entry?.ipa || "";
  const syn = entry?.syn ? entry.syn.slice(0, 2).join(" · ") : "";
  $("#pwSyn").innerHTML = syn ? `<b>English synonym:</b> ${esc(syn)}` : "";
  $("#pwEx").innerHTML = entry?.ex ? `<b>Example:</b> ${esc(entry.ex)}` : "";
  const pop = $("#wordPop");
  pop.classList.add("show");
  const el = $$(".w").find(x => x.dataset.w === wordWord);
  const r = el?.getBoundingClientRect();
  pop.style.top = Math.max(70, Math.min(window.innerHeight - 240, (r?.bottom || 120) + 8)) + "px";
  pop.style.left = Math.max(10, Math.min(window.innerWidth - 350, (r?.left || 20))) + "px";
  pop.style.right = "auto";
  if (!ar) onlineTranslate(wordWord).then(tr => {
    if (wordWord !== $("#pwName").textContent || !tr) return;
    $("#pwAr").textContent = tr;
  });
}

function closeWord() {
  $("#wordPop").classList.remove("show");
  $$(".w.active").forEach(x => x.classList.remove("active"));
  wordWord = "";
}

/* ======================= النطق ======================= */
const FEMALE_RE = /female|woman|hazel|zira|aria|jenny|michelle|sonia|samantha|victoria|karen|moira|tessa|fiona|serena|allison|ava|susan|kate|libby|natasha|emma|olivia|sophie|amelie|google uk english female/i;
const MALE_RE = /\bmale\b|\bman\b|david|mark|george|daniel|alex|fred|tom|james|guy|ryan|brian|arthur|oliver|google uk english male/i;

function ttsRate() { const r = +(config.ttsRate || .85); return Math.min(1.4, Math.max(.5, r || .85)); }
function ttsProvider() { return String(config.ttsProvider || "webspeech").toLowerCase(); }
function loadVoices() { try { window.speechSynthesis?.getVoices?.(); } catch (e) {} }
if (window.speechSynthesis) {
  try { speechSynthesis.onvoiceschanged = () => loadVoices(); } catch (e) {}
}

function ttsVoice() {
  const voices = window.speechSynthesis?.getVoices?.() || [];
  const want = String(config.ttsVoice || "").toLowerCase();
  if (want) {
    const exact = voices.find(v => v.name.toLowerCase() === want);
    if (exact) return exact;
    const partial = voices.find(v => v.name.toLowerCase().includes(want));
    if (partial) return partial;
  }
  const en = voices.filter(v => /^en/i.test(v.lang));
  const g = String(config.ttsGender || "female").toLowerCase();
  const female = en.find(v => FEMALE_RE.test(v.name) && !MALE_RE.test(v.name));
  const male = en.find(v => MALE_RE.test(v.name));
  const gb = en.find(v => /^en-GB/i.test(v.lang)) || en.find(v => /^en[-_]/i.test(v.lang));
  if (g === "female" && female) return female;
  if (g === "male" && male) return male;
  return gb || female || male || en[0] || voices[0] || null;
}

let rvLoading = null;
function ensureRV() {
  if (window.responsiveVoice) return Promise.resolve(true);
  if (rvLoading) return rvLoading;
  rvLoading = new Promise(res => {
    const key = String(config.responsiveVoiceKey || "").trim();
    const s = document.createElement("script");
    s.src = "https://code.responsivevoice.org/responsivevoice.js" + (key ? "?key=" + encodeURIComponent(key) : "");
    s.async = true;
    s.onload = () => res(!!window.responsiveVoice);
    s.onerror = () => res(false);
    document.head.appendChild(s);
    setTimeout(() => res(!!window.responsiveVoice), 4000);
  });
  return rvLoading;
}
function rvName() {
  if (config.rvVoice) return config.rvVoice;
  const us = String(config.ttsLang || "en-GB").toLowerCase().startsWith("en-us");
  return String(config.ttsGender || "female").toLowerCase() === "male"
    ? (us ? "US English Male" : "UK English Male")
    : (us ? "US English Female" : "UK English Female");
}
function useRV() {
  return config.useResponsiveVoice === true || ttsProvider() === "responsivevoice" || (ttsProvider() === "auto" && !window.speechSynthesis);
}
function speakRV(text) {
  try {
    window.responsiveVoice.cancel();
    window.responsiveVoice.speak(String(text), rvName(), { rate: ttsRate(), pitch: 1 });
    return true;
  } catch (e) { return false; }
}
function speakWeb(text, onend, cancelFirst = true) {
  if (!window.speechSynthesis || !text) return false;
  if (cancelFirst) { try { speechSynthesis.cancel(); } catch (e) {} }
  const u = new SpeechSynthesisUtterance(String(text));
  const v = ttsVoice();
  if (v) u.voice = v;
  u.lang = (v && v.lang) || config.ttsLang || "en-GB";
  u.rate = ttsRate();
  u.onend = () => onend && onend();
  u.onerror = () => onend && onend();
  try { speechSynthesis.resume(); } catch (e) {}
  speechSynthesis.speak(u);
  return true;
}
function speak(text) {
  if (!text) return;
  // أي نطق مفرد (كلمة/سؤال) يلغي تسلسل استماع النص حتى لا يستأنف بعد الإلغاء
  listenSeq++;
  listenPaused = false;
  if (listenTimer) { clearInterval(listenTimer); listenTimer = null; }
  if (useRV()) {
    ensureRV().then(ok => { if (!(ok && speakRV(text))) speakWeb(text); });
  } else speakWeb(text);
}
function speakStop() {
  try { window.speechSynthesis?.cancel?.(); } catch (e) {}
  try { window.responsiveVoice?.cancel?.(); } catch (e) {}
}

function chunkText(text) {
  const parts = String(text).match(/[^.!?\n]+[.!?]?/g) || [String(text)];
  const chunks = []; let buf = "";
  for (const p of parts) {
    const s = p.trim(); if (!s) continue;
    if ((buf + " " + s).trim().length > 220) { if (buf) chunks.push(buf.trim()); buf = s; }
    else buf = (buf + " " + s).trim();
  }
  if (buf) chunks.push(buf.trim());
  return chunks;
}
function listenProgress(pct, label) {
  if (pct !== undefined && pct !== null) listenPctVal = Math.round(pct);
  if (label) listenLabel = label;
  const fill = $("#listenFill"), txt = $("#listenPct"), st = $("#listenStatus");
  if (fill) fill.style.width = listenPctVal + "%";
  if (txt) txt.textContent = listenPctVal + "%";
  if (st) st.textContent = listenLabel;
}
function updatePauseBtn() {
  const b = document.querySelector('[data-act="rdPause"]');
  if (b) b.textContent = listenPaused ? "▶ متابعة" : "⏸ إيقاف مؤقت";
}
/* إيقاف كامل: يمنع ردود onend/onerror من استئناف النطق بعد الإيقاف */
function stopListen() {
  listenSeq++;
  listenPaused = false;
  if (listenTimer) { clearInterval(listenTimer); listenTimer = null; }
  speakStop();
  listenProgress(0, "⏹ تم الإيقاف");
  updatePauseBtn();
}
function pauseListen() {
  // pause only applies to full-text listening
  if (!$("#listenStatus")) return;
  if (useRV() && window.responsiveVoice) {
    try {
      if (listenPaused) { responsiveVoice.resume(); listenPaused = false; listenProgress(null, "🎧 جارٍ الاستماع…"); }
      else { responsiveVoice.pause(); listenPaused = true; listenProgress(null, "⏸ متوقف مؤقتاً"); }
      updatePauseBtn();
    } catch (e) { toast("تعذّر الإيقاف المؤقت"); }
    return;
  }
  if (window.speechSynthesis) {
    try {
      if (listenPaused) { speechSynthesis.resume(); listenPaused = false; listenProgress(null, "🎧 جارٍ الاستماع…"); }
      else { speechSynthesis.pause(); listenPaused = true; listenProgress(null, "⏸ متوقف مؤقتاً"); }
      updatePauseBtn();
    } catch (e) { toast("تعذّر الإيقاف المؤقت على هذا المتصفح"); }
  }
}
function listenFull() {
  if (!curText?.text) return;
  const seq = ++listenSeq;
  listenPaused = false;
  if (listenTimer) { clearInterval(listenTimer); listenTimer = null; }
  speakStop();
  const chunks = chunkText(curText.text);
  listenProgress(0, "🎧 جارٍ الاستماع…");
  updatePauseBtn();
  if (useRV()) {
    ensureRV().then(ok => {
      if (seq !== listenSeq) return;
      if (ok && speakRV(curText.text)) {
        const secs = Math.max(3, Math.round(chunks.length * 1.8 / ttsRate()));
        let p = 0;
        listenTimer = setInterval(() => {
          if (seq !== listenSeq) { clearInterval(listenTimer); listenTimer = null; return; }
          if (listenPaused) return;
          p = Math.min(100, p + 100 / (secs * 2));
          listenProgress(p);
          if (p >= 100) { clearInterval(listenTimer); listenTimer = null; listenProgress(100, "✅ انتهى الاستماع"); }
        }, 500);
      } else webChunks(chunks, seq);
    });
  } else webChunks(chunks, seq);
}
function webChunks(chunks, seq) {
  let i = 0;
  const next = () => {
    if (seq !== listenSeq) return;
    if (i >= chunks.length) { listenProgress(100, "✅ انتهى الاستماع"); return; }
    const piece = chunks[i++];
    listenProgress(i / chunks.length * 100, "🎧 جارٍ الاستماع…");
    if (!speakWeb(piece, () => { if (seq === listenSeq) next(); }, false)) listenProgress(100, "تعذّر تشغيل الصوت");
  };
  next();
}

/* ======================= اختبار النص ======================= */
function startTextQuiz(tid) {
  const pool = questionsOf(tid);
  if (!pool.length) return toast("لا توجد أسئلة لهذا النص بعد");
  const n = Math.min(qCount(), pool.length);
  quiz = { tid, items: shuffle(pool).slice(0, n), idx: 0, correct: 0, answered: false, showAr: false };
  $("#quiz").classList.add("on");
  $("#quiz").scrollTop = 0;
  $("#qTitle").textContent = "📝 اختبار النص";
  renderQ();
}

function qArabic(q, i) {
  if (q.optionsAr && q.optionsAr[i]) return q.optionsAr[i];
  if (q.type === "true_false") return String(q.options?.[i] || "").toLowerCase() === "true" ? "صح" : "خطأ";
  return "";
}
function isChoice(q) { return q.type === "mcq" || q.type === "true_false" || (q.options || []).length > 0; }
function normAnswer(s) { return norm(s); }

function renderQ() {
  const q = quiz.items[quiz.idx];
  quiz.answered = false;
  $("#qCount").textContent = `السؤال ${quiz.idx + 1} من ${quiz.items.length}`;
  const choice = isChoice(q);
  const ar = quiz.showAr;
  $("#qBody").innerHTML = `
    <div class="card">
      <div class="row2" style="margin-bottom:10px">
        <button class="btn ghost sm" data-act="qSpeak">🔊 نطق السؤال</button>
        <button class="btn ${ar ? "primary" : "ghost"} sm" data-act="qToggleAr">${ar ? "إخفاء ترجمة السؤال" : "🌐 ترجمة السؤال"}</button>
      </div>
      <div class="qtext" style="direction:ltr;text-align:left">${esc(q.text || "")}</div>
      ${ar && q.textAr ? `<div class="q-ar"><b>الترجمة:</b> ${esc(q.textAr)}</div>` : ""}
      ${choice ? `<div style="margin-top:10px">${(q.options || []).map((o, i) => {
          const isLatin = /[A-Za-z]/.test(String(o || ""));
          let arOpt = qArabic(q, i);
          if (!arOpt && isLatin) {
            const key = String(o || "").trim().toLowerCase();
            arOpt = OFFLINE_DICT[key] || "";
          }
          const showAr = arOpt && !(isLatin && norm(arOpt) === norm(o));
          return `
        <button class="opt" data-act="answer" data-o="${esc(o)}">
          <span class="k">${i + 1}</span>
          <span style="flex:1;min-width:0">
            <span style="display:block;direction:${isLatin ? "ltr" : "rtl"};text-align:${isLatin ? "left" : "right"};unicode-bidi:plaintext">${esc(o)}</span>
            ${showAr ? `<span style="display:block;font-size:13px;color:#0f766e;margin-top:5px;direction:rtl;text-align:right;line-height:1.7">${esc(arOpt)}</span>` : ""}
          </span>
          <span class="btn ghost sm" data-act="qSpeakOpt" data-o="${esc(o)}" style="padding:4px 8px;min-width:auto">🔊</span>
        </button>`; }).join("")}</div>`
      : `<input class="input" id="qInput" placeholder="اكتب إجابتك…" style="direction:ltr;text-align:left">`}
    </div>`;
  $("#qFoot").innerHTML = choice
    ? `<button class="btn ghost" data-act="quizClose">إلغاء</button>`
    : `<button class="btn ghost" data-act="quizClose">إلغاء</button><button class="btn primary" data-act="checkAnswer">تحقق ←</button>`;
}

function answer(val) {
  if (!quiz || quiz.answered) return;
  quiz.answered = true;
  const q = quiz.items[quiz.idx];
  const right = normAnswer(val) === normAnswer(q.answer);
  if (right) { quiz.correct++; toast("✅ إجابة صحيحة"); }
  else toast("❌ الإجابة: " + (q.answer || "—"));
  $$("#qBody .opt").forEach(b => {
    if (normAnswer(b.dataset.o) === normAnswer(q.answer)) b.classList.add("correct");
    else if (normAnswer(b.dataset.o) === normAnswer(val)) b.classList.add("wrong");
  });
  if (q.explanation) {
    const box = $("#qBody .card");
    if (box) box.insertAdjacentHTML("beforeend", `<div class="hint" style="margin-top:8px;line-height:1.8"><b>شرح:</b> ${esc(q.explanation)}</div>`);
  }
  $("#qFoot").innerHTML = `<button class="btn primary" data-act="nextQ">${quiz.idx + 1 >= quiz.items.length ? "عرض النتيجة" : "السؤال التالي ←"}</button>`;
}

function checkAnswer() {
  if (!quiz || quiz.answered) return;
  answer($("#qInput")?.value || "");
}

function nextQ() {
  if (!quiz) return;
  if (quiz.idx + 1 >= quiz.items.length) finishQuiz();
  else { quiz.idx++; renderQ(); }
}

async function finishQuiz() {
  const q = quiz;
  const pctScore = Math.round(q.correct / Math.max(1, q.items.length) * 100);
  $("#qCount").textContent = "اكتمل الاختبار";
  $("#qBody").innerHTML = `
    <div class="result">
      <div class="score-circle" style="--p:${pctScore}"><span>${pctScore}%</span></div>
      <h2 style="margin:10px 0">${pctScore >= 70 ? "أحسنت! 🎉" : "واصل التعلّم 💪"}</h2>
      <p class="hint">${q.correct} إجابة صحيحة من ${q.items.length}</p>
      <div class="row2" style="justify-content:center;margin-top:14px">
        <button class="btn primary" data-act="quizRetry">إعادة الاختبار</button>
        <button class="btn ghost" data-act="quizClose">إغلاق</button>
      </div>
    </div>`;
  $("#qFoot").innerHTML = "";
  const tid = q.tid;
  try {
    await setDoc(doc(db, "attempts", `${me.id}_${Date.now()}`), {
      uid: me.id, unit: findText(tid)?.unit || null, textId: tid,
      score: pctScore, correct: q.correct, total: q.items.length,
      at: serverTimestamp()
    });
  } catch (e) {}
}

function closeQuiz() {
  speakStop();
  $("#quiz").classList.remove("on");
  quiz = null;
}

/* ======================= أحداث ======================= */
function wireEvents() {
  $("#loginBtn").addEventListener("click", doLogin);
  $("#inCode").addEventListener("keydown", e => { if (e.key === "Enter") doLogin(); });
  $("#inName").addEventListener("keydown", e => { if (e.key === "Enter") $("#inCode").focus(); });
  $("#pwClose").addEventListener("click", closeWord);
  $("#pwSpeak").addEventListener("click", () => speak(wordWord));

  $("#screen").addEventListener("click", e => {
    const u = e.target.closest("[data-unit]");
    if (u) { go("unit", +u.dataset.unit); return; }
  });
  $("#screen").addEventListener("keydown", e => {
    const u = e.target.closest("[data-unit]");
    if (u && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); go("unit", +u.dataset.unit); }
  });
  $("#screen").addEventListener("change", e => {
    const sel = e.target.closest("#textSelect");
    if (sel) { cur.textId = sel.value; renderScreen(); }
  });

  document.addEventListener("click", e => {
    const b = e.target.closest("[data-act]");
    if (!b) { if (!$("#wordPop").contains(e.target)) closeWord(); return; }
    const a = b.dataset.act;
    if (a === "logout") logout();
    else if (a === "goHome") go("home");
    else if (a === "openText") openText(b.dataset.tid);
    else if (a === "quizText") { closeWord(); startTextQuiz(b.dataset.tid); }
    else if (a === "rdClose") { stopListen(); $("#readingModal").classList.remove("on"); }
    else if (a === "rdListen") listenFull();
    else if (a === "rdPause") pauseListen();
    else if (a === "rdStop") stopListen();
    else if (a === "rdToggleAr") { showAr = !showAr; renderReader(); }
    else if (a === "quizClose") closeQuiz();
    else if (a === "quizRetry") { const tid = quiz?.tid; closeQuiz(); startTextQuiz(tid); }
    else if (a === "qSpeak") speak(quiz?.items?.[quiz.idx]?.text);
    else if (a === "qSpeakOpt") { e.stopPropagation(); speak(b.dataset.o); }
    else if (a === "qToggleAr") { quiz.showAr = !quiz.showAr; renderQ(); }
    else if (a === "answer") answer(b.dataset.o);
    else if (a === "checkAnswer") checkAnswer();
    else if (a === "nextQ") nextQ();
  });

  $("#readingModal").addEventListener("click", e => { if (e.target.id === "readingModal") { stopListen(); $("#readingModal").classList.remove("on"); } });
  window.addEventListener("beforeunload", speakStop);
}

init().catch(e => {
  console.error(e);
  $("#loading").classList.add("hide");
  showLogin("تعذّر تحميل التطبيق: " + e.message);
});
