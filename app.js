// 交易脉冲 · 涨停板块 / 板块情绪周期 / 市场情绪（真实数据版）
// 数据源：东方财富涨停池/炸板池、同花顺涨停聚焦板块、腾讯日K（后续溢价）。
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = d => `${d.slice(4, 6)}-${d.slice(6, 8)}`;
const fmtYi = v => (v / 1e8).toFixed(2);

const state = {
  view: "limit",
  dataset: null,
  endDate: null,
  sort: "count",
  minFive: false,
  strict: false,
  showBreak: false,
  premiumDays: 5,
  selected: null,
  drawerOrigin: null,
  marketData: null,
  forwardCache: {},
  sectorMomentum: null,
  flowCache: {},
  sentiment: null,
  leaders: null,
  leadersDay: null,
  leaderIntraday: {},
};

function showToast(message) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = message;
  document.body.append(t);
  setTimeout(() => t.remove(), 2200);
}

function heatOf(sector) {
  const m = sector.maxLbc;
  return m >= 5 ? 5 : m === 4 ? 4 : m === 3 ? 3 : m === 2 ? 2 : 1;
}
function heatClass(n) { return n >= 4 ? "hot" : n === 3 ? "warm" : "cool"; }
function tagClass(tag) { return tag === "首板" ? "tag-first" : /连板/.test(tag) ? "tag-ladder" : "tag-mixed"; }

// ---------- 数据 ----------
async function loadDataset(end, { silent } = {}) {
  const params = end ? `?end=${end}&days=15` : "?days=15";
  if (!silent) $("#board").innerHTML = `<p class="empty-lane board-loading">正在读取真实涨停池……</p>`;
  const response = await fetch(`/api/limitup-dataset${params}`, { cache: "no-store" });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.notice || "涨停池暂不可用");
  state.dataset = data;
  state.endDate = data.days[data.days.length - 1].date;
  const picker = $("#history-date");
  picker.max = new Date().toISOString().slice(0, 10);
  picker.value = `${state.endDate.slice(0, 4)}-${state.endDate.slice(4, 6)}-${state.endDate.slice(6, 8)}`;
  $("#history-today").disabled = data.days[data.days.length - 1].date === data.days[data.days.length - 1].date && !end ? true : false;
  renderLeaderChips();
  renderBoard();
  loadDailySummary(state.endDate);
}

async function loadDailySummary(date) {
  const panel = $("#daily-summary");
  try {
    const response = await fetch(`/api/daily-summary?date=${date}`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok || !data.ok) { panel.hidden = true; return; }
    $("#summary-date").textContent = `${data.date.slice(0, 4)}-${data.date.slice(4, 6)}-${data.date.slice(6, 8)} 复盘`;
    $("#summary-time").textContent = data.generatedAt ? `生成于 ${data.generatedAt}` : "";
    $("#summary-text").textContent = data.text || "";
    $("#summary-mainlines").innerHTML = (data.mainlines || []).map(m => `<span>${esc(m)}</span>`).join("");
    panel.hidden = false;
  } catch {
    panel.hidden = true;
  }
}

async function loadForward(date, horizon) {
  const key = `${date}:${horizon}`;
  if (!state.forwardCache[key]) {
    const response = await fetch(`/api/forward-premium?date=${date}&days=${horizon}`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.notice || "后续溢价暂不可用");
    state.forwardCache[key] = data;
  }
  return state.forwardCache[key];
}

// ---------- 涨停板块泳道 ----------
function boardDays() { return state.dataset ? state.dataset.days.slice(-7) : []; }

function sectorCard(sector, dayIndex) {
  const heat = heatOf(sector), hc = heatClass(heat);
  const quote = sector.pct != null ? `<span class="metric-pill ${sector.pct >= 0 ? "up" : "down"}">板块 ${sector.pct > 0 ? "+" : ""}${sector.pct}%</span>` : "";
  return `<button class="sector-card" data-day="${dayIndex}" data-name="${esc(sector.name)}" aria-label="查看 ${esc(sector.name)} 详情"><span class="sector-top"><span class="sector-name">${esc(sector.name)}<em class="sector-count">${sector.count}</em></span><span class="heat-dots" aria-label="热度 ${heat} 级">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= heat ? `on ${hc}` : ""}"></i>`).join("")}</span></span><span class="sector-desc">龙头 ${esc(sector.stocks[0] ? sector.stocks[0].name : "--")} · ${esc(sector.stocks[0] ? sector.stocks[0].tag : "")}</span><span class="sector-metrics">${quote}<span class="amount">${fmtYi(sector.amount)} 亿</span><span class="premium neutral">最高 ${sector.maxLbc} 板</span></span></button>`;
}

function renderBoard() {
  if (!state.dataset) return;
  const days = boardDays();
  const totals15 = cumulativeCounts();
  const strictSet = new Set([...Object.entries(totals15)].filter(([, v]) => v >= 10).map(([k]) => k));
  $("#board-title").textContent = `${days[0] ? fmtDate(days[0].date) : "--"} 至 ${days.length ? fmtDate(days[days.length - 1].date) : "--"} · 涨停板块演进`;
  $("#board-eyebrow").textContent = "LIMIT-UP SECTOR FLOW · 真实涨停池";
  $("#board").innerHTML = days.map((day, di) => {
    let sectors = day.sectors.filter(s => (!state.minFive || s.count >= 5) && (!state.strict || strictSet.has(s.name)));
    sectors.sort((a, b) => state.sort === "count" ? b.count - a.count || b.amount - a.amount : b.maxLbc - a.maxLbc || b.count - a.count);
    return `<article class="lane"><header class="lane-head"><div class="lane-head-top"><button class="lane-date lane-action" data-action="date" data-day="${di}">${fmtDate(day.date)}</button><button class="lane-weekday lane-action" data-action="ladder" data-day="${di}">${day.weekday}</button></div><div class="lane-stat"><button class="lane-total lane-action" data-action="all" data-day="${di}">${day.total} 只涨停</button><span class="market-dots" aria-hidden="true"><i></i><i></i><i></i><i></i></span></div></header><div class="lane-list">${sectors.length ? sectors.map(s => sectorCard(s, di)).join("") : `<p class="empty-lane">当前筛选下暂无板块</p>`}</div></article>`;
  }).join("");
  $$(".sector-card").forEach(card => card.addEventListener("click", () => openDrawer(Number(card.dataset.day), card.dataset.name)));
  $$(".lane-action").forEach(button => button.addEventListener("click", () => openDayAnalysis(button.dataset.action, Number(button.dataset.day))));
  $("#strict-filter").closest("label").title = state.strict ? `严格筛选命中 ${strictSet.size} 个板块` : "15日内累计涨停 ≥10 家";
}

function cumulativeCounts() {
  const totals = {};
  if (!state.dataset) return totals;
  state.dataset.days.forEach(day => day.sectors.forEach(s => { totals[s.name] = (totals[s.name] || 0) + s.count; }));
  return totals;
}

// ---------- 板块详情弹窗（居中） ----------
const fmtSealTime = v => {
  const s = String(v || "").trim();
  if (!/^\d{4,6}$/.test(s)) return "--";
  const p = s.padStart(6, "0");
  return `${p.slice(0, 2)}:${p.slice(2, 4)}`;
};

function renderWeekLadder(allDays, matchSector, anchorDay) {
  const box = $("#drawer-week");
  if (!box) return;
  const upto = allDays.filter(d => d.date <= anchorDay.date).slice(-5).reverse();
  box.innerHTML = upto.map(d => {
    const sec = matchSector(d);
    const stocks = sec ? sec.stocks : [];
    const rows = stocks.map(s => {
      const lbc = Number(s.lbc) || 1;
      const cap = Number(s.floatMcap) > 0 ? (s.floatMcap / 1e8).toFixed(1) + "亿" : "--";
      const seal = Number(s.fund) > 0 ? fmtYi(s.fund) + "亿" : "--";
      const zbc = Number(s.zbc) || 0;
      const tag = s.tag || (lbc > 1 ? `${lbc}连板` : "首板");
      return `<tr class="week-row is-clickable" data-code="${esc(s.code)}" data-name="${esc(s.name)}" title="点击查看日K与分时"><td><i class="ladder-badge lb${Math.min(lbc, 5)}">${esc(tag)}</i></td><td class="wk-name"><b>${esc(s.name)}</b><small>${esc(s.code)}</small></td><td>${cap}</td><td>${fmtSealTime(s.firstSeal)}</td><td>${seal}</td><td>${zbc > 0 ? `<em class="wk-broken">炸${zbc}</em>` : `<span class="wk-none">—</span>`}</td></tr>`;
    }).join("");
    const head = `<div class="week-day-head"><b>${fmtDate(d.date)} ${d.weekday}</b><span>${stocks.length} 家涨停</span></div>`;
    const body = rows
      ? `<div class="week-day-body"><table class="week-table"><thead><tr><th>梯队</th><th>股票</th><th>流通市值</th><th>上板</th><th>封单</th><th>炸板</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<p class="week-empty">当日该板块无涨停</p>`;
    return `<div class="week-day">${head}${body}</div>`;
  }).join("");
  $$("#drawer-week .week-row.is-clickable").forEach(row => row.addEventListener("click", () => openStockChart(row.dataset.code, row.dataset.name)));
}

function openDrawer(dayIndex, sectorName) {
  const day = boardDays()[dayIndex];
  const sector = day && day.sectors.find(s => s.name === sectorName);
  if (!sector) return;
  const themeSet = new Set(sector.themes && sector.themes.length ? sector.themes : [sector.name]);
  // 跨日匹配同一条主线：先按板块名精确匹配（保证所选日数字与板块卡完全一致），
  // 名称漂移时再退回题材集合交集匹配
  const matchSector = d => d.sectors.find(s => s.name === sector.name) || d.sectors.find(s => {
    const names = s.themes && s.themes.length ? s.themes : [s.name];
    return names.some(t => themeSet.has(t));
  });
  state.selected = { dayIndex, sectorName };
  $$(".sector-card").forEach(c => c.classList.toggle("is-selected", Number(c.dataset.day) === dayIndex && c.dataset.name === sectorName));
  const aliases = (sector.themes || []).filter(t => t !== sector.name);
  $("#drawer-date").textContent = `${fmtDate(day.date)} / ${day.weekday}${aliases.length ? ` · 含 ${aliases.slice(0, 4).join("/")}` : ""}`;
  $("#drawer-title").textContent = sector.name;

  // 板块内股票：当日全部涨停股，按龙头强度排序
  $("#drawer-stock-count").textContent = `${sector.count} 家涨停 · 按连板与封单排序`;
  let stocksHtml = sector.stocks.map((s, i) => stockRow(s, i, sector.name)).join("");
  if (state.showBreak) {
    const broken = (day.broken || []).filter(b => (b.concepts && b.concepts.length ? b.concepts.some(t => themeSet.has(t)) : b.sector === sector.name));
    stocksHtml += broken.map(b => `<div class="stock-row real is-broken is-clickable" data-code="${esc(b.code)}" data-name="${esc(b.name)}" title="点击查看日K与分时"><span><strong>${esc(b.name)}</strong><small>${esc(b.code)} · 炸板 ${b.zbc} 次未回封</small></span><span class="stock-amounts">${fmtYi(b.amount)} 亿</span></div>`).join("");
  }
  $("#drawer-stocks").innerHTML = stocksHtml || `<p class="stair-empty">当日无涨停个股</p>`;
  $$("#drawer-stocks .stock-row.is-clickable").forEach(row => row.addEventListener("click", () => openStockChart(row.dataset.code, row.dataset.name)));
  $$("#drawer-stocks .stock-move").forEach(button => button.addEventListener("click", e => { e.stopPropagation(); moveStock(button); }));

  // 近一周每日梯队明细：梯队 / 流通市值 / 上板时间 / 封单 / 炸板
  const allDays0 = state.dataset.days;
  renderWeekLadder(allDays0, matchSector, day);

  // 近 5 日板块统计（口径与情绪页板块详情一致）
  const allDays = state.dataset.days;
  const win = allDays.slice(-5);
  const rowsHtml = win.map(d => {
    const sec = matchSector(d);
    const stocks = sec ? sec.stocks : [];
    const count = stocks.length;
    const maxLbc = count ? Math.max(...stocks.map(s => s.lbc || 0)) : 0;
    const rookie = stocks.filter(s => (s.lbc || 0) <= 1).length;
    const brokenN = (d.broken || []).filter(b => (b.concepts && b.concepts.length ? b.concepts.some(t => themeSet.has(t)) : b.sector === sector.name)).length;
    const breakRate = (brokenN + count) ? Math.round(brokenN / (brokenN + count) * 1000) / 10 : null;
    const prevDay = allDays[allDays.indexOf(d) - 1];
    const prevSec = prevDay ? matchSector(prevDay) : null;
    let promotion = null;
    if (prevSec && prevSec.stocks.length) {
      const todayCodes = new Set(d.sectors.flatMap(s2 => s2.stocks.map(st => st.code)));
      promotion = Math.round(prevSec.stocks.filter(st => todayCodes.has(st.code)).length / prevSec.stocks.length * 1000) / 10;
    }
    return `<div class="data-row"><strong>${fmtDate(d.date)}</strong><span>${count} 家</span><span>${maxLbc} 板</span><span>${rookie} 首板</span><span>${promotion == null ? "--" : promotion + "%"}</span><span>${breakRate == null ? "--" : breakRate + "%"}</span><span class="prem-cell" data-sec-day="${d.date}">…</span></div>`;
  }).join("");
  $("#trend-table").innerHTML = `<div class="data-table cycle-table"><div class="data-row head"><span>日期</span><span>家数</span><span>高度</span><span>首板</span><span>晋级率</span><span>炸板率</span><span>隔日溢价</span></div>${rowsHtml}</div>`;
  // 隔日溢价列：前一交易日板块股今日收盘对收盘均值，异步填充
  win.forEach(d => {
    const cell = $(`#trend-table .prem-cell[data-sec-day="${d.date}"]`);
    if (!cell) return;
    const prevDay = allDays[allDays.indexOf(d) - 1];
    const prevSec = prevDay ? matchSector(prevDay) : null;
    if (!prevDay || !prevSec || !prevSec.stocks.length) { cell.textContent = "--"; return; }
    loadForward(prevDay.date, 1).then(fwd => {
      if (!state.selected || state.selected.sectorName !== sector.name) return;
      const map = new Map(fwd.rows.map(r => [r.code, r.forward]));
      const vals = prevSec.stocks.map(st => (map.get(st.code) || [])[0]).filter(v => v != null);
      if (!vals.length) { cell.textContent = "--"; cell.title = "次日尚未收盘"; return; }
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      cell.textContent = `${avg > 0 ? "+" : ""}${avg.toFixed(2)}%`;
      cell.classList.add(avg >= 0 ? "up" : "down");
      if (fwd.intraday) cell.title = "盘中实时涨幅，收盘后落定";
    }).catch(() => { cell.textContent = "--"; });
  });

  $("#detail-drawer").classList.add("is-open");
  $("#detail-drawer").setAttribute("aria-hidden", "false");
  $("#drawer-backdrop").hidden = false;
  state.drawerOrigin = document.querySelector(`.sector-card[data-day="${dayIndex}"][data-name="${CSS.escape(sector.name)}"]`);
  $("#drawer-close").focus();
}

function stockRow(s, i, bucketName) {
  const reason = s.reason ? esc(s.reason) : (s.concepts || []).slice(0, 3).map(esc).join("/");
  const tip = s.reasonInfo ? esc(s.reasonInfo.slice(0, 160)) : "点击查看日K与分时";
  return `<div class="stock-row real is-clickable" data-code="${esc(s.code)}" data-name="${esc(s.name)}" title="${tip}"><span><strong>${i + 1}. ${esc(s.name)}</strong><small>${esc(s.code)} · ${esc(s.tag)}${s.zbc ? ` · 炸板${s.zbc}次` : ""}${s.theme ? ` · <em class="stock-theme">${esc(s.theme)}</em>` : ""}${reason ? ` · ${reason}` : ""}${s.manual ? ` · <em class="stock-manual">手动</em>` : ""}</small></span><span class="stock-amounts">${fmtYi(s.amount)}亿 · 封单${fmtYi(s.fund)}亿<button class="stock-move" data-code="${esc(s.code)}" data-name="${esc(s.name)}" data-bucket="${esc(bucketName || "")}" title="手动调整板块">调</button></span></div>`;
}

async function postAdmin(url, payload) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const headers = { "Content-Type": "application/json" };
    const token = localStorage.getItem("adminToken") || "";
    if (token) headers["X-Admin-Token"] = token;
    const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload) });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && data.needAuth) {
      localStorage.removeItem("adminToken");
      if (attempt === 1) throw new Error("管理密码不正确");
      const input = prompt("只有站长可以修改板块，请输入管理密码：");
      if (input === null || !input.trim()) throw new Error("已取消");
      localStorage.setItem("adminToken", input.trim());
      continue;
    }
    if (!response.ok || !data.ok) throw new Error(data.notice || "保存失败");
    return data;
  }
  throw new Error("管理密码不正确");
}

/* ---------- 板块选择器：可直接输入，也可点选过往出现过的板块 ---------- */
let sectorOptionsPromise = null;

function datasetSectorStats() {
  const stats = new Map();
  ((state.dataset && state.dataset.days) || []).forEach(day => {
    (day.sectors || []).forEach(sec => {
      if (!sec || !sec.name) return;
      const cur = stats.get(sec.name) || { name: sec.name, days: 0, count: 0 };
      cur.days += 1;
      cur.count += sec.count || (sec.stocks || []).length || 0;
      stats.set(sec.name, cur);
    });
  });
  return stats;
}

async function loadSectorOptions() {
  if (sectorOptionsPromise) return sectorOptionsPromise;
  sectorOptionsPromise = (async () => {
    const stats = datasetSectorStats();
    const extra = new Set();
    try {
      const res = await fetch("/api/sector-options", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        (data.sectors || []).forEach(n => { if (n) extra.add(String(n).trim()); });
      }
    } catch (err) { /* 离线时只用本地数据集 */ }
    const list = [];
    stats.forEach(v => { list.push(v); extra.delete(v.name); });
    extra.forEach(n => { if (n) list.push({ name: n, days: 0, count: 0 }); });
    list.sort((a, b) => (b.days - a.days) || (b.count - a.count) || a.name.localeCompare(b.name, "zh-CN"));
    return list;
  })();
  return sectorOptionsPromise;
}

/**
 * 打开板块选择器。
 * @returns {Promise<null|{action:"ok"|"restore", value:string}>}
 */
function askSector(opts = {}) {
  const dialog = $("#sector-picker");
  if (!dialog) return Promise.resolve(null);
  const titleEl = $("#picker-title");
  const noteEl = $("#picker-note");
  const input = $("#picker-input");
  const chipsBox = $("#picker-chips");
  const foot = $("#picker-foot");
  const restoreBtn = $("#picker-restore");
  const okBtn = $("#picker-ok");
  const listEl = $("#sector-options-list");
  const resetBtn = $("#picker-reset");

  titleEl.textContent = opts.title || "选择板块";
  noteEl.textContent = opts.note || "可直接输入新板块名，或从下方过往板块中点选";
  input.value = opts.value || "";
  input.placeholder = opts.placeholder || "输入或选择板块名";
  restoreBtn.hidden = !opts.showRestore;
  restoreBtn.textContent = opts.restoreLabel || "恢复自动判定";
  resetBtn.hidden = !opts.showReset;
  okBtn.textContent = opts.confirmText || "确定";

  let settled = false;
  let currentList = [];
  let filter = "";

  const markChip = () => {
    const v = input.value.trim();
    chipsBox.querySelectorAll(".picker-chip").forEach(btn => {
      btn.classList.toggle("is-active", btn.dataset.name === v);
    });
  };

  const renderChips = () => {
    const q = filter.trim().toLowerCase();
    const matched = currentList.filter(item => !q || item.name.toLowerCase().includes(q));
    const shown = matched.slice(0, 80);
    chipsBox.innerHTML = shown.length
      ? shown.map(item => `<button type="button" class="picker-chip" data-name="${esc(item.name)}"><b>${esc(item.name)}</b>${item.days ? `<small>${item.days}日 · ${item.count}家</small>` : `<small>手动指定</small>`}</button>`).join("")
      : `<p class="picker-empty">没有匹配的板块，直接输入新名字即可创建。</p>`;
    foot.textContent = matched.length > shown.length
      ? `匹配 ${matched.length} 个，显示前 ${shown.length} 个，继续输入可缩小范围`
      : `共 ${matched.length} 个板块可选 · 点击即填入`;
    markChip();
  };

  const finish = (result) => {
    if (settled) return;
    settled = true;
    dialog.close();
    resolveFn(result);
  };
  let resolveFn = () => {};

  const promise = new Promise(resolve => { resolveFn = resolve; });

  dialog.onclose = () => {
    if (!settled) { settled = true; resolveFn(null); }
  };
  okBtn.onclick = () => finish({ action: "ok", value: input.value.trim() });
  $("#picker-cancel").onclick = () => finish(null);
  dialog.onclick = (event) => { if (event.target === dialog) finish(null); };
  dialog.oncancel = () => { if (!settled) { settled = true; resolveFn(null); } };
  restoreBtn.onclick = () => finish({ action: "restore", value: "" });
  resetBtn.onclick = () => { input.value = ""; filter = ""; input.focus(); markChip(); };
  input.oninput = () => { filter = input.value; renderChips(); };
  input.onkeydown = (event) => {
    if (event.key === "Enter") { event.preventDefault(); finish({ action: "ok", value: input.value.trim() }); }
  };
  chipsBox.onclick = (event) => {
    const btn = event.target.closest(".picker-chip");
    if (!btn) return;
    input.value = btn.dataset.name || "";
    filter = "";
    markChip();
    input.focus();
  };

  dialog.showModal();
  input.focus();
  input.select();

  loadSectorOptions().then(list => {
    if (settled) return;
    currentList = list;
    listEl.innerHTML = list.map(item => `<option value="${esc(item.name)}"></option>`).join("");
    renderChips();
  }).catch(() => { foot.textContent = "板块列表加载失败，可直接输入板块名"; });

  return promise;
}

async function moveStock(button) {
  const code = button.dataset.code, name = button.dataset.name;
  const current = button.dataset.bucket || "";
  const picked = await askSector({
    title: `把「${name}」归入哪个板块？`,
    note: "点选过往板块，或直接输入新板块名；恢复后回到自动判定",
    value: current,
    showRestore: true,
    showReset: true,
    restoreLabel: "恢复自动判定",
    confirmText: "保存",
  });
  if (!picked) return;
  const sector = picked.action === "restore" ? "" : picked.value;
  if (!sector && picked.action !== "restore") return;
  try {
    await postAdmin("/api/sector-override", { code, sector });
    showToast(sector ? `${name} → ${sector}，重新计算中…` : `${name} 已恢复自动判定，重新计算中…`);
    await loadDataset(state.endDate, { silent: true });
    // 重新打开该股票当前所在的板块弹窗
    const dayIndex = state.selected != null ? state.selected.dayIndex : null;
    if (dayIndex != null) {
      const day = boardDays()[dayIndex];
      const target = day && day.sectors.find(s => s.stocks.some(st => st.code === code));
      if (target) openDrawer(dayIndex, target.name);
    }
  } catch (err) {
    showToast(err.message || "保存失败");
  }
}

async function renameSector() {
  if (!state.selected) return;
  const oldName = state.selected.sectorName;
  const dayIndex = state.selected.dayIndex;
  const picked = await askSector({
    title: `把「${oldName}」改名为`,
    note: "所有历史与未来交易日统一生效；可点选已有板块合并，也可输入新名字",
    value: oldName,
    showRestore: true,
    showReset: true,
    restoreLabel: "恢复原名",
    confirmText: "改名",
  });
  if (!picked) return;
  const newName = picked.action === "restore" ? "" : picked.value;
  if (!newName && picked.action !== "restore") return;
  if (newName === oldName) return;
  try {
    await postAdmin("/api/sector-rename", { old: oldName, new: newName });
    showToast(newName ? `${oldName} → ${newName}，重新计算中…` : `${oldName} 已恢复原名，重新计算中…`);
    closeDrawer();
    await loadDataset(state.endDate, { silent: true });
    const day = boardDays()[dayIndex];
    const targetName = newName || oldName;
    if (day && day.sectors.some(s => s.name === targetName)) openDrawer(dayIndex, targetName);
  } catch (err) {
    showToast(err.message || "改名失败");
  }
}

function closeDrawer() {
  $("#detail-drawer").classList.remove("is-open");
  $("#detail-drawer").setAttribute("aria-hidden", "true");
  $("#drawer-backdrop").hidden = true;
  $$(".sector-card").forEach(c => c.classList.remove("is-selected"));
  state.selected = null;
  const origin = state.drawerOrigin;
  state.drawerOrigin = null;
  if (origin && document.contains(origin)) origin.focus();
}

// ---------- 分析弹窗 ----------
function dialogFrame(kicker, title, subtitle, html) {
  $("#analysis-kicker").textContent = kicker;
  $("#analysis-title").textContent = title;
  $("#analysis-subtitle").textContent = subtitle;
  $("#analysis-body").style.setProperty("--premium-cols", state.premiumDays);
  $("#analysis-body").innerHTML = html;
  $("#analysis-dialog").showModal();
}

async function openDayAnalysis(action, index) {
  const day = boardDays()[index];
  if (!day) return;
  if (action === "ladder") return openLadder(day, index);
  if (action === "all") return openAllStocks(day, index);
  dialogFrame("DATE RELAY", `${fmtDate(day.date)} · 板块接力质量`, `${day.weekday} · 正在计算真实后续溢价……`, `<p class="empty-lane board-loading">按涨停日收盘对收盘计算 D+1 至 D+${state.premiumDays}……</p>`);
  try {
    const fwd = await loadForward(day.date, state.premiumDays);
    const byCode = new Map(fwd.rows.map(r => [r.code, r]));
    const rows = day.sectors.slice(0, 8).map(sector => {
      const members = sector.stocks.map(s => byCode.get(s.code)).filter(Boolean);
      const avg = Array.from({ length: state.premiumDays }, (_, i) => {
        const vals = members.map(m => m.forward[i]).filter(v => v != null);
        return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      });
      const cum = avg.reduce((a, b) => a + (b || 0), 0);
      return { sector, avg, cum };
    }).sort((a, b) => b.cum - a.cum);
    const html = `<div class="analysis-summary"><div><span>当日涨停</span><strong>${day.total}</strong></div><div><span>领先板块</span><strong>${esc(day.sectors[0]?.name || "--")}</strong></div><div><span>观察周期</span><strong>${state.premiumDays} 日</strong></div></div><div class="data-table"><div class="data-row head"><span>板块（平均溢价）</span>${Array.from({ length: state.premiumDays }, (_, i) => `<span>D+${i + 1}</span>`).join("")}</div>${rows.map((r, ri) => `<button class="data-row drill-sector" data-name="${esc(r.sector.name)}" data-day="${index}"><strong>${esc(r.sector.name)} · ${r.sector.count}家 · 最高${r.sector.maxLbc}板</strong>${r.avg.map(v => `<span class="${v == null ? "" : v >= 0 ? "up" : "down"}">${v == null ? "--" : (v > 0 ? "+" : "") + v.toFixed(1) + "%"}</span>`).join("")}</button>`).join("")}</div><p class="analysis-foot-note">板块平均溢价 = 板块内涨停股收盘对收盘真实涨幅均值；-- 表示该交易日尚未到来。</p>`;
    dialogFrame("DATE RELAY", `${fmtDate(day.date)} · 板块接力质量`, `${day.weekday} · 真实后续溢价 · 点击行下钻板块`, html);
    $$(".drill-sector").forEach(b => b.addEventListener("click", () => { $("#analysis-dialog").close(); openDrawer(Number(b.dataset.day), b.dataset.name); }));
  } catch (error) {
    dialogFrame("DATE RELAY", `${fmtDate(day.date)} · 板块接力质量`, day.weekday, `<p class="empty-lane board-loading">${esc(error.message)}</p>`);
  }
}

function openLadder(day, index) {
  const rows = day.stocks.filter(x => x.lbc >= 2);
  const maxBoard = rows.length ? Math.max(...rows.map(x => x.lbc)) : 1;
  const levels = Array.from({ length: maxBoard - 1 }, (_, i) => maxBoard - i);
  const html = `<div class="ladder-stack">${levels.map(level => { const hits = rows.filter(x => x.lbc === level); return `<section><header><strong>${level}板</strong><span>${hits.length} 家</span></header><div>${hits.length ? hits.map(x => `<button class="stock-chip" data-name="${esc(x.name)}"><b>${esc(x.name)}</b><small>${esc(x.sector)} · ${esc(x.tag)} · 封单${fmtYi(x.fund)}亿</small></button>`).join("") : `<p>梯队空缺</p>`}</div></section>`; }).join("")}</div>${rows.length ? "" : `<p class="empty-lane board-loading">当日无连板个股</p>`}`;
  dialogFrame("LIMIT-UP LADDER", `${fmtDate(day.date)} · 连板个股梯队`, `${day.weekday} · 真实涨停池`, html);
}

function openAllStocks(day, index) {
  const html = `<div class="grouped-stocks">${day.sectors.map(sector => `<section><header><div><strong>${esc(sector.name)}</strong><span>${sector.count} 家 · ${fmtYi(sector.amount)} 亿 · 最高${sector.maxLbc}板</span></div><button class="group-drill" data-name="${esc(sector.name)}" data-day="${index}">板块详情</button></header>${sector.stocks.map(x => `<div class="group-stock"><span><b>${esc(x.name)}</b><small>${esc(x.code)}</small></span><span>${esc(x.tag)}</span><span>${fmtYi(x.amount)}亿</span><span class="up">封单${fmtYi(x.fund)}亿</span></div>`).join("")}</section>`).join("")}</div>`;
  dialogFrame("DAILY LIMIT-UP POOL", `${fmtDate(day.date)} · 全部涨停个股`, `${day.weekday} · 按板块分组 · 真实涨停池`, html);
  $$(".group-drill").forEach(b => b.addEventListener("click", () => { $("#analysis-dialog").close(); openDrawer(Number(b.dataset.day), b.dataset.name); }));
}

// ---------- 15日阶梯 / 高度 / 排行 ----------
function openStaircase(name) {
  const days = state.dataset.days;
  const html = `<div class="staircase">${days.map(d => { const sector = d.sectors.find(s => s.name === name); const stocks = sector ? sector.stocks : []; return `<section><header><strong>${fmtDate(d.date)}</strong><span>${stocks.length} 家 · ${d.weekday}</span></header><div>${stocks.length ? stocks.map(x => `<button class="stair-chip ${tagClass(x.tag)}" data-code="${esc(x.code)}"><b>${esc(x.name)}</b><small>${esc(x.tag)}${x.zbc ? ` · 炸${x.zbc}` : ""} · 封单${fmtYi(x.fund)}亿</small></button>`).join("") : `<p class="stair-empty">当日无涨停</p>`}</div></section>`; }).join("")}</div>`;
  dialogFrame("SECTOR STAIRCASE", `${esc(name)} · 15日涨停个股阶梯`, "按龙头强度排序（连板数 → 封单金额） · 红色连板 · 蓝色多天板 · 灰色首板", html);
}


// ---------- 板块领先度 ----------
function renderLeaderChips() {
  const totals = cumulativeCounts();
  const top = Object.entries(totals).sort((a, b) => b[1] - a[1]).slice(0, 5);
  $("#leader-chips").innerHTML = top.map(([name, count], i) => `<button class="leader-chip" data-name="${esc(name)}"><b>${String(i + 1).padStart(2, "0")}</b>${esc(name)}<i>${count}</i></button>`).join("");
  $$(".leader-chip").forEach(b => b.addEventListener("click", () => openStaircase(b.dataset.name)));
}

// ---------- TOP 板块情绪周期 ----------
function sparklineSVG(trend, color) {
  const W = 120, H = 34, pad = 3;
  const max = Math.max(...trend, 1);
  const n = trend.length;
  const x = i => pad + i * (W - pad * 2) / Math.max(1, n - 1);
  const y = v => H - pad - (v / max) * (H - pad * 2);
  const pts = trend.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const bars = trend.map((v, i) =>
    `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2.4" fill="${i === n - 1 ? color : "#c7c7cc"}"><title>${v} 家</title></circle>`
  ).join("");
  return `<svg viewBox="0 0 ${W} ${H}" class="momentum-spark"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6" opacity="0.7"/>${bars}</svg>`;
}

async function loadSectorMomentum(force) {
  if (state.sectorMomentum && !force) return state.sectorMomentum;
  const response = await fetch("/api/sector-momentum?days=5", { cache: "no-store" });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.notice || "板块情绪暂不可用");
  state.sectorMomentum = data;
  return data;
}

function momentumCardsHTML(data) {
  return (data.sectors || []).map((s, i) => {
    const color = s.phaseColor || "#868e96";
    return `<button class="momentum-card" data-name="${esc(s.name)}" style="--phase:${color}">
      <span class="momentum-rank">${String(i + 1).padStart(2, "0")}</span>
      <span class="momentum-phase" style="background:${color}1a;color:${color};border-color:${color}55">${esc(s.phase)}</span>
      <strong class="momentum-name">${esc(s.name)}</strong>
      <span class="momentum-score">强度 ${s.score}</span>
      ${sparklineSVG(s.dailyTrend || [], color)}
      <span class="momentum-metrics"><span>5日 <b>${s.totalLimitup}</b> 家</span><span>最高 <b>${s.maxLbc}</b> 板</span><span>晋级 <b>${s.avgPromotion == null ? "--" : s.avgPromotion + "%"}</b></span><span>炸板 <b>${s.breakRate == null ? "--" : s.breakRate + "%"}</b></span></span>
    </button>`;
  }).join("");
}

async function renderMomentumInto(panel) {
  const sec = document.createElement("div");
  sec.className = "sentiment-section momentum-section";
  sec.innerHTML = `<h3>TOP 板块情绪周期 · 近 5 日最强主线</h3><p class="empty-lane board-loading">正在计算板块强度与梯队……</p>`;
  panel.appendChild(sec);
  try {
    const data = await loadSectorMomentum();
    if (state.view !== "sentiment") return;
    const mc = data.marketContext || {};
    sec.innerHTML = `<h3>TOP 板块情绪周期 · 近 5 日最强主线</h3>
      <p class="momentum-context">近 5 日日均涨停 ${mc.avgLimitup ?? "--"} 家 · 全场最高 ${mc.maxLadder ?? "--"} 板${mc.maxLadderName ? `（${esc(mc.maxLadderName)}）` : ""}${data.isIntraday ? " · 盘中数据，收盘后复核" : ""}</p>
      <div class="momentum-cards">${momentumCardsHTML(data)}</div>
      <p class="analysis-foot-note">强度分 = 家数规模 30 + 高度 25 + 持续性 15 + 晋级率 15 + 隔日溢价 15（板块间 0-100 归一加权）；点开卡片看梯队与周期判定依据 · 生成于 ${esc(data.generatedAt || "")}</p>`;
    sec.querySelectorAll(".momentum-card").forEach(card => card.addEventListener("click", () => openSectorDetail(card.dataset.name)));
  } catch (error) {
    if (state.view !== "sentiment") return;
    sec.innerHTML = `<h3>TOP 板块情绪周期 · 近 5 日最强主线</h3><p class="empty-lane board-loading">${esc(error.message)}</p>`;
  }
}

function ladderGroup(title, stocks, note) {
  const seal = v => { const s = String(v || "").padStart(6, "0"); return /^\d{6}$/.test(s) && s !== "000000" ? `${s.slice(0, 2)}:${s.slice(2, 4)}:${s.slice(4, 6)}` : ""; };
  const rows = stocks.length ? stocks.map(s => {
    const fbt = seal(s.firstSeal);
    return `<button class="ladder-stock" data-code="${esc(s.code)}" data-name="${esc(s.name)}" title="点击查看日K与分时"><b>${esc(s.name)}</b><small>${s.lbc} 板${s.promoted ? " · 晋级" : " · 新面孔"}${s.zbc ? ` · 炸${s.zbc}` : ""}${fbt ? ` · 首封 ${fbt}` : ""}</small></button>`;
  }).join("") : `<p class="stair-empty">空位</p>`;
  return `<section class="ladder-group"><header><strong>${title}</strong><span>${stocks.length} 家${note ? ` · ${note}` : ""}</span></header><div class="ladder-list">${rows}</div></section>`;
}

async function openSectorDetail(name) {
  dialogFrame("SECTOR CYCLE", `${esc(name)} · 情绪周期`, "读取梯队与判定依据……", `<p class="empty-lane board-loading">正在装配板块梯队……</p>`);
  try {
    const response = await fetch(`/api/sector-detail?name=${encodeURIComponent(name)}&days=5`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.notice || "板块详情暂不可用");
    const color = data.phaseColor || "#868e96";
    const ladder = data.ladder || { leader: [], core: [], rookie: [] };
    const detailRows = (data.dailyDetail || []).map(d =>
      `<div class="data-row"><strong>${fmtDate(d.date)}</strong><span>${d.count} 家</span><span>${d.maxLbc} 板</span><span>${d.rookie} 首板</span><span>${d.promotion == null ? "--" : d.promotion + "%"}</span><span>${d.breakRate == null ? "--" : d.breakRate + "%"}</span><span class="${d.premium == null ? "" : d.premium >= 0 ? "up" : "down"}">${d.premium == null ? "--" : (d.premium > 0 ? "+" : "") + d.premium + "%"}</span></div>`
    ).join("");
    const rules = (data.rules || []).map(r =>
      `<li class="${r.hit ? "hit" : "miss"}"><i>${r.hit ? "✓" : "✕"}</i><span>${esc(r.rule_id)} ${esc(r.desc)}</span><em>${typeof r.value === "object" ? "" : esc(String(r.value))}</em></li>`
    ).join("");
    const html = `
      <div class="cycle-hero"><span class="momentum-phase big" style="background:${color}1a;color:${color};border-color:${color}55">${esc(data.phase)}</span><div><strong>${esc(name)}</strong><small>强度分 ${data.score ?? "--"} · ${data.isIntraday ? "盘中数据，收盘后复核" : "收盘数据"}</small></div></div>
      <div class="ladder-3col">
        ${ladderGroup("龙头（最高连板）", ladder.leader || [])}
        ${ladderGroup("中军（中间梯队）", ladder.core || [])}
        ${ladderGroup("新兵（今日首板）", ladder.rookie || [], "源源不断为佳")}
      </div>
      <div class="data-table cycle-table"><div class="data-row head"><span>日期</span><span>家数</span><span>高度</span><span>首板</span><span>晋级率</span><span>炸板率</span><span>隔日溢价</span></div>${detailRows}</div>
      <div class="cycle-rules"><h3>周期判定依据（命中即停，按主升→发酵→启动→分歧→退潮顺序）</h3><ul>${rules}</ul></div>
      <p class="analysis-foot-note">梯队与判定全部来自涨停池/炸板池真实数据；点个股可看日K与分时 · 不构成投资建议</p>`;
    dialogFrame("SECTOR CYCLE", `${esc(name)} · 情绪周期`, `近 5 日窗口 · ${esc(data.generatedAt || "")}`, html);
    $$("#analysis-body .ladder-stock").forEach(b => b.addEventListener("click", () => openStockChart(b.dataset.code, b.dataset.name)));
  } catch (error) {
    dialogFrame("SECTOR CYCLE", `${esc(name)} · 情绪周期`, "", `<p class="empty-lane board-loading">${esc(error.message)}</p>`);
  }
}


// ---------- 指数行情条 ----------
function renderTicker(indices = []) {
  const map = { "000001": ["#ticker-sh", "上证"], "399001": ["#ticker-sz", "深证"], "399006": ["#ticker-cy", "创业板"] };
  indices.forEach(x => {
    const target = map[x.code];
    if (!target) return;
    const cls = x.pct >= 0 ? "up" : "down";
    $(target[0]).innerHTML = `<b>${target[1]}</b> ${Number(x.price).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <em class="${cls}">${x.pct >= 0 ? "+" : ""}${Number(x.pct).toFixed(2)}%</em>`;
  });
}

async function loadMarket(manual = false) {
  const dot = $("#connection-dot");
  dot.className = "connection-dot is-loading";
  $("#connection-text").textContent = "更新免费行情";
  try {
    const r = await fetch("/api/market", { cache: "no-store" }), data = await r.json();
    if (!r.ok || !data.ok) throw new Error(data.notice || "行情不可用");
    renderTicker(data.indices || []);
    state.marketData = data;
    $("#freshness").textContent = (data.fetchedAt || "").split(" ")[1] || "--:--:--";
    $("#connection-text").textContent = "免费行情已连接";
    $("#source-notice").textContent = `${data.notice}；涨停板块、板块情绪与市场情绪已接入真实数据源。`;
    dot.className = "connection-dot";
    if (manual) showToast("免费指数行情已更新");
  } catch (e) {
    dot.className = "connection-dot is-error";
    $("#connection-text").textContent = "指数行情暂不可用";
    $("#source-notice").textContent = `${e.message}；涨停池与板块情绪数据不受影响。`;
    if (manual) showToast("指数行情暂不可用");
  }
}

// ---------- 个股图表弹窗（日K + 分时） ----------
async function openStockChart(code, name) {
  const dlg = $("#stock-dialog");
  $("#stock-chart-title").textContent = `${name} · ${code}`;
  $("#stock-chart-sub").textContent = "读取行情中……";
  $("#stock-chart-note").textContent = "";
  if (!dlg.open) dlg.showModal();
  try {
    const r = await fetch(`/api/stock-chart?code=${encodeURIComponent(code)}`, { cache: "no-store" });
    const data = await r.json();
    if (!r.ok || !data.ok) throw new Error(data.notice || "图表数据不可用");
    drawKline($("#kline-chart"), data.daily || []);
    drawMinute($("#minute-chart"), data.minute || [], data.prevClose);
    $("#stock-chart-sub").textContent = `${data.minuteDate ? `分时 ${data.minuteDate} · ` : ""}${data.fetchedAt}`;
    $("#stock-chart-note").textContent = data.source || "";
  } catch (error) {
    $("#stock-chart-sub").textContent = error.message;
  }
  // 近 5 日涨停动能（首封时间 + 封单金额），数据来自已加载的涨停数据集
  if (!state.dataset) {
    try { await loadDataset(state.endDate, { silent: true }); } catch (e) { /* 忽略 */ }
  }
  renderStockLimitHist(code);
}

function renderStockLimitHist(code) {
  const box = $("#stock-limitup-hist");
  if (!box) return;
  const days = ((state.dataset && state.dataset.days) || []).slice(-5);
  if (!days.length) { box.innerHTML = `<p class="stair-empty">涨停数据集未加载</p>`; return; }
  const entries = days.map(d => {
    let hit = null;
    for (const sec of d.sectors) {
      const s = sec.stocks.find(st => st.code === code);
      if (s) { hit = s; break; }
    }
    return { date: d.date, hit };
  });
  const toMin = v => {
    const s = String(v || "").padStart(6, "0");
    return /^\d{6}$/.test(s) && s !== "000000" ? Number(s.slice(0, 2)) * 60 + Number(s.slice(2, 4)) : null;
  };
  const fmtTime = v => { const s = String(v || "").padStart(6, "0"); return `${s.slice(0, 2)}:${s.slice(2, 4)}`; };
  // 首封时间：09:30 → 15:00 线性时间轴，条越短封板越早（越强）
  const timeRows = entries.map(e => {
    const m = e.hit ? toMin(e.hit.firstSeal) : null;
    if (m == null) return `<div class="lh-row"><span class="lh-date">${fmtDate(e.date)}</span><span class="lh-track"><i class="lh-none"></i></span><span class="lh-val is-muted">未涨停</span></div>`;
    const pct = Math.max(2, Math.min(100, (m - 570) / 330 * 100));
    const label = m <= 571 ? "秒板" : fmtTime(e.hit.firstSeal);
    return `<div class="lh-row"><span class="lh-date">${fmtDate(e.date)}</span><span class="lh-track"><i class="lh-seal ${m <= 600 ? "early" : ""}" style="width:${pct}%"></i></span><span class="lh-val">${label}</span></div>`;
  }).join("");
  const maxFund = Math.max(...entries.map(e => (e.hit && e.hit.fund) || 0), 0.01);
  const fundCols = entries.map((e, i) => {
    const f = (e.hit && e.hit.fund) || 0;
    const h = e.hit ? Math.max(6, Math.round(f / maxFund * 100)) : 3;
    return `<div class="lh-col ${e.hit ? "" : "is-muted"} ${i === entries.length - 1 && e.hit ? "latest" : ""}"><b>${e.hit ? fmtYi(f) : "--"}</b><i style="height:${h}%"></i><span>${fmtDate(e.date)}</span></div>`;
  }).join("");
  box.innerHTML = `
    <div class="lh-block"><h4>首封时间趋势<small>越早越强 · 仅显示涨停日</small></h4>${timeRows}</div>
    <div class="lh-block"><h4>封单金额趋势<small>单位：亿元 · 仅显示涨停日</small></h4><div class="lh-bars">${fundCols}</div></div>`;
}

function fitCanvas(canvas, cssH) {
  const cssW = Math.max(320, canvas.parentElement.clientWidth - 4);
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  return [ctx, cssW, cssH];
}

const CHART_UP = "#e5453c", CHART_DOWN = "#12a05c", CHART_GRID = "#ececf0", CHART_TEXT = "#8e8e93";

function drawKline(canvas, rows) {
  const [ctx, W, H] = fitCanvas(canvas, 320);
  ctx.font = "10px -apple-system, sans-serif";
  if (!rows.length) { ctx.fillStyle = CHART_TEXT; ctx.fillText("暂无日K数据", 12, 20); return; }
  const data = rows.map(r => ({ d: r[0], o: +r[1], c: +r[2], h: +r[3], l: +r[4], v: +r[5] || 0 }));
  const padL = 8, padR = 52, padT = 10, priceH = H * 0.68, volTop = priceH + 14, volH = H - volTop - 18;
  const hi = Math.max(...data.map(x => x.h)), lo = Math.min(...data.map(x => x.l));
  const vmax = Math.max(...data.map(x => x.v), 1);
  const py = v => padT + (hi - v) / (hi - lo || 1) * (priceH - padT - 6);
  const n = data.length, slot = (W - padL - padR) / n, body = Math.max(1.5, slot * 0.62);
  const x = i => padL + slot * i + slot / 2;
  ctx.strokeStyle = CHART_GRID; ctx.lineWidth = 1;
  [0.25, 0.5, 0.75].forEach(f => { const y = padT + f * (priceH - padT); ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke(); });
  const ma = (arr, p, i) => i >= p - 1 ? arr.slice(i - p + 1, i + 1).reduce((a, b) => a + b.c, 0) / p : null;
  data.forEach((k, i) => {
    const up = k.c >= k.o, color = up ? CHART_UP : CHART_DOWN;
    ctx.strokeStyle = color; ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(x(i), py(k.h)); ctx.lineTo(x(i), py(k.l)); ctx.stroke();
    const t = py(Math.max(k.o, k.c)), b = py(Math.min(k.o, k.c));
    if (up) { ctx.lineWidth = 1; ctx.strokeRect(x(i) - body / 2, t, body, Math.max(1, b - t)); }
    else ctx.fillRect(x(i) - body / 2, t, body, Math.max(1, b - t));
    const vh = k.v / vmax * volH;
    ctx.globalAlpha = 0.75; ctx.fillRect(x(i) - body / 2, volTop + volH - vh, body, vh); ctx.globalAlpha = 1;
  });
  [[5, "#ff9f0a"], [10, "#0a84ff"]].forEach(([p, color]) => {
    ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.beginPath();
    let started = false;
    data.forEach((k, i) => { const m = ma(data, p, i); if (m == null) return; const X = x(i), Y = py(m); started ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); started = true; });
    ctx.stroke();
    ctx.fillStyle = color; ctx.fillText(`MA${p}`, W - padR + 6, padT + 10 + (p === 5 ? 0 : 12));
  });
  ctx.fillStyle = CHART_TEXT;
  ctx.fillText(hi.toFixed(2), W - padR + 6, py(hi) + 8);
  ctx.fillText(lo.toFixed(2), W - padR + 6, py(lo));
  ctx.fillText(data[0].d.slice(5), padL, H - 4);
  ctx.textAlign = "right"; ctx.fillText(data[n - 1].d.slice(5), W - padR, H - 4); ctx.textAlign = "left";
}

function drawMinute(canvas, minute, prevClose) {
  const [ctx, W, H] = fitCanvas(canvas, 220);
  ctx.font = "10px -apple-system, sans-serif";
  if (!minute.length || prevClose == null) { ctx.fillStyle = CHART_TEXT; ctx.fillText("暂无分时数据（非交易时段或数据源未覆盖）", 12, 20); return; }
  const padL = 8, padR = 56, padT = 10, padB = 18;
  const prices = minute.map(m => m[1]);
  let hi = Math.max(...prices, prevClose), lo = Math.min(...prices, prevClose);
  const span = Math.max(hi - prevClose, prevClose - lo, prevClose * 0.005);
  hi = prevClose + span; lo = prevClose - span;
  const n = minute.length;
  const x = i => padL + (W - padL - padR) * i / (n - 1 || 1);
  const y = v => padT + (hi - v) / (hi - lo) * (H - padT - padB);
  const base = y(prevClose);
  const upColor = prices[n - 1] >= prevClose ? CHART_UP : CHART_DOWN;
  ctx.strokeStyle = CHART_GRID;
  [0.25, 0.75].forEach(f => { const gy = padT + f * (H - padT - padB); ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - padR, gy); ctx.stroke(); });
  ctx.setLineDash([4, 4]); ctx.strokeStyle = "#c7c7cc";
  ctx.beginPath(); ctx.moveTo(padL, base); ctx.lineTo(W - padR, base); ctx.stroke(); ctx.setLineDash([]);
  const grad = ctx.createLinearGradient(0, padT, 0, H - padB);
  grad.addColorStop(0, upColor + "33"); grad.addColorStop(1, upColor + "05");
  ctx.beginPath(); ctx.moveTo(x(0), y(prices[0]));
  prices.forEach((p, i) => ctx.lineTo(x(i), y(p)));
  ctx.lineTo(x(n - 1), base); ctx.lineTo(x(0), base); ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath(); ctx.moveTo(x(0), y(prices[0]));
  prices.forEach((p, i) => ctx.lineTo(x(i), y(p)));
  ctx.strokeStyle = upColor; ctx.lineWidth = 1.4; ctx.stroke();
  ctx.fillStyle = CHART_TEXT;
  const pct = v => `${v.toFixed(2)} (${((v / prevClose - 1) * 100).toFixed(1)}%)`;
  ctx.fillText(pct(hi), W - padR + 6, y(hi) + 8);
  ctx.fillText(prevClose.toFixed(2), W - padR + 6, base + 3);
  ctx.fillText(pct(lo), W - padR + 6, y(lo) + 4);
  ctx.fillText("09:30", padL, H - 4);
  ctx.textAlign = "center"; ctx.fillText("11:30/13:00", (W - padR + padL) / 2, H - 4);
  ctx.textAlign = "right"; ctx.fillText("15:00", W - padR, H - 4); ctx.textAlign = "left";
}

// ---------- 市场情绪温度计 ----------
function stageColorMap(data) {
  const map = {};
  (data.stages || []).forEach(s => { map[s.name] = s.color; });
  return map;
}

function gaugeSVG(temp, color) {
  const r = 80, c = Math.PI * r;
  const filled = Math.max(0, Math.min(100, temp)) / 100 * c;
  return `<svg viewBox="0 0 200 116" class="sentiment-gauge-svg" role="img" aria-label="情绪温度 ${temp} 分">
    <path d="M 20 105 A 80 80 0 0 1 180 105" fill="none" stroke="#e8e8ed" stroke-width="14" stroke-linecap="round"/>
    <path d="M 20 105 A 80 80 0 0 1 180 105" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round" stroke-dasharray="${filled.toFixed(1)} ${c.toFixed(1)}"/>
    <text x="100" y="86" text-anchor="middle" class="gauge-num" fill="${color}">${temp}</text>
    <text x="100" y="108" text-anchor="middle" class="gauge-label">情绪温度 / 100</text>
  </svg>`;
}

function sentimentTrendSVG(days, colors) {
  const W = 760, H = 220, padL = 36, padR = 16, padT = 16, padB = 32;
  const xi = i => padL + i * (W - padL - padR) / Math.max(1, days.length - 1);
  const yt = t => padT + (100 - t) / 100 * (H - padT - padB);
  const grids = [0, 25, 45, 70, 100].map(g =>
    `<line x1="${padL}" x2="${W - padR}" y1="${yt(g)}" y2="${yt(g)}" class="trend-grid"/><text x="${padL - 6}" y="${yt(g) + 4}" text-anchor="end" class="trend-grid-label">${g}</text>`
  ).join("");
  const pts = days.map((d, i) => `${xi(i).toFixed(1)},${yt(d.temp).toFixed(1)}`).join(" ");
  const dots = days.map((d, i) =>
    `<circle cx="${xi(i).toFixed(1)}" cy="${yt(d.temp).toFixed(1)}" r="5" fill="${colors[d.stage] || "#86868b"}"><title>${fmtDate(d.date)} ${d.weekday} · ${d.temp} 分 · ${d.stage}</title></circle>`
  ).join("");
  const step = Math.max(1, Math.ceil(days.length / 8));
  const labels = days.map((d, i) => i % step === 0 || i === days.length - 1
    ? `<text x="${xi(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" class="trend-x-label">${fmtDate(d.date)}</text>` : ""
  ).join("");
  return `<svg viewBox="0 0 ${W} ${H}" class="sentiment-trend-svg">${grids}<polyline points="${pts}" fill="none" stroke="#1d1d1f" stroke-width="2" stroke-linejoin="round" opacity="0.55"/>${dots}${labels}</svg>`;
}

// ---------- 情绪每日明细矩阵（行=指标，列=交易日） ----------
const MATRIX_DAYS = 10;

function fmtMatrixValue(row, key, unit) {
  const v = row[key];
  if (v === null || v === undefined) return { text: "—", tone: "" };
  if (key === "temp") return { text: `${v}`, tone: "" };
  if (key === "amount") return { text: Number(v).toLocaleString(), tone: "" };
  const num = Number(v);
  const sign = key === "idxChg" || key === "premiumAvg" ? (num > 0 ? "+" : "") : "";
  return { text: `${sign}${num}${unit || ""}`, tone: "" };
}

function sentimentMatrixHTML(data, colors) {
  const all = data.days || [];
  const days = all.slice(-MATRIX_DAYS);
  if (!days.length) return `<p class="empty-lane">暂无明细数据</p>`;
  const metrics = data.metrics || [];
  const head = days.map(d =>
    `<th class="${d === days[days.length - 1] ? "is-latest" : ""}"><b>${fmtDate(d.date).replace(/^\d{4}-/, "")}</b><small>${esc(d.weekday || "")}</small></th>`
  ).join("");
  let lastGroup = "";
  const body = metrics.map(m => {
    let groupRow = "";
    if (m.group !== lastGroup) {
      lastGroup = m.group;
      groupRow = `<tr class="matrix-group"><td colspan="${days.length + 1}">${esc(m.group)}指标</td></tr>`;
    }
    const cells = days.map((d, i) => {
      const prev = i > 0 ? days[i - 1] : all[all.indexOf(d) - 1];
      const { text } = fmtMatrixValue(d, m.key, m.unit);
      let cls = "";
      if (prev) {
        const a = prev[m.key], b = d[m.key];
        if (a !== null && a !== undefined && b !== null && b !== undefined && b !== a) {
          cls = Number(b) > Number(a) ? "is-up" : "is-down";
        }
      }
      const extra = m.key === "temp"
        ? ` style="background:${(colors[d.stage] || "#86868b")}14" title="${esc(d.stage)}：${esc(d.stageNote || "")}"`
        : "";
      const stageDot = m.key === "temp"
        ? `<i class="matrix-dot" style="background:${colors[d.stage] || "#86868b"}"></i>` : "";
      return `<td class="${cls} ${i === days.length - 1 ? "is-latest" : ""}"${extra}>${stageDot}${text}</td>`;
    }).join("");
    return `${groupRow}<tr class="sm-row"><th>${esc(m.label)}${m.unit ? `<small>${esc(m.unit)}</small>` : ""}</th>${cells}</tr>`;
  }).join("");
  return `
    <div class="matrix-scroll">
      <table class="sentiment-matrix">
        <thead><tr><th>指标</th>${head}</tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>
    <p class="matrix-legend">
      <span><i class="sw is-up"></i>较前一交易日上升</span>
      <span><i class="sw is-down"></i>较前一交易日下降</span>
      <span><i class="sw mid"></i>持平 / 无对比</span>
      <span class="matrix-note">涨跌家数与红盘占比为全市场（沪深）口径：当日为实时快照，历史由全市场 A 股日K反算，取不到才显示「—」</span>
    </p>`;
}

async function renderSentiment() {
  const board = $("#board");
  $("#board-title").textContent = "市场情绪温度计";
  $("#board-eyebrow").textContent = "MARKET SENTIMENT · 六大核心指标量化打分";
  if (!state.sentiment) board.innerHTML = `<p class="empty-lane board-loading">正在计算情绪温度（首次约需 1 分钟，抓取真实 K 线）……</p>`;
  let data;
  try {
    data = await loadSentiment();
  } catch (error) {
    if (state.view !== "sentiment") return;
    board.innerHTML = `<p class="empty-lane board-loading">${esc(error.message)}<br>点击「刷新行情」重试。</p>`;
    return;
  }
  if (state.view !== "sentiment") return;
  const latest = data.latest;
  if (!latest) { board.innerHTML = `<p class="empty-lane">暂无情绪数据</p>`; return; }
  const colors = stageColorMap(data);
  const color = colors[latest.stage] || "#86868b";
  const sc = latest.scores || {};
  const premiumText = latest.premiumAvg == null ? "--" : (latest.premiumAvg > 0 ? "+" : "") + latest.premiumAvg + "%";
  const cards = [
    { label: "涨停家数", value: `${latest.zt} 家`, sub: `已剔除 ST/新股`, score: `+${sc.zt ?? 0} / 30` },
    { label: "最高连板", value: `${latest.maxLbc} 板`, sub: "情绪天花板", score: `+${sc.height ?? 0} / 20` },
    { label: "昨涨停今日溢价", value: premiumText, sub: `红盘率 ${latest.redRatio == null ? "--" : latest.redRatio + "%"}`, score: sc.premium == null ? "-- / 25" : `+${sc.premium} / 25` },
    { label: "封板率", value: `${latest.sealRate ?? "--"}%`, sub: `炸板 ${latest.broken} 家`, score: `+${sc.broken ?? 0} / 15` },
    { label: "跌停家数", value: `${latest.downLimit} 家`, sub: `大面（跌超5%）${latest.damain == null ? "--" : latest.damain} 家`, score: `${sc.downLimit ?? 0} / 0` },
    { label: "连板家数", value: `${latest.lianban ?? "--"} 家`, sub: `首板 ${latest.zt - (latest.lianban || 0)} 家`, score: "结构信号" },
  ];
  const breadthText = latest.up == null ? "--" : `涨 ${latest.up} / 跌 ${latest.down}`;
  const macroStrip = `
    <div class="macro-strip">
      <div><span>涨跌家数对比</span><strong>${breadthText}</strong><small>${latest.upRatio == null ? "全市场口径" : `红盘占比 ${latest.upRatio}%`}</small></div>
      <div><span>两市成交额</span><strong>${latest.amount ? latest.amount.toLocaleString() + " 亿" : "--"}</strong><small>${esc(latest.volumeTag || "--")} · 成交 ${latest.volume ?? "--"} 亿手</small></div>
      <div><span>沪指涨跌</span><strong>${latest.idxChg == null ? "--" : (latest.idxChg > 0 ? "+" : "") + latest.idxChg + "%"}</strong><small>宏观环境</small></div>
      <div><span>首板晋级率</span><strong>${latest.promo1 == null ? "--" : latest.promo1 + "%"}</strong><small>连板晋级 ${latest.promo2 == null ? "--" : latest.promo2 + "%"}</small></div>
    </div>`;
  const stageList = (data.stages || []).map(s =>
    `<div class="stage-item ${s.name === latest.stage ? "is-active" : ""}"><i style="background:${s.color}"></i><div><strong>${esc(s.name)}</strong><small>${esc(s.range)}</small><p>${esc(s.desc)}</p></div></div>`
  ).join("");
  board.innerHTML = `
    <div class="sentiment-panel">
      <div class="sentiment-hero">
        <div class="sentiment-gauge">${gaugeSVG(latest.temp, color)}</div>
        <div class="sentiment-stage">
          <div class="stage-badge" style="background:${color}1a;color:${color};border-color:${color}55">${esc(latest.stage)}</div>
          <h3>${fmtDate(latest.date)} ${esc(latest.weekday)} · ${latest.temp} 分</h3>
          <p>${esc(latest.stageNote || "")}</p>
          <small>生成于 ${esc(data.fetchedAt)}</small>
        </div>
      </div>
      <div class="sentiment-cards">${cards.map(c =>
        `<div class="sentiment-card"><span>${c.label}</span><strong>${c.value}</strong><small>${c.sub}</small><em>${c.score}</em></div>`
      ).join("")}</div>
      ${macroStrip}
      <div class="sentiment-section"><h3>近 ${data.days.length} 日温度走势</h3>${sentimentTrendSVG(data.days, colors)}</div>
      <div class="sentiment-section"><h3>情绪每日明细 · 近 ${Math.min(10, data.days.length)} 个交易日</h3>${sentimentMatrixHTML(data, colors)}</div>
      <div class="sentiment-section"><h3>七阶段判定标准</h3><div class="stage-list">${stageList}</div></div>
      <p class="analysis-foot-note">${esc(data.rules.formula)}<br>涨停 ${esc(data.rules.zt)}；高度 ${esc(data.rules.height)}；溢价 ${esc(data.rules.premium)}；炸板率 ${esc(data.rules.broken)}；跌停 ${esc(data.rules.downLimit)}。<br>${esc(data.rules.breadth || "")}<br>${esc(data.source)} · 不构成投资建议</p>
    </div>`;
  const panel = board.querySelector(".sentiment-panel");
  if (panel) renderMomentumInto(panel);
}

async function loadSentiment(force) {
  if (state.sentiment && !force) return state.sentiment;
  const response = await fetch("/api/sentiment?days=20", { cache: "no-store" });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.notice || "情绪温度暂不可用");
  state.sentiment = data;
  return data;
}

// ---------- 高标龙头跟踪（带动性 / 板块资金迁移 / 全市场热门票 / 分时叠加） ----------
async function loadLeaders(force) {
  if (state.leaders && !force) return state.leaders;
  const response = await fetch("/api/leader-tracking?days=15", { cache: "no-store" });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.notice || "高标龙头暂不可用");
  state.leaders = data;
  return data;
}

async function loadLeaderIntraday(day, codes) {
  const key = `${day}:${codes.join(",")}`;
  if (state.leaderIntraday[key]) return state.leaderIntraday[key];
  const response = await fetch(`/api/leader-intraday?date=${day}&codes=${codes.join(",")}`, { cache: "no-store" });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.notice || "分时对比暂不可用");
  state.leaderIntraday[key] = data;
  return data;
}

const LEADER_LEVEL_STYLE = { "在位": "lv-on", "新周期": "lv-new", "分歧": "lv-warn", "退位": "lv-off" };
// 语义色：仅用于带动性评分条的"同题材/跨题材"维度，不用于分时线
const DRIVE_COLORS = { anchor: "#d92d20", same: "#f79009", cross: "#0a84ff", out: "#86868b" };
// 分时叠加：每只股票一个独立颜色（按入图顺序分配），便于一眼区分谁在抢谁的资金
const STOCK_PALETTE = ["#d92d20", "#0a84ff", "#f79009", "#6941c6", "#00a6b8", "#d6409f", "#b54708", "#1d6f42"];
function fmtSeal(v) { const s = String(v || "").replace(":", "").padStart(6, "0"); return /^\d{6}$/.test(s) ? s.slice(0, 2) + ":" + s.slice(2, 4) : "--"; }

function leaderSwitchHTML(sw) {
  const out = sw.out.map(f => `<b>${esc(f.name)}</b>(${f.lbc}板·${esc(f.sector)})`).join("、") || "—";
  const into = sw.in.map(f => `<b>${esc(f.name)}</b>(${f.lbc}板·${esc(f.sector)})`).join("、") || "—（高度断层，无新旗）";
  const rel = esc(sw.relation);
  const relClass = rel.includes("同题材") ? "sw-same" : rel.includes("断层") ? "sw-gap" : "sw-cross";
  return `<div class="switch-item">
    <time>${fmtDate(sw.date)} <small>${esc(sw.weekday || "")}</small></time>
    <div class="switch-body">
      <span class="switch-badge ${relClass}">${rel}</span>
      <p><del>${out}</del> 退位（${sw.outMaxLbc}板顶）　→　${into} 接旗（${sw.inMaxLbc}板顶${sw.heightDrop >= 2 ? `，高度降 ${sw.heightDrop} 档` : ""}）</p>
    </div>
  </div>`;
}

function driveGradeClass(score) {
  if (score >= 75) return "dg-strong";
  if (score >= 50) return "dg-mid";
  if (score >= 30) return "dg-weak";
  return "dg-solo";
}

// 带动性评分卡：一个分数 + 四个维度 + 龙头封板时间
function driveCardHTML(drive) {
  if (!drive) return `<div class="drive-card"><p class="empty-lane">当日无龙头带动数据</p></div>`;
  const a = drive.anchor || {};
  const score = drive.score || 0;
  const dims = [
    { k: "跟风广度", v: drive.totalFollow || 0, max: 10, unit: "只", w: Math.min(100, (drive.totalFollow || 0) * 10) },
    { k: "同题材", v: drive.sameTheme || 0, max: 8, unit: "只", w: Math.min(100, (drive.sameTheme || 0) * 12.5) },
    { k: "跨题材", v: drive.crossTheme || 0, max: 8, unit: "只", w: Math.min(100, (drive.crossTheme || 0) * 12.5) },
    { k: "板块扩散", v: drive.sectorSpread || 0, max: 6, unit: "个", w: Math.min(100, (drive.sectorSpread || 0) * 16.7) },
  ];
  const bar = d => `<div class="drive-dim"><span>${d.k}</span><div class="drive-dim-track"><i style="width:${d.w}%;background:${d.k === "跨题材" ? DRIVE_COLORS.cross : d.k === "同题材" ? DRIVE_COLORS.same : "var(--cyan)"}"></i></div><b>${d.v}${d.unit}</b></div>`;
  return `<div class="drive-card">
    <div class="drive-head">
      <div class="drive-score ${driveGradeClass(score)}"><strong>${score}</strong><small>带动评分</small></div>
      <div class="drive-anchor">
        <span>当日龙头 · ${esc(a.tag || (a.lbc + "板"))}</span>
        <b>${esc(a.name || "—")} <em>${a.lbc || 0}板</em></b>
        <small>${esc(a.sector || "")} · 首封 ${esc(drive.anchorSeal || "--")} · 封单 ${a.fund ? (a.fund / 1e8).toFixed(1) + "亿" : "--"}</small>
      </div>
      <div class="drive-grade ${driveGradeClass(score)}">${esc(drive.grade || "")}</div>
    </div>
    <div class="drive-dims">${dims.map(bar).join("")}</div>
    <div class="drive-ladder">梯队承接 · 2板 <b>${drive.ladder ? drive.ladder.l2 : 0}</b> 只 / 3板 <b>${drive.ladder ? drive.ladder.l3 : 0}</b> 只 / 4板+ <b>${drive.ladder ? drive.ladder.l4 : 0}</b> 只</div>
  </div>`;
}

// 带动链时间轴：按封板时间把龙头和跟风排成一条链，直观看到"谁先封、谁跟上"
function driveChainHTML(drive) {
  const chain = (drive && drive.chain) || [];
  const a = (drive && drive.anchor) || {};
  const nodes = [
    { code: a.code, name: a.name, lbc: a.lbc, sector: a.sector, seal: drive.anchorSeal, leadMin: 0, same: true, anchor: true },
    ...chain,
  ];
  if (!nodes.length || !nodes[0].name) return `<p class="empty-lane">当日无带动链</p>`;
  return `<div class="chain-track">${nodes.map((n, i) => {
    const cls = n.anchor ? "chain-anchor" : n.same ? "chain-same" : "chain-cross";
    const lead = n.anchor ? "龙头首封" : (n.leadMin == null ? "跟随" : `+${n.leadMin}分`);
    return `<div class="chain-node ${cls}">
      <div class="chain-dot"></div>
      <div class="chain-time"><b>${esc(n.seal || "--")}</b><small>${lead}</small></div>
      <div class="chain-stock"><b>${esc(n.name)}</b><small>${n.lbc}板 · ${esc(n.sector || "")}</small></div>
      ${i < nodes.length - 1 ? `<div class="chain-link"></div>` : ""}
    </div>`;
  }).join("")}</div>${drive.chainTruncated ? `<p class="chain-more">仅显示前 8 只跟风，完整名单见下方热门票全景</p>` : ""}`;
}

// 板块资金迁移热力图：近 15 日 × 板块，颜色深浅 = 涨停家数，角标 = 最高连板
function sectorFlowHTML(flow) {
  const sectors = (flow && flow.sectors) || [];
  const matrix = (flow && flow.matrix) || [];
  if (!sectors.length || !matrix.length) return `<p class="empty-lane">板块资金数据暂不可用</p>`;
  const heatColor = n => {
    if (!n) return "transparent";
    const a = Math.min(0.88, 0.12 + n * 0.07);
    return `rgba(217,45,32,${a.toFixed(2)})`;
  };
  const head = matrix.map(m => `<th title="${fmtDate(m.date)} ${esc(m.weekday)}"><span>${m.date.slice(4, 6)}/${m.date.slice(6)}</span><small>${esc(m.weekday || "").replace("周", "")}</small></th>`).join("");
  const rows = sectors.map(sec => {
    const cells = matrix.map(m => {
      const c = m.cells && m.cells[sec];
      if (!c) return `<td class="sf-cell"><span class="sf-box sf-zero">·</span></td>`;
      const hi = c.maxLbc >= 3 ? " sf-hi" : "";
      return `<td class="sf-cell" title="${esc(sec)} ${fmtDate(m.date)}：${c.count}家涨停，最高${c.maxLbc}板${c.leaders && c.leaders.length ? "（" + esc(c.leaders.join("、")) + "）" : ""}"><span class="sf-box${hi}" style="background:${heatColor(c.count)}">${c.count}${c.maxLbc >= 3 ? `<i>${c.maxLbc}</i>` : ""}</span></td>`;
    }).join("");
    return `<tr><th class="sf-rowname">${esc(sec)}</th>${cells}</tr>`;
  }).join("");
  // 每日第一主线：每天取涨停家数最多的板块，连成主线切换链
  const mains = matrix.map(m => {
    let top = null;
    Object.entries(m.cells || {}).forEach(([sec, c]) => { if (!top || c.count > top.c) top = { sec, c: c.count, lbc: c.maxLbc }; });
    return top ? { date: m.date, weekday: m.weekday, ...top } : null;
  }).filter(Boolean);
  const mainChain = mains.map((m, i) => {
    const prev = i ? mains[i - 1] : null;
    const changed = prev && prev.sec !== m.sec;
    return `${i ? `<span class="mc-arrow">→</span>` : ""}<span class="mc-item${changed ? " mc-switch" : ""}"><b>${fmtDate(m.date)}</b> ${esc(m.sec)}<small>${m.c}家/${m.lbc}板</small></span>`;
  }).join("");
  return `<div class="sf-wrap">
    <div class="sf-legend"><span><i class="sf-key sf-zero"></i>无</span><span><i class="sf-key sf-low"></i>1-2家</span><span><i class="sf-key sf-mid"></i>4-6家</span><span><i class="sf-key sf-high"></i>8家+（红=资金聚集）</span><span class="sf-hint">角标数字 = 当日最高板</span></div>
    <div class="sf-scroll"><table class="sf-table"><thead><tr><th class="sf-rowname">板块 / 日期</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
    <div class="sf-main"><b>每日主线迁移</b><div class="mc-track">${mainChain}</div></div>
  </div>`;
}

// 全市场热门票全景：不限板块，连板股 + 强势首板，标注首封时间/封单/题材
function hotStocksHTML(hot) {
  const list = (hot || []).slice(0, 16);
  if (!list.length) return `<p class="empty-lane">当日无热门票</p>`;
  return `<div class="hot-scroll"><table class="hot-table">
    <thead><tr><th>股票</th><th>板块</th><th>高度</th><th>首封</th><th>封单</th><th>炸板</th><th>涨跌</th><th>题材</th></tr></thead>
    <tbody>${list.map(s => `<tr>
      <td class="ld-name"><b>${esc(s.name)}</b><small>${esc(s.code)}</small></td>
      <td>${esc(s.sector || "")}</td>
      <td class="ld-lbc">${s.lbc}板</td>
      <td class="hot-seal">${esc(fmtSeal(s.firstSeal))}</td>
      <td class="num">${s.fund ? (s.fund / 1e8).toFixed(2) + "亿" : "--"}</td>
      <td class="num">${s.zbc || 0}</td>
      <td class="num ${s.pct > 0 ? "up" : s.pct < 0 ? "down" : ""}">${s.pct > 0 ? "+" : ""}${(s.pct || 0).toFixed(2)}%</td>
      <td class="hot-theme">${esc(s.theme || s.tag || "")}</td>
    </tr>`).join("")}</tbody>
  </table></div>`;
}

function leaderPicksFor(data, sel, roles) {
  const entry = (data.daily || []).find(d => d.date === sel) || {};
  const drive = entry.drive || {};
  const picks = [];
  // 每只股票按入图顺序取独立颜色；dash 仅表达"被切换"语义，不再决定颜色
  const push = (code, name, role, key, extra) => {
    if (!code || picks.some(p => p.code === code) || picks.length >= 6) return;
    const idx = picks.length;
    picks.push({
      code, name, role, key,
      color: STOCK_PALETTE[idx % STOCK_PALETTE.length],
      dash: key === "out",
      ...(extra || {}),
    });
  };
  (roles.flags || []).slice(0, 1).forEach(f => push(f.code, f.name, "龙头", "anchor", { board: f.sector }));
  (roles.out || []).slice(0, 1).forEach(f => push(f.code, f.name, "被切换", "out", { board: f.sector }));
  (drive.chain || []).forEach(c => push(c.code, c.name, c.same ? "同题材跟风" : "跨题材跟风", c.same ? "same" : "cross", { seal: c.seal, leadMin: c.leadMin, board: c.board || c.sector }));
  // 如果带动链不足，用热门票里的跨板块高标补足，保证"全市场、跨板块"
  (entry.hotStocks || []).forEach(s => {
    if (picks.length >= 6) return;
    push(s.code, s.name, "板块高标", "cross", { seal: s.firstSeal, board: s.sector });
  });
  return picks;
}

function leaderIntradaySVG(seriesMap, picks) {
  const W = 720, H = 300, padL = 46, padR = 14, padT = 14, padB = 26;
  const pw = W - padL - padR, ph = H - padT - padB;
  let maxAbs = 4;
  Object.values(seriesMap).forEach(pts => pts.forEach(p => { maxAbs = Math.max(maxAbs, Math.abs(p[1])); }));
  const step = maxAbs <= 6 ? 2 : maxAbs <= 12 ? 4 : maxAbs <= 20 ? 5 : 10;
  const top = Math.ceil(maxAbs / step) * step;
  const x = slot => padL + slot * pw / 239;
  const y = v => padT + (top - v) / (top * 2) * ph;
  const grid = [];
  for (let v = -top; v <= top; v += step) {
    const zero = v === 0;
    grid.push(`<line x1="${padL}" y1="${y(v).toFixed(1)}" x2="${W - padR}" y2="${y(v).toFixed(1)}" stroke="${zero ? "#98989d" : "rgba(0,0,0,.08)"}" stroke-width="${zero ? 1.2 : 1}"${zero ? "" : ' stroke-dasharray="3 3"'}/><text x="${padL - 6}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="${zero ? "#3a3a3c" : "#98989d"}">${v > 0 ? "+" : ""}${v}%</text>`);
  }
  const xt = [[0, "09:30"], [60, "10:30"], [120, "11:30/13:00"], [180, "14:00"], [239, "15:00"]];
  const xlines = xt.map(([s, t]) => `<text x="${x(s).toFixed(1)}" y="${H - 8}" text-anchor="${s === 0 ? "start" : s === 239 ? "end" : "middle"}" font-size="9" fill="#98989d">${t}</text><line x1="${x(s).toFixed(1)}" y1="${padT}" x2="${x(s).toFixed(1)}" y2="${padT + ph}" stroke="rgba(0,0,0,.05)"/>`);
  const drawn = picks.filter(p => seriesMap[p.code] && seriesMap[p.code].length);
  // 末端标签按末值错开，避免多只票重叠看不清
  const endLabels = drawn.map((p, i) => {
    const last = seriesMap[p.code][seriesMap[p.code].length - 1];
    const ly = Math.max(padT + 8, Math.min(padT + ph - 4, y(last[1]) + 3 - (i % 2) * 7));
    return `<text x="${W - padR - 2}" y="${ly.toFixed(1)}" text-anchor="end" font-size="9" font-weight="600" fill="${p.color}">${esc(p.name)}</text>`;
  }).join("");
  const lines = drawn.map(p => {
    const pts = seriesMap[p.code].map(pt => `${x(pt[0]).toFixed(1)},${y(pt[1]).toFixed(1)}`).join(" ");
    return `<polyline points="${pts}" fill="none" stroke="${p.color}" stroke-width="${p.dash ? 1.8 : 2.1}" ${p.dash ? 'stroke-dasharray="5 3"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="多股分时叠加">
    <rect x="${padL}" y="${padT}" width="${pw}" height="${ph}" fill="rgba(0,0,0,.015)"/>
    ${grid.join("")}${xlines.join("")}${lines}${endLabels}
  </svg>`;
}

function renderLeaders() {
  const board = $("#board");
  $("#board-title").textContent = "高标龙头跟踪 · 带动性 / 资金迁移";
  $("#board-eyebrow").textContent = "LEADER TRACKING · 带动链 / 板块迁移 / 全市场热门票";
  if (!state.leaders) board.innerHTML = `<p class="empty-lane board-loading">正在盘点近 15 日旗手、梯队与带动性……</p>`;
  loadLeaders().then(async data => {
    if (state.view !== "leaders") return;
    const latest = data.latest;
    const days = (data.daily || []).slice().reverse();
    const sel = state.leadersDay && days.some(d => d.date === state.leadersDay) ? state.leadersDay : latest.date;
    state.leadersDay = sel;
    const entry = (data.daily || []).find(d => d.date === sel) || {};
    const drive = entry.drive || null;
    const sw = (data.switches || []).find(s => s.date === sel) || null;
    const flags = (entry.flags || []).map(f => ({ ...f, role: sw ? "新旗" : "旗手" }));
    const out = sw ? (sw.out || []).map(f => ({ ...f, role: "被切换" })) : [];
    const roles = { flags, out };
    // 分时叠加：龙头 + 被切换 + 同题材/跨题材跟风（全市场，最多 6 只）
    const picks = leaderPicksFor(data, sel, roles);
    const dayChips = days.map(d => `<button class="day-chip ${d.date === sel ? "is-active" : ""}" data-day="${d.date}">${fmtDate(d.date)}<small>${esc(d.weekday || "")}</small></button>`).join("");
    const legend = picks.map(p => `<span class="legend-chip"><i style="${p.dash ? `background:transparent;border:1.8px dashed ${p.color}` : `background:${p.color}`}"></i><b style="color:${p.color}">${esc(p.name)}</b><em>${esc(p.role)}${p.board ? ` · ${esc(p.board)}` : ""}</em></span>`).join("");
    board.innerHTML = `
      <div class="leader-panel">
        <div class="leader-hero">
          <div class="hero-cell"><span>当前空间高度</span><strong>${latest.maxLbc} 板</strong><small>${fmtDate(latest.date)} ${esc(latest.weekday || "")} · 涨停 ${latest.total} 家</small></div>
          <div class="hero-cell hero-flags"><span>现任旗手${latest.live ? "（今日实时）" : ""}</span><div class="flag-chips">${(latest.flags || []).map(f => `<span class="flag-chip"><b>${esc(f.name)}</b><em>${f.lbc}板</em><small>${esc(f.sector)}</small></span>`).join("") || `<span class="flag-chip is-empty">暂无旗手</span>`}</div></div>
          <div class="hero-cell"><span>梯队 2板 / 3板 / 4板+</span><strong class="hero-ladder">${latest.ladder.l2} / ${latest.ladder.l3} / ${latest.ladder.l4}</strong><small>断层青黄不接 · 齐整则健康</small></div>
        </div>
        <div class="leader-section"><div class="day-chip-row">${dayChips}</div></div>
        <div class="leader-section"><h3>${fmtDate(sel)} ${esc((data.daily.find(d => d.date === sel) || {}).weekday || "")} · 龙头带动性</h3>${driveCardHTML(drive)}</div>
        <div class="leader-section"><h3>带动链 · 从龙头首封到跟风跟进（封板时间轴）</h3>${driveChainHTML(drive)}</div>
        <div class="leader-section"><h3>板块资金迁移 · 近 ${data.days} 日（红=资金聚集，看主线切换）</h3>${sectorFlowHTML(data.sectorFlow)}</div>
        <div class="leader-section"><h3>当日全市场热门票 · 连板梯队 + 强势首板（不限板块）</h3>${hotStocksHTML(entry.hotStocks)}</div>
        <div class="leader-section"><h3>${fmtDate(sel)} · 多股分时叠加（谁先拉、谁抢筹、谁跟风）</h3>
          <div class="legend-row">${legend}</div>
          <div id="leader-chart" class="leader-chart"><p class="empty-lane board-loading">正在拉取 5 分钟线……</p></div>
          <div id="leader-chart-note" class="chart-note"></div>
        </div>
        <div class="leader-section"><h3>旗手切换链（近 ${data.days} 日，最新在前）</h3>${(data.switches || []).slice().reverse().map(leaderSwitchHTML).join("") || `<p class="empty-lane">窗口内无旗手交接</p>`}</div>
        <div class="leader-section"><h3>逐日盘点 · 高度 / 龙头 / 带动评分 / 主线板块</h3>
          <div class="leader-table-wrap"><table class="leader-table">
            <thead><tr><th>日期</th><th>涨停</th><th>高度</th><th>龙头</th><th>带动</th><th>2/3/4+板</th><th>主线板块</th><th>交接</th></tr></thead>
            <tbody>${(data.daily || []).slice().reverse().map(d => {
              const swEv = (data.switches || []).find(s => s.date === d.date);
              const a = (d.drive && d.drive.anchor) || (d.flags || [])[0] || {};
              const dr = d.drive || {};
              const sf = data.sectorFlow || {};
              const mc = (sf.matrix || []).find(m => m.date === d.date);
              let topSec = "—";
              if (mc && mc.cells) {
                let best = null;
                Object.entries(mc.cells).forEach(([sec, c]) => { if (!best || c.count > best.c) best = { sec, c: c.count }; });
                if (best) topSec = `${esc(best.sec)} ${best.c}家`;
              }
              return `<tr><td>${fmtDate(d.date)} <small>${esc(d.weekday || "")}</small></td><td class="num">${d.total}</td><td class="num ld-h">${d.maxLbc}</td><td class="ld-flags">${esc(a.name || "—")}${a.lbc ? a.lbc + "板" : ""}</td><td class="num"><span class="drive-mini ${driveGradeClass(dr.score || 0)}">${dr.score || 0}</span></td><td class="num">${d.ladder.l2} / ${d.ladder.l3} / ${d.ladder.l4}</td><td class="ld-flags">${topSec}</td><td class="ld-event">${swEv ? `<span class="switch-badge ${swEv.relation.includes("同题材") ? "sw-same" : swEv.relation.includes("断层") ? "sw-gap" : "sw-cross"}">${esc(swEv.relation)}</span>` : ""}</td></tr>`;
            }).join("")}</tbody>
          </table></div>
        </div>
        <p class="analysis-foot-note">${esc(data.notice)}<br>${esc(data.source)}；分时为 5 分钟线收盘价对昨收累计涨跌幅（腾讯 m5，覆盖约近 14 个交易日）· 不构成投资建议</p>
      </div>`;
    $$("#board .day-chip").forEach(b => b.addEventListener("click", () => { state.leadersDay = b.dataset.day; state.leaderIntraday = {}; renderLeaders(); }));
    if (!picks.length) {
      $("#leader-chart").innerHTML = `<p class="empty-lane">当日无可叠加角色</p>`;
      return;
    }
    try {
      const intraday = await loadLeaderIntraday(sel, picks.map(p => p.code));
      if (state.view !== "leaders" || state.leadersDay !== sel) return;
      const seriesMap = intraday.series || {};
      $("#leader-chart").innerHTML = leaderIntradaySVG(seriesMap, picks);
      const coverNote = [];
      picks.forEach(p => { if (!seriesMap[p.code]) coverNote.push(`${esc(p.name)} 无分时数据`); });
      const earliest = (intraday.coverage || [])[0];
      if (earliest && earliest > sel) coverNote.push(`${fmtDate(sel)} 早于 5 分钟线覆盖范围（最早 ${fmtDate(earliest)}）`);
      $("#leader-chart-note").innerHTML = coverNote.length ? `<p class="empty-lane">${coverNote.join("；")}</p>` : "";
    } catch (error) {
      $("#leader-chart").innerHTML = `<p class="empty-lane board-loading">${esc(error.message)}</p>`;
    }
  }).catch(error => {
    if (state.view === "leaders") board.innerHTML = `<p class="empty-lane board-loading">${esc(error.message)}<br>点击「刷新行情」重试。</p>`;
  });
}

// ---------- 控件 ----------
$$(".view-tab").forEach(b => b.addEventListener("click", () => {
  state.view = b.dataset.view;
  $$(".view-tab").forEach(x => x.classList.toggle("is-active", x === b));
  closeDrawer();
  document.body.classList.toggle("view-sentiment", state.view === "sentiment");
  history.replaceState(null, "", state.view === "limit" ? location.pathname + location.search : `#${state.view}`);
  if (state.view === "sentiment") renderSentiment();
  else if (state.view === "leaders") renderLeaders();
  else renderBoard();
}));
$("#count-filter").addEventListener("change", e => { state.minFive = e.target.checked; renderBoard(); });
$("#strict-filter").addEventListener("change", e => { state.strict = e.target.checked; renderBoard(); showToast(state.strict ? `严格筛选已开启 · 命中 ${[...Object.entries(cumulativeCounts())].filter(([, v]) => v >= 10).length} 个板块` : "严格筛选已关闭"); });
$("#heat-filter").addEventListener("change", e => { state.showBreak = e.target.checked; if (state.selected) openDrawer(state.selected.dayIndex, state.selected.sectorName); showToast(state.showBreak ? "板块详情将显示真实炸板记录" : "人气炸板已隐藏"); });
$("#sort-button").addEventListener("click", e => { state.sort = state.sort === "count" ? "ladder" : "count"; e.currentTarget.textContent = state.sort === "count" ? "家数优先" : "高度优先"; renderBoard(); });
$("#refresh-button").addEventListener("click", async () => {
  if (state.view === "leaders") {
    try { await loadLeaders(true); state.leaderIntraday = {}; renderLeaders(); showToast("高标龙头已刷新"); } catch (e2) { showToast(e2.message); }
    return;
  }
  if (state.view === "sentiment") {
    try {
      await loadSentiment(true);
      renderSentiment();
      loadSectorMomentum(true).then(() => { if (state.view === "sentiment") renderSentiment(); });
      showToast("情绪温度已刷新");
    } catch (e2) { showToast(e2.message); }
    return;
  }
  try { await loadDataset(state.endDate, { silent: true }); showToast("涨停池已刷新"); } catch (e2) { showToast(e2.message); } loadMarket(true);
});
$("#history-prev").addEventListener("click", () => {
  const first = state.dataset.days[0].date;
  const d = new Date(`${first.slice(0, 4)}-${first.slice(4, 6)}-${first.slice(6, 8)}T12:00:00`);
  d.setDate(d.getDate() - 1);
  const end = d.toISOString().slice(0, 10).replace(/-/g, "");
  loadDataset(end).then(() => { $("#history-today").disabled = false; }).catch(e2 => showToast(e2.message));
});
$("#history-today").addEventListener("click", () => { loadDataset(null).then(() => { $("#history-today").disabled = true; }).catch(e2 => showToast(e2.message)); });
$("#history-date").addEventListener("change", e => {
  if (!e.target.value) return;
  loadDataset(e.target.value.replace(/-/g, "")).then(() => { $("#history-today").disabled = false; }).catch(e2 => showToast(e2.message));
});
$("#premium-days").addEventListener("change", e => { state.premiumDays = Number(e.target.value); showToast(`溢价周期已切换为 ${state.premiumDays} 日`); });
$("#drawer-close").addEventListener("click", closeDrawer);
$("#drawer-rename").addEventListener("click", renameSector);
$("#drawer-backdrop").addEventListener("click", closeDrawer);
document.addEventListener("keydown", e => { if (e.key === "Escape") closeDrawer(); });
$("#analysis-close").addEventListener("click", () => $("#analysis-dialog").close());
$("#analysis-done").addEventListener("click", () => $("#analysis-dialog").close());
$("#stock-chart-close").addEventListener("click", () => $("#stock-dialog").close());
$("#method-button").addEventListener("click", () => $("#method-dialog").showModal());
$("#model-card-button").addEventListener("click", () => $("#method-dialog").showModal());
$("#sort-button").textContent = "家数优先";

// ---------- 启动 ----------
(async function boot() {
  try {
    await loadDataset(null);
  } catch (error) {
    $("#board").innerHTML = `<p class="empty-lane board-loading">${esc(error.message)}<br>点击「刷新行情」重试；不会用演示数据冒充真实涨停。</p>`;
  }
  loadMarket();
  setInterval(loadMarket, 15000);
  // 支持 #leaders / #sentiment / #sector:板块名 直达（#sector 并入市场情绪页，可分享）
  const target = location.hash.replace("#", "");
  const [viewName, viewArg] = target.split(":");
  const aliased = viewName === "sector" ? "sentiment" : viewName;
  if (["sentiment", "leaders"].includes(aliased)) {
    const tab = document.querySelector(`[data-view="${aliased}"]`);
    if (tab) tab.click();
    if (viewName === "sector" && viewArg) openSectorDetail(decodeURIComponent(viewArg));
  }
})();
