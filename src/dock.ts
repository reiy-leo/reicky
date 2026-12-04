// 吸附到屏幕边以后显示的小色块窗口（label 为 dock-<贴纸窗口 label>）。点一下把贴纸展开回来。
import { emit } from "@tauri-apps/api/event";
import { getCurrentWindow, LogicalPosition, LogicalSize } from "@tauri-apps/api/window";
import { paperOf } from "./api";
import { isDark, onThemeChange } from "./theme";

const q = new URLSearchParams(location.search);
const target = q.get("target") ?? "main";
const color = q.get("color") ?? "yellow";
const [x, y, w, h] = ["x", "y", "w", "h"].map((k) => Number(q.get(k)));
const win = getCurrentWindow();
const block = document.getElementById("block") as HTMLElement;

function paint() {
  const p = paperOf(color, isDark);
  block.style.background = p.paper;
  block.style.borderColor = p.edge;
}
paint();
onThemeChange(paint);

// window-state 插件可能按上次的记录还原位置，这里按传进来的位置再摆一次
win
  .setSize(new LogicalSize(w, h))
  .then(() => win.setPosition(new LogicalPosition(x, y)))
  .catch(() => {});

block.addEventListener("click", async () => {
  await emit("reicky-undock", target).catch(() => {});
  await win.close().catch(() => {});
});
