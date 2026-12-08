/**
 * 予算管理 メール自動取込(Google Apps Script)
 *
 * ① 三井住友カード系(三井住友カード / Amazon Mastercard など)の
 *    「ご利用のお知らせ」メールを読み取って、予算管理アプリの「取込待ち」に送る。
 * ② Amazonの注文確認メールから「何を買ったか」を読み取って、アプリに送る。
 *    アプリ側で、同じ金額・近い日付のカード利用とくっつけて、商品名とカテゴリを自動で付ける。
 *
 * アプリ側で確認して「追加」したものだけが支出になる(勝手に登録はされへん)。
 * 設定するのは下の CONFIG だけ。セットアップ手順は gas/README.md を見てな。
 */

const CONFIG = {
  // 予算管理アプリ → 設定 →「メール自動取込」に出てるIDを貼る
  // (1回実行したら覚えるから、次にスクリプトを貼り直すときはここを書き換えんでもOK)
  UID: 'ここにアプリのIDを貼る',

  // Firebaseのプロジェクト(予算管理アプリのもの。基本さわらんでええ)
  PROJECT_ID: 'kakeibo-self',

  // 読みに行くメールの条件(Gmailの検索と同じ書き方)
  // in:anywhere … 迷惑メールフォルダに入ったものも読む
  // 送信元で絞ったうえで、DOMAIN で「本当にそこから来たか」を確認する
  CARD: {
    QUERY: 'in:anywhere from:vpass.ne.jp subject:ご利用のお知らせ',
    DOMAIN: 'vpass.ne.jp',
  },
  AMAZON: {
    QUERY: 'in:anywhere from:auto-confirm@amazon.co.jp',
    DOMAIN: 'amazon.co.jp',
  },
  // 発送済みメール(注文済みメールが来てへん注文もこっちで拾う)
  AMAZON_SHIP: {
    QUERY: 'in:anywhere from:amazon.co.jp subject:発送',
    DOMAIN: 'amazon.co.jp',
  },

  // メール本文の「ご利用カード:」に含まれる文字 → アプリでのカード名
  // 上から順に見て、最初に当てはまったものを使う
  CARD_MAP: [
    ['Amazon', 'Amazonカード'],
    ['Olive', 'Olive'],
    ['三井住友', '三井住友カード'],
  ],
};

/** 時間トリガーでこれを動かす(10分ごと) */
function importCardMails() {
  const props = PropertiesService.getScriptProperties();
  const a = scanNew('lastTime', CONFIG.CARD.QUERY, handleCardMessage);
  // Amazonは初めて動くときは2日前から(過去分は importPastMails で)
  if (!props.getProperty('lastTimeAmazon')) props.setProperty('lastTimeAmazon', String(Date.now() - 2 * 864e5));
  const b = scanNew('lastTimeAmazon', CONFIG.AMAZON.QUERY, handleAmazonMessage);
  if (!props.getProperty('lastTimeAmazonShip')) props.setProperty('lastTimeAmazonShip', String(Date.now() - 2 * 864e5));
  const c = scanNew('lastTimeAmazonShip', CONFIG.AMAZON_SHIP.QUERY, handleAmazonShipMessage);
  console.log('カード:送信 ' + a.sent + '件 / 飛ばした ' + a.skipped + '件  Amazon注文:送信 ' + b.sent + '件  Amazon発送:送信 ' + c.sent + '件');
}

/** 前回より後に届いたメールだけ処理する */
function scanNew(propKey, query, handler) {
  const props = PropertiesService.getScriptProperties();
  const lastTime = Number(props.getProperty(propKey) || 0);
  let newest = lastTime, sent = 0, skipped = 0;
  GmailApp.search(query + ' newer_than:7d', 0, 50).forEach(function (th) {
    // 同じ件名のメールは1スレッドにまとまるから、メール1通ずつ見る
    th.getMessages().forEach(function (msg) {
      const t = msg.getDate().getTime();
      if (t <= lastTime) return; // 前回までに処理済み
      if (t > newest) newest = t;
      const r = handler(msg);
      if (r === 'sent') sent++; else if (r !== 'dup') skipped++;
    });
  });
  props.setProperty(propKey, String(newest));
  return { sent: sent, skipped: skipped };
}

/* ───────── カード利用通知 ───────── */

/** 1通処理する。'sent' / 'dup' / 'fake' / 'skip' を返す */
function handleCardMessage(msg) {
  if (!isGenuine(msg, CONFIG.CARD.DOMAIN)) {
    console.warn('本物か確認できへんメールを飛ばした: ' + msg.getSubject() + ' / ' + msg.getFrom());
    return 'fake';
  }
  const item = parseCardMail(msg.getPlainBody());
  if (!item) return 'skip';
  return writeDoc('inbox', msg.getId(), {
    date: item.date, shop: item.shop, amount: item.amount, card: item.card, cardRaw: item.cardRaw,
    source: 'mail', receivedAt: msg.getDate().getTime(),
  }) ? 'sent' : 'dup';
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

  return {
    date: ymd(date[1], date[2], date[3]),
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

/* ───────── Amazon注文確認 ───────── */

function handleAmazonMessage(msg) {
  return handleAmazonAny(msg, 'order');
}
function handleAmazonShipMessage(msg) {
  return handleAmazonAny(msg, 'ship');
}
function handleAmazonAny(msg, kind) {
  if (!isGenuine(msg, CONFIG.AMAZON.DOMAIN)) {
    console.warn('本物か確認できへんAmazonメールを飛ばした: ' + msg.getSubject());
    return 'fake';
  }
  // 1通に注文が何件も入ってることがある(まとめて買ったとき)から、注文ごとに分けて送る
  const orders = parseAmazonMail(msg.getPlainBody(), msg.getSubject());
  if (!orders.length) return 'skip';
  const day = Utilities.formatDate(msg.getDate(), 'Asia/Tokyo', 'yyyy-MM-dd');
  orders.forEach(function (o, i) { mergeAmazon(o.orderId || (msg.getId() + '-' + i), o, day, kind, msg.getDate().getTime()); });
  return 'sent';
}

/**
 * 注文番号ごとに1つにまとめる(注文済みと発送済みで重複させへん)。
 * - まだ無い → 作る
 * - 同じ注文番号で金額も同じ → 商品名を合体して上書き
 * - 同じ注文番号で金額が違う(分けて発送されたとき)→ 「注文番号-金額」で別に持つ
 */
function mergeAmazon(orderId, o, day, kind, t) {
  let id = orderId;
  let cur = readDoc('amazon', id);
  if (cur && Number(cur.total) !== Number(o.total)) {
    id = orderId + '-' + o.total;
    cur = readDoc('amazon', id);
  }
  const items = (cur && cur.items || []).slice();
  o.items.forEach(function (x) { if (items.indexOf(x) < 0) items.push(x); });
  const data = {
    date: cur && cur.date && cur.date < day ? cur.date : day, // 早いほう(注文日)
    total: o.total, items: items.slice(0, 6), orderId: orderId,
    receivedAt: Math.max(Number(cur && cur.receivedAt) || 0, t),
  };
  const ship = kind === 'ship' ? day : (cur && cur.shipDate) || '';
  if (ship) data.shipDate = ship;
  upsertDoc('amazon', id, data);
}

/**
 * 注文確認メールから、注文ごとに 注文番号・合計金額・商品名 を抜き出す(配列で返す)。
 * Amazonはメールの形をちょくちょく変えるから、いくつかの書き方に対応させてある。
 */
function parseAmazonMail(body, subject) {
  const text = String(body || '').normalize('NFKC').replace(/\r/g, '');
  const lines = text.split('\n').map(function (l) { return l.trim(); });

  // 「注文番号」が出てくる行で区切る(1通に複数の注文が入ってることがある)
  const starts = [];
  lines.forEach(function (l, i) {
    if (/注文番号/.test(l) && /\d{3}-\d{7}-\d{7}/.test(l + ' ' + (lines[i + 1] || ''))) starts.push(i);
  });
  const sections = starts.length
    ? starts.map(function (st, k) { return lines.slice(st, k + 1 < starts.length ? starts[k + 1] : lines.length); })
    : [lines];

  const orders = [];
  sections.forEach(function (sec) {
    const orderId = ((sec.slice(0, 3).join(' ').match(/(\d{3}-\d{7}-\d{7})/)) || [])[1] || '';
    // 合計:「注文合計」「ご請求額」「お支払い金額」を優先、なければ「合計」
    let total = findAmount(sec, /(注文合計|ご請求額|ご請求金額|お支払い?金額|支払い合計)/) ||
                findAmount(sec, /(^|[^小])合計/);
    // 合計が書いてないメール(発送済みなど)は、商品ごとの金額を足す
    if (!total) {
      sec.forEach(function (l, i) {
        if (!/^(数量|個数)\s*[::]?\s*\d+/.test(l)) return;
        for (let j = i; j <= Math.min(sec.length - 1, i + 2); j++) {
          const m = sec[j].match(/[¥￥]\s*([\d,]+)|([\d,]+)\s*(?:円|JPY)/);
          if (m) { total += Number((m[1] || m[2]).replace(/,/g, '')) || 0; break; }
        }
      });
    }
    if (!total) return;
    const items = [];
    // 商品名は「・」「*」で始まる行か、「数量」の直前の行だけを拾う。
    // 商品名には「ギフト」「送料無料」とかが普通に入るから、言葉では弾かへん(URLと数字だけの行は除く)
    const add = function (s) {
      s = String(s || '').replace(/^[・*\-•]\s*/, '').replace(/\s+/g, ' ').trim();
      if (s.length < 3) return;
      if (/https?:|amazon\.co\.jp\//.test(s)) return;
      if (/^[\d,.\s¥円JPY]+$/.test(s)) return;
      if (/^(合計|小計|注文|数量|お届け|配送)/.test(s)) return;
      if (s.length > 120) s = s.slice(0, 120) + '…';
      if (items.indexOf(s) < 0) items.push(s);
    };
    sec.forEach(function (l, i) {
      if (/^(数量|個数)\s*[::]?\s*\d+/.test(l)) {
        for (let j = i - 1; j >= Math.max(0, i - 3); j--) { if (sec[j]) { add(sec[j]); break; } }
      }
      if (/^[・*•]\s*\S/.test(l)) add(l);
    });
    orders.push({ orderId: orderId, total: total, items: items });
  });

  // 注文が1件だけで商品名が取れんかったら、件名の「…」を使う
  if (orders.length === 1 && !orders[0].items.length) {
    const sm = String(subject || '').normalize('NFKC').match(/[「"“](.+?)[」"”]/);
    if (sm) orders[0].items.push(sm[1].replace(/\.{3}$|…$/, ''));
  }
  orders.forEach(function (o) { o.items = o.items.slice(0, 5); });
  return orders;
}

/** ラベルに合う行(か次の行)にある金額を返す。複数あれば最後のもの */
function findAmount(lines, labelRe) {
  let found = 0;
  lines.forEach(function (l, i) {
    if (!labelRe.test(l)) return;
    const cand = (l + ' ' + (lines[i + 1] || '')).match(/[¥￥]\s*([\d,]+)|([\d,]+)\s*(?:円|JPY)/);
    if (cand) found = Number((cand[1] || cand[2]).replace(/,/g, '')) || found;
  });
  return found;
}

/* ───────── 共通 ───────── */

function ymd(y, m, d) { return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2); }

/** アプリのID。コードに書いてあればそれを覚えて、無ければ前に覚えたものを使う */
function getUid() {
  const props = PropertiesService.getScriptProperties();
  if (CONFIG.UID && CONFIG.UID.indexOf('ここに') !== 0) {
    props.setProperty('UID', CONFIG.UID);
    return CONFIG.UID;
  }
  const saved = props.getProperty('UID');
  if (!saved) throw new Error('CONFIG.UID にアプリのIDを貼ってな');
  return saved;
}

/**
 * 本当にその送信元から来たメールかを、受信時の認証結果(DKIM/SPF)で確認する。
 * 迷惑メールフォルダには「送信元を偽った詐欺メール」も入るから、ここは必ず通す。
 */
function isGenuine(msg, domain) {
  const raw = msg.getRawContent();
  const end = raw.search(/\r?\n\r?\n/);
  const head = raw.slice(0, end > 0 ? end : 20000);
  const auth = (head.match(/^Authentication-Results:[\s\S]*?(?=\r?\n\S|(?![\s\S]))/gim) || []).join(' ').replace(/\s+/g, ' ');
  const d = domain.replace(/\./g, '\\.');
  // ドメインの後ろに別の文字が続く「vpass.ne.jp.evil.com」みたいなのは弾く
  const dkim = new RegExp('dkim=pass[^;]*header\\.(?:d|i)=@?(?:[\\w-]+\\.)*' + d + '(?![\\w.-])', 'i').test(auth);
  const spf = new RegExp('spf=pass[^;]*smtp\\.mailfrom=(?:[^;\\s@]*@)?(?:[\\w-]+\\.)*' + d + '(?![\\w.-])', 'i').test(auth);
  return dkim || spf;
}

/** Firestore の users/{UID}/{col}/{id} に書く。同じIDは二重に入らへん(falseを返す) */
function writeDoc(col, id, data) {
  const url = 'https://firestore.googleapis.com/v1/projects/' + CONFIG.PROJECT_ID +
    '/databases/(default)/documents/users/' + getUid() + '/' + col + '?documentId=' + encodeURIComponent(id);
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      // GAS側のプロジェクトやなく、予算管理のFirebaseプロジェクトで処理してもらう
      'X-Goog-User-Project': CONFIG.PROJECT_ID,
    },
    payload: JSON.stringify({ fields: toFields(data) }),
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code === 200) return true;
  if (code === 409) return false; // もう入ってる
  throw new Error('Firestoreへの書き込み失敗 ' + code + ': ' + res.getContentText());
}

/** Firestore の users/{UID}/{col}/{id} を読む(無ければ null) */
function readDoc(col, id) {
  const url = 'https://firestore.googleapis.com/v1/projects/' + CONFIG.PROJECT_ID +
    '/databases/(default)/documents/users/' + getUid() + '/' + col + '/' + encodeURIComponent(id);
  const res = UrlFetchApp.fetch(url, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': CONFIG.PROJECT_ID },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() === 404) return null;
  if (res.getResponseCode() !== 200) throw new Error('Firestoreの読み込み失敗 ' + res.getResponseCode());
  const f = JSON.parse(res.getContentText()).fields || {};
  const val = function (v) {
    if (!v) return null;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('stringValue' in v) return v.stringValue;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(val);
    return null;
  };
  const o = {};
  Object.keys(f).forEach(function (k) { o[k] = val(f[k]); });
  return o;
}

/** Firestore の users/{UID}/{col}/{id} に書く。あれば上書き */
function upsertDoc(col, id, data) {
  const url = 'https://firestore.googleapis.com/v1/projects/' + CONFIG.PROJECT_ID +
    '/databases/(default)/documents/users/' + getUid() + '/' + col + '/' + encodeURIComponent(id);
  const res = UrlFetchApp.fetch(url, {
    method: 'patch',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': CONFIG.PROJECT_ID },
    payload: JSON.stringify({ fields: toFields(data) }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error('Firestoreへの書き込み失敗 ' + res.getResponseCode() + ': ' + res.getContentText());
}

function toFields(obj) {
  const f = {};
  Object.keys(obj).forEach(function (k) { f[k] = toValue(obj[k]); });
  return f;
}
function toValue(v) {
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  return { stringValue: String(v == null ? '' : v) };
}

/**
 * 過去の分をまとめて取り込む(手で実行)。
 * FROM の日付以降のメールが対象。変えたらどこまで遡るか変えられる。同じメールは二重に入らへん。
 * ※ 通知メールをオンにする前の分はメールが無いから、アプリの「カード明細のCSVを読み込む」で入れてな
 */
function importPastMails() {
  const FROM = '2026/11/01';
  const after = Utilities.formatDate(new Date(new Date(FROM).getTime() - 864e5), 'Asia/Tokyo', 'yyyy/MM/dd');
  [['カード', CONFIG.CARD.QUERY, handleCardMessage], ['Amazon注文', CONFIG.AMAZON.QUERY, handleAmazonMessage], ['Amazon発送', CONFIG.AMAZON_SHIP.QUERY, handleAmazonShipMessage]].forEach(function (job) {
    let sent = 0, dup = 0, fake = 0, skip = 0, start = 0;
    while (true) {
      const threads = GmailApp.search(job[1] + ' after:' + after, start, 100);
      if (!threads.length) break;
      threads.forEach(function (th) {
        th.getMessages().forEach(function (msg) {
          const r = job[2](msg);
          if (r === 'sent') sent++; else if (r === 'dup') dup++; else if (r === 'fake') fake++; else skip++;
        });
      });
      start += threads.length;
      if (threads.length < 100) break;
    }
    console.log(job[0] + ' ' + FROM + '以降:送信 ' + sent + '件 / 送信済み ' + dup + '件 / 偽物っぽい ' + fake + '件 / 読めんかった ' + skip + '件');
  });
}

/* ───────── 確認用 ───────── */

/** 最新の利用通知メールを1通読んで、解析結果をログに出す(送信はせえへん) */
function testLatestMail() {
  dumpLatest(CONFIG.CARD, function (m) { return parseCardMail(m.getPlainBody()); }, 600);
}

/** 最新のAmazon注文メールを1通読んで、解析結果をログに出す(送信はせえへん) */
function testLatestAmazon() {
  dumpLatest(CONFIG.AMAZON, function (m) { return parseAmazonMail(m.getPlainBody(), m.getSubject()); }, 1500);
}

/** 最新のAmazon発送メールを1通読んで、解析結果をログに出す(送信はせえへん) */
function testLatestShipment() {
  dumpLatest(CONFIG.AMAZON_SHIP, function (m) { return parseAmazonMail(m.getPlainBody(), m.getSubject()); }, 1500);
}

function dumpLatest(conf, parse, len) {
  const th = GmailApp.search(conf.QUERY, 0, 1);
  if (!th.length) { console.log('該当メールなし'); return; }
  const msgs = th[0].getMessages();
  const last = msgs[msgs.length - 1];
  console.log('--- 件名 --- ' + last.getSubject());
  console.log('--- 本物チェック --- ' + (isGenuine(last, conf.DOMAIN) ? 'OK' : 'NG(認証が確認できへん)'));
  console.log('--- 本文(先頭' + len + '文字) ---\n' + last.getPlainBody().slice(0, len));
  console.log('--- 解析結果 ---\n' + JSON.stringify(parse(last), null, 2));
}

/** 書き込みテスト:ダミーを1件アプリに送る(アプリで「スキップ」して消してな) */
function testWriteDummy() {
  writeDoc('inbox', 'test-' + Date.now(), {
    date: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd'),
    shop: 'テスト送信(スキップしてな)', amount: 1, card: '', cardRaw: '', source: 'mail', receivedAt: Date.now(),
  });
  console.log('送ったで。アプリのホームに「取込待ちが1件」が出たら成功');
}

/** 10分ごとの自動実行をセット(1回だけ実行すればOK) */
function setupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'importCardMails') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('importCardMails').timeBased().everyMinutes(10).create();
  // 初回は「今から後」のメールだけ取る(過去分をドバッと入れへんように)
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('lastTime')) props.setProperty('lastTime', String(Date.now()));
  if (!props.getProperty('lastTimeAmazon')) props.setProperty('lastTimeAmazon', String(Date.now()));
  if (!props.getProperty('lastTimeAmazonShip')) props.setProperty('lastTimeAmazonShip', String(Date.now()));
  getUid();
  console.log('10分ごとに動くようにしたで');
}
