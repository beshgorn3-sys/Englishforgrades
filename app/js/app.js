import {
  auth, db, doc, getDoc, getDocs, setDoc, updateDoc, collection, orderBy, limit,
  serverTimestamp, studentSignIn, signOut, getConfig
} from "./firebase.js";
import { UNITS, READINGS, VOCAB_SEED, QUESTIONS_SEED, GAMES, DEFAULT_CONFIG } from "./data.js";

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

/* ======================= state ======================= */
let config={...DEFAULT_CONFIG};
let vocabAll=[], questionsAll=[], ads=[], me=null, offline=false;
let cur={screen:"home",unit:1};
let quiz=null, mem=null;
let authPromise=null, booted=false, loggingIn=false;

/* ======================= بدء ======================= */
async function init(){
  // Anonymous auth may be disabled in some Firebase projects; content still loads if rules allow reads.
  authPromise=studentSignIn().catch(()=>null);

  const [cfg]=await Promise.all([
    withTimeout(getConfig(DEFAULT_CONFIG),3000,{...DEFAULT_CONFIG}),
    withTimeout(loadContent(),3000,null),
    withTimeout(loadAds(),2200,null)
  ]);
  config=cfg;
  if(!vocabAll.length) vocabAll=VOCAB_SEED;
  if(!questionsAll.length) questionsAll=QUESTIONS_SEED;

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
  cur={screen:s,unit:arg||cur.unit};
  $$("#tabbar .tab").forEach(t=>t.classList.toggle("active",t.dataset.tab===s));
  renderHeader();
  renderScreen();
  window.scrollTo({top:0,behavior:"instant"});
}
function renderHeader(){
  const titles={home:"رحلتك في الإنجليزية",unit:"الوحدة "+cur.unit,games:"الألعاب",leaders:"لوحة المتصدرين",profile:"ملفي",reading:"القراءة",vocab:"المفردات",listen:"الاستماع",memory:"لعبة الذاكرة"};
  $("#hello").textContent="مرحباً "+me.name.split(" ")[0]+" 👋";
  $("#topTitle").textContent=titles[cur.screen]||"Emar Quest";
}
function renderScreen(){
  const f={
    home:screenHome,unit:screenUnit,reading:screenReading,vocab:screenVocab,
    listen:screenListen,games:screenGames,leaders:screenLeaders,profile:screenProfile,
    memory:screenMemory
  }[cur.screen];
  const out=f?f():"";
  if(out && typeof out.then==="function"){
    $("#screen").innerHTML='<div class="empty">جارٍ التحميل…</div>';
    out.then(html=>{ if(cur.screen==="leaders") $("#screen").innerHTML=html; });
  } else $("#screen").innerHTML=out||"";
  if(cur.screen==="reading") bindReading();
  if(cur.screen==="memory") bindMemory();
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
    {k:"vocab",ico:"📖",t:"المفردات",d:"بطاقات + نطق + ترجمة",act:"openVocab",done:q.vocab},
    {k:"reading",ico:"📄",t:"القراءة التفاعلية",d:"اضغط أي كلمة لترجمتها",act:"openReading",done:q.reading},
    {k:"listen",ico:"🎬",t:"الاستماع",d:"فيديو مرتبط بالموضوع",act:"openListen",done:q.listen},
    {k:"grammar",ico:"🧩",t:"القواعد",d:"تدريبات وسؤال سريع",act:"openGrammar",done:q.grammar},
    {k:"quiz",ico:"🏆",t:"تحدي الوحدة",d:"Boss Fight — 10 أسئلة",act:"startQuiz",done:q.quiz}
  ];
  return `
    <div class="page-head"><button class="back" data-act="home">←</button><h2>${u.n}. ${esc(u.title)}</h2><span class="tag">${esc(u.module)}</span></div>
    <div class="ring" style="--p:${p}%"><span>${p}%</span></div>
    <div class="hint" style="text-align:center;margin:0 0 8px">أكمل البطاقات لفتح النجوم والانتقال للوحدة التالية</div>
    <div class="activity-list">
      ${acts.map((a,i)=>`<button class="act" data-act="${a.act}" data-u="${u.n}">
        <div class="ico">${a.ico}</div><div style="flex:1"><b>${a.t}</b><small>${a.d}</small></div>
        <div class="check">${a.done?"✅":""}</div></button>`).join("")}
    </div>`;
}

/* ======================= قراءة ======================= */
function screenReading(){
  const u=UNITS.find(x=>x.n===cur.unit);
  const text=READINGS[cur.unit]||"النص غير متوفر بعد.";
  return `
    <div class="page-head"><button class="back" data-act="openUnit" data-u="${cur.unit}">←</button><h2>${esc(u.title)}</h2></div>
    <div class="banner">💡 اضغط على أي كلمة لتظهر ترجمتها العربية ونطقها ومرادفها.</div>
    <div class="reader"><div class="reader-card" id="readerText"><div class="rd-title">${esc(u.title)}</div><p>${esc(text)}</p></div></div>
    <div style="padding:0 16px 18px"><button class="btn primary block" data-act="doneReading" data-u="${cur.unit}">✅ أكملت القراءة +10 XP</button></div>`;
}

const WORD_RE=/[A-Za-z][A-Za-z'’-]*/g;
function bindReading(){
  const p=$("#readerText p");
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
function openWord(el,cb){
  wordEl=el; wordCb=cb;
  $$(".w.active").forEach(x=>x.classList.remove("active"));
  el.classList.add("active");
  const key=norm(el.dataset.w).replace(/s$/,"");
  let entry=vocabAll.find(v=>norm(v.word)===norm(el.dataset.w))
         || vocabAll.find(v=>norm(v.word)===key);
  const pop=$("#wordPop");
  $("#pwName").textContent=el.dataset.w;
  $("#pwIpa").textContent=entry?entry.ipa||"":"";
  $("#pwAr").textContent=entry?entry.ar:"هذه الكلمة ستُضاف للقاموس قريباً.";
  $("#pwSyn").innerHTML=entry&&entry.syn&&entry.syn.length?"<b>Synonyms:</b> "+entry.syn.map(s=>esc(s)).join(" · "):"";
  $("#pwEx").textContent=entry&&entry.ex?entry.ex:"";
  $("#pwSpeak").onclick=()=>speak(entry?entry.word:el.dataset.w);
  const saved=(me.glossary||[]).includes(entry?entry.word:el.dataset.w);
  $("#pwSave").textContent=saved?"✓ في مفرداتي":"أضف لمفرداتي";
  $("#pwSave").className="btn sm "+(saved?"ghost":"primary");
  $("#pwSave").onclick=()=>{
    if(!entry) return toast("الكلمة غير موجودة في القاموس بعد");
    me.glossary=me.glossary||[];
    const i=me.glossary.indexOf(entry.word);
    if(i<0) me.glossary.push(entry.word); else me.glossary.splice(i,1);
    saveLocal();
    try{ updateDoc(doc(db,"students",me.id),{glossary:me.glossary}); }catch(e){}
    openWord(el,cb);
  };
  const r=el.getBoundingClientRect();
  pop.classList.add("show");
  if(!window.matchMedia("(max-width:640px)").matches){
    const pw=pop.offsetWidth,ph=pop.offsetHeight;
    let left=Math.min(Math.max(10,r.left),window.innerWidth-pw-10);
    let top=r.bottom+8; if(top+ph>window.innerHeight-8) top=Math.max(8,r.top-ph-8);
    pop.style.left=left+"px"; pop.style.top=top+"px";
  }
  if(wordCb) wordCb(entry);
}
function closeWord(){ $("#wordPop").classList.remove("show"); $$(".w.active").forEach(x=>x.classList.remove("active")); wordEl=null; }
$("#pwClose").onclick=()=>{ closeWord(); if(cur.screen==="reading") complete(cur.unit,"reading",100); };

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
      ${GAMES.map(g=>{
        const on=active[g.id]!==false;
        return `<button class="act" data-act="playGame" data-g="${g.id}" ${on?"":"disabled style=opacity:.5"}>
          <div class="ico">${{cards:"🃏",memory:"🧠",speed:"⚡",boss:"👑"}[g.id]}</div>
          <div style="flex:1"><b>${esc(g.name)}</b><small>${esc(g.desc)}</small></div><div>→</div></button>`;
      }).join("")}
    </div>`;
}

/* ======================= الذاكرة ======================= */
function screenMemory(){
  const src=vocabAll.slice(0,18);
  const pairs=shuffle(src).slice(0,6);
  mem={cards:shuffle([...pairs.map(v=>({id:v.word,txt:v.word,type:"w"})),...pairs.map(v=>({id:v.word,txt:v.ar,type:"a"}))]),open:[],matched:new Set(),moves:0};
  return `
    <div class="page-head"><button class="back" data-act="games">←</button><h2>لعبة الذاكرة</h2><span class="tag" id="memMoves">0 محاولة</span></div>
    <div class="banner">طابق الكلمة الإنجليزية مع ترجمتها العربية.</div>
    <div class="memory-grid" id="memGrid">
      ${mem.cards.map((c,i)=>`<button class="mem" data-i="${i}">${esc(c.txt)}</button>`).join("")}
    </div>`;
}
function bindMemory(){
  $("#memGrid").onclick=e=>{
    const b=e.target.closest(".mem"); if(!b) return;
    const i=+b.dataset.i, c=mem.cards[i];
    if(b.classList.contains("open")||b.classList.contains("matched")) return;
    if(mem.open.length===2) return;
    b.classList.add("open"); mem.open.push(i);
    if(mem.open.length===2){
      mem.moves++;
      $("#memMoves").textContent=mem.moves+" محاولة";
      const [a,z]=mem.open.map(x=>mem.cards[x]);
      if(a.id===z.id && a.type!==z.type){
        setTimeout(()=>{
          mem.open.forEach(x=>{ const el=$(`.mem[data-i="${x}"]`); el.classList.remove("open"); el.classList.add("matched"); });
          mem.matched.add(a.id); mem.open=[];
          if(mem.matched.size===6){ toast("🎉 أحسنت! +20 XP"); me.xp+=20; saveLocal(); updateXP(); try{updateDoc(doc(db,"students",me.id),{xp:me.xp});}catch(e){} }
        },500);
      } else {
        setTimeout(()=>{ mem.open.forEach(x=>$(`.mem[data-i="${x}"]`).classList.remove("open")); mem.open=[]; },800);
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
function screenProfile(){
  const bs=badges();
  return `
    <div class="card" style="text-align:center">
      <div style="width:64px;height:64px;border-radius:50%;background:var(--teal-l);display:grid;place-items:center;font-size:26px;margin:0 auto 8px">👤</div>
      <h3 style="margin:0;font-size:17px">${esc(me.name)}</h3>
      <div class="hint">${esc(me.classCode||"")}</div>
      <div class="hero-stats" style="justify-content:center;margin:14px 0 0">
        <div class="hstat"><b>${me.xp}</b><span>XP</span></div>
        <div class="hstat"><b>${completedCount()}</b><span>وحدات</span></div>
        <div class="hstat"><b>🔥${me.streak||1}</b><span>سلسلة</span></div>
      </div>
    </div>
    <div class="card"><h3>شاراتي</h3><div class="badge-grid">
      ${bs.map(b=>`<div class="badge ${b.got?"got":""}"><span class="ico">${b.ico}</span>${b.name}</div>`).join("")}
    </div></div>
    <div class="card"><h3>مفرداتي (${(me.glossary||[]).length})</h3>
      ${(me.glossary||[]).length?`<div>${me.glossary.map(w=>{
        const v=vocabAll.find(x=>x.word===w);
        return `<div class="kv"><span style="direction:ltr;font-weight:700">${esc(w)}</span><b>${esc(v?v.ar:"—")}</b></div>`;
      }).join("")}</div>`:'<div class="hint">اضغط أي كلمة أثناء القراءة وأضفها إلى قاموسك.</div>'}
    </div>
    <button class="btn ghost block" data-act="logout">تسجيل الخروج</button>`;
}

/* ======================= الاختبارات ======================= */
function startQuiz(unit,opts={}){
  let pool=questionsAll.filter(q=>!unit||q.unit===unit);
  if(opts.skill) pool=pool.filter(q=>q.skill===opts.skill);
  if(pool.length<3) pool=questionsAll.filter(q=>!unit||q.unit===unit);
  if(!pool.length){ toast("لا توجد أسئلة كافية بعد"); return; }
  quiz={
    items:shuffle(pool).slice(0,opts.count||10), idx:0, score:0, correct:0,
    unit:unit||null, mode:opts.mode||"normal", answered:false,
    seconds:opts.mode==="speed"?180:0, timer:null
  };
  $("#quiz").classList.add("on");
  $("#qTitle").textContent=opts.mode==="speed"?"⚡ التحدي السريع":opts.skill?"تدريب القواعد":"🏆 تحدي الوحدة";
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
function renderQ(){
  const q=quiz.items[quiz.idx];
  quiz.answered=false;
  $("#qCount").textContent=`السؤال ${quiz.idx+1} من ${quiz.items.length} · ${q.difficulty||"medium"}`;
  const isChoice=q.type==="mcq"||q.type==="true_false";
  $("#qBody").innerHTML=`
    <div class="card"><div class="qtext">${esc(q.text)}</div>
      ${isChoice?`<div>${(q.options||[]).map((o,i)=>`<button class="opt" data-act="answer" data-o="${esc(o)}">
          <span class="k">${i+1}</span>${esc(o)}</button>`).join("")}</div>`
        :`<input class="input" id="qInput" placeholder="اكتب إجابتك…" ${q.type==="essay"?'style="height:110px"':""}>`}
    </div>`;
  $("#qFoot").innerHTML=isChoice
    ? `<button class="btn ghost" data-act="quizClose">إلغاء</button>`
    : `<button class="btn ghost" data-act="quizClose">إلغاء</button><button class="btn primary" data-act="checkAnswer">تحقق ←</button>`;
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
  $$("#qBody .opt").forEach(b=>{
    if(norm(b.dataset.o)===norm(q.answer)) b.classList.add("correct");
    else if(norm(b.dataset.o)===norm(val)) b.classList.add("wrong");
  });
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
  me.xp+=gain; saveLocal();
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
    openUnit:()=>go("unit",u),
    openReading:()=>go("reading",u),
    openVocab:()=>{ deck={list:[],i:0,shown:false}; go("vocab",u); },
    openListen:()=>go("listen",u),
    openGrammar:()=>startQuiz(u,{skill:"grammar",count:6}),
    startQuiz:()=>startQuiz(u,{count:10}),
    doneReading:async()=>{ await complete(u,"reading",100); go("unit",u); },
    doneListen:async()=>{ await complete(u,"listen",100); go("unit",u); },
    doneVocab:async()=>{ await complete(u,"vocab",100); go("unit",u); },
    reveal:()=>{ deck.shown=true; renderScreen(); },
    cardPrev:()=>{ deck.i=(deck.i-1+deck.list.length)%deck.list.length; deck.shown=false; renderScreen(); },
    cardNext:()=>{ deck.i=(deck.i+1)%deck.list.length; deck.shown=false; renderScreen(); },
    speakWord:()=>speak(t.dataset.w),
    playGame:()=>{
      const g=t.dataset.g;
      if(g==="cards"){ deck={list:[],i:0,shown:false}; go("vocab",cur.unit||1); }
      if(g==="memory") go("memory");
      if(g==="speed") startQuiz(null,{count:10,mode:"speed"});
      if(g==="boss") startQuiz(cur.unit,{count:10});
    },
    answer:()=>answer(t.dataset.o),
    checkAnswer:()=>answer($("#qInput")?$("#qInput").value:""),
    nextQ:()=>nextQ(),
    quizClose:()=>closeQuiz(),
    againQuiz:()=>{ const unit=quiz.unit,mode=quiz.mode; closeQuiz(); startQuiz(unit,{mode,count:10}); },
    logout:async()=>{
      try{ await signOut(auth); }catch(e){}
      localStorage.removeItem("emar_me_v1"); location.reload();
    }
  };
  if(acts[a]) acts[a]();
});

document.addEventListener("click",e=>{
  if(!e.target.closest("#wordPop") && !e.target.closest(".w") && wordEl) closeWord();
});

/* نطق */
function speak(word){
  if(!window.speechSynthesis||!word) return;
  speechSynthesis.cancel();
  const u=new SpeechSynthesisUtterance(word);
  u.lang="en-GB"; u.rate=.82;
  speechSynthesis.speak(u);
}

init();
