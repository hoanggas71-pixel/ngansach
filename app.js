import { initializeApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import {
  getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, setDoc, getDoc, updateDoc, deleteDoc,
  collection, onSnapshot, query, getDocs, writeBatch
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

// ==================== FIREBASE ====================
const firebaseConfig = {
  apiKey: "AIzaSyCo2RfS6KiNB4GppkROuFq8A4QxeWoWuRU",
  authDomain: "mybudget-330b9.firebaseapp.com",
  projectId: "mybudget-330b9",
  storageBucket: "mybudget-330b9.firebasestorage.app",
  messagingSenderId: "408475301014",
  appId: "1:408475301014:web:53d6f5f050a5d8fb477eb7"
};
const app = initializeApp(firebaseConfig);
let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
  });
} catch (e) {
  db = getFirestore(app);
}

// ==================== APP VERSION ====================
const APP_VERSION = "v2.12";

// ==================== DATA ====================
const DS_LOAI = [
  { ma: "AN",   ten: "Ăn uống",   icon: "🍚", mau: "#EF5350" },
  { ma: "DO",   ten: "Đồ dùng",   icon: "🧴", mau: "#42A5F5" },
  { ma: "DIEN", ten: "Điện nước", icon: "💡", mau: "#FFA726" },
  { ma: "NET",  ten: "Internet",  icon: "🌐", mau: "#66BB6A" },
  { ma: "NHA",  ten: "Nhà cửa",   icon: "🏠", mau: "#AB47BC" },
  { ma: "KHAC", ten: "Khác",      icon: "📦", mau: "#78909C" }
];
const timLoai = (ma) => DS_LOAI.find(l => l.ma === ma) || DS_LOAI[5];

// ==================== STATE ====================
let maNha = localStorage.getItem("maNha") || null;
let house = null;
let khoanChis = [];
let thanhToans = [];
let khoanNos = [];
let thungRacs = [];
let localSnapshots = [];
let isLoading = false;

let unsubs = [];
let _rafId = null;
let tab = "home";
let thangHienTai = new Date();
let ngayChon = -1;

// Filter state: Chi tiêu
let ctSearch = "";
let ctFilter = "all"; // all | chuatt | chung | rieng | p1 | p2
let ctLoai = "all";
let ctShowFilter = false;

// State: Sổ nợ (xây lại hoàn toàn)
let snView = "person"; // person | item
let snFilter = "open"; // open | thu | chi | overdue | done | all
let snSearch = "";
let snShowFilter = false;
let snExpanded = new Set();

// Backup & Google Sheets config
const TRASH_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const SNAP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const BACKUP_REMIND_DAYS = 7;
let lastBackupAt = Number(localStorage.getItem("lastBackupAt") || "0");
let gsheetUrl = localStorage.getItem("gsheetUrl") || "";
let gsheetAuto = localStorage.getItem("gsheetAuto") === "1";
let gsheetLastSync = Number(localStorage.getItem("gsheetLastSync") || "0");
let _didAutoSnapThisSession = false;

// ==================== HELPERS ====================
const fmtVnd = (n) => new Intl.NumberFormat("vi-VN").format(Math.round(n || 0)) + " đ";
const fmtNum = (n) => {
  const num = parseInt(String(n || "").replace(/\D/g, ""), 10);
  if (!num) return "";
  return new Intl.NumberFormat("vi-VN").format(num);
};
const parseMoney = (s) => parseInt(String(s || "").replace(/\D/g, ""), 10) || 0;
const fmtGon = (n) => {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1_000) return Math.round(n / 1_000) + "k";
  return String(n || 0);
};
const fmtGio = (m) => {
  const d = new Date(m);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const fmtNgay = (m) => {
  const d = new Date(m);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
};
const fmtThu = (m) => ["Chủ nhật", "Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7"][new Date(m).getDay()];
const dauThang = (d) => new Date(d.getFullYear(), d.getMonth(), 1).getTime();
const dauThangSau = (d) => new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
const trongKhoang = (ngay, tu, den) => ngay >= tu && ngay < den;
const laThangHienTai = () => {
  const now = new Date();
  return thangHienTai.getFullYear() === now.getFullYear() && thangHienTai.getMonth() === now.getMonth();
};
const dauNgay = (ts) => {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const normName = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
const newId = (prefix = "") => Date.now().toString(36) + prefix + Math.random().toString(36).slice(2, 7);

function sinhMaNha() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window._toastT);
  window._toastT = setTimeout(() => el.classList.remove("show"), 2600);
}

function escapeHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function tsToLocalInput(ts) {
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function tsToDateInput(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function localInputToTs(s) {
  if (!s) return Date.now();
  const t = new Date(s).getTime();
  return isNaN(t) ? Date.now() : t;
}
function dateInputToTs(s) {
  if (!s) return null;
  const parts = s.split("-").map(Number);
  if (parts.length !== 3) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59).getTime();
}

function getTenNguoi(pid) {
  if (!house || !house.nguois) return pid === "p2" ? "Người 2" : "Người 1";
  const found = house.nguois.find(p => p.id === pid);
  return found ? found.ten : (pid === "p2" ? house.nguois[1]?.ten : house.nguois[0]?.ten) || "?";
}

function getNhanChuSoHuu(nguoiGhiId) {
  if (!nguoiGhiId || nguoiGhiId === "chung") return "Mình";
  return getTenNguoi(nguoiGhiId);
}

// Helper: copy text with fallback
async function copyText(text, okMsg = "Đã copy!") {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
    toast(okMsg);
  }
}

// Helper: prevent double-submit / show immediate busy state on any async action
const _actionLocks = new Set();

function resolveBtn(btn, fallbackSelector) {
  if (btn && btn.tagName === "BUTTON") return btn;
  if (fallbackSelector) return document.querySelector(fallbackSelector);
  return null;
}

async function withActionLock(key, btn, busyText, fn) {
  if (_actionLocks.has(key)) return;
  _actionLocks.add(key);
  const el = btn && btn.tagName === "BUTTON" ? btn : null;
  const prevHtml = el ? el.innerHTML : null;
  if (el) {
    el.disabled = true;
    el.classList.add("is-busy");
    if (busyText) el.textContent = busyText;
  }
  try {
    return await fn();
  } finally {
    _actionLocks.delete(key);
    if (el && el.isConnected) {
      el.disabled = false;
      el.classList.remove("is-busy");
      if (prevHtml !== null) el.innerHTML = prevHtml;
    }
  }
}

// Helper: lock + close instantly for single-doc/optimistic Firestore writes (synced in background)
function runOptimisticWrite(key, btn, busyText, promiseFn, okMsg, errPrefix = "Lỗi lưu") {
  if (_actionLocks.has(key)) return false;
  _actionLocks.add(key);
  const el = btn && btn.tagName === "BUTTON" ? btn : null;
  if (el) {
    el.disabled = true;
    el.classList.add("is-busy");
    if (busyText) el.textContent = busyText;
  }
  try {
    Promise.resolve(promiseFn()).catch((e) => {
      console.error(e);
      toast(`❌ ${errPrefix}: ${e.message || e}`);
    });
    if (okMsg) toast(okMsg);
    return true;
  } finally {
    setTimeout(() => _actionLocks.delete(key), 400);
  }
}

// Helper: commit Firestore operations in chunks of 400
async function commitBatchOps(ops) {
  const CHUNK = 400;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + CHUNK);
    for (const op of slice) {
      if (op.type === "set") batch.set(op.ref, op.data);
      else if (op.type === "update") batch.update(op.ref, op.data);
      else if (op.type === "delete") batch.delete(op.ref);
    }
    await batch.commit();
  }
}

// Helper: attach live VND formatting to a text input
function bindMoneyInput(el, onValue) {
  if (!el) return;
  el.addEventListener("input", () => {
    const raw = el.value.replace(/\D/g, "");
    const num = parseInt(raw || "0", 10);
    el.value = num > 0 ? new Intl.NumberFormat("vi-VN").format(num) : "";
    onValue(raw ? String(num) : "");
  });
}

// ==================== THEME & STATIC ILLUSTRATED BACKGROUNDS (8 GIAO DIỆN TĨNH) ====================
const DS_THEME = [
  { id: "pixel",        ten: "Pixel RPG",    icon: "👾", desc: "Vuông vức, chữ dễ đọc", bg: "#F3EFE2", card: "#FFFDF7", accent: "#5E48D6", meta: "#5E48D6" },
  { id: "glass",        ten: "Liquid Glass", icon: "💧", desc: "Kính mờ & khối màu",    bg: "linear-gradient(135deg,#FFD1EC,#B5E6FF,#D3C4FF)", card: "rgba(255,255,255,0.68)", accent: "#3B5CFF", meta: "#3B5CFF" },
  { id: "sakura",       ten: "Anh Đào",      icon: "🌸", desc: "Cành hoa anh đào",      bg: "#FFF0F5", card: "#FFFFFF", accent: "#C94A78", meta: "#C94A78" },
  { id: "moon",         ten: "Đêm Trăng",    icon: "🌙", desc: "Trăng khuyết & đồi đêm", bg: "linear-gradient(135deg,#142147,#080E21)", card: "#1E2D5A", accent: "#8AB4FF", meta: "#080E21" },
  { id: "calm",         ten: "Êm Dịu",       icon: "🌿", desc: "Lá xanh & giấy ấm",     bg: "#F3EFE4", card: "#FFFDF7", accent: "#4A785E", meta: "#4A785E" },
  { id: "mint",         ten: "Bạc Hà",       icon: "🧊", desc: "Dải sóng cực quang",    bg: "#E6F8F5", card: "#FFFFFF", accent: "#0B8F83", meta: "#0B8F83" },
  { id: "sunset",       ten: "Hoàng Hôn",    icon: "🌅", desc: "Mặt trời & núi chiều",  bg: "linear-gradient(135deg,#FFC99E,#FFE8D6,#FCE8F1)", card: "#FFFFFF", accent: "#D4572C", meta: "#D4572C" },
  { id: "minimal-dark", ten: "Xám Dịu",      icon: "🌫️", desc: "Xám lì, giảm chói mắt", bg: "#2A2E39", card: "#3B4152", accent: "#A7A0E8", meta: "#2A2E39" }
];

function getCurrentTheme() {
  const cur = document.documentElement.getAttribute("data-theme") || "pixel";
  return DS_THEME.some(t => t.id === cur) ? cur : "pixel";
}

function updateThemeUI() {
  const id = getCurrentTheme();
  const info = DS_THEME.find(t => t.id === id) || DS_THEME[0];
  const meta = document.getElementById("meta-theme-color");
  if (meta) meta.setAttribute("content", info.meta);
  const btn = document.getElementById("theme-toggle-btn");
  if (btn) btn.title = `Giao diện: ${info.ten} (bấm để đổi)`;
  drawStaticThemeBg(id);
}

function renderThemeGridHtml() {
  const cur = getCurrentTheme();
  return `<div class="theme-grid">
    ${DS_THEME.map(t => `<button type="button" class="theme-card ${cur === t.id ? "active" : ""}" onclick="chonGiaoDien('${t.id}')">
      <div class="theme-preview" style="background:${t.bg}">
        <div class="tp-card" style="background:${t.card};border:1px solid rgba(0,0,0,0.12)"></div>
        <div class="tp-dot" style="background:${t.accent}"></div>
      </div>
      <div class="theme-name">
        <span>${t.icon} ${t.ten}</span>
        ${cur === t.id ? `<span style="color:var(--primary)">✓</span>` : ""}
      </div>
      <div class="theme-desc">${t.desc}</div>
    </button>`).join("")}
  </div>`;
}

window.chonGiaoDien = (id) => {
  if (!DS_THEME.some(t => t.id === id)) return;
  document.documentElement.setAttribute("data-theme", id);
  localStorage.setItem("themeStyle", id);
  updateThemeUI();
  const info = DS_THEME.find(t => t.id === id);
  toast(`${info.icon} Đã đổi sang: ${info.ten}`);
  if (document.getElementById("modal").classList.contains("active") && document.getElementById("modal-title").textContent.includes("giao diện")) {
    moModal("Chọn giao diện", renderThemeGridHtml());
  } else if (tab === "caidat") {
    render();
  }
};

window.moChonGiaoDien = () => {
  moModal("Chọn giao diện", renderThemeGridHtml());
};

window.toggleTheme = () => {
  moChonGiaoDien();
};

// ===== STATIC ILLUSTRATED THEME BACKGROUNDS (drawn once, zero animation/CPU) =====
function seededRand(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

function drawBlossom(ctx, x, y, r, color, centerColor) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  for (let i = 0; i < 5; i++) {
    ctx.rotate((Math.PI * 2) / 5);
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.62, r * 0.44, r * 0.62, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = centerColor;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawLeaf(ctx, x, y, len, angle, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.45, -len * 0.34, len, 0);
  ctx.quadraticCurveTo(len * 0.45, len * 0.34, 0, 0);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.28)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(len * 0.85, 0);
  ctx.stroke();
  ctx.restore();
}

function drawStaticThemeBg(themeId) {
  const canvas = document.getElementById("bg-fx-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth, h = window.innerHeight;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  canvas.style.width = w + "px";
  canvas.style.height = h + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const rnd = seededRand(42079);

  if (themeId === "pixel") {
    // Crisp static pixel blocks / clouds + bottom pixel hills
    const block = 16;
    const drawCloud = (cx, cy, s) => {
      ctx.fillStyle = "rgba(255,255,255,0.75)";
      ctx.fillRect(cx, cy, s * 4, s);
      ctx.fillRect(cx + s, cy - s, s * 2, s);
      ctx.fillStyle = "rgba(45,39,68,0.07)";
      ctx.fillRect(cx, cy + s, s * 4, Math.max(2, s * 0.25));
    };
    drawCloud(w * 0.08, 130, 14);
    drawCloud(w * 0.68, 165, 16);
    drawCloud(w * 0.42, 230, 10);

    // Subtle stepped pixel skyline along the bottom
    ctx.fillStyle = "rgba(94, 72, 214, 0.09)";
    const baseY = h - 56;
    for (let x = 0; x < w; x += block * 2) {
      const bh = (Math.floor(rnd() * 4) + 1) * block;
      ctx.fillRect(x, baseY - bh, block * 2, bh + 56);
    }
    // Small static pixel sparkles
    const cols = ["rgba(94,72,214,0.22)", "rgba(255,138,61,0.22)", "rgba(30,138,68,0.2)"];
    for (let i = 0; i < 14; i++) {
      ctx.fillStyle = cols[i % cols.length];
      const px = Math.floor(rnd() * Math.max(1, w / block)) * block;
      const py = 90 + Math.floor(rnd() * Math.max(1, (h - 220) / block)) * block;
      ctx.fillRect(px, py, 8, 8);
    }
  } else if (themeId === "glass") {
    // Rich static luminous color orbs behind frosted glass cards
    const orbs = [
      { x: w * 0.14, y: h * 0.2, r: Math.max(160, w * 0.26), c1: "rgba(255, 118, 200, 0.58)", c2: "rgba(255,118,200,0)" },
      { x: w * 0.86, y: h * 0.18, r: Math.max(180, w * 0.28), c1: "rgba(92, 196, 255, 0.58)", c2: "rgba(92,196,255,0)" },
      { x: w * 0.74, y: h * 0.82, r: Math.max(190, w * 0.3), c1: "rgba(155, 116, 255, 0.52)", c2: "rgba(155,116,255,0)" },
      { x: w * 0.2, y: h * 0.8, r: Math.max(150, w * 0.24), c1: "rgba(72, 232, 196, 0.48)", c2: "rgba(72,232,196,0)" }
    ];
    for (const o of orbs) {
      const g = ctx.createRadialGradient(o.x, o.y, 12, o.x, o.y, o.r);
      g.addColorStop(0, o.c1);
      g.addColorStop(1, o.c2);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2); ctx.fill();
    }
  } else if (themeId === "sakura") {
    // Static illustrated cherry blossom branch in top-right corner
    ctx.save();
    ctx.strokeStyle = "#7D4858";
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(w + 10, 76);
    ctx.quadraticCurveTo(w - 110, 112, w - 210, 190);
    ctx.stroke();

    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(w - 86, 112);
    ctx.quadraticCurveTo(w - 120, 155, w - 165, 182);
    ctx.moveTo(w - 40, 92);
    ctx.quadraticCurveTo(w - 60, 145, w - 92, 180);
    ctx.stroke();

    const blooms = [
      [w - 28, 86, 16], [w - 72, 108, 19], [w - 115, 128, 15],
      [w - 156, 156, 18], [w - 196, 184, 14], [w - 92, 172, 14], [w - 146, 186, 12]
    ];
    for (const [bx, by, br] of blooms) {
      drawBlossom(ctx, bx, by, br, "rgba(247, 168, 196, 0.88)", "#FFE6F0");
    }
    // Delicate resting petals bottom-left
    const petals = [
      [w * 0.08, h * 0.78, 9, 0.4], [w * 0.14, h * 0.84, 7, -0.5],
      [w * 0.05, h * 0.88, 11, 1.1], [w * 0.22, h * 0.9, 8, 0.2],
      [w * 0.12, h * 0.34, 7, 0.7], [w * 0.82, h * 0.72, 8, -0.8]
    ];
    for (const [px, py, pr, rot] of petals) {
      ctx.save();
      ctx.translate(px, py); ctx.rotate(rot);
      ctx.fillStyle = "rgba(240, 143, 179, 0.5)";
      ctx.beginPath(); ctx.ellipse(0, 0, pr, pr * 0.55, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  } else if (themeId === "moon") {
    // 1. Diagonal subtle Milky Way stardust band
    ctx.save();
    ctx.translate(w * 0.5, h * 0.4);
    ctx.rotate(-0.42);
    const mw = ctx.createLinearGradient(0, -140, 0, 140);
    mw.addColorStop(0, "rgba(120, 155, 235, 0)");
    mw.addColorStop(0.5, "rgba(140, 178, 255, 0.085)");
    mw.addColorStop(1, "rgba(120, 155, 235, 0)");
    ctx.fillStyle = mw;
    ctx.fillRect(-w, -140, w * 2, 280);
    ctx.restore();

    // 2. Varied starfield + soft diffraction cross-flares on brightest stars
    for (let i = 0; i < 110; i++) {
      const sx = rnd() * w;
      const sy = rnd() * h * 0.8;
      const sr = 0.5 + rnd() * 1.65;
      const alpha = 0.22 + rnd() * 0.72;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = i % 7 === 0 ? "#D6E6FF" : (i % 11 === 0 ? "#FFF4DB" : "#FFFFFF");
      ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
      if (sr > 1.85) {
        ctx.globalAlpha = alpha * 0.5;
        ctx.strokeStyle = "#DCEBFF";
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(sx - 6, sy); ctx.lineTo(sx + 6, sy);
        ctx.moveTo(sx, sy - 6); ctx.lineTo(sx, sy + 6);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    // 3. Realistic full moon with atmospheric halo & lunar maria/craters
    const mx = w - Math.min(108, w * 0.18), my = 138, mr = Math.min(52, Math.max(38, w * 0.075));
    const halo = ctx.createRadialGradient(mx, my, mr * 0.85, mx, my, mr * 3.6);
    halo.addColorStop(0, "rgba(218, 234, 255, 0.34)");
    halo.addColorStop(0.28, "rgba(148, 185, 255, 0.14)");
    halo.addColorStop(0.65, "rgba(85, 124, 210, 0.04)");
    halo.addColorStop(1, "rgba(85, 124, 210, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(mx, my, mr * 3.6, 0, Math.PI * 2); ctx.fill();

    ctx.save();
    ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.clip();
    // Base moon sphere with gentle limb darkening
    const disc = ctx.createRadialGradient(mx - mr * 0.22, my - mr * 0.22, mr * 0.08, mx, my, mr);
    disc.addColorStop(0, "#F8FAFF");
    disc.addColorStop(0.62, "#DCE4F2");
    disc.addColorStop(0.88, "#B2BFD6");
    disc.addColorStop(1, "#7F8FA8");
    ctx.fillStyle = disc;
    ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);

    // Lunar maria (dark basalt plains)
    const maria = [
      [-0.32, -0.22, 0.34, 0.17],
      [-0.08, -0.30, 0.24, 0.13],
      [0.26, -0.14, 0.28, 0.15],
      [0.14, 0.14, 0.22, 0.12],
      [-0.24, 0.20, 0.26, 0.12],
      [0.36, 0.12, 0.16, 0.10]
    ];
    for (const [ox, oy, rr, a] of maria) {
      const cx = mx + ox * mr, cy = my + oy * mr, cr = rr * mr;
      const mg = ctx.createRadialGradient(cx, cy, cr * 0.1, cx, cy, cr);
      mg.addColorStop(0, `rgba(92, 108, 134, ${a})`);
      mg.addColorStop(1, "rgba(92, 108, 134, 0)");
      ctx.fillStyle = mg;
      ctx.beginPath(); ctx.arc(cx, cy, cr, 0, Math.PI * 2); ctx.fill();
    }
    // Fine craters with rim highlight
    const craters = [
      [-0.38, 0.38, 0.09], [0.22, 0.42, 0.07], [-0.02, 0.12, 0.055],
      [0.42, -0.28, 0.06], [-0.12, -0.05, 0.045], [0.05, -0.44, 0.05]
    ];
    for (const [ox, oy, rr] of craters) {
      const cx = mx + ox * mr, cy = my + oy * mr, cr = rr * mr;
      ctx.fillStyle = "rgba(82, 96, 122, 0.24)";
      ctx.beginPath(); ctx.arc(cx, cy, cr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.28)";
      ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.arc(cx, cy, cr, Math.PI * 0.9, Math.PI * 1.9); ctx.stroke();
    }
    // Soft crescent-ish shadow along bottom-right edge for 3D depth
    const sh = ctx.createRadialGradient(mx + mr * 0.55, my + mr * 0.35, mr * 0.2, mx + mr * 0.55, my + mr * 0.35, mr * 1.3);
    sh.addColorStop(0, "rgba(10, 18, 42, 0.42)");
    sh.addColorStop(1, "rgba(10, 18, 42, 0)");
    ctx.fillStyle = sh;
    ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
    ctx.restore();

    // 4. Translucent night cloud wisps crossing softly near moon & sky
    const drawWisp = (cx, cy, cw, ch, op) => {
      const cg = ctx.createRadialGradient(cx, cy, ch * 0.2, cx, cy, cw * 0.55);
      cg.addColorStop(0, `rgba(170, 196, 238, ${op})`);
      cg.addColorStop(1, "rgba(170, 196, 238, 0)");
      ctx.fillStyle = cg;
      ctx.beginPath(); ctx.ellipse(cx, cy, cw * 0.55, ch * 0.5, 0, 0, Math.PI * 2); ctx.fill();
    };
    drawWisp(mx - mr * 0.6, my + mr * 0.68, mr * 3.4, 34, 0.16);
    drawWisp(w * 0.28, 220, 260, 42, 0.08);
    drawWisp(w * 0.62, h - 190, 320, 56, 0.07);

    // 5. Three-layer atmospheric misty night mountain ridges
    const drawRidge = (baseH, amp1, amp2, seedOff, fill) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 18) {
        const y = h - baseH + Math.sin(x * 0.0055 + seedOff) * amp1 + Math.cos(x * 0.014 + seedOff * 1.7) * amp2;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
    };
    drawRidge(170, 34, 14, 0.6, "rgba(28, 44, 84, 0.52)");
    drawRidge(118, 26, 12, 2.3, "rgba(16, 27, 58, 0.78)");
    drawRidge(68, 18, 9, 4.1, "rgba(7, 13, 30, 0.94)");
  } else if (themeId === "calm") {
    // Botanical sage leaf fronds gently tucked into top-left and bottom-right corners
    ctx.save();
    ctx.strokeStyle = "rgba(74, 120, 94, 0.45)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-10, 140);
    ctx.quadraticCurveTo(75, 118, 130, 88);
    ctx.stroke();
    drawLeaf(ctx, 18, 132, 34, -0.9, "rgba(107, 154, 124, 0.38)");
    drawLeaf(ctx, 42, 126, 30, 0.5, "rgba(130, 173, 144, 0.34)");
    drawLeaf(ctx, 74, 114, 32, -0.7, "rgba(74, 120, 94, 0.34)");
    drawLeaf(ctx, 102, 102, 26, 0.4, "rgba(130, 173, 144, 0.34)");

    ctx.beginPath();
    ctx.moveTo(w + 10, h - 90);
    ctx.quadraticCurveTo(w - 85, h - 125, w - 150, h - 175);
    ctx.stroke();
    drawLeaf(ctx, w - 25, h - 102, 40, -2.1, "rgba(107, 154, 124, 0.38)");
    drawLeaf(ctx, w - 62, h - 118, 36, -3.5, "rgba(130, 173, 144, 0.34)");
    drawLeaf(ctx, w - 98, h - 140, 34, -2.2, "rgba(74, 120, 94, 0.34)");
    drawLeaf(ctx, w - 128, h - 160, 28, -3.4, "rgba(130, 173, 144, 0.32)");
    ctx.restore();
  } else if (themeId === "mint") {
    // Crisp layered static turquoise aurora ribbons
    const bands = [
      { y: h * 0.24, amp: 34, color: "rgba(45, 212, 191, 0.16)" },
      { y: h * 0.48, amp: 42, color: "rgba(20, 184, 166, 0.11)" },
      { y: h * 0.72, amp: 28, color: "rgba(56, 189, 248, 0.10)" }
    ];
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i];
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 24) {
        const y = b.y + Math.sin(x * 0.007 + i * 1.9) * b.amp;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = b.color;
      ctx.fill();
    }
  } else if (themeId === "sunset") {
    // Muted, low-glare dusky golden-rose sun behind hazy mauve ridges
    const sx = w * 0.5, sy = h * 0.70;
    const g = ctx.createRadialGradient(sx, sy, 18, sx, sy, Math.max(180, w * 0.38));
    g.addColorStop(0, "rgba(226, 162, 128, 0.36)");
    g.addColorStop(0.5, "rgba(196, 128, 126, 0.14)");
    g.addColorStop(1, "rgba(196, 128, 126, 0)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(sx, sy, Math.max(180, w * 0.38), 0, Math.PI * 2); ctx.fill();

    ctx.fillStyle = "rgba(242, 198, 168, 0.58)";
    ctx.beginPath(); ctx.arc(sx, sy, 48, 0, Math.PI * 2); ctx.fill();

    // Soft distant hazy ridges (muted plum-terracotta)
    ctx.fillStyle = "rgba(168, 114, 116, 0.22)";
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h - 130);
    ctx.quadraticCurveTo(w * 0.24, h - 190, w * 0.5, h - 125);
    ctx.quadraticCurveTo(w * 0.78, h - 80, w, h - 155);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "rgba(130, 86, 94, 0.22)";
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h - 82);
    ctx.quadraticCurveTo(w * 0.3, h - 130, w * 0.62, h - 78);
    ctx.quadraticCurveTo(w * 0.86, h - 42, w, h - 98);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
  } else if (themeId === "minimal-dark") {
    // Ultra-subtle architectural hairline grid for OLED minimal
    ctx.strokeStyle = "rgba(255, 255, 255, 0.035)";
    ctx.lineWidth = 1;
    const step = 36;
    ctx.beginPath();
    for (let x = 0; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = 0; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
  }
}

let _fxResizeT = null;
window.addEventListener("resize", () => {
  clearTimeout(_fxResizeT);
  _fxResizeT = setTimeout(() => drawStaticThemeBg(getCurrentTheme()), 160);
});

// ==================== OFFLINE STATUS ====================
function updateOnlineStatus() {
  const banner = document.getElementById("offline-banner");
  if (!banner) return;
  banner.classList.toggle("hidden", navigator.onLine);
}
window.addEventListener("online", updateOnlineStatus);
window.addEventListener("offline", updateOnlineStatus);

// ==================== SETUP SCREEN ====================
window.showTaoNha = () => {
  document.getElementById("setup-choice").classList.add("hidden");
  document.getElementById("setup-tao").classList.remove("hidden");
};
window.showVaoNha = () => {
  document.getElementById("setup-choice").classList.add("hidden");
  document.getElementById("setup-vao").classList.remove("hidden");
};
window.backSetup = () => {
  document.getElementById("setup-choice").classList.remove("hidden");
  document.getElementById("setup-tao").classList.add("hidden");
  document.getElementById("setup-vao").classList.add("hidden");
};

window.taoNha = async (btn) => {
  const t1 = document.getElementById("inp-ten1").value.trim();
  const t2 = document.getElementById("inp-ten2").value.trim();
  if (!t1 || !t2) return toast("Nhập đủ tên 2 người");
  const el = resolveBtn(btn, "#setup-tao .btn-primary");

  return withActionLock("tao-nha", el, "⏳ Đang tạo nhà...", async () => {
    try {
      let ma = null;
      for (let i = 0; i < 6; i++) {
        const candidate = sinhMaNha();
        const exists = await getDoc(doc(db, "houses", candidate));
        if (!exists.exists()) { ma = candidate; break; }
      }
      if (!ma) return toast("Không tạo được mã nhà, thử lại");

      await setDoc(doc(db, "houses", ma), {
        ten: "Nhà của " + t1 + " và " + t2,
        nguois: [
          { id: "p1", ten: t1 },
          { id: "p2", ten: t2 }
        ],
        createdAt: Date.now()
      });
      maNha = ma;
      localStorage.setItem("maNha", ma);
      toast("Đã tạo nhà: " + ma);
      khoiDongApp();
    } catch (e) {
      console.error(e);
      toast("Lỗi tạo nhà: " + e.message);
    }
  });
};

window.vaoNha = async (btn) => {
  const ma = document.getElementById("inp-ma").value.trim().toUpperCase();
  if (!ma) return toast("Nhập mã nhà");
  const el = resolveBtn(btn, "#setup-vao .btn-primary");

  return withActionLock("vao-nha", el, "⏳ Đang vào nhà...", async () => {
    try {
      const snap = await getDoc(doc(db, "houses", ma));
      if (!snap.exists()) return toast("Mã nhà không tồn tại");
      maNha = ma;
      localStorage.setItem("maNha", ma);
      toast("Đã vào nhà!");
      khoiDongApp();
    } catch (e) {
      console.error(e);
      toast("Lỗi: " + e.message);
    }
  });
};

// ==================== KHỞI ĐỘNG ====================
function khoiDongApp() {
  document.getElementById("scr-setup").classList.remove("active");
  document.getElementById("scr-main").classList.add("active");
  document.getElementById("ma-nha-badge").textContent = maNha;
  isLoading = true;
  listenAll();
  chonTab("home");
}

function scheduleRender(preserveInputs = true) {
  if (_rafId) cancelAnimationFrame(_rafId);
  _rafId = requestAnimationFrame(() => {
    _rafId = null;
  if (preserveInputs && tab === "caidat") {
    const active = document.activeElement;
    if (active && (active.id === "cd-ten1" || active.id === "cd-ten2" || active.id === "cd-gsheet-url")) return;
  }
    if (preserveInputs && (tab === "chitieu" || tab === "sono")) {
      const active = document.activeElement;
      if (active && (active.id === "ct-search" || active.id === "sn-search")) return;
    }
    render();
  });
}

function listenAll() {
  unsubs.forEach(u => u());
  unsubs = [];

  let loadedCount = 0;
  const markLoaded = () => {
    loadedCount++;
    if (loadedCount >= 5) {
      isLoading = false;
      onDataReadyAutoBackup();
    }
    scheduleRender();
  };

  unsubs.push(onSnapshot(doc(db, "houses", maNha), (snap) => {
    if (snap.exists()) {
      house = snap.data();
      markLoaded();
    } else {
      toast("Nhà đã bị xóa!");
      localStorage.removeItem("maNha");
      location.reload();
    }
  }));

  unsubs.push(onSnapshot(
    query(collection(db, "houses", maNha, "khoanChis")),
    (snap) => {
      khoanChis = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      markLoaded();
    }
  ));

  unsubs.push(onSnapshot(
    query(collection(db, "houses", maNha, "thanhToans")),
    (snap) => {
      thanhToans = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      markLoaded();
    }
  ));

  unsubs.push(onSnapshot(
    query(collection(db, "houses", maNha, "khoanNos")),
    (snap) => {
      khoanNos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      markLoaded();
    }
  ));

  unsubs.push(onSnapshot(
    query(collection(db, "houses", maNha, "thungRac")),
    (snap) => {
      thungRacs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      markLoaded();
    }
  ));
}

// ==================== TÍNH TOÁN ====================
// Tính bù trừ có dấu (tránh lỗi Math.abs khi thanh toán ngược chiều)
function tinhBuTru(tu, den) {
  const ds = khoanChis.filter(kc => kc.chiaDeu && !kc.daThanhToanRieng && trongKhoang(kc.ngay, tu, den));
  const tong = ds.reduce((s, k) => s + (k.soTien || 0), 0);
  const moiNguoi = tong / 2;
  const p1Tra = ds.filter(k => k.nguoiTraId === "p1").reduce((s, k) => s + (k.soTien || 0), 0);
  const p2Tra = ds.filter(k => k.nguoiTraId === "p2").reduce((s, k) => s + (k.soTien || 0), 0);

  // Dương => p2 nợ p1; Âm => p1 nợ p2
  const netTuChi = (p1Tra - p2Tra) / 2;

  const tt = thanhToans.filter(t => trongKhoang(t.ngay, tu, den));
  const p2GuiP1 = tt.filter(t => t.nguoiGuiId === "p2" && t.nguoiNhanId === "p1").reduce((s, t) => s + (t.soTien || 0), 0);
  const p1GuiP2 = tt.filter(t => t.nguoiGuiId === "p1" && t.nguoiNhanId === "p2").reduce((s, t) => s + (t.soTien || 0), 0);
  const netDaTT = p2GuiP1 - p1GuiP2; // p2 trả cho p1 làm giảm số p2 nợ p1

  const netConLai = netTuChi - netDaTT;
  const absConLai = Math.round(Math.abs(netConLai));

  let nguoiTraId = null, nguoiNhanId = null;
  if (absConLai > 0) {
    if (netConLai > 0) { nguoiTraId = "p2"; nguoiNhanId = "p1"; }
    else { nguoiTraId = "p1"; nguoiNhanId = "p2"; }
  }

  return {
    tongChiChiaDeu: tong,
    moiNguoiChiu: Math.round(moiNguoi),
    p1DaTra: p1Tra,
    p2DaTra: p2Tra,
    chenhLech: Math.round(Math.abs(netTuChi)),
    daThanhToan: Math.round(Math.abs(netDaTT)),
    conLai: absConLai,
    nguoiTraId,
    nguoiNhanId,
    daHoa: absConLai === 0,
    soKhoanChuaTT: ds.length
  };
}

function tongChiNguoi(pid, tu, den) {
  return khoanChis
    .filter(k => trongKhoang(k.ngay, tu, den) && k.nguoiTraId === pid)
    .reduce((s, k) => s + (k.soTien || 0), 0);
}

// ==================== HELPERS SỔ NỢ ====================
function getDebtStatus(kn) {
  const tong = kn.soTien || 0;
  const daTra = kn.daTraBaoNhieu || 0;
  const conLai = Math.max(0, tong - daTra);
  const duThua = Math.max(0, daTra - tong);
  const daXong = tong > 0 && daTra >= tong && duThua === 0;
  const coDu = duThua > 0;
  const pct = tong > 0 ? Math.min(100, Math.round((daTra / tong) * 100)) : 0;

  let daysLeft = null;
  let overdue = false;
  let dueSoon = false;
  if (kn.hanTra && !daXong && !coDu) {
    const todayStart = dauNgay(Date.now());
    const dueStart = dauNgay(kn.hanTra);
    daysLeft = Math.round((dueStart - todayStart) / 86400000);
    overdue = daysLeft < 0;
    dueSoon = daysLeft >= 0 && daysLeft <= 3;
  }

  return { tong, daTra, conLai, duThua, daXong, coDu, pct, daysLeft, overdue, dueSoon };
}

function getDebtDirectionText(kn) {
  const owner = getNhanChuSoHuu(kn.nguoiGhiId);
  const person = escapeHtml(kn.tenNguoiNo || "?");
  if (kn.loai === "THU") {
    return `${person} <span class="arrow-badge thu">nợ</span> ${escapeHtml(owner)}`;
  }
  return `${escapeHtml(owner)} <span class="arrow-badge chi">nợ</span> ${person}`;
}

function getDueBadgeHtml(st) {
  if (st.daysLeft === null) return "";
  if (st.overdue) return `<span class="badge red">⏰ Quá hạn ${Math.abs(st.daysLeft)} ngày</span>`;
  if (st.daysLeft === 0) return `<span class="badge orange">⏰ Đến hạn hôm nay</span>`;
  if (st.dueSoon) return `<span class="badge orange">📅 Còn ${st.daysLeft} ngày</span>`;
  return `<span class="badge blue">📅 Còn ${st.daysLeft} ngày</span>`;
}

// ==================== RENDER ====================
window.chonTab = (t) => {
  tab = t;
  document.querySelectorAll(".nav-item").forEach(el => el.classList.toggle("active", el.dataset.tab === t));
  const titles = { home: "Trang chủ", chitieu: "Chi tiêu", tongket: "Tổng kết", sono: "Sổ nợ", caidat: "Cài đặt" };
  document.getElementById("header-title").textContent = titles[t];
  render();
  document.getElementById("app-content").scrollTop = 0;
};

window.onFabClick = () => {
  if (tab === "home" || tab === "chitieu") moThemKhoanChi();
};

function render() {
  if (!house) {
    document.getElementById("app-content").innerHTML = `<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>`;
    return;
  }

  document.getElementById("header-sub").textContent =
    tab === "sono"
      ? `${house.ten || "Nhà của " + getTenNguoi("p1") + " & " + getTenNguoi("p2")}`
      : `Tháng ${thangHienTai.getMonth() + 1}/${thangHienTai.getFullYear()}`;

  const fab = document.getElementById("fab");
  fab.style.display = (tab === "home" || tab === "chitieu") ? "flex" : "none";

  const content = document.getElementById("app-content");
  if (isLoading) {
    content.innerHTML = `<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>`;
    return;
  }

  if (tab === "home") content.innerHTML = renderHome();
  else if (tab === "chitieu") content.innerHTML = renderChiTieu();
  else if (tab === "tongket") content.innerHTML = renderTongKet();
  else if (tab === "sono") content.innerHTML = renderSoNo();
  else if (tab === "caidat") content.innerHTML = renderCaiDat();
}

function renderThangNav() {
  const showToday = !laThangHienTai();
  return `<div class="thang-nav">
    <button onclick="doiThang(-1)" aria-label="Tháng trước">◀</button>
    <div class="thang-center">
      <div class="thang-ten">Tháng ${thangHienTai.getMonth() + 1}/${thangHienTai.getFullYear()}</div>
      ${showToday ? `<button class="thang-today-btn" onclick="veThangNay()">Hôm nay</button>` : ""}
    </div>
    <button onclick="doiThang(1)" aria-label="Tháng sau">▶</button>
  </div>`;
}

window.doiThang = (d) => {
  thangHienTai = new Date(thangHienTai.getFullYear(), thangHienTai.getMonth() + d, 1);
  ngayChon = -1;
  render();
};

window.veThangNay = () => {
  thangHienTai = new Date();
  ngayChon = -1;
  render();
};

function renderCompareBadge(cur, prev) {
  if (prev <= 0) return "";
  const diff = cur - prev;
  const pct = Math.round((Math.abs(diff) / prev) * 100);
  if (pct === 0) return `<div class="compare-pill flat">≈ Bằng tháng trước</div>`;
  if (diff > 0) return `<div class="compare-pill up">▲ +${pct}% so với tháng trước</div>`;
  return `<div class="compare-pill down">▼ -${pct}% so với tháng trước</div>`;
}

// ==================== TAB: TRANG CHỦ ====================
function renderHome() {
  const tu = dauThang(thangHienTai);
  const den = dauThangSau(thangHienTai);
  const prevDate = new Date(thangHienTai.getFullYear(), thangHienTai.getMonth() - 1, 1);
  const prevTu = dauThang(prevDate), prevDen = dauThangSau(prevDate);

  const kq = tinhBuTru(tu, den);
  const tongAll = khoanChis.filter(k => trongKhoang(k.ngay, tu, den)).reduce((s, k) => s + (k.soTien || 0), 0);
  const tongPrev = khoanChis.filter(k => trongKhoang(k.ngay, prevTu, prevDen)).reduce((s, k) => s + (k.soTien || 0), 0);
  const p1 = getTenNguoi("p1"), p2 = getTenNguoi("p2");

  // Debt summary alert
  const snOverdue = khoanNos.filter(k => getDebtStatus(k).overdue).length;
  const snNet = khoanNos.reduce((s, k) => {
    const st = getDebtStatus(k);
    if (st.daXong) return s;
    const rem = k.soTien - (k.daTraBaoNhieu || 0);
    return s + (k.loai === "THU" ? rem : -rem);
  }, 0);

  let html = renderThangNav();

  // Nhắc backup định kỳ (> 7 ngày)
  const daysSinceBackup = lastBackupAt ? Math.floor((Date.now() - lastBackupAt) / 86400000) : 999;
  if ((khoanChis.length > 0 || khoanNos.length > 0) && daysSinceBackup >= BACKUP_REMIND_DAYS) {
    html += `<div class="backup-reminder">
      <span>⚠️ ${lastBackupAt ? `${daysSinceBackup} ngày chưa backup` : "Chưa có bản backup nào"}</span>
      <button class="btn btn-small btn-primary" onclick="xuatBackup(this)">Backup ngay</button>
    </div>`;
  }

  // Lưới 2 ô chỉ số nhanh kiểu RPG
  const todayStart = dauNgay(Date.now());
  const homNayChi = khoanChis.filter(k => k.ngay >= todayStart && k.ngay < todayStart + 86400000).reduce((s, k) => s + (k.soTien || 0), 0);
  html += `<div class="rpg-stats-grid">
    <div class="rpg-stat">
      <div class="stat-lbl">⚡ Hôm nay chi</div>
      <div class="stat-val">${fmtVnd(homNayChi)}</div>
    </div>
    <div class="rpg-stat" style="cursor:pointer" onclick="chonTab('chitieu');setCtFilter('chuatt')">
      <div class="stat-lbl">📌 Chưa tất toán</div>
      <div class="stat-val" style="color:${kq.soKhoanChuaTT > 0 ? "var(--primary)" : "var(--green)"}">${kq.soKhoanChuaTT} khoản</div>
    </div>
  </div>`;

  html += `<div class="card hero-card">
    <div class="card-title">💰 Tổng chi tháng ${thangHienTai.getMonth() + 1}</div>
    <div class="card-big-amount">${fmtVnd(tongAll)}</div>
    ${renderCompareBadge(tongAll, tongPrev)}
    ${tongAll !== kq.tongChiChiaDeu ? `<div class="muted" style="margin-top:6px">Chi chung chưa tất toán: <b>${fmtVnd(kq.tongChiChiaDeu)}</b> (${kq.soKhoanChuaTT} khoản)</div>` : ""}
  </div>`;

  html += `<div class="card">
    <div class="card-title">💱 Bù trừ chi phí chung</div>
    <div class="card-row"><span class="lbl">Tổng chi chung (chưa TT)</span><span class="val">${fmtVnd(kq.tongChiChiaDeu)}</span></div>
    <div class="card-row"><span class="lbl">Mỗi người chịu</span><span class="val">${fmtVnd(kq.moiNguoiChiu)}</span></div>
    <div class="card-divider"></div>
    <div class="card-row"><span class="lbl">${escapeHtml(p1)} đã trả</span><span class="val" style="color:var(--primary)">${fmtVnd(kq.p1DaTra)}</span></div>
    <div class="card-row"><span class="lbl">${escapeHtml(p2)} đã trả</span><span class="val" style="color:var(--secondary)">${fmtVnd(kq.p2DaTra)}</span></div>
    ${kq.daThanhToan > 0 ? `<div class="card-row"><span class="lbl">Đã chuyển bù trừ</span><span class="val">− ${fmtVnd(kq.daThanhToan)}</span></div>` : ""}
    <div class="status-box ${kq.daHoa ? "hoa" : "win"}">
      ${kq.daHoa
        ? `<div style="font-weight:800;color:var(--green)">🎉 Đã hòa</div><div class="muted">Không ai nợ ai trong tháng này</div>`
        : `<div class="direction-line">
             <span>${kq.nguoiTraId === "p1" ? escapeHtml(p1) : escapeHtml(p2)}</span>
             <span class="dir-arrow chi">cần trả</span>
             <span>${kq.nguoiNhanId === "p1" ? escapeHtml(p1) : escapeHtml(p2)}</span>
           </div>
           <div class="big">${fmtVnd(kq.conLai)}</div>`}
    </div>
    ${!kq.daHoa ? `<button class="btn btn-primary" onclick="tatToanChung(this)">✅ Tất toán ${kq.soKhoanChuaTT} khoản chung</button>` : ""}
  </div>`;

  if (khoanNos.length > 0) {
    html += `<div class="card" onclick="chonTab('sono')" style="cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:10px">
      <div>
        <div class="card-title" style="margin-bottom:2px">💸 Sổ nợ bên ngoài</div>
        <div style="font-weight:800;font-size:15px;color:${snNet >= 0 ? "var(--green)" : "var(--orange)"}">
          ${snNet === 0 ? "Đã cân bằng" : (snNet > 0 ? `Ròng: +${fmtVnd(snNet)} (người khác nợ mình)` : `Ròng: −${fmtVnd(Math.abs(snNet))} (mình nợ người khác)`)}
        </div>
        ${snOverdue > 0 ? `<div class="badge red" style="margin-top:4px">⏰ ${snOverdue} khoản quá hạn</div>` : ""}
      </div>
      <span class="muted" style="font-size:18px">›</span>
    </div>`;
  }

  html += `<div class="section">
    <span>🧾 Hoạt động gần đây</span>
    <button class="btn-text" style="width:auto;padding:0;margin:0;font-size:12px" onclick="chonTab('chitieu')">Xem tất cả ›</button>
  </div>`;

  const ganDay = khoanChis
    .filter(k => trongKhoang(k.ngay, tu, den))
    .sort((a, b) => b.ngay - a.ngay)
    .slice(0, 8);

  if (ganDay.length === 0) {
    html += `<div class="empty"><div class="icon">📭</div>Chưa có khoản chi nào trong tháng này</div>`;
  } else {
    ganDay.forEach(k => html += renderItemKhoanChi(k));
  }

  return html;
}

function renderItemKhoanChi(k) {
  const lc = timLoai(k.loai);
  const nguoi = getTenNguoi(k.nguoiTraId);
  const daTT = !!k.daThanhToanRieng;
  return `<div class="item ${daTT ? "done" : ""}" onclick="xemChiTiet('${k.id}')">
    <div class="item-icon" style="background:${lc.mau}22">${lc.icon}</div>
    <div class="item-body">
      <div class="item-title">${escapeHtml(k.ten)}${daTT ? " ✅" : ""}</div>
      <div class="item-sub">${escapeHtml(nguoi)} trả • ${fmtGio(k.ngay)}${!k.chiaDeu ? " • riêng" : (daTT ? " • đã TT" : "")}</div>
    </div>
    <div class="item-amount" style="${daTT ? "color:var(--muted)" : ""}">${fmtVnd(k.soTien)}</div>
  </div>`;
}

// ==================== TAB: CHI TIÊU ====================
function renderChiTieuResults() {
  const tu = dauThang(thangHienTai);
  const den = dauThangSau(thangHienTai);
  const monthList = khoanChis.filter(k => trongKhoang(k.ngay, tu, den));
  const q = normName(ctSearch);

  const ds = monthList.filter(k => {
    if (ctFilter === "chuatt" && !(k.chiaDeu && !k.daThanhToanRieng)) return false;
    if (ctFilter === "chung" && !k.chiaDeu) return false;
    if (ctFilter === "rieng" && k.chiaDeu) return false;
    if (ctFilter === "p1" && k.nguoiTraId !== "p1") return false;
    if (ctFilter === "p2" && k.nguoiTraId !== "p2") return false;
    if (ctLoai !== "all" && k.loai !== ctLoai) return false;
    if (q) {
      const hay = normName(`${k.ten || ""} ${k.gc || ""} ${timLoai(k.loai).ten}`);
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const groups = {};
  ds.forEach(k => {
    const key = dauNgay(k.ngay);
    (groups[key] = groups[key] || []).push(k);
  });
  const days = Object.keys(groups).map(Number).sort((a, b) => b - a);
  const tongLoc = ds.reduce((s, k) => s + (k.soTien || 0), 0);

  let html = "";
  if (days.length === 0) {
    html += `<div class="empty"><div class="icon">📭</div>${monthList.length === 0 ? "Tháng này chưa có khoản chi nào" : "Không có khoản chi khớp bộ lọc"}</div>`;
  } else {
    days.forEach(day => {
      const itemsOfDay = groups[day].sort((a, b) => b.ngay - a.ngay);
      const tong = itemsOfDay.reduce((s, k) => s + (k.soTien || 0), 0);
      html += `<div class="section">
        <span>${fmtNgay(day)} <span class="muted">${fmtThu(day)}</span></span>
        <span style="color:var(--primary)">${fmtVnd(tong)}</span>
      </div>`;
      itemsOfDay.forEach(k => html += renderItemKhoanChi(k));
    });
  }

  html += `<div class="card" style="margin-top:14px">
    <div class="card-title">${(ctFilter !== "all" || ctLoai !== "all" || ctSearch) ? `TỔNG ĐANG LỌC (${ds.length} KHOẢN)` : `TỔNG THÁNG ${thangHienTai.getMonth() + 1} (${ds.length} KHOẢN)`}</div>
    <div class="card-big-amount">${fmtVnd(tongLoc)}</div>
  </div>`;
  return html;
}

function renderChiTieu() {
  const p1 = getTenNguoi("p1"), p2 = getTenNguoi("p2");
  let html = renderThangNav();
  const activeFilterCount = (ctFilter !== "all" ? 1 : 0) + (ctLoai !== "all" ? 1 : 0);

  html += `<div class="filter-toolbar">
    <div class="search-row">
      <span class="search-icon">🔍</span>
      <input id="ct-search" placeholder="Tìm tên khoản chi, ghi chú..." value="${escapeHtml(ctSearch)}" oninput="onCtSearch(this.value)">
      <button id="ct-search-clear" class="search-clear ${ctSearch ? "" : "hidden"}" onclick="clearCtSearch()" aria-label="Xóa tìm kiếm">✕</button>
    </div>
    <button class="filter-toggle-btn ${ctShowFilter || activeFilterCount > 0 ? "active" : ""}" onclick="toggleCtFilterPanel()">
      ⚙️ Lọc${activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
    </button>
  </div>`;

  if (ctShowFilter) {
    html += `<div class="filter-panel">
      <div class="chips">
        ${[
          ["all", "Tất cả"],
          ["chuatt", "Chưa TT"],
          ["chung", "Chia đều"],
          ["rieng", "Riêng"],
          ["p1", p1],
          ["p2", p2]
        ].map(([id, lbl]) => `<button class="chip ${ctFilter === id ? "active" : ""}" onclick="setCtFilter('${id}')">${escapeHtml(lbl)}</button>`).join("")}
      </div>
      <div class="chips">
        <button class="chip ${ctLoai === "all" ? "active" : ""}" onclick="setCtLoai('all')">Tất cả loại</button>
        ${DS_LOAI.map(l => `<button class="chip ${ctLoai === l.ma ? "active" : ""}" onclick="setCtLoai('${l.ma}')">${l.icon} ${l.ten}</button>`).join("")}
      </div>
    </div>`;
  }

  html += `<div id="ct-results">${renderChiTieuResults()}</div>`;
  return html;
}

window.onCtSearch = (val) => {
  ctSearch = val;
  const clearBtn = document.getElementById("ct-search-clear");
  if (clearBtn) clearBtn.classList.toggle("hidden", !val);
  const res = document.getElementById("ct-results");
  if (res) res.innerHTML = renderChiTieuResults();
  else render();
};
window.clearCtSearch = () => {
  ctSearch = "";
  const inp = document.getElementById("ct-search");
  if (inp) { inp.value = ""; inp.focus(); }
  const clearBtn = document.getElementById("ct-search-clear");
  if (clearBtn) clearBtn.classList.add("hidden");
  const res = document.getElementById("ct-results");
  if (res) res.innerHTML = renderChiTieuResults();
  else render();
};
window.setCtFilter = (f) => { ctFilter = f; render(); };
window.setCtLoai = (l) => { ctLoai = l; render(); };
window.toggleCtFilterPanel = () => { ctShowFilter = !ctShowFilter; render(); };

// ==================== TAB: TỔNG KẾT ====================
function renderDonutSvg(arr, tong) {
  const size = 148, stroke = 22, r = (size - stroke) / 2;
  const cx = size / 2, cy = size / 2;
  const C = 2 * Math.PI * r;
  let offset = 0;

  const segs = arr.map(([ma, tien]) => {
    const lc = timLoai(ma);
    const frac = tong > 0 ? tien / tong : 0;
    const len = frac * C;
    const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${lc.mau}" stroke-width="${stroke}" stroke-dasharray="${len} ${C}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})" />`;
    offset += len;
    return seg;
  }).join("");

  return `<div class="donut-svg-box">
    <svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--surface-var)" stroke-width="${stroke}"/>
      ${segs}
    </svg>
    <div class="donut-center">
      <div class="lbl">Tổng chi</div>
      <div class="val">${fmtGon(tong)}</div>
    </div>
  </div>`;
}

function renderTongKet() {
  const tu = dauThang(thangHienTai);
  const den = dauThangSau(thangHienTai);
  const prevDate = new Date(thangHienTai.getFullYear(), thangHienTai.getMonth() - 1, 1);
  const tongPrev = khoanChis.filter(k => trongKhoang(k.ngay, dauThang(prevDate), dauThangSau(prevDate))).reduce((s, k) => s + (k.soTien || 0), 0);

  const monthItems = khoanChis.filter(k => trongKhoang(k.ngay, tu, den));
  const tong = monthItems.reduce((s, k) => s + (k.soTien || 0), 0);
  const kq = tinhBuTru(tu, den);
  const p1 = getTenNguoi("p1"), p2 = getTenNguoi("p2");

  const p1TongChi = tongChiNguoi("p1", tu, den);
  const p2TongChi = tongChiNguoi("p2", tu, den);

  let html = renderThangNav();

  const y = thangHienTai.getFullYear(), m = thangHienTai.getMonth();
  const firstDay = new Date(y, m, 1).getDay();
  const offset = (firstDay + 6) % 7;
  const soNgay = new Date(y, m + 1, 0).getDate();
  const todayStart = dauNgay(Date.now());

  html += `<div class="lich">
    <div class="lich-grid">
      ${["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map(t => `<div class="lich-thu">${t}</div>`).join("")}
      ${Array(offset).fill("<div></div>").join("")}
      ${Array.from({ length: soNgay }, (_, i) => {
        const ngay = i + 1;
        const d1 = new Date(y, m, ngay).getTime();
        const d2 = new Date(y, m, ngay + 1).getTime();
        const dt = khoanChis.filter(k => k.ngay >= d1 && k.ngay < d2).reduce((s, k) => s + (k.soTien || 0), 0);
        const sel = ngayChon === ngay;
        const isToday = d1 === todayStart;
        return `<button class="lich-ngay ${sel ? "chon" : ""} ${isToday ? "today" : ""}" onclick="chonNgay(${ngay})">
          <div>${ngay}</div>
          ${dt > 0 ? `<div class="amount">${fmtGon(dt)}</div>` : ""}
        </button>`;
      }).join("")}
    </div>
    <div class="muted" style="text-align:center;margin-top:8px">👆 Chạm vào ngày để xem chi tiết</div>
  </div>`;

  if (ngayChon > 0) {
    const d1 = new Date(y, m, ngayChon).getTime();
    const d2 = new Date(y, m, ngayChon + 1).getTime();
    const dsNgay = khoanChis.filter(k => k.ngay >= d1 && k.ngay < d2).sort((a, b) => b.ngay - a.ngay);
    const tongNgay = dsNgay.reduce((s, k) => s + (k.soTien || 0), 0);
    html += `<div class="section">
      <span>📅 Ngày ${ngayChon}/${m + 1}/${y}</span>
      <span style="color:var(--primary)">${fmtVnd(tongNgay)}</span>
    </div>`;
    if (dsNgay.length === 0) html += `<div class="empty">Không có khoản chi nào</div>`;
    else dsNgay.forEach(k => html += renderItemKhoanChi(k));
  }

  html += `<div class="section">📊 Tổng kết tháng ${m + 1}</div>
  <div class="card">
    <div class="card-title">💸 Tổng chi</div>
    <div class="card-big-amount">${fmtVnd(tong)}</div>
    ${renderCompareBadge(tong, tongPrev)}
    <div class="card-divider"></div>
    <div style="display:flex;gap:14px">
      <div style="flex:1">
        <div class="muted">👤 ${escapeHtml(p1)} đã chi</div>
        <div style="font-weight:800;font-size:15px">${fmtVnd(p1TongChi)}</div>
        ${p1TongChi !== kq.p1DaTra ? `<div class="small-note">Chia đều chưa TT: ${fmtVnd(kq.p1DaTra)}</div>` : ""}
      </div>
      <div style="flex:1">
        <div class="muted">👤 ${escapeHtml(p2)} đã chi</div>
        <div style="font-weight:800;font-size:15px">${fmtVnd(p2TongChi)}</div>
        ${p2TongChi !== kq.p2DaTra ? `<div class="small-note">Chia đều chưa TT: ${fmtVnd(kq.p2DaTra)}</div>` : ""}
      </div>
    </div>
  </div>`;

  html += `<div class="card">
    <div class="card-title">⚖️ Số dư cuối tháng</div>
    <div class="status-box ${kq.daHoa ? "hoa" : "win"}" style="margin-top:6px">
      ${kq.daHoa
        ? `<div style="font-weight:800;color:var(--green)">Đã hòa 🎉</div>`
        : `<div class="direction-line">
             <span>${kq.nguoiTraId === "p1" ? escapeHtml(p1) : escapeHtml(p2)}</span>
             <span class="dir-arrow chi">nợ</span>
             <span>${kq.nguoiNhanId === "p1" ? escapeHtml(p1) : escapeHtml(p2)}</span>
           </div>
           <div class="big">${fmtVnd(kq.conLai)}</div>`}
    </div>
    ${!kq.daHoa ? `<button class="btn btn-primary" onclick="tatToanChung(this)">✅ Tất toán ${kq.soKhoanChuaTT} khoản chung</button>` : ""}
  </div>`;

  const theoLoai = {};
  monthItems.forEach(k => {
    theoLoai[k.loai] = (theoLoai[k.loai] || 0) + (k.soTien || 0);
  });
  const arr = Object.entries(theoLoai).sort((a, b) => b[1] - a[1]);

  if (arr.length > 0) {
    html += `<div class="section">🏷 Phân bổ theo loại</div>`;
    html += `<div class="card">
      <div class="donut-wrap">
        ${renderDonutSvg(arr, tong)}
        <div class="donut-legend">
          ${arr.map(([ma, tien]) => {
            const lc = timLoai(ma);
            const pct = tong > 0 ? (tien * 100 / tong).toFixed(1) : 0;
            return `<div class="legend-row">
              <span class="legend-dot" style="background:${lc.mau}"></span>
              <span style="flex:1">${lc.icon} ${lc.ten}</span>
              <span class="muted">${pct}%</span>
              <span style="font-weight:700">${fmtGon(tien)}</span>
            </div>`;
          }).join("")}
        </div>
      </div>
    </div>`;

    arr.forEach(([ma, tien]) => {
      const lc = timLoai(ma);
      const pct = tong > 0 ? (tien * 100 / tong).toFixed(1) : 0;
      html += `<div class="card" style="padding:12px">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">
          <div class="item-icon" style="background:${lc.mau}22;width:36px;height:36px;font-size:17px">${lc.icon}</div>
          <div style="flex:1">
            <div style="font-weight:700;font-size:14px">${lc.ten}</div>
            <div class="muted">${pct}%</div>
          </div>
          <div style="font-weight:800">${fmtVnd(tien)}</div>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${pct}%;background:${lc.mau}"></div>
        </div>
      </div>`;
    });
  }

  return html;
}

window.chonNgay = (n) => { ngayChon = (ngayChon === n) ? -1 : n; render(); };

// ==================== TAB: SỔ NỢ (XÂY LẠI MỚI) ====================
function renderSoNoResults() {
  const q = normName(snSearch);
  const filtered = khoanNos.filter(k => {
    const st = getDebtStatus(k);
    if (snFilter === "open" && st.daXong) return false;
    if (snFilter === "thu" && (k.loai !== "THU" || st.daXong)) return false;
    if (snFilter === "chi" && (k.loai !== "CHI" || st.daXong)) return false;
    if (snFilter === "overdue" && !st.overdue) return false;
    if (snFilter === "done" && !st.daXong) return false;
    if (q) {
      const hay = normName(`${k.tenNguoiNo || ""} ${k.gc || ""}`);
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Sort: overdue first, then due soon, then open before done, then newest
  const sorted = [...filtered].sort((a, b) => {
    const sa = getDebtStatus(a), sb = getDebtStatus(b);
    if (sa.overdue !== sb.overdue) return sa.overdue ? -1 : 1;
    if (sa.daXong !== sb.daXong) return sa.daXong ? 1 : -1;
    if (sa.daysLeft !== null && sb.daysLeft !== null && sa.daysLeft !== sb.daysLeft) return sa.daysLeft - sb.daysLeft;
    return (b.ngay || 0) - (a.ngay || 0);
  });

  if (sorted.length === 0) {
    return `<div class="empty"><div class="icon">✨</div>${khoanNos.length === 0 ? "Chưa có khoản nợ nào" : "Không có khoản nợ khớp bộ lọc"}</div>`;
  }
  if (snView === "person") return renderSoNoTheoNguoi(sorted);
  return sorted.map(kn => renderDebtCard(kn)).join("");
}

function renderSoNo() {
  let tongPhaiThu = 0, tongPhaiTra = 0, soQuaHan = 0, soDangNo = 0;

  khoanNos.forEach(k => {
    const st = getDebtStatus(k);
    if (!st.daXong && !st.coDu) {
      soDangNo++;
      if (k.loai === "THU") tongPhaiThu += st.conLai;
      else tongPhaiTra += st.conLai;
      if (st.overdue) soQuaHan++;
    }
  });
  const chenhLechRong = tongPhaiThu - tongPhaiTra;

  let html = `<div class="card">
    <div class="debt-summary-grid">
      <div class="debt-stat-box thu">
        <div class="debt-stat-lbl">📥 Người khác nợ mình</div>
        <div class="debt-stat-val">${fmtVnd(tongPhaiThu)}</div>
      </div>
      <div class="debt-stat-box chi">
        <div class="debt-stat-lbl">📤 Mình nợ người khác</div>
        <div class="debt-stat-val">${fmtVnd(tongPhaiTra)}</div>
      </div>
    </div>
    <div class="debt-net-bar">
      <span class="muted">⚖️ Chênh lệch ròng</span>
      <strong style="color:${chenhLechRong > 0 ? "var(--green)" : (chenhLechRong < 0 ? "var(--orange)" : "var(--muted)")}">
        ${chenhLechRong === 0 ? "0 đ (cân bằng)" : (chenhLechRong > 0 ? `+${fmtVnd(chenhLechRong)}` : `−${fmtVnd(Math.abs(chenhLechRong))}`)}
      </strong>
    </div>
    <div class="debt-badges" style="margin-top:8px">
      <span class="badge primary">Đang theo dõi: ${soDangNo} khoản</span>
      ${soQuaHan > 0 ? `<span class="badge red">⏰ ${soQuaHan} quá hạn</span>` : ""}
    </div>
  </div>`;

  html += `<div class="segmented">
    <button class="${snView === "person" ? "active" : ""}" onclick="setSnView('person')">👥 Theo người</button>
    <button class="${snView === "item" ? "active" : ""}" onclick="setSnView('item')">📄 Theo khoản</button>
  </div>`;

  const snFilterActive = snFilter !== "open";
  html += `<div class="filter-toolbar">
    <div class="search-row">
      <span class="search-icon">🔍</span>
      <input id="sn-search" placeholder="Tìm tên người, ghi chú..." value="${escapeHtml(snSearch)}" oninput="onSnSearch(this.value)">
      <button id="sn-search-clear" class="search-clear ${snSearch ? "" : "hidden"}" onclick="clearSnSearch()" aria-label="Xóa tìm kiếm">✕</button>
    </div>
    <button class="filter-toggle-btn ${snShowFilter || snFilterActive ? "active" : ""}" onclick="toggleSnFilterPanel()">
      ⚙️ Lọc${snFilterActive ? " (1)" : ""}
    </button>
  </div>`;

  if (snShowFilter) {
    html += `<div class="filter-panel">
      <div class="chips">
        ${[
          ["open", "Đang nợ"],
          ["thu", "Họ nợ mình"],
          ["chi", "Mình nợ họ"],
          ["overdue", soQuaHan > 0 ? `Quá hạn (${soQuaHan})` : "Quá hạn"],
          ["done", "Đã xong"],
          ["all", "Tất cả"]
        ].map(([id, lbl]) => {
          let cls = "chip";
          if (snFilter === id) {
            if (id === "thu") cls += " active-green";
            else if (id === "chi") cls += " active-orange";
            else cls += " active";
          }
          return `<button class="${cls}" onclick="setSnFilter('${id}')">${lbl}</button>`;
        }).join("")}
      </div>
    </div>`;
  }

  html += `<div id="sn-results">${renderSoNoResults()}</div>`;

  // Extra space so docked action bar never overlaps the last item
  html += `<div style="height:76px"></div>`;

  html += `<div class="debt-fab-bar">
    <button class="thu" onclick="moThemNo('THU')">📥 Họ nợ mình</button>
    <button class="chi" onclick="moThemNo('CHI')">📤 Mình nợ họ</button>
  </div>`;

  return html;
}

function renderSoNoTheoNguoi(items) {
  const groups = new Map();
  items.forEach(kn => {
    const key = normName(kn.tenNguoiNo || "Không tên");
    if (!groups.has(key)) {
      groups.set(key, { key, name: kn.tenNguoiNo || "Không tên", items: [], thu: 0, chi: 0, overdue: 0 });
    }
    const g = groups.get(key);
    g.items.push(kn);
    const st = getDebtStatus(kn);
    if (st.overdue) g.overdue++;
    const signed = (kn.soTien || 0) - (kn.daTraBaoNhieu || 0);
    if (kn.loai === "THU") g.thu += signed;
    else g.chi += signed;
  });

  const arr = [...groups.values()].sort((a, b) => {
    if (a.overdue !== b.overdue) return b.overdue - a.overdue;
    return Math.abs(b.thu - b.chi) - Math.abs(a.thu - a.chi);
  });

  return arr.map(g => {
    const net = g.thu - g.chi; // >0: họ nợ mình, <0: mình nợ họ
    const isOpen = snExpanded.has(g.key);
    const cardCls = g.overdue > 0 ? "overdue" : (net > 0 ? "thu" : (net < 0 ? "chi" : "done"));
    const dirHtml = net > 0
      ? `${escapeHtml(g.name)} <span class="arrow-badge thu">nợ</span> Mình`
      : (net < 0 ? `Mình <span class="arrow-badge chi">nợ</span> ${escapeHtml(g.name)}` : `${escapeHtml(g.name)} <span class="arrow-badge hoa">đã hòa</span>`);

    return `<div class="debt-card ${cardCls}">
      <div class="debt-card-top" data-group-key="${escapeHtml(g.key)}" onclick="toggleDebtGroup(this.dataset.groupKey)">
        <div style="flex:1;min-width:0">
          <div class="debt-who">${dirHtml}</div>
          <div class="debt-badges">
            <span class="badge">${g.items.length} khoản</span>
            ${g.overdue > 0 ? `<span class="badge red">⏰ ${g.overdue} quá hạn</span>` : ""}
            ${g.thu > 0 && g.chi > 0 ? `<span class="badge primary">Bù trừ ${fmtGon(Math.min(g.thu, g.chi))}</span>` : ""}
          </div>
        </div>
        <div style="text-align:right">
          <div style="font-size:17px;font-weight:800;color:${net > 0 ? "var(--green)" : (net < 0 ? "var(--orange)" : "var(--muted)")}">
            ${net === 0 ? "0 đ" : fmtVnd(Math.abs(net))}
          </div>
          <div class="small-note">${isOpen ? "Thu gọn ▲" : "Chi tiết ▼"}</div>
        </div>
      </div>
      ${isOpen ? `<div class="debt-group-children">
        ${g.items.map(kn => {
          const st = getDebtStatus(kn);
          const color = st.coDu ? "var(--blue)" : (st.daXong ? "var(--muted)" : (kn.loai === "THU" ? "var(--green)" : "var(--orange)"));
          return `<div class="debt-sub-row" onclick="xemChiTietNo('${kn.id}')">
            <div style="min-width:0;flex:1">
              <div style="font-weight:700;font-size:13px">${getDebtDirectionText(kn)}</div>
              <div class="small-note">${fmtNgay(kn.ngay)}${kn.gc ? " • " + escapeHtml(kn.gc) : ""}</div>
            </div>
            <div style="text-align:right;font-weight:800;color:${color}">
              ${st.daXong ? "Đã xong" : (st.coDu ? `Dư ${fmtVnd(st.duThua)}` : fmtVnd(st.conLai))}
            </div>
          </div>`;
        }).join("")}
      </div>` : ""}
    </div>`;
  }).join("");
}

function renderDebtCard(kn) {
  const st = getDebtStatus(kn);
  const laThu = kn.loai === "THU";
  const cls = st.overdue ? "overdue" : (st.coDu ? "du" : (st.daXong ? "done" : (laThu ? "thu" : "chi")));
  const amtColor = st.coDu ? "var(--blue)" : (st.daXong ? "var(--muted)" : (laThu ? "var(--green)" : "var(--orange)"));

  return `<div class="debt-card ${cls}">
    <div class="debt-card-top" onclick="xemChiTietNo('${kn.id}')">
      <div style="flex:1;min-width:0">
        <div class="debt-who">${getDebtDirectionText(kn)}</div>
        <div class="item-sub">${fmtGio(kn.ngay)}${kn.gc ? " • " + escapeHtml(kn.gc) : ""}</div>
        <div class="debt-badges">
          ${getDueBadgeHtml(st)}
          ${st.daTra > 0 && !st.daXong ? `<span class="badge green">${laThu ? "Đã thu" : "Đã trả"}: ${fmtGon(st.daTra)}</span>` : ""}
          ${(kn.lichSuTra || []).length > 0 ? `<span class="badge">${kn.lichSuTra.length} lần GD</span>` : ""}
        </div>
      </div>
      <div style="text-align:right;flex-shrink:0">
        ${st.coDu
          ? `<div class="small-note" style="color:var(--blue);font-weight:700">${laThu ? "Thu dư" : "Trả dư"}</div><div style="font-size:17px;font-weight:800;color:var(--blue)">${fmtVnd(st.duThua)}</div>`
          : st.daXong
          ? `<div class="badge green">✅ Đã xong</div><div class="small-note" style="margin-top:2px">${fmtVnd(st.tong)}</div>`
          : `<div class="small-note">${laThu ? "Còn thu" : "Còn trả"}</div><div style="font-size:17px;font-weight:800;color:${amtColor}">${fmtVnd(st.conLai)}</div>`}
      </div>
    </div>
    ${st.daTra > 0 && !st.daXong && !st.coDu ? `
      <div class="progress-track">
        <div class="progress-fill" style="width:${st.pct}%;background:${laThu ? "var(--green)" : "var(--orange)"}"></div>
      </div>` : ""}
    ${!st.daXong ? `
      <div class="debt-actions">
        <button class="btn btn-small ${laThu ? "btn-green" : "btn-orange"}" onclick="moTraNhanh('${kn.id}')">
          💰 ${laThu ? "Thu nhanh" : "Trả nhanh"}
        </button>
        ${laThu ? `<button class="btn btn-small btn-soft" onclick="copyNhacNo('${kn.id}')">📋 Nhắc nợ</button>` : ""}
        <button class="btn btn-small btn-soft" onclick="suaNo('${kn.id}')">✏️ Sửa</button>
      </div>` : ""}
  </div>`;
}

window.setSnView = (v) => { snView = v; render(); };
window.setSnFilter = (f) => { snFilter = f; render(); };
window.toggleSnFilterPanel = () => { snShowFilter = !snShowFilter; render(); };
window.onSnSearch = (val) => {
  snSearch = val;
  const clearBtn = document.getElementById("sn-search-clear");
  if (clearBtn) clearBtn.classList.toggle("hidden", !val);
  const res = document.getElementById("sn-results");
  if (res) res.innerHTML = renderSoNoResults();
  else render();
};
window.clearSnSearch = () => {
  snSearch = "";
  const inp = document.getElementById("sn-search");
  if (inp) { inp.value = ""; inp.focus(); }
  const clearBtn = document.getElementById("sn-search-clear");
  if (clearBtn) clearBtn.classList.add("hidden");
  const res = document.getElementById("sn-results");
  if (res) res.innerHTML = renderSoNoResults();
  else render();
};
window.toggleDebtGroup = (key) => {
  if (snExpanded.has(key)) snExpanded.delete(key);
  else snExpanded.add(key);
  render();
};

window.copyNhacNo = (id) => {
  const kn = khoanNos.find(x => x.id === id);
  if (!kn) return;
  const st = getDebtStatus(kn);
  const han = kn.hanTra ? ` (hẹn trả ${fmtNgay(kn.hanTra)})` : "";
  const msg = `Chào ${kn.tenNguoiNo}, mình nhắc nhẹ khoản ${fmtVnd(kn.soTien)} hôm ${fmtNgay(kn.ngay)}${han}${st.daTra > 0 ? `, đã gửi ${fmtVnd(st.daTra)}` : ""}, còn lại ${fmtVnd(st.conLai)} nhé. Khi nào tiện chuyển mình nha!`;
  copyText(msg, "Đã copy tin nhắn nhắc nợ!");
};

// ====== CHI TIẾT KHOẢN NỢ + LỊCH SỬ TRẢ ======
window.xemChiTietNo = (id) => {
  const kn = khoanNos.find(x => x.id === id);
  if (!kn) return;
  const st = getDebtStatus(kn);
  const laThu = kn.loai === "THU";
  const ls = Array.isArray(kn.lichSuTra) ? [...kn.lichSuTra].sort((a, b) => b.ngay - a.ngay) : [];
  const tongLichSu = ls.reduce((s, r) => s + (r.soTien || 0), 0);
  const phanCu = Math.max(0, (kn.daTraBaoNhieu || 0) - tongLichSu);

  let html = `
    <div style="margin-bottom:12px">
      <div class="debt-who" style="font-size:17px">${getDebtDirectionText(kn)}</div>
      <div class="debt-badges">
        ${getDueBadgeHtml(st)}
        <span class="badge">${fmtGio(kn.ngay)}</span>
      </div>
    </div>

    <div class="card" style="background:var(--surface-var);border:none;padding:12px">
      <div class="card-row"><span class="lbl">Số tiền gốc</span><span class="val">${fmtVnd(st.tong)}</span></div>
      <div class="card-row"><span class="lbl">${laThu ? "Đã thu" : "Đã trả"}</span><span class="val" style="color:var(--green)">${fmtVnd(st.daTra)}</span></div>
      <div class="card-divider"></div>
      <div class="card-row">
        <span class="lbl">${st.coDu ? (laThu ? "Thu dư (cần trả lại)" : "Trả dư (họ trả lại)") : (laThu ? "Còn phải thu" : "Còn phải trả")}</span>
        <span class="val" style="font-size:18px;color:${st.coDu ? "var(--blue)" : (st.daXong ? "var(--green)" : (laThu ? "var(--green)" : "var(--orange)"))}">
          ${st.coDu ? fmtVnd(st.duThua) : (st.daXong ? "Đã tất toán 🎉" : fmtVnd(st.conLai))}
        </span>
      </div>
    </div>

    ${kn.hanTra ? `<div class="card-row"><span class="lbl">Ngày hẹn trả</span><span class="val">${fmtNgay(kn.hanTra)}</span></div>` : ""}
    ${kn.gc ? `<div class="card-row" style="flex-direction:column;align-items:flex-start"><span class="lbl">Ghi chú</span><span class="val" style="text-align:left">${escapeHtml(kn.gc)}</span></div>` : ""}

    <div class="section" style="margin-top:14px">
      <span>🧾 Lịch sử ${laThu ? "thu" : "trả"} (${ls.length + (phanCu > 0 ? 1 : 0)})</span>
    </div>
    <div class="history-list">
      ${phanCu > 0 ? `<div class="history-item">
        <div style="flex:1">
          <div style="font-weight:700">${laThu ? "Đã thu" : "Đã trả"} trước đó</div>
          <div class="small-note">Dữ liệu cũ chưa tách đợt</div>
        </div>
        <div style="font-weight:800;color:var(--green)">+${fmtVnd(phanCu)}</div>
      </div>` : ""}
      ${ls.length === 0 && phanCu === 0 ? `<div class="small-note" style="padding:8px 0">Chưa có lần ${laThu ? "thu" : "trả"} nào</div>` : ""}
      ${ls.map(r => `<div class="history-item">
        <div style="flex:1">
          <div style="font-weight:700;color:var(--green)">+${fmtVnd(r.soTien)}</div>
          <div class="small-note">${fmtGio(r.ngay)}${r.gc ? " • " + escapeHtml(r.gc) : ""}</div>
        </div>
        <button class="history-del" title="Hoàn tác lần này" onclick="xoaLanTra('${kn.id}','${r.id}',this)">✕</button>
      </div>`).join("")}
    </div>

    <div class="btn-row" style="margin-top:14px">
      ${!st.daXong ? `<button class="btn ${laThu ? "btn-green" : "btn-orange"}" onclick="moTraNhanh('${kn.id}')">💰 ${laThu ? "Thu thêm" : "Trả thêm"}</button>` : ""}
      <button class="btn btn-secondary" onclick="suaNo('${kn.id}')">✏️ Sửa</button>
    </div>
    ${laThu && !st.daXong ? `<button class="btn btn-soft" onclick="copyNhacNo('${kn.id}')">📋 Copy tin nhắn nhắc nợ</button>` : ""}
  `;
  moModal("Chi tiết khoản nợ", html);
};

window.xoaLanTra = async (noId, entryId, btn) => {
  const key = `del-lantra-${noId}-${entryId}`;
  if (_actionLocks.has(key)) return;
  const kn = khoanNos.find(x => x.id === noId);
  if (!kn) return;
  if (!confirm("Hoàn tác lần thanh toán này?")) return;
  const ls = (kn.lichSuTra || []).filter(r => r.id !== entryId);
  const removed = (kn.lichSuTra || []).find(r => r.id === entryId);
  const newTotal = Math.max(0, (kn.daTraBaoNhieu || 0) - (removed?.soTien || 0));
  const ok = runOptimisticWrite(
    key, btn, "...",
    () => updateDoc(doc(db, "houses", maNha, "khoanNos", noId), {
      lichSuTra: ls,
      daTraBaoNhieu: newTotal
    }),
    "Đã hoàn tác",
    "Lỗi hoàn tác"
  );
  if (ok) {
    // Update local copy immediately so the re-rendered modal reflects the undo right away
    kn.lichSuTra = ls;
    kn.daTraBaoNhieu = newTotal;
    xemChiTietNo(noId);
  }
};

// ====== THU / TRẢ NHANH ======
let _tnEdit = { id: null, _draftEntryId: null, soTien: "", gc: "", ngay: null };

window.moTraNhanh = (id) => {
  const kn = khoanNos.find(x => x.id === id);
  if (!kn) return;
  const st = getDebtStatus(kn);
  const laThu = kn.loai === "THU";
  _tnEdit = { id, _draftEntryId: newId("p"), soTien: "", gc: "", ngay: Date.now() };

  const html = `
    <div class="card" style="background:var(--surface-var);border:none;padding:12px">
      <div class="debt-who">${getDebtDirectionText(kn)}</div>
      <div class="small-note" style="margin-top:4px">${laThu ? "Còn phải thu" : "Còn phải trả"}: <b>${fmtVnd(st.conLai)}</b></div>
    </div>

    <label class="field-label">${laThu ? "Số tiền thu lần này (VNĐ)" : "Số tiền trả lần này (VNĐ)"}</label>
    <input id="tn-sotien" class="money-input" type="text" inputmode="numeric" placeholder="0">
    <div class="quick-amounts">
      <button type="button" class="quick-pill" onclick="setTnAmount(${Math.floor(st.conLai / 2)})">1/2 (${fmtGon(Math.floor(st.conLai / 2))})</button>
      <button type="button" class="quick-pill" onclick="setTnAmount(${st.conLai})">Hết (${fmtGon(st.conLai)})</button>
      <button type="button" class="quick-pill" onclick="addTnAmount(50000)">+50k</button>
      <button type="button" class="quick-pill" onclick="addTnAmount(100000)">+100k</button>
    </div>

    <label class="field-label">Ngày giờ</label>
    <input type="datetime-local" id="tn-ngay" value="${tsToLocalInput(_tnEdit.ngay)}">

    <label class="field-label">Ghi chú (tuỳ chọn)</label>
    <input id="tn-gc" placeholder="VD: chuyển khoản VCB...">

    <button class="btn ${laThu ? "btn-green" : "btn-orange"}" onclick="luuTraNhanh(this)">✅ Xác nhận ${laThu ? "đã thu" : "đã trả"}</button>
  `;
  moModal(laThu ? "Ghi nhận thu nợ" : "Ghi nhận trả nợ", html);
  bindMoneyInput(document.getElementById("tn-sotien"), (v) => { _tnEdit.soTien = v; });
  document.getElementById("tn-gc").oninput = (e) => { _tnEdit.gc = e.target.value; };
};

window.setTnAmount = (n) => {
  _tnEdit.soTien = String(n);
  const el = document.getElementById("tn-sotien");
  if (el) el.value = fmtNum(n);
};
window.addTnAmount = (delta) => {
  const next = parseMoney(_tnEdit.soTien) + delta;
  window.setTnAmount(next);
};

window.luuTraNhanh = (btn) => {
  const kn = khoanNos.find(x => x.id === _tnEdit.id);
  if (!kn) return;
  const amount = parseMoney(_tnEdit.soTien);
  if (amount <= 0) return toast("Nhập số tiền hợp lệ");
  const key = `save-tn-${kn.id}`;
  if (_actionLocks.has(key)) return;

  const ngayInp = document.getElementById("tn-ngay");
  const ngay = ngayInp?.value ? localInputToTs(ngayInp.value) : Date.now();
  const gc = (document.getElementById("tn-gc")?.value || "").trim();

  const entryId = _tnEdit._draftEntryId || newId("p");
  const prevLs = Array.isArray(kn.lichSuTra) ? [...kn.lichSuTra] : [];
  if (prevLs.some(r => r.id === entryId)) { dongModal(); return; }
  const ls = [...prevLs, { id: entryId, ngay, soTien: amount, gc }];
  const daTraMoi = (kn.daTraBaoNhieu || 0) + amount;
  const el = resolveBtn(btn, "#modal-body .btn");

  const ok = runOptimisticWrite(
    key, el, "⏳ Đang lưu...",
    () => updateDoc(doc(db, "houses", maNha, "khoanNos", kn.id), {
      daTraBaoNhieu: daTraMoi,
      lichSuTra: ls
    }),
    `✅ Đã ${kn.loai === "THU" ? "thu" : "trả"} ${fmtVnd(amount)}`,
    "Lỗi lưu"
  );
  if (ok) {
    _tnEdit._draftEntryId = null;
    dongModal();
  }
};

// ====== THÊM / SỬA KHOẢN NỢ ======
let _knEdit = { id: null, _draftId: null, loai: "THU", tenNguoiNo: "", soTien: "", daTraBaoNhieu: 0, soThem: "", ngay: null, hanTra: null, nguoiGhiId: "chung", gc: "", lichSuTra: [] };

window.moThemNo = (loai) => {
  _knEdit = {
    id: null, _draftId: newId("n"), loai: loai || "THU", tenNguoiNo: "", soTien: "",
    daTraBaoNhieu: 0, soThem: "", ngay: Date.now(), hanTra: null,
    nguoiGhiId: "chung", gc: "", lichSuTra: []
  };
  veModalNo();
};

window.suaNo = (id) => {
  const kn = khoanNos.find(x => x.id === id);
  if (!kn) return;
  _knEdit = {
    id: kn.id,
    loai: kn.loai || "THU",
    tenNguoiNo: kn.tenNguoiNo || "",
    soTien: String(kn.soTien || ""),
    daTraBaoNhieu: kn.daTraBaoNhieu || 0,
    soThem: "", // FIX: luôn reset để không bị rò rỉ từ lần mở modal trước
    ngay: kn.ngay || Date.now(),
    hanTra: kn.hanTra || null,
    nguoiGhiId: kn.nguoiGhiId || "chung",
    gc: kn.gc || "",
    lichSuTra: Array.isArray(kn.lichSuTra) ? [...kn.lichSuTra] : []
  };
  veModalNo();
};

function veModalNo() {
  const laThu = _knEdit.loai === "THU";
  const p1 = getTenNguoi("p1"), p2 = getTenNguoi("p2");

  const html = `
    <label class="field-label" style="margin-top:0">Ai nợ ai?</label>
    <div style="display:flex;gap:8px;margin-top:6px">
      <button type="button" class="chip ${laThu ? "active-green" : ""}" id="kn-loai-thu" style="flex:1;padding:11px;text-align:center">
        📥 Họ nợ mình
      </button>
      <button type="button" class="chip ${!laThu ? "active-orange" : ""}" id="kn-loai-chi" style="flex:1;padding:11px;text-align:center">
        📤 Mình nợ họ
      </button>
    </div>

    <label class="field-label" id="kn-ten-lbl">${laThu ? "Tên người nợ mình" : "Tên người mình nợ"}</label>
    <input id="kn-ten" placeholder="${laThu ? "VD: Anh Nam..." : "VD: Bạn Minh..."}" value="${escapeHtml(_knEdit.tenNguoiNo)}">

    <label class="field-label">Khoản nợ của</label>
    <div class="chips" id="kn-owner">
      <button type="button" class="chip ${_knEdit.nguoiGhiId === "chung" ? "active" : ""}" data-owner="chung">Chung 2 người</button>
      <button type="button" class="chip ${_knEdit.nguoiGhiId === "p1" ? "active" : ""}" data-owner="p1">${escapeHtml(p1)}</button>
      <button type="button" class="chip ${_knEdit.nguoiGhiId === "p2" ? "active" : ""}" data-owner="p2">${escapeHtml(p2)}</button>
    </div>

    <label class="field-label">Số tiền nợ gốc (VNĐ)</label>
    <input id="kn-tong" class="money-input" type="text" inputmode="numeric" placeholder="0" value="${fmtNum(_knEdit.soTien)}">
    <div class="quick-amounts">
      <button type="button" class="quick-pill" onclick="addKnTong(50000)">+50k</button>
      <button type="button" class="quick-pill" onclick="addKnTong(100000)">+100k</button>
      <button type="button" class="quick-pill" onclick="addKnTong(500000)">+500k</button>
      <button type="button" class="quick-pill" onclick="addKnTong(1000000)">+1M</button>
    </div>

    <label class="field-label">Ngày ghi nợ</label>
    <input type="datetime-local" id="kn-ngay-input" value="${tsToLocalInput(_knEdit.ngay || Date.now())}">

    <label class="field-label">Ngày hẹn trả (tuỳ chọn)</label>
    <input type="date" id="kn-han-input" value="${tsToDateInput(_knEdit.hanTra)}">

    <div id="kn-preview" style="margin-top:10px"></div>

    <label class="field-label">Ghi chú</label>
    <textarea id="kn-gc" placeholder="VD: mượn tiền mua đồ...">${escapeHtml(_knEdit.gc)}</textarea>

    <button class="btn btn-primary" onclick="luuNo(this)">💾 ${_knEdit.id ? "CẬP NHẬT" : "LƯU"}</button>
    ${_knEdit.id ? `<button class="btn btn-danger" onclick="xoaNo('${_knEdit.id}',this)">🗑 XÓA</button>` : ""}
  `;
  moModal(_knEdit.id ? "Sửa khoản nợ" : "Thêm khoản nợ", html);
  capNhatPreviewNo();

  // FIX: switch type in-place without closing/reopening modal
  const updateTypeUI = () => {
    const isT = _knEdit.loai === "THU";
    document.getElementById("kn-loai-thu").className = `chip ${isT ? "active-green" : ""}`;
    document.getElementById("kn-loai-chi").className = `chip ${!isT ? "active-orange" : ""}`;
    document.getElementById("kn-ten-lbl").textContent = isT ? "Tên người nợ mình" : "Tên người mình nợ";
    document.getElementById("kn-ten").placeholder = isT ? "VD: Anh Nam..." : "VD: Bạn Minh...";
    capNhatPreviewNo();
  };
  document.getElementById("kn-loai-thu").onclick = () => { _knEdit.loai = "THU"; updateTypeUI(); };
  document.getElementById("kn-loai-chi").onclick = () => { _knEdit.loai = "CHI"; updateTypeUI(); };

  document.querySelectorAll("#kn-owner .chip").forEach(b => {
    b.onclick = () => {
      _knEdit.nguoiGhiId = b.dataset.owner;
      document.querySelectorAll("#kn-owner .chip").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
      capNhatPreviewNo();
    };
  });

  document.getElementById("kn-ten").oninput = (e) => { _knEdit.tenNguoiNo = e.target.value; capNhatPreviewNo(); };
  bindMoneyInput(document.getElementById("kn-tong"), (v) => { _knEdit.soTien = v; capNhatPreviewNo(); });
  document.getElementById("kn-gc").oninput = (e) => { _knEdit.gc = e.target.value; };
}

window.addKnTong = (delta) => {
  const next = parseMoney(_knEdit.soTien) + delta;
  _knEdit.soTien = String(next);
  const el = document.getElementById("kn-tong");
  if (el) el.value = fmtNum(next);
  capNhatPreviewNo();
};

function capNhatPreviewNo() {
  const el = document.getElementById("kn-preview");
  if (!el) return;
  const tong = parseMoney(_knEdit.soTien);
  if (tong <= 0) { el.innerHTML = ""; return; }
  const owner = getNhanChuSoHuu(_knEdit.nguoiGhiId);
  const ten = escapeHtml(_knEdit.tenNguoiNo.trim() || "...");
  const laThu = _knEdit.loai === "THU";
  const conLai = Math.max(0, tong - (_knEdit.daTraBaoNhieu || 0));

  el.innerHTML = `<div class="status-box ${laThu ? "hoa" : "no"}" style="margin-top:0">
    <div class="direction-line">
      ${laThu
        ? `<span>${ten}</span> <span class="dir-arrow thu">nợ</span> <span>${escapeHtml(owner)}</span>`
        : `<span>${escapeHtml(owner)}</span> <span class="dir-arrow chi">nợ</span> <span>${ten}</span>`}
    </div>
    <div class="big">${fmtVnd(tong)}</div>
    ${_knEdit.daTraBaoNhieu > 0 ? `<div class="small-note">Đã ${laThu ? "thu" : "trả"}: ${fmtVnd(_knEdit.daTraBaoNhieu)} • Còn lại: ${fmtVnd(conLai)}</div>` : ""}
  </div>`;
}

window.luuNo = (btn) => {
  if (_actionLocks.has("save-no")) return;
  const ten = _knEdit.tenNguoiNo.trim();
  const soTien = parseMoney(_knEdit.soTien);
  if (!ten) return toast("Nhập tên người");
  if (soTien <= 0) return toast("Nhập số tiền hợp lệ");

  const ngayInp = document.getElementById("kn-ngay-input");
  const hanInp = document.getElementById("kn-han-input");
  const ngay = ngayInp?.value ? localInputToTs(ngayInp.value) : (_knEdit.ngay || Date.now());
  const hanTra = hanInp?.value ? dateInputToTs(hanInp.value) : null;

  const data = {
    loai: _knEdit.loai,
    tenNguoiNo: ten,
    soTien,
    ngay,
    gc: _knEdit.gc.trim(),
    daTraBaoNhieu: _knEdit.daTraBaoNhieu || 0,
    hanTra,
    nguoiGhiId: _knEdit.nguoiGhiId || "chung",
    lichSuTra: _knEdit.lichSuTra || []
  };
  const editId = _knEdit.id;
  const docId = editId || _knEdit._draftId || newId("n");
  _knEdit._draftId = docId;
  const el = resolveBtn(btn, "#modal-body .btn-primary");

  dongModal();
  runOptimisticWrite(
    "save-no", el, "⏳ Đang lưu...",
    () => editId
      ? updateDoc(doc(db, "houses", maNha, "khoanNos", editId), data)
      : setDoc(doc(db, "houses", maNha, "khoanNos", docId), data),
    editId ? "✅ Đã cập nhật khoản nợ" : "✅ Đã thêm khoản nợ",
    "Lỗi lưu khoản nợ"
  );
};

window.xoaNo = (id, btn) => {
  const key = `del-no-${id}`;
  if (_actionLocks.has(key)) return;
  const kn = khoanNos.find(x => x.id === id);
  if (!kn) return;
  if (!confirm("Chuyển khoản nợ này vào Thùng rác? (Khôi phục được trong 30 ngày)")) return;
  const { id: _ignore, ...raw } = kn;
  const ok = runOptimisticWrite(
    key, btn, "⏳ Đang xóa...",
    () => commitBatchOps([
      {
        type: "set",
        ref: doc(db, "houses", maNha, "thungRac", newId("tr")),
        data: { colType: "khoanNos", origId: id, xoaLuc: Date.now(), label: kn.tenNguoiNo || "Khoản nợ", soTien: kn.soTien || 0, data: raw }
      },
      { type: "delete", ref: doc(db, "houses", maNha, "khoanNos", id) }
    ]),
    "🗑 Đã chuyển vào Thùng rác (30 ngày)",
    "Lỗi xóa khoản nợ"
  );
  if (ok) dongModal();
};

// ==================== TAB: CÀI ĐẶT ====================
function renderCaiDat() {
  const p1 = getTenNguoi("p1"), p2 = getTenNguoi("p2");
  return `
  <div class="card">
    <div class="card-title">🏠 Mã nhà</div>
    <div style="font-size:26px;font-weight:800;letter-spacing:5px;text-align:center;padding:10px 0">${maNha}</div>
    <div class="muted" style="text-align:center">Chia sẻ mã này để 2 người cùng đồng bộ</div>
    <button class="btn btn-secondary" onclick="copyMaNha()">📋 Copy mã nhà</button>
  </div>

  <div class="card">
    <div class="card-title">🎨 Chọn giao diện (8 phong cách)</div>
    ${renderThemeGridHtml()}
  </div>

  <div class="card">
    <div class="card-title">👥 Hai người dùng</div>
    <input id="cd-ten1" value="${escapeHtml(p1)}" placeholder="Tên người 1">
    <input id="cd-ten2" value="${escapeHtml(p2)}" placeholder="Tên người 2">
    <button class="btn btn-primary" onclick="luuTen(this)">💾 Lưu tên</button>
  </div>

  <div class="card">
    <div class="card-title">🗑 Thùng rác 30 ngày (${thungRacs.length})</div>
    <div class="muted" style="margin-bottom:6px">Các mục đã xóa sẽ được giữ lại 30 ngày để khôi phục nếu lỡ tay xóa nhầm.</div>
    <button class="btn btn-secondary" onclick="moThungRac()">📂 Mở thùng rác (${thungRacs.length} mục)</button>
  </div>

  <div class="card">
    <div class="card-title">🛡️ Sao lưu Google Sheets (Lớp 3)</div>
    <div class="muted" style="margin-bottom:6px">
      Đẩy bản sao độc lập lên Google Drive của bạn (miễn phí 100%).
      ${gsheetLastSync ? `<br>Lần đồng bộ cuối: <b>${fmtGio(gsheetLastSync)}</b>` : ""}
    </div>
    <input id="cd-gsheet-url" placeholder="Dán link Web App Apps Script (https://script.google.com/...)" value="${escapeHtml(gsheetUrl)}">
    <div class="btn-row">
      <button class="btn btn-primary" onclick="luuGsheetConfig()">💾 Lưu link</button>
      <button class="btn btn-soft" onclick="copyAppsScriptCode()">📋 Copy mã Script</button>
    </div>
    <button class="btn btn-green" onclick="syncGoogleSheets(false,this)">☁️ Đẩy lên Google Sheets ngay</button>
    <div class="switch-row">
      <div class="info">
        <div class="lbl">Tự đồng bộ 1 lần/ngày</div>
        <div class="sub">Tự đẩy khi mở app (nếu đã dán link)</div>
      </div>
      <label class="switch">
        <input type="checkbox" id="cd-gsheet-auto" ${gsheetAuto ? "checked" : ""} onchange="toggleGsheetAuto(this.checked)">
        <span class="slider"></span>
      </label>
    </div>
  </div>

  <div class="card">
    <div class="card-title">💾 Sao lưu / Xuất dữ liệu</div>
    <div class="muted" style="margin-bottom:8px">
      ${lastBackupAt ? `Lần xuất gần nhất: <b>${fmtGio(lastBackupAt)}</b>` : "Chưa xuất file backup nào trên máy này."}
    </div>
    <button class="btn btn-primary" onclick="xuatBackup(this)">📤 Xuất backup (.json)</button>
    <button class="btn btn-secondary" onclick="xuatCsv()">📊 Xuất Excel / CSV</button>
    <button class="btn btn-soft" onclick="moLichSuSnapshot()">🕒 Bản sao tự động trên máy (${localSnapshots.length})</button>
    <button class="btn btn-soft" onclick="chonFolderBackup()">📁 Chọn folder lưu mặc định</button>
    <button class="btn btn-secondary" onclick="nhapBackup()">📥 Phục hồi từ file (.json)</button>
  </div>

  <div class="card">
    <div class="card-title">🗑 Vùng nguy hiểm</div>
    <div class="muted">Xóa toàn bộ dữ liệu (khoản chi, thanh toán, sổ nợ)</div>
    <button class="btn btn-danger" onclick="xoaHet(this)">XÓA TOÀN BỘ DỮ LIỆU</button>
  </div>

  <div class="card">
    <div class="card-title">🚪 Thoát nhà</div>
    <div class="muted">Chuyển sang nhà khác hoặc tạo nhà mới</div>
    <button class="btn btn-secondary" onclick="thoatNha()">Thoát nhà này</button>
  </div>

  <div class="card">
    <div class="card-title">ℹ️ Phiên bản ứng dụng</div>
    <div class="card-row"><span class="lbl">Đang chạy</span><span class="val">${APP_VERSION}</span></div>
    <button class="btn btn-soft" onclick="forceUpdateApp(this)">🔄 Cập nhật bản mới nhất</button>
  </div>
  `;
}

window.copyMaNha = () => copyText(maNha, "Đã copy mã nhà!");

window.luuTen = async (btn) => {
  const t1 = document.getElementById("cd-ten1").value.trim();
  const t2 = document.getElementById("cd-ten2").value.trim();
  if (!t1 || !t2) return toast("Nhập đủ tên");
  return withActionLock("luu-ten", btn, "⏳ Đang lưu...", async () => {
    try {
      await updateDoc(doc(db, "houses", maNha), {
        nguois: [{ id: "p1", ten: t1 }, { id: "p2", ten: t2 }]
      });
      toast("✅ Đã lưu tên");
    } catch (e) { toast("Lỗi: " + e.message); }
  });
};

window.xoaHet = async (btn) => {
  if (_actionLocks.has("xoa-het")) return;
  if (!confirm("XÓA TOÀN BỘ dữ liệu? Không thể hoàn tác!")) return;
  if (!confirm("Xác nhận lần 2: Bạn chắc chắn muốn xóa sạch dữ liệu nhà " + maNha + "?")) return;
  return withActionLock("xoa-het", btn, "⏳ Đang xóa...", async () => {
    try {
      await saveLocalSnapshot("Trước khi xóa hết");
      const ops = [
        ...khoanChis.map(k => ({ type: "delete", ref: doc(db, "houses", maNha, "khoanChis", k.id) })),
        ...thanhToans.map(t => ({ type: "delete", ref: doc(db, "houses", maNha, "thanhToans", t.id) })),
        ...khoanNos.map(n => ({ type: "delete", ref: doc(db, "houses", maNha, "khoanNos", n.id) }))
      ];
      await commitBatchOps(ops);
      toast("Đã xóa hết! (Đã tự lưu 1 bản snapshot phòng hờ trên máy)");
    } catch (e) { toast("Lỗi: " + e.message); }
  });
};

window.thoatNha = () => {
  if (!confirm("Thoát khỏi nhà này?")) return;
  localStorage.removeItem("maNha");
  location.reload();
};

window.tatToanChung = async (btn) => {
  if (_actionLocks.has("tat-toan")) return;
  const tu = dauThang(thangHienTai), den = dauThangSau(thangHienTai);
  const ds = khoanChis.filter(k => k.chiaDeu && !k.daThanhToanRieng && trongKhoang(k.ngay, tu, den));
  if (ds.length === 0) return toast("Không có khoản nào cần tất toán");
  if (!confirm(`Đánh dấu ${ds.length} khoản chi chung tháng ${thangHienTai.getMonth() + 1} là đã thanh toán?`)) return;
  return withActionLock("tat-toan", btn, "⏳ Đang tất toán...", async () => {
    try {
      const ops = ds.map(k => ({
        type: "update",
        ref: doc(db, "houses", maNha, "khoanChis", k.id),
        data: { daThanhToanRieng: true }
      }));
      await commitBatchOps(ops);
      toast(`✅ Đã tất toán ${ds.length} khoản`);
    } catch (e) { toast("Lỗi: " + e.message); }
  });
};

// ==================== MODAL ====================
window.dongModal = () => {
  const modal = document.getElementById("modal");
  modal.classList.remove("active");
  const body = document.getElementById("modal-body");
  if (body) body.innerHTML = "";
};
window.onModalBackdropClick = (e) => {
  if (e.target && e.target.id === "modal") dongModal();
};
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.getElementById("modal").classList.contains("active")) {
    dongModal();
  }
});

function moModal(title, html) {
  document.getElementById("modal-title").textContent = title;
  document.getElementById("modal-body").innerHTML = html;
  document.getElementById("modal").classList.add("active");
}

// ==================== THÊM / SỬA KHOẢN CHI ====================
let _kcEdit = { ten: "", soTien: "", loai: "AN", nguoiTraId: "p1", chiaDeu: true, gc: "", ngay: null, id: null, _draftId: null, daThanhToanRieng: false };

window.moThemKhoanChi = () => {
  _kcEdit = { ten: "", soTien: "", loai: "AN", nguoiTraId: "p1", chiaDeu: true, gc: "", ngay: Date.now(), id: null, _draftId: newId("c"), daThanhToanRieng: false };
  veModalKhoanChi("Thêm khoản chi");
};
window.themKhoanChi = moThemKhoanChi;

function veModalKhoanChi(title) {
  const p1 = getTenNguoi("p1"), p2 = getTenNguoi("p2");
  const html = `
    <label class="field-label" style="margin-top:0">Số tiền (VNĐ)</label>
    <input id="kc-sotien" class="money-input" type="text" inputmode="numeric" placeholder="0" value="${fmtNum(_kcEdit.soTien)}">
    <div class="quick-amounts">
      <button type="button" class="quick-pill" onclick="addKcAmount(10000)">+10k</button>
      <button type="button" class="quick-pill" onclick="addKcAmount(50000)">+50k</button>
      <button type="button" class="quick-pill" onclick="addKcAmount(100000)">+100k</button>
      <button type="button" class="quick-pill" onclick="addKcAmount(500000)">+500k</button>
    </div>

    <label class="field-label">Tên khoản chi</label>
    <input id="kc-ten" placeholder="VD: Đi chợ..." value="${escapeHtml(_kcEdit.ten)}">

    <label class="field-label">Phân loại</label>
    <div class="chips" id="kc-loai">
      ${DS_LOAI.map(l => `<button type="button" class="chip ${_kcEdit.loai === l.ma ? "active" : ""}" data-ma="${l.ma}">${l.icon} ${l.ten}</button>`).join("")}
    </div>

    <label class="field-label">Ai trả tiền?</label>
    <div class="nguoi-tra" id="kc-nguoi">
      <button type="button" data-id="p1" class="${_kcEdit.nguoiTraId === "p1" ? "active" : ""}">
        <span class="avatar">${escapeHtml((p1[0] || "1").toUpperCase())}</span>${escapeHtml(p1)}
      </button>
      <button type="button" data-id="p2" class="${_kcEdit.nguoiTraId === "p2" ? "active" : ""}">
        <span class="avatar">${escapeHtml((p2[0] || "2").toUpperCase())}</span>${escapeHtml(p2)}
      </button>
    </div>

    <div class="switch-row">
      <div class="info">
        <div class="lbl">Chia đều 50/50</div>
        <div class="sub" id="kc-chia-sub"></div>
      </div>
      <label class="switch">
        <input type="checkbox" id="kc-chia" ${_kcEdit.chiaDeu ? "checked" : ""}>
        <span class="slider"></span>
      </label>
    </div>

    <label class="field-label">Ngày giờ</label>
    <input type="datetime-local" id="kc-ngay-input" value="${tsToLocalInput(_kcEdit.ngay || Date.now())}">

    <label class="field-label">Ghi chú</label>
    <textarea id="kc-gc" placeholder="Tuỳ chọn...">${escapeHtml(_kcEdit.gc)}</textarea>

    <button class="btn btn-primary" onclick="luuKhoanChi(this)">💾 LƯU</button>
    ${_kcEdit.id ? `<button class="btn btn-danger" onclick="xoaKhoanChi('${_kcEdit.id}',this)">🗑 XÓA</button>` : ""}
  `;
  moModal(title, html);
  capNhatKcSub();

  bindMoneyInput(document.getElementById("kc-sotien"), (v) => { _kcEdit.soTien = v; });
  document.getElementById("kc-ten").oninput = (e) => _kcEdit.ten = e.target.value;
  document.getElementById("kc-gc").oninput = (e) => _kcEdit.gc = e.target.value;
  document.getElementById("kc-chia").onchange = (e) => { _kcEdit.chiaDeu = e.target.checked; capNhatKcSub(); };

  document.querySelectorAll("#kc-loai .chip").forEach(b => {
    b.onclick = () => {
      _kcEdit.loai = b.dataset.ma;
      document.querySelectorAll("#kc-loai .chip").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
    };
  });
  document.querySelectorAll("#kc-nguoi button").forEach(b => {
    b.onclick = () => {
      _kcEdit.nguoiTraId = b.dataset.id;
      document.querySelectorAll("#kc-nguoi button").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
      capNhatKcSub();
    };
  });
}

window.addKcAmount = (delta) => {
  const next = parseMoney(_kcEdit.soTien) + delta;
  _kcEdit.soTien = String(next);
  const el = document.getElementById("kc-sotien");
  if (el) el.value = fmtNum(next);
};

function capNhatKcSub() {
  const el = document.getElementById("kc-chia-sub");
  if (!el) return;
  const p = getTenNguoi(_kcEdit.nguoiTraId);
  el.textContent = _kcEdit.chiaDeu ? "Mỗi người chịu 50%" : `${p} chịu hết`;
}

window.luuKhoanChi = (btn) => {
  if (_actionLocks.has("save-kc")) return;
  const ngayInp = document.getElementById("kc-ngay-input");
  if (ngayInp?.value) _kcEdit.ngay = localInputToTs(ngayInp.value);

  const ten = _kcEdit.ten.trim();
  const soTien = parseMoney(_kcEdit.soTien);
  if (!ten) return toast("Nhập tên khoản chi");
  if (soTien <= 0) return toast("Nhập số tiền hợp lệ");

  const data = {
    ten, soTien, loai: _kcEdit.loai,
    nguoiTraId: _kcEdit.nguoiTraId,
    chiaDeu: _kcEdit.chiaDeu,
    ngay: _kcEdit.ngay || Date.now(),
    gc: _kcEdit.gc.trim(),
    daThanhToanRieng: _kcEdit.id ? !!_kcEdit.daThanhToanRieng : false
  };
  const editId = _kcEdit.id;
  const docId = editId || _kcEdit._draftId || newId("c");
  _kcEdit._draftId = docId;
  const el = resolveBtn(btn, "#modal-body .btn-primary");

  dongModal();
  runOptimisticWrite(
    "save-kc", el, "⏳ Đang lưu...",
    () => editId
      ? updateDoc(doc(db, "houses", maNha, "khoanChis", editId), data)
      : setDoc(doc(db, "houses", maNha, "khoanChis", docId), data),
    editId ? "✅ Đã cập nhật" : "✅ Đã thêm khoản chi",
    "Lỗi lưu khoản chi"
  );
};

window.xoaKhoanChi = (id, btn) => {
  const key = `del-kc-${id}`;
  if (_actionLocks.has(key)) return;
  const k = khoanChis.find(x => x.id === id);
  if (!k) return;
  if (!confirm("Chuyển khoản chi này vào Thùng rác? (Khôi phục được trong 30 ngày)")) return;
  const { id: _ignore, ...raw } = k;
  const ok = runOptimisticWrite(
    key, btn, "⏳ Đang xóa...",
    () => commitBatchOps([
      {
        type: "set",
        ref: doc(db, "houses", maNha, "thungRac", newId("tr")),
        data: { colType: "khoanChis", origId: id, xoaLuc: Date.now(), label: k.ten || "Khoản chi", soTien: k.soTien || 0, data: raw }
      },
      { type: "delete", ref: doc(db, "houses", maNha, "khoanChis", id) }
    ]),
    "🗑 Đã chuyển vào Thùng rác (30 ngày)",
    "Lỗi xóa khoản chi"
  );
  if (ok) dongModal();
};

// ====== CHI TIẾT KHOẢN CHI ======
window.xemChiTiet = (id) => {
  const k = khoanChis.find(x => x.id === id);
  if (!k) return;
  const lc = timLoai(k.loai);
  const nguoi = getTenNguoi(k.nguoiTraId);
  const nguoiKia = getTenNguoi(k.nguoiTraId === "p1" ? "p2" : "p1");
  const daTT = !!k.daThanhToanRieng;

  let html = `
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px">
      <div class="item-icon" style="background:${lc.mau}22;width:46px;height:46px;font-size:22px">${lc.icon}</div>
      <div>
        <div style="font-size:17px;font-weight:800">${escapeHtml(k.ten)}</div>
        <div style="color:var(--primary);font-weight:800;font-size:16px">${fmtVnd(k.soTien)}</div>
      </div>
    </div>
    <div class="card-row"><span class="lbl">Loại</span><span class="val">${lc.ten}</span></div>
    <div class="card-row"><span class="lbl">Người trả</span><span class="val">${escapeHtml(nguoi)}</span></div>
    <div class="card-row"><span class="lbl">Chia</span><span class="val">${k.chiaDeu ? "Đều 50/50" : "Chịu riêng"}</span></div>
    <div class="card-row"><span class="lbl">Ngày</span><span class="val">${fmtGio(k.ngay)}</span></div>
    ${k.gc ? `<div class="card-row" style="flex-direction:column;align-items:flex-start"><span class="lbl">Ghi chú</span><span class="val" style="text-align:left">${escapeHtml(k.gc)}</span></div>` : ""}
  `;

  if (k.chiaDeu) {
    if (daTT) {
      html += `<div class="status-box hoa" style="margin-top:12px">
        <div style="font-weight:800;color:var(--green)">✅ Đã thanh toán</div>
        <div class="muted">Khoản này đã tất toán, không còn trong bù trừ</div>
      </div>
      <button class="btn btn-secondary" onclick="boDanhDau('${k.id}',this)">↩️ Bỏ đánh dấu</button>`;
    } else {
      const tienLe = Math.round((k.soTien || 0) / 2);
      html += `<div class="card" style="background:var(--surface-var);border:none;margin-top:12px">
        <div class="muted">Chia đều cho khoản này</div>
        <div class="card-row"><span>${escapeHtml(nguoi)} đã trả</span><span class="val">${fmtVnd(k.soTien)}</span></div>
        <div class="card-row"><span>${escapeHtml(nguoiKia)} cần trả</span><span class="val" style="color:var(--primary)">${fmtVnd(tienLe)}</span></div>
      </div>
      <button class="btn btn-primary" onclick="danhDauDaTT('${k.id}',this)">✅ Đánh dấu đã thanh toán</button>`;
    }
  } else {
    html += `<div class="status-box" style="background:var(--surface-var);margin-top:12px">
      <div class="muted">Khoản này chịu riêng — không ảnh hưởng bù trừ chung</div>
    </div>`;
  }

  html += `<button class="btn btn-soft" onclick="suaKhoanChi('${k.id}')">✏️ Sửa khoản chi</button>`;
  moModal("Chi tiết khoản chi", html);
};

window.suaKhoanChi = (id) => {
  const k = khoanChis.find(x => x.id === id);
  if (!k) return;
  _kcEdit = {
    ten: k.ten || "",
    soTien: String(k.soTien || ""),
    loai: k.loai || "AN",
    nguoiTraId: k.nguoiTraId || "p1",
    chiaDeu: !!k.chiaDeu,
    gc: k.gc || "",
    ngay: k.ngay || Date.now(),
    daThanhToanRieng: !!k.daThanhToanRieng,
    id: k.id
  };
  veModalKhoanChi("Sửa khoản chi");
};

window.danhDauDaTT = (id, btn) => {
  const ok = runOptimisticWrite(
    `tt-kc-${id}`, btn, "⏳ Đang lưu...",
    () => updateDoc(doc(db, "houses", maNha, "khoanChis", id), { daThanhToanRieng: true }),
    "✅ Đã đánh dấu",
    "Lỗi cập nhật"
  );
  if (ok) dongModal();
};

window.boDanhDau = (id, btn) => {
  const ok = runOptimisticWrite(
    `tt-kc-${id}`, btn, "⏳ Đang lưu...",
    () => updateDoc(doc(db, "houses", maNha, "khoanChis", id), { daThanhToanRieng: false }),
    "Đã bỏ đánh dấu",
    "Lỗi cập nhật"
  );
  if (ok) dongModal();
};

// ==================== EXPORT CSV ====================
window.xuatCsv = () => {
  if (!maNha) return toast("Chưa vào nhà nào");
  const csvEsc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [
    ["Ngày", "Loại", "Tên khoản chi", "Số tiền (VNĐ)", "Người trả", "Chia đều", "Đã TT", "Ghi chú"]
  ];
  [...khoanChis].sort((a, b) => b.ngay - a.ngay).forEach(k => {
    rows.push([
      fmtGio(k.ngay),
      timLoai(k.loai).ten,
      k.ten || "",
      k.soTien || 0,
      getTenNguoi(k.nguoiTraId),
      k.chiaDeu ? "Có" : "Riêng",
      k.daThanhToanRieng ? "Rồi" : "Chưa",
      k.gc || ""
    ]);
  });
  const csv = "\uFEFF" + rows.map(r => r.map(csvEsc).join(",")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const d = new Date();
  a.href = url;
  a.download = `ngansach_${maNha}_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast("✅ Đã xuất file CSV (mở bằng Excel)");
};

// ==================== BACKUP / RESTORE (TƯƠNG THÍCH ANDROID) ====================
let _folderHandle = null;

function openIdbFs() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("budget_fs", 1);
    req.onupgradeneeded = () => {
      const dbIdb = req.result;
      if (!dbIdb.objectStoreNames.contains("handles")) dbIdb.createObjectStore("handles");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getSavedFolderHandle() {
  try {
    const dbIdb = await openIdbFs();
    return await new Promise((resolve) => {
      const tx = dbIdb.transaction("handles", "readonly");
      const getReq = tx.objectStore("handles").get("backup_folder");
      getReq.onsuccess = () => resolve(getReq.result || null);
      getReq.onerror = () => resolve(null);
    });
  } catch { return null; }
}

async function saveFolderHandle(handle) {
  try {
    const dbIdb = await openIdbFs();
    await new Promise((resolve) => {
      const tx = dbIdb.transaction("handles", "readwrite");
      tx.objectStore("handles").put(handle, "backup_folder");
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch (e) { console.warn(e); }
}

async function getFolderHandle() {
  if (_folderHandle) return _folderHandle;
  if (!window.showDirectoryPicker) return null;
  const saved = await getSavedFolderHandle();
  if (!saved) return null;
  try {
    const perm = await saved.queryPermission({ mode: "readwrite" });
    if (perm === "granted") { _folderHandle = saved; return _folderHandle; }
  } catch (e) { console.warn(e); }
  return null;
}

async function chonFolderBackup() {
  if (!window.showDirectoryPicker) {
    toast("⚠️ Trình duyệt không hỗ trợ chọn folder. File sẽ tải về Downloads.");
    return null;
  }
  try {
    const handle = await window.showDirectoryPicker({ mode: "readwrite" });
    await saveFolderHandle(handle);
    _folderHandle = handle;
    toast("✅ Đã chọn folder: " + handle.name);
    return handle;
  } catch (e) {
    if (e.name !== "AbortError") toast("❌ " + e.message);
    return null;
  }
}
window.chonFolderBackup = chonFolderBackup;

window.xuatBackup = async (btn) => {
  if (!maNha) return toast("Chưa vào nhà nào");
  return withActionLock("export-backup", btn, "⏳ Đang xuất...", async () => {
    try {
      toast("⏳ Đang chuẩn bị backup...");
      const [kcSnap, ttSnap, knSnap, houseSnap] = await Promise.all([
        getDocs(collection(db, "houses", maNha, "khoanChis")),
        getDocs(collection(db, "houses", maNha, "thanhToans")),
        getDocs(collection(db, "houses", maNha, "khoanNos")),
        getDoc(doc(db, "houses", maNha))
      ]);

      const houseData = houseSnap.exists() ? houseSnap.data() : {};
      const nguois = houseData.nguois || [];
      const now = Date.now();
      const personIdToNum = (pid) => (pid === "p2" || pid === 2 || pid === "2") ? 2 : 1;

      const data = {
        nguois: nguois.map((n, i) => ({ id: i + 1, ten: n.ten || (i === 0 ? "Người 1" : "Người 2") })),
        kcs: kcSnap.docs.map((d, i) => {
          const x = d.data();
          return {
            id: now + i, ten: x.ten || "", soTien: x.soTien || 0, loai: x.loai || "KHAC",
            nguoiTraId: personIdToNum(x.nguoiTraId), chiaDeu: !!x.chiaDeu,
            ngay: x.ngay || now, gc: x.gc || "", daTTRieng: !!x.daThanhToanRieng
          };
        }),
        tts: ttSnap.docs.map((d, i) => {
          const x = d.data();
          return {
            id: now + 1000000 + i,
            nguoiGuiId: personIdToNum(x.nguoiGuiId),
            nguoiNhanId: personIdToNum(x.nguoiNhanId),
            soTien: x.soTien || 0, ngay: x.ngay || now, gc: x.gc || ""
          };
        }),
        kns: knSnap.docs.map((d, i) => {
          const x = d.data();
          return {
            id: now + 2000000 + i, loai: x.loai || "THU", tenNguoiNo: x.tenNguoiNo || "",
            soTien: x.soTien || 0, ngay: x.ngay || now, gc: x.gc || "",
            daTraBaoNhieu: x.daTraBaoNhieu || 0,
            hanTra: x.hanTra || null,
            nguoiGhiId: x.nguoiGhiId || "chung",
            lichSuTra: Array.isArray(x.lichSuTra) ? x.lichSuTra : []
          };
        })
      };

      const json = JSON.stringify(data, null, 2);
      const d = new Date();
      const ten = `ngansach_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}_${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}${String(d.getSeconds()).padStart(2, "0")}.json`;
      lastBackupAt = Date.now();
      localStorage.setItem("lastBackupAt", String(lastBackupAt));

      const handle = await getFolderHandle();
      if (handle) {
        try {
          let perm = await handle.queryPermission({ mode: "readwrite" });
          if (perm !== "granted") perm = await handle.requestPermission({ mode: "readwrite" });
          if (perm === "granted") {
            const fh = await handle.getFileHandle(ten, { create: true });
            const w = await fh.createWritable();
            await w.write(json);
            await w.close();
            toast(`✅ Đã lưu vào "${handle.name}": ${ten}`);
            return;
          }
        } catch (e) { console.warn("Lỗi lưu folder:", e); }
      }

      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = ten;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast(`✅ Đã tải backup: ${ten}`);
    } catch (e) {
      console.error(e);
      toast("❌ Lỗi: " + e.message);
    }
  });
};

window.nhapBackup = () => {
  if (!maNha) return toast("Chưa vào nhà nào");
  if (_actionLocks.has("import-backup")) return toast("⏳ Đang phục hồi file khác...");
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!confirm("⚠️ Phục hồi sẽ THAY THẾ toàn bộ dữ liệu hiện tại. Tiếp tục?")) return;

    await withActionLock("import-backup", null, null, async () => {
      try {
        const data = JSON.parse(await file.text());
        let nguoisRaw, kcsRaw, ttsRaw, knsRaw;
        if (data.kcs && data.nguois) {
          nguoisRaw = data.nguois; kcsRaw = data.kcs; ttsRaw = data.tts || []; knsRaw = data.kns || [];
        } else if (data.khoanChis) {
          nguoisRaw = data.house?.nguois || []; kcsRaw = data.khoanChis; ttsRaw = data.thanhToans || []; knsRaw = data.khoanNos || [];
        } else {
          return toast("❌ File không hợp lệ");
        }

        toast("⏳ Đang phục hồi...");
        await saveLocalSnapshot("Trước khi phục hồi file");
        const numToPId = (n) => (n === "p2" || parseInt(n, 10) === 2) ? "p2" : "p1";

        const [kcCu, ttCu, knCu] = await Promise.all([
          getDocs(collection(db, "houses", maNha, "khoanChis")),
          getDocs(collection(db, "houses", maNha, "thanhToans")),
          getDocs(collection(db, "houses", maNha, "khoanNos"))
        ]);

        // Write new docs in batches FIRST, then delete old docs so a mid-failure never wipes everything
        const writeOps = [];
        kcsRaw.forEach((kc, i) => {
          writeOps.push({
            type: "set",
            ref: doc(db, "houses", maNha, "khoanChis", newId("c" + i)),
            data: {
              ten: kc.ten || "", soTien: kc.soTien || 0, loai: kc.loai || "KHAC",
              nguoiTraId: numToPId(kc.nguoiTraId), chiaDeu: !!kc.chiaDeu,
              ngay: kc.ngay || Date.now(), gc: kc.gc || "",
              daThanhToanRieng: !!(kc.daTTRieng || kc.daThanhToanRieng)
            }
          });
        });
        ttsRaw.forEach((tt, i) => {
          writeOps.push({
            type: "set",
            ref: doc(db, "houses", maNha, "thanhToans", newId("t" + i)),
            data: {
              nguoiGuiId: numToPId(tt.nguoiGuiId), nguoiNhanId: numToPId(tt.nguoiNhanId),
              soTien: tt.soTien || 0, ngay: tt.ngay || Date.now(), gc: tt.gc || ""
            }
          });
        });
        knsRaw.forEach((kn, i) => {
          writeOps.push({
            type: "set",
            ref: doc(db, "houses", maNha, "khoanNos", newId("n" + i)),
            data: {
              loai: kn.loai || "THU", tenNguoiNo: kn.tenNguoiNo || "",
              soTien: kn.soTien || 0, ngay: kn.ngay || Date.now(), gc: kn.gc || "",
              daTraBaoNhieu: kn.daTraBaoNhieu || 0,
              hanTra: kn.hanTra || null,
              nguoiGhiId: kn.nguoiGhiId || "chung",
              lichSuTra: Array.isArray(kn.lichSuTra) ? kn.lichSuTra : []
            }
          });
        });
        await commitBatchOps(writeOps);

        const deleteOps = [
          ...kcCu.docs.map(d => ({ type: "delete", ref: doc(db, "houses", maNha, "khoanChis", d.id) })),
          ...ttCu.docs.map(d => ({ type: "delete", ref: doc(db, "houses", maNha, "thanhToans", d.id) })),
          ...knCu.docs.map(d => ({ type: "delete", ref: doc(db, "houses", maNha, "khoanNos", d.id) }))
        ];
        await commitBatchOps(deleteOps);

        if (nguoisRaw.length >= 2) {
          await updateDoc(doc(db, "houses", maNha), {
            nguois: [
              { id: "p1", ten: nguoisRaw[0].ten || "Người 1" },
              { id: "p2", ten: nguoisRaw[1].ten || "Người 2" }
            ]
          });
        }

        toast(`✅ Đã phục hồi: ${kcsRaw.length} khoản chi, ${knsRaw.length} khoản nợ`);
      } catch (e) {
        console.error(e);
        toast("❌ Lỗi: " + e.message);
      }
    });
  };
  input.click();
};

// ==================== LỚP 1: THÙNG RÁC 30 NGÀY ====================
window.moThungRac = () => {
  const sorted = [...thungRacs].sort((a, b) => (b.xoaLuc || 0) - (a.xoaLuc || 0));
  let html = "";
  if (sorted.length === 0) {
    html = `<div class="empty"><div class="icon">✨</div>Thùng rác đang trống</div>`;
  } else {
    html += `<div class="muted" style="margin-bottom:10px">Các mục quá 30 ngày sẽ tự động được dọn sạch.</div>`;
    sorted.forEach(item => {
      const daysAgo = Math.floor((Date.now() - (item.xoaLuc || Date.now())) / 86400000);
      const daysLeft = Math.max(0, 30 - daysAgo);
      const isChi = item.colType === "khoanChis";
      html += `<div class="backup-row">
        <div class="backup-row-body">
          <div class="backup-row-title">${isChi ? "📋" : "💸"} ${escapeHtml(item.label || "Mục đã xóa")}</div>
          <div class="small-note">${fmtVnd(item.soTien || 0)} • còn ${daysLeft} ngày</div>
        </div>
        <div class="backup-row-actions">
          <button class="btn btn-small btn-green" onclick="khoiPhucTuThungRac('${item.id}',this)">↩ Khôi phục</button>
          <button class="btn btn-small btn-danger" onclick="xoaVinhVien('${item.id}',this)">✕</button>
        </div>
      </div>`;
    });
    html += `<button class="btn btn-danger" onclick="donSachThungRac(this)">🧹 Dọn sạch thùng rác</button>`;
  }
  moModal(`Thùng rác (${sorted.length})`, html);
};

window.khoiPhucTuThungRac = async (trashId, btn) => {
  const item = thungRacs.find(x => x.id === trashId);
  if (!item || !item.data) return;
  return withActionLock(`restore-trash-${trashId}`, btn, "⏳...", async () => {
    try {
      const colName = item.colType === "khoanNos" ? "khoanNos" : "khoanChis";
      const docId = item.origId || newId("r");
      await commitBatchOps([
        { type: "set", ref: doc(db, "houses", maNha, colName, docId), data: item.data },
        { type: "delete", ref: doc(db, "houses", maNha, "thungRac", trashId) }
      ]);
      thungRacs = thungRacs.filter(t => t.id !== trashId);
      toast("✅ Đã khôi phục!");
      if (document.getElementById("modal").classList.contains("active") && document.getElementById("modal-title").textContent.startsWith("Thùng rác")) {
        moThungRac();
      }
    } catch (e) { toast("Lỗi: " + e.message); }
  });
};

window.xoaVinhVien = async (trashId, btn) => {
  const key = `del-trash-${trashId}`;
  if (_actionLocks.has(key)) return;
  if (!confirm("Xóa vĩnh viễn mục này? Không thể khôi phục!")) return;
  return withActionLock(key, btn, "...", async () => {
    try {
      await deleteDoc(doc(db, "houses", maNha, "thungRac", trashId));
      thungRacs = thungRacs.filter(t => t.id !== trashId);
      toast("Đã xóa vĩnh viễn");
      if (document.getElementById("modal").classList.contains("active") && document.getElementById("modal-title").textContent.startsWith("Thùng rác")) {
        moThungRac();
      }
    } catch (e) { toast("Lỗi: " + e.message); }
  });
};

window.donSachThungRac = async (btn) => {
  if (_actionLocks.has("empty-trash")) return;
  if (thungRacs.length === 0) return;
  if (!confirm(`Xóa vĩnh viễn tất cả ${thungRacs.length} mục trong thùng rác?`)) return;
  return withActionLock("empty-trash", btn, "⏳ Đang dọn...", async () => {
    try {
      await commitBatchOps(thungRacs.map(t => ({ type: "delete", ref: doc(db, "houses", maNha, "thungRac", t.id) })));
      toast("🧹 Đã dọn sạch thùng rác");
      dongModal();
    } catch (e) { toast("Lỗi: " + e.message); }
  });
};

async function autoPurgeExpiredTrash() {
  const now = Date.now();
  const expired = thungRacs.filter(t => now - (t.xoaLuc || now) > TRASH_MAX_AGE_MS);
  if (expired.length === 0) return;
  try {
    await commitBatchOps(expired.map(t => ({ type: "delete", ref: doc(db, "houses", maNha, "thungRac", t.id) })));
  } catch (e) { console.warn("Auto purge trash error:", e); }
}

// ==================== LỚP 2: SNAPSHOT TỰ ĐỘNG TRÊN MÁY (IndexedDB) ====================
function openSnapIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("budget_snapshots", 1);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains("snaps")) {
        idb.createObjectStore("snaps", { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadLocalSnapshots() {
  try {
    const idb = await openSnapIdb();
    const list = await new Promise((resolve) => {
      const tx = idb.transaction("snaps", "readonly");
      const req = tx.objectStore("snaps").getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });
    localSnapshots = list
      .filter(s => !s.maNha || s.maNha === maNha)
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch { localSnapshots = []; }
}

async function saveLocalSnapshot(reason = "Tự động hằng ngày") {
  if (!maNha || !house) return;
  if (khoanChis.length === 0 && khoanNos.length === 0 && thanhToans.length === 0) return;
  try {
    const idb = await openSnapIdb();
    const snap = {
      id: "snap_" + Date.now(),
      maNha,
      reason,
      createdAt: Date.now(),
      house: { nguois: house.nguois || [] },
      khoanChis: khoanChis.map(({ id, ...rest }) => rest),
      thanhToans: thanhToans.map(({ id, ...rest }) => rest),
      khoanNos: khoanNos.map(({ id, ...rest }) => rest)
    };
    await new Promise((resolve) => {
      const tx = idb.transaction("snaps", "readwrite");
      tx.objectStore("snaps").put(snap);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    await loadLocalSnapshots();
    // Keep only latest 7 snapshots for this house
    if (localSnapshots.length > 7) {
      const toDelete = localSnapshots.slice(7);
      const tx = idb.transaction("snaps", "readwrite");
      toDelete.forEach(s => tx.objectStore("snaps").delete(s.id));
      localSnapshots = localSnapshots.slice(0, 7);
    }
  } catch (e) { console.warn("Snapshot error:", e); }
}

async function onDataReadyAutoBackup() {
  if (_didAutoSnapThisSession) return;
  _didAutoSnapThisSession = true;
  await autoPurgeExpiredTrash();
  await loadLocalSnapshots();
  const last = localSnapshots[0]?.createdAt || 0;
  if (Date.now() - last > SNAP_INTERVAL_MS) {
    await saveLocalSnapshot("Tự động hằng ngày");
  }
  if (gsheetAuto && gsheetUrl && Date.now() - gsheetLastSync > SNAP_INTERVAL_MS) {
    syncGoogleSheets(true);
  }
}

window.moLichSuSnapshot = async () => {
  await loadLocalSnapshots();
  let html = `<div class="muted" style="margin-bottom:10px">App tự chụp tối đa 7 bản gần nhất vào trình duyệt (mỗi ngày 1 lần &amp; trước khi xóa hết/phục hồi file).</div>`;
  if (localSnapshots.length === 0) {
    html += `<div class="empty"><div class="icon">🕒</div>Chưa có bản snapshot nào</div>`;
  } else {
    localSnapshots.forEach(s => {
      html += `<div class="backup-row">
        <div class="backup-row-body">
          <div class="backup-row-title">${fmtGio(s.createdAt)}</div>
          <div class="small-note">${escapeHtml(s.reason)} • ${(s.khoanChis || []).length} chi, ${(s.khoanNos || []).length} nợ</div>
        </div>
        <div class="backup-row-actions">
          <button class="btn btn-small btn-soft" onclick="taiSnapshotJson('${s.id}')">⬇</button>
          <button class="btn btn-small btn-primary" onclick="khoiPhucSnapshot('${s.id}',this)">Khôi phục</button>
        </div>
      </div>`;
    });
  }
  html += `<button class="btn btn-secondary" onclick="taoSnapshotThuCong(this)">📸 Chụp 1 bản ngay bây giờ</button>`;
  moModal("Bản sao tự động trên máy", html);
};

window.taoSnapshotThuCong = async (btn) => {
  return withActionLock("make-snap", btn, "⏳ Đang chụp...", async () => {
    await saveLocalSnapshot("Chụp thủ công");
    toast("📸 Đã chụp bản snapshot mới");
    if (document.getElementById("modal").classList.contains("active") && document.getElementById("modal-title").textContent.includes("Bản sao tự động")) {
      moLichSuSnapshot();
    }
  });
};

window.taiSnapshotJson = (snapId) => {
  const s = localSnapshots.find(x => x.id === snapId);
  if (!s) return;
  const blob = new Blob([JSON.stringify(s, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `ngansach_snapshot_${maNha}_${snapId}.json`;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast("Đã tải snapshot (.json)");
};

window.khoiPhucSnapshot = async (snapId, btn) => {
  const key = `restore-snap-${snapId}`;
  if (_actionLocks.has(key)) return;
  const s = localSnapshots.find(x => x.id === snapId);
  if (!s) return;
  if (!confirm(`Khôi phục bản lúc ${fmtGio(s.createdAt)}? Dữ liệu hiện tại sẽ được thay thế.`)) return;
  return withActionLock(key, btn, "⏳ Đang khôi phục...", async () => {
    try {
      toast("⏳ Đang khôi phục snapshot...");
      const [kcCu, ttCu, knCu] = await Promise.all([
        getDocs(collection(db, "houses", maNha, "khoanChis")),
        getDocs(collection(db, "houses", maNha, "thanhToans")),
        getDocs(collection(db, "houses", maNha, "khoanNos"))
      ]);
      const writeOps = [
        ...(s.khoanChis || []).map((k, i) => ({ type: "set", ref: doc(db, "houses", maNha, "khoanChis", newId("sc" + i)), data: k })),
        ...(s.thanhToans || []).map((t, i) => ({ type: "set", ref: doc(db, "houses", maNha, "thanhToans", newId("st" + i)), data: t })),
        ...(s.khoanNos || []).map((n, i) => ({ type: "set", ref: doc(db, "houses", maNha, "khoanNos", newId("sn" + i)), data: n }))
      ];
      await commitBatchOps(writeOps);
      const delOps = [
        ...kcCu.docs.map(d => ({ type: "delete", ref: doc(db, "houses", maNha, "khoanChis", d.id) })),
        ...ttCu.docs.map(d => ({ type: "delete", ref: doc(db, "houses", maNha, "thanhToans", d.id) })),
        ...knCu.docs.map(d => ({ type: "delete", ref: doc(db, "houses", maNha, "khoanNos", d.id) }))
      ];
      await commitBatchOps(delOps);
      toast("✅ Đã khôi phục snapshot!");
      dongModal();
    } catch (e) { toast("Lỗi: " + e.message); }
  });
};

// ==================== LỚP 3: BACKUP GOOGLE SHEETS (APPS SCRIPT) ====================
const APPS_SCRIPT_CODE = `function doPost(e) {
  var data = JSON.parse(e.postData.contents);
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  function writeSheet(name, headers, rows) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.clearContents();
    var values = [headers].concat(rows);
    sh.getRange(1, 1, values.length, headers.length).setValues(values);
  }

  writeSheet('KhoanChi', ['Ngay', 'Loai', 'Ten', 'SoTien', 'NguoiTra', 'ChiaDeu', 'DaTT', 'GhiChu'],
    (data.khoanChis || []).map(function(k) {
      return [k.ngayFmt, k.loaiTen, k.ten, k.soTien, k.nguoiTra, k.chiaDeu, k.daTT, k.gc];
    }));

  writeSheet('SoNo', ['Ngay', 'ChieuNo', 'TenNguoi', 'SoTienGoc', 'DaTra', 'ConLai', 'HanTra', 'GhiChu'],
    (data.khoanNos || []).map(function(n) {
      return [n.ngayFmt, n.chieu, n.tenNguoiNo, n.soTien, n.daTraBaoNhieu, n.conLai, n.hanTraFmt, n.gc];
    }));

  writeSheet('ThanhToan', ['Ngay', 'NguoiGui', 'NguoiNhan', 'SoTien', 'GhiChu'],
    (data.thanhToans || []).map(function(t) {
      return [t.ngayFmt, t.nguoiGui, t.nguoiNhan, t.soTien, t.gc];
    }));

  return ContentService.createTextOutput('OK').setMimeType(ContentService.MimeType.TEXT);
}`;

window.copyAppsScriptCode = () => {
  copyText(APPS_SCRIPT_CODE, "📋 Đã copy mã Apps Script! Dán vào Tiện ích mở rộng → Apps Script.");
};

window.luuGsheetConfig = () => {
  const inp = document.getElementById("cd-gsheet-url");
  const val = (inp?.value || "").trim();
  if (val && !val.startsWith("https://script.google.com/")) {
    return toast("⚠️ Link phải bắt đầu bằng https://script.google.com/");
  }
  gsheetUrl = val;
  localStorage.setItem("gsheetUrl", val);
  toast(val ? "✅ Đã lưu link Google Sheets" : "Đã xóa link Google Sheets");
};

window.toggleGsheetAuto = (checked) => {
  gsheetAuto = !!checked;
  localStorage.setItem("gsheetAuto", gsheetAuto ? "1" : "0");
  toast(gsheetAuto ? "Đã bật tự đồng bộ 1 lần/ngày" : "Đã tắt tự đồng bộ");
};

window.syncGoogleSheets = async (silent = false, btn = null) => {
  if (!gsheetUrl) {
    if (!silent) toast("⚠️ Chưa dán link Web App Google Sheets");
    return;
  }
  return withActionLock("sync-gsheet", silent ? null : btn, "⏳ Đang đẩy...", async () => {
    try {
      if (!silent) toast("⏳ Đang đẩy lên Google Sheets...");
      const payload = {
        maNha,
        exportedAt: new Date().toISOString(),
        khoanChis: [...khoanChis].sort((a, b) => b.ngay - a.ngay).map(k => ({
          ngayFmt: fmtGio(k.ngay),
          loaiTen: timLoai(k.loai).ten,
          ten: k.ten || "",
          soTien: k.soTien || 0,
          nguoiTra: getTenNguoi(k.nguoiTraId),
          chiaDeu: k.chiaDeu ? "Có" : "Riêng",
          daTT: k.daThanhToanRieng ? "Rồi" : "Chưa",
          gc: k.gc || ""
        })),
        khoanNos: [...khoanNos].sort((a, b) => b.ngay - a.ngay).map(n => {
          const st = getDebtStatus(n);
          return {
            ngayFmt: fmtGio(n.ngay),
            chieu: n.loai === "THU" ? "Họ nợ mình" : "Mình nợ họ",
            tenNguoiNo: n.tenNguoiNo || "",
            soTien: n.soTien || 0,
            daTraBaoNhieu: n.daTraBaoNhieu || 0,
            conLai: st.conLai,
            hanTraFmt: n.hanTra ? fmtNgay(n.hanTra) : "",
            gc: n.gc || ""
          };
        }),
        thanhToans: [...thanhToans].sort((a, b) => b.ngay - a.ngay).map(t => ({
          ngayFmt: fmtGio(t.ngay),
          nguoiGui: getTenNguoi(t.nguoiGuiId),
          nguoiNhan: getTenNguoi(t.nguoiNhanId),
          soTien: t.soTien || 0,
          gc: t.gc || ""
        }))
      };

      await fetch(gsheetUrl, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload)
      });

      gsheetLastSync = Date.now();
      lastBackupAt = gsheetLastSync;
      localStorage.setItem("gsheetLastSync", String(gsheetLastSync));
      localStorage.setItem("lastBackupAt", String(lastBackupAt));
      if (!silent) {
        toast("☁️ Đã gửi dữ liệu lên Google Sheets!");
        render();
      }
    } catch (e) {
      console.error(e);
      if (!silent) toast("❌ Lỗi đồng bộ Sheets: " + e.message);
    }
  });
};

// ==================== SERVICE WORKER & FORCE UPDATE ====================
window.forceUpdateApp = async (btn) => {
  return withActionLock("force-update", btn, "⏳ Đang cập nhật...", async () => {
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r => r.unregister()));
      }
    } catch (e) { console.warn(e); }
    const url = new URL(location.href);
    url.searchParams.set("r", String(Date.now()));
    location.replace(url.toString());
  });
};

if ("serviceWorker" in navigator) {
  let _reloadedForSw = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (_reloadedForSw) return;
    _reloadedForSw = true;
    // Reload only if a previous SW already controlled the page (real upgrade, not first install)
    if (sessionStorage.getItem("swReady") === "1") {
      location.reload();
    }
  });
  window.addEventListener("load", () => {
    if (navigator.serviceWorker.controller) sessionStorage.setItem("swReady", "1");
    navigator.serviceWorker.register("./sw.js?v=2.12")
      .then((reg) => { try { reg.update(); } catch {} })
      .catch(() => {});
  });
}

// ==================== KHỞI ĐỘNG ====================
(function init() {
  updateThemeUI();
  updateOnlineStatus();
  if (maNha) {
    khoiDongApp();
  } else {
    document.getElementById("scr-setup").classList.add("active");
  }
})();
