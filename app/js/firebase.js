/* ربط Firebase المشترك بين تطبيق الطالب ولوحة المدير */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInAnonymously, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  collection, query, where, orderBy, limit, serverTimestamp, increment, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import { firebaseConfig } from "./firebase-config.js";
export { firebaseConfig };

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  collection, query, where, orderBy, limit, serverTimestamp,
  increment, writeBatch, onAuthStateChanged, signOut,
  signInAnonymously, signInWithEmailAndPassword, createUserWithEmailAndPassword
};

/* دخول مجهول للطالب — يُحوَّل لاحقاً إلى حساب بريد عند الحاجة */
export async function studentSignIn(){
  if (!auth.currentUser) await signInAnonymously(auth);
  return auth.currentUser;
}

/* جلب مستند إعدادات التطبيق مع قيمة افتراضية */
export async function getConfig(fallback){
  try{
    const snap = await getDoc(doc(db, "config", "app"));
    return snap.exists() ? Object.assign({}, fallback, snap.data()) : Object.assign({}, fallback);
  }catch(e){
    console.warn("Firestore غير متاح، استخدام الإعدادات المحلية", e);
    return Object.assign({}, fallback, {_offline:true});
  }
}
