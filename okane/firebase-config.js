// ① Firebaseコンソール →「プロジェクトの設定」→「マイアプリ」→ ウェブアプリの「SDK の設定と構成」
//    に出てくる firebaseConfig の中身を、下にそのまま貼り付けてな。
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyClpOZHB793lJ9zU_fajlUwEn29GbcZ_Os",
  authDomain: "okane-ccdfb.firebaseapp.com",
  projectId: "okane-ccdfb",
  storageBucket: "okane-ccdfb.firebasestorage.app",
  messagingSenderId: "1056857861219",
  appId: "1:1056857861219:web:0e7fb6bcb10e3b39e19c56"
};

// ② 使える人のGoogleアカウント(Gmailアドレス)。夫婦2人分を書く。
//    ※ firestore.rules にも同じアドレスを書くこと(こっちが本当の鍵)
export const ALLOWED_EMAILS = [
  "gohgoh0702@gmail.com",
  "meexbell.323@gmail.com"
];
