/**
 * 予算管理 ウィジェット用の窓口(Google Apps Script)
 *
 * iPhoneの「Scriptable」ウィジェットが、ここに「今月どう?」って聞きにくる。
 * 合言葉(トークン)付きのURLでしか答えへんようにしてある。
 *
 * mail-import.gs と同じGASプロジェクトに、ファイルを追加して貼ってな(UIDはそっちの設定を使う)。
 * セットアップ手順は gas/README.md の「ウィジェット」を見てな。
 */

/** ① 最初に1回だけ実行:合言葉を作ってログに出す */
function setupWidget() {
  const props = PropertiesService.getScriptProperties();
  let t = props.getProperty('WIDGET_TOKEN');
  if (!t) {
    t = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('WIDGET_TOKEN', t);
  }
  widgetUid(); // UIDが分かるか確認
  console.log('合言葉: ' + t);
  console.log('このあと「デプロイ → 新しいデプロイ → ウェブアプリ」で出てきたURLの最後に ?t=' + t + ' を付けたものを、Scriptableに貼ってな');
  console.log('今の中身(テスト): ' + JSON.stringify(widgetData()));
}

/** ウィジェットから呼ばれる */
function doGet(e) {
  const t = PropertiesService.getScriptProperties().getProperty('WIDGET_TOKEN');
  if (!t || !e || !e.parameter || e.parameter.t !== t) {
    return json({ error: 'forbidden' });
  }
  try {
    return json(widgetData());
  } catch (err) {
    return json({ error: String(err && err.message || err) });
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** 今月の予算・使った額・取込待ち・未分類を数える */
function widgetData() {
  const now = new Date();
  const y = Number(Utilities.formatDate(now, 'Asia/Tokyo', 'yyyy'));
  const m = Number(Utilities.formatDate(now, 'Asia/Tokyo', 'M')) - 1; // アプリと同じく0始まり
  const d = Number(Utilities.formatDate(now, 'Asia/Tokyo', 'd'));
  const lastDay = new Date(y, m + 1, 0).getDate();

  const settings = fsGet('meta/settings');
  // 給料が入ってる月は「手取り − 家に入れる分 − 固定費 − へそくり」が使ってOK
  const payMap = (settings && settings.pay) || {};
  let pay = payMap[y + '-' + ('0' + (m + 1)).slice(-2)];

  const hasPay = pay && num(pay.take) > 0;
  const fixed = ((settings && settings.fixedExp) || []).filter(function (f) {
    return f.freq === 'monthly' || (f.freq === 'yearly' && num(f.month) === m + 1);
  }).reduce(function (a, f) { return a + num(f.amount); }, 0);
  const allocSum = hasPay && pay.alloc ? Object.keys(pay.alloc).reduce(function (a, k) { return a + num(pay.alloc[k]); }, 0) : 0;
  const budget = hasPay
    ? (pay.alloc ? allocSum : Math.max(0, num(pay.take) - num(pay.home) - fixed - num(pay.heso)))
    : num(settings && settings.totalBudget);
  let hesoPending = 0;
  Object.keys(payMap).forEach(function (k) {
    const p = payMap[k];
    if (p && num(p.heso) > 0 && !p.hesoSent) hesoPending += num(p.heso);
  });
  // 家に入れる分(今月でまだのもの)
  if (hasPay && pay.alloc && num(pay.home) > 0 && !pay.homeSent) hesoPending += num(pay.home);
  // 固定費で「送ったチェック」をオンにしたもの(今月分でまだのもの)
  const sentNow = ((settings && settings.sent) || {})[y + '-' + ('0' + (m + 1)).slice(-2)] || {};
  ((settings && settings.fixedExp) || []).forEach(function (f) {
    if (!f.sendCheck || sentNow[f.name]) return;
    if (f.freq === 'monthly' || (f.freq === 'yearly' && num(f.month) === m + 1)) hesoPending += num(f.amount);
  });

  const recs = fsQuery('records', [['year', y], ['month', m]]);
  let used = 0, uncat = 0;
  recs.forEach(function (r) {
    if (hasPay && r.isFixed) return; // 固定費は使ってOKから先に引いてある
    // 家計からもらう分(kakei)は自分の予算から外す
    used += num(r.amount) - Math.max(0, Math.min(num(r.kakei), num(r.amount)));
    if (r.cat === '未分類') uncat++;
  });
  const inbox = fsCount('inbox');
  const remain = budget - used;
  const daysLeft = lastDay - d + 1; // 今日を含む
  return {
    month: (m + 1) + '月',
    budget: budget,
    used: used,
    remain: remain,
    pct: budget > 0 ? Math.round(used / budget * 100) : null,
    perDay: budget > 0 && remain > 0 ? Math.floor(remain / daysLeft) : 0,
    daysLeft: daysLeft,
    inbox: inbox,
    uncat: uncat,
    hesoPending: hesoPending,
    updated: Utilities.formatDate(now, 'Asia/Tokyo', 'HH:mm'),
  };
}

/* ───────── Firestore の読み取り(REST) ───────── */

const WIDGET_PROJECT_ID = 'kakeibo-self';

/** アプリのID。コード.gs の設定 → 前に覚えたもの、の順で探す */
function widgetUid() {
  if (typeof getUid === 'function') return getUid();
  if (typeof CONFIG !== 'undefined' && CONFIG.UID && CONFIG.UID.indexOf('ここに') !== 0) return CONFIG.UID;
  const saved = PropertiesService.getScriptProperties().getProperty('UID');
  if (saved) return saved;
  throw new Error('アプリのIDが見つからへん。コード.gs の UID: の行にIDが入ってるか確認してな');
}

function fsBase() {
  return 'https://firestore.googleapis.com/v1/projects/' + WIDGET_PROJECT_ID + '/databases/(default)/documents/users/' + widgetUid();
}
function fsFetch(url, opt) {
  opt = opt || {};
  opt.muteHttpExceptions = true;
  opt.headers = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': WIDGET_PROJECT_ID };
  const res = UrlFetchApp.fetch(url, opt);
  if (res.getResponseCode() === 404) return null;
  if (res.getResponseCode() !== 200) throw new Error('Firestore ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  return JSON.parse(res.getContentText());
}
function fsGet(path) {
  const r = fsFetch(fsBase() + '/' + path);
  return r ? fromFields(r.fields || {}) : null;
}
function fsQuery(col, eqs) {
  const filters = eqs.map(function (e) {
    return { fieldFilter: { field: { fieldPath: e[0] }, op: 'EQUAL', value: { integerValue: String(e[1]) } } };
  });
  const body = { structuredQuery: { from: [{ collectionId: col }], where: { compositeFilter: { op: 'AND', filters: filters } } } };
  const r = fsFetch(fsBase() + ':runQuery', { method: 'post', contentType: 'application/json', payload: JSON.stringify(body) }) || [];
  return r.filter(function (x) { return x.document; }).map(function (x) { return fromFields(x.document.fields || {}); });
}
function fsCount(col) {
  let n = 0, token = '';
  do {
    const r = fsFetch(fsBase() + '/' + col + '?pageSize=300&mask.fieldPaths=date' + (token ? '&pageToken=' + encodeURIComponent(token) : ''));
    if (!r) break;
    n += (r.documents || []).length;
    token = r.nextPageToken || '';
  } while (token);
  return n;
}
function fromFields(f) {
  const o = {};
  Object.keys(f).forEach(function (k) { o[k] = fromValue(f[k]); });
  return o;
}
function fromValue(v) {
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
  return null;
}
function num(x) { return Number(x) || 0; }
