// 予算管理ウィジェット(Scriptable用)
// 小(2×2)と中(4×2)の両方に対応。ウィジェットをタップすると予算管理アプリが開く。
//
// ↓ GASのウェブアプリのURLの最後に ?t=合言葉 を付けたものを貼る
const API_URL = "ここにGASのURLを貼る";
const APP_URL = "https://gorigoorilla.github.io/kakeibo-self/";

// ─── 色(アプリと同じ) ───
const C = {
  bg: new Color("#0b0c0e"),
  sur: new Color("#1c1f24"),
  acc: new Color("#c8f560"),
  red: new Color("#ff6b81"),
  yellow: new Color("#ffc857"),
  t1: new Color("#f3f4f6"),
  t2: new Color("#a3a9b5"),
  t3: new Color("#646b78"),
};

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "kakeibo-widget-cache.json");

async function load() {
  try {
    const req = new Request(API_URL);
    req.timeoutInterval = 20;
    const d = await req.loadJSON();
    if (d.error) throw new Error(d.error === "forbidden" ? "合言葉(?t=)が違うみたい" : d.error);
    fm.writeString(cachePath, JSON.stringify(d));
    return { d, stale: false };
  } catch (e) {
    // 電波が悪いときは、前回の数字を出す
    if (fm.fileExists(cachePath)) return { d: JSON.parse(fm.readString(cachePath)), stale: true };
    return { d: null, err: String(e) };
  }
}

const yen = (n) => "¥" + Math.round(Math.abs(n)).toLocaleString("ja-JP");

function bar(width, height, ratio, color) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const r = height / 2;
  const track = new Path();
  track.addRoundedRect(new Rect(0, 0, width, height), r, r);
  ctx.addPath(track);
  ctx.setFillColor(C.sur);
  ctx.fillPath();
  const w = Math.max(0, Math.min(1, ratio)) * width;
  if (w > 0) {
    const fill = new Path();
    fill.addRoundedRect(new Rect(0, 0, Math.max(w, height), height), r, r);
    ctx.addPath(fill);
    ctx.setFillColor(color);
    ctx.fillPath();
  }
  return ctx.getImage();
}

function text(stack, s, size, color, weight = "regular") {
  const t = stack.addText(s);
  t.font = weight === "bold" ? Font.boldSystemFont(size) : weight === "heavy" ? Font.heavyRoundedSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.minimumScaleFactor = 0.6;
  t.lineLimit = 1;
  return t;
}

function badge(stack, icon, label, n, color) {
  const row = stack.addStack();
  row.centerAlignContent();
  text(row, icon + " " + label, 11, C.t2);
  row.addSpacer();
  text(row, n + "件", 13, n > 0 ? color : C.t3, "bold");
}

async function build() {
  const { d, stale, err } = await load();
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.url = APP_URL;
  w.setPadding(14, 14, 14, 14);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

  if (!d) {
    text(w, "予算管理", 12, C.t3, "bold");
    w.addSpacer(6);
    text(w, API_URL.startsWith("ここに") ? "スクリプトにURLを貼ってな" : "読み込めへんかった", 12, C.t2);
    if (!API_URL.startsWith("ここに")) {
      w.addSpacer(4);
      const e = w.addText(String(err || "").slice(0, 120));
      e.font = Font.systemFont(9);
      e.textColor = C.t3;
      e.lineLimit = 4;
    }
    return w;
  }

  const hasBudget = d.budget > 0;
  const over = d.remain < 0;
  const ratioLeft = hasBudget ? d.remain / d.budget : 0;
  const barColor = over ? C.red : d.pct >= 80 ? C.yellow : C.acc;
  const family = config.widgetFamily || "medium";

  const main = w.addStack();
  main.layoutHorizontally();

  // 左:今月の残り
  const left = main.addStack();
  left.layoutVertically();
  text(left, d.month + (over ? "の超過" : "の残り"), 11, C.t3, "bold");
  left.addSpacer(2);
  text(left, hasBudget ? (over ? "-" : "") + yen(d.remain) : yen(d.used), family === "small" ? 26 : 30, over ? C.red : C.t1, "heavy");
  left.addSpacer(8);
  const barW = family === "small" ? 130 : 150;
  left.addImage(bar(barW, 6, ratioLeft, barColor)).imageSize = new Size(barW, 6);
  left.addSpacer(6);
  text(left, hasBudget ? "使用 " + yen(d.used) + " / " + yen(d.budget) : "予算は未設定", 10, C.t2);
  if (hasBudget && !over && d.perDay > 0) text(left, "1日あたり " + yen(d.perDay) + "(残り" + d.daysLeft + "日)", 10, C.t3);
  if (d.hesoPending > 0) text(left, "🐷 送るもの " + yen(d.hesoPending) + " まだ！", 10, C.red, "bold");

  // 右:取込待ち・未分類(中サイズのみ)
  if (family !== "small") {
    main.addSpacer(14);
    const right = main.addStack();
    right.layoutVertically();
    right.size = new Size(105, 0);
    right.addSpacer();
    badge(right, "📩", "取込待ち", d.inbox, C.acc);
    right.addSpacer(8);
    badge(right, "❓", "未分類", d.uncat, C.yellow);
    right.addSpacer();
  } else if (d.inbox > 0) {
    left.addSpacer(4);
    text(left, "📩 取込待ち " + d.inbox + "件", 10, C.acc, "bold");
  }

  w.addSpacer();
  const foot = w.addStack();
  foot.addSpacer();
  text(foot, (stale ? "前回 " : "") + d.updated + " 更新", 9, C.t3);
  return w;
}

const widget = await build();
if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
