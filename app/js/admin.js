/* Emar Quest — لوحة المدير المبسّطة: النصوص، الأسئلة، إعدادات النطق والاختبار */
import {
  auth, db, doc, getDoc, getDocs, setDoc, deleteDoc, writeBatch,
  onAuthStateChanged, signOut, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, firebaseConfig
} from "./firebase.js";
import { UNITS, READING_TEXTS, QUESTIONS_SEED, DEFAULT_CONFIG } from "./data.js";

/* ======================= أدوات ======================= */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s == null ? "" : s).replace(/\uD83C\uDDF8\uD83C\uDDFE\s?/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const uid = p => p + Math.random().toString(36).slice(2, 9);
const shuffle = a => [...a].sort(() => Math.random() - .5);
const TITLES = {
  overview: ["نظرة عامة", "النصوص والأسئلة المحفوظة"],
  control: ["التحكم بالتطبيق", "الدخول، عدد الأسئلة، والنطق"],
  questions: ["بنك الأسئلة", "أسئلة النصوص المحفوظة في قاعدة البيانات"],
  settings: ["الإعدادات", "تهيئة المحتوى والنسخ الاحتياطي"]
};
const TYPES = { mcq: "اختيار من متعدد", true_false: "صح / خطأ", fill_blank: "إكمال فراغ", short_answer: "إجابة قصيرة" };
const FEMALE_RE = /female|woman|hazel|zira|aria|jenny|michelle|sonia|samantha|victoria|karen|moira|tessa|fiona|serena|allison|ava|susan|kate|libby|natasha|emma|olivia|sophie|amelie/i;
const MALE_RE = /\bmale\b|\bman\b|david|mark|george|daniel|alex|fred|tom|james|guy|ryan|brian|arthur|oliver/i;

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2400);
}
function openModal({ title, body, footer, wide }) {
  const r = $("#modalRoot");
  r.innerHTML = `<div class="scrim"></div><div class="modal ${wide ? "wide" : ""}" role="dialog">
    <header><h3>${esc(title)}</h3><button class="x" data-close>✕</button></header>
    <div class="mbody">${body}</div>${footer ? `<footer>${footer}</footer>` : ""}</div>`;
  r.classList.add("open");
  r.querySelector(".scrim").onclick = closeModal;
  r.querySelectorAll("[data-close]").forEach(b => b.onclick = closeModal);
  return r;
}
function closeModal() { $("#modalRoot").classList.remove("open"); $("#modalRoot").innerHTML = ""; }
function confirmBox(title, msg, yes) {
  openModal({ title, body: `<p style="margin:0;font-size:13.5px;line-height:1.8">${msg}</p>`,
    footer: `<button class="btn danger" id="yes">تأكيد</button><button class="btn ghost" data-close>إلغاء</button>` });
  $("#yes").onclick = () => { closeModal(); yes(); };
}
function download(name, text, type) {
  const b = new Blob([text], { type: type || "application/json;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(b); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const textsOf = u => READING_TEXTS[String(u)] || READING_TEXTS[u] || [];
const allTexts = () => UNITS.flatMap(u => textsOf(u.n).map(t => ({ ...t, unit: u.n })));
const textTitle = id => allTexts().find(t => t.id === id)?.title || id || "عام";
const cleanQText = (s) => String(s || "").replace(/\s*\(from:[^)]+\)\s*/gi, " ").replace(/\s*\(من نص:[^)]+\)\s*/g, " ").replace(/\s{2,}/g, " ").trim();
const cleanQuestion = (q) => ({ ...q, text: cleanQText(q.text), textAr: cleanQText(q.textAr), explanation: cleanQText(q.explanation) });

/* ======================= حالة ======================= */
let view = "overview", adminUid = null;
const state = { settings: { ...DEFAULT_CONFIG, ttsGender: "female" }, questions: [], counts: {} };
let qUnit = "", qText = "", qSearch = "";

/* ======================= دخول المدير ======================= */
onAuthStateChanged(auth, async user => {
  if (!user) { showLogin(); return; }
  adminUid = user.uid;
  try {
    const a = await getDoc(doc(db, "admins", user.uid));
    if (!a.exists() || !a.data().isAdmin) {
      showLogin("هذا الحساب ليس مديراً. أضف مستنداً في admins/" + user.uid + " بقيمة {isAdmin: true}.");
      return;
    }
    await loadAll();
    showApp();
  } catch (e) {
    showLogin("تعذّر الاتصال بـ Firestore: " + e.message);
  }
});
function showLogin(err) {
  $("#app").classList.remove("on"); $("#login").style.display = "";
  if (err) $("#loginErr").textContent = err;
}
function showApp() { $("#login").style.display = "none"; $("#app").classList.add("on"); setView("overview"); }
function authErr(e) {
  const c = String(e.code || "") + " " + String(e.message || "");
  if (c.includes("configuration-not-found") || c.includes("operation-not-allowed")) return "فعّل Email/Password في Firebase Authentication.";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found")) return "البريد أو كلمة المرور غير صحيحة.";
  if (c.includes("email-already-in-use")) return "هذا البريد مستخدم — استخدم دخول المدير.";
  if (c.includes("weak-password")) return "كلمة المرور 6 أحرف على الأقل.";
  if (c.includes("invalid-email")) return "صيغة البريد غير صحيحة.";
  return "فشل الدخول: " + e.message;
}
$("#adLogin").onclick = async () => {
  try { await signInWithEmailAndPassword(auth, $("#adEmail").value.trim(), $("#adPass").value); }
  catch (e) { $("#loginErr").textContent = authErr(e); }
};
$("#adSignup").onclick = async () => {
  try { await createUserWithEmailAndPassword(auth, $("#adEmail").value.trim(), $("#adPass").value); }
  catch (e) { $("#loginErr").textContent = authErr(e); }
};
$("#logoutBtn").onclick = async () => { await signOut(auth); };

/* ======================= قراءة ======================= */
async function loadAll() {
  const [cfgSnap, qSnap] = await Promise.all([
    getDoc(doc(db, "config", "app")),
    getDocs(collection(db, "questions"))
  ]);
  state.settings = { ...DEFAULT_CONFIG, ttsGender: "female", ...(cfgSnap.exists() ? cfgSnap.data() : {}) };
  state.questions = qSnap.docs.map(d => ({ ...d.data(), id: d.id })).filter(q => q.textId && q.skill === "reading").map(cleanQuestion);
}

async function put(col, id, obj) {
  try { await setDoc(doc(db, col, id), obj, { merge: false }); }
  catch (e) { toast("خطأ حفظ: " + e.message); }
}
async function remove(col, id) {
  try { await deleteDoc(doc(db, col, id)); }
  catch (e) { toast("خطأ حذف: " + e.message); }
}
async function patchCfg(obj) {
  state.settings = { ...state.settings, ...obj };
  try { await setDoc(doc(db, "config", "app"), state.settings, { merge: true }); }
  catch (e) { toast("خطأ حفظ: " + e.message); }
}

/* ======================= تنقل ======================= */
$("#nav").addEventListener("click", e => {
  const b = e.target.closest("[data-view]");
  if (b) setView(b.dataset.view);
});
function setView(v) {
  if (!TITLES[v]) v = "overview";
  view = v;
  $$("#nav .nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === v));
  $("#pageTitle").textContent = TITLES[v][0];
  $("#pageSub").textContent = TITLES[v][1];
  render();
}
function render() {
  const f = { overview: viewOverview, control: viewControl, questions: viewQuestions, settings: viewSettings }[view];
  $("#view").innerHTML = f();
  const st = $("#appStatus"), open = state.settings.appOpen !== false;
  st.className = "status-pill " + (open ? "" : "off");
  st.innerHTML = `<span class="dot"></span> ${open ? "التطبيق مفتوح" : "التطبيق مغلق"}`;
  bindView();
}
function bindView() {
  $$("#view [data-go]").forEach(b => b.onclick = () => setView(b.dataset.go));
  if (view === "control") bindControl();
  if (view === "questions") bindQuestions();
  if (view === "settings") bindSettings();
}

/* ======================= نظرة عامة ======================= */
function viewOverview() {
  const withQ = new Set(state.questions.map(q => q.textId)).size;
  const s = state.settings;
  return `
    <div class="banner blue">هذه النسخة مخصّصة للنصوص فقط: قراءة، نطق، ترجمة، وأسئلة محفوظة تُجلب لكل نص بعدد يحدّده المدير.</div>
    <div class="stat-row">
      <div class="stat"><div class="n">${UNITS.length}</div><div class="l">وحدات</div></div>
      <div class="stat"><div class="n">${allTexts().length}</div><div class="l">نصوص</div></div>
      <div class="stat"><div class="n">${state.questions.length}</div><div class="l">أسئلة في قاعدة البيانات</div></div>
      <div class="stat"><div class="n">${withQ}</div><div class="l">نصوص لها أسئلة</div></div>
      <div class="stat"><div class="n">${s.readingQuestionsCount || 10}</div><div class="l">أسئلة لكل طالب</div></div>
    </div>
    <div class="grid cards-2">
      <div class="card"><div class="pad"><h3>الاختبارات</h3>
        <p class="hint">عند ضغط الطالب على «اختبار النص» يُجلب ${s.readingQuestionsCount || 10} سؤالاً من بنك الأسئلة الخاص بهذا النص (عشوائياً).</p>
        <button class="btn primary sm" data-go="questions">إدارة بنك الأسئلة</button>
      </div></div>
      <div class="card"><div class="pad"><h3>الإعدادات السريعة</h3>
        <div class="kv"><span>حالة التطبيق</span><b>${s.appOpen !== false ? "مفتوح" : "مغلق"}</b></div>
        <div class="kv"><span>كود الصف</span><b dir="ltr">${esc(s.accessCode || "")}</b></div>
        <div class="kv"><span>صوت النطق</span><b>${esc(s.ttsGender || "female")}</b></div>
        <button class="btn ghost sm" style="margin-top:10px" data-go="control">فتح لوحة التحكم</button>
      </div></div>
    </div>`;
}

/* ======================= التحكم ======================= */
function swRow(id, title, desc, on) {
  return `<div class="switch-row"><div><div class="t">${title}</div><div class="d">${desc}</div></div>
    <label class="switch"><input type="checkbox" id="${id}" ${on ? "checked" : ""}><span></span></label></div>`;
}
function viewControl() {
  const s = state.settings;
  const rv = s.rvVoice || "UK English Female";
  return `
    <div class="grid cards-2">
      <div class="card"><div class="pad"><h3>حالة التطبيق والدخول</h3>
        ${swRow("sw_appOpen", "فتح التطبيق", "عند الإغلاق لا يستطيع الطالب الدخول.", s.appOpen !== false)}
        ${swRow("sw_registrationOpen", "تسجيل طلاب جدد", "السماح بالدخول بكود الصف.", s.registrationOpen !== false)}
        <div class="field" style="margin-top:12px"><label>كود الصف</label>
          <div class="row2"><input class="input" id="codeVal" value="${esc(s.accessCode || "")}" style="direction:ltr" dir="ltr">
          <button class="btn ghost sm" id="regenCode">🎲</button></div>
        </div>
        <button class="btn primary sm" id="saveCode">حفظ الكود</button>
        <hr style="border:none;border-top:1px solid #e6ecef;margin:14px 0">
        <div class="field"><label>رسالة الصيانة</label><input class="input" id="maintMsg" value="${esc(s.maintenanceMsg || "")}"></div>
        <button class="btn ghost sm" id="saveMaint">حفظ الرسالة</button>
      </div></div>

      <div class="card"><div class="pad"><h3>اختبار النص</h3>
        <p class="hint">عدد الأسئلة الذي يُجلب لكل نص من قاعدة البيانات.</p>
        <div class="field"><label>عدد الأسئلة لكل نص</label>
          <input class="input" id="readingQCount" type="number" min="1" max="100" value="${esc(String(s.readingQuestionsCount || 10))}">
        </div>
        <button class="btn primary sm" id="saveReadingQCount">حفظ العدد</button>
        <div class="hint" style="margin-top:10px">إذا كان بنك النص يحتوي أسئلة أقل من العدد المحدد، يُعرض المتاح فقط.</div>
      </div></div>
    </div>

    <div class="card" style="margin-top:14px"><div class="pad"><h3>نطق النصوص</h3>
      <div class="form-grid">
        <div class="field"><label>مزوّد الصوت</label>
          <select class="select" id="ttsProvider">
            <option value="webspeech" ${s.ttsProvider === "webspeech" || !s.ttsProvider ? "selected" : ""}>Web Speech (الافتراضي)</option>
            <option value="responsivevoice" ${s.ttsProvider === "responsivevoice" ? "selected" : ""}>ResponsiveVoice</option>
            <option value="auto" ${s.ttsProvider === "auto" ? "selected" : ""}>تلقائي</option>
          </select>
        </div>
        <div class="field"><label>نوع الصوت</label>
          <select class="select" id="ttsGender">
            <option value="female" ${(s.ttsGender || "female") === "female" ? "selected" : ""}>👩 أنثى (موصى به)</option>
            <option value="male" ${s.ttsGender === "male" ? "selected" : ""}>👨 ذكر</option>
            <option value="any" ${s.ttsGender === "any" ? "selected" : ""}>أي صوت</option>
          </select>
        </div>
        <div class="field full"><label>الصوت المفضل (Web Speech)</label><select class="select" id="ttsVoice"><option value="">تلقائي</option></select></div>
        <div class="field"><label>صوت ResponsiveVoice</label>
          <select class="select" id="rvVoice">
            ${["UK English Female", "US English Female", "UK English Male", "US English Male"].map(v => `<option value="${v}" ${rv === v ? "selected" : ""}>${v}</option>`).join("")}
          </select>
        </div>
        <div class="field"><label>سرعة/بطء الصوت: <b id="ttsRateVal">${esc(String(s.ttsRate || .85))}</b></label>
          <input type="range" id="ttsRate" min="0.4" max="1.3" step="0.05" value="${esc(String(s.ttsRate || .85))}" style="width:100%">
          <div class="hint">0.4 بطيء جداً — 1 طبيعي</div>
        </div>
      </div>
      <div class="field"><label>نص التجربة</label><input class="input" id="ttsSample" value="Education is not only about school." style="direction:ltr" dir="ltr"></div>
      <div class="row2">
        <button class="btn primary sm" id="saveTts">حفظ إعدادات الصوت</button>
        <button class="btn ghost sm" id="testTts">🔊 تجربة</button>
        <button class="btn ghost sm" id="testFemale">👩 تجربة صوت نسائي</button>
      </div>
      <div class="hint" style="margin-top:8px">تُطبَّق الإعدادات عند فتح الطالب للتطبيق أو تحديثه.</div>
    </div></div>

    <div class="card" style="margin-top:14px"><div class="pad"><h3>ظهور النصوص للطلاب</h3>
      <p class="hint">فعّل أو عطّل ظهور كل نص للطلاب. النص المعطّل يختفي من القوائم ولا يمكن فتحه.</p>
      <div style="max-height:320px;overflow:auto;border:1px solid #e6ecef;border-radius:10px;padding:8px 10px;background:#fafcfd">
        ${UNITS.map(u => {
          const list = READING_TEXTS[String(u.n)] || READING_TEXTS[u.n] || [];
          return `<div style="margin:8px 0 10px"><div style="font-weight:900;color:#0f172a;margin-bottom:6px">${u.n}. ${esc(u.title)}</div>
            ${list.map(t => {
              const hidden = !!(s.hiddenTexts && s.hiddenTexts[t.id]);
              return `<label class="inline-check" style="display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-bottom:1px dashed #edf2f5">
                <input type="checkbox" class="textVis" data-text-id="${esc(t.id)}" ${hidden ? "" : "checked"} style="margin-top:4px">
                <span><span style="display:block;direction:ltr;text-align:left;font-size:13px">${esc(t.title)}</span><span class="hint">${esc(t.book||"")} ${hidden ? '<b style="color:#b91c1c">— مخفي</b>' : '<b style="color:#166534">— ظاهر</b>'}</span></span>
              </label>`;
            }).join("")}
          </div>`;
        }).join("")}
      </div>
      <div class="row2" style="margin-top:10px">
        <button class="btn primary sm" id="saveTextVis">حفظ ظهور النصوص</button>
        <button class="btn ghost sm" id="showAllTexts">إظهار الكل</button>
      </div>
    </div></div>

    <div class="card" style="margin-top:14px"><div class="pad"><h3>مظهر إطار النص المنبثق</h3>
      <p class="hint">يتحكم بشكل النص داخل نافذة القراءة (الحجم، اللون، السماكة، عرض الإطار، الخلفية).</p>
      <div class="form-grid">
        <div class="field"><label>حجم الخط (px)</label><input class="input" id="readerFontSize" type="number" min="14" max="40" value="${esc(String(s.readerFontSize || 18))}"></div>
        <div class="field"><label>سماكة الخط</label>
          <select class="select" id="readerFontWeight">
            ${[["300","خفيف"],["400","عادي"],["500","متوسط"],["600","غامق"],["700","غامق جداً"],["800","ثقيل"]].map(([v,l])=>`<option value="${v}" ${String(s.readerFontWeight||400)===v?"selected":""}>${l} (${v})</option>`).join("")}
          </select>
        </div>
        <div class="field"><label>لون الخط</label><div class="row2"><input class="input" id="readerFontColor" type="color" value="${esc(String(s.readerFontColor || "#1e293b"))}" style="max-width:90px;padding:4px;height:42px"><input class="input" id="readerFontColorText" value="${esc(String(s.readerFontColor || "#1e293b"))}" dir="ltr" style="flex:1"></div></div>
        <div class="field"><label>لون خلفية الإطار</label><div class="row2"><input class="input" id="readerBg" type="color" value="${esc(String(s.readerBg || "#ffffff"))}" style="max-width:90px;padding:4px;height:42px"><input class="input" id="readerBgText" value="${esc(String(s.readerBg || "#ffffff"))}" dir="ltr" style="flex:1"></div></div>
        <div class="field"><label>عرض الإطار (px)</label><input class="input" id="readerMaxWidth" type="number" min="420" max="1400" value="${esc(String(s.readerMaxWidth || 860))}"></div>
        <div class="field"><label>معاينة</label><div id="readerPreview" style="border:1px solid #cbd5e1;border-radius:10px;padding:10px;direction:ltr;text-align:left;background:${esc(String(s.readerBg||"#ffffff"))};color:${esc(String(s.readerFontColor||"#1e293b"))};font-size:${esc(String(s.readerFontSize||18))}px;font-weight:${esc(String(s.readerFontWeight||400))}">Education is not only about school.</div></div>
      </div>
      <div class="row2" style="margin-top:10px">
        <button class="btn primary sm" id="saveReaderStyle">حفظ مظهر النص</button>
        <button class="btn ghost sm" id="resetReaderStyle">استعادة الافتراضي</button>
      </div>
    </div></div>`;
}

function bindControl() {
  ["appOpen", "registrationOpen"].forEach(k => {
    const el = $("#sw_" + k);
    if (el) el.onchange = () => { patchCfg({ [k]: el.checked }); toast("تم الحفظ"); };
  });
  $("#regenCode").onclick = () => {
    const c = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let v = "EMAR-"; for (let i = 0; i < 4; i++) v += c[Math.floor(Math.random() * c.length)];
    $("#codeVal").value = v;
  };
  $("#saveCode").onclick = () => {
    const v = $("#codeVal").value.trim();
    if (v.length < 4) return toast("الكود قصير");
    patchCfg({ accessCode: v }); toast("تم حفظ الكود");
  };
  $("#saveMaint").onclick = () => { patchCfg({ maintenanceMsg: $("#maintMsg").value.trim() }); toast("تم الحفظ"); };
  $("#saveReadingQCount").onclick = () => {
    const n = Math.max(1, Math.min(100, parseInt($("#readingQCount").value, 10) || 10));
    patchCfg({ readingQuestionsCount: n }); toast("تم حفظ عدد الأسئلة");
  };

  const voiceSel = $("#ttsVoice"), providerSel = $("#ttsProvider"), genderSel = $("#ttsGender"), rateEl = $("#ttsRate");
  const wanted = state.settings.ttsVoice || "";
  function fillVoices() {
    const voices = window.speechSynthesis?.getVoices?.() || [];
    const sortV = a => [...a].sort((x, y) => x.name.localeCompare(y.name));
    const en = voices.filter(v => /^en/i.test(v.lang));
    const fem = sortV(en.filter(v => FEMALE_RE.test(v.name) && !MALE_RE.test(v.name)));
    const male = sortV(en.filter(v => MALE_RE.test(v.name)));
    const other = sortV(en.filter(v => !FEMALE_RE.test(v.name) && !MALE_RE.test(v.name)));
    const opts = [`<option value="">تلقائي (حسب نوع الصوت)</option>`];
    if (fem.length) opts.push(`<option disabled>── نسائية ──</option>`, ...fem.map(v => `<option value="${esc(v.name)}">${esc(v.name)} (${esc(v.lang)})</option>`));
    if (male.length) opts.push(`<option disabled>── ذكورية ──</option>`, ...male.map(v => `<option value="${esc(v.name)}">${esc(v.name)} (${esc(v.lang)})</option>`));
    if (other.length) opts.push(`<option disabled>── أخرى ──</option>`, ...other.map(v => `<option value="${esc(v.name)}">${esc(v.name)} (${esc(v.lang)})</option>`));
    voiceSel.innerHTML = opts.join("");
    if (wanted) voiceSel.value = wanted;
    else if ((state.settings.ttsGender || "female") === "female" && fem.length) voiceSel.value = fem[0].name;
  }
  fillVoices();
  if (window.speechSynthesis) speechSynthesis.onvoiceschanged = fillVoices;
  genderSel.onchange = fillVoices;
  rateEl.oninput = () => { $("#ttsRateVal").textContent = (+rateEl.value).toFixed(2); };

  $("#saveTts").onclick = () => patchCfg({
    ttsProvider: providerSel.value,
    ttsGender: genderSel.value,
    ttsVoice: voiceSel.value || "",
    rvVoice: $("#rvVoice").value,
    ttsRate: +rateEl.value,
    ttsLang: "en-GB"
  }).then(() => toast("تم حفظ إعدادات الصوت"));

  const test = gender => {
    const sample = $("#ttsSample")?.value || "Hello";
    if (!window.speechSynthesis) return toast("المتصفح لا يدعم النطق");
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(sample);
    const en = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang));
    const chosen = voiceSel.value ? en.find(v => v.name === voiceSel.value) : null;
    const v = chosen || (gender === "female" ? en.find(x => FEMALE_RE.test(x.name) && !MALE_RE.test(x.name)) : en.find(x => MALE_RE.test(x.name))) || en[0];
    if (v) u.voice = v;
    u.lang = (v && v.lang) || "en-GB";
    u.rate = +rateEl.value;
    speechSynthesis.speak(u);
  };
  $("#testTts").onclick = () => test(genderSel.value);
  $("#testFemale").onclick = () => test("female");

  // مظهر إطار النص
  const syncPair = (colorId, textId) => {
    const c = $("#" + colorId), t = $("#" + textId);
    if (!c || !t) return;
    c.oninput = () => { t.value = c.value; updateReaderPreview(); };
    t.oninput = () => { if (/^#([0-9a-f]{3,8})$/i.test(t.value.trim())) c.value = t.value.trim(); updateReaderPreview(); };
  };
  function updateReaderPreview() {
    const p = $("#readerPreview");
    if (!p) return;
    p.style.background = $("#readerBgText")?.value || "#ffffff";
    p.style.color = $("#readerFontColorText")?.value || "#1e293b";
    p.style.fontSize = (+($("#readerFontSize")?.value || 18)) + "px";
    p.style.fontWeight = String($("#readerFontWeight")?.value || 400);
  }
  syncPair("readerFontColor", "readerFontColorText");
  syncPair("readerBg", "readerBgText");
  ["readerFontSize", "readerFontWeight"].forEach(id => { const el = $("#" + id); if (el) el.oninput = updateReaderPreview; });
  updateReaderPreview();

  $("#saveReaderStyle") && ($("#saveReaderStyle").onclick = () => patchCfg({
    readerFontSize: Math.max(14, Math.min(40, +($("#readerFontSize").value || 18))),
    readerFontWeight: +($("#readerFontWeight").value || 400),
    readerFontColor: ($("#readerFontColorText").value || "#1e293b").trim(),
    readerBg: ($("#readerBgText").value || "#ffffff").trim(),
    readerMaxWidth: Math.max(420, Math.min(1400, +($("#readerMaxWidth").value || 860)))
  }).then(() => toast("تم حفظ مظهر النص")));

  $("#resetReaderStyle") && ($("#resetReaderStyle").onclick = () => {
    $("#readerFontSize").value = 18;
    $("#readerFontWeight").value = "400";
    $("#readerFontColor").value = "#1e293b"; $("#readerFontColorText").value = "#1e293b";
    $("#readerBg").value = "#ffffff"; $("#readerBgText").value = "#ffffff";
    $("#readerMaxWidth").value = 860;
    updateReaderPreview();
    patchCfg({ readerFontSize: 18, readerFontWeight: 400, readerFontColor: "#1e293b", readerBg: "#ffffff", readerMaxWidth: 860 }).then(() => toast("تمت استعادة الافتراضي"));
  });

  $("#saveTextVis") && ($("#saveTextVis").onclick = () => {
    const hiddenTexts = { ...(state.settings.hiddenTexts || {}) };
    $$(".textVis").forEach(cb => { hiddenTexts[cb.dataset.textId] = !cb.checked; });
    patchCfg({ hiddenTexts }).then(() => { toast("تم حفظ ظهور النصوص"); render(); });
  });
  $("#showAllTexts") && ($("#showAllTexts").onclick = () => {
    $$(".textVis").forEach(cb => cb.checked = true);
    patchCfg({ hiddenTexts: {} }).then(() => { toast("تم إظهار كل النصوص"); render(); });
  });
}

/* ======================= بنك الأسئلة ======================= */
function viewQuestions() {
  const rows = state.questions.filter(q =>
    (!qUnit || +q.unit === +qUnit) &&
    (!qText || q.textId === qText) &&
    (!qSearch || String(q.text || "").toLowerCase().includes(qSearch.toLowerCase()))
  ).slice(0, 500);
  return `
    <div class="banner">الأسئلة هنا هي التي تُجلب للطالب لكل نص. اختر النص عند إضافة سؤال أو تعديله.</div>
    <div class="toolbar">
      <button class="btn primary" id="addQ">＋ سؤال جديد</button>
      <div class="search"><input class="input" id="qSearch" placeholder="ابحث في الأسئلة…" value="${esc(qSearch)}"></div>
      <select class="select" id="qUnit" style="width:auto;min-width:150px"><option value="">كل الوحدات</option>
        ${UNITS.map(u => `<option value="${u.n}" ${qUnit == u.n ? "selected" : ""}>${u.n}. ${esc(u.title)}</option>`).join("")}</select>
      <select class="select" id="qText" style="width:auto;min-width:220px"><option value="">كل النصوص</option>
        ${allTexts().map(t => `<option value="${esc(t.id)}" ${qText === t.id ? "selected" : ""}>${esc(t.title)}</option>`).join("")}</select>
      <span class="grow"></span><span class="tag">${rows.length} / ${state.questions.length}</span>
    </div>
    <div class="card"><div class="pad" style="overflow:auto">
      <table class="table"><thead><tr><th>السؤال</th><th>الوحدة</th><th>النص</th><th>النوع</th><th>الخيارات</th><th></th></tr></thead>
      <tbody>${rows.map(q => `<tr>
        <td style="min-width:260px">${esc(q.text || "")}</td>
        <td>${esc(q.unit || "")}</td>
        <td style="min-width:180px">${esc(textTitle(q.textId))}</td>
        <td>${esc(TYPES[q.type] || q.type || "")}</td>
        <td>${(q.options || []).length}</td>
        <td style="white-space:nowrap"><button class="btn ghost sm" data-edit-q="${esc(q.id)}">تعديل</button>
        <button class="btn danger sm" data-del-q="${esc(q.id)}">حذف</button></td>
      </tr>`).join("") || `<tr><td colspan="6" class="empty">لا توجد أسئلة مطابقة.</td></tr>`}</tbody></table>
    </div></div>`;
}

function bindQuestions() {
  $("#addQ").onclick = () => questionForm();
  $$("[data-edit-q]").forEach(b => b.onclick = () => questionForm(state.questions.find(q => q.id === b.dataset.editQ)));
  $$("[data-del-q]").forEach(b => b.onclick = () => {
    const q = state.questions.find(x => x.id === b.dataset.delQ);
    if (!q) return;
    confirmBox("حذف السؤال", `سيُحذف السؤال: ${esc(q.text || "")}`, async () => {
      await remove("questions", q.id);
      state.questions = state.questions.filter(x => x.id !== q.id);
      toast("تم الحذف"); render();
    });
  });
  const search = $("#qSearch");
  search.oninput = () => { qSearch = search.value; const pos = search.selectionStart; render(); const s2 = $("#qSearch"); s2.focus(); s2.setSelectionRange(pos, pos); };
  $("#qUnit").onchange = e => { qUnit = e.target.value; render(); };
  $("#qText").onchange = e => { qText = e.target.value; render(); };
}

function questionForm(q) {
  const isEdit = !!q;
  const d = q || { unit: 1, textId: "", type: "mcq", text: "", textAr: "", options: [], optionsAr: [], answer: "", explanation: "", points: 2 };
  const opts = UNITS.map(u => `<optgroup label="${esc(u.title)}">${textsOf(u.n).map(t => `<option value="${esc(t.id)}" ${d.textId === t.id ? "selected" : ""}>${esc(t.title)}</option>`).join("")}</optgroup>`).join("");
  const r = openModal({ title: isEdit ? "تعديل سؤال" : "سؤال جديد", wide: true, body: `
    <div class="form-grid">
      <div class="field"><label>الوحدة</label><select class="select" id="fUnit">${UNITS.map(u => `<option value="${u.n}" ${+d.unit === u.n ? "selected" : ""}>${u.n}. ${esc(u.title)}</option>`).join("")}</select></div>
      <div class="field"><label>النص</label><select class="select" id="fTextId"><option value="">— اختر النص —</option>${opts}</select></div>
      <div class="field"><label>النوع</label><select class="select" id="fType">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${d.type === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
      <div class="field"><label>الدرجة</label><input class="input" id="fPoints" type="number" min="1" max="10" value="${esc(String(d.points || 2))}"></div>
      <div class="field full"><label>نص السؤال (إنكليزي)</label><textarea class="input" id="fText" rows="2">${esc(d.text || "")}</textarea></div>
      <div class="field full"><label>ترجمة السؤال (عربي)</label><textarea class="input" id="fTextAr" rows="2">${esc(d.textAr || "")}</textarea></div>
      <div class="field"><label>الخيارات (سطر لكل خيار)</label><textarea class="input" id="fOpts" rows="5" dir="ltr">${esc((d.options || []).join("\n"))}</textarea></div>
      <div class="field"><label>ترجمة الخيارات (سطر لكل خيار)</label><textarea class="input" id="fOptsAr" rows="5">${esc((d.optionsAr || []).join("\n"))}</textarea></div>
      <div class="field full"><label>الإجابة الصحيحة</label><input class="input" id="fAnswer" value="${esc(d.answer || "")}" dir="ltr"></div>
      <div class="field full"><label>شرح الإجابة (اختياري)</label><input class="input" id="fExpl" value="${esc(d.explanation || "")}"></div>
    </div>`, footer: `<button class="btn primary" id="qSave">حفظ</button><button class="btn ghost" data-close>إلغاء</button>` });
  $("#qSave").onclick = async () => {
    const o = cleanQuestion({
      id: d.id || uid("q"),
      unit: +$("#fUnit").value,
      textId: $("#fTextId").value,
      skill: "reading",
      type: $("#fType").value,
      points: +$("#fPoints").value || 2,
      text: $("#fText").value.trim(),
      textAr: $("#fTextAr").value.trim(),
      options: $("#fOpts").value.split("\n").map(x => x.trim()).filter(Boolean),
      optionsAr: $("#fOptsAr").value.split("\n").map(x => x.trim()),
      answer: $("#fAnswer").value.trim(),
      explanation: $("#fExpl").value.trim()
    });
    if (!o.textId) return toast("اختر النص أولاً");
    if (!o.text || !o.answer) return toast("السؤال والإجابة مطلوبان");
    if (o.type === "mcq" && o.options.length < 2) return toast("أضف خيارين على الأقل");
    await put("questions", o.id, o);
    if (isEdit) Object.assign(q, o); else state.questions.unshift(o);
    closeModal(); render(); toast("تم حفظ السؤال");
  };
}

/* ======================= الإعدادات ======================= */
function viewSettings() {
  return `
    <div class="grid cards-2">
      <div class="card"><div class="pad"><h3>تهيئة المحتوى</h3>
        <p class="hint">يكتب إلى Firestore: إعدادات التطبيق + ${QUESTIONS_SEED.filter(q => q.skill === "reading").length} سؤالاً للنصوص (دون حذف البيانات الأخرى).</p>
        <button class="btn primary" id="seedBtn">⬆ استيراد أسئلة النصوص</button>
      </div></div>
      <div class="card"><div class="pad"><h3>الحالة</h3>
        <div class="kv"><span>المشروع</span><b dir="ltr">${esc(firebaseConfig.projectId)}</b></div>
        <div class="kv"><span>النصوص</span><b>${allTexts().length}</b></div>
        <div class="kv"><span>أسئلة Firestore</span><b>${state.questions.length}</b></div>
        <div class="kv"><span>عدد الأسئلة لكل نص</span><b>${state.settings.readingQuestionsCount || 10}</b></div>
        <button class="btn ghost sm" style="margin-top:10px" id="backupBtn">⬇ نسخة احتياطية JSON</button>
      </div></div>
    </div>
    <div class="risk-zone" style="margin-top:14px">
      <h3>🗑️ حذف البيانات القديمة وإعادة البناء</h3>
      <p class="hint">يحذف الطلاب، المحاولات، الأسئلة والإعدادات ثم يعيد كتابة الإعدادات وبنك أسئلة النصوص. لا يحذف حسابات المديرين.</p>
      <button class="btn danger" id="wipeBtn">حذف وإعادة بناء</button>
    </div>`;
}

function bindSettings() {
  $("#seedBtn").onclick = async () => {
    try { await seedAll(false); toast("تم استيراد الأسئلة"); }
    catch (e) { toast("خطأ الاستيراد: " + e.message); }
  };
  $("#backupBtn").onclick = () => download("emar-quest-backup.json", JSON.stringify({
    at: new Date().toISOString(), config: state.settings, questions: state.questions
  }, null, 2));
  $("#wipeBtn").onclick = () => confirmBox("تصفير قاعدة البيانات", "سيُحذف كل الطلاب والمحاولات والأسئلة والإعدادات، ثم تُعاد تهيئة المحتوى. هذا لا يمكن التراجع عنه.", async () => {
    try {
      for (const col of ["students", "attempts", "questions", "config"]) await wipeCollection(col);
      state.questions = [];
      await seedAll(true);
      toast("تمت إعادة البناء"); render();
    } catch (e) { toast("خطأ: " + e.message); }
  });
}

async function wipeCollection(col) {
  const snap = await getDocs(collection(db, col));
  for (let i = 0; i < snap.docs.length; i += 400) {
    const b = writeBatch(db);
    snap.docs.slice(i, i + 400).forEach(d => b.delete(doc(db, col, d.id)));
    await b.commit();
  }
  return snap.docs.length;
}

async function seedAll(withConfig) {
  const ops = [];
  if (withConfig) ops.push(["config", "app", { ...DEFAULT_CONFIG, ttsGender: "female" }]);
  const seeded = QUESTIONS_SEED.filter(q => q.skill === "reading").map(cleanQuestion);
  seeded.forEach((q, i) => ops.push(["questions", "q" + (i + 1), { ...q, id: "q" + (i + 1), skill: "reading" }]));
  for (let i = 0; i < ops.length; i += 400) {
    const b = writeBatch(db);
    ops.slice(i, i + 400).forEach(([col, id, obj]) => b.set(doc(db, col, id), obj));
    await b.commit();
  }
  await loadAll();
  toast("تم تجهيز " + seeded.length + " سؤالاً");
}

/* بدء واجهة المدير عند توفر عناصرها */
if ($("#login")) {
  if (window.speechSynthesis) {
    try { speechSynthesis.onvoiceschanged = () => { if (view === "control") fillControlVoices(); }; } catch (e) {}
  }
}
function fillControlVoices() {
  const voiceSel = $("#ttsVoice");
  if (!voiceSel) return;
  const voices = window.speechSynthesis?.getVoices?.() || [];
  const en = voices.filter(v => /^en/i.test(v.lang));
  const fem = en.filter(v => FEMALE_RE.test(v.name) && !MALE_RE.test(v.name)).sort((a, b) => a.name.localeCompare(b.name));
  const male = en.filter(v => MALE_RE.test(v.name)).sort((a, b) => a.name.localeCompare(b.name));
  const opts = [`<option value="">تلقائي (حسب نوع الصوت)</option>`];
  if (fem.length) opts.push(`<option disabled>── نسائية ──</option>`, ...fem.map(v => `<option value="${esc(v.name)}">${esc(v.name)} (${esc(v.lang)})</option>`));
  if (male.length) opts.push(`<option disabled>── ذكورية ──</option>`, ...male.map(v => `<option value="${esc(v.name)}">${esc(v.name)} (${esc(v.lang)})</option>`));
  voiceSel.innerHTML = opts.join("");
  const wanted = state.settings.ttsVoice || "";
  if (wanted) voiceSel.value = wanted;
  else if ((state.settings.ttsGender || "female") === "female" && fem.length) voiceSel.value = fem[0].name;
}
