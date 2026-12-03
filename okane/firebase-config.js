// ① Firebaseコンソール →「プロジェクトの設定」→「マイアプリ」→ ウェブアプリの「SDK の設定と構成」
//    に出てくる firebaseConfig の中身を、下にそのまま貼り付けてな。
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCskU3RnmnZ4oEELfa2JlRHulrZy96yG98",
  authDomain: "okane-e9abf.firebaseapp.com",
  projectId: "okane-e9abf",
  storageBucket: "okane-e9abf.firebasestorage.app",
  messagingSenderId: "677940337250",
  appId: "1:677940337250:web:64b4273f85baf3132d8f3b"
};

// ② 使える人のGoogleアカウント(Gmailアドレス)。夫婦2人分を書く。
//    ※ firestore.rules にも同じアドレスを書くこと(こっちが本当の鍵)
export const ALLOWED_EMAILS = [
  "your-address@gmail.com",
  "wife-address@gmail.com"
];
