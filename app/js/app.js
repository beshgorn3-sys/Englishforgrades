import {
  auth, db, doc, getDoc, getDocs, setDoc, updateDoc, collection, orderBy, limit,
  serverTimestamp, studentSignIn, signOut, getConfig
} from "./firebase.js";
import { UNITS, READING_TEXTS, VOCAB_SEED, QUESTIONS_SEED, GAMES, SENTENCES_GAME, DEFAULT_CONFIG } from "./data.js";
import { VOCAB_EXTRA, SENTENCES_EXTRA, GRAMMAR_RULES, QUESTIONS_EXTRA, PRO_GAMES, FEATURES, WORD_REF } from "./data_pro.js";
import { OFFLINE_DICT } from "./dict.js";

const GAMES_ALL=[...GAMES,...PRO_GAMES];
const PRO_ICONS=Object.fromEntries(PRO_GAMES.map(g=>[g.id,g.icon||"🎮"]));
const SENTENCES_ALL=[...(SENTENCES_GAME||[]),...SENTENCES_EXTRA];

/* ======================= أدوات ======================= */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const norm = s => String(s||"").toLowerCase().replace(/[.,!?؛،:'"()]+/g,"").replace(/\s+/g," ").trim();
const shuffle = a => [...a].sort(()=>Math.random()-.5);
const fmt = d => { try{ return new Date(d).toLocaleDateString("ar-SY",{day:"numeric",month:"short"}); }catch(e){ return "—"; } };
const ytId = v => {
  const s=String(v||"").trim();
  if(!s) return "";
  if(/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m=s.match(/(?:v=|\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m?m[1]:"";
};
const withTimeout=(p,ms,fb)=>Promise.race([p,new Promise(r=>setTimeout(()=>r(fb),ms))]);

function toast(msg){
  const t=$("#toast"); t.textContent=msg; t.classList.add("show");
  clearTimeout(t._h); t._h=setTimeout(()=>t.classList.remove("show"),2300);
}
function saveLocal(){ try{ localStorage.setItem("emar_me_v1", JSON.stringify(me)); }catch(e){} }
const PREF_KEY="emar_pref_v1";
function loadPref(){ try{ return JSON.parse(localStorage.getItem(PREF_KEY)||"{}"); }catch(e){ return {}; } }
function savePref(p){ try{ localStorage.setItem(PREF_KEY, JSON.stringify(p)); }catch(e){} }
let pref = Object.assign({dark:false,font:"md",dailyGoal:30,notes:{},sound:true}, loadPref());
if(pref.sound===undefined) pref.sound=true;
// one-time migration for accidental sound-off saved by previous bug
if(pref.sound===false && !pref._soundFixedV13){ pref.sound=true; pref._soundFixedV13=true; savePref(pref); }
function applyPref(){
  document.body.classList.toggle("dark", !!pref.dark);
  document.body.dataset.font = pref.font||"md";
  document.body.dataset.contrast = pref.contrast ? "high" : "normal";
}
function setPref(patch){ pref={...pref,...patch}; savePref(pref); applyPref(); }

/* ======================= state ======================= */
let config={...DEFAULT_CONFIG};
let vocabAll=[], questionsAll=[], ads=[], me=null, offline=false;
let cur={screen:"home",unit:1};
let quiz=null, mem=null;
let curText=null, rdShowAr=false;
let authPromise=null, booted=false, loggingIn=false;

/* ======================= بدء ======================= */
async function init(){
  applyPref();
  // Anonymous auth may be disabled in some Firebase projects; content still loads if rules allow reads.
  authPromise=studentSignIn().catch(()=>null);

  const [cfg]=await Promise.all([
    withTimeout(getConfig(DEFAULT_CONFIG),3000,{...DEFAULT_CONFIG}),
    withTimeout(loadContent(),3000,null),
    withTimeout(loadAds(),2200,null)
  ]);
  config=cfg;
  try{
    const ns=await withTimeout(getDoc(doc(db,"config","notifications")),2000,null);
    if(ns && ns.exists && ns.exists()){
      const d=ns.data()||{};
      if(Array.isArray(d.items)) remoteNotifs=d.items.filter(x=>x && (x.title||x.body)).map((x,i)=>({id:x.id||("n"+i), title:x.title||"إشعار", body:x.body||"", time:x.time||""}));
    }
  }catch(e){}
  updateNotifBadge();
  if(!vocabAll.length) vocabAll=VOCAB_SEED;
  if(!questionsAll.length) questionsAll=QUESTIONS_SEED;
  mergeExtras();

  const cached=JSON.parse(localStorage.getItem("emar_me_v1")||"null");
  if(cached) me=cached;
  showLogin();

  // استرجاع الجلسة في الخلفية دون تأخير شاشة الدخول
  authPromise.then(async user=>{
    if(!user || booted || loggingIn) return;
    try{
      const snap=await getDoc(doc(db,"students",user.uid));
      if(snap.exists() && !booted && !loggingIn){
        me=snap.data(); saveLocal(); boot();
      }
    }catch(e){ /* ignore */ }
  });
}

async function loadContent(){
  try{
    const [vs,qs]=await Promise.all([
      getDocs(collection(db,"vocab")),
      getDocs(collection(db,"questions"))
    ]);
    vocabAll=vs.docs.map(d=>d.data());
    questionsAll=qs.docs.map(d=>({...d.data(),id:d.id}));
  }catch(e){ offline=true; }
  if(!vocabAll.length) vocabAll=VOCAB_SEED;
  if(!questionsAll.length) questionsAll=QUESTIONS_SEED;
}
function mergeExtras(){
  try{
    const seen=new Set((vocabAll||[]).map(v=>norm(v.word)));
    for(const v of VOCAB_EXTRA){
      const k=norm(v.word);
      if(k && !seen.has(k)){ vocabAll.push(v); seen.add(k); }
    }
    const ids=new Set((questionsAll||[]).map(q=>q.id));
    for(const q of QUESTIONS_EXTRA){
      if(q.id && !ids.has(q.id)){ questionsAll.push(q); ids.add(q.id); }
    }
  }catch(e){ console.warn("mergeExtras",e); }
}
async function loadAds(){
  try{
    const snap=await getDocs(collection(db,"ads"));
    ads=snap.docs.map(d=>d.data()).filter(a=>a.active);
  }catch(e){ ads=[]; }
}

function showLogin(){
  $("#loading").classList.add("hide");
  $("#loginScreen").classList.remove("hide");
  $("#loginBtn").onclick=doLogin;
  $("#inCode").addEventListener("keydown",e=>{ if(e.key==="Enter") doLogin(); });
}

async function doLogin(){
  const name=$("#inName").value.trim();
  const code=$("#inCode").value.trim();
  if(!name) return $("#loginErr").textContent="اكتب اسمك أولاً.";
  if(code!==config.accessCode) return $("#loginErr").textContent="كود الصف غير صحيح.";
  loggingIn=true;
  $("#loginErr").textContent="جارٍ الاتصال…";
  const user=await withTimeout(authPromise||Promise.resolve(null),8000,null);
  const uid=(user||auth.currentUser)?.uid || "local_"+Math.random().toString(36).slice(2,9);
  const same=me && me.name===name;
  me={
    ...(same?me:{}),
    id:uid,name,classCode:code,xp:same?(me.xp||0):0,streak:same?(me.streak||1):1,
    progress:same?(me.progress||{}):{},
    glossary:same?(me.glossary||[]):[],
    lastActive:new Date().toISOString(),
    createdAt:same?(me.createdAt||new Date().toISOString()):new Date().toISOString()
  };
  $("#loginErr").textContent="";
  saveLocal();
  boot();
  toast("أهلاً بك يا "+name+" 👋");
  setDoc(doc(db,"students",uid),me).catch(()=>{ offline=true; });
}

function boot(){
  if(booted) return;
  booted=true;
  $("#loading").classList.add("hide");
  $("#loginScreen").classList.add("hide");
  $("#shell").classList.add("on");
  // سلسلة الأيام
  const d=new Date(me.lastActive||0), today=new Date();
  const diff=Math.floor((today-d)/864e5);
  if(diff>1){ me.streak=1; saveLocal(); }
  go("home");
}

/* ======================= تنقل ======================= */
function go(s,arg){
  if(cur.screen==="reading" && s!=="reading") speakStop();
  cur={screen:s,unit:arg||cur.unit};
  try{ closeTabModal(); }catch{}
  $$("#tabbar .tab").forEach(t=>t.classList.toggle("active",t.dataset.tab===s));
  renderHeader();
  renderScreen();
  window.scrollTo({top:0,behavior:"instant"});
}
function renderHeader(){
  const titles={home:"رحلتك في الإنجليزية",unit:"الوحدة "+cur.unit,games:"الألعاب",leaders:"لوحة المتصدرين",profile:"ملفي",reading:"القراءة",vocab:"المفردات",listen:"الاستماع",memory:"لعبة الذاكرة",spell:"تهجئة الكلمة",scramble:"رتب الجملة",plan:"خطة الدراسة",certificate:"الشهادة",glossary:"القاموس",word:"كلمة اليوم",dict:"القاموس الناطق",grammar:"مرجع القواعد",refs:"المراجع اللغوية",features:"الميزات الاحترافية",study:"مركز الدراسة"};
  $("#hello").textContent="مرحباً "+me.name.split(" ")[0]+" 👋";
  $("#topTitle").textContent=titles[cur.screen]||"Emar Quest";
}
function renderScreen(){
  const f={
    home:screenHome,unit:screenUnit,reading:screenReading,vocab:screenVocab,
    listen:screenListen,games:screenGames,leaders:screenLeaders,profile:screenProfile,
    memory:screenMemory,spell:screenSpell,scramble:screenScramble,plan:screenPlan,certificate:screenCertificate,glossary:screenGlossary,
    word:screenWord,dict:screenDictionary,grammar:screenGrammar,refs:screenRefs,features:screenFeatures,study:screenStudy
  }[cur.screen];
  const out=f?f():"";
  if(out && typeof out.then==="function"){
    $("#screen").innerHTML='<div class="empty">جارٍ التحميل…</div>';
    out.then(html=>{ if(cur.screen==="leaders") $("#screen").innerHTML=html; });
  } else $("#screen").innerHTML=out||"";
  // reading text binding happens when modal opens
  if(cur.screen==="memory") bindMemory();
  if(cur.screen==="spell") bindSpell();
}

/* ======================= تقدّم ======================= */
function prog(u){
  const p=(me.progress&&me.progress[u])||{};
  return typeof p==="number"?{quiz:p}:p;
}
function pct(u){
  const p=prog(u);
  const vals=[p.vocab||0,p.reading||0,p.listen||0,p.grammar||0,p.quiz||0];
  return Math.round(vals.reduce((a,b)=>a+b,0)/5);
}
function unlocked(u){ return u===1 || pct(u-1)>=35; }
function completedCount(){ return UNITS.filter(u=>pct(u.n)>=80).length; }
function badges(){
  const cc=completedCount(), perfect=UNITS.some(u=>(prog(u.n).quiz||0)>=90);
  return [
    {ico:"🌟",name:"أول وحدة",got:pct(1)>=80},
    {ico:"🔥",name:"سلسلة 7 أيام",got:me.streak>=7},
    {ico:"📚",name:"5 وحدات",got:cc>=5},
    {ico:"🎯",name:"درجة كاملة",got:perfect},
    {ico:"🏆",name:"إتمام الكتاب",got:cc>=12},
    {ico:"⚡",name:"1000 نقطة",got:me.xp>=1000}
  ];
}
async function complete(unit,key,value){
  me.progress=me.progress||{};
  me.progress[unit]=me.progress[unit]||{};
  const was=me.progress[unit][key]||0;
  me.progress[unit][key]=value;
  if(!was){ me.xp+=10; toast("+10 XP ✨"); }
  saveLocal();
  updateDoc(doc(db,"students",me.id),{progress:me.progress,xp:me.xp,lastActive:serverTimestamp()}).catch(()=>{});
}

/* ======================= الرئيسية ======================= */
function screenHome(){
  const open=config.appOpen!==false;
  const ad=ads.find(a=>a.placement==="home");
  return `
    ${!open?`<div class="banner red">⛔ ${esc(config.maintenanceMsg||"التطبيق مغلق حالياً")}</div>`:""}
    ${config.announcement?`<div class="banner">📢 ${esc(config.announcement)}</div>`:""}
    ${ad?`<div class="banner amber">📣 <b>${esc(ad.title)}</b> — ${esc(ad.body)} ${ad.link?`<a href="${esc(ad.link)}" target="_blank">اعرف أكثر</a>`:""}</div>`:""}
    <div class="hero-stats">
      <div class="hstat"><b>${me.xp}</b><span>XP نقطة</span></div>
      <div class="hstat"><b>${completedCount()}/12</b><span>وحدة مكتملة</span></div>
      <div class="hstat"><b>🔥 ${me.streak||1}</b><span>أيام متتالية</span></div>
    </div>
    <div class="card" style="margin:0 16px 12px">
      <div style="font-weight:900;margin-bottom:8px">🚀 متابعة سريعة</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn primary sm" data-act="resumeStudy">تابع دراستك</button>
        <button class="btn ghost sm" data-act="dailyPractice">اختبار سريع</button>
        <button class="btn ghost sm" data-act="vocabQuiz">مفردات</button>
        <button class="btn ghost sm" data-act="wordOfDay">كلمة اليوم</button>
      </div>
    </div>
    <div class="card" style="margin:0 16px 12px">
      <div style="font-weight:900;margin-bottom:8px">🧰 مركز الأدوات</div>
      <div class="tools-grid" style="padding:0">
        <button class="tool-btn" data-act="openDictionary"><span class="ico">📚</span><div class="t">القاموس</div><div class="s">كل كلمات الكتابين</div></button>
        <button class="tool-btn" data-act="openGrammarRef"><span class="ico">📐</span><div class="t">القواعد</div><div class="s">شرح + تدريب</div></button>
        <button class="tool-btn" data-act="openRefs"><span class="ico">🗂️</span><div class="t">المراجع</div><div class="s">أفعال وتعبيرات</div></button>
        <button class="tool-btn" data-act="openFeatures"><span class="ico">✨</span><div class="t">الميزات</div><div class="s">${FEATURES.length} ميزة</div></button>
        <button class="tool-btn" data-act="openStudy"><span class="ico">🧰</span><div class="t">مركز الدراسة</div><div class="s">مؤقت وملاحظات</div></button>
      </div>
    </div>
    <div class="sec-title"><b>خريطة الوحدات</b><span></span><small class="muted">12 محطة</small></div>
    <div class="unit-list">
      ${UNITS.map(u=>{
        const p=pct(u.n), lock=!unlocked(u.n);
        const stars=prog(u.n).stars||0;
        return `<button class="unit ${lock?"locked":""} ${p>=80?"done":""}" data-act="openUnit" data-u="${u.n}" ${lock?"disabled":""}>
          <div class="unum">${lock?"🔒":p>=80?"✓":u.n}</div>
          <div class="ubody"><b>${u.n}. ${esc(u.title)}</b><small>${esc(u.module)} · ${p}%</small>
            <div class="bar"><i style="width:${p}%"></i></div></div>
          <div class="stars">${"★".repeat(stars)}${"☆".repeat(3-stars)}</div>
        </button>`;
      }).join("")}
    </div>
    ${offline?'<div class="hint" style="text-align:center">وضع تجريبي محلي — لم يتصل Firestore بعد.</div>':""}`;
}

/* ======================= الوحدة ======================= */
function screenUnit(){
  const u=UNITS.find(x=>x.n===cur.unit);
  const p=pct(u.n), q=prog(u.n);
  const acts=[
    {k:"reading",ico:"📖",t:"قراءة النص",d:"نصوص الكتاب + ترجمة + نطق",act:"openReading",done:q.reading},
    {k:"listen",ico:"🎧",t:"الاستماع",d:"فيديو/استماع وأسئلة",act:"openListen",done:q.listen},
    {k:"vocab",ico:"🧩",t:"المفردات",d:"بطاقات ونطق ومعنى",act:"openVocab",done:q.vocab},
    {k:"grammar",ico:"📐",t:"القواعد",d:"شرح وتدريبات القاعدة",act:"openGrammar",done:q.grammar},
    {k:"quiz",ico:"📝",t:"الاختبار",d:"اختبار الوحدة",act:"startQuiz",done:q.quiz},
    {k:"video",ico:"🎬",t:"الفيديو",d:"مشاهدة فيديو الدرس",act:"openListen",done:q.listen}
  ];
  const doneCount = [q.reading,q.listen,q.vocab,q.grammar,q.quiz].filter(Boolean).length;
  const total=5;
  return `
    <div class="page-head"><button class="back" data-act="home">←</button><h2>الوحدة ${u.n}</h2><span class="tag">${esc(u.module)}</span></div>
    <div class="lesson-title">${esc(u.title)}</div>
    <div class="tasks-progress-card">
      <div style="display:flex;justify-content:space-between;gap:10px;align-items:center;margin-bottom:10px"><b>إنجاز مهام الدرس</b><span class="tag" id="tasksProgressText">${doneCount} / ${total}</span></div>
      <div class="progress" style="margin-top:0"><div id="tasksProgressFill" style="width:${Math.round((doneCount/total)*100)}%"></div></div>
      <div style="margin-top:10px">
        ${[
          {t:"القراءة",done:q.reading},{t:"الاستماع",done:q.listen},{t:"المفردات",done:q.vocab},{t:"القواعد",done:q.grammar},{t:"الاختبار",done:q.quiz}
        ].map(a=>`<span class="task-chip ${a.done?'completed':''}">${a.done?'✅':'⬜'} ${esc(a.t)}</span>`).join("")}
      </div>
    </div>

    <div class="tabs" id="lessonTabs">
      ${acts.map((a,i)=>`
        <button class="tab-btn ${a.done?'done':''}" data-act="${a.act}" data-u="${u.n}">
          <span class="icon">${a.ico}</span>
          <span style="flex:1"><b>${a.t}</b><span class="tmeta">${esc(a.d)}</span></span>
          <span>${a.done?'✅':'←'}</span>
        </button>`).join("")}
    </div>

    <div class="card" style="margin:0 0 18px">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <button class="btn primary sm" data-act="openGrammarFs">📐 فتح القاعدة ملء الشاشة</button>
        <button class="btn ghost sm" data-act="openReading" data-u="${u.n}">📖 فتح نصوص القراءة</button>
        <span class="hint">نسبة إنجاز الوحدة: <b>${p}%</b></span>
      </div>
    </div>`;
}

/* ======================= قراءة ======================= */
function getReadingTexts(unit){
  const u = String(unit);
  const list = (READING_TEXTS && (READING_TEXTS[u] || READING_TEXTS[unit])) || [];
  return Array.isArray(list) ? list : [];
}
function screenReading(){
  const u=UNITS.find(x=>x.n===cur.unit);
  const texts=getReadingTexts(cur.unit);
  return `
    <div class="page-head"><button class="back" data-act="openUnit" data-u="${cur.unit}">←</button><h2>${esc(u.title)}</h2></div>
    <div class="banner">📖 اختر نصاً من نصوص الوحدة. عند فتح النص يمكنك الاستماع له كاملاً، وترجمته للعربية، والضغط على أي كلمة لمعناها ونطقها.</div>
    <div style="padding:0 0 8px">
      ${texts.length ? texts.map((t,i)=>{
        const qCount = questionsAll.filter(q=>q.unit===cur.unit && q.skill==="reading" && (!q.textId || q.textId===t.id)).length;
        return `
        <div class="reading-item">
          <div class="ri-book">${esc(t.book||"كتاب الطالب")}</div>
          <div class="ri-title">${i+1}. ${esc(t.title||"نص القراءة")}</div>
          ${t.titleAr?`<div class="ri-title-ar">${esc(t.titleAr)}</div>`:""}
          <div class="hint" style="margin:0 0 10px">أسئلة الاختبار المتاحة: ${qCount} (يعرض للطالب ${+(config.readingQuestionsCount||10)} حسب إعداد المدير)</div>
          <div class="ri-actions">
            <button class="btn primary sm" data-act="openText" data-tid="${esc(t.id)}">📄 فتح النص</button>
            <button class="btn amber sm" data-act="startTextQuiz" data-tid="${esc(t.id)}">📝 اختبار النص</button>
          </div>
        </div>`;}).join("") : `<div class="card muted">لا توجد نصوص مضافة لهذه الوحدة بعد.</div>`}
    </div>
    <div class="card" style="margin:0 16px 18px">
      <div style="font-weight:900;margin-bottom:6px">اختبارات القراءة للوحدة</div>
      <div class="hint" style="margin:0 0 10px">يمكنك أيضاً حل اختبار عام لكل نصوص القراءة في هذه الوحدة.</div>
      <button class="btn ghost sm" data-act="startReadingQuiz" data-u="${cur.unit}">📝 اختبار عام لقراءة الوحدة</button>
    </div>`;
}

function openReadingText(textId){
  const texts=getReadingTexts(cur.unit);
  curText = texts.find(t=>t.id===textId) || texts[0] || null;
  rdShowAr=false;
  if(!curText){ toast("النص غير متوفر"); return; }
  renderReadingModal();
  bindTap($("#readerText p"));
  $("#readingModal").classList.add("on");
}
function closeReadingModal(){
  speakStop();
  $("#readingModal").classList.remove("on");
}
function renderReadingModal(){
  if(!curText) return;
  const u=UNITS.find(x=>x.n===cur.unit);
  $("#rdMeta").textContent = `${curText.book||""} — ${u?u.title:""}`;
  $("#rdTitle").textContent = curText.title || "نص القراءة";
  const text = curText.text || "النص غير متوفر بعد.";
  const ar = curText.textAr || "الترجمة العربية لهذا النص ستُضاف قريباً.";
  $("#rdBody").innerHTML = `
    <div class="banner" style="margin:0 0 10px">💡 اضغط على أي كلمة إنكليزية لتظهر نافذة: نطق الكلمة 🎤 + ترجمتها بالعربية + مرادف إنكليزي قصير.</div>
    <div class="card" style="margin:0 0 10px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <button class="btn primary sm" data-act="rdListen">🔊 استمع للنص كاملاً</button>
        <button class="btn ghost sm" data-act="rdStop">⏹ إيقاف</button>
        <button class="btn ${rdShowAr?"primary":"ghost"} sm" data-act="rdToggleAr">${rdShowAr?"إخفاء الترجمة":"🌐 ترجمة النص للعربية"}</button>
        <button class="btn ghost sm" data-act="rdAutoTranslate">✨ ترجمة تلقائية كاملة</button>
        <span class="hint" style="margin:0">السرعة: ${esc(String(ttsRate()))}x</span>
      </div>
      <div class="listening-progress-wrap" style="margin-top:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:10px 12px">
        <div class="listening-progress-top" style="display:flex;justify-content:space-between;gap:10px;align-items:center;margin-bottom:8px;font-size:.86rem;font-weight:800;color:#334155">
          <span id="listeningStatusText">🎧 جاهز للاستماع</span>
          <span id="listeningPercentText">0%</span>
        </div>
        <div class="listening-progress-track" style="width:100%;height:10px;background:#dbeafe;border-radius:999px;overflow:hidden">
          <div id="listeningProgressFill" class="listening-progress-fill" style="height:100%;width:0%;background:linear-gradient(90deg,#2563eb,#60a5fa);border-radius:999px;transition:width .25s ease"></div>
        </div>
      </div>
    </div>
    <div class="reader-card" id="readerText"><div class="rd-title">${esc(curText.title||"")}</div><p>${esc(text)}</p></div>
    ${rdShowAr?`<div class="card" id="readerAr" style="margin-top:10px;border:1px solid #cfe7df;background:#f6fcfa"><div style="font-weight:900;color:var(--teal);margin-bottom:8px">الترجمة العربية</div><div style="line-height:2;font-size:15px;white-space:pre-wrap">${esc(ar)}</div></div>`:""}
    <div class="card" id="readingAutoArBox" style="margin-top:10px;border:1px solid #cfe7df;background:#f6fcfa;display:none"><div style="font-weight:900;color:var(--teal);margin-bottom:8px">ترجمة تلقائية كاملة</div><div id="readingAutoAr" style="line-height:2;font-size:15px;white-space:pre-wrap"></div></div>`;
  $("#rdFoot").innerHTML = `
    <button class="btn amber" data-act="startTextQuiz" data-tid="${esc(curText.id)}">📝 اختبار هذا النص</button>
    <button class="btn primary" data-act="doneReading" data-u="${cur.unit}">✅ أكملت القراءة +10 XP</button>
    <button class="btn ghost" data-act="rdClose">إغلاق</button>`;
}


const WORD_RE=/[A-Za-z][A-Za-z'’-]*/g;
function bindTap(p){
  p = p || $("#readerText p");
  if(!p) return;
  const text=p.textContent, words=[]; let m;
  WORD_RE.lastIndex=0;
  while((m=WORD_RE.exec(text))) words.push({t:m[0],s:m.index,e:WORD_RE.lastIndex});
  let html="",cursor=0;
  for(const w of words){
    html+=esc(text.slice(cursor,w.s));
    html+=`<span class="w" data-w="${esc(w.t)}">${esc(w.t)}</span>`;
    cursor=w.e;
  }
  html+=esc(text.slice(cursor));
  p.innerHTML=html;
  p.onclick=e=>{
    const el=e.target.closest(".w"); if(!el) return;
    e.stopPropagation(); openWord(el,w=>{
      if(!prog(cur.unit).reading) complete(cur.unit,"reading",50);
    });
  };
}

let wordEl=null, wordCb=null;
function shortSynonyms(entry){
  const src=(entry&&entry.syn)||[];
  const out=[]; let total=0;
  for(const s of src){
    const clean=String(s||"").trim(); if(!clean) continue;
    const words=clean.split(/\s+/).filter(Boolean);
    if(total + words.length > 5) continue;
    out.push(clean); total += words.length;
    if(out.length>=3) break;
  }
  return out;
}
function wordForms(w){
  const b=norm(w).replace(/[’']/g,"'");
  const out=[b];
  const add=x=>{ if(x && x.length>1 && !out.includes(x)) out.push(x); };
  if(b.endsWith("ies")&&b.length>3) add(b.slice(0,-3)+"y");
  if(b.endsWith("ied")&&b.length>3) add(b.slice(0,-3)+"y");
  if(b.endsWith("ing")&&b.length>4){
    add(b.slice(0,-3)); add(b.slice(0,-3)+"e");
    if(b.length>5 && b.slice(-4,-3)===b.slice(-5,-4)) add(b.slice(0,-4));
  }
  if(b.endsWith("ed")&&b.length>3){
    add(b.slice(0,-2)); add(b.slice(0,-1));
    if(b.length>4 && b.slice(-3,-2)===b.slice(-4,-3)) add(b.slice(0,-3));
  }
  if(b.endsWith("es")&&b.length>4) add(b.slice(0,-2));
  if(b.endsWith("s")&&b.length>3) add(b.slice(0,-1));
  if(b.endsWith("ly")&&b.length>4) add(b.slice(0,-2));
  if(b.endsWith("er")&&b.length>4){ add(b.slice(0,-2)); add(b.slice(0,-1)); }
  if(b.endsWith("est")&&b.length>5){ add(b.slice(0,-3)); add(b.slice(0,-2)); }
  return out;
}
function dictLookup(word){
  for(const f of wordForms(word)){
    if(OFFLINE_DICT[f]) return OFFLINE_DICT[f];
    const v=vocabAll.find(x=>norm(x.word)===f);
    if(v && v.ar) return v.ar;
  }
  return "";
}
async function translateWordOnline(word){
  const local=dictLookup(word);
  if(local) return local;
  const k="tr_"+norm(word);
  try{ const cached=localStorage.getItem(k); if(cached) return cached; }catch{}
  try{
    const r=await fetch("https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=ar&q="+encodeURIComponent(word));
    const j=await r.json();
    const tr=(Array.isArray(j)?j[0]:(j?.responseData?.translatedText||"")).toString().trim();
    if(tr && !/MYMEMORY|INVALID|PLEASE SELECT/i.test(tr)){
      try{ localStorage.setItem(k,tr); }catch{}
      return tr;
    }
  }catch{}
  try{
    const r=await fetch("https://api.mymemory.translated.net/get?q="+encodeURIComponent(word)+"&langpair=en|ar");
    const j=await r.json();
    const tr=(j?.responseData?.translatedText||"").trim();
    if(tr && !/MYMEMORY|INVALID|PLEASE SELECT/i.test(tr)){
      try{ localStorage.setItem(k,tr); }catch{}
      return tr;
    }
  }catch{}
  return "";
}
function openWord(el,cb){
  wordEl=el; wordCb=cb;
  $$(".w.active").forEach(x=>x.classList.remove("active"));
  el.classList.add("active");
  const base=norm(el.dataset.w);
  let entry=vocabAll.find(v=>norm(v.word)===base);
  if(!entry){ for(const f of wordForms(el.dataset.w)){ entry=vocabAll.find(v=>norm(v.word)===f); if(entry) break; } }
  const local=entry?.ar || dictLookup(el.dataset.w);
  $("#pwName").textContent=el.dataset.w;
  $("#pwAr").textContent=local || "…";
  $("#pwIpa").textContent=entry&&entry.ipa?entry.ipa:"";
  const syns=shortSynonyms(entry);
  const enMeaning=entry?(entry.en||syns.join(" · ")||""):"";
  $("#pwSyn").innerHTML=enMeaning?`<b>English synonym:</b> ${esc(enMeaning)}`:"<span class='muted'>—</span>";
  $("#pwEx").innerHTML=entry&&entry.ex?`<b>Example:</b> ${esc(entry.ex)}`:"";
  const pop=$("#wordPop");
  pop.classList.add("show");
  const r=el.getBoundingClientRect();
  const top = Math.min(window.innerHeight - 260, r.bottom + 8);
  const left = Math.min(window.innerWidth - 340, Math.max(10, r.left));
  pop.style.top = Math.max(70, top) + "px";
  pop.style.left = left + "px";
  pop.style.right = "auto";
  $("#pwSpeak").onclick=()=>speak(el.dataset.w);
  const saveBtn=$("#pwSave");
  if(saveBtn){ saveBtn.onclick=()=>{ if(!me.glossary) me.glossary=[]; const w=el.dataset.w; if(!me.glossary.includes(w)) me.glossary.push(w); saveLocal(); syncStudent(); toast("تم حفظ الكلمة ⭐"); }; }
  if(!local){
    translateWordOnline(el.dataset.w).then(tr=>{
      if(!$("#wordPop").classList.contains("show") || $("#pwName").textContent!==el.dataset.w) return;
      if(tr){
        $("#pwAr").textContent = tr;
        try{ localStorage.setItem("tr_"+norm(el.dataset.w), tr); }catch{}
      } else {
        $("#pwAr").textContent = "(لا توجد ترجمة محفوظة بعد)";
      }
    });
  }
}
function closeWord(){ $("#wordPop").classList.remove("show"); $$(".w.active").forEach(x=>x.classList.remove("active")); wordEl=null; }
$("#pwClose").onclick=()=>{ closeWord(); };
/* ======================= مفردات ======================= */
let deck={list:[],i:0,shown:false};
function screenVocab(){
  let list=vocabAll.filter(v=>v.unit===cur.unit);
  if(list.length<4) list=vocabAll.slice(0,20);
  if(!deck.list.length||deck._unit!==cur.unit){ deck={list:shuffle(list),i:0,shown:false,_unit:cur.unit}; }
  const v=deck.list[deck.i];
  return `
    <div class="page-head"><button class="back" data-act="openUnit" data-u="${cur.unit}">←</button><h2>بطاقات المفردات</h2><span class="tag">${deck.i+1}/${deck.list.length}</span></div>
    <div class="deck">
      <div class="flash" id="flashCard">
        <div class="word">${esc(v.word)}</div>
        <div class="ipa">${esc(v.ipa||"")}</div>
        <button class="btn ghost sm" data-act="speakWord" data-w="${esc(v.word)}">🔊 اسمع النطق</button>
        <div class="ans ${deck.shown?"":"blur"}" data-act="reveal">${esc(v.ar)}</div>
        ${deck.shown?`<div class="hint" style="direction:ltr">${esc(v.syn.join(" · "))}<br>${esc(v.ex||"")}</div>`:""}
      </div>
      <div class="deck-nav">
        <button class="btn ghost" data-act="cardPrev">← السابق</button>
        <button class="btn primary" data-act="cardNext">التالي →</button>
      </div>
      <button class="btn amber block" style="margin-top:12px" data-act="doneVocab" data-u="${cur.unit}">✅ أنهيت المراجعة +10 XP</button>
    </div>`;
}

/* ======================= استماع ======================= */
function screenListen(){
  const u=UNITS.find(x=>x.n===cur.unit);
  const id=ytId(config.videos&&config.videos[cur.unit]);
  const q=encodeURIComponent(u.title+" English lesson "+u.module);
  return `
    <div class="page-head"><button class="back" data-act="openUnit" data-u="${cur.unit}">←</button><h2>الاستماع والمشاهدة</h2></div>
    <div class="banner">شاهد الفيديو ثم أجب عن السؤال المرتبط به.</div>
    <div style="padding:4px 16px">
      ${id?`<div class="yt-wrap"><iframe src="https://www.youtube-nocookie.com/embed/${esc(id)}" allowfullscreen loading="lazy"></iframe></div>`
          :`<div class="card" style="text-align:center"><div style="font-size:32px">🎬</div><h3>فيديو الوحدة: ${esc(u.title)}</h3>
            <p class="hint">لم يُحدَّث رابط الفيديو بعد. يمكنك مشاهدة فيديو مناسب الآن:</p>
            <a class="video-link" href="https://www.youtube.com/results?search_query=${q}" target="_blank">▶ ابحث على يوتيوب</a></div>`}
      <div class="card" style="margin-top:10px">
        <h3>سؤال الاستماع</h3>
        <p class="hint">بعد المشاهدة، أجب: ما الفكرة الرئيسية في موضوع «${esc(u.title)}»؟</p>
        <input class="input" id="listenAns" placeholder="اكتب إجابتك بالإنجليزية…">
        <button class="btn primary block" style="margin-top:10px" data-act="doneListen" data-u="${cur.unit}">✅ أرسل وأكمل +10 XP</button>
      </div>
    </div>`;
}

/* ======================= ألعاب ======================= */
function screenGames(){
  const active=config.games||{};
  return `
    <div class="banner">🎮 كل لعبة تستخدم أسئلة ومفردات الوحدات نفسها — وال نقاط تضاف لرصيدك فوراً.</div>
    <div style="padding:4px 16px">
      ${GAMES_ALL.map(g=>{
        const on=active[g.id]!==false;
        const ico=PRO_ICONS[g.id]||{cards:"🃏",memory:"🧠",speed:"⚡",boss:"👑",spell:"🔤",sentence:"🧩",listen:"🎧",truefalse:"✅",vocabquiz:"📚",cloze:"✍️"}[g.id]||"🎮";
        return `<button class="act" data-act="playGame" data-g="${g.id}" ${on?"":"disabled style=opacity:.5"}>
          <div class="ico">${ico}</div>
          <div style="flex:1"><b>${esc(g.name)}</b><small>${esc(g.desc)}</small></div><div>→</div></button>`;
      }).join("")}
    </div>`;
}

/* ======================= الذاكرة ======================= */
function screenMemory(){
  const size = (mem && mem.size) || 16;
  const pairCount = size===24 ? 12 : 8;
  const src = shuffle(vocabAll.filter(v=>v.word && v.ar)).slice(0, Math.max(pairCount, 8));
  const pairs = src.slice(0, pairCount);
  mem={
    size, pairCount,
    cards:shuffle([
      ...pairs.map(v=>({id:v.word,txt:v.word,type:"en",say:v.word})),
      ...pairs.map(v=>({id:v.word,txt:v.ar,type:"ar",say:null}))
    ]),
    open:[], matched:new Set(), moves:0, lock:false
  };
  return `
    <div class="page-head"><button class="back" data-act="games">←</button><h2>لعبة الذاكرة</h2><span class="tag" id="memMoves">0 محاولة</span></div>
    <div class="banner">اقلب بطاقتين: طابق الكلمة الإنكليزية مع ترجمتها العربية. عند قلب البطاقة الإنكليزية ستُسمع الكلمة.</div>
    <div style="padding:0 16px 10px;display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn ${mem.size===16?"primary":"ghost"} sm" data-act="memSize" data-size="16">شبكة 16</button>
      <button class="btn ${mem.size===24?"primary":"ghost"} sm" data-act="memSize" data-size="24">شبكة 24</button>
      <button class="btn ghost sm" data-act="memRestart">↻ إعادة</button>
    </div>
    <div class="memory-grid ${mem.size===24?"m24":""}" id="memGrid">
      ${mem.cards.map((c,i)=>`
        <button class="mem" data-i="${i}" aria-label="بطاقة ${i+1}">
          <span class="mem-num">${i+1}</span>
          <span class="mem-face"><span class="mem-kind">${c.type==="en"?"EN":"AR"}</span><span class="mem-txt">${esc(c.txt)}</span></span>
        </button>`).join("")}
    </div>`;
}
function bindMemory(){
  const grid=$("#memGrid"); if(!grid) return;
  grid.onclick=e=>{
    const b=e.target.closest(".mem"); if(!b || !mem) return;
    const i=+b.dataset.i, c=mem.cards[i];
    if(mem.lock || b.classList.contains("open")||b.classList.contains("matched")) return;
    b.classList.add("open"); mem.open.push(i);
    if(c.type==="en") speak(c.say);
    if(mem.open.length===2){
      mem.moves++;
      const mv=$("#memMoves"); if(mv) mv.textContent=mem.moves+" محاولة";
      const [a,z]=mem.open.map(x=>mem.cards[x]);
      if(a.id===z.id && a.type!==z.type){
        mem.lock=true;
        setTimeout(()=>{
          mem.open.forEach(x=>{ const el=$(`.mem[data-i="${x}"]`); if(el){ el.classList.remove("open"); el.classList.add("matched"); }});
          mem.matched.add(a.id); mem.open=[]; mem.lock=false;
          if(mem.matched.size===mem.pairCount){
            toast("🎉 أحسنت! +20 XP");
            me.xp=(me.xp||0)+20; saveLocal(); renderHeader();
            try{updateDoc(doc(db,"students",me.id),{xp:me.xp});}catch(e){}
          }
        },520);
      } else {
        mem.lock=true;
        setTimeout(()=>{ mem.open.forEach(x=>{ const el=$(`.mem[data-i="${x}"]`); if(el) el.classList.remove("open"); }); mem.open=[]; mem.lock=false; },900);
      }
    }
  };
}

/* ======================= المتصدرون ======================= */
async function screenLeaders(){
  let list=[];
  try{ const s=await getDocs(query(collection(db,"students"),orderBy("xp","desc"),limit(20))); list=s.docs.map(d=>d.data()); }
  catch(e){ list=[me]; }
  if(!list.length) list=[me];
  return `
    <div class="banner">🏆 الترتيب حسب نقاط الخبرة — تنافس مع زملائك في صفّك!</div>
    <div class="card">
      ${list.map((s,i)=>`<div class="rank ${s.id===me.id?"me":""}">
        <span class="n">${i===0?"🥇":i===1?"🥈":i===2?"🥉":i+1}</span>
        <span class="nm">${esc(s.name)}</span>
        <span class="muted" style="font-size:11px">${esc(s.classCode||"")}</span>
        <span class="xp">${s.xp||0} XP</span></div>`).join("")}
    </div>`;
}

/* ======================= ملفي ======================= */
function accuracy(){
  const a=me?.stats?.answered||0, c=me?.stats?.correct||0;
  return a?Math.round(c/a*100):0;
}
function todayKey(){ const d=new Date(); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); }
function todayXP(){ return (me?.dailyXP && me.dailyXP[todayKey()])||0; }
function addDailyXP(n){
  if(!me.dailyXP) me.dailyXP={};
  const k=todayKey(); me.dailyXP[k]=(me.dailyXP[k]||0)+n;
}
function recordAnswer(q,ok){
  if(!me.stats) me.stats={answered:0,correct:0,wrong:0};
  me.stats.answered++; if(ok) me.stats.correct++; else me.stats.wrong++;
  if(!ok){
    if(!me.wrongs) me.wrongs=[];
    const id=q.id||q.text;
    if(!me.wrongs.find(x=>x.id===id)) me.wrongs.unshift({id,unit:q.unit,skill:q.skill,text:q.text,textAr:q.textAr||"",options:q.options||[],optionsAr:q.optionsAr||[],answer:q.answer,type:q.type});
    me.wrongs=me.wrongs.slice(0,80);
  }
}
function screenProfile(){
  const bs=badges();
  const acc=accuracy();
  const wrongs=(me.wrongs||[]).length;
  const goal=pref.dailyGoal||30;
  const today=todayXP();
  const totalQ=me?.stats?.answered||0;
  return `
    <div class="card" style="text-align:center">
      <div style="width:64px;height:64px;border-radius:50%;background:var(--teal-l);display:grid;place-items:center;font-size:26px;margin:0 auto 8px">👤</div>
      <h3 style="margin:0;font-size:17px">${esc(me.name)}</h3>
      <div class="hint">${esc(me.classCode||"")}</div>
      <div class="hero-stats" style="justify-content:center;margin:14px 0 0">
        <div class="hstat"><b>${me.xp||0}</b><span>XP</span></div>
        <div class="hstat"><b>${completedCount()}</b><span>وحدات</span></div>
        <div class="hstat"><b>🔥${me.streak||1}</b><span>سلسلة</span></div>
      </div>
    </div>

    <div class="card"><h3>🎯 هدف اليوم</h3>
      <div class="hint">اكتسب ${today} / ${goal} XP اليوم</div>
      <div class="prog"><div style="width:${Math.min(100,Math.round((today/goal)*100))}%"></div></div>
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
        <button class="btn ghost sm" data-act="setGoal" data-goal="20">20</button>
        <button class="btn ghost sm" data-act="setGoal" data-goal="30">30</button>
        <button class="btn ghost sm" data-act="setGoal" data-goal="50">50</button>
        <button class="btn ghost sm" data-act="setGoal" data-goal="80">80</button>
      </div>
    </div>

    <div class="card"><h3>⚙️ الإعدادات</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn ${pref.dark?"primary":"ghost"} sm" data-act="toggleDark">${pref.dark?"☀️ وضع فاتح":"🌙 وضع ليلي"}</button>
        <button class="btn ghost sm" data-act="fontSize">🔤 الخط: ${pref.font==="sm"?"صغير":pref.font==="lg"?"كبير":"متوسط"}</button>
        <button class="btn ghost sm" data-act="dailyPractice">📅 تمرين اليوم</button>
      </div>
    </div>

    <div class="card"><h3>📊 إحصائياتي</h3>
      <div class="stat-row"><span>الدقة</span><b>${acc}%</b></div>
      <div class="stat-row"><span>إجمالي الأسئلة المجابة</span><b>${totalQ}</b></div>
      <div class="stat-row"><span>أسئلة خاطئة للمراجعة</span><b>${wrongs}</b></div>
      <div class="stat-row"><span>الكلمات المحفوظة</span><b>${(me.glossary||[]).length}</b></div>
    </div>

    <div class="card"><h3>🧰 أدوات سريعة</h3>
      <div class="tools-grid" style="padding:0">
        <button class="tool-btn" data-act="reviewMistakes"><span class="ico">🧠</span><div class="t">مراجعة أخطائي</div><div class="s">تدرب على الأخطاء</div></button>
        <button class="tool-btn" data-act="dailyPractice"><span class="ico">🎯</span><div class="t">اختبار سريع</div><div class="s">10 أسئلة متنوعة</div></button>
        <button class="tool-btn" data-act="vocabQuiz"><span class="ico">🔤</span><div class="t">اختبار مفردات</div><div class="s">معنى الكلمة</div></button>
        <button class="tool-btn" data-act="scrambleGame"><span class="ico">🧩</span><div class="t">رتب الجملة</div><div class="s">تمرين ترتيب كلمات</div></button>
        <button class="tool-btn" data-act="trueFalseGame"><span class="ico">✅</span><div class="t">صح / خطأ</div><div class="s">تمرين سريع</div></button>
        <button class="tool-btn" data-act="openStudyPlan"><span class="ico">🗺️</span><div class="t">خطة الدراسة</div><div class="s">مهام مقترحة</div></button>
        <button class="tool-btn" data-act="openCertificate"><span class="ico">📜</span><div class="t">شهادة</div><div class="s">ملخص إنجازك</div></button>
        <button class="tool-btn" data-act="shareProgress"><span class="ico">📤</span><div class="t">مشاركة</div><div class="s">انسخ تقدمك</div></button>
        <button class="tool-btn" data-act="mcqOnly"><span class="ico">🔘</span><div class="t">MCQ فقط</div><div class="s">تدريب اختيار من متعدد</div></button>
        <button class="tool-btn" data-act="tfOnly"><span class="ico">✔️</span><div class="t">صح/خطأ فقط</div><div class="s">تدريب سريع</div></button>
        <button class="tool-btn" data-act="clearMistakes"><span class="ico">🧹</span><div class="t">مسح الأخطاء</div><div class="s">إفراغ قائمة المراجعة</div></button>
        <button class="tool-btn" data-act="toggleSound"><span class="ico">🔈</span><div class="t">الصوت</div><div class="s">${pref.sound===false?"مغلق":"مفعّل"}</div></button>
        <button class="tool-btn" data-act="examMode"><span class="ico">🧪</span><div class="t">وضع امتحان</div><div class="s">20 سؤال مختلط</div></button>
        <button class="tool-btn" data-act="listenChoose"><span class="ico">🎧</span><div class="t">استمع واختر</div><div class="s">تدريب استماع ومفردات</div></button>
        <button class="tool-btn" data-act="bookmarkQuiz"><span class="ico">⭐</span><div class="t">اختبار كلماتي</div><div class="s">مراجعة الكلمات المحفوظة</div></button>
        <button class="tool-btn" data-act="openDictionary"><span class="ico">📚</span><div class="t">القاموس الناطق</div><div class="s">بحث ونطق</div></button>
        <button class="tool-btn" data-act="openGrammarRef"><span class="ico">📐</span><div class="t">مرجع القواعد</div><div class="s">كل الوحدات</div></button>
        <button class="tool-btn" data-act="openRefs"><span class="ico">🗂️</span><div class="t">المراجع اللغوية</div><div class="s">أفعال وتعبيرات</div></button>
        <button class="tool-btn" data-act="openFeatures"><span class="ico">✨</span><div class="t">الميزات</div><div class="s">${FEATURES.length} ميزة</div></button>
        <button class="tool-btn" data-act="openStudy"><span class="ico">🧰</span><div class="t">مركز الدراسة</div><div class="s">مؤقت وملاحظات</div></button>
      </div>
    </div>

    <div class="card"><h3>شاراتي</h3><div class="badge-grid">
      ${bs.map(b=>`<div class="badge ${b.got?"got":""}"><span class="ico">${b.ico}</span>${b.name}</div>`).join("")}
    </div></div>
    <div class="card"><h3>مفرداتي (${(me.glossary||[]).length})</h3>
      ${(me.glossary||[]).length?`<div>${me.glossary.slice(0,40).map(w=>{
        const v=vocabAll.find(x=>x.word===w);
        return `<div class="kv"><span style="direction:ltr;font-weight:700">${esc(w)}</span><b>${esc(v?v.ar:"—")}</b></div>`;
      }).join("")}${(me.glossary||[]).length>40?`<div class="hint">+${(me.glossary||[]).length-40} كلمات أخرى</div>`:""}</div>`:'<div class="hint">اضغط أي كلمة أثناء القراءة وأضفها إلى قاموسك.</div>'}
    </div>
    <button class="btn ghost block" data-act="logout">تسجيل الخروج</button>`;
}

/* ======================= الاختبارات ======================= */
function startQuiz(unit,opts={}){
  let pool = opts.pool ? [...opts.pool] : questionsAll.filter(q=>!unit||q.unit===unit);
  if(!opts.pool && opts.skill) pool=pool.filter(q=>q.skill===opts.skill);
  if(!opts.pool && opts.textId){
    const byText = pool.filter(q=>q.textId===opts.textId);
    if(byText.length) pool = byText;
  }
  if(!opts.pool && pool.length<3) pool=questionsAll.filter(q=>!unit||q.unit===unit);
  if(!pool.length){ toast("لا توجد أسئلة كافية بعد"); return; }
  const count = +(opts.count || (opts.skill==="reading" ? (config.readingQuestionsCount||10) : 10));
  quiz={
    items:shuffle(pool).slice(0,count), idx:0, score:0, correct:0,
    unit:unit||null, mode:opts.mode||"normal", skill:opts.skill||null, textId:opts.textId||null, answered:false,
    seconds:opts.mode==="speed"?180:0, timer:null, showAr:false
  };
  $("#quiz").classList.add("on");
  const title = opts.title || (opts.mode==="speed" ? "⚡ التحدي السريع"
    : opts.mode==="exam" ? "🧪 وضع الامتحان"
    : opts.mode==="listenChoose" ? "🎧 استمع واختر"
    : opts.mode==="bookmarkQuiz" ? "⭐ اختبار كلماتي"
    : opts.mode==="cloze" ? "✍️ أكمل الفراغ"
    : opts.skill==="reading" ? "📝 اختبار النص"
    : opts.skill==="grammar" ? "تدريب القواعد"
    : "🏆 تحدي الوحدة");
  $("#qTitle").textContent=title;
  renderQ();
  if(quiz.seconds){
    quiz.timer=setInterval(()=>{
      quiz.seconds--;
      $("#qTimer").textContent="⏱ "+Math.floor(quiz.seconds/60)+":"+String(quiz.seconds%60).padStart(2,"0");
      if(quiz.seconds<=0){ clearInterval(quiz.timer); finishQuiz(); }
    },1000);
    $("#qTimer").textContent="⏱ 3:00";
  }
}
function qOptAr(q,o,i){
  if(q.optionsAr && q.optionsAr[i]) return q.optionsAr[i];
  if(q.type==="true_false"){
    const n=norm(o);
    if(n==="true") return "صح";
    if(n==="false") return "خطأ";
  }
  return "";
}
function renderQ(){
  const q=quiz.items[quiz.idx];
  quiz.answered=false;
  $("#qCount").textContent=`السؤال ${quiz.idx+1} من ${quiz.items.length} · ${q.difficulty||"medium"}`;
  const isChoice=q.type==="mcq"||q.type==="true_false";
  const showAr=!!quiz.showAr;
  $("#qBody").innerHTML=`
    <div class="card">
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <button class="btn ghost sm" data-act="qSpeak">🔊 نطق السؤال</button>
        ${q.listenWord?`<button class="btn primary sm" data-act="qSpeakWord">🎧 نطق الكلمة</button>`:""}
        <button class="btn ${showAr?"primary":"ghost"} sm" data-act="qToggleAr">${showAr?"إخفاء الترجمة":"🌐 ترجمة عربية"}</button>
      </div>
      <div class="qtext">${esc(q.text)}</div>
      ${showAr && q.textAr ? `<div class="hint" style="margin:8px 0 0;line-height:1.9;color:#1f5d56"><b>الترجمة:</b> ${esc(q.textAr)}</div>` : ""}
      ${isChoice?`<div style="margin-top:10px">${(q.options||[]).map((o,i)=>{
          const ar=qOptAr(q,o,i);
          return `<button class="opt" data-act="answer" data-o="${esc(o)}">
          <span class="k">${i+1}</span>
          <span style="flex:1;text-align:right">
            <div>${esc(o)}</div>
            ${showAr && ar ? `<div style="font-size:12px;color:#567; margin-top:4px">${esc(ar)}</div>`:""}
          </span>
          <span class="btn ghost sm" data-act="qSpeakOpt" data-o="${esc(o)}" style="padding:4px 8px;min-width:auto">🔊</span>
        </button>`;}).join("")}</div>`
        :`<input class="input" id="qInput" placeholder="اكتب إجابتك…" ${q.type==="essay"?'style="height:110px"':""}>`}
    </div>`;
  $("#qFoot").innerHTML=isChoice
    ? `<button class="btn ghost" data-act="quizClose">إلغاء</button>`
    : `<button class="btn ghost" data-act="quizClose">إلغاء</button><button class="btn primary" data-act="checkAnswer">تحقق ←</button>`;
  if(q.listenWord){ setTimeout(()=>speak(q.listenWord),250); }
}
function answer(val){
  if(quiz.answered) return;
  quiz.answered=true;
  const q=quiz.items[quiz.idx];
  const right=q.type==="mcq"||q.type==="true_false"
    ? norm(val)===norm(q.answer)
    : isRight(q, $("#qInput")?$("#qInput").value:"");
  if(right){ quiz.correct++; quiz.score+=(q.points||2); toast("✅ إجابة صحيحة!"); }
  else toast("❌ الإجابة: "+(q.answer||"—"));
  try{ recordAnswer(q,right); }catch(e){}
  $$("#qBody .opt").forEach(b=>{
    if(norm(b.dataset.o)===norm(q.answer)) b.classList.add("correct");
    else if(norm(b.dataset.o)===norm(val)) b.classList.add("wrong");
  });
  const expl = q.explanation ? `<div class="hint" style="margin-top:8px;line-height:1.8"><b>شرح:</b> ${esc(q.explanation)}</div>` : "";
  if(expl){ const box=$("#qBody .card"); if(box) box.insertAdjacentHTML("beforeend", expl); }
  $("#qFoot").innerHTML=`<button class="btn primary" data-act="nextQ">${quiz.idx+1>=quiz.items.length?"عرض النتيجة":"السؤال التالي ←"}</button>`;
}
function isRight(q,val){
  const v=norm(val); if(!v) return false;
  const alts=String(q.answer||"").split(/[\/,؛]|\\s+أو\\s+/).map(norm).filter(Boolean);
  return alts.some(a=> a===v || (a.length>3&&a.includes(v)&&v.length>=3) || (v.length>3&&v.includes(a)&&a.length>=3));
}
function nextQ(){
  if(quiz.idx+1>=quiz.items.length) finishQuiz();
  else { quiz.idx++; renderQ(); }
}
async function finishQuiz(){
  if(quiz.timer) clearInterval(quiz.timer);
  const total=quiz.items.reduce((a,q)=>a+(q.points||2),0);
  const pctScore=Math.round(quiz.score/Math.max(1,total)*100);
  const stars=pctScore>=90?3:pctScore>=70?2:pctScore>=50?1:0;
  const gain=Math.max(5,Math.round(pctScore/10));
  me.xp+=gain; addDailyXP(gain); saveLocal();
  const qz=quiz;
  setDoc(doc(db,"attempts",me.id+"_"+Date.now()),{
    uid:me.id,unit:qz.unit,mode:qz.mode,score:pctScore,correct:qz.correct,
    total:qz.items.length,at:serverTimestamp()
  }).catch(()=>{});
  if(qz.unit){
    me.progress=me.progress||{}; me.progress[qz.unit]=me.progress[qz.unit]||{};
    me.progress[qz.unit].quiz=pctScore;
    me.progress[qz.unit].stars=Math.max(me.progress[qz.unit].stars||0,stars);
    saveLocal();
  }
  updateDoc(doc(db,"students",me.id),{xp:me.xp,progress:me.progress}).catch(()=>{});
  $("#qBody").innerHTML=`<div class="result">
    <div class="score-circle" style="--p:${pctScore}%"><span>${pctScore}%</span></div>
    <div class="big">${pctScore>=70?"🎉":pctScore>=50?"👍":"💪"}</div>
    <h2>${"★".repeat(stars)}${"☆".repeat(3-stars)}</h2>
    <p class="hint">أجبت بشكل صحيح على ${quiz.correct} من ${quiz.items.length} · حصلت على +${gain} XP</p>
  </div>`;
  $("#qFoot").innerHTML=`<button class="btn ghost" data-act="quizClose">إغلاق</button><button class="btn primary" data-act="againQuiz">إعادة المحاولة ↻</button>`;
  updateXP();
}
function closeQuiz(){
  if(quiz&&quiz.timer) clearInterval(quiz.timer);
  quiz=null; $("#quiz").classList.remove("on"); renderScreen();
}

/* ======================= أدوات إضافية ======================= */
function startMistakesReview(){
  const pool=(me?.wrongs||[]).map(w=>({id:w.id,unit:w.unit||1,skill:w.skill||"reading",type:w.type||"mcq",text:w.text,textAr:w.textAr||"",options:w.options||[],answer:w.answer,points:2,difficulty:"medium"})).filter(q=>q.text && q.answer);
  if(pool.length<2){ toast("لا توجد أخطاء محفوظة للمراجعة بعد"); return; }
  startQuiz(null,{count:Math.min(10,pool.length),mode:"review",pool});
}
function startVocabQuiz(){
  const pool=shuffle(vocabAll.filter(v=>v.ar&&v.word)).slice(0,10).map(v=>{
    const wrong=shuffle(vocabAll.filter(x=>x.ar&&x.ar!==v.ar)).slice(0,3).map(x=>x.ar);
    const opts=shuffle([v.ar,...wrong]);
    return {id:"vq_"+v.word,unit:v.unit||1,skill:"vocab",type:"mcq",difficulty:"easy",text:`What is the meaning of "${v.word}"?`,textAr:`ما معنى كلمة "${v.word}"؟`,options:opts,answer:v.ar,points:1};
  });
  if(pool.length<3){ toast("لا توجد مفردات كافية"); return; }
  startQuiz(null,{count:pool.length,mode:"vocabQuiz",pool});
}
function startListenChoose(){
  const pool=shuffle(vocabAll.filter(v=>v.ar&&v.word&&/^[A-Za-z]/.test(v.word))).slice(0,10).map(v=>{
    const wrong=shuffle(vocabAll.filter(x=>x.ar&&x.ar!==v.ar)).slice(0,3).map(x=>x.ar);
    const opts=shuffle([v.ar,...wrong]);
    return {id:"lc_"+v.word,unit:v.unit||1,skill:"listening",type:"mcq",difficulty:"easy",text:`Listen to the word and choose the correct Arabic meaning.`,textAr:`استمع إلى الكلمة الإنكليزية ثم اختر الترجمة العربية الصحيحة.`,options:opts,answer:v.ar,points:1,listenWord:v.word};
  });
  if(pool.length<3){ toast("لا توجد مفردات كافية"); return; }
  startQuiz(null,{count:pool.length,mode:"listenChoose",pool});
  setTimeout(()=>{ const q=quiz?.items?.[0]; if(q?.listenWord) speak(q.listenWord); },500);
}
function startBookmarkQuiz(){
  const words=(me?.glossary||[]).map(w=>vocabAll.find(v=>v.word===w)).filter(Boolean);
  if(words.length<3){ toast("احفظ كلمات أولاً من نافذة الكلمة"); return; }
  const pool=shuffle(words).slice(0,10).map(v=>{
    const wrong=shuffle(vocabAll.filter(x=>x.ar&&x.ar!==v.ar)).slice(0,3).map(x=>x.ar);
    const opts=shuffle([v.ar,...wrong]);
    return {id:"bq_"+v.word,unit:v.unit||1,skill:"vocab",type:"mcq",difficulty:"easy",text:`Meaning of "${v.word}"?`,textAr:`ما معنى "${v.word}"؟`,options:opts,answer:v.ar,points:1};
  });
  startQuiz(null,{count:pool.length,mode:"bookmarkQuiz",pool});
}
function startTagQuiz(tag,title){
  const pool=questionsAll.filter(q=>q.tag===tag || q.explanation===tag);
  if(pool.length<3){ toast("لا توجد أسئلة كافية لهذه اللعبة"); return; }
  startQuiz(null,{count:10,mode:"grammarGame",pool:shuffle(pool).slice(0,12),title});
}
function startSynonymQuiz(){
  const pairs=(WORD_REF.synonyms||[]).filter(p=>p.a&&p.b);
  const words=vocabAll.map(v=>v.word).filter(w=>w&&/^[A-Za-z]/.test(w));
  if(pairs.length<3||words.length<8){ toast("لا توجد بيانات كافية"); return; }
  const pool=shuffle(pairs).slice(0,12).map(p=>{
    const wrong=shuffle(words.filter(w=>norm(w)!==norm(p.b)&&norm(w)!==norm(p.a))).slice(0,3);
    return {id:"syn_"+p.a,unit:1,skill:"vocab",type:"mcq",difficulty:"medium",text:`Choose the synonym of "${p.a}".`,textAr:`اختر مرادف كلمة "${p.a}".`,options:shuffle([p.b,...wrong]),answer:p.b,points:2};
  });
  startQuiz(null,{count:10,mode:"synonyms",pool,title:"🔁 المرادفات"});
}
function startAntonymQuiz(){
  const pairs=(WORD_REF.antonyms||[]).filter(p=>p.a&&p.b);
  const words=vocabAll.map(v=>v.word).filter(w=>w&&/^[A-Za-z]/.test(w));
  if(pairs.length<3||words.length<8){ toast("لا توجد بيانات كافية"); return; }
  const pool=shuffle(pairs).slice(0,12).map(p=>{
    const wrong=shuffle(words.filter(w=>norm(w)!==norm(p.b)&&norm(w)!==norm(p.a))).slice(0,3);
    return {id:"ant_"+p.a,unit:1,skill:"vocab",type:"mcq",difficulty:"medium",text:`Choose the opposite of "${p.a}".`,textAr:`اختر عكس كلمة "${p.a}".`,options:shuffle([p.b,...wrong]),answer:p.b,points:2};
  });
  startQuiz(null,{count:10,mode:"antonyms",pool,title:"↔️ الأضداد"});
}
function startConditionalsQuiz(){
  const pool=questionsAll.filter(q=>q.skill==="grammar" && /^If\b/.test(String(q.text||"")));
  if(pool.length<3){ toast("لا توجد أسئلة كافية"); return; }
  startQuiz(null,{count:10,mode:"conditionals",pool:shuffle(pool).slice(0,12),title:"🔀 الشروط"});
}
function startPassiveQuiz(){
  const pool=questionsAll.filter(q=>q.skill==="grammar" && (
    (/→/.test(q.text||"") && !/(said|asked|told|advised)/i.test(q.text||"")) ||
    /must be|was founded|is supported|has been translated|was performed|is spoken|was written by/i.test(q.text||"")
  ));
  if(pool.length<3){ toast("لا توجد أسئلة كافية"); return; }
  startQuiz(null,{count:10,mode:"passive",pool:shuffle(pool).slice(0,12),title:"🔄 المبني للمجهول"});
}
function startReportedQuiz(){
  const pool=questionsAll.filter(q=>q.skill==="grammar" && /(said|asked|told|advised)/i.test(q.text||""));
  if(pool.length<3){ toast("لا توجد أسئلة كافية"); return; }
  startQuiz(null,{count:10,mode:"reported",pool:shuffle(pool).slice(0,12),title:"💬 الكلام المنقول"});
}
function startTranslationQuiz(){
  const pool=questionsAll.filter(q=>/^Which word means/.test(String(q.text||"")));
  if(pool.length<3){ toast("لا توجد أسئلة كافية"); return; }
  startQuiz(null,{count:10,mode:"translation",pool:shuffle(pool).slice(0,12),title:"🌐 الترجمة"});
}
function startDictation(){
  const list=shuffle(vocabAll.filter(v=>v.word && /^[A-Za-z]{3,}$/.test(v.word))).slice(0,10);
  if(list.length<3){ toast("لا توجد مفردات كافية"); return; }
  const pool=list.map(v=>({id:"dict_"+v.word,unit:v.unit||1,skill:"listening",type:"short_answer",difficulty:"medium",text:"🎧 Listen and write the word you hear.",textAr:"استمع جيداً واكتب الكلمة الإنكليزية التي تسمعها.",options:[],answer:v.word,points:2,listenWord:v.word}));
  startQuiz(null,{count:pool.length,mode:"dictation",pool,title:"🎧 الإملاء"});
}
function wordOfDayEntry(){
  if(!vocabAll.length) return null;
  const d=new Date();
  const n=d.getFullYear()*372+(d.getMonth()+1)*31+d.getDate();
  return vocabAll[n%vocabAll.length];
}
function startClozeQuiz(){
  const pool=shuffle(questionsAll.filter(q=>q.type==="mcq" && /^Complete:|^Choose the correct word:/i.test(String(q.text||"")))).slice(0,10);
  if(pool.length<3){ toast("لا توجد أسئلة كافية"); return; }
  startQuiz(null,{count:pool.length,mode:"cloze",pool,skill:"reading"});
}
function startScrambleRound(){
  const pool=(SENTENCES_ALL.length)?SENTENCES_ALL:[
    {en:"Education is the key to success",ar:"التعليم هو مفتاح النجاح"}
  ];
  const pick=pool[Math.floor(Math.random()*pool.length)];
  const words=String(pick.en).replace(/[.?!]$/,"").trim().split(/\s+/).slice(0,12);
  scramble={target:words,ar:pick.ar||"",picked:[],pool:shuffle(words.map((w,i)=>({w,i,id:i+"_"+Math.random().toString(36).slice(2,5)}))),done:false,unit:pick.unit||null};
}
let scramble=null;
function screenScramble(){
  if(!scramble) startScrambleRound();
  const answer=scramble.picked.map(x=>x.w).join(" ");
  const ok=scramble.done && answer===scramble.target.join(" ");
  return `
    <div class="page-head"><button class="back" data-act="games">←</button><h2>🧩 رتب الجملة</h2></div>
    <div class="card"><div class="hint">رتب الكلمات الإنكليزية لتكوين الجملة الصحيحة حسب الترجمة العربية. (الجمل من الكتابين، بحد أقصى 12 كلمة)</div>
      <div class="q-ar" style="margin:10px 0">🇸🇾 ${esc(scramble.ar||"")}</div>
      <div style="direction:ltr;text-align:left;font-weight:900;font-size:18px;margin:10px 0;min-height:32px">${esc(answer||"—")}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        ${scramble.pool.map(x=>{
          const used=scramble.picked.some(p=>p.id===x.id);
          return `<button class="btn ${used?"ghost":"primary"} sm" data-act="scrPick" data-id="${esc(x.id)}" ${used?"disabled":""}>${esc(x.w)}</button>`;
        }).join("")}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn ghost sm" data-act="scrUndo">↩ تراجع</button>
        <button class="btn ghost sm" data-act="scrReset">🔄 إعادة</button>
        <button class="btn ghost sm" data-act="scrSpeak">🔊 نطق</button>
        <button class="btn primary sm" data-act="scrCheck">تحقق</button>
        <button class="btn amber sm" data-act="scrNext">التالي</button>
      </div>
      ${scramble.done?`<div class="banner" style="margin-top:10px">${ok?"✅ أحسنت! جملة صحيحة.":"❌ حاول مرة أخرى. الجملة الصحيحة: <span style='direction:ltr'>"+esc(scramble.target.join(" "))+"</span>"}</div>`:""}
    </div>`;
}
function screenPlan(){
  const nextUnit = UNITS.find(u=>pct(u.n)<100) || UNITS[0];
  const tasks=[
    {ico:"📖",t:"اقرأ نصاً من الوحدة "+nextUnit.n,s:nextUnit.title,a:"openReading",u:nextUnit.n},
    {ico:"🔤",t:"راجع مفردات الوحدة "+nextUnit.n,s:"بطاقات + حفظ كلمات",a:"openVocab",u:nextUnit.n},
    {ico:"📝",t:"حل اختبار النص",s:"10 أسئلة من بنك القراءة",a:"startReadingQuiz",u:nextUnit.n},
    {ico:"🧠",t:"راجع أخطاءك",s:"الأسئلة التي أخطأت بها",a:"reviewMistakes",u:nextUnit.n},
    {ico:"🎮",t:"العب لعبة تعليمية",s:"ذاكرة/تهجئة/سرعة",a:"games",u:nextUnit.n},
  ];
  return `
    <div class="page-head"><button class="back" data-act="profile">←</button><h2>🗺️ خطة الدراسة</h2></div>
    <div class="card"><div style="font-weight:900">الوحدة المقترحة الآن: ${nextUnit.n}. ${esc(nextUnit.title)}</div><div class="hint">أكمل المهام التالية لتحقق تقدماً يومياً.</div></div>
    ${tasks.map(x=>`<div class="reading-item"><div class="ri-title">${x.ico} ${esc(x.t)}</div><div class="ri-title-ar">${esc(x.s)}</div><div class="ri-actions"><button class="btn primary sm" data-act="${x.a}" data-u="${x.u}">ابدأ</button></div></div>`).join("")}`;
}
function screenCertificate(){
  const done=UNITS.filter(u=>pct(u.n)===100).length;
  const acc=accuracy();
  return `
    <div class="page-head"><button class="back" data-act="profile">←</button><h2>📜 شهادة الإنجاز</h2></div>
    <div class="card" style="text-align:center;border:2px solid #d8c38a;background:linear-gradient(180deg,#fffdf5,#fff)">
      <div style="font-size:34px">🏆</div>
      <h2 style="margin:8px 0">شهادة تقدير</h2>
      <div class="hint">تُمنح إلى</div>
      <div style="font-size:24px;font-weight:900;color:var(--teal);margin:8px 0">${esc(me?.name||"طالب")}</div>
      <div class="hint">لإتمامه ${done} من ${UNITS.length} وحدة في تطبيق Emar Quest</div>
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:14px">
        <span class="pill">XP ${me?.xp||0}</span><span class="pill">الدقة ${acc}%</span><span class="pill">المستوى ${me?.level||1}</span>
      </div>
      <div class="hint" style="margin-top:14px">English for Grade 12 — Student's Book & Activity Book</div>
    </div>
    <div style="padding:0 16px 18px"><button class="btn primary block" data-act="shareProgress">📤 مشاركة/نسخ الملخص</button></div>`;
}
function screenWord(){
  const v=wordOfDayEntry();
  if(!v) return '<div class="empty">لا توجد مفردات بعد.</div>';
  return `
    <div class="page-head"><button class="back" data-act="home">←</button><h2>🌟 كلمة اليوم</h2></div>
    <div class="card" style="text-align:center">
      <div style="font-size:12px" class="hint">كلمة اليوم تتغير تلقائياً كل يوم</div>
      <div style="font-size:32px;font-weight:900;direction:ltr;margin:10px 0">${esc(v.word)}</div>
      ${v.ipa?`<div class="hint" style="direction:ltr">${esc(v.ipa)}</div>`:""}
      <div style="font-size:22px;font-weight:900;color:var(--teal);margin:12px 0">${esc(v.ar||"—")}</div>
      ${v.ex?`<div class="hint" style="direction:ltr;text-align:left;line-height:1.9">${esc(v.ex)}</div>`:""}
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:14px">
        <button class="btn primary sm" data-act="speakWord" data-word="${esc(v.word)}">🔊 اسمع النطق</button>
        <button class="btn ghost sm" data-act="saveWord" data-word="${esc(v.word)}">⭐ احفظ الكلمة</button>
        ${v.unit?`<button class="btn ghost sm" data-act="openVocab" data-u="${v.unit}">🧩 مفردات الوحدة</button>`:""}
      </div>
    </div>
    <div class="card"><h3>🧰 أدوات لغوية</h3>
      <div class="tools-grid" style="padding:0">
        <button class="tool-btn" data-act="openDictionary"><span class="ico">📚</span><div class="t">القاموس الناطق</div><div class="s">ابحث عن أي كلمة</div></button>
        <button class="tool-btn" data-act="openGrammarRef"><span class="ico">📐</span><div class="t">مرجع القواعد</div><div class="s">كل القواعد بالعربية</div></button>
        <button class="tool-btn" data-act="openRefs"><span class="ico">🗂️</span><div class="t">المراجع اللغوية</div><div class="s">أفعال وتعبيرات</div></button>
        <button class="tool-btn" data-act="openFeatures"><span class="ico">✨</span><div class="t">كل الميزات</div><div class="s">+100 ميزة</div></button>
      </div>
    </div>`;
}
function screenDictionary(){
  const q=(cur.dictQ||"").trim().toLowerCase();
  const seen=new Set(), items=[];
  const addItem=(w,ar,ex,unit)=>{ const k=norm(w); if(!k||seen.has(k)) return; seen.add(k); items.push({w,ar,ex,unit}); };
  for(const v of vocabAll){
    if(items.length>=250) break;
    if(!q || norm(v.word).includes(q) || String(v.ar||"").includes(q) || String(v.ex||"").toLowerCase().includes(q)) addItem(v.word,v.ar,v.ex,v.unit);
  }
  if(q){
    for(const [w,ar] of Object.entries(OFFLINE_DICT)){
      if(items.length>=250) break;
      if(w.includes(q) || String(ar).includes(q)) addItem(w,ar,"",null);
    }
  }
  return `
    <div class="page-head"><button class="back" data-act="home">←</button><h2>📚 القاموس الناطق</h2><span class="tag">${items.length}</span></div>
    <div class="card"><input class="input" id="dictSearch" placeholder="ابحث بالإنكليزية أو العربية..." value="${esc(cur.dictQ||"")}" style="direction:ltr;text-align:left"></div>
    <div class="card">
      ${items.map(v=>`<div class="kv" style="gap:8px">
        <span style="direction:ltr;font-weight:800;cursor:pointer" data-act="speakWord" data-word="${esc(v.w)}">${esc(v.w)} 🔊</span>
        <b style="flex:1;text-align:left">${esc(v.ar||"—")}</b>
        <button class="btn ghost sm" data-act="saveWord" data-word="${esc(v.w)}" title="حفظ">⭐</button>
      </div>${v.ex?`<div class="hint" style="direction:ltr;text-align:left;margin:-4px 0 8px;font-size:11px">${esc(v.ex)}</div>`:""}`).join("") || '<div class="hint">لا توجد نتائج.</div>'}
    </div>`;
}
function screenGrammar(){
  const sel=+cur.gUnit||1;
  const rules=GRAMMAR_RULES[String(sel)]||[];
  return `
    <div class="page-head"><button class="back" data-act="home">←</button><h2>📐 مرجع القواعد</h2></div>
    <div class="banner">📐 شرح مبسط لكل قواعد الوحدات الاثنتي عشرة، مع أمثلة وتدريب فوري.</div>
    <div style="padding:0 16px 10px;display:flex;gap:6px;flex-wrap:wrap">
      ${UNITS.map(u=>`<button class="btn ${u.n===sel?"primary":"ghost"} sm" data-act="gSel" data-u="${u.n}">${u.n}</button>`).join("")}
    </div>
    ${rules.map(r=>`<div class="reading-item">
      <div class="ri-title">${esc(r.t)}</div>
      <div class="ri-title-ar">${esc(r.ar)}</div>
      <div class="hint" style="direction:ltr;text-align:left;margin:6px 0"><b>Form:</b> ${esc(r.form)}</div>
      <div class="hint" style="direction:ltr;text-align:left">${(r.ex||[]).map(e=>`• ${esc(e)} <button class="btn ghost sm" data-act="speakWord" data-word="${esc(e)}">🔊</button>`).join("<br>")}</div>
      ${r.tip?`<div class="hint" style="margin-top:6px">💡 ${esc(r.tip)}</div>`:""}
    </div>`).join("")}
    <div style="padding:0 16px 18px"><button class="btn primary block" data-act="practiceGrammar" data-u="${sel}">📝 ابدأ تمرين القواعد للوحدة ${sel}</button></div>`;
}
const AFFIXES=[
 {a:"un-",m:"نفي: unhappy = غير سعيد، unfair = غير عادل"},
 {a:"in- / im- / il- / ir-",m:"نفي: incorrect، impossible، illegal، irregular"},
 {a:"dis-",m:"نفي/عكس: disagree، disappear"},
 {a:"re-",m:"إعادة: rewrite، rebuild، reconsider"},
 {a:"pre-",m:"قبل: preview، predict، prepare"},
 {a:"post-",m:"بعد: postwar، postpone"},
 {a:"over-",m:"زيادة: overwork، overcome"},
 {a:"under-",m:"نقص: underestimate، underpaid"},
 {a:"mis-",m:"خطأ: misunderstand، mislead"},
 {a:"co-",m:"مع: cooperate، coexist"},
 {a:"-tion / -sion",m:"اسم: education، decision"},
 {a:"-ment",m:"اسم: government، development"},
 {a:"-ness",m:"اسم: happiness، kindness"},
 {a:"-ity",m:"اسم: ability، equality"},
 {a:"-er / -or",m:"فاعل: teacher، actor"},
 {a:"-ist",m:"شخص: scientist، artist"},
 {a:"-ful",m:"صفة: helpful، powerful"},
 {a:"-less",m:"بدون: hopeless، careless"},
 {a:"-ous",m:"صفة: famous، dangerous"},
 {a:"-ive",m:"صفة: active، creative"},
 {a:"-able / -ible",m:"قابل لـ: readable، visible"},
 {a:"-al",m:"صفة: national، cultural"},
 {a:"-ly",m:"ظرف: quickly، beautifully"},
 {a:"-ify",m:"فعل: simplify، beautify"},
 {a:"-ize / -ise",m:"فعل: organize، realise"},
 {a:"-en",m:"فعل: strengthen، widen"},
];
function screenRefs(){
  const tab=cur.refTab||"verbs";
  const tabs=[["verbs","الأفعال الشاذة"],["phrasal","الأفعال المركبة"],["idioms","التعابير"],["collocations","المتلازمات"],["families","عائلات الكلمات"],["affixes","السوابق واللواحق"]];
  let body="";
  if(tab==="verbs") body=(WORD_REF.irregular||[]).map(v=>`<div class="kv"><span style="direction:ltr;font-weight:700" data-act="speakWord" data-word="${esc(v.base)}">${esc(v.base)} 🔊</span><b style="direction:ltr">${esc(v.past)} · ${esc(v.pp)}</b><span class="muted" style="width:70px;text-align:left">${esc(v.ar)}</span></div>`).join("");
  else if(tab==="phrasal") body=(WORD_REF.phrasal||[]).map(v=>`<div class="kv"><span style="direction:ltr;font-weight:700" data-act="speakWord" data-word="${esc(v.en)}">${esc(v.en)} 🔊</span><b>${esc(v.ar)}</b></div>`).join("");
  else if(tab==="idioms") body=(WORD_REF.idioms||[]).map(v=>`<div class="kv"><span style="direction:ltr;font-weight:700" data-act="speakWord" data-word="${esc(v.en)}">${esc(v.en)} 🔊</span><b>${esc(v.ar)}</b></div>`).join("");
  else if(tab==="collocations") body=(WORD_REF.collocations||[]).map(v=>`<div class="kv"><span style="direction:ltr;font-weight:700">${esc(v.en)}</span><b>${esc(v.ar)}</b></div>`).join("");
  else if(tab==="families") body=(WORD_REF.families||[]).map(v=>`<div class="kv"><span style="direction:ltr;font-weight:700">${esc(v.verb)}</span><b style="direction:ltr">${esc(v.noun)} · ${esc(v.adj)} ${v.adv&&v.adv!=="—"?"· "+esc(v.adv):""}</b></div>`).join("");
  else body=AFFIXES.map(v=>`<div class="kv"><span style="direction:ltr;font-weight:800;min-width:110px">${esc(v.a)}</span><b style="font-weight:600;font-size:12px;text-align:left;flex:1">${esc(v.m)}</b></div>`).join("");
  return `
    <div class="page-head"><button class="back" data-act="home">←</button><h2>🗂️ المراجع اللغوية</h2></div>
    <div style="padding:0 16px 10px;display:flex;gap:6px;flex-wrap:wrap">
      ${tabs.map(([k,t])=>`<button class="btn ${tab===k?"primary":"ghost"} sm" data-act="refTab" data-ref="${k}">${t}</button>`).join("")}
    </div>
    <div class="card">${body||'<div class="hint">لا توجد بيانات.</div>'}</div>`;
}
let pomo={secs:25*60,left:25*60,running:false,timer:null};
function pomoRender(){
  const el=document.getElementById("pomoTime");
  if(el){ const m=Math.floor(pomo.left/60), sec=pomo.left%60; el.textContent=String(m).padStart(2,"0")+":"+String(sec).padStart(2,"0"); }
}
function pomoToggle(){
  if(pomo.running){
    pomo.running=false; clearInterval(pomo.timer); pomo.timer=null;
  } else {
    pomo.running=true;
    pomo.timer=setInterval(()=>{
      pomo.left=Math.max(0,pomo.left-1); pomoRender();
      if(pomo.left===0){
        clearInterval(pomo.timer); pomo.timer=null; pomo.running=false;
        toast("⏰ انتهى وقت التركيز! خذ استراحة قصيرة.");
        try{ speak("Great job! Take a short break."); }catch(e){}
      }
    },1000);
  }
  renderScreen();
}
function pomoReset(){ pomo.running=false; clearInterval(pomo.timer); pomo.timer=null; pomo.left=pomo.secs; renderScreen(); }
function screenStudy(){
  const unit=cur.unit||1;
  const note=(pref.notes&&pref.notes[unit])||"";
  const goal=pref.weeklyGoal||150;
  const kOf=d=>d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
  let week=0; const cal=[]; const now=new Date();
  for(let i=27;i>=0;i--){
    const d=new Date(now); d.setDate(now.getDate()-i);
    const x=(me.dailyXP&&me.dailyXP[kOf(d)])||0;
    if(i<7) week+=x;
    cal.push({x,d:d.getDate(),today:i===0});
  }
  const m=Math.floor(pomo.left/60), sec=pomo.left%60;
  return `
    <div class="page-head"><button class="back" data-act="home">←</button><h2>🧰 مركز الدراسة</h2></div>
    <div class="card"><h3 style="margin-top:0">⏱️ مؤقت التركيز (بومودورو)</h3>
      <div id="pomoTime" style="font-size:42px;font-weight:900;text-align:center;direction:ltr;color:var(--teal);letter-spacing:2px">${String(m).padStart(2,"0")}:${String(sec).padStart(2,"0")}</div>
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:10px">
        <button class="btn ${pomo.running?"amber":"primary"} sm" data-act="pomoToggle">${pomo.running?"⏸ إيقاف مؤقت":"▶ ابدأ التركيز"}</button>
        <button class="btn ghost sm" data-act="pomoReset">↻ إعادة</button>
        <button class="btn ghost sm" data-act="pomoSet" data-min="25">25 د</button>
        <button class="btn ghost sm" data-act="pomoSet" data-min="15">15 د</button>
        <button class="btn ghost sm" data-act="pomoSet" data-min="5">5 د</button>
      </div>
      <div class="hint" style="text-align:center;margin-top:8px">ركز 25 دقيقة ثم استرح 5 دقائق — تقنية مثبتة للدراسة.</div>
    </div>
    <div class="card"><h3 style="margin-top:0">🎯 الهدف الأسبوعي</h3>
      <div class="hint">جمعت ${week} / ${goal} XP خلال آخر 7 أيام</div>
      <div class="prog" style="margin:8px 0"><div style="width:${Math.min(100,Math.round(week/Math.max(1,goal)*100))}%"></div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${[100,150,250,400].map(g=>`<button class="btn ${goal===g?"primary":"ghost"} sm" data-act="setWeekGoal" data-goal="${g}">${g} XP</button>`).join("")}
      </div>
    </div>
    <div class="card"><h3 style="margin-top:0">🗓️ تقويم النشاط (28 يوماً)</h3>
      <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:6px;direction:ltr">
        ${cal.map(d=>`<div style="aspect-ratio:1;border-radius:8px;display:grid;place-items:center;font-size:11px;font-weight:800;background:${d.x>0?"#16a34a":(d.today?"#bfdbfe":"#f1f5f9")};color:${d.x>0?"#fff":"#475569"}" title="${d.x} XP">${d.d}</div>`).join("")}
      </div>
      <div class="hint" style="margin-top:8px">الأيام الخضراء = أيام درست فيها.</div>
    </div>
    <div class="card"><h3 style="margin-top:0">📝 ملاحظاتي — الوحدة ${unit}</h3>
      <textarea class="input" id="studyNotes" rows="5" placeholder="اكتب ملاحظاتك هنا...">${esc(note)}</textarea>
      <div class="hint" style="margin-top:6px">تُحفظ تلقائياً على جهازك.</div>
    </div>
    <div class="card"><h3 style="margin-top:0">🤝 تحدي الصف</h3>
      <div class="hint">صفّك: <b>${esc(me.classCode||"—")}</b> — تنافس مع زملائك في لوحة المتصدرين واكسب أعلى XP.</div>
      <button class="btn primary sm" style="margin-top:10px" data-act="openLeaders">🏆 عرض لوحة المتصدرين</button>
    </div>
    <div class="card"><h3 style="margin-top:0">♿ خيارات الوصول</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn ${pref.contrast?"primary":"ghost"} sm" data-act="toggleContrast">${pref.contrast?"✅ تباين عالٍ":"🔆 تباين عالٍ"}</button>
        <button class="btn ghost sm" data-act="fontSize">🔤 حجم الخط</button>
        <button class="btn ghost sm" data-act="toggleDark">🌙 الوضع الليلي</button>
      </div>
    </div>`;
}
function screenFeatures(){
  const groups={};
  for(const f of FEATURES){ (groups[f.c]=groups[f.c]||[]).push(f); }
  return `
    <div class="page-head"><button class="back" data-act="home">←</button><h2>✨ الميزات الاحترافية</h2><span class="tag">${FEATURES.length}</span></div>
    <div class="banner">✨ ${FEATURES.length} ميزة تعليمية وتقنية داخل التطبيق — كلها تعمل من بيانات الكتابين.</div>
    ${Object.entries(groups).map(([c,list])=>`<div class="card">
      <h3 style="margin-top:0">${esc(c)} <span class="pill">${list.length}</span></h3>
      ${list.map(f=>`<div class="kv"><span>✅ ${esc(f.n)}</span><span class="muted" style="font-size:11px;max-width:55%;text-align:left">${esc(f.d)}</span></div>`).join("")}
    </div>`).join("")}`;
}
function screenGlossary(){
  const q=(cur.glossQ||"").toLowerCase();
  const items=vocabAll.filter(v=>{
    if(!q) return (me?.glossary||[]).includes(v.word) || v.unit===cur.unit;
    return String(v.word).toLowerCase().includes(q) || String(v.ar||"").includes(q) || String(v.en||"").toLowerCase().includes(q);
  }).slice(0,120);
  return `
    <div class="page-head"><button class="back" data-act="profile">←</button><h2>📚 القاموس</h2></div>
    <div class="card"><input class="input" id="glossSearch" placeholder="ابحث عن كلمة إنكليزية أو عربية..." value="${esc(cur.glossQ||"")}" style="direction:ltr;text-align:left"></div>
    <div class="card"><div class="hint">النتائج: ${items.length}</div>
      ${items.map(v=>`<div class="kv"><span style="direction:ltr;font-weight:700;cursor:pointer" data-act="speakWord" data-word="${esc(v.word)}">${esc(v.word)} 🔊</span><b>${esc(v.ar||"")}</b></div>`).join("") || '<div class="hint">لا توجد نتائج.</div>'}
    </div>`;
}
async function shareProgress(){
  const done=UNITS.filter(u=>pct(u.n)===100).length;
  const text=`Emar Quest\n${me?.name||"طالب"}\nXP: ${me?.xp||0}\nLevel: ${me?.level||1}\nUnits: ${done}/${UNITS.length}\nAccuracy: ${accuracy()}%`;
  try{ await navigator.clipboard.writeText(text); toast("تم نسخ ملخص التقدم"); }
  catch(e){ prompt("انسخ الملخص:", text); }
}

/* ======================= أحداث ======================= */
function updateXP(){ const el=$("#hello"); if(el) renderHeader(); }

document.addEventListener("click",e=>{
  const tab=e.target.closest("[data-tab]");
  if(tab){ go(tab.dataset.tab); return; }
  const t=e.target.closest("[data-act]");
  if(!t) return;
  const a=t.dataset.act, u=+t.dataset.u;
  if(a!=="answer" && wordEl) closeWord();

  const acts={
    home:()=>go("home"),
    profile:()=>go("profile"),
    games:()=>go("games"),
    openUnit:()=>{ speakStop(); go("unit",u); },
    openVocab:()=>{cur.screen="unit"; openVocabModal();},
    openReading:()=>{cur.screen="unit"; openReadingTabModal(); },
    openListen:()=>{cur.screen="unit"; openListenModal();},
    openGames:()=>{cur.screen="games"; render();},
    openGrammar:()=>{ openGrammarFullscreen(); },
    startQuiz:()=>startQuiz(u,{count:10}),
    openText:()=>openReadingText(t.dataset.tid),
    rdClose:()=>closeReadingModal(),
    rdListen:()=>{
      const root = tabModalOpen()? document.querySelector('#tabModalBody') : document;
      const p = root?.querySelector('#readerText p') || document.querySelector('#readerText p');
      if(p) speakText(p.textContent||""); else if(curText) speakText(curText.text||"");
    },
    rdStop:()=>speakStop(),
    rdToggleAr:()=>{ rdShowAr=!rdShowAr; renderReadingModal(); bindTap($("#readerText p")); },
    rdTabToggleAr:()=>{ rdTab.showAr=!rdTab.showAr; openReadingTabModal(rdTab.textId); },
    rdTabSelect:()=>{ rdTab.autoAr=""; openReadingTabModal(t.dataset.tid||rdTab.textId); },
    rdTabClose:()=>{ closeTabModal(); },
    rdAutoTranslate:async()=>{
      if(!curText) return;
      const root = tabModalOpen()? document.querySelector('#tabModalBody') : document;
      const box = root?.querySelector("#readingAutoAr") || document.getElementById("readingAutoAr");
      const wrap = root?.querySelector("#readingAutoArBox") || document.getElementById("readingAutoArBox");
      if(!box) return;
      if(wrap) wrap.style.display="block"; box.textContent="جارِ ترجمة النص كاملاً...";
      try{
        const key="fulltr_"+curText.id;
        const cached=localStorage.getItem(key);
        if(cached){ box.textContent=cached; return; }
        const paras=String(curText.text||"").split(/\n+/).map(x=>x.trim()).filter(Boolean);
        let out=[];
        for(const p of paras){
          const chunks=[];
          if(p.length<=420) chunks.push(p);
          else{
            const sents=p.split(/(?<=[.!?])\s+/); let buf="";
            for(const sent of sents){
              if((buf+" "+sent).trim().length>420){ if(buf) chunks.push(buf.trim()); buf=sent; } else buf=(buf+" "+sent).trim();
            }
            if(buf) chunks.push(buf.trim());
          }
          for(const c of chunks){
            try{
              const r=await fetch("https://api.mymemory.translated.net/get?q="+encodeURIComponent(c)+"&langpair=en|ar");
              const j=await r.json();
              const tr=(j?.responseData?.translatedText||"").trim();
              out.push(tr && !/MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(tr) ? tr : c);
            }catch{ out.push(c); }
          }
          box.textContent=out.join("\n");
        }
        const full=out.join("\n");
        try{ localStorage.setItem(key, full); }catch{}
        box.textContent=full;
        // save for all students/devices
        try{
          curText.textAr = full;
          await updateDoc(doc(db,"readingTexts",curText.id), { textAr: full, textArAuto:true, updatedAt: new Date().toISOString() });
          toast("✅ تم حفظ ترجمة النص في قاعدة البيانات");
        }catch(e){
          try{ await setDoc(doc(db,"readingTexts",curText.id), { ...curText, textAr: full, textArAuto:true, updatedAt: new Date().toISOString() }, {merge:true}); toast("✅ تم حفظ ترجمة النص في قاعدة البيانات"); }
          catch(e2){ console.warn("translate save failed", e2); }
        }
      }catch(e){ box.textContent="تعذر ترجمة النص حالياً. تأكد من الاتصال بالإنترنت."; }
    },
    startTextQuiz:()=>startQuiz(cur.unit,{count:+(config.readingQuestionsCount||10), skill:"reading", textId:t.dataset.tid||null}),
    startReadingQuiz:()=>startQuiz(u,{count:+(config.readingQuestionsCount||10), skill:"reading"}),
    doneReading:async()=>{ const uu=u||cur.unit; speakStop(); try{closeReadingModal();}catch{} try{closeTabModal();}catch{} await complete(uu,"reading",100); go("unit",uu); },
    doneListen:async()=>{ const uu=u||cur.unit; await complete(uu,"listen",100); try{closeTabModal();}catch{} go("unit",uu); },
    doneVocab:async()=>{ const uu=u||cur.unit; await complete(uu,"vocab",100); try{closeTabModal();}catch{} go("unit",uu); },
    reveal:()=>{ deck.shown=true; if(tabModalOpen()) { openVocabModal(true); } else { renderScreen(); } },
    cardPrev:()=>{ deck.i=(deck.i-1+deck.list.length)%deck.list.length; deck.shown=false; if(tabModalOpen()) { openVocabModal(true); } else { renderScreen(); } },
    cardNext:()=>{ deck.i=(deck.i+1)%deck.list.length; deck.shown=false; if(tabModalOpen()) { openVocabModal(true); } else { renderScreen(); } },
    speakWord:()=>speak(t.dataset.w||t.dataset.word||t.dataset.text),
    memSize:()=>{ mem={...(mem||{}), size:+t.dataset.size||16}; renderScreen(); },
    memRestart:()=>{ mem={...(mem||{}), size:(mem&&mem.size)||16}; renderScreen(); },
    spellPick:()=>spellPick(t.dataset.lid),
    spellUnpick:()=>spellUnpick(+t.dataset.slot),
    spellClear:()=>{ if(spell){ spell.picked=[]; spell.wrong=false; renderScreen(); } },
    spellNext:()=>{ newSpell(); renderScreen(); },
    playGame:()=>{
      const g=t.dataset.g;
      if(g==="cards"){ deck={list:[],i:0,shown:false}; go("vocab",cur.unit||1); }
      if(g==="memory") go("memory");
      if(g==="speed") startQuiz(null,{count:10,mode:"speed"});
      if(g==="boss") startQuiz(cur.unit,{count:10});
      if(g==="spell") go("spell");
      if(g==="sentence") go("scramble");
      if(g==="listen") startListenChoose();
      if(g==="truefalse") startQuiz(null,{count:10,mode:"tf",skill:"reading"});
      if(g==="vocabquiz") startVocabQuiz();
      if(g==="cloze") startClozeQuiz();
      if(g==="synonyms") startSynonymQuiz();
      if(g==="antonyms") startAntonymQuiz();
      if(g==="prepositions") startTagQuiz("preposition","🔗 حروف الجر");
      if(g==="articles") startTagQuiz("article","🅰️ أدوات التعريف");
      if(g==="conditionals") startConditionalsQuiz();
      if(g==="passive") startPassiveQuiz();
      if(g==="reported") startReportedQuiz();
      if(g==="families") startTagQuiz("word family","🌳 عائلات الكلمات");
      if(g==="oddone") startTagQuiz("odd one out","🎯 الكلمة الشاذة");
      if(g==="translation") startTranslationQuiz();
      if(g==="dictation") startDictation();
      if(g==="wordoftheday") go("word");
      if(g==="maze") startQuiz(null,{count:10,mode:"maze",title:"🌀 المتاهة اللغوية"});
    },
    qSpeak:()=>{ if(quiz&&quiz.items[quiz.idx]) speak(quiz.items[quiz.idx].text); },
    qSpeakWord:()=>{ if(quiz&&quiz.items[quiz.idx]?.listenWord) speak(quiz.items[quiz.idx].listenWord); },
    qSpeakOpt:()=>speak(t.dataset.o),
    qToggleAr:()=>{ if(quiz){ quiz.showAr=!quiz.showAr; renderQ(); } },
    answer:()=>answer(t.dataset.o),
    checkAnswer:()=>answer($("#qInput")?$("#qInput").value:""),
    nextQ:()=>nextQ(),
    quizClose:()=>closeQuiz(),
    againQuiz:()=>{ const unit=quiz?.unit,mode=quiz?.mode,skill=quiz?.skill,textId=quiz?.textId; closeQuiz(); startQuiz(unit,{mode,skill,textId,count:+(config.readingQuestionsCount||10)}); },
    toggleDark:()=>{ setPref({dark:!pref.dark}); render(); },
    fontSize:()=>{ const next=pref.font==="sm"?"md":pref.font==="md"?"lg":"sm"; setPref({font:next}); render(); },
    setGoal:()=>{ setPref({dailyGoal:+t.dataset.goal||30}); toast("تم تحديد الهدف اليومي"); render(); },
    reviewMistakes:()=>startMistakesReview(),
    dailyPractice:()=>startQuiz(null,{count:10,mode:"daily"}),
    vocabQuiz:()=>startVocabQuiz(),
    scrambleGame:()=>go("scramble"),
    trueFalseGame:()=>startQuiz(null,{skill:"reading",count:10,mode:"tf"}),
    openStudyPlan:()=>go("plan"),
    openCertificate:()=>go("certificate"),
    openGlossary:()=>go("glossary"),
    openDictionary:()=>go("dict"),
    openGrammarRef:()=>go("grammar"),
    openRefs:()=>go("refs"),
    openFeatures:()=>go("features"),
    openStudy:()=>go("study"),
    openLeaders:()=>go("leaders"),
    pomoToggle:()=>pomoToggle(),
    pomoReset:()=>pomoReset(),
    pomoSet:()=>{ clearInterval(pomo.timer); pomo.running=false; pomo.secs=(+t.dataset.min||25)*60; pomo.left=pomo.secs; renderScreen(); },
    setWeekGoal:()=>{ setPref({weeklyGoal:+t.dataset.goal||150}); toast("تم تحديد الهدف الأسبوعي"); renderScreen(); },
    toggleContrast:()=>{ setPref({contrast:!pref.contrast}); toast(pref.contrast?"تم تفعيل التباين العالي":"تم إيقاف التباين العالي"); renderScreen(); },
    gSel:()=>{ cur.gUnit=u; renderScreen(); },
    refTab:()=>{ cur.refTab=t.dataset.ref||"verbs"; renderScreen(); },
    practiceGrammar:()=>startQuiz(u,{skill:"grammar",count:10}),
    saveWord:()=>{ const w=t.dataset.word; if(!w) return; if(!me.glossary) me.glossary=[]; if(!me.glossary.includes(w)) me.glossary.push(w); saveLocal(); try{syncStudent();}catch(e){} toast("⭐ تم حفظ الكلمة"); },
    shareProgress:()=>shareProgress(),
    resumeStudy:()=>{ const u=UNITS.find(x=>pct(x.n)<100)||UNITS[0]; go("unit",u.n); },
    wordOfDay:()=>go("word"),
    scrPick:()=>{ if(!scramble) return; const item=scramble.pool.find(x=>x.id===t.dataset.id); if(item && !scramble.picked.some(p=>p.id===item.id)){ scramble.picked.push(item); render(); } },
    scrUndo:()=>{ if(scramble){ scramble.picked.pop(); scramble.done=false; render(); } },
    scrReset:()=>{ if(scramble){ scramble.picked=[]; scramble.done=false; render(); } },
    scrCheck:()=>{ if(scramble){ scramble.done=true; const ok=scramble.picked.map(x=>x.w).join(" ")===scramble.target.join(" "); if(ok){ if(me){ me.xp=(me.xp||0)+5; addDailyXP(5); saveLocal(); syncStudent(); } toast("✅ ممتاز! +5 XP"); } render(); } },
    scrSpeak:()=>{ if(scramble) speak((scramble.target||[]).join(" ")); },
    scrNext:()=>{ startScrambleRound(); render(); },
    mcqOnly:()=>{ const pool=questionsAll.filter(q=>q.type==="mcq"); if(pool.length<3) return toast("لا توجد أسئلة كافية"); startQuiz(null,{count:10,mode:"mcq",pool:shuffle(pool).slice(0,10)}); },
    tfOnly:()=>{ const pool=questionsAll.filter(q=>q.type==="true_false"); if(pool.length<3) return toast("لا توجد أسئلة كافية"); startQuiz(null,{count:10,mode:"tf",pool:shuffle(pool).slice(0,10)}); },
    examMode:()=>startQuiz(null,{count:20,mode:"exam"}),
    listenChoose:()=>startListenChoose(),
    bookmarkQuiz:()=>startBookmarkQuiz(),
    clearMistakes:()=>{ if(!confirm("مسح قائمة الأخطاء؟")) return; me.wrongs=[]; saveLocal(); syncStudent(); render(); toast("تم المسح"); },
    toggleSound:()=>{ const on = !(pref.sound===false); setPref({sound: !on}); render(); toast(!on?"تم إيقاف الصوت":"تم تفعيل الصوت"); },
    openAbout:()=>document.getElementById("aboutModalOverlay")?.classList.add("on"),
    openAchievements:()=>{
      const box=document.getElementById("achievementsModalBody");
      if(box){
        const done=unitsDoneCount();
        const badges=(me?.badges||[]).map(b=>`<span class="tag" style="margin:4px">🏅 ${esc(b)}</span>`).join("") || '<div class="hint">لا توجد شارات بعد.</div>';
        box.innerHTML=`<div class="card" style="margin:0 0 12px"><b>ملخص الإنجاز</b><div style="margin-top:8px">الوحدات المكتملة: <b>${done}/12</b><br>XP: <b>${me?.xp||0}</b><br>الدقة: <b>${accuracy()}%</b></div></div><div class="card" style="margin:0"><b>الشارات</b><div style="margin-top:8px">${badges}</div></div>`;
      }
      document.getElementById("achievementsModalOverlay")?.classList.add("on");
    },
    openNotifications:()=>{
      renderNotifications();
      document.getElementById("notificationsModalOverlay")?.classList.add("on");
      markNotificationsRead();
    },
    openGrammarFs:()=>{
      openGrammarFullscreen();
    },
    logout:async()=>{
      try{ await signOut(auth); }catch(e){}
      localStorage.removeItem("emar_me_v1"); location.reload();
    }
  };
  if(acts[a]) acts[a]();
});

document.addEventListener("click",e=>{
  const pop=$("#wordPop");
  if(pop && pop.classList.contains("show") && !e.target.closest("#wordPop") && !e.target.closest(".w")) closeWord();
});
$("#rdClose")?.addEventListener("click", closeReadingModal);
document.addEventListener("input",e=>{
  if(e.target && e.target.id==="glossSearch"){
    cur.glossQ=e.target.value;
    const pos=e.target.selectionStart;
    render();
    const inp=$("#glossSearch"); if(inp){ inp.focus(); inp.setSelectionRange(pos,pos); }
  }
  if(e.target && e.target.id==="studyNotes"){
    pref.notes=pref.notes||{}; pref.notes[cur.unit||1]=e.target.value; savePref(pref);
  }
  if(e.target && e.target.id==="dictSearch"){
    cur.dictQ=e.target.value;
    const pos=e.target.selectionStart;
    renderScreen();
    const inp=$("#dictSearch"); if(inp){ inp.focus(); inp.setSelectionRange(pos,pos); }
  }
});

/* ======================= تهجئة الكلمة ======================= */
let spell=null;
function pickSpellWord(){
  const pool = vocabAll.filter(v=>/^[A-Za-z]{3,12}$/.test(String(v.word||"")) && v.ar);
  const list = pool.length?pool:vocabAll.filter(v=>v.word&&v.ar);
  return list[Math.floor(Math.random()*list.length)] || {word:"study",ar:"يدرس"};
}
function newSpell(){
  const v=pickSpellWord();
  const word=String(v.word||"").toLowerCase();
  const letters=shuffle(word.split("").map((ch,i)=>({ch,i,id:i+"_"+Math.random().toString(36).slice(2,6)})));
  spell={word,ar:v.ar||"",hint:v.en||(v.syn||[]).slice(0,2).join(" · ")||"",letters,picked:[],done:false,wrong:false};
}
function screenSpell(){
  if(!spell) newSpell();
  const slots=spell.word.split("").map((_,i)=>{
    const p=spell.picked[i];
    return `<button class="spell-slot ${p?"filled":""}" data-act="spellUnpick" data-slot="${i}">${p?esc(p.ch.toUpperCase()):""}</button>`;
  }).join("");
  const bank=spell.letters.map((l,i)=>{
    const used=spell.picked.some(p=>p.id===l.id);
    return `<button class="spell-letter ${used?"used":""}" data-act="spellPick" data-lid="${esc(l.id)}" ${used||spell.done?"disabled":""}>${esc(l.ch)}</button>`;
  }).join("");
  const prog = spell.picked.length + "/" + spell.word.length;
  return `
    <div class="page-head"><button class="back" data-act="games">←</button><h2>تهجئة الكلمة</h2><span class="tag">${prog}</span></div>
    <div class="banner">اضغط على الحروف المبعثرة بالترتيب لتكوين الكلمة الإنكليزية الصحيحة.</div>
    <div class="card" style="margin:0 16px 12px;text-align:center">
      <div class="hint" style="margin:0 0 6px">المعنى بالعربية</div>
      <div style="font-size:28px;font-weight:800;color:var(--teal);margin-bottom:6px">${esc(spell.ar)}</div>
      ${spell.hint?`<div class="hint" style="margin:0">English: ${esc(spell.hint)}</div>`:""}
      <button class="btn ghost sm" style="margin-top:10px" data-act="speakWord" data-w="${esc(spell.word)}">🔊 اسمع الكلمة</button>
    </div>
    <div class="card" style="margin:0 16px 12px">
      <div class="spell-slots" id="spellSlots">${slots}</div>
      <div id="spellMsg" class="hint" style="text-align:center;min-height:22px;margin-top:10px">${spell.done?'<span style="color:var(--green);font-weight:800">✅ أحسنت! الكلمة صحيحة</span>':(spell.wrong?'<span style="color:var(--red);font-weight:700">حاول مرة أخرى</span>':'')}</div>
    </div>
    <div class="spell-bank" id="spellBank">${bank}</div>
    <div style="padding:0 16px 18px;display:flex;gap:8px">
      <button class="btn ghost" style="flex:1" data-act="spellClear">مسح</button>
      <button class="btn primary" style="flex:1" data-act="spellNext">${spell.done?"كلمة التالية ←":"تخطي"}</button>
    </div>`;
}
function bindSpell(){
  // clicks handled by global delegate
}
function spellPick(id){
  if(!spell||spell.done) return;
  const l=spell.letters.find(x=>x.id===id);
  if(!l || spell.picked.some(p=>p.id===id)) return;
  spell.picked.push(l);
  spell.wrong=false;
  const attempt=spell.picked.map(p=>p.ch).join("");
  if(attempt.length===spell.word.length){
    if(attempt===spell.word){
      spell.done=true;
      me.xp=(me.xp||0)+5; saveLocal(); renderHeader();
      try{updateDoc(doc(db,"students",me.id),{xp:me.xp});}catch(e){}
      toast("✅ صحيح! +5 XP");
      speak(spell.word);
    } else {
      spell.wrong=true;
    }
  }
  renderScreen();
}
function spellUnpick(slot){
  if(!spell||spell.done) return;
  if(slot<0 || slot>=spell.picked.length) return;
  spell.picked.splice(slot,1);
  spell.wrong=false;
  renderScreen();
}

/* ======================= نطق ======================= */
const FEMALE_VOICE_RE=/female|woman|hazel|zira|aria|jenny|michelle|sonia|samantha|victoria|karen|moira|tessa|fiona|serena|allison|ava|susan|kate|libby|natasha|emma|olivia|sophie|amelie|google uk english female|google us english/i;
const MALE_VOICE_RE=/\bmale\b|\bman\b|david|mark|george|daniel|alex|fred|tom|james|guy|ryan|brian|arthur|oliver|google uk english male/i;
function ttsRate(){ const r=+(config.ttsRate||0.85); return Math.min(1.4, Math.max(0.5, r||0.85)); }
function ttsGender(){ return String(config.ttsGender||"female").toLowerCase(); }
function ttsVoice(){
  const voices=speechSynthesis?.getVoices?.()||[];
  const want=(config.ttsVoice||"").toLowerCase();
  if(want){
    const exact=voices.find(v=>v.name.toLowerCase()===want);
    if(exact) return exact;
    const partial=voices.find(v=>v.name.toLowerCase().includes(want));
    if(partial) return partial;
  }
  const en=voices.filter(v=>/^en/i.test(v.lang));
  const g=ttsGender();
  const female=en.find(v=>FEMALE_VOICE_RE.test(v.name)&&!MALE_VOICE_RE.test(v.name));
  const male=en.find(v=>MALE_VOICE_RE.test(v.name));
  const gb=en.find(v=>/^en-GB/i.test(v.lang)) || en.find(v=>/^en[-_]/i.test(v.lang));
  if(g==="female" && female) return female;
  if(g==="male" && male) return male;
  return gb || female || male || en[0] || voices[0] || null;
}
function loadVoices(){
  try{ window.speechSynthesis?.getVoices?.(); }catch{}
}
if(window.speechSynthesis){
  try{ speechSynthesis.onvoiceschanged = ()=>{ try{ speechSynthesis.getVoices(); }catch{} }; }catch{}
  loadVoices();
}
let rvLoading=null;
function ensureResponsiveVoice(){
  if(window.responsiveVoice) return Promise.resolve(true);
  if(rvLoading) return rvLoading;
  rvLoading=new Promise(res=>{
    const key=(config.responsiveVoiceKey||"").trim();
    const src="https://code.responsivevoice.org/responsivevoice.js"+(key?("?key="+encodeURIComponent(key)):"");
    const s=document.createElement("script");
    s.src=src; s.async=true;
    s.onload=()=>res(!!window.responsiveVoice);
    s.onerror=()=>res(false);
    document.head.appendChild(s);
    setTimeout(()=>res(!!window.responsiveVoice), 4000);
  });
  return rvLoading;
}
function rvVoiceName(){
  if(config.rvVoice) return config.rvVoice;
  const g=ttsGender();
  const us=String(config.ttsLang||"en-GB").toLowerCase().startsWith("en-us");
  if(g==="male") return us?"US English Male":"UK English Male";
  return us?"US English Female":"UK English Female";
}
function ttsProvider(){ return String(config.ttsProvider||"webspeech").toLowerCase(); }
function speakWithRV(text){
  if(!window.responsiveVoice) return false;
  try{
    responsiveVoice.cancel();
    responsiveVoice.speak(String(text), rvVoiceName(), {rate: ttsRate(), pitch:1});
    return true;
  }catch(e){ return false; }
}
function speak(word){
  if(pref.sound===false) return;
  if(!word){ return; }
  if(config.useResponsiveVoice || ttsProvider()==="responsivevoice" || (ttsProvider()==="auto" && !window.speechSynthesis)){
    ensureResponsiveVoice().then(ok=>{ if(!(ok && speakWithRV(word))) speakWeb(word); });
    return;
  }
  speakWeb(word);
}
function speakWeb(word){
  if(!window.speechSynthesis||!word){ if(!window.responsiveVoice) toast("النطق غير مدعوم على هذا الجهاز"); return; }
  try{ speechSynthesis.cancel(); }catch{}
  const u=new SpeechSynthesisUtterance(String(word));
  const v=ttsVoice(); if(v) u.voice=v;
  u.lang=(v&&v.lang)||config.ttsLang||"en-GB";
  u.rate=ttsRate();
  u.onerror=()=>{};
  try{ speechSynthesis.resume(); }catch{}
  speechSynthesis.speak(u);
}
function speakStop(){ try{ speechSynthesis?.cancel(); }catch(e){} try{ window.responsiveVoice?.cancel?.(); }catch(e){} }
function speakText(text){
  if(pref.sound===false) return;
  if(!text) return;
  if(config.useResponsiveVoice || ttsProvider()==="responsivevoice" || (ttsProvider()==="auto" && !window.speechSynthesis)){
    ensureResponsiveVoice().then(ok=>{ if(!(ok && speakWithRV(text))) speakTextWeb(text); });
    return;
  }
  speakTextWeb(text);
}
function speakTextWeb(text){
  if(!window.speechSynthesis||!text){ if(!window.responsiveVoice) toast("النطق غير مدعوم على هذا الجهاز"); return; }
  try{ speechSynthesis.cancel(); }catch{}
  const parts=String(text).match(/[^.!?\n]+[.!?]?/g)||[String(text)];
  const chunks=[];
  let buf="";
  for(const p of parts){
    const s=p.trim(); if(!s) continue;
    if((buf+" "+s).trim().length > 220){ if(buf) chunks.push(buf.trim()); buf=s; }
    else buf=(buf+" "+s).trim();
  }
  if(buf) chunks.push(buf.trim());
  let i=0;
  const next=()=>{
    if(i>=chunks.length) return;
    const u=new SpeechSynthesisUtterance(chunks[i++]);
    const v=ttsVoice(); if(v) u.voice=v;
    u.lang=(v&&v.lang)||config.ttsLang||"en-GB";
    u.rate=ttsRate();
    u.onend=next; u.onerror=()=>next();
    try{ speechSynthesis.resume(); }catch{}
    speechSynthesis.speak(u);
  };
  next();
}

/* ======================= إشعارات / قواعد fullscreen / تقدم الاستماع ======================= */
function readLS(k, def){ try{ const v=JSON.parse(localStorage.getItem(k)); return v==null?def:v; }catch{ return def; } }
function writeLS(k,v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch{} }
let remoteNotifs=[];
function getNotifications(){
  const base=[
    {id:"welcome", title:"مرحباً بك في Emar Quest", body:"ابدأ من الوحدات ثم افتح نص القراءة واستمع له وأجب عن الأسئلة.", time:""},
    {id:"tip-tts", title:"نصيحة الصوت", body:"إذا لم يعمل الصوت: تأكد أن الصوت مفعّل من الملف الشخصي، ثم امسح كاش الموقع وأعد فتحه.", time:""},
    {id:"tip-translate", title:"ترجمة النصوص", body:"يمكنك الضغط على أي كلمة لترجمتها، أو استخدام زر ترجمة النص/ترجمة تلقائية كاملة داخل نافذة القراءة.", time:""}
  ];
  const items=[...remoteNotifs, ...base];
  if(config.announcement) items.unshift({id:"ann_"+String(config.announcement).slice(0,30), title:"إعلان المعلم", body:String(config.announcement), time:""});
  // de-dup by id
  const seen=new Set();
  return items.filter(n=>{ const id=n.id||n.title; if(seen.has(id)) return false; seen.add(id); return true; });
}
function unreadNotifCount(){
  const read = readLS("emar_notif_read", []);
  return getNotifications().filter(n=>!read.includes(n.id)).length;
}
function updateNotifBadge(){
  const b=document.getElementById("notifBadge"); if(!b) return;
  const n=unreadNotifCount();
  b.style.display = n>0 ? "inline-flex" : "none";
  b.textContent = String(n);
}
function renderNotifications(){
  const box=document.getElementById("notificationsModalBody"); if(!box) return;
  const read = readLS("emar_notif_read", []);
  const items=getNotifications();
  box.innerHTML = items.map(n=>`
    <div class="notif-item ${read.includes(n.id)?"":"unread"}" style="padding:10px 12px;border:1px solid #e2e8f0;border-radius:12px;background:${read.includes(n.id)?"#f8fafc":"#fffbeb"};margin-bottom:9px">
      <div style="font-weight:900;color:#0f172a">${esc(n.title)}</div>
      <div style="font-size:.9rem;color:#334155;margin-top:4px;line-height:1.7">${esc(n.body)}</div>
      ${n.time?`<div style="font-size:.74rem;color:#64748b;margin-top:5px;font-weight:700">${esc(n.time)}</div>`:""}
    </div>`).join("") || '<div class="hint">لا توجد إشعارات.</div>';
  updateNotifBadge();
}
function markNotificationsRead(){
  const ids=getNotifications().map(n=>n.id);
  writeLS("emar_notif_read", ids);
  updateNotifBadge();
  renderNotifications();
}

function openTabModal(title, meta, html){
  const t=document.getElementById('tabModalTitle');
  const m=document.getElementById('tabModalMeta');
  const b=document.getElementById('tabModalBody');
  if(t) t.textContent=title||'النشاط';
  if(m) m.textContent=meta||'';
  if(b) b.innerHTML=html||'';
  document.getElementById('tabModalOverlay')?.classList.add('on');
}
function closeTabModal(){
  try{speakStop();}catch{}
  document.getElementById('tabModalOverlay')?.classList.remove('on');
}
window.closeTabModal=closeTabModal;
function tabModalOpen(){ return document.getElementById('tabModalOverlay')?.classList.contains('on'); }
function renderTabModalContent(){
  if(!tabModalOpen()) return false;
  const t=document.getElementById('tabModalTitle')?.textContent||'';
  if(t.includes('المفردات')){
    openVocabModal(true); return true;
  }
  if(t.includes('الاستماع') || t.includes('الفيديو')){
    openListenModal(true); return true;
  }
  return false;
}
function openVocabModal(rerender){
  const u=UNITS.find(x=>x.n===cur.unit);
  const meta = `الوحدة ${cur.unit} — ${u?u.title:''}`;
  openTabModal('🧩 المفردات', meta, screenVocab());
  // bind reveal click
  const card=document.querySelector('#tabModalBody #flashCard');
  if(card){
    card.onclick=(e)=>{
      const t=e.target;
      if(t && (t.dataset.act==='reveal' || t.closest('[data-act="reveal"]'))){ deck.shown=true; openVocabModal(true); }
    };
  }
}
function openListenModal(rerender){
  const u=UNITS.find(x=>x.n===cur.unit);
  const meta = `الوحدة ${cur.unit} — ${u?u.title:''}`;
  openTabModal('🎧 الاستماع / الفيديو', meta, screenListen());
}

let rdTab = { textId:null, showAr:false, autoAr:"" };
function openReadingTabModal(textId){
  const u=UNITS.find(x=>x.n===cur.unit);
  const texts=getReadingTexts(cur.unit);
  if(!texts.length){
    openTabModal('📖 قراءة النص', `الوحدة ${cur.unit} — ${u?u.title:''}`, `<div class="card muted">لا توجد نصوص مضافة لهذه الوحدة بعد.</div>`);
    return;
  }
  const t = texts.find(x=>x.id===textId) || texts.find(x=>x.id===rdTab.textId) || texts[0];
  rdTab.textId = t.id;
  curText = t;
  const qCount = questionsAll.filter(q=>q.unit===cur.unit && q.skill==="reading" && (!q.textId || q.textId===t.id)).length;
  const text = t.text || "النص غير متوفر بعد.";
  const ar = t.textAr || "الترجمة العربية لهذا النص ستُضاف قريباً.";
  const selector = texts.length>1 ? `
    <div class="card" style="margin:0 0 10px">
      <div style="font-weight:900;margin-bottom:8px">نصوص الوحدة (كتاب البكالوريا)</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${texts.map((x,i)=>`<button class="btn ${x.id===t.id?'primary':'ghost'} sm" data-act="rdTabSelect" data-tid="${esc(x.id)}">${i+1}. ${esc((x.title||'نص').slice(0,28))}</button>`).join("")}
      </div>
    </div>` : '';
  const html = `
    ${selector}
    <div class="banner" style="margin:0 0 10px">💡 اضغط على أي كلمة إنكليزية لتظهر نافذة: نطق الكلمة 🎤 + ترجمتها بالعربية + مرادف إنكليزي قصير.</div>
    <div class="card" style="margin:0 0 10px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <button class="btn primary sm" data-act="rdListen">🔊 استمع للنص كاملاً</button>
        <button class="btn ghost sm" data-act="rdStop">⏹ إيقاف</button>
        <button class="btn ${rdTab.showAr?'primary':'ghost'} sm" data-act="rdTabToggleAr">${rdTab.showAr?'إخفاء الترجمة':'🌐 ترجمة النص للعربية'}</button>
        <button class="btn ghost sm" data-act="rdAutoTranslate">✨ ترجمة تلقائية كاملة</button>
        <span class="hint" style="margin:0">السرعة: ${esc(String(ttsRate()))}x</span>
      </div>
      <div class="listening-progress-wrap" style="margin-top:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:10px 12px">
        <div class="listening-progress-top" style="display:flex;justify-content:space-between;gap:10px;align-items:center;margin-bottom:8px;font-size:.86rem;font-weight:800;color:#334155">
          <span id="listeningStatusText">🎧 جاهز للاستماع</span>
          <span id="listeningPercentText">0%</span>
        </div>
        <div class="listening-progress-track" style="width:100%;height:10px;background:#dbeafe;border-radius:999px;overflow:hidden">
          <div id="listeningProgressFill" class="listening-progress-fill" style="height:100%;width:0%;background:linear-gradient(90deg,#2563eb,#60a5fa);border-radius:999px;transition:width .25s ease"></div>
        </div>
      </div>
    </div>
    <div class="reader-card" id="readerText"><div class="rd-title">${esc(t.title||"")}</div><div class="hint" style="margin:-4px 0 10px">${esc(t.book||"")}${t.titleAr?` — ${esc(t.titleAr)}`:""}</div><p>${esc(text)}</p></div>
    ${rdTab.showAr?`<div class="card" id="readerAr" style="margin-top:10px;border:1px solid #cfe7df;background:#f6fcfa"><div style="font-weight:900;color:var(--teal);margin-bottom:8px">الترجمة العربية</div><div style="line-height:2;font-size:15px;white-space:pre-wrap">${esc(ar)}</div></div>`:""}
    <div class="card" id="readingAutoArBox" style="margin-top:10px;border:1px solid #cfe7df;background:#f6fcfa;display:${rdTab.autoAr?'block':'none'}"><div style="font-weight:900;color:var(--teal);margin-bottom:8px">ترجمة تلقائية كاملة</div><div id="readingAutoAr" style="line-height:2;font-size:15px;white-space:pre-wrap">${esc(rdTab.autoAr||"")}</div></div>
    <div class="card" style="margin-top:10px">
      <div class="hint" style="margin:0 0 10px">أسئلة الاختبار المتاحة لهذا النص: ${qCount} (يعرض للطالب ${+(config.readingQuestionsCount||10)} حسب إعداد المدير)</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn amber" data-act="startTextQuiz" data-tid="${esc(t.id)}">📝 اختبار هذا النص</button>
        <button class="btn primary" data-act="doneReading">✅ أكملت القراءة +10 XP</button>
        <button class="btn ghost" data-act="rdTabClose">إغلاق</button>
      </div>
    </div>`;
  openTabModal('📖 قراءة النص', `الوحدة ${cur.unit} — ${u?u.title:''} — ${t.book||''}`, html);
  bindTap(document.querySelector('#tabModalBody #readerText p'));
}

function openGrammarFullscreen(){
  const u=UNITS.find(x=>x.n===cur.unit);
  const box=document.getElementById("grammarFsBody");
  const title=document.getElementById("grammarFsTitle");
  if(title) title.textContent = "📐 القاعدة — الوحدة " + (u? (u.n + ": " + u.title) :"");
  if(box){
    const gqs = questionsAll.filter(q=>q.unit===cur.unit && q.skill==="grammar").slice(0,30);
    const vocab = vocabAll.filter(v=>v.unit===cur.unit).slice(0,12);
    const grammarText = (u && (u.grammar || u.rule || u.grammarText)) ? (u.grammar || u.rule || u.grammarText) : "";
    const rulesHtml = grammarText ? `<div class="card" style="margin:0 0 12px"><div style="font-weight:900;margin-bottom:8px">شرح القاعدة</div><div style="font-size:1.02rem;line-height:2;white-space:pre-wrap">${esc(String(grammarText))}</div></div>` : "";
    const qHtml = gqs.length ? `<div class="card" style="margin:0 0 12px"><div style="font-weight:900;margin-bottom:8px">مراجعة قواعد (أمثلة/أسئلة)</div>${gqs.map((q,i)=>`<div style="padding:10px 0;border-bottom:1px solid #e2e8f0"><div style="font-weight:800;direction:ltr;text-align:left">${i+1}. ${esc(q.q||"")}</div>${q.options?`<div class="hint" style="direction:ltr;text-align:left;margin-top:4px">Options: ${esc(q.options.join(" | "))}</div>`:""}<div style="margin-top:4px;color:#166534;font-weight:700">✅ ${esc(String(q.options && q.a!=null ? q.options[q.a] : q.a ?? ""))}</div>${q.exp?`<div class="hint" style="margin-top:4px">${esc(q.exp)}</div>`:""}</div>`).join("")}</div>` : `<div class="card" style="margin:0 0 12px"><div class="hint">لا توجد أسئلة قواعد محفوظة لهذه الوحدة حالياً.</div></div>`;
    const vHtml = vocab.length ? `<div class="card" style="margin:0"><div style="font-weight:900;margin-bottom:8px">مفردات مساعدة للوحدة</div><div style="display:flex;flex-wrap:wrap;gap:8px">${vocab.map(v=>`<span class="tag" style="direction:ltr">${esc(v.word||v.en||"")} = ${esc(v.ar||v.meaning||"")}</span>`).join("")}</div></div>` : "";
    box.innerHTML = `
      <div class="banner" style="margin:0 0 12px">📐 راجع القاعدة ثم ابدأ تمرين القواعد لهذه الوحدة.</div>
      <div style="margin:0 0 12px;display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn primary" id="grammarStartQuizBtn">📝 ابدأ تمرين القواعد</button>
        <button class="btn ghost" onclick="closeGrammarFullscreen()">إغلاق</button>
      </div>
      ${rulesHtml}${qHtml}${vHtml}`;
  }
  document.getElementById("grammarFullscreenOverlay")?.classList.add("on");
  setTimeout(()=>{
    const b=document.getElementById("grammarStartQuizBtn");
    if(b) b.onclick=()=>{ closeGrammarFullscreen(); startQuiz(cur.unit,{skill:"grammar",count:6}); };
  },0);
}
function closeGrammarFullscreen(){ document.getElementById("grammarFullscreenOverlay")?.classList.remove("on"); }
window.closeGrammarFullscreen=closeGrammarFullscreen;

// listening progress hook for reading modal
let listenProgress={total:0,done:0,active:false};
const _speakTextOrig = speakText;
speakText = function(text){
  if(pref.sound===false) return;
  if(!text) return;
  // set initial status; detailed progress is updated by speakTextWeb wrapper when used
  try{
    const bar=document.getElementById("listeningProgressFill");
    const pct=document.getElementById("listeningPercentText");
    const st=document.getElementById("listeningStatusText");
    if(bar) bar.style.width="5%";
    if(pct) pct.textContent="0%";
    if(st) st.textContent="🔊 جارٍ الاستماع...";
  }catch{}
  // if ResponsiveVoice will be used, mark active and finish on end via polling fallback
  const useRV = ((config.ttsProvider||"webspeech") === "responsivevoice") || ((config.ttsProvider||"webspeech") === "auto" && !window.speechSynthesis);
  if(useRV){
    ensureResponsiveVoice().then(ok=>{
      if(ok && window.responsiveVoice){
        const bar=document.getElementById("listeningProgressFill");
        const pct=document.getElementById("listeningPercentText");
        const st=document.getElementById("listeningStatusText");
        try{ window.responsiveVoice.cancel(); }catch{}
        const rate=ttsRate();
        window.responsiveVoice.speak(String(text), "UK English Female", {
          rate, pitch:1,
          onstart:()=>{ if(bar) bar.style.width="10%"; if(st) st.textContent="🔊 جارٍ الاستماع..."; },
          onend:()=>{ if(bar) bar.style.width="100%"; if(pct) pct.textContent="100%"; if(st) st.textContent="✅ اكتمل الاستماع للنص"; }
        });
        return;
      }
      return speakTextWeb(text);
    });
    return;
  }
  return _speakTextOrig(text);
};
const _speakStopOrig = speakStop;
speakStop = function(){
  listenProgress.active=false;
  const st=document.getElementById("listeningStatusText");
  if(st) st.textContent="⏹️ تم إيقاف الاستماع";
  return _speakStopOrig();
};

// patch speakTextWeb to update progress (wrap by monkey-patching after definition)
(function(){
  const orig = speakTextWeb;
  speakTextWeb = function(text){
    if(pref.sound===false) return;
    if(!window.speechSynthesis||!text){ if(!window.responsiveVoice) toast("النطق غير مدعوم على هذا الجهاز"); return; }
    try{ speechSynthesis.cancel(); }catch{}
    const parts=String(text).match(/[^.!?\n]+[.!?]?/g)||[String(text)];
    const chunks=[]; let buf="";
    for(const p of parts){ const s=p.trim(); if(!s) continue; if((buf+" "+s).trim().length>220){ if(buf) chunks.push(buf.trim()); buf=s; } else buf=(buf+" "+s).trim(); }
    if(buf) chunks.push(buf.trim());
    listenProgress={total:chunks.length,done:0,active:true};
    const bar=document.getElementById("listeningProgressFill");
    const pct=document.getElementById("listeningPercentText");
    const st=document.getElementById("listeningStatusText");
    if(bar) bar.style.width="0%"; if(pct) pct.textContent="0%"; if(st) st.textContent="🔊 جارٍ الاستماع...";
    let i=0;
    const next=()=>{
      if(i>=chunks.length){
        listenProgress.active=false; listenProgress.done=listenProgress.total;
        if(bar) bar.style.width="100%"; if(pct) pct.textContent="100%"; if(st) st.textContent="✅ اكتمل الاستماع للنص";
        return;
      }
      const u=new SpeechSynthesisUtterance(chunks[i++]);
      const v=ttsVoice(); if(v) u.voice=v;
      u.lang=(v&&v.lang)||config.ttsLang||"en-GB";
      u.rate=ttsRate();
      u.onend=()=>{ listenProgress.done=i; const p=Math.round((i/Math.max(1,listenProgress.total))*100); if(bar) bar.style.width=p+"%"; if(pct) pct.textContent=p+"%"; next(); };
      u.onerror=()=>{ listenProgress.done=i; next(); };
      try{ speechSynthesis.resume(); }catch{}
      speechSynthesis.speak(u);
    };
    next();
  };
})();

updateNotifBadge();
init();
