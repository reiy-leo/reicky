import { listen } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { currentMonitor, getCurrentWindow, LogicalSize, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { hasRenderable, lineEnd, loadRender, onRenderChange, renderText, toggleTodo } from "./render";
import { save } from "@tauri-apps/plugin-dialog";
import { api, colorOf, COLORS, inkOf, paperOf, type Note } from "./api";
import { isDark, onThemeChange, setThemeMode, themeMode, type ThemeMode } from "./theme";
import { onLangChange, t } from "./i18n";
import { $, applyI18n, hideTip } from "./common";
const editor = $<HTMLTextAreaElement>("editor");
const pathsEl = $<HTMLUListElement>("paths");
const view = $("view");
const statusEl = $("status");
const palette = $("palette");
const swatches = $("swatches");
const shapeIcon = $("shape-icon");

const win = getCurrentWindow();
const isMain = win.label === "main";
const noteParam = new URLSearchParams(location.search).get("note");
let note: Note | undefined;

// ---------- 状态提示 ----------
let statusTimer: number | undefined;
function flash(msg: string) {
  statusEl.textContent = msg;
  clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => (statusEl.textContent = ""), 2200);
}

// ---------- 文案 ----------
function applyTexts() {
  editor.placeholder = t.placeholder;
  applyI18n();
  renderThemeOpts();
  renderSwatches();
  updateShapeTitle();
  renderPin();
  if (note) renderPaths();
}

// ---------- 渲染贴纸 ----------
const ICON_DIR = '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>';
const ICON_FILE = '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5" /></svg>';

function renderPaths() {
  if (!note) return;
  const n = note;
  pathsEl.replaceChildren(
    ...n.paths.map((p) => {
      const li = document.createElement("li");
      li.className = "path";
      const base = p.split(/[\\/]/).filter(Boolean).pop() ?? p;
      // 没有扩展名的当作文件夹（只是图标提示，不读磁盘）
      const isDir = !/\.[^.]+$/.test(base) || p.endsWith("/") || p.endsWith("\\");
      const name = document.createElement("span");
      name.className = "path-name";
      name.innerHTML = isDir ? ICON_DIR : ICON_FILE;
      name.append(base);
      name.dataset.tip = `${p}\n${t.pathTip}`;
      name.addEventListener("click", (e) => {
        const run = e.altKey ? revealItemInDir(p) : openPath(p);
        run.catch((err) => flash(t.openFailed(err)));
      });
      const rm = document.createElement("button");
      rm.className = "path-rm";
      rm.textContent = "×";
      rm.dataset.tip = t.pathRemove;
      rm.setAttribute("aria-label", t.pathRemove);
      rm.addEventListener("click", () =>
        api
          .removePath(n.id, p)
          .then(setNote)
          .catch((err) => flash(t.saveFailed(err))),
      );
      li.append(name, rm);
      return li;
    }),
  );
}

function setNote(n: Note, force = false) {
  note = n;
  const c = colorOf(n.color);
  const pe = paperOf(n.color, isDark);
  const root = document.documentElement.style;
  root.setProperty("--paper", pe.paper);
  root.setProperty("--paper-edge", pe.edge);
  const ink = inkOf(n.color, isDark);
  root.setProperty("--ink", ink.ink);
  root.setProperty("--ink-soft", ink.soft);
  swatches.querySelectorAll<HTMLElement>(".swatch").forEach((b) => {
    b.classList.toggle("active", b.dataset.swatch === c.id);
  });
  if (force || document.activeElement !== editor || viewing) {
    if (editor.value !== n.text) editor.value = n.text;
  }
  // 已归档：只读，可以选中和拷贝
  editor.readOnly = n.archived;
  document.body.classList.toggle("archived", n.archived);
  if (viewing) showView();
  renderPaths();
  if (!isMain) win.setTitle(n.text.split("\n")[0].slice(0, 40) || "reicky").catch(() => {});
}

function renderSwatches() {
  swatches.replaceChildren(
    ...COLORS.map(({ id }) => {
      const b = document.createElement("button");
      b.className = "swatch";
      b.dataset.swatch = id;
      b.style.background = paperOf(id, isDark).paper;
      if (note) b.classList.toggle("active", note.color === id);
      b.dataset.tip = t.colors[id];
      b.setAttribute("aria-label", t.colors[id]);
      b.addEventListener("click", async () => {
        if (!note || note.archived) return flash(t.readonlyArchived);
        palette.hidden = true;
        setNote(await api.setColor(note.id, id));
      });
      return b;
    }),
  );
}

// ---------- 自动保存 ----------
let saveTimer: number | undefined;
function flushSave() {
  if (saveTimer === undefined || !note || note.archived) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const id = note.id;
  api
    .saveText(id, editor.value)
    .then((n) => {
      if (note?.id === id) note = { ...n, text: editor.value };
    })
    .catch((err) => flash(t.saveFailed(err)));
}
editor.addEventListener("input", () => {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flushSave, 400);
});
editor.addEventListener("blur", flushSave);
window.addEventListener("beforeunload", flushSave);

// ---------- 颜色 / 语言弹层 ----------
$("btn-color").addEventListener("click", (e) => {
  e.stopPropagation();
  palette.hidden = !palette.hidden;
});
document.addEventListener("click", (e) => {
  if (!palette.hidden && !palette.contains(e.target as Node)) palette.hidden = true;
});
// ---------- 外观 ----------
function renderThemeOpts() {
  document.querySelectorAll<HTMLElement>(".theme-opt").forEach((b) => {
    b.classList.toggle("active", b.dataset.themeMode === themeMode);
  });
}
document.querySelectorAll<HTMLButtonElement>(".theme-opt").forEach((b) => {
  b.addEventListener("click", () => setThemeMode(b.dataset.themeMode as ThemeMode));
});
onThemeChange(() => {
  renderThemeOpts();
  renderSwatches();
  if (note) setNote(note);
});

onLangChange(applyTexts);

// ---------- 置顶开关：默认置顶，按窗口 label 记住 ----------
const pinKey = `reicky.pin.${win.label}`;
let pinned = localStorage.getItem(pinKey) !== "false";
function renderPin() {
  const b = $("btn-pin");
  b.setAttribute("aria-pressed", String(pinned));
  b.dataset.tip = pinned ? t.pinOn : t.pinOff;
  b.setAttribute("aria-label", b.dataset.tip);
}
async function applyPin(flashIt = false) {
  renderPin();
  try {
    await win.setAlwaysOnTop(pinned);
    if (flashIt) flash(pinned ? t.pinnedNow : t.unpinnedNow);
  } catch (err) {
    flash(t.saveFailed(err));
  }
}
$("btn-pin").addEventListener("click", () => {
  pinned = !pinned;
  localStorage.setItem(pinKey, String(pinned));
  hideTip();
  applyPin(true);
});
applyPin();

// ---------- 变换形状：瘦高 → 宽扁 → 正方形 循环 ----------
type Shape = "tall" | "wide" | "square";
const SHAPES: Shape[] = ["tall", "wide", "square"];
const SIZE: Record<Shape, [number, number]> = { tall: [240, 420], wide: [440, 240], square: [320, 320] };
const ICON: Record<Shape, [number, number, number, number]> = {
  tall: [8, 4, 8, 16],
  wide: [3, 8, 18, 8],
  square: [5, 5, 14, 14],
};
const shapeKey = `reicky.shape.${win.label}`;
let shape: Shape = (SHAPES as string[]).includes(localStorage.getItem(shapeKey) ?? "")
  ? (localStorage.getItem(shapeKey) as Shape)
  : "square";

function updateShapeTitle() {
  const name = { tall: t.shapeTall, wide: t.shapeWide, square: t.shapeSquare }[shape];
  const b = $("btn-shape");
  b.dataset.tip = `${t.shape}（${name}）`;
  b.setAttribute("aria-label", b.dataset.tip);
  const [x, y, w, h] = ICON[shape];
  shapeIcon.setAttribute("x", String(x));
  shapeIcon.setAttribute("y", String(y));
  shapeIcon.setAttribute("width", String(w));
  shapeIcon.setAttribute("height", String(h));
}
$("btn-shape").addEventListener("click", async () => {
  shape = SHAPES[(SHAPES.indexOf(shape) + 1) % SHAPES.length];
  localStorage.setItem(shapeKey, shape);
  updateShapeTitle();
  const [w, h] = SIZE[shape];
  await win.setSize(new LogicalSize(w, h));
  flash({ tall: t.shapeTall, wide: t.shapeWide, square: t.shapeSquare }[shape]);
});

// ---------- 归档（唯一的“删除”） ----------
$("btn-archive").addEventListener("click", async () => {
  if (!note) return;
  if (!editor.value.trim() && note.paths.length === 0) return flash(t.emptyNoArchive);
  flushSave();
  try {
    const fresh = await api.archive(note.id);
    if (fresh) {
      setNote(fresh, true);
      flash(t.archivedNew);
    } else if (!isMain) {
      await win.close();
    } else {
      flash(t.archived);
    }
  } catch (err) {
    flash(t.saveFailed(err));
  }
});

// ---------- 贴纸列表：独立面板窗口，贴着这个贴纸弹出 ----------
$("btn-list").addEventListener("click", () => {
  flushSave();
  palette.hidden = true;
  api.showList().catch((err) => flash(t.openFailed(err)));
});
// 收起来：只关贴纸窗口，贴纸原样保留（列表里的、已归档的都一样）；主窗口收起（从菜单栏图标再唤出，Rust 端拦截了 close）
$("btn-stow").addEventListener("click", () => {
  flushSave();
  hideTip();
  win.close();
});
function newNote() {
  flushSave();
  api.newNote(note?.color ?? "yellow").catch((err) => flash(t.saveFailed(err)));
}
$("btn-new").addEventListener("click", newNote);

// ---------- 等宽字体开关：按窗口 label 记住，大字也跟着用 ----------
const monoKey = `reicky.mono.${win.label}`;
let mono = localStorage.getItem(monoKey) === "true";
function renderMono() {
  document.body.classList.toggle("mono", mono);
  $("btn-mono").setAttribute("aria-pressed", String(mono));
}
$("btn-mono").addEventListener("mousedown", (e) => e.preventDefault());
$("btn-mono").addEventListener("click", () => {
  mono = !mono;
  localStorage.setItem(monoKey, String(mono));
  renderMono();
  fitBig();
  flash(mono ? t.monoOnNow : t.monoOffNow);
});
renderMono();

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") {
    e.preventDefault();
    newNote();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === "KeyL") {
    e.preventDefault();
    nextBig();
    return;
  }
  // 大字时 ⌘A 只选大字的文字（编辑框已失焦，不会全选到贴纸里）
  if (bigOn && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === "KeyA") {
    e.preventDefault();
    getSelection()?.selectAllChildren(bigText);
    return;
  }
  if (bigOn && e.key === "Escape") {
    e.preventDefault();
    exitBig();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === "KeyS") {
    e.preventDefault();
    exportNote();
    return;
  }
  if (e.key === "Escape") palette.hidden = true;
});

// ---------- 大字：⌘/Ctrl+L 或底栏按钮依次切换 小（屏幕 35%）→ 大（75%）→ 全屏 → 回到贴纸；Esc 退出 ----------
// 有选中显示选中，否则整张；Esc / 点击直接回到贴纸
const big = $("big");
const bigText = $("big-text");
const isMacUA = document.documentElement.dataset.platform === "mac";
// 0 = 普通贴纸；1、2 = 窗口放大到屏幕可用区域的 35% / 75%，居中；3 = 全屏
const BIG_RATIO = [0, 0.35, 0.75];
const BIG_FULL = 3;
let bigLevel = 0;
let bigOn = false;
let bigRestore: { pos: PhysicalPosition; size: PhysicalSize } | null = null;
let bigNativeFull = false; // 非 mac 的全屏用系统全屏

function bigContent(): string {
  const sel = editor.value.slice(editor.selectionStart, editor.selectionEnd);
  if (document.activeElement === editor && sel.trim()) return sel.trim();
  return editor.value.trim() || (note?.paths ?? []).map((p) => p.split(/[\\/]/).filter(Boolean).pop() ?? p).join("\n");
}

// 二分找最大字号。文字框宽度定死为可用宽度，换行交给浏览器，只要高度放得下、单个字不撑破宽度就行。
// （以前同时比宽度：折行的文字本来就占满整行，宽度永远「刚好超」一点，字号被一路压小。）
function fitBig() {
  if (!bigOn) return;
  const cs = getComputedStyle(big);
  const w = Math.floor(big.clientWidth - Number.parseFloat(cs.paddingLeft) - Number.parseFloat(cs.paddingRight)),
    maxH = big.clientHeight - Number.parseFloat(cs.paddingTop) - Number.parseFloat(cs.paddingBottom);
  if (w <= 0 || maxH <= 0) return;
  bigText.style.width = `${w}px`;
  let lo = 12,
    hi = 2000;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    bigText.style.fontSize = `${mid}px`;
    if (bigText.scrollHeight <= maxH && bigText.scrollWidth <= w + 1) lo = mid;
    else hi = mid;
  }
  bigText.style.fontSize = `${lo}px`;
}

// 窗口改尺寸是异步的，网页的尺寸可能晚几帧才变：盯着 big 的尺寸，一变就重算
new ResizeObserver(() => fitBig()).observe(big);
function refitSoon() {
  requestAnimationFrame(fitBig);
  for (const ms of [80, 200, 400]) setTimeout(fitBig, ms);
}

// 把窗口摆到第 level 档；进大字前的位置和尺寸只在第一次记下，退出时一次还原
async function applyBigLevel(level: number) {
  if (!bigRestore) bigRestore = { pos: await win.outerPosition(), size: await win.outerSize() };
  const m = await currentMonitor();
  if (level === BIG_FULL) {
    if (isMacUA) {
      // mac 的贴纸窗口是 auxiliary/全空间，进不了原生全屏：直接铺满当前屏幕（窗口本就置顶）
      if (m) {
        await win.setPosition(new PhysicalPosition(m.position.x, m.position.y));
        await win.setSize(new PhysicalSize(m.size.width, m.size.height));
      }
    } else {
      await win.setFullscreen(true);
      bigNativeFull = true;
    }
    return;
  }
  if (!m) return;
  const wa = m.workArea;
  const r = BIG_RATIO[level];
  const w = Math.round(wa.size.width * r),
    h = Math.round(wa.size.height * r);
  await win.setSize(new PhysicalSize(w, h));
  await win.setPosition(
    new PhysicalPosition(Math.round(wa.position.x + (wa.size.width - w) / 2), Math.round(wa.position.y + (wa.size.height - h) / 2)),
  );
}

async function nextBig() {
  if (!bigOn) {
    const text = bigContent();
    if (!text) return flash(t.bigEmpty);
    hideTip();
    palette.hidden = true;
    bigText.textContent = text;
    editor.blur(); // 大字时键盘不落到编辑框里，⌘A / ⌘C 作用在大字上
  }
  const level = bigLevel + 1;
  if (level > BIG_FULL) return exitBig();
  bigLevel = level;
  big.hidden = false;
  bigOn = true;
  try {
    await applyBigLevel(level);
  } catch (err) {
    console.warn(err);
  }
  await win.setFocus().catch(() => {});
  refitSoon();
}

async function exitBig() {
  if (!bigOn) return;
  bigOn = false;
  bigLevel = 0;
  big.hidden = true;
  try {
    if (bigNativeFull) await win.setFullscreen(false);
    if (bigRestore) {
      await win.setSize(bigRestore.size);
      await win.setPosition(bigRestore.pos);
    }
  } catch (err) {
    console.warn(err);
  }
  bigNativeFull = false;
  bigRestore = null;
  dockQuietUntil = Date.now() + 1000; // 还原位置也会触发 Moved，别顺手吸附了
  editor.focus();
}

$("btn-big").addEventListener("mousedown", (e) => e.preventDefault()); // 保住编辑框里的选区
$("btn-big").addEventListener("click", () => nextBig());
// 大字里的文字可以选中复制，点击不再退出；退出用 Esc 或再按 ⌘L 切回贴纸
window.addEventListener("resize", () => requestAnimationFrame(fitBig));

// ---------- 吸附桌面边：拖到屏幕边上松手，贴纸收成一个同色小色块，点色块展开 ----------
// 任务栏（mac 是菜单栏和 Dock）所在的边不吸附：工作区比整块屏幕小的那条边就是。
type Edge = "left" | "right" | "top" | "bottom";
const DOCK_THICK = 10; // 色块厚度，逻辑像素
const DOCK_LEN = 72; // 色块长度
const DOCK_SNAP = 16; // 离边多近算靠上
const dockLabel = `dock-${win.label}`;
let docked = false;
let dockQuietUntil = Date.now() + 1500; // 启动时 window-state 还原位置也会触发 Moved
let dockTimer: number | undefined;

// 拖动时 Moved 一直在发，停下 450ms 才算松手
win.onMoved(() => {
  clearTimeout(dockTimer);
  dockTimer = window.setTimeout(() => tryDock().catch((err) => console.warn(err)), 450);
});

async function tryDock() {
  if (docked || bigOn || Date.now() < dockQuietUntil || !(await win.isVisible())) return;
  const m = await currentMonitor();
  if (!m) return;
  const s = m.scaleFactor;
  const pos = await win.outerPosition();
  const size = await win.outerSize();
  const wa = { L: m.workArea.position.x, T: m.workArea.position.y, R: 0, B: 0 };
  wa.R = wa.L + m.workArea.size.width;
  wa.B = wa.T + m.workArea.size.height;
  const scr = { L: m.position.x, T: m.position.y, R: m.position.x + m.size.width, B: m.position.y + m.size.height };
  const cand: [Edge, number, boolean][] = [
    ["left", pos.x - wa.L, wa.L === scr.L],
    ["right", wa.R - (pos.x + size.width), wa.R === scr.R],
    ["top", pos.y - wa.T, wa.T === scr.T],
    ["bottom", wa.B - (pos.y + size.height), wa.B === scr.B],
  ];
  const hit = cand.filter(([, d, free]) => free && d <= DOCK_SNAP * s).sort((a, b) => a[1] - b[1])[0];
  if (!hit) return;

  // 色块放在贴纸中线对着的位置，不超出工作区
  const edge = hit[0];
  const t = DOCK_THICK * s,
    l = DOCK_LEN * s;
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  const vertical = edge === "left" || edge === "right";
  const w = vertical ? t : l,
    h = vertical ? l : t;
  const x = vertical ? (edge === "left" ? wa.L : wa.R - t) : clamp(pos.x + size.width / 2 - l / 2, wa.L, wa.R - l);
  const y = vertical ? clamp(pos.y + size.height / 2 - l / 2, wa.T, wa.B - l) : edge === "top" ? wa.T : wa.B - t;

  flushSave();
  hideTip();
  palette.hidden = true;
  const old = await WebviewWindow.getByLabel(dockLabel);
  if (old) await old.close().catch(() => {});
  const lg = { x: x / s, y: y / s, w: w / s, h: h / s };
  const q = new URLSearchParams({
    target: win.label,
    color: note?.color ?? "yellow",
    ...Object.fromEntries(Object.entries(lg).map(([k, v]) => [k, String(v)])),
  });
  const dw = new WebviewWindow(dockLabel, {
    url: `dock.html?${q}`,
    x: lg.x,
    y: lg.y,
    width: lg.w,
    height: lg.h,
    title: "reicky",
    decorations: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focus: false,
    shadow: false,
  });
  docked = true;
  dw.once("tauri://error", (e) => {
    console.warn(e);
    undock();
  });
  await win.hide();
}

// 展开：显示贴纸、关掉色块。点色块、从列表打开这张贴纸都会走到这里
async function undock() {
  if (!docked) return;
  docked = false;
  dockQuietUntil = Date.now() + 1000;
  const dw = await WebviewWindow.getByLabel(dockLabel);
  if (dw) await dw.close().catch(() => {});
  await win.show().catch(() => {});
  await win.setFocus().catch(() => {});
}
listen<string>("reicky-undock", (e) => {
  if (e.payload === win.label) undock();
});
win.onFocusChanged(({ payload: focused }) => {
  if (focused && docked) undock();
});

// ---------- ⌘/Ctrl+S：弹系统保存框（默认「下载」/首行.txt），存成文本文件 ----------
async function exportNote() {
  if (!note) return;
  if (!editor.value.trim() && note.paths.length === 0) return flash(t.emptyNoExport);
  try {
    if (!note.archived && editor.value !== note.text) note = await api.saveText(note.id, editor.value);
    const id = note.id;
    const defaultPath = await api.exportDefaultPath(id);
    // 置顶窗口会把保存框压在下面：弹框期间先取消置顶，结束后恢复
    if (pinned) await win.setAlwaysOnTop(false).catch(() => {});
    let path: string | null;
    try {
      path = await save({ defaultPath, filters: [{ name: "Text", extensions: ["txt", "md"] }] });
    } finally {
      if (pinned) await win.setAlwaysOnTop(true).catch(() => {});
    }
    if (!path) return; // 取消
    await api.exportNote(id, path);
    flash(t.exported(path.split(/[\\/]/).pop() ?? path));
  } catch (err) {
    flash(t.exportFailed(err));
  }
}

// ---------- 拖入文件 / 文件夹：只记路径 ----------
getCurrentWebview().onDragDropEvent(async (ev) => {
  const p = ev.payload;
  if (p.type === "enter" || p.type === "over") document.body.classList.add("dragging");
  else if (p.type === "leave") document.body.classList.remove("dragging");
  else if (p.type === "drop") {
    document.body.classList.remove("dragging");
    if (!note || p.paths.length === 0) return;
    if (note.archived) return flash(t.readonlyArchived);
    try {
      setNote(await api.addPaths(note.id, p.paths));
      flash(t.pathsAdded(p.paths.length));
    } catch (err) {
      flash(t.saveFailed(err));
    }
  }
});

// ---------- 多窗口同步 ----------
listen<Note>("note-changed", (e) => {
  if (e.payload.id === note?.id) setNote(e.payload);
});
// 主贴纸在别处被归档（贴纸列表、MCP）：主窗口换成新的空白贴纸
listen<Note>("current-replaced", (e) => {
  if (isMain && e.payload.id !== note?.id) setNote(e.payload, true);
});

// ---------- 渲染：窗口失焦时显示渲染结果，点一下回到编辑 ----------
let renderOpts = loadRender();
let viewing = false;
function showView() {
  if (!note || !hasRenderable(editor.value, renderOpts)) return showEdit();
  renderText(view, editor.value, renderOpts);
  view.scrollTop = editor.scrollTop;
  editor.hidden = true;
  view.hidden = false;
  viewing = true;
}
function showEdit(line?: number) {
  if (viewing) editor.scrollTop = view.scrollTop;
  view.hidden = true;
  editor.hidden = false;
  viewing = false;
  if (line !== undefined) {
    editor.focus();
    const pos = lineEnd(editor.value, line);
    editor.setSelectionRange(pos, pos);
  }
}
win.onFocusChanged(({ payload: focused }) => {
  if (!focused) {
    flushSave();
    palette.hidden = true;
    showView();
  }
});
view.addEventListener("click", (e) => {
  const el = e.target as HTMLElement;
  const a = el.closest<HTMLElement>("a[data-href]");
  if (a?.dataset.href) return void openUrl(a.dataset.href).catch((err) => flash(t.openFailed(err)));
  const box = el.closest<HTMLElement>("[data-check]");
  if (box) {
    if (!note || note.archived) return flash(t.readonlyArchived);
    editor.value = toggleTodo(editor.value, Number(box.dataset.check));
    editor.dispatchEvent(new Event("input"));
    flushSave();
    return showView();
  }
  if (!window.getSelection()?.isCollapsed) return; // 在拖选文字，别切
  const row = el.closest<HTMLElement>(".r-line");
  showEdit(row ? Number(row.dataset.line) : editor.value.split("\n").length - 1);
});
// 渲染状态下直接打字：切回编辑，光标放到末尾
document.addEventListener(
  "keydown",
  (e) => {
    if (!viewing || e.metaKey || e.ctrlKey || e.altKey || (e.key.length !== 1 && e.key !== "Enter")) return;
    showEdit(editor.value.split("\n").length - 1);
  },
  true,
);
onRenderChange((o) => {
  renderOpts = o;
  if (viewing || !document.hasFocus()) showView();
});

// ---------- 启动 ----------
(async () => {
  applyTexts();
  try {
    setNote(noteParam ? await api.get(noteParam) : await api.current(), true);
    if (note?.archived) flash(t.readonlyArchived);
    if (!document.hasFocus()) showView();
  } catch (err) {
    flash(t.loadFailed(err));
  }
})();
