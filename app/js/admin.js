import {
  auth, db, doc, getDoc, getDocs, setDoc, deleteDoc, updateDoc,
  collection, writeBatch, onAuthStateChanged, signOut,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, firebaseConfig
} from "./firebase.js";
import {
  UNITS, VOCAB_SEED, QUESTIONS_SEED, GAMES, DEFAULT_CONFIG
} from "./data.js";
import { VOCAB_EXTRA, QUESTIONS_EXTRA, PRO_GAMES, FEATURES } from "./data_pro.js";

const GAMES_ALL=[...GAMES,...PRO_GAMES];
const VOCAB_ALL=[...VOCAB_SEED,...VOCAB_EXTRA];
const QUESTIONS_ALL=[...QUESTIONS_SEED,...QUESTIONS_EXTRA];

/* ======================= أدوات ======================= */
const $ = s=>document.querySelector(s), $$ = s=>[...document.querySelectorAll(s)];
const esc = s=>String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const uid = p=>p+Math.random().toString(36).slice(2,9);
const fmt = d=>{ try{ return new Date(d).toLocaleDateString("ar-SY",{year:"numeric",month:"short",day:"numeric"}); }catch(e){ return "—"; } };
const unitName = n=>{ const u=UNITS.find(x=>x.n==n); return u?u.title:"—"; };
const QTYPES={mcq:"اختيار من متعدد",true_false:"صح / خطأ",fill_blank:"إكمال فراغ",short_answer:"إجابة قصيرة",essay:"مقالي",matching:"مطابقة"};
const SKILLS={reading:"قراءة",vocab:"مفردات",grammar:"قواعد",listening:"استماع",writing:"كتابة",speaking:"محادثة"};
const DIFFS={easy:"سهل",medium:"متوسط",hard:"صعب"};

function toast(msg){ const t=$("#toast"); t.textContent=msg; t.classList.add("show"); clearTimeout(t._h); t._h=setTimeout(()=>t.classList.remove("show"),2400); }
function openModal({title,body,footer,wide}){
  const r=$("#modalRoot");
  r.innerHTML=`<div class="scrim"></div><div class="modal ${wide?"wide":""}" role="dialog">
    <header><h3>${esc(title)}</h3><button class="x" data-close>✕</button></header>
    <div class="mbody">${body}</div>${footer?`<footer>${footer}</footer>`:""}</div>`;
  r.classList.add("open");
  r.querySelector(".scrim").onclick=closeModal;
  r.querySelectorAll("[data-close]").forEach(b=>b.onclick=closeModal);
  return r;
}
function closeModal(){ $("#modalRoot").classList.remove("open"); $("#modalRoot").innerHTML=""; }
function confirmBox(title,msg,yes){
  openModal({title,body:`<p style="margin:0;font-size:13.5px;line-height:1.8;color:#44586a">${msg}</p>`,
    footer:`<button class="btn danger" id="yes">تأكيد الحذف</button><button class="btn ghost" data-close>إلغاء</button>`});
  $("#yes").onclick=()=>{ closeModal(); yes(); };
}
function download(name,text,type){
  const b=new Blob([text],{type:type||"text/plain;charset=utf-8"});
  const a=document.createElement("a"); a.href=URL.createObjectURL(b); a.download=name;
  document.body.appendChild(a); a.click(); a.remove();
}

/* ======================= الحالة ======================= */
let state={settings:{...DEFAULT_CONFIG},ads:[],students:[],questions:[],vocab:[],games:{},units:[]};
let view="overview", adminUid=null;
const TITLES={
  overview:["نظرة عامة","ملخص أداء التطبيق والطلاب"],
  control:["التحكم بالتطبيق","فتح/إغلاق التطبيق، رمز الدخول والإعلان العام"],
  ads:["الإعلانات","إدارة إعلانات التطبيق وأماكن ظهورها"],
  videos:["الفيديوهات","ربط فيديو يوتيوب بكل وحدة"],
  students:["الطلاب","بيانات الطلاب، متابعتهم وتصديرها"],
  questions:["بنك الأسئلة","تغذّي كل الألعاب والاختبارات"],
  vocab:["المفردات","قاموس الكلمات لكل وحدة"],
  games:["الألعاب والأنشطة","تفعيل أو تعطيل كل لعبة"],
  settings:["الإعدادات","تهيئة المحتوى والنسخ الاحتياطي"]
};

/* ======================= الدخول والصلاحية ======================= */
onAuthStateChanged(auth, async user=>{
  if(!user){ showLogin(); return; }
  adminUid=user.uid;
  try{
    const a=await getDoc(doc(db,"admins",user.uid));
    if(!a.exists()||!a.data().isAdmin){
      showLogin("هذا الحساب ليس مديراً. أضف مستنداً في admins/"+user.uid+" بقيمة {isAdmin: true} من Firebase Console.");
      return;
    }
    await loadAll();
    showApp();
  }catch(e){
    showLogin("تعذّر الاتصال بـ Firestore: "+e.message+". تأكد من تفعيل قاعدة البيانات.");
  }
});

function showLogin(err){
  $("#app").classList.remove("on"); $("#login").style.display="";
  if(err) $("#loginErr").textContent=err;
}
function showApp(){
  $("#login").style.display="none"; $("#app").classList.add("on"); setView("overview");
}
function authErr(e){
  const c=String(e.code||"")+" "+String(e.message||"");
  if(c.includes("configuration-not-found")||c.includes("operation-not-allowed"))
    return "خدمة الدخول غير مفعّلة في Firebase. فعّل Email/Password من Authentication ← Sign-in method.";
  if(c.includes("invalid-credential")||c.includes("wrong-password")||c.includes("user-not-found"))
    return "البريد أو كلمة المرور غير صحيحة.";
  if(c.includes("email-already-in-use")) return "هذا البريد مستخدم — استخدم «دخول المدير».";
  if(c.includes("weak-password")) return "كلمة المرور يجب أن تكون 6 أحرف على الأقل.";
  if(c.includes("invalid-email")) return "صيغة البريد غير صحيحة.";
  return "فشل الدخول: "+e.message;
}
$("#adLogin").onclick=async()=>{
  try{ await signInWithEmailAndPassword(auth,$("#adEmail").value.trim(),$("#adPass").value); }
  catch(e){ $("#loginErr").textContent=authErr(e); }
};
$("#adSignup").onclick=async()=>{
  try{ await createUserWithEmailAndPassword(auth,$("#adEmail").value.trim(),$("#adPass").value); }
  catch(e){ $("#loginErr").textContent=authErr(e); }
};
$("#logoutBtn").onclick=async()=>{ await signOut(auth); };

/* ======================= قراءة البيانات ======================= */
async function loadAll(){
  const get=async(col)=>{ try{ const s=await getDocs(collection(db,col)); return s.docs.map(d=>({...d.data(),id:d.id})); }catch(e){ return []; } };
  const results=await Promise.all([get("ads"),get("students"),get("questions"),get("vocab"),get("config")]);
  state.ads=results[0]; state.students=results[1]; state.questions=results[2]; state.vocab=results[3];
  const cfg=results[4].find(x=>x.id==="app");
  state.settings={...DEFAULT_CONFIG,...(cfg||{})};
  const gm=results[4].find(x=>x.id==="games");
  state.games=gm?{...gm}:Object.fromEntries(GAMES_ALL.map(g=>[g.id,true]));
  const nf=results[4].find(x=>x.id==="notifications");
  state.notifs=(nf&&Array.isArray(nf.items))?nf.items:[];
  state.units=UNITS;
}

/* ======================= كتابة ======================= */
async function put(col,id,obj){ try{ await setDoc(doc(db,col,id),obj,{merge:false}); }catch(e){ toast("خطأ حفظ: "+e.message); } }
async function remove(col,id){ try{ await deleteDoc(doc(db,col,id)); }catch(e){ toast("خطأ حذف: "+e.message); } }
async function patchCfg(obj){
  state.settings={...state.settings,...obj};
  try{ await setDoc(doc(db,"config","app"),state.settings,{merge:true}); }catch(e){ toast("خطأ حفظ: "+e.message); }
}

/* ======================= تنقل ======================= */
$("#nav").addEventListener("click",e=>{ const b=e.target.closest("[data-view]"); if(b) setView(b.dataset.view); });
function setView(v){
  view=v;
  $$("#nav .nav-item").forEach(b=>b.classList.toggle("active",b.dataset.view===v));
  $("#pageTitle").textContent=TITLES[v][0]; $("#pageSub").textContent=TITLES[v][1]; render();
}
function render(){
  const f={overview:viewOverview,control:viewControl,ads:viewAds,videos:viewVideos,students:viewStudents,questions:viewQuestions,vocab:viewVocab,games:viewGames,settings:viewSettings}[view];
  $("#view").innerHTML=f();
  const st=$("#appStatus"), open=state.settings.appOpen!==false;
  st.className="status-pill "+(open?"":"off");
  st.innerHTML=`<span class="dot"></span> ${open?"التطبيق مفتوح":"التطبيق مغلق"}`;
  bindView();
}

/* ======================= الصفحات ======================= */
function viewOverview(){
  const st=state.students, avg=st.length?Math.round(st.reduce((a,s)=>a+(s.progress?Object.values(s.progress).reduce((x,y)=>x+(typeof y==="number"?y:0),0)/5:0),0)/st.length):0;
  const classes=[...new Set(st.map(s=>s.classCode||s.cls||"—"))];
  const byQ=UNITS.map(u=>({t:u.title,c:state.questions.filter(q=>q.unit==u.n).length})).filter(x=>x.c).sort((a,b)=>b.c-a.c).slice(0,7);
  const max=Math.max(1,...byQ.map(x=>x.c));
  const recent=[...st].sort((a,b)=>new Date(b.lastActive||0)-new Date(a.lastActive||0)).slice(0,5);
  return `
    <div class="banner ${state.settings.appOpen!==false?"":"amber"}">
      ${state.settings.appOpen!==false?"✅ التطبيق مفتوح للطلاب.":"⛔ التطبيق مغلق — الطلاب يرون رسالة الصيانة."}
      ${state.settings._offline?"":" "}
    </div>
    <div class="grid cards-4" style="margin-bottom:16px">
      ${statCard("🎓","الطلاب",st.length,st.filter(s=>s.status!=="blocked").length+" نشِط")}
      ${statCard("📈","متوسط التقدم",avg+"%","من وحدات الكتاب")}
      ${statCard("❓","أسئلة البنك",state.questions.length,new Set(state.questions.map(q=>q.unit)).size+" وحدة")}
      ${statCard("📖","المفردات",state.vocab.length,"جاهزة للضغط داخل النص")}
    </div>
    <div class="grid cards-2" style="margin-bottom:16px">
      <div class="card"><div class="pad"><h3>الصفوف المسجّلة</h3>
        ${classes.map(c=>`<div class="kv"><span>${esc(c)}</span><b>${st.filter(s=>(s.classCode||s.cls||"—")===c).length} طلاب</b></div>`).join("")||'<div class="empty">لا طلاب بعد</div>'}
      </div></div>
      <div class="card"><div class="pad"><h3>الأسئلة حسب الوحدة</h3>
        ${byQ.map(x=>`<div class="chart-row"><span class="muted">${esc(x.t)}</span><div class="bar amber"><i style="width:${Math.round(x.c/max*100)}%"></i></div><b style="text-align:left">${x.c}</b></div>`).join("")||'<div class="empty">لا أسئلة بعد</div>'}
      </div></div>
    </div>
    <div class="card"><div class="pad" style="display:flex;gap:10px;align-items:center"><h3 style="margin:0">آخر الطلاب نشاطاً</h3><span class="grow"></span><button class="btn ghost sm" data-go="students">عرض الكل</button></div>
      <div class="table-wrap" style="border:0;border-radius:0"><table>
        <thead><tr><th>الطالب</th><th>الصف</th><th>XP</th><th>الحالة</th><th>آخر دخول</th></tr></thead>
        <tbody>${recent.map(s=>`<tr><td><b>${esc(s.name)}</b></td><td class="muted">${esc(s.classCode||s.cls||"—")}</td><td>${s.xp||0}</td><td>${tagStatus(s)}</td><td class="tiny muted">${fmt(s.lastActive)}</td></tr>`).join("")||'<tr><td colspan="5"><div class="empty">لا بيانات</div></td></tr>'}</tbody>
      </table></div>
    </div>`;
}
function statCard(icon,lbl,val,sub){ return `<div class="card"><div class="pad stat">
  <div class="top"><span class="lbl">${lbl}</span><span class="icon">${icon}</span></div>
  <span class="val">${val}</span><span class="sub">${sub}</span></div></div>`; }
function tagStatus(s){ return s.status==="blocked"?'<span class="tag red">محظور</span>':'<span class="tag green">نشِط</span>'; }

function viewControl(){
  const s=state.settings;
  return `
    <div class="banner blue">تُحفظ التغييرات مباشرة في Firestore وتظهر للطلاب فوراً.</div>
    <div class="grid cards-2">
      <div class="card"><div class="pad"><h3>حالة التطبيق</h3>
        ${swRow("sw_appOpen","فتح التطبيق للطلاب","عند الإغلاق تظهر رسالة الصيانة.",s.appOpen!==false)}
        ${swRow("sw_registrationOpen","تسجيل طلاب جدد","السماح بالانضمام بكود الصف.",s.registrationOpen!==false)}
        ${swRow("sw_adsEnabled","عرض الإعلانات","مفتاح عام لكل الإعلانات.",s.adsEnabled!==false)}
      </div></div>
      <div class="card"><div class="pad"><h3>رمز الدخول إلى التطبيق</h3>
        <p class="tiny muted" style="margin-top:-4px">يستخدمه الطلاب عند فتح التطبيق.</p>
        <div class="code-box" style="margin:12px 0">
          <input class="input" id="codeVal" value="${esc(s.accessCode)}" style="direction:ltr">
          <button class="btn ghost" id="regenCode">🎲</button><button class="btn ghost" id="copyCode">📋</button>
        </div>
        <button class="btn primary" id="saveCode">حفظ الرمز</button>
      </div></div>
    </div>
    <div class="grid cards-2" style="margin-top:14px">
      <div class="card"><div class="pad"><h3>الإعلان العام</h3>
        <textarea class="input" id="announce" rows="3">${esc(s.announcement||"")}</textarea>
        <button class="btn primary sm" style="margin-top:9px" id="saveAnnounce">حفظ</button>
      </div></div>
      <div class="card"><div class="pad"><h3>رسالة الصيانة</h3>
        <textarea class="input" id="maintMsg" rows="3">${esc(s.maintenanceMsg||"")}</textarea>
        <button class="btn primary sm" style="margin-top:9px" id="saveMaint">حفظ</button>
      </div></div>
    </div>
    <div class="card" style="margin-top:14px"><div class="pad"><h3>🔔 إشعارات الطلاب</h3>
      <p class="tiny muted" style="margin-top:-4px">كل سطر إشعار بصيغة: <b>العنوان | النص</b>. تظهر في جرس الإشعارات داخل التطبيق.</p>
      <textarea class="input" id="notifItems" rows="4" placeholder="مرحباً | أهلاً بكم في Emar Quest">${esc((state.notifs||[]).map(n=>`${n.title||""} | ${n.body||""}`).join("\n"))}</textarea>
      <div style="margin-top:9px"><button class="btn primary sm" id="saveNotifs">حفظ الإشعارات</button></div>
    </div></div>
    <div class="grid cards-2" style="margin-top:14px">
      <div class="card"><div class="pad"><h3>إعدادات الصوت (النطق)</h3>
        <p class="tiny muted" style="margin-top:-4px">يتحكم هذا بالإعداد الافتراضي لنطق الكلمات وقراءة النص للطلاب (يمكن للمتصفح أن يختلف حسب الجهاز).</p>
        <div class="grid" style="grid-template-columns:1fr 1fr;gap:10px">
          <div class="field"><label>مزوّد الصوت</label>
            <select class="select" id="ttsProvider">
              <option value="webspeech" ${(s.ttsProvider||"webspeech")==="webspeech"?"selected":""}>صوت المتصفح (Web Speech)</option>
              <option value="responsivevoice" ${s.ttsProvider==="responsivevoice"?"selected":""}>ResponsiveVoice (أصوات احترافية)</option>
              <option value="auto" ${s.ttsProvider==="auto"?"selected":""}>تلقائي (الأفضل المتاح)</option>
            </select>
          </div>
          <div class="field"><label>نوع الصوت</label>
            <select class="select" id="ttsGender">
              <option value="female" ${(s.ttsGender||"female")==="female"?"selected":""}>👩 أنثى (موصى به)</option>
              <option value="male" ${s.ttsGender==="male"?"selected":""}>👨 ذكر</option>
              <option value="any" ${s.ttsGender==="any"?"selected":""}>🎙️ أي صوت</option>
            </select>
          </div>
        </div>
        <div class="field"><label>الصوت المفضل (Web Speech)</label>
          <select class="select" id="ttsVoice"><option value="">تلقائي (أفضل صوت إنكليزي)</option></select>
        </div>
        <div class="field"><label>صوت ResponsiveVoice</label>
          <select class="select" id="rvVoice">
            ${["UK English Female","US English Female","Australian Female","UK English Male","US English Male","Indian English Female"].map(v=>`<option value="${v}" ${((s.rvVoice||"UK English Female")===v)?"selected":""}>${v}</option>`).join("")}
          </select>
        </div>
        <div class="field"><label>سرعة القراءة: <b id="ttsRateVal">${esc(String(s.ttsRate||0.85))}</b></label>
          <input type="range" id="ttsRate" min="0.5" max="1.3" step="0.05" value="${esc(String(s.ttsRate||0.85))}" style="width:100%">
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn primary sm" id="saveTts">حفظ إعدادات الصوت</button>
          <button class="btn ghost sm" id="testTts">🔊 تجربة</button>
          <button class="btn ghost sm" id="testFemale">👩 تجربة صوت نسائي</button>
        </div>
        <div class="hint" id="ttsHint">سيتم تطبيق الإعداد عند الطلاب عند فتح التطبيق/تحديثه. اختر «ResponsiveVoice» لضمان صوت نسائي ثابت على كل الأجهزة.</div>
      </div></div>
      <div class="card"><div class="pad"><h3>إعدادات اختبار القراءة</h3>
        <div class="field"><label>عدد أسئلة اختبار النص للطالب</label>
          <input class="input" id="readingQCount" type="number" min="5" max="50" value="${esc(String(s.readingQuestionsCount||10))}">
        </div>
        <div class="hint">يظهر هذا العدد عند ضغط الطالب على «اختبار النص» (من بنك أسئلة القراءة للوحدة).</div>
        <button class="btn primary sm" id="saveReadingQCount">حفظ</button>
        <hr style="border:none;border-top:1px solid #e6ecef;margin:14px 0">
        <h3 style="margin:0 0 8px">معاينة النطق</h3>
        <div class="field"><label>نص التجربة</label><input class="input" id="ttsSample" value="Education is not only about school." style="direction:ltr"></div>
        <div class="hint">ملاحظة: الأصوات المتاحة تعتمد على جهاز الطالب/المتصفح.</div>
      </div></div>
    </div>`;
}
function swRow(id,title,desc,on){ return `<div class="switch-row"><div><div class="t">${title}</div><div class="d">${desc}</div></div>
  <label class="switch"><input type="checkbox" id="${id}" ${on?"checked":""}><span></span></label></div>`; }

const PLACEMENTS={home:"الرئيسية — أعلى",between:"بين الوحدات",splash:"شاشة البداية",bottom:"أسفل الشاشة"};
function viewAds(){
  return `
    <div class="toolbar"><button class="btn primary" id="addAd">＋ إضافة إعلان</button><span class="grow"></span>
      <span class="tag ${state.settings.adsEnabled!==false?"green":"red"}">${state.settings.adsEnabled!==false?"مفعّلة":"موقوفة"}</span></div>
    <div class="grid cards-3">
      ${state.ads.map(a=>`<div class="card ad-card">
        <div class="ad-media">${a.image?`<img src="${esc(a.image)}">`:"📣"}</div>
        <div class="ad-body"><b>${esc(a.title)}</b><p>${esc(a.body)}</p><span class="tag blue">${esc(PLACEMENTS[a.placement]||a.placement)}</span></div>
        <div class="ad-foot">
          <label class="switch"><input type="checkbox" data-toggle-ad="${a.id}" ${a.active?"checked":""}><span></span></label>
          <span class="tiny muted">${a.active?"نشط":"متوقف"}</span><span class="grow"></span>
          <button class="btn ghost sm" data-edit-ad="${a.id}">تعديل</button>
          <button class="btn danger sm" data-del-ad="${a.id}">حذف</button>
        </div></div>`).join("")||'<div class="empty">لا توجد إعلانات</div>'}
    </div>`;
}

/* معرّف الفيديو من رابط يوتيوب أو نص مباشر */
function ytId(v){
  const s=String(v||"").trim();
  if(!s) return "";
  if(/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m=s.match(/(?:v=|\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m?m[1]:"";
}
function viewVideos(){
  const vs=state.settings.videos||{};
  return `
    <div class="banner blue">الصق رابط فيديو يوتيوب لكل وحدة (أو المعرّف المكوّن من 11 حرفاً). سيظهر الفيديو للتلاميذ داخل نشاط الاستماع.</div>
    <div class="grid cards-2">
      ${UNITS.map(u=>{
        const q=encodeURIComponent(u.title+" English lesson ");
        return `<div class="card"><div class="pad">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:9px">
            <b style="font-size:13px">${u.n}. ${esc(u.title)}</b><span class="grow"></span>
            <a class="btn ghost sm" target="_blank" href="https://www.youtube.com/results?search_query=${q}">🔍 ابحث</a>
          </div>
          <div class="code-box">
            <input class="input" id="vid_${u.n}" value="${esc(vs[u.n]||"")}" placeholder="https://www.youtube.com/watch?v=..." style="direction:ltr">
            <button class="btn primary sm" data-save-video="${u.n}">حفظ</button>
          </div>
          ${ytId(vs[u.n])?`<div class="hint" style="direction:ltr">✅ ${ytId(vs[u.n])}</div>`:""}
        </div></div>`;
      }).join("")}
    </div>`;
}

let stQuery="";
function viewStudents(){
  const rows=state.students.filter(s=>!stQuery||String(s.name).includes(stQuery)||String(s.classCode||s.cls||"").includes(stQuery));
  return `
    <div class="toolbar">
      <div class="search"><input class="input" id="stSearch" placeholder="ابحث بالاسم…" value="${esc(stQuery)}"></div>
      <span class="grow"></span><button class="btn ghost" id="exportCsv">⬇ CSV</button>
      <button class="btn ghost" id="exportPdf">🖨 PDF</button>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>الطالب</th><th>الصف</th><th>XP</th><th>التقدم</th><th>آخر دخول</th><th>الحالة</th><th></th></tr></thead>
      <tbody>${rows.map(s=>`<tr>
        <td><b>${esc(s.name)}</b></td><td class="muted">${esc(s.classCode||s.cls||"—")}</td><td>${s.xp||0}</td>
        <td>${unitProgress(s)}%</td><td class="tiny muted">${fmt(s.lastActive)}</td><td>${tagStatus(s)}</td>
        <td style="white-space:nowrap"><button class="btn ghost sm" data-view-student="${s.id}">عرض</button>
          <button class="btn ghost sm" data-block-student="${s.id}">${s.status==="blocked"?"فك":"حظر"}</button>
          <button class="btn danger sm" data-del-student="${s.id}">حذف</button></td></tr>`).join("")||'<tr><td colspan="7"><div class="empty">لا طلاب بعد</div></td></tr>'}
      </tbody></table></div>
    <div class="hint">إجمالي ${rows.length} طالباً — التصدير يشمل النتائج الظاهرة.</div>`;
}
function unitProgress(s){
  if(!s.progress) return 0;
  const vals=Object.values(s.progress).map(v=>typeof v==="object"?Object.values(v).filter(x=>typeof x==="number").reduce((a,b)=>a+b,0)/5:(typeof v==="number"?v:0));
  return vals.length?Math.round(vals.reduce((a,b)=>a+b,0)/vals.length):0;
}

let qUnit="",qType="",qSearch="";
function viewQuestions(){
  const rows=state.questions.filter(q=>(!qUnit||q.unit==qUnit)&&(!qType||q.type===qType)&&(!qSearch||String(q.text).toLowerCase().includes(qSearch.toLowerCase())));
  return `
    <div class="banner">أي سؤال يُضاف هنا يظهر تلقائياً في الألعاب والاختبارات المرتبطة بوحدته.</div>
    <div class="toolbar">
      <div class="search"><input class="input" id="qSearch" placeholder="ابحث في الأسئلة…" value="${esc(qSearch)}"></div>
      <select class="select" id="qUnit" style="width:auto;min-width:170px"><option value="">كل الوحدات</option>
        ${UNITS.map(u=>`<option value="${u.n}" ${qUnit==u.n?"selected":""}>${u.n}. ${esc(u.title)}</option>`).join("")}</select>
      <select class="select" id="qType" style="width:auto;min-width:150px"><option value="">كل الأنواع</option>
        ${Object.entries(QTYPES).map(([k,v])=>`<option value="${k}" ${qType===k?"selected":""}>${v}</option>`).join("")}</select>
      <span class="grow"></span><button class="btn ghost" id="qImport">⬆ JSON</button>
      <button class="btn ghost" id="qExport">⬇ JSON</button><button class="btn primary" id="addQ">＋ سؤال</button>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>السؤال</th><th>الوحدة</th><th>المهارة</th><th>النوع</th><th>الصعوبة</th><th>الإجابة</th><th></th></tr></thead>
      <tbody>${rows.map(q=>`<tr>
        <td style="max-width:320px"><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:310px;font-weight:600">${esc(q.text)}</div></td>
        <td class="tiny muted">${q.unit}. ${esc(unitName(q.unit))}</td>
        <td><span class="tag">${esc(SKILLS[q.skill]||q.skill||"—")}</span></td>
        <td class="tiny muted">${esc(QTYPES[q.type]||q.type)}</td>
        <td><span class="tag ${q.difficulty==="hard"?"red":q.difficulty==="easy"?"green":"amber"}">${esc(DIFFS[q.difficulty]||"")}</span></td>
        <td class="muted tiny">${esc(q.answer)||"—"}</td>
        <td style="white-space:nowrap"><button class="btn ghost sm" data-edit-q="${q.id}">تعديل</button>
          <button class="btn danger sm" data-del-q="${q.id}">حذف</button></td></tr>`).join("")||'<tr><td colspan="7"><div class="empty">لا أسئلة مطابقة</div></td></tr>'}
      </tbody></table></div>`;
}

let vUnit="",vSearch="";
function viewVocab(){
  const rows=state.vocab.filter(v=>(!vUnit||v.unit==vUnit)&&(!vSearch||String(v.word).toLowerCase().includes(vSearch.toLowerCase())||String(v.ar).includes(vSearch)));
  return `
    <div class="banner">هذه الكلمات تظهر عند ضغط الطالب على أي كلمة داخل نصوص القراءة.</div>
    <div class="toolbar">
      <div class="search"><input class="input" id="vSearch" placeholder="ابحث بالكلمة أو الترجمة…" value="${esc(vSearch)}"></div>
      <select class="select" id="vUnit" style="width:auto;min-width:170px"><option value="">كل الوحدات</option>
        ${UNITS.map(u=>`<option value="${u.n}" ${vUnit==u.n?"selected":""}>${u.n}. ${esc(u.title)}</option>`).join("")}</select>
      <span class="grow"></span><button class="btn ghost" id="vImport">⬆ JSON</button>
      <button class="btn ghost" id="vExport">⬇ JSON</button><button class="btn primary" id="addV">＋ كلمة</button>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>الكلمة</th><th>الترجمة</th><th>المرادف</th><th>النطق</th><th>الوحدة</th><th></th></tr></thead>
      <tbody>${rows.map(v=>`<tr>
        <td><b style="direction:ltr;display:inline-block">${esc(v.word)}</b></td><td>${esc(v.ar)}</td>
        <td class="tiny">${(v.syn||[]).map(s=>`<span class="tag">${esc(s)}</span>`).join(" ")}</td>
        <td class="tiny muted" style="direction:ltr">${esc(v.ipa||"")}</td>
        <td class="tiny muted">${v.unit}. ${esc(unitName(v.unit))}</td>
        <td style="white-space:nowrap"><button class="btn ghost sm" data-edit-v="${v.id}">تعديل</button>
          <button class="btn danger sm" data-del-v="${v.id}">حذف</button></td></tr>`).join("")||'<tr><td colspan="6"><div class="empty">لا كلمات مطابقة</div></td></tr>'}
      </tbody></table></div>`;
}

function viewGames(){
  return `
    <div class="banner">تعطيل لعبة يخفيها من واجهة الطالب دون حذف بياناتها.</div>
    <div class="grid cards-3">
      ${GAMES_ALL.map(g=>`<div class="card"><div class="pad">
        <div style="display:flex;gap:10px;align-items:flex-start"><div style="font-size:24px">🎮</div>
        <div style="flex:1"><b>${esc(g.name)}</b><div class="tiny muted">${esc(g.desc)}</div></div>
        <label class="switch"><input type="checkbox" data-game="${g.id}" ${state.games[g.id]!==false?"checked":""}><span></span></label></div>
        <div style="margin-top:11px"><span class="tag ${state.games[g.id]!==false?"green":"red"}">${state.games[g.id]!==false?"مفعّلة":"معطّلة"}</span></div>
      </div></div>`).join("")}
    </div>`;
}

function viewSettings(){
  return `
    <div class="grid cards-2">
      <div class="card"><div class="pad"><h3>تهيئة المحتوى</h3>
        <p class="hint" style="margin:0 0 12px">يكتب إلى Firestore: 12 وحدة، ${VOCAB_ALL.length} كلمة، ${QUESTIONS_ALL.length} سؤالاً (المحتوى الأساسي + الموسّع من الكتابين) — دون حذف أي شيء.</p>
        <button class="btn primary" id="seedBtn">⬆ استيراد المحتوى الأساسي</button>
      </div></div>
      <div class="card"><div class="pad"><h3>الحالة</h3>
        <div class="kv"><span>المشروع</span><b style="direction:ltr">${esc(firebaseConfig.projectId)}</b></div>
        <div class="kv"><span>الطلاب</span><b>${state.students.length}</b></div>
        <div class="kv"><span>الأسئلة</span><b>${state.questions.length}</b></div>
        <div class="kv"><span>المفردات</span><b>${state.vocab.length}</b></div>
        <div class="kv"><span>الوحدات</span><b>${UNITS.length}</b></div>
        <button class="btn ghost sm" style="margin-top:10px" id="backupBtn">⬇ نسخة احتياطية JSON</button>
      </div></div>
    </div>

    <div class="risk-zone" style="margin-top:14px">
      <h3>🗑️ تصفير قاعدة البيانات</h3>
      <p class="hint" style="margin-top:-4px">يحذف كل المستندات القديمة (الطلاب، المحاولات، الأسئلة، المفردات، الوحدات، الإعلانات، الإعدادات) ثم يعيد بناء المحتوى الأساسي تلقائياً. لا يحذف حسابات المديرين.</p>
      <button class="btn danger" id="wipeBtn">حذف البيانات القديمة وإعادة البناء</button>
    </div>`;
}

async function wipeCollection(col){
  const snap=await getDocs(collection(db,col));
  const docs=snap.docs;
  for(let i=0;i<docs.length;i+=400){
    const b=writeBatch(db);
    docs.slice(i,i+400).forEach(d=>b.delete(doc(db,col,d.id)));
    await b.commit();
  }
  return docs.length;
}

async function wipeAll(extra=[]){
  const base=["students","attempts","questions","vocab","units","ads","config"];
  const cols=[...new Set([...base,...extra.map(x=>String(x).trim()).filter(Boolean)])];
  const counts={};
  for(const c of cols){
    try{ counts[c]=await wipeCollection(c); }
    catch(e){ counts[c]="خطأ: "+e.message; }
  }
  return counts;
}

async function seedAll(withConfig=false){
  // Firestore allows max 500 writes per batch → split into chunks of 400
  const ops=[];
  if(withConfig) ops.push(["config","app",{...DEFAULT_CONFIG},false]);
  ops.push(["config","games",Object.fromEntries(GAMES_ALL.map(g=>[g.id,true])),true]);
  UNITS.forEach((u,i)=>ops.push(["units","u"+u.n,{...u,id:"u"+u.n,order:i+1},true]));
  VOCAB_ALL.forEach((v,i)=>ops.push(["vocab","v"+(i+1),{...v,id:"v"+(i+1)},true]));
  QUESTIONS_ALL.forEach((q,i)=>ops.push(["questions","q"+(i+1),{...q,id:"q"+(i+1)},true]));
  for(let i=0;i<ops.length;i+=400){
    const b=writeBatch(db);
    for(const [col,id,obj,merge] of ops.slice(i,i+400)) b.set(doc(db,col,id),obj,{merge});
    await b.commit();
  }
}

/* ======================= ربط الأحداث ======================= */
function bindView(){
  $$("#view [data-go]").forEach(b=>b.onclick=()=>setView(b.dataset.go));
  if(view==="control") bindControl();
  if(view==="ads") bindAds();
  if(view==="videos") bindVideos();
  if(view==="students") bindStudents();
  if(view==="questions") bindQuestions();
  if(view==="vocab") bindVocab();
  if(view==="games") bindGames();
  if(view==="settings") bindSettings();
}

function bindControl(){
  ["appOpen","registrationOpen","adsEnabled"].forEach(k=>{
    const el=$("#sw_"+k);
    if(el) el.onchange=()=>{ patchCfg({[k]:el.checked}); toast("تم الحفظ في Firebase"); };
  });
  $("#regenCode").onclick=()=>{ const c="ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let s="EMAR-"; for(let i=0;i<4;i++) s+=c[Math.floor(Math.random()*c.length)]; $("#codeVal").value=s; };
  $("#copyCode").onclick=async()=>{ try{ await navigator.clipboard.writeText($("#codeVal").value); toast("تم النسخ"); }catch(e){ toast("انسخ يدوياً"); } };
  $("#saveCode").onclick=()=>{ const v=$("#codeVal").value.trim(); if(v.length<4) return toast("الرمز قصير"); patchCfg({accessCode:v}); toast("تم تحديث الرمز"); };
  $("#saveAnnounce").onclick=()=>{ patchCfg({announcement:$("#announce").value.trim()}); toast("تم الحفظ"); };
  $("#saveMaint").onclick=()=>{ patchCfg({maintenanceMsg:$("#maintMsg").value.trim()}); toast("تم الحفظ"); };
  $("#saveNotifs") && ($("#saveNotifs").onclick=async()=>{
    const lines=$("#notifItems").value.split("\n").map(x=>x.trim()).filter(Boolean);
    const items=lines.map((l,i)=>{
      const parts=l.split("|");
      const title=(parts[0]||"").trim();
      const body=parts.slice(1).join("|").trim();
      return {id:"n"+Date.now()+"_"+i,title,body,time:new Date().toISOString()};
    }).filter(x=>x.title||x.body);
    try{
      await setDoc(doc(db,"config","notifications"),{items},{merge:false});
      state.notifs=items;
      toast("تم حفظ الإشعارات ✅");
    }catch(e){ toast("خطأ حفظ: "+e.message); }
  });

  // TTS
  const voiceSel=$("#ttsVoice"), rateEl=$("#ttsRate"), rateVal=$("#ttsRateVal");
  const providerSel=$("#ttsProvider"), genderSel=$("#ttsGender"), rvSel=$("#rvVoice");
  const FEMALE_RE=/female|woman|زينب|hazel|zira|aria|jenny|michelle|sonia|samantha|victoria|karen|moira|tessa|fiona|serena|allison|ava|susan|kate|libby|natasha|emma|olivia|sophie|amelie|google uk english female|google us english/i;
  const MALE_RE=/\bmale\b|\bman\b|david|mark|george|daniel|alex|fred|tom|james|guy|ryan|brian|arthur|oliver|google uk english male/i;
  function sortVoices(list){ return list.slice().sort((a,b)=>a.name.localeCompare(b.name)); }
  function fillVoices(){
    if(!voiceSel || !window.speechSynthesis) return;
    const voices=(speechSynthesis.getVoices()||[]).filter(v=>/^en/i.test(v.lang));
    const wanted=state.settings.ttsVoice||"";
    const females=sortVoices(voices.filter(v=>FEMALE_RE.test(v.name)&&!MALE_RE.test(v.name)));
    const males=sortVoices(voices.filter(v=>MALE_RE.test(v.name)));
    const other=sortVoices(voices.filter(v=>!FEMALE_RE.test(v.name)&&!MALE_RE.test(v.name)));
    const g=(state.settings.ttsGender||"female");
    const opts=[`<option value="">تلقائي (حسب نوع الصوت المختار)</option>`];
    if(females.length) opts.push(`<option disabled>──── 👩 أصوات نسائية ────</option>`, ...females.map(v=>`<option value="${esc(v.name)}">${esc(v.name)} (${esc(v.lang)})</option>`));
    if(males.length) opts.push(`<option disabled>──── 👨 أصوات ذكورية ────</option>`, ...males.map(v=>`<option value="${esc(v.name)}">${esc(v.name)} (${esc(v.lang)})</option>`));
    if(other.length) opts.push(`<option disabled>──── 🎙️ أصوات أخرى ────</option>`, ...other.map(v=>`<option value="${esc(v.name)}">${esc(v.name)} (${esc(v.lang)})</option>`));
    voiceSel.innerHTML=opts.join("");
    if(wanted) voiceSel.value=wanted;
    // quick fill: choose first female if gender=female and no selection
    if(!wanted && g==="female" && females.length) voiceSel.value=females[0].name;
  }
  fillVoices();
  if(window.speechSynthesis){ speechSynthesis.onvoiceschanged=fillVoices; }
  if(genderSel) genderSel.onchange=()=>{ fillVoices(); };
  if(rateEl) rateEl.oninput=()=>{ if(rateVal) rateVal.textContent=(+rateEl.value).toFixed(2).replace(/\.00$/,".0").replace(/0$/,""); };
  function pickVoiceFor(gender){
    const voices=speechSynthesis.getVoices()||[];
    const en=voices.filter(v=>/^en/i.test(v.lang));
    const chosen=voiceSel&&voiceSel.value?en.find(v=>v.name===voiceSel.value):null;
    if(chosen) return chosen;
    if(gender==="female") return en.find(v=>FEMALE_RE.test(v.name)&&!MALE_RE.test(v.name)) || en.find(v=>/^en-GB/i.test(v.lang)) || en[0];
    if(gender==="male") return en.find(v=>MALE_RE.test(v.name)) || en.find(v=>/^en-GB/i.test(v.lang)) || en[0];
    return en.find(v=>/^en-GB/i.test(v.lang)) || en[0];
  }
  $("#saveTts") && ($("#saveTts").onclick=async()=>{
    await patchCfg({
      ttsProvider: providerSel?providerSel.value:"webspeech",
      ttsGender: genderSel?genderSel.value:"female",
      ttsVoice: voiceSel?voiceSel.value:"",
      rvVoice: rvSel?rvSel.value:"UK English Female",
      ttsRate: rateEl?+rateEl.value:0.85,
      ttsLang:"en-GB"
    });
    toast("تم حفظ إعدادات الصوت");
  });
  $("#saveReadingQCount") && ($("#saveReadingQCount").onclick=async()=>{
    const n=Math.max(5, Math.min(50, Number($("#readingQCount").value)||10));
    await patchCfg({readingQuestionsCount:n});
    toast("تم حفظ عدد الأسئلة");
  });
  $("#testTts") && ($("#testTts").onclick=()=>{
    if(!window.speechSynthesis) return toast("المتصفح لا يدعم النطق");
    speechSynthesis.cancel();
    const u=new SpeechSynthesisUtterance($("#ttsSample")?.value || "Hello");
    const v=pickVoiceFor(genderSel?genderSel.value:"female");
    if(v) u.voice=v;
    u.lang=(v&&v.lang)||"en-GB";
    u.rate=rateEl?+rateEl.value:0.85;
    speechSynthesis.speak(u);
  });
  $("#testFemale") && ($("#testFemale").onclick=()=>{
    const g="female";
    if(providerSel && providerSel.value==="responsivevoice"){
      const src="https://code.responsivevoice.org/responsivevoice.js";
      const go=()=>{ try{ responsiveVoice.speak($("#ttsSample")?.value||"Hello", rvSel?rvSel.value:"UK English Female", {rate: rateEl?+rateEl.value:0.85, pitch:1}); }catch(e){ toast("تعذر تشغيل ResponsiveVoice"); } };
      if(window.responsiveVoice) go();
      else { const sc=document.createElement("script"); sc.src=src; sc.onload=go; sc.onerror=()=>toast("تعذر تحميل ResponsiveVoice"); document.head.appendChild(sc); }
      return;
    }
    if(!window.speechSynthesis) return toast("المتصفح لا يدعم النطق");
    speechSynthesis.cancel();
    const u=new SpeechSynthesisUtterance($("#ttsSample")?.value || "Hello");
    const v=pickVoiceFor(g);
    if(v) u.voice=v;
    u.lang=(v&&v.lang)||"en-GB";
    u.rate=rateEl?+rateEl.value:0.85;
    speechSynthesis.speak(u);
  });
}

function bindAds(){
  $("#addAd").onclick=()=>adForm();
  $$("[data-edit-ad]").forEach(b=>b.onclick=()=>adForm(state.ads.find(a=>a.id===b.dataset.editAd)));
  $$("[data-del-ad]").forEach(b=>b.onclick=()=>{
    const a=state.ads.find(x=>x.id===b.dataset.delAd);
    confirmBox("حذف إعلان",`سيُحذف «${esc(a.title)}».`,async()=>{ await remove("ads",a.id); state.ads=state.ads.filter(x=>x.id!==a.id); render(); toast("تم الحذف"); });
  });
  $$("[data-toggle-ad]").forEach(cb=>cb.onchange=async()=>{
    const a=state.ads.find(x=>x.id===cb.dataset.toggleAd); a.active=cb.checked;
    await put("ads",a.id,a); toast(a.active?"تم التفعيل":"تم الإيقاف");
  });
}
function adForm(a){
  const isEdit=!!a; a=a||{id:uid("a"),title:"",body:"",image:"",link:"",placement:"home",active:true};
  const r=openModal({title:isEdit?"تعديل إعلان":"إعلان جديد",body:`
    <div class="form-grid">
      <div class="field full"><label>العنوان</label><input class="input" id="adTitle" value="${esc(a.title)}"></div>
      <div class="field full"><label>النص</label><textarea class="input" id="adBody" rows="3">${esc(a.body)}</textarea></div>
      <div class="field full"><label>رابط صورة</label><input class="input" id="adImg" value="${esc(a.image)}"></div>
      <div class="field full"><label>رابط الضغط</label><input class="input" id="adLink" value="${esc(a.link)}"></div>
      <div class="field"><label>المكان</label><select class="select" id="adPlace">${Object.entries(PLACEMENTS).map(([k,v])=>`<option value="${k}" ${a.placement===k?"selected":""}>${v}</option>`).join("")}</select></div>
      <div class="field"><label>الحالة</label><label class="inline-check" style="padding-top:8px"><input type="checkbox" id="adActive" ${a.active?"checked":""}> نشط</label></div>
    </div>`,footer:`<button class="btn primary" id="adSave">حفظ</button><button class="btn ghost" data-close>إلغاء</button>`});
  r.querySelector("#adSave").onclick=async()=>{
    const o={id:a.id,title:$("#adTitle").value.trim(),body:$("#adBody").value.trim(),image:$("#adImg").value.trim(),
      link:$("#adLink").value.trim(),placement:$("#adPlace").value,active:$("#adActive").checked};
    if(!o.title) return toast("العنوان مطلوب");
    await put("ads",o.id,o);
    if(isEdit) Object.assign(a,o); else state.ads.unshift(o);
    closeModal(); render(); toast("تم الحفظ");
  };
}

function bindVideos(){
  $$("[data-save-video]").forEach(b=>b.onclick=async()=>{
    const n=b.dataset.saveVideo, val=$("#vid_"+n).value.trim();
    const id=ytId(val);
    if(val && !id) return toast("رابط يوتيوب غير صالح");
    const videos={...(state.settings.videos||{})};
    if(id) videos[n]=id; else delete videos[n];
    state.settings.videos=videos;
    await patchCfg({videos});
    toast(id?"تم ربط الفيديو ✅":"تم حذف الفيديو");
    render();
  });
}

function bindStudents(){
  const si=$("#stSearch");
  si.oninput=e=>{ stQuery=e.target.value; render(); const el=$("#stSearch"); el.focus(); el.setSelectionRange(el.value.length,el.value.length); };
  $$("[data-view-student]").forEach(b=>b.onclick=()=>{
    const s=state.students.find(x=>x.id===b.dataset.viewStudent);
    openModal({title:"ملف الطالب",body:`
      <div class="kv"><span>الاسم</span><b>${esc(s.name)}</b></div>
      <div class="kv"><span>الصف</span><b>${esc(s.classCode||s.cls||"—")}</b></div>
      <div class="kv"><span>XP</span><b>${s.xp||0}</b></div>
      <div class="kv"><span>التقدم</span><b>${unitProgress(s)}%</b></div>
      <div class="kv"><span>آخر دخول</span><b>${fmt(s.lastActive)}</b></div>
      <div class="kv"><span>الحالة</span><b>${s.status==="blocked"?"محظور":"نشط"}</b></div>`,
      footer:`<button class="btn ghost" data-close>إغلاق</button>`});
  });
  $$("[data-block-student]").forEach(b=>b.onclick=async()=>{
    const s=state.students.find(x=>x.id===b.dataset.blockStudent);
    s.status=s.status==="blocked"?"active":"blocked";
    await put("students",s.id,s); render(); toast(s.status==="blocked"?"تم الحظر":"تم فك الحظر");
  });
  $$("[data-del-student]").forEach(b=>b.onclick=()=>{
    const s=state.students.find(x=>x.id===b.dataset.delStudent);
    confirmBox("حذف طالب",`سيُحذف سجل «${esc(s.name)}».`,async()=>{
      await remove("students",s.id); state.students=state.students.filter(x=>x.id!==s.id); render(); toast("تم الحذف");
    });
  });
  $("#exportCsv").onclick=()=>{
    const rows=state.students.filter(s=>!stQuery||String(s.name).includes(stQuery));
    const head=["الاسم","الصف","XP","التقدم %","الحالة","آخر دخول"];
    const csv="\uFEFF"+[head,...rows.map(s=>[s.name,s.classCode||s.cls||"",s.xp||0,unitProgress(s),s.status==="blocked"?"محظور":"نشط",fmt(s.lastActive)])]
      .map(r=>r.map(c=>`"${String(c).replace(/"/g,'""')}"`).join(",")).join("\r\n");
    download("emar_students_"+Date.now()+".csv",csv,"text/csv;charset=utf-8"); toast("تم تصدير CSV");
  };
  $("#exportPdf").onclick=()=>exportPDF(state.students.filter(s=>!stQuery||String(s.name).includes(stQuery)));
}
function exportPDF(rows){
  const w=window.open("","_blank"); if(!w) return toast("اسمح بالنوافذ المنبثقة");
  const body=rows.map((s,i)=>`<tr><td>${i+1}</td><td>${esc(s.name)}</td><td>${esc(s.classCode||s.cls||"—")}</td><td>${s.xp||0}</td><td>${unitProgress(s)}%</td><td>${s.status==="blocked"?"محظور":"نشط"}</td><td>${fmt(s.lastActive)}</td></tr>`).join("");
  w.document.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>تقرير الطلاب</title>
    <style>body{font-family:Tahoma,sans-serif;padding:24px;color:#152430}h1{font-size:20px}.sub{color:#667;font-size:12px;margin-bottom:16px}
    table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #d7e0e7;padding:8px;text-align:right}
    th{background:#0f766e;color:#fff}tr:nth-child(even) td{background:#f6fafb}@media print{@page{size:A4;margin:12mm}}</style></head><body>
    <h1>تقرير الطلاب — Emar Quest</h1><div class="sub">عدد الطلاب: ${rows.length} · ${new Date().toLocaleString("ar-SY")}</div>
    <table><thead><tr><th>#</th><th>الاسم</th><th>الصف</th><th>XP</th><th>التقدم</th><th>الحالة</th><th>آخر دخول</th></tr></thead><tbody>${body}</tbody></table>
    <script>setTimeout(function(){window.print()},350)<\/script></body></html>`);
  w.document.close();
}

function bindQuestions(){
  const si=$("#qSearch");
  si.oninput=e=>{ qSearch=e.target.value; render(); const el=$("#qSearch"); el.focus(); el.setSelectionRange(el.value.length,el.value.length); };
  $("#qUnit").onchange=e=>{ qUnit=e.target.value; render(); };
  $("#qType").onchange=e=>{ qType=e.target.value; render(); };
  $("#addQ").onclick=()=>questionForm();
  $$("[data-edit-q]").forEach(b=>b.onclick=()=>questionForm(state.questions.find(q=>q.id===b.dataset.editQ)));
  $$("[data-del-q]").forEach(b=>b.onclick=()=>{
    const q=state.questions.find(x=>x.id===b.dataset.delQ);
    confirmBox("حذف سؤال","سيُحذف السؤال من البنك والألعاب.",async()=>{ await remove("questions",q.id); state.questions=state.questions.filter(x=>x.id!==q.id); render(); toast("تم الحذف"); });
  });
  $("#qExport").onclick=()=>{ download("emar_questions_"+Date.now()+".json",JSON.stringify(state.questions,null,2),"application/json"); toast("تم التصدير"); };
  $("#qImport").onclick=()=>importJSON(arr=>{
    const items=arr.map(q=>({id:uid("q"),unit:Number(q.unit)||1,lesson:q.lesson||"",skill:q.skill||"reading",
      type:q.type||"mcq",difficulty:q.difficulty||"medium",text:q.text||q.question||"",textAr:q.textAr||q.questionAr||"",
      options:q.options||[],optionsAr:q.optionsAr||[],
      answer:q.answer||"",explanation:q.explanation||"",points:q.points||2})).filter(q=>q.text);
    bulkWrite("questions",items);
    state.questions.push(...items); render(); toast("تم استيراد "+items.length+" سؤالاً");
  });
}
function questionForm(q){
  const isEdit=!!q; const d=q||{unit:1,lesson:"",textId:"",skill:"reading",type:"mcq",difficulty:"medium",text:"",textAr:"",options:[],optionsAr:[],answer:"",explanation:"",points:2};
  const r=openModal({title:isEdit?"تعديل سؤال":"سؤال جديد",wide:true,body:`
    <div class="form-grid">
      <div class="field"><label>الوحدة</label><select class="select" id="fUnit">${UNITS.map(u=>`<option value="${u.n}" ${d.unit==u.n?"selected":""}>${u.n}. ${esc(u.title)}</option>`).join("")}</select></div>
      <div class="field"><label>الدرس</label><input class="input" id="fLesson" value="${esc(d.lesson)}"></div>
      <div class="field"><label>نص القراءة (اختياري)</label><select class="select" id="fTextId"><option value="">— عام للوحدة —</option>${((READING_TEXTS[String(d.unit)]||READING_TEXTS[d.unit]||[]).map(t=>`<option value="${esc(t.id)}" ${d.textId===t.id?"selected":""}>${esc(t.title)}</option>`)).join("")}</select></div>
      <div class="field"><label>المهارة</label><select class="select" id="fSkill">${Object.entries(SKILLS).map(([k,v])=>`<option value="${k}" ${d.skill===k?"selected":""}>${v}</option>`).join("")}</select></div>
      <div class="field"><label>النوع</label><select class="select" id="fType">${Object.entries(QTYPES).map(([k,v])=>`<option value="${k}" ${d.type===k?"selected":""}>${v}</option>`).join("")}</select></div>
      <div class="field"><label>الصعوبة</label><select class="select" id="fDiff">${Object.entries(DIFFS).map(([k,v])=>`<option value="${k}" ${d.difficulty===k?"selected":""}>${v}</option>`).join("")}</select></div>
      <div class="field"><label>الدرجة</label><input class="input" type="number" id="fPoints" value="${d.points||2}"></div>
      <div class="field full"><label>نص السؤال (إنكليزي)</label><textarea class="input" id="fText" rows="2">${esc(d.text)}</textarea></div>
      <div class="field full"><label>ترجمة السؤال (عربي) — اختيارية</label><textarea class="input" id="fTextAr" rows="2">${esc(d.textAr||"")}</textarea></div>
      <div class="field full"><label>الخيارات (سطر لكل خيار)</label><textarea class="input" id="fOptions" rows="4">${esc((d.options||[]).join("\n"))}</textarea></div>
      <div class="field full"><label>ترجمة الخيارات بالعربية (سطر لكل خيار، نفس الترتيب) — اختيارية</label><textarea class="input" id="fOptionsAr" rows="4">${esc((d.optionsAr||[]).join("\n"))}</textarea></div>
      <div class="field full"><label>الإجابة الصحيحة</label><input class="input" id="fAnswer" value="${esc(d.answer)}"></div>
      <div class="field full"><label>الشرح</label><textarea class="input" id="fExpl" rows="2">${esc(d.explanation)}</textarea></div>
    </div>`,footer:`<button class="btn primary" id="fSave">حفظ</button><button class="btn ghost" data-close>إلغاء</button>`});
  r.querySelector("#fSave").onclick=async()=>{
    const o={id:d.id||uid("q"),unit:Number($("#fUnit").value),lesson:$("#fLesson").value.trim(),textId:($("#fTextId")?$("#fTextId").value:"").trim(),skill:$("#fSkill").value,
      type:$("#fType").value,difficulty:$("#fDiff").value,points:Number($("#fPoints").value)||2,
      text:$("#fText").value.trim(),textAr:$("#fTextAr").value.trim(),
      options:$("#fOptions").value.split("\n").map(x=>x.trim()).filter(Boolean),
      optionsAr:$("#fOptionsAr").value.split("\n").map(x=>x.trim()).filter(Boolean),
      answer:$("#fAnswer").value.trim(),explanation:$("#fExpl").value.trim()};
    if(!o.text) return toast("السؤال مطلوب");
    await put("questions",o.id,o);
    if(isEdit) Object.assign(q,o); else state.questions.unshift(o);
    closeModal(); render(); toast("تم الحفظ");
  };
}

function bindVocab(){
  const si=$("#vSearch");
  si.oninput=e=>{ vSearch=e.target.value; render(); const el=$("#vSearch"); el.focus(); el.setSelectionRange(el.value.length,el.value.length); };
  $("#vUnit").onchange=e=>{ vUnit=e.target.value; render(); };
  $("#addV").onclick=()=>vocabForm();
  $$("[data-edit-v]").forEach(b=>b.onclick=()=>vocabForm(state.vocab.find(v=>v.id===b.dataset.editV)));
  $$("[data-del-v]").forEach(b=>b.onclick=()=>{
    const v=state.vocab.find(x=>x.id===b.dataset.delV);
    confirmBox("حذف كلمة",`سيُحذف «${esc(v.word)}».`,async()=>{ await remove("vocab",v.id); state.vocab=state.vocab.filter(x=>x.id!==v.id); render(); toast("تم الحذف"); });
  });
  $("#vExport").onclick=()=>{ download("emar_vocab_"+Date.now()+".json",JSON.stringify(state.vocab,null,2),"application/json"); toast("تم التصدير"); };
  $("#vImport").onclick=()=>importJSON(arr=>{
    const items=arr.map(v=>({id:uid("v"),unit:Number(v.unit)||1,word:v.word||"",ar:v.ar||"",ipa:v.ipa||"",pos:v.pos||"",
      syn:Array.isArray(v.syn)?v.syn:[],ex:v.ex||v.example||""})).filter(v=>v.word);
    bulkWrite("vocab",items); state.vocab.push(...items); render(); toast("تم استيراد "+items.length+" كلمة");
  });
}
function vocabForm(v){
  const isEdit=!!v; const d=v||{unit:1,word:"",ar:"",ipa:"",pos:"noun",syn:[],ex:""};
  const r=openModal({title:isEdit?"تعديل كلمة":"كلمة جديدة",body:`
    <div class="form-grid">
      <div class="field"><label>الوحدة</label><select class="select" id="vU">${UNITS.map(u=>`<option value="${u.n}" ${d.unit==u.n?"selected":""}>${u.n}. ${esc(u.title)}</option>`).join("")}</select></div>
      <div class="field"><label>النوع</label><input class="input" id="vPos" value="${esc(d.pos)}"></div>
      <div class="field"><label>الكلمة</label><input class="input" id="vWord" value="${esc(d.word)}" style="direction:ltr"></div>
      <div class="field"><label>الترجمة</label><input class="input" id="vAr" value="${esc(d.ar)}"></div>
      <div class="field"><label>النطق IPA</label><input class="input" id="vIpa" value="${esc(d.ipa)}" style="direction:ltr"></div>
      <div class="field"><label>المرادفات (|)</label><input class="input" id="vSyn" value="${esc((d.syn||[]).join(" | "))}" style="direction:ltr"></div>
      <div class="field full"><label>مثال</label><input class="input" id="vEx" value="${esc(d.ex)}" style="direction:ltr"></div>
    </div>`,footer:`<button class="btn primary" id="vSave">حفظ</button><button class="btn ghost" data-close>إلغاء</button>`});
  r.querySelector("#vSave").onclick=async()=>{
    const o={id:d.id||uid("v"),unit:Number($("#vU").value),pos:$("#vPos").value.trim(),word:$("#vWord").value.trim(),
      ar:$("#vAr").value.trim(),ipa:$("#vIpa").value.trim(),syn:$("#vSyn").value.split("|").map(x=>x.trim()).filter(Boolean),ex:$("#vEx").value.trim()};
    if(!o.word||!o.ar) return toast("الكلمة والترجمة مطلوبتان");
    await put("vocab",o.id,o);
    if(isEdit) Object.assign(v,o); else state.vocab.unshift(o);
    closeModal(); render(); toast("تم الحفظ");
  };
}

function bindGames(){
  $$("[data-game]").forEach(cb=>cb.onchange=async()=>{
    state.games[cb.dataset.game]=cb.checked;
    try{ await setDoc(doc(db,"config","games"),state.games,{merge:true}); }catch(e){ toast("خطأ حفظ"); }
    toast(cb.checked?"تم تفعيل اللعبة":"تم تعطيل اللعبة");
  });
}

function bindSettings(){
  $("#seedBtn").onclick=async()=>{
    try{
      await seedAll(false);
      await loadAll(); render(); toast("تم استيراد المحتوى بنجاح ✅");
    }catch(e){ toast("فشل الاستيراد: "+e.message); }
  };
  $("#wipeBtn").onclick=()=>{
    openModal({title:"تأكيد تصفير قاعدة البيانات",body:`
      <div class="risk-warn">
        ⚠️ سيُحذف نهائياً: الطلاب، المحاولات، الأسئلة، المفردات، الوحدات، الإعلانات، والإعدادات.
        ثم يُعاد بناء المحتوى الأساسي تلقائياً. <b>لا يمكن التراجع.</b>
      </div>
      <div class="field" style="margin-top:12px"><label>مجموعات قديمة إضافية (اختياري، مفصولة بفاصلة)</label>
        <input class="input" id="wipeExtra" placeholder="users, results, scores" style="direction:ltr" autocomplete="off"></div>
      <div class="field"><label>اكتب كلمة «حذف» للتأكيد</label>
        <input class="input" id="wipeConfirm" placeholder="حذف" autocomplete="off"></div>`,
      footer:`<button class="btn danger" id="wipeGo">حذف نهائي وإعادة البناء</button>
        <button class="btn ghost" data-close>إلغاء</button>`});
    $("#wipeGo").onclick=async()=>{
      if($("#wipeConfirm").value.trim()!=="حذف") return toast("اكتب كلمة «حذف» للتأكيد");
      const extra=$("#wipeExtra").value.split(",").map(x=>x.trim()).filter(Boolean);
      closeModal(); toast("جارٍ حذف البيانات القديمة…");
      try{
        const counts=await wipeAll(extra);
        const errs=Object.entries(counts).filter(([,v])=>typeof v==="string");
        await seedAll(true);
        await loadAll(); render();
        const total=Object.values(counts).reduce((a,b)=>a+(typeof b==="number"?b:0),0);
        if(errs.length) toast("تم حذف "+total+" مستنداً، لكن فشلت: "+errs[0][0]+" — "+errs[0][1]);
        else toast("تم حذف "+total+" مستنداً وإعادة بناء المحتوى ✅");
      }catch(e){ toast("فشل التصفير: "+e.message); }
    };
  };
  $("#backupBtn").onclick=()=>{ download("emar_firestore_backup_"+Date.now()+".json",JSON.stringify(state,null,2),"application/json"); toast("تم التنزيل"); };
}

function importJSON(onData){
  const inp=document.createElement("input"); inp.type="file"; inp.accept=".json,application/json";
  inp.onchange=()=>{ const f=inp.files[0]; if(!f) return;
    const r=new FileReader();
    r.onload=()=>{ try{ const d=JSON.parse(r.result); const arr=Array.isArray(d)?d:(d.questions||d.items||d.vocab||[]);
      if(!Array.isArray(arr)) return toast("صيغة غير مدعومة"); onData(arr); }catch(e){ toast("ملف JSON غير صالح"); } };
    r.readAsText(f,"utf-8");
  };
  inp.click();
}
async function bulkWrite(col,items){
  for(let i=0;i<items.length;i+=450){
    const b=writeBatch(db);
    items.slice(i,i+450).forEach(o=>b.set(doc(db,col,o.id),o));
    try{ await b.commit(); }catch(e){ toast("خطأ استيراد: "+e.message); }
  }
}

document.addEventListener("keydown",e=>{ if(e.key==="Escape") closeModal(); });
