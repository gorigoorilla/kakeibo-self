/**
 * 予算管理 メール自動取込(Google Apps Script)
 *
 * 三井住友カード系(三井住友カード / Amazon Mastercard など)の
 * 「ご利用のお知らせ」メールを読み取って、予算管理アプリの「取込待ち」に送る。
 * アプリ側で確認して「追加」したものだけが支出になる(勝手に登録はされへん)。
 *
 * 設定するのは下の CONFIG だけ。セットアップ手順は gas/README.md を見てな。
 */

const CONFIG = {
  // 予算管理アプリ → 設定 →「メール自動取込」に出てるIDを貼る
  UID: 'ここにアプリのIDを貼る',

  // Firebaseのプロジェクト(予算管理アプリのもの。基本さわらんでええ)
  PROJECT_ID: 'kakeibo-self',

  // 読みに行くメールの条件(Gmailの検索と同じ書き方)
  // 送信元を vpass.ne.jp に絞ってるのは、同じ件名の詐欺メールを拾わんため
  QUERY: 'from:vpass.ne.jp subject:ご利用のお知らせ newer_than:7d',

  // メール本文の「ご利用カード:」に含まれる文字 → アプリでのカード名
  // 上から順に見て、最初に当てはまったものを使う
  CARD_MAP: [
    ['Amazon', 'Amazonカード'],
    ['三井住友', '三井住友カード'],
    ['Olive', '三井住友カード'],
  ],
};

/** 時間トリガーでこれを動かす(10分ごとがおすすめ) */
function importCardMails() {
  if (!CONFIG.UID || CONFIG.UID.indexOf('ここに') === 0) {
    throw new Error('CONFIG.UID にアプリのIDを貼ってな');
  }
  const props = PropertiesService.getScriptProperties();
  const lastTime = Number(props.getProperty('lastTime') || 0);
  let newest = lastTime;
  let sent = 0, skipped = 0;

  const threads = GmailApp.search(CONFIG.QUERY, 0, 50);
  threads.forEach(function (th) {
    // 同じ件名のメールは1スレッドにまとまるから、メール1通ずつ見る
    th.getMessages().forEach(function (msg) {
      const t = msg.getDate().getTime();
      if (t <= lastTime) return; // 前回までに処理済み
      if (t > newest) newest = t;

      const item = parseCardMail(msg.getPlainBody());
      if (!item) { skipped++; return; }
      item.receivedAt = t;
      if (writeInbox(msg.getId(), item)) sent++;
    });
  });

  props.setProperty('lastTime', String(newest));
  console.log('送信 ' + sent + '件 / 読めんかった ' + skipped + '件');
}

/** 本文から 日付・店名・金額・カード を抜き出す。読めんかったら null */
function parseCardMail(body) {
  const text = String(body || '').normalize('NFKC');
  const pick = function (re) { const m = text.match(re); return m ? m[1].trim() : ''; };

  const date = text.match(/利用日\s*[::]\s*(\d{4})[\/.\-年](\d{1,2})[\/.\-月](\d{1,2})/);
  const shop = pick(/(?:ご利用先店名|利用先店名|ご利用先|利用先)\s*[::]\s*(.+)/);
  const amount = pick(/利用金額\s*[::]\s*([\d,]+)\s*円/);
  const kind = pick(/利用取引\s*[::]\s*(.+)/);
  const cardRaw = pick(/ご利用カード\s*[::]\s*(.+)/);

  if (!date || !amount) return null;
  // 取消・返品は取り込まへん(アプリで手で直してな)
  if (/取消|返品|キャンセル/.test(kind)) return null;

  const ymd = date[1] + '-' + ('0' + date[2]).slice(-2) + '-' + ('0' + date[3]).slice(-2);
  return {
    date: ymd,
    shop: shop,
    amount: Number(amount.replace(/,/g, '')),
    card: mapCard(cardRaw),
    cardRaw: cardRaw,
  };
}

function mapCard(raw) {
  for (let i = 0; i < CONFIG.CARD_MAP.length; i++) {
    if (raw.indexOf(CONFIG.CARD_MAP[i][0]) >= 0) return CONFIG.CARD_MAP[i][1];
  }
  return raw || '';
}

/** Firestore の users/{UID}/inbox/{メールID} に書く。同じメールは二重に入らへん */
function writeInbox(msgId, item) {
  const url = 'https://firestore.googleapis.com/v1/projects/' + CONFIG.PROJECT_ID +
    '/databases/(default)/documents/users/' + CONFIG.UID + '/inbox?documentId=' + encodeURIComponent(msgId);
  const payload = {
    fields: {
      date: { stringValue: item.date },
      shop: { stringValue: item.shop },
      amount: { integerValue: String(item.amount) },
      card: { stringValue: item.card },
      cardRaw: { stringValue: item.cardRaw },
      source: { stringValue: 'mail' },
      receivedAt: { integerValue: String(item.receivedAt) },
    },
  };
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      // GAS側のプロジェクトやなく、予算管理のFirebaseプロジェクトで処理してもらう
      'X-Goog-User-Project': CONFIG.PROJECT_ID,
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code === 200) return true;
  if (code === 409) return false; // もう入ってる
  throw new Error('Firestoreへの書き込み失敗 ' + code + ': ' + res.getContentText());
}

/* ───────── 確認用 ───────── */

/** ① まずこれを実行:最新の利用通知メールを1通読んで、解析結果をログに出す(送信はせえへん) */
function testLatestMail() {
  const th = GmailApp.search(CONFIG.QUERY, 0, 1);
  if (!th.length) { console.log('該当メールなし。QUERY を見直してな'); return; }
  const msgs = th[0].getMessages();
  const body = msgs[msgs.length - 1].getPlainBody();
  console.log('--- 本文(先頭600文字) ---\n' + body.slice(0, 600));
  console.log('--- 解析結果 ---\n' + JSON.stringify(parseCardMail(body), null, 2));
}

/** ② 書き込みテスト:ダミーを1件アプリに送る(アプリで「スキップ」して消してな) */
function testWriteDummy() {
  writeInbox('test-' + Date.now(), {
    date: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd'),
    shop: 'テスト送信(スキップしてな)', amount: 1, card: '', cardRaw: '', receivedAt: Date.now(),
  });
  console.log('送ったで。アプリのホームに「メールから1件」が出たら成功');
}

/** ③ 10分ごとの自動実行をセット(1回だけ実行すればOK) */
function setupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'importCardMails') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('importCardMails').timeBased().everyMinutes(10).create();
  // 初回は「今から後」のメールだけ取る(過去分をドバッと入れへんように)
  PropertiesService.getScriptProperties().setProperty('lastTime', String(Date.now()));
  console.log('10分ごとに動くようにしたで');
}
