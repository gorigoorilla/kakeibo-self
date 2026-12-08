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
  // in:anywhere … 迷惑メールフォルダに入ったものも読む
  // 送信元を vpass.ne.jp に絞って、さらに下の SENDER_DOMAIN で「本物か」を確認する
  QUERY: 'in:anywhere from:vpass.ne.jp subject:ご利用のお知らせ',
  SENDER_DOMAIN: 'vpass.ne.jp',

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

  const threads = GmailApp.search(CONFIG.QUERY + ' newer_than:7d', 0, 50);
  threads.forEach(function (th) {
    // 同じ件名のメールは1スレッドにまとまるから、メール1通ずつ見る
    th.getMessages().forEach(function (msg) {
      const t = msg.getDate().getTime();
      if (t <= lastTime) return; // 前回までに処理済み
      if (t > newest) newest = t;

      const r = handleMessage(msg);
      if (r === 'sent') sent++; else if (r !== 'dup') skipped++;
    });
  });

  props.setProperty('lastTime', String(newest));
  console.log('送信 ' + sent + '件 / 飛ばした ' + skipped + '件');
}

/** 1通処理する。'sent' / 'dup' / 'fake' / 'skip' を返す */
function handleMessage(msg) {
  if (!isGenuine(msg)) {
    console.warn('本物か確認できへんメールを飛ばした: ' + msg.getSubject() + ' / ' + msg.getFrom());
    return 'fake';
  }
  const item = parseCardMail(msg.getPlainBody());
  if (!item) return 'skip';
  item.receivedAt = msg.getDate().getTime();
  return writeInbox(msg.getId(), item) ? 'sent' : 'dup';
}

/**
 * 本当に三井住友カードから来たメールかを、受信時の認証結果(DKIM/SPF)で確認する。
 * 迷惑メールフォルダには「送信元を偽った詐欺メール」も入るから、ここは必ず通す。
 */
function isGenuine(msg) {
  const raw = msg.getRawContent();
  const head = raw.slice(0, raw.search(/\r?\n\r?\n/) > 0 ? raw.search(/\r?\n\r?\n/) : 20000);
  const auth = (head.match(/^Authentication-Results:[\s\S]*?(?=\r?\n\S|(?![\s\S]))/gim) || []).join(' ').replace(/\s+/g, ' ');
  const d = CONFIG.SENDER_DOMAIN.replace(/\./g, '\\.');
  // ドメインの後ろに別の文字が続く「vpass.ne.jp.evil.com」みたいなのは弾く
  const dkim = new RegExp('dkim=pass[^;]*header\\.(?:d|i)=@?(?:[\\w-]+\\.)*' + d + '(?![\\w.-])', 'i').test(auth);
  const spf = new RegExp('spf=pass[^;]*smtp\\.mailfrom=(?:[^;\\s@]*@)?(?:[\\w-]+\\.)*' + d + '(?![\\w.-])', 'i').test(auth);
  return dkim || spf;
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

/**
 * 過去の分をまとめて取り込む(1回だけ手で実行)。
 * FROM の日付以降のメールが対象。変えたらどこまで遡るか変えられる。同じメールは二重に入らへん。
 * ※ 通知メールをオンにする前の分はメールが無いから、アプリの「カード明細のCSVを読み込む」で入れてな
 */
function importPastMails() {
  const FROM = '2026/11/01';
  const after = Utilities.formatDate(new Date(new Date(FROM).getTime() - 864e5), 'Asia/Tokyo', 'yyyy/MM/dd');
  let sent = 0, dup = 0, fake = 0, skip = 0, start = 0;
  while (true) {
    const threads = GmailApp.search(CONFIG.QUERY + ' after:' + after, start, 100);
    if (!threads.length) break;
    threads.forEach(function (th) {
      th.getMessages().forEach(function (msg) {
        const r = handleMessage(msg);
        if (r === 'sent') sent++; else if (r === 'dup') dup++; else if (r === 'fake') fake++; else skip++;
      });
    });
    start += threads.length;
    if (threads.length < 100) break;
  }
  console.log(FROM + '以降:送信 ' + sent + '件 / 送信済み ' + dup + '件 / 偽物っぽい ' + fake + '件 / 読めんかった ' + skip + '件');
}

/* ───────── 確認用 ───────── */

/** ① まずこれを実行:最新の利用通知メールを1通読んで、解析結果をログに出す(送信はせえへん) */
function testLatestMail() {
  const th = GmailApp.search(CONFIG.QUERY, 0, 1);
  if (!th.length) { console.log('該当メールなし。QUERY を見直してな'); return; }
  const msgs = th[0].getMessages();
  const last = msgs[msgs.length - 1];
  const body = last.getPlainBody();
  console.log('--- 本物チェック --- ' + (isGenuine(last) ? 'OK' : 'NG(認証が確認できへん)'));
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
