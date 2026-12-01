// ① Firebaseコンソール →「プロジェクトの設定」→「マイアプリ」→ ウェブアプリの「SDK の設定と構成」
//    に出てくる firebaseConfig の中身を、下にそのまま貼り付けてな。
export const FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: ""
};

// ② 使える人のGoogleアカウント(Gmailアドレス)。夫婦2人分を書く。
//    ※ firestore.rules にも同じアドレスを書くこと(こっちが本当の鍵)
export const ALLOWED_EMAILS = [
  "your-address@gmail.com",
  "wife-address@gmail.com"
];
