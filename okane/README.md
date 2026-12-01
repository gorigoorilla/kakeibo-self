# 家のお金(夫婦用 振り分けアプリ)

## 入ってるファイル
| ファイル | 中身 |
|---|---|
| index.html | アプリ本体 |
| firebase-config.js | Firebaseの設定と、使える2人のGmail ← **ここだけ書き換える** |
| firestore.rules | 夫婦2人以外は読めへんようにする鍵 ← **Gmailを書き換えてFirebaseに貼る** |
| manifest.webmanifest / sw.js / icon-*.png | ホーム画面アイコン・アプリ化用 |

※ firebase-config.js が空のまま開くと「お試しモード」で動く(保存はされへん)。

## セットアップ手順
1. **Firebaseプロジェクトを作る**
   https://console.firebase.google.com →「プロジェクトを追加」(Googleアナリティクスはオフでええ)
2. **ウェブアプリを登録**
   プロジェクトの設定 → マイアプリ →「</>」→ 表示された `firebaseConfig` の中身を firebase-config.js に貼る
3. **Googleログインを有効化**
   Authentication → Sign-in method → Google → 有効にする
4. **GitHub Pagesのドメインを許可**
   Authentication → 設定 → 承認済みドメイン → `gorigoorilla.github.io` を追加
5. **データベースを作る**
   Firestore Database → データベースを作成(本番モード、リージョンは asia-northeast1 か 2)
6. **鍵(ルール)を貼る**
   Firestore → ルール → firestore.rules の中身を貼り付けて「公開」
   (Gmailアドレス2つは firebase-config.js と同じものにすること)
7. **GitHubに上げる**
   新しいリポジトリにこのフォルダの中身を全部入れて、Settings → Pages で公開
8. **スマホのホーム画面に追加**
   iPhone:Safariで開く → 共有ボタン →「ホーム画面に追加」
   Android:Chromeで開く → メニュー →「ホーム画面に追加」

初めてログインしたとき、サンプルの数字(28万・A銀行15万…)が入った状態で始まるから、タップして自分らの数字に書き換えてな。

## 使い方
- 後ろのカードをタップ → 手前に出てきて、下に内訳が出る
- 手前のカードをタップ → 口座の名前・使いみち・毎月入れる額を編集
- 内訳の行や「毎月の家のお金」の数字をタップ → 下から編集画面が出る → OK
- 金額は円で入れる(打つと勝手に3桁区切りになる)
- 「残り → 貯蓄へ」「まだ決めてない」、上の「使う/貯蓄へ」の図は自動計算
- どっちかが書き換えたら、もう1人のスマホにもすぐ反映される

## 更新したとき
アプリを直したら、sw.js の `okane-v6` を `okane-v7` みたいに数字を上げておくと、スマホ側も新しい版に切り替わる。
