import{beySignature}from'./bey-effects.ts';
import{supportState,supportSummary,shouldSupport,SUPPORT_LIMIT,SUPPORT_LABEL}from'./support.ts';
import{CATALOG_CHECKED_AT,catalogRevision,battleRevision}from'./catalog-revisions.ts';
import{backupSummary}from'./backup-preview.ts';
import{LaunchCountdown}from'./launch-countdown.ts';
import{replayAt,replayMoments}from'./replay-navigation.ts';
import {DeviceCheck,DiagnosticDraft,DEVICE_CASES,GAME_VERSION,type DeviceReport} from "./diagnostics.ts";
import {bindPlayerTouch} from "./player-touch.ts";
import {combatProfile,TRAIT_NOTE} from "./combat-profiles.ts";
import "./style.css";
import { modelSpec } from "./bey-model.ts";
import {
  BEYS,
  NEW_BEY_IDS,
  CHINESE_NAMES,
  TYPE,
  SPIN,
  STAT_LABEL,
  bits,
  ratchets,
  getBey,
  filterBeys,
  type Bey,
  type Stats,
} from "./catalog.ts";
import { Arena } from "./arena.ts";
import { capturePoses, type TopPose } from "./motion.ts";
import { Sound } from "./audio.ts";
import {AUDIO_STATUS} from './audio-state.ts';
import {roundInsight} from './round-insight.ts';
import { musicFor } from "./music-state.ts";
import { FINISH_COLORS, scorePreview } from "./finish.ts";
import { HighlightRecorder, HIGHLIGHT_RATE, highlightPrompt, type HighlightReplay } from "./highlight.ts";
import {
  createBattle,
  stepBattle,
  shout,
  DT,
  FINISH,
  COMBAT_STYLE,
  type Battle,
  type Launch,
} from "./physics.ts";
import {
  createMatch,
  applyRound,
  roundSeed,
  selectCpu,
  randomTeam,
  cpuLaunch,
  scoreMatch,
  DIFFICULTY,
  type Match,
  type Difficulty,
  type Mode,
  type Round,
} from "./match.ts";
import {
  freshProfile,
  loadProfile,
  saveProfile,
  recordMatch,
  parseBackup,
  exportProfile,
  playerHabit,
  type Profile,
} from "./storage.ts";

const app = document.querySelector<HTMLDivElement>("#app")!;
const sound = new Sound();
const deviceLog=new DeviceCheck();
const deviceDraft=new DiagnosticDraft();
let savedDeviceDraft=deviceDraft.load(),deviceDraftFailed=false,deviceDraftAt=0;
let deviceSampleAt=0;
let audioUiAt=0;
let pausedFinishAnimations: Animation[] = [];
let arena: Arena | null = null;
try {
  arena = new Arena();
} catch (e) {
  console.error(e);
}
type Screen =
  | "home"
  | "catalog"
  | "team"
  | "privacy"
  | "reveal"
  | "launch"
  | "countdown"
  | "battle"
  | "round"
  | "results"
  | "stats"
  | "replay";
let screen: Screen = "home",
  mode: Mode = "cpu",
  difficulty: Difficulty = "normal";
let profile: Profile = freshProfile(),
  persisted = true;
let teamPlayer = 0,
  teams: Bey[][] = [[], []],
  match: Match | null = null,
  battle: Battle | null = null;
let inputs: Launch[] = [
    { power: 0.9, lane: 1, angle: 10 },
    { power: 0.9, lane: 1, angle: 10 },
  ],
  locked = [false, false];
let filter = { query: "", line: "all", type: "all", sort: "code" };
let paused = false,
  pauseStarted = 0,
  speed = 1,
  accumulator = 0,
  lastFrame = 0,
  now = 0,
  finishStart = 0,
  dashMessageUntil = 0,
  processed = false;
let launchCountdown=new LaunchCountdown();
let detailId: string | null = null,
  modalReturnBeys: Bey[] = [];
let previousPoses: TopPose[] = [];
let lastHudTime = 0;
const highlightRecorder=new HighlightRecorder();
let highlight:HighlightReplay|null=null,highlightShown=false,highlightFinishing=false,highlightFinishSound=false;
let highlightMotionDt=0;
let replay: Round | null = null,
  replayMatch: Match | null = null,
  historyId: string | null = null,
  statsMode: Mode = "cpu";
let practiceId:string|null=null;
let replayHudAt=0;
let pendingImport:Profile|null=null,importRead=0,importSaving=false;
let replayIndex:ReturnType<typeof replayMoments>|null=null,replayScrubbing=false,replayComplete=false;
let toastTimer: ReturnType<typeof setTimeout>;
sound.onInterruption=()=>{if(["launch","countdown","battle","replay"].includes(screen))setPaused(true);};
const clearPlayerTouch=bindPlayerTouch(app,()=>match?.mode==="local"&&!paused&&(screen==="launch"||screen==="battle"),setLaunchAngle);
const safe = (v: unknown) =>
  String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const byId = (id: string) => document.getElementById(id);
const pct = (w: number, n: number) => (n ? Math.round((w / n) * 100) : 0);
const date = (s: string) =>
  new Date(s).toLocaleDateString("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "2-digit",
    day: "2-digit",
  });
function toast(message: string) {
  const el = byId("toast")!;
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3600);
}
const btn = (label: string, action: string, cls = "", extra = "") =>
  `<button class="${cls}" data-action="${action}" ${extra}>${label}</button>`;
const tag = (b: Bey) =>
  `<span class="type-tag" style="--type:${b.color}">${TYPE[b.type].icon} ${TYPE[b.type].label}</span>`;
const spinBadge=(b:Bey)=>`<span class="spin-badge" data-spin="${b.spin}" title="${safe(SPIN[b.spin].description+(b.spinNote?"；"+b.spinNote:""))}"><i aria-hidden="true">${SPIN[b.spin].arrow}</i> ${SPIN[b.spin].label}${b.spinNote?' <small>推定</small>':''}</span>`;
const beyName = (b: Bey) =>
  `<span class="bey-name">${safe(b.zhName)}<small>${safe(b.name)}${battleRevision(b.id)?.combo===null?' · 遊戲搭配 4-60T':''}</small></span>`;
function art(b: Bey, size = 100) {
  const image = modelSpec(b).photo;
  const [x, y, w, h] = image.imageBounds;
  const scale = 1 / Math.max(w * image.width, h * image.height);
  const width = image.width * scale * 100,
    height = image.height * scale * 100;
  const left = 50 - (x + w / 2) * width,
    top = 50 - (y + h / 2) * height;
  return `<span class="bey-art product-photo ${image.transparent ? "" : "photo-white"}" style="--art-size:${size}px"><img src="${image.src}" alt="${safe(b.zhName)} / ${safe(image.label)}" loading="lazy" decoding="async" style="width:${width}%;height:${height}%;left:${left}%;top:${top}%"/></span>`;
}
function radar(b: Bey) {
  const keys = Object.keys(STAT_LABEL) as (keyof Stats)[];
  const point = (i: number, r: number) =>
    `${110 + Math.sin((i * Math.PI) / 3) * r},${108 - Math.cos((i * Math.PI) / 3) * r}`;
  return `<svg viewBox="0 0 220 220" class="radar" role="img" aria-label="${keys.map((k) => STAT_LABEL[k] + b.stats[k]).join("，")}">${[22, 44, 66].map((r) => `<polygon points="${keys.map((_, i) => point(i, r)).join(" ")}" fill="none" stroke="#334354"/>`).join("")}${keys.map((k, i) => `<line x1="110" y1="108" x2="${point(i, 66).split(",")[0]}" y2="${point(i, 66).split(",")[1]}" stroke="#334354"/><text x="${point(i, 88).split(",")[0]}" y="${Number(point(i, 88).split(",")[1]) + 4}" text-anchor="middle" fill="#bac5d0" font-size="11">${STAT_LABEL[k]}</text>`).join("")}<polygon points="${keys.map((k, i) => point(i, (b.stats[k] / 100) * 66)).join(" ")}" fill="${b.color}" fill-opacity=".22" stroke="${b.color}" stroke-width="2"/></svg>`;
}
function shell(content: string) {
  pendingImport=null;importRead++;
  clearPlayerTouch();
  app.dataset.practice=String(!!practiceId);
  app.dataset.screen = screen;
  app.classList.toggle(
    "arena-view",
    ["launch", "countdown", "battle", "replay"].includes(screen),
  );
  const active =
    screen === "catalog"
      ? "catalog"
      : screen === "stats"
        ? "stats"
        : screen === "home"
          ? "home"
          : "play";
  app.innerHTML = `<aside class="sidebar"><a class="brand" href="#" data-action="home" aria-label="極限陀螺競技場主選單"><span class="brand-symbol">X</span><span>SPINFORGE<span class="brand-sub">EXTREME ARENA</span></span></a><span class="nav-label">PLAY YOUR EDGE</span><nav aria-label="主導覽">${[
    ["home", "⌂", "作戰基地"],
    ["play", "⚔", "開始對戰"],
    ["catalog", "◎", "陀螺圖鑑"],
    ["stats", "▤", "戰績中心"],
  ]
    .map(([id, icon, label]) =>
      btn(
        `<span class="nav-icon">${icon}</span><span>${label}</span>${id === "catalog" ? `<small>${BEYS.length}</small>` : ""}`,
        id,
        `nav-item ${active === id ? "active" : ""}`,
      ),
    )
    .join(
      "",
    )}</nav><div class="sidebar-bottom"><div class="connection"><i></i> 本機紀錄 · ${persisted ? "自動保存" : "暫存模式"}</div><p>實物參考・粉絲遊戲<br>版本 ${GAME_VERSION}</p>${btn("遊戲規則 ↗", "help", "text-button")}</div></aside><div class="workspace"><header class="topbar"><div class="breadcrumb">競技場 <span>/</span> <strong>${({ home: "作戰基地", catalog: "陀螺圖鑑", team: "隊伍編成", privacy: "交接玩家", reveal: "出場順序", launch: "準備發射", countdown: "準備發射", battle: "即時對戰", round: "對決結果", results: "賽後結算", stats: "戰績中心", replay: "對戰重播" } as Record<Screen, string>)[screen]}</strong></div><div class="top-actions"><span class="local-badge">LOCAL ARENA</span><details class="music-controls"><summary data-action="music-unlock" aria-label="配樂設定">♫ 配樂</summary><div><label for="music-volume">配樂音量 <output id="music-volume-label">${Math.round(sound.volume * 100)}%</output></label><input id="music-volume" type="range" min="0" max="100" step="5" value="${Math.round(sound.volume * 100)}" aria-label="背景音樂音量"><small>原創配樂・隨對戰切換<br>音量調至 0 可只保留音效</small>${btn("恢復音訊", "audio-recover", "secondary")}<small id="audio-status-text"></small>${btn("裝置檢查", "device-check", "text-button")}</div></details>${btn(sound.muted ? "音效 關" : "音效 開", "sound", "icon-button", 'aria-label="切換音效"')}${btn("?", "help", "help-button", 'aria-label="遊戲規則"')}<span class="avatar">P1</span></div></header><div id="audio-notice" class="audio-notice" hidden><span role="status" aria-live="polite" aria-atomic="true" id="audio-notice-text"></span>${btn("重試音訊","audio-recover","secondary")}</div><main id="main">${content}</main><footer class="footer"><span>SPINFORGE X <b>·</b> 挑戰你的極限</span><span>3 ON 3 <b>／</b> FIRST TO 4 POINTS</span></footer></div><div id="modal-root"></div>`;
  window.scrollTo(0, 0);
  attachStage();
  updateAudioStatus();
}
function updateAudioStatus(){
  const state=sound.status,info=AUDIO_STATUS[state],notice=byId("audio-notice");
  if(!notice)return;
  const text=info.label+" · "+info.hint;
  if(notice.dataset.state!==state){
    notice.dataset.state=state;
    notice.hidden=["ready","muted","unavailable"].includes(state)||(state==="waiting"&&!sound.ctx);
    byId("audio-notice-text")!.textContent=notice.hidden?"":text;
    byId("audio-status-text")!.textContent=text;
  }
  app.querySelectorAll<HTMLButtonElement>('[data-action="audio-recover"]').forEach(button=>{
    const disabled=["interrupted","recovering","unavailable","closed"].includes(state);
    if(button.disabled!==disabled)button.disabled=disabled;
  });
}
function attachStage() {
  const host = byId("stage");
  if (host) {
    if (arena) arena.attach(host, screen === "home" ? "home" : "battle");
    else
      host.innerHTML =
        '<div class="webgl-error">此裝置未能啟用 WebGL 2。請以最新版 Chrome／Edge 開啟，並啟用硬體加速。</div>';
  }
}
function title(eyebrow: string, h: string, description: string, side = "") {
  return `<div class="page-title"><div><div class="eyebrow">${eyebrow}</div><h1>${h}</h1><p>${description}</p></div>${side}</div>`;
}
function home() {
  practiceId=null;replayIndex=null;
  clearHighlight();
  sound.stopEffects();
  screen = "home";
  battle = null;
  replay = null;
  paused = false;
  arena?.setBeys([BEYS[0], BEYS[11]]);
  const c = profile.modes.cpu[0];
  shell(
    `${title("YOUR NEXT BATTLE STARTS HERE", "準備好，突破極限。", "選好你的三顆搭檔，讓每一次碰撞都決定勝負。", `<span class="season"><i></i> ARENA / 01</span>`)}<div class="home-layout"><section class="hero-arena"><div class="arena-corner"><span class="live-dot"></span> LIVE SIMULATION <span>3D 競技場</span></div><div class="arena-copy"><span class="eyebrow">LET IT RIP.</span><h2>一擊，<br>扭轉戰局<span>。</span></h2><p>金屬碰撞、齒軌衝刺。<br>你的隊伍，你的致勝一瞬。</p></div><div id="stage" class="home-stage"></div><div class="hero-bottom"><span><i></i> REAL-TIME PHYSICS</span><span>拖曳競技場旋轉視角 ↔</span></div><div class="arena-watermark">X</div></section><section class="setup panel"><div class="section-index">01 <span>／ 選擇你的挑戰</span></div><h2>進入競技場</h2><p class="muted">三顆陀螺。四分定勝負。</p><div class="mode-options">${btn('<span class="mode-icon">↗</span><span><strong>單人挑戰</strong><small>1P vs CPU</small></span><span class="radio"></span>', "mode", "mode-card " + (mode === "cpu" ? "selected" : ""), 'data-value="cpu"')}${btn('<span class="mode-icon">⚔</span><span><strong>同機對戰</strong><small>1P vs 2P</small></span><span class="radio"></span>', "mode", "mode-card " + (mode === "local" ? "selected" : ""), 'data-value="local"')}</div><label class="field-label" for="difficulty">電腦難度</label><div class="difficulty-options">${Object.entries(
      DIFFICULTY,
    )
      .map(([key, label]) =>
        btn(
          label,
          "difficulty",
          difficulty === key ? "selected" : "",
          `data-value="${key}" ${mode === "local" ? "disabled" : ""}`,
        ),
      )
      .join(
        "",
      )}</div><div class="difficulty-note">${mode === "local" ? "輪流選隊，再同時發射。" : difficulty === "hard" ? "精準發射，依你的過往出場習慣反制。" : difficulty === "normal" ? "三種類型互補，適合熟悉對戰節奏。" : "輕鬆上手，從第一次完美發射開始。"}</div>${btn("組建隊伍 <span>→</span>", "play", "primary start-button", !arena ? "disabled" : "")}${btn("⚄ 隨機雙方・立即對戰", "quick-battle", "secondary quick-battle-button", !arena ? "disabled" : "")}${btn("發射練習與教學","practice","secondary practice-entry",!arena?"disabled":"")}<div class="controls-note"><span>⌨ 滑鼠 / 鍵盤</span><span>◉ 支援觸控</span></div></section></div><section class="home-bottom"><div class="quick-stats"><div><small>你的對戰場次</small><strong>${String(c.played).padStart(2, "0")}<span>場</span></strong></div><div><small>單人勝率</small><strong>${pct(c.wins, c.played)}<span>%</span></strong></div><div><small>最長連勝</small><strong>${String(c.bestStreak).padStart(2, "0")}<span>WIN</span></strong></div></div><button class="catalog-callout" data-action="catalog"><div class="mini-beys">${art(BEYS[0], 65)}${art(BEYS[2], 65)}${art(BEYS[1], 65)}</div><div><span class="eyebrow">FIND YOUR PARTNER</span><h3>${BEYS.length} 顆陀螺，無限種戰術。</h3><p>探索 BX / UX / CX 全系列圖鑑</p></div><span class="round-arrow">↗</span></button></section><div class="rule-strip"><span><b>01</b> 選三顆</span><i>→</i><span><b>02</b> 排出場順序</span><i>→</i><span><b>03</b> 蓄力發射</span><i>→</i><span><b>04</b> 先得 4 分獲勝</span><small>獨立物理模擬 · 實物參考與合成音效</small></div>`,
  );
}
function filters() {
  return `<div class="filter-bar"><label class="search-box"><span>⌕</span><input id="search" type="search" placeholder="搜尋名稱、型號或零件…" value="${safe(filter.query)}" aria-label="搜尋陀螺"/></label><div class="line-tabs">${["all", "new", "BX", "UX", "CX"].map((l) => btn(l === "all" ? "全部" : l === "new" ? `新增 ${NEW_BEY_IDS.size}` : l, "line", filter.line === l ? "selected" : "", `data-value="${l}"`)).join("")}</div><select id="type-filter" aria-label="類型篩選"><option value="all">所有類型</option>${Object.entries(
    TYPE,
  )
    .map(
      ([t, v]) =>
        `<option value="${t}" ${filter.type === t ? "selected" : ""}>${v.icon} ${v.label}</option>`,
    )
    .join(
      "",
    )}</select><select id="sort" aria-label="排序"><option value="code">型號排序</option><option value="atk" ${filter.sort === "atk" ? "selected" : ""}>攻擊優先</option><option value="sta" ${filter.sort === "sta" ? "selected" : ""}>持久優先</option></select></div>`;
}
function cards() {
  const beys = filterBeys(filter.query, filter.line, filter.type, filter.sort);
  return `<div class="results-count">${beys.length} 顆陀螺 <span>性能數值為遊戲平衡設定</span></div><div class="bey-grid">${beys
    .map((b) => {
      const index = teams[teamPlayer].findIndex((v) => v.id === b.id),
        selected = screen === "team" && index >= 0;
      return `<article class="bey-card ${selected ? "chosen" : ""}" style="--type:${b.color}"><div class="card-meta"><span>${b.code} <em>${b.line}</em>${NEW_BEY_IDS.has(b.id) ? ' <b class="new-bey-label">NEW</b>' : ""}</span>${tag(b)}</div><button class="art-button" data-action="detail" data-id="${b.id}" aria-label="查看 ${safe(b.zhName)}（${b.name}）資訊">${art(b, 130)}<span class="art-detail">查看卡牌 ↗</span></button><div class="card-content"><h2>${beyName(b)}</h2>${screen === "catalog" && catalogRevision(b.id) ? '<p class="revision-card-note">V2已獨立收錄</p>' : ""}<div class="combo">${b.ratchet.startsWith("integrated") ? "一體式" : b.ratchet} / ${b.bit} ${spinBadge(b)}</div><p>${safe(b.feature)}</p><div class="mini-stats"><span>攻 <b>${b.stats.atk}</b></span><span>防 <b>${b.stats.def}</b></span><span>持 <b>${b.stats.sta}</b></span></div>${screen === "team" ? btn(selected ? `已選 ${["先鋒", "中堅", "大將"][index]} ✓` : "加入隊伍 ＋", "select", selected ? "select-bey selected" : "select-bey", `data-id="${b.id}" ${!selected && teams[teamPlayer].length === 3 ? "disabled" : ""}`) : btn("卡牌詳細資料 ↗", "detail", "detail-link", `data-id="${b.id}"`)}</div></article>`;
    })
    .join(
      "",
    )}</div>${!beys.length ? '<div class="empty-state">找不到符合條件的陀螺，試試其他關鍵字。</div>' : ""}`;
}
function catalog() {
  practiceId=null;
  screen = "catalog";
  shell(
    `${title("BEY ARCHIVE", "找到你的致勝搭檔。", `${BEYS.length} 顆可對戰陀螺，包含2款獨立V2；惡魔紅鐮V2採遊戲搭配。原廠清單核對至 ${CATALOG_CHECKED_AT}，可搜尋 V2 查看。`, btn("開始組隊 →", "play", "primary"))}${filters()}<div id="catalog-list">${cards()}</div><p class="source-note">類型與日本列定發售日依 Takara Tomy 官方資料核對，不代表即時通路庫存。惡魔紅鐮V2原廠僅確認刃片，4-60T為遊戲搭配，非原廠套裝組合。本次不收錄12/26未發售新品。實物圖引自 BeyGear 與官方商品頁；3D 輪廓為近似，數值為遊戲設定。</p>`,
  );
}
function startTeam() {
  clearHighlight();sound.stopEffects();
  practiceId=null;
  battle = null;
  replay = null;
  teams = [[], []];
  teamPlayer = 0;
  filter = { query: "", line: "all", type: "all", sort: "code" };
  screen = "team";
  renderTeam();
}
function lineup(player: number, editable = false) {
  return `<div class="lineup">${[0, 1, 2]
    .map((i) => {
      const b = teams[player][i];
      return `<div class="lineup-slot ${b ? "filled" : ""}"><span class="slot-number">0${i + 1}</span><span class="slot-label">${["先鋒", "中堅", "大將"][i]}</span>${b ? `${art(b, 60)}<span class="slot-name">${safe(b.zhName)}<small>${safe(b.name)} · ${b.ratchet.startsWith("integrated") ? "一體式" : b.ratchet}${b.bit}</small></span>${editable ? `<div class="slot-tools">${btn("↑", "move", "", `data-index="${i}" data-direction="-1" aria-label="上移 ${b.name}" ${i === 0 ? "disabled" : ""}`)}${btn("↓", "move", "", `data-index="${i}" data-direction="1" aria-label="下移 ${b.name}" ${i === 2 ? "disabled" : ""}`)}${btn("×", "select", "", `data-id="${b.id}" aria-label="移除 ${b.name}"`)}</div>` : ""}` : '<span class="slot-placeholder">等待選擇陀螺</span>'}</div>`;
    })
    .join("")}</div>`;
}
function renderTeam(keepPosition=false) {
  const position=keepPosition?[scrollX,scrollY]:null,active=document.activeElement;
  const selector=keepPosition&&active instanceof HTMLButtonElement?[...active.attributes].filter(a=>a.name.startsWith('data-')).map(a=>`[${a.name}="${CSS.escape(a.value)}"]`).join(''):'';
  screen = "team";
  shell(
    `${title("BUILD YOUR DECK", `${teamPlayer === 0 ? "1P" : "2P"}，你的三顆王牌。`, "點選三顆不同戰刃，並以箭頭調整出場順序。", btn("快速組隊 ↗", "quick", "secondary"))}<div class="team-layout"><section>${filters()}<div id="catalog-list">${cards()}</div></section><aside class="team-panel panel"><div class="section-index">YOUR LINEUP <span>${teams[teamPlayer].length} / 3</span></div><h2>${teamPlayer === 0 ? "1P" : "2P"} 出場順序</h2><p class="muted">順序公開後即鎖定</p>${btn("⚄ 隨機選陀螺", "random-team", "secondary", 'aria-label="隨機選擇三顆不同戰刃"')}${lineup(teamPlayer, true)}<div class="team-advice">↗ 攻擊剋持久 · 持久剋防禦 · 防禦剋攻擊<br>相性來自物理表現，沒有額外傷害倍率。</div>${btn("確認隊伍 →", "confirm-team", "primary", teams[teamPlayer].length !== 3 ? "disabled" : "")}</aside></div>`,
  );
  if(position){if(selector)document.querySelector<HTMLButtonElement>(`#main button${selector}`)?.focus({preventScroll:true});window.scrollTo(position[0],position[1]);}
}
function confirmTeam() {
  if (teams[teamPlayer].length !== 3) return;
  if (mode === "local" && teamPlayer === 0) {
    screen = "privacy";
    shell(
      `<section class="handoff panel"><span class="eyebrow">PASS THE DEVICE</span><div class="handoff-icon">⇄</div><h1>請交給 2P 玩家</h1><p>1P 的隊伍已隱藏。<br>準備好後，再開始你的編成。</p>${btn("2P 已準備好 →", "handoff", "primary")}</section>`,
    );
    return;
  }
  if (mode === "cpu") {
    teams[1] = selectCpu(
      difficulty,
      crypto.getRandomValues(new Uint32Array(1))[0],
      teams[0],
      playerHabit(profile),
    );
  }
  reveal();
}
function reveal() {
  screen = "reveal";
  shell(
    `${title("THE DECKS ARE LOCKED", "王牌，即將正面交鋒。", "雙方隊伍已公開，出場順序已鎖定。")}<div class="reveal-teams">${[0, 1].map((p) => `<section class="panel"><div class="eyebrow">${p === 0 ? "PLAYER 01" : mode === "cpu" ? "CPU / " + DIFFICULTY[difficulty] : "PLAYER 02"}</div><h2>${p === 0 ? "你的隊伍" : mode === "cpu" ? "電腦隊伍" : "挑戰者隊伍"}</h2>${lineup(p)}</section>`).join('<span class="vs">VS</span>')}</div><div class="center-actions">${btn("進入戰鬥盤 →", "begin-match", "primary")}${btn("重新組隊", "play", "secondary")}</div>`,
  );
}
function beginMatch() {
  match = createMatch(
    teams,
    mode,
    difficulty,
    crypto.getRandomValues(new Uint32Array(1))[0],
  );
  prepareRound();
}
function startPractice(id=practiceId??BEYS[0].id){
 const selected=BEYS.find(b=>b.id===id);if(!selected||!arena)return;
 const prior=practiceId===id?{...inputs[0]}:undefined;clearHighlight();practiceId=id;const team=[selected,...randomTeam(20261114).filter(b=>b.blade!==selected.blade)].slice(0,3);
 match=createMatch([team,team],'cpu','normal',20261114);speed=1;prepareRound(prior);
}
function practiceGuide(){
 const b=getBey(practiceId!);
 return `<section id="practice-guide" class="practice-guide panel"><div><strong>發射練習 · 不計入戰績</strong><label for="practice-bey">練習陀螺</label><select id="practice-bey" aria-label="練習陀螺">${BEYS.map(v=>`<option value="${v.id}" ${v.id===practiceId?'selected':''}>${safe(v.zhName)} · ${SPIN[v.spin].label}</option>`).join('')}</select>${spinBadge(b)}</div><details open><summary>操作教學</summary><ol><li>選陀螺看旋向箭頭；左、右旋依原廠組合，不能任意反轉。</li><li>選內／中／外落點，調整0–30°傾角及內外切，觀察初始路徑。</li><li>在黃綠蓄力區鎖定可得100%力量；右方固定90%、中間落點、10°、沿旋。</li><li>完成後比較發射、衝量與剩餘轉速，再練一次。雙方仍會碰撞，數據不代表單一因素因果。</li></ol></details></section>`;
}
function practiceResults(r:Round){
 screen='round';shell(`<section class="panel round-result"><div class="eyebrow">LAUNCH PRACTICE</div><h1>練習完成</h1><p>不計入戰績 · ${r.result.time.toFixed(1)} 秒 · ${FINISH[r.result.finish].label}</p><p>實際力量 ${Math.round(r.inputs[0].power*100)}% · 傾角 ${r.inputs[0].angle}° · 可展開與固定對照的數據比較。</p>${roundInsightView(r,'cpu')}<div class="center-actions">${btn('再練一次','practice','primary')}${btn('返回主選單','home','secondary')}</div></section>`);
}
function quickBattle(){
  if(screen!=="home"||!arena)return;
  teams=[randomTeam(crypto.getRandomValues(new Uint32Array(1))[0]),randomTeam(crypto.getRandomValues(new Uint32Array(1))[0])];
  speed=1;
  beginMatch();
  if(mode==="local")inputs[1]={...inputs[0]};
  locked=[true,true];
  startCountdown();
}
function prepareRound(prior?:Launch) {
  if (!match) return;
  // Stop the previous round before model rebuilds can delay the next frame.
  sound.stopEffects();
  screen = "launch";
  battle = null;
  replay = null;
  locked = [false, match.mode === "cpu"];
  inputs = [
    prior??{ power: 0.9, lane: 1, angle: 10 },
    cpuLaunch(match.difficulty, roundSeed(match)),
  ];
  if(practiceId)inputs[1]={power:.9,lane:1,angle:10,direction:0};
  paused = false;
  processed = false;
  accumulator = 0;
  arena?.setBeys([
    getBey(match.teams[0][match.slot]),
    getBey(match.teams[1][match.slot]),
  ]);
  renderArena();
}
function hud(player: 0 | 1) {
  if (!match) return "";
  const b = battle?.tops[player].bey ?? getBey(match.teams[player][match.slot]);
  return `<div class="fighter fighter-${player}"><div class="fighter-header"><span>${player === 0 ? "1P" : match.mode === "cpu" ? practiceId?"對照":"CPU" : "2P"}</span><div class="fighter-tags">${tag(b)}${spinBadge(b)}</div></div><div class="fighter-identity">${art(b, 42)}<h2>${beyName(b)}<em>${b.code} · ${b.ratchet.startsWith("integrated") ? "一體式" : b.ratchet}${b.bit}</em></h2></div><div class="hud-label">ROTATION <b id="rpm-${player}">100%</b></div><div class="hud-bar"><i id="rpm-bar-${player}" style="width:100%;background:${player === 0 ? "#aee94b" : "#ff845b"}"></i></div><div class="hud-label">爆裂耐久 <b id="burst-${player}">${b.stats.burst}</b></div><div class="hud-bar burst"><i id="burst-bar-${player}" style="width:100%"></i></div><div class="remaining-lineup">${match.teams[player].map((id, i) => `<span class="${match!.slot === i ? "current" : ""}">${i + 1}. ${getBey(id).zhName}</span>`).join("")}</div></div>`;
}
function launchControls(player: 0 | 1) {
  const b = getBey(match!.teams[player][match!.slot]);
  return `<section class="launch-controls panel ${locked[player] ? "locked" : ""}" data-player="${player}" aria-label="${player+1}P 發射操作"><div class="launch-heading"><span class="player-chip">${player === 0 ? "1P" : "2P"}</span><h3>${beyName(b)}</h3><span id="lock-status-${player}">${locked[player] ? "發射已鎖定 ✓" : "調整你的發射"}</span></div><div class="launch-options"><div><span class="field-label">落點 <small>${player === 0 ? "A / S / D" : "← / ↓ / →"}</small></span><div class="lane-options">${["內側", "中間", "外側"].map((l, i) => btn(l, "lane", inputs[player].lane === i ? "selected" : "", `data-player="${player}" data-value="${i}" ${locked[player] ? "disabled" : ""}`)).join("")}</div></div><div class="angle-label"><label for="launch-angle-${player}">傾角 <b id="angle-value-${player}">${inputs[player].angle}°</b></label><input id="launch-angle-${player}" type="range" min="0" max="30" value="${inputs[player].angle}" data-angle="${player}" aria-valuetext="${inputs[player].angle}度" aria-label="${player + 1}P 發射傾角" ${locked[player] ? "disabled" : ""}/>${match!.mode==="local"?`<div class="angle-steps">${[-1,1].map(v=>btn(v<0?"−1°":"+1°","angle-step","secondary",`data-player="${player}" data-value="${v}" aria-label="${player+1}P 傾角${v<0?"減少":"增加"}1度" ${locked[player]?"disabled":""}`)).join("")}</div>`:""}<small>傾角越大，初始傾斜與橫移越明顯</small></div>${match!.mode==="local"?`<div class="direction-label"><span>傾斜方向</span><div class="direction-options" role="group" aria-label="${player+1}P 傾斜方向">${[[-1,"內切"],[0,"沿旋"],[1,"外切"]].map(([v,label])=>btn(String(label),"direction",(inputs[player].direction??0)===v?"selected":"",`data-player="${player}" data-value="${v}" aria-pressed="${(inputs[player].direction??0)===v}" ${locked[player]?"disabled":""}`)).join("")}</div></div>`:`<label class="direction-label">傾斜方向<select data-direction="${player}" aria-label="${player+1}P 傾斜方向" ${locked[player]?"disabled":""}>${[[-1,"偏內切"],[0,"沿旋向"],[1,"偏外切"]].map(([v,label])=>`<option value="${v}" ${(inputs[player].direction??0)===v?"selected":""}>${label}</option>`).join("")}</select></label>` }<div class="charge-block"><span class="field-label">蓄力 <small>黃綠區 = 完美發射</small></span><div class="charge-track"><span class="perfect-zone"></span><i id="charge-${player}"></i></div></div>${btn(locked[player] ? `已就緒 ${Math.round(inputs[player].power * 100)}%` : `鎖定發射 <small>${match!.mode==="local"?"按下即鎖定 · ":""}${player === 0 ? "SPACE" : "ENTER"}</small>`, "lock", "primary", `data-player="${player}" ${locked[player] ? "disabled" : ""}`)}</div></section>`;
}
function supportControl(player:0|1){
 return `<div class="support-player" data-support-player="${player}">${btn(`${player+1}P 氣勢呼喊 <b id="support-left-${player}">${SUPPORT_LIMIT}/${SUPPORT_LIMIT}</b><small id="support-ready-${player}">${player===0?'SPACE':'ENTER'} · 對準中心</small><span class="support-meter" aria-hidden="true"><i class="support-good"></i><i class="support-perfect"></i><i class="support-cursor" id="support-cursor-${player}"></i></span>`,'shout',`shout-button${player?' p2':''}`,`data-player="${player}" id="shout-${player}" aria-describedby="support-feedback-${player}" disabled`)}<output class="support-feedback" id="support-feedback-${player}" role="status" aria-live="polite">節奏應援 · 靠近齒軌再按</output></div>`;
}
function updateSupportHud(){
 if(!battle||battle.supportVersion!==1||!['battle','countdown'].includes(screen))return;
 for(const player of [0,1]as const){
  const button=byId(`shout-${player}`)as HTMLButtonElement|null;if(!button)continue;
  const state=supportState(battle.tick,battle.shouts[player]),low=battle.tops[player].rpm<=.24,waiting=screen==='countdown'||launchCountdown.cue===0&&!launchCountdown.started;
  if(button.dataset.grade!==state.grade)button.dataset.grade=state.grade;
  button.disabled=paused||waiting||!!battle.result||!state.ready||low;
  const cursor=byId(`support-cursor-${player}`),position=`translateX(${state.phase*100}%)`;
  if(cursor&&cursor.style.transform!==position)cursor.style.transform=position;
  const left=byId(`support-left-${player}`),label=`${state.remaining}/${SUPPORT_LIMIT}`;if(left&&left.textContent!==label)left.textContent=label;
  const ready=byId(`support-ready-${player}`),text=waiting?'等待發射':!state.remaining?'本場三次已用完':state.cooldown?`冷卻 ${Math.ceil(state.cooldown/120)} 秒`:low?'轉速不足':`${player===0?'SPACE':'ENTER'} · ${Math.hypot(battle.tops[player].x,battle.tops[player].z)>3.3?'接軌窗口':'對準中心'}`;
  if(ready&&ready.textContent!==text)ready.textContent=text;
 }
}
function useShout(player:0|1){
 if(!battle)return false;
 const grade=supportState(battle.tick,battle.shouts[player]).grade;
 if(!shout(battle,player))return false;
 const event=battle.events.at(-1)!;arena?.event(event);sound.event(event);
 const feedback=byId(`support-feedback-${player}`);
 if(feedback)feedback.textContent=`${SUPPORT_LABEL[grade]}應援 · ${Math.hypot(battle.tops[player].x,battle.tops[player].z)>3.3?'抓住接軌機會':'靠近齒軌再用更有效'}`;
 updateSupportHud();return true;
}
function renderArena() {
  const launching = screen === "launch";
  shell(
    `${practiceId&&launching?practiceGuide():''}<div class="battle-topline"><div><span class="eyebrow">${screen === "replay" ? "DETERMINISTIC REPLAY" : "3 ON 3 / FIRST TO 4"}</span><h1>${screen === "replay" ? "對戰重播" : practiceId?"發射練習":`第 ${match!.rounds.length + 1} 場對決`}</h1></div><div class="scoreboard"><span class="p1-score">${match!.scores[0]}</span><span>VS <small>先取 4 分</small></span><span class="p2-score">${match!.scores[1]}</span></div><div class="battle-tools">${btn(document.fullscreenElement ? "退出全螢幕" : "全螢幕", "fullscreen", "secondary")}${btn("近鏡", "close-up", "secondary", `aria-pressed="${arena?.closeUp ?? false}"`)}${btn(speed + "×", "speed", "secondary", 'id="speed-button"')}${btn("暫停", "pause", "secondary", 'id="pause-button"')}${btn(screen === "replay" ? "返回戰績" : "離開對戰", "exit", "text-button")}</div></div><div class="battle-scene">${hud(0)}<div id="stage" class="battle-stage"></div>${hud(1)}<div id="battle-message" class="battle-message" aria-live="polite"></div><div class="arena-bottom-label"><span>OVER <b>+2</b></span><span class="extreme-label">XTREME ZONE <b>+3</b></span><span>OVER <b>+2</b></span></div><div id="pause-overlay" class="pause-overlay" hidden><h2>對戰已暫停</h2>${btn("繼續對戰 →", "pause", "primary")}<p>切換視窗或音訊中斷時會自動暫停</p></div></div><div id="battle-controls" data-mode="${match!.mode}">${launching ? `<div class="launch-panels">${launchControls(0)}${match!.mode === "local" ? launchControls(1) : `<div class="cpu-ready panel"><span class="eyebrow">${practiceId?"REFERENCE LAUNCH":"CPU READY"}</span><h3>${practiceId?"固定對照已就緒":"電腦已就緒"}</h3><p>${practiceId?"相同陀螺 · 90%力量 · 中間 · 10° · 沿旋":"等待你的完美發射"}</p><span class="cpu-pulse"></span></div>`}</div>` : screen === "replay" ? `${replayControls()}` : `<div class="shout-controls">${supportControl(0)}${match!.mode === "local" ? supportControl(1) : "<p>節奏應援：中央綠區最準，靠軌再按。每場三次、冷卻四秒；1×更容易掌握。</p>"}<span class="battle-clock" role="timer" aria-label="對決經過時間" aria-live="off"><span id="battle-time">00.0 秒</span><small id="battle-phase">15–40 秒對決</small></span></div>`}</div>`,
  );
  setPaused(paused);
}
function lock(player: 0 | 1) {
  if (screen !== "launch" || paused || locked[player]) return;
  sound.unlock();
  inputs[player].power = chargePower(player);
  locked[player] = true;
  const host = document.querySelector(
    `.launch-controls:nth-child(${player + 1})`,
  );
  if (host) {
    host.classList.add("locked");
    host.querySelectorAll<HTMLButtonElement|HTMLInputElement|HTMLSelectElement>("button,input,select").forEach(el=>el.disabled=true);
    byId(`lock-status-${player}`)!.textContent="發射已鎖定 ✓";
    host.querySelector('[data-action="lock"]')!.textContent=`已就緒 ${Math.round(inputs[player].power*100)}%`;
  }
  sound.tone(660, 0.08);
  if (locked.every(Boolean)) startCountdown();
}
function setLaunchAngle(player:0|1,angle:number){
  if(screen!=="launch"||paused||locked[player]||!Number.isFinite(angle))return;
  inputs[player].angle=Math.max(0,Math.min(30,angle));
  const input=app.querySelector<HTMLInputElement>(`[data-angle="${player}"]`);
  if(input){input.value=String(inputs[player].angle);input.setAttribute("aria-valuetext",inputs[player].angle+"度");}
  app.querySelectorAll<HTMLButtonElement>(`[data-action="angle-step"][data-player="${player}"]`).forEach(b=>b.disabled=Number(b.dataset.value)<0?inputs[player].angle===0:inputs[player].angle===30);
  const label=byId(`angle-value-${player}`);if(label)label.textContent=inputs[player].angle+"°";
}
function startCountdown(){
  battle = createBattle(
    getBey(match!.teams[0][match!.slot]),
    getBey(match!.teams[1][match!.slot]),
    inputs,
    roundSeed(match!),
  );
  battle.supportVersion=1;
  previousPoses = capturePoses(battle, previousPoses);
  screen = "countdown";
  launchCountdown=new LaunchCountdown();
  renderArena();
  updateHud();
}
function chargePhase(p: number) {
  return 0.5 + 0.5 * Math.sin(now * 0.004 + p * 0.5);
}
function chargePower(p: number) {
  const phase = chargePhase(p);
  return phase >= 0.82 && phase <= 0.94
    ? 1
    : Math.max(0.65, 0.98 - Math.abs(phase - 0.88) * 0.4);
}
function startBattle() {
  clearHighlight();highlightRecorder.reset();highlightShown=false;
  if(battle)highlightRecorder.record(battle);
  screen = "battle";
  processed = false;
  accumulator = 0;
  finishStart = 0;
  renderArena();
  const msg = byId("battle-message")!;
  msg.classList.add('awaiting-launch');
  msg.innerHTML = '<strong class="shoot launch-call">GO SHOOT!</strong>';

}
function roundEnded() {
  if (!battle?.result || !match) return;
  applyRound(match, battle.result, inputs, battle.shouts, battle);
  if(practiceId){practiceResults(match.rounds.at(-1)!);return;}
  if (match.winner !== null) {
    recordMatch(profile, match);
    void saveProfile(profile).catch(() => {
      persisted = false;
      toast("無法保存至本機，目前戰績保留在記憶體；請匯出備份。");
    });
    results(match);
    return;
  }
  screen = "round";
  const r = match.rounds.at(-1)!,
    f = FINISH[r.result.finish];
  const winner = r.result.winner;
  const winnerLabel = winner === 0 ? "1P" : match.mode === "cpu" ? "CPU" : "2P";
  shell(
    `<section class="round-result panel" data-finish="${winner === null ? "draw" : r.result.finish}" style="--finish-color:${FINISH_COLORS[winner === null ? "draw" : r.result.finish]}"><span class="eyebrow">ROUND ${r.index} COMPLETE</span>${winner === null ? '<div class="round-victor">DRAW · 本場重打</div>' : `<div class="round-victor">${art(getBey(r.beys[winner]), 70)}<div><span>${winnerLabel} WIN</span><h2>${safe(getBey(r.beys[winner]).zhName)}</h2></div><b>+${r.result.points}</b></div>`}<h1>${r.result.winner === null ? "雙方平手" : f.label}</h1><div class="round-score">${match.scores[0]} <small>:</small> ${match.scores[1]}</div><p>${r.result.winner === null ? "雙方同時終結，保持本場出場順序重打。" : `${r.result.winner === 0 ? "1P" : match.mode === "cpu" ? "CPU" : "2P"} 取得 ${r.result.points} 分 · ${r.result.time.toFixed(1)} 秒`}</p><p class="finish-reason">${safe(roundInsight(r).reason)}</p>${roundInsightView(r,match.mode)}<div class="next-pair">下一場：${beyName(getBey(match.teams[0][match.slot]))}<span>VS</span>${beyName(getBey(match.teams[1][match.slot]))}</div>${btn(r.result.winner === null ? "重新發射 →" : "下一場對決 →", "next-round", "primary")}</section>`,
  );
}
function clearHighlight() {
  if(highlight){highlight=null;arena?.endHighlight();sound.stopEffects();}
  highlightFinishing=false;highlightFinishSound=false;highlightMotionDt=0;
  byId("highlight-panel")?.remove();
  byId("main")?.classList.remove("showing-highlight");
}
function skipHighlight() {
  if(!highlight)return;
  clearHighlight();if(paused)setPaused(false);roundEnded();
}
function signatureBadges(b:Battle|null){
 return b?`<div class="replay-signatures" role="group" aria-label="陀螺旋向與軸心特徵">${b.tops.map((t,i)=>`<span data-player="${i}" data-spin="${t.bey.spin}"><b>${i===0?'1P':match?.mode==='cpu'?'CPU':'2P'} · ${safe(t.bey.zhName)}</b><small>${SPIN[t.bey.spin].arrow} ${SPIN[t.bey.spin].label} · ${safe(t.bey.bit)} · ${safe(beySignature(t.bey))}</small></span>`).join('')}</div>`:'';
}
function beginHighlight() {
  if(!battle||!arena||arena.reduced)return false;
  highlight=highlightRecorder.clip(battle);if(!highlight)return false;
  const first=highlight.advance(0);sound.beginReplay();arena.beginHighlight(first.battle);
  for(const event of first.events){const dashHit=arena.event(event,first.battle,event.dashPlayer);sound.event(event,dashHit,arena.soundPan(event.x,event.z),first.battle);}
  const message=byId("battle-message")!;message.classList.remove("finish-overlay");message.innerHTML="";
  const kind=battle.result!.finish,hint=kind==="burst"?"三段分離":kind==="over"?"側盤出界":"前方出口";
  message.insertAdjacentHTML("afterend",`<section id="highlight-panel" class="highlight-panel" aria-label="終結精彩重播" style="--finish-color:${FINISH_COLORS[kind]}"><div><span class="eyebrow">HIGHLIGHT REPLAY</span><span id="highlight-type" class="highlight-type">${FINISH[kind].label} · ${hint}</span><strong id="highlight-moment" aria-live="polite">精彩重播 · 最後一擊</strong><small id="highlight-shot">追擊鏡位 · 0.55× 慢動作</small>${signatureBadges(battle)}</div>${btn("跳過重播 →","skip-highlight","primary")}<div class="highlight-progress" aria-hidden="true"><i id="highlight-progress"></i></div></section>`);
  byId("main")?.classList.add("showing-highlight");
  return true;
}
function roundInsightView(r:Round,mode:Mode){
  const insight=roundInsight(r);
  if(r.supportVersion===1)insight.rows.push({label:'節奏應援技巧',values:r.shouts.map(supportSummary) as [string,string]});
  const winner=r.result.winner===null?'':r.result.winner===0?'1P':mode==='cpu'?(practiceId?'對照':'CPU'):'2P';
  return `<details class="round-insight"><summary>第 ${r.index} 場 · 勝負原因與發射數據</summary><p>${winner?winner+' 勝出。':''}${safe(insight.reason)}</p><div class="table-scroll"><table><thead><tr><th>本場紀錄</th><th>1P</th><th>${mode==="cpu"?practiceId?"對照":"CPU":"2P"}</th></tr></thead><tbody>${insight.rows.map(row=>`<tr><th>${row.label}</th>${row.values.map(value=>`<td>${safe(value)}</td>`).join("")}</tr>`).join("")}</tbody></table></div><p class="muted">${insight.complete?"數據取自本場保存紀錄，可用重播核對過程。":"此戰績未保存完整數據，原版重播仍保留。"}數據不代表各因素的因果占比。</p></details>`;
}
function roundTable(m: Match, playable = false) {
  return `<div class="table-scroll"><table><thead><tr><th>場次</th><th>1P 陀螺</th><th>${m.mode === "cpu" ? "CPU" : "2P"} 陀螺</th><th>勝方 / 終結</th><th>耗時</th>${playable ? "<th>重播</th>" : ""}</tr></thead><tbody>${m.rounds.map((r, i) => `<tr><td>0${r.index}</td><td>${beyName(getBey(r.beys[0]))}</td><td>${beyName(getBey(r.beys[1]))}</td><td>${r.result.winner === null ? "平手" : r.result.winner === 0 ? "1P" : m.mode === "cpu" ? "CPU" : "2P"} · ${FINISH[r.result.finish].label} ${r.result.points ? `+${r.result.points}` : ""}</td><td>${r.result.time.toFixed(1)}s</td>${playable ? `<td>${btn("▶", "replay", "small-button", `data-match="${safe(m.id)}" data-index="${i}" aria-label="重播第${i + 1}場"`)}</td>` : ""}</tr>`).join("")}</tbody></table></div>${m.rounds.map(r=>roundInsightView(r,m.mode)).join("")}`;
}
function results(m: Match) {
  screen = "results";
  sound.victory(m.winner === 0,m.mode === "local" ? m.winner : null);
  match = m;
  battle = null;
  const points: Record<string, number> = {};
  for (const r of m.rounds)
    if (r.result.winner !== null) {
      const id = r.beys[r.result.winner];
      points[id] = (points[id] ?? 0) + r.result.points;
    }
  const mvp = Object.entries(points).sort((a, b) => b[1] - a[1])[0];
  shell(
    `<section class="result-hero" data-winner="${m.winner}"><div><div class="eyebrow">MATCH COMPLETE / ${m.mode === "cpu" ? DIFFICULTY[m.difficulty] : "LOCAL VERSUS"}</div><h1>${m.winner === 0 ? "漂亮的一戰。" : m.mode === "local" ? "2P，拿下勝利。" : "再挑戰，突破極限。"}</h1><p>${m.winner === 0 ? "1P 獲勝" : m.mode === "cpu" ? "CPU 獲勝" : "2P 獲勝"} · ${m.rounds.length} 場對決 · ${m.rounds.reduce((n, r) => n + r.result.time, 0).toFixed(1)} 秒</p></div><div class="result-score">${m.scores[0]}<span>:</span>${m.scores[1]}</div></section><section class="victory-podium" style="--win-color:${m.winner === 0 ? "#b6f55b" : "#ff9672"}"><div class="victory-emblem" aria-hidden="true"><svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 10h24v15c0 9-5 15-12 15s-12-6-12-15V10Zm0 5H9v7c0 8 5 12 15 12m20-19h11v7c0 8-5 12-15 12M32 40v12m-12 3h24M25 22l5 5 9-10"/></svg></div><div class="eyebrow">MATCH CHAMPION</div><h2>${m.winner === 0 ? "1P" : m.mode === "cpu" ? "CPU" : "2P"} 獲勝</h2><div class="winning-team">${m.teams[m.winner ?? 0].map(id => `<div>${art(getBey(id), 100)}<span>${safe(getBey(id).zhName)}</span></div>`).join("")}</div></section><div class="result-summary"><div class="panel"><small>1P 本局分數</small><strong>${scoreMatch(m, 0).toLocaleString()}</strong>${m.mode === "local" ? `<small>2P：${scoreMatch(m, 1).toLocaleString()}</small>` : `<small>難度倍率 × ${m.difficulty === "hard" ? 2 : m.difficulty === "normal" ? 1.5 : 1}</small>`}</div><div class="panel mvp">${mvp ? art(getBey(mvp[0]), 85) : ""}<div><span class="eyebrow">MATCH MVP</span><h2>${mvp ? beyName(getBey(mvp[0])) : "—"}</h2><p>取得 ${mvp?.[1] ?? 0} 分</p></div></div><div class="result-buttons">${btn("同隊再戰 ↗", "rematch", "primary")}${btn("重新組隊", "play", "secondary")}${btn("回主選單", "home", "text-button")}</div></div><section class="panel report-panel"><div class="section-index">ROUND BY ROUND <span>逐場明細</span></div>${roundTable(m, true)}</section><section class="panel report-panel"><h2>陀螺表現</h2><div class="table-scroll"><table><thead><tr><th>陀螺</th><th>出戰 / 勝場</th><th>總衝量</th><th>最大衝量</th><th>極限衝刺</th><th>平均剩餘轉速</th></tr></thead><tbody>${[
      ...new Set(m.teams.flat()),
    ]
      .map((id) => {
        const reports = m.rounds.flatMap((r) =>
          r.reports.filter((v) => v.id === id),
        );
        const rounds = m.rounds.filter((r) => r.beys.includes(id));
        const wins = rounds.filter(
          (r) => r.result.winner !== null && r.beys[r.result.winner] === id,
        ).length;
        return `<tr><td>${beyName(getBey(id))}</td><td>${reports.length} / ${wins}</td><td>${reports.reduce((n, r) => n + r.impulse, 0).toFixed(1)}</td><td>${Math.max(0, ...reports.map((r) => r.maxImpulse)).toFixed(1)}</td><td>${reports.reduce((n, r) => n + r.dashes, 0)}</td><td>${reports.length ? Math.round((reports.reduce((n, r) => n + r.rpm, 0) / reports.length) * 100) : 0}%</td></tr>`;
      })
      .join("")}</tbody></table></div></section>`,
  );
}
function stats() {
  practiceId=null;
  screen = "stats";
  battle = null;
  replay = null;
  const c = profile.modes[statsMode][0],
    c2 = profile.modes.local[1];
  const total = Object.values(profile.finishes).reduce((n, v) => n + v, 0);
  shell(
    `${title("YOUR BATTLE RECORD", "每一場，都留下軌跡。", "戰績只保存在此瀏覽器，可匯出 JSON 備份。", `<div class="backup-actions">${btn("匯出 JSON ↓", "export", "secondary")}${btn("匯入備份 ↑", "import", "secondary")}<input type="file" id="backup-file" accept="application/json,.json" hidden/></div>`)}<div class="line-tabs stats-tabs">${btn("單人挑戰", "stats-mode", statsMode === "cpu" ? "selected" : "", 'data-value="cpu"')}${btn("同機對戰", "stats-mode", statsMode === "local" ? "selected" : "", 'data-value="local"')}</div><div class="stats-metrics">${[
      ["對戰場次", c.played, "場"],
      ["1P 勝率", pct(c.wins, c.played), "%"],
      ["1P 勝 / 敗", `${c.wins} / ${c.played - c.wins}`, ""],
      ["最長連勝", c.bestStreak, "場"],
    ]
      .map(
        ([l, v, u]) =>
          `<div class="panel"><small>${l}</small><strong>${v}<span>${u}</span></strong></div>`,
      )
      .join(
        "",
      )}</div>${statsMode === "local" ? `<p class="muted">2P：${c2.wins} 勝 ${c2.played - c2.wins} 敗 · 勝率 ${pct(c2.wins, c2.played)}% · 最長連勝 ${c2.bestStreak}</p>` : ""}<div class="stats-columns"><section class="panel report-panel"><h2>終結分布 <small>全部模式</small></h2>${Object.entries(
      FINISH,
    )
      .map(
        ([k, v]) =>
          `<div class="distribution"><span>${v.label}</span><div><i style="width:${pct(profile.finishes[k as keyof typeof FINISH], total)}%"></i></div><b>${profile.finishes[k as keyof typeof FINISH]}</b><small>${pct(profile.finishes[k as keyof typeof FINISH], total)}%</small></div>`,
      )
      .join(
        "",
      )}</section><section class="panel report-panel"><h2>類型對戰勝率 <small>玩家視角 · 全模式</small></h2><div class="table-scroll"><table class="matrix"><thead><tr><th>我方 ↓ / 對手 →</th>${Object.values(
      TYPE,
    )
      .map((t) => `<th>${t.label}</th>`)
      .join("")}</tr></thead><tbody>${Object.entries(TYPE)
      .map(
        ([a, t]) =>
          `<tr><th>${t.label}</th>${Object.keys(TYPE)
            .map((b) => {
              const p = profile.matrix[`${a}:${b}`];
              return `<td title="${p?.played ?? 0} 次出戰">${p ? `${pct(p.wins, p.played)}%` : "—"}<small>${p?.played ?? 0} 場</small></td>`;
            })
            .join("")}</tr>`,
      )
      .join(
        "",
      )}</tbody></table></div></section></div><section class="panel report-panel"><h2>最近對戰 <small>保留最近 20 局，可展開明細與重播</small></h2>${profile.recent.length ? profile.recent.map((m) => `<details class="history-row" ${historyId === m.id ? "open" : ""}><summary><span class="outcome ${m.winner === 0 ? "win" : ""}">${m.winner === 0 ? "WIN" : "LOSE"}</span><span>${date(m.date)} · ${m.mode === "cpu" ? DIFFICULTY[m.difficulty] + " CPU" : "1P vs 2P"}</span><b>${m.scores[0]} : ${m.scores[1]}</b><span>${m.rounds.length} 場</span><small>查看明細 ＋</small></summary>${roundTable(m, true)}</details>`).join("") : '<div class="empty-state">你的第一場對戰，將從這裡開始。' + btn("前往組隊 →", "play", "primary") + "</div>"}</section><div class="stats-columns"><section class="panel report-panel"><h2>陀螺戰績 <small>所有玩家出戰紀錄</small></h2><div class="table-scroll"><table><thead><tr><th>名稱</th><th>出戰</th><th>勝率</th><th>常見終結</th></tr></thead><tbody>${
      Object.entries(profile.beys)
        .sort((a, b) => b[1].played - a[1].played)
        .map(
          ([id, r]) =>
            `<tr><td>${beyName(getBey(id))}</td><td>${r.played}</td><td>${pct(r.wins, r.played)}%</td><td>${r.wins ? FINISH[Object.entries(r.finishes).sort((a, b) => b[1] - a[1])[0][0] as keyof typeof FINISH].label : "—"}</td></tr>`,
        )
        .join("") || '<tr><td colspan="4">尚無紀錄</td></tr>'
    }</tbody></table></div></section><section class="panel report-panel"><h2>最高分 TOP 10</h2>${profile.highs.map((h, i) => `<div class="highscore"><b>${String(i + 1).padStart(2, "0")}</b><span>${h.team.map((id) => getBey(id).zhName).join(" / ")}<small>${date(h.date)} · ${h.mode === "cpu" ? "單人" : "雙人"}</small></span><strong>${h.score.toLocaleString()}</strong></div>`).join("") || '<p class="empty-state">完成一局，寫下你的紀錄。</p>'}</section></div>`,
  );
}
function revisionPanel(id:string){
  const r=catalogRevision(id)??battleRevision(id);if(!r)return'';
  return `<section class="catalog-revision-panel" aria-label="已發售V2改版資料"><div><span class="eyebrow">已發售改版資料</span><h3>${safe(r.zhName)}</h3><p>${safe(r.name)} · 中文參考譯名</p><p>${safe(r.productCode)} · ${safe(r.scope)} · 原廠列定發售日 ${safe(r.releaseDate)} · 右迴旋</p><p>${safe(r.combo??'僅刃片，未指定棘輪與軸心')}</p><p>${safe(r.note)}</p><p class="revision-scope">${id===r.battleId?(r.combo===null?'遊戲搭配：Hells Scythe V2 4-60T。棘輪、軸心及其配色為遊戲選配，非原廠指定組合。':'原廠組合：Dran Sword V2 3-60F。使用獨立V2模型與戰鬥特性。'):'此卡保留原版模型與能力；V2已獨立收錄，請搜尋V2選擇新版。'}</p><a href="${safe(r.source)}" target="_blank" rel="noopener">V2原廠商品資料</a> · <a href="${safe(r.detailSource)}" target="_blank" rel="noopener">原廠零件詳解</a></div><div class="revision-photos">${r.photos.map(photo=>`<a href="${safe(photo.imageSource)}" target="_blank" rel="noopener"><img src="${safe(photo.src)}" alt="${safe(r.zhName)} ${safe(photo.label)}原廠實物" loading="lazy"><span>${safe(photo.label)}實物圖</span></a>`).join('')}</div></section>`;
}
function showDetail(id: string) {
  const b = getBey(id);
  const reference = modelSpec(b).reference;
  const traits=combatProfile(b.id,b.bit,b.height,ratchets[b.ratchet].sides,b.type);
  const referencePhotos = [
    ["斜視", reference?.side],
    ["棘輪", reference?.ratchetPhoto],
    ["軸心", reference?.bitPhoto],
  ] as const;
  detailId = id;
  modalReturnBeys = screen === "home" ? [BEYS[0], BEYS[11]] : [];
  const br = profile.beys[id];
  byId("modal-root")!.innerHTML =
    `<div class="modal-backdrop"><section class="detail-modal" role="dialog" aria-modal="true" aria-labelledby="detail-title"><div class="detail-top"><span class="eyebrow">${b.code} / ${b.line} LINE</span>${btn("×", "close-modal", "close-button", 'aria-label="關閉卡牌"')}</div><div class="detail-layout"><div class="detail-visual"><div id="detail-stage"></div><div class="model-tools">${btn("側面", "model-side", "secondary")}${btn("底部", "model-bottom", "secondary")}${btn("三段拆解", "model-explode", "secondary", 'aria-pressed="false"')}</div><span>左右旋轉・上下拖曳看厚度</span></div><div><div>${tag(b)} ${spinBadge(b)}</div><h2 id="detail-title">${beyName(b)}</h2><p class="name-source">${CHINESE_NAMES[b.id].status === "official-tw" ? "臺灣代理中文名稱" : "中文參考譯名"} · <a href="${CHINESE_NAMES[b.id].source}" target="_blank" rel="noopener">名稱來源 ↗</a></p>${b.spinProof ? `<p class="name-source spin-proof">旋向原廠核對：<a href="${safe(b.spinProof.source)}" target="_blank" rel="noopener">商品頁 ↗</a> · <a href="${safe(b.spinProof.icon)}" target="_blank" rel="noopener">${safe(b.spinProof.label)}圖示 ↗</a> · ${safe(b.spinProof.checkedAt)}</p>` : ""}<p class="detail-feature">${b.feature}</p><div class="part-list"><div><small>戰刃</small><b>${beyName(b)}</b></div><div><small>棘輪</small><b>${b.integrated ? (b.integrated === "blade" ? "與戰刃一體" : "與軸心一體") : b.ratchet}</b></div><div><small>軸心</small><b>${b.bit} · ${bits[b.bit].name}</b></div>${b.line === "CX" ? `<div><small>CX 結構</small><b>${b.cxParts.join(" / ")}</b></div>` : ""}<div><small>發售日</small><b>${b.released ?? "未確認"}${b.released && b.released > new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Taipei" }) ? "（預定）" : ""}</b></div></div></div></div><div class="model-references"><a class="reference-photo" href="${reference?.source ?? b.source}" target="_blank" rel="noopener">${art(b, 65)}<small>實際產品參考圖 ↗</small></a>${referencePhotos
      .filter(([, photo]) => photo)
      .map(
        ([label, photo]) =>
          `<a href="${photo!.imageSource}" target="_blank" rel="noopener"><img src="${photo!.src}" alt="${b.name} ${label}原廠參考" loading="lazy"/><span>${label} ↗</span></a>`,
      )
      .join(
        "",
      )}<p>${reference?.confidence === "official-combo" ? `依原廠組合配色${reference.colors.ratchet === null || reference.colors.bit === null ? "（部分下段配色近似）" : ""}` : "配色與外形參考近似"} · 比例依照片近似，非精密零件模型。${b.integrated ? "一體式零件在拆解時保持連接。" : ""}${safe(b.spinNote)}</p></div>${revisionPanel(id)}<div class="detail-bottom">${radar(b)}<div class="stat-numbers">${Object.entries(
      b.stats,
    )
      .map(
        ([k, n]) =>
          `<div><span>${STAT_LABEL[k as keyof Stats]}</span><div><i style="width:${n}%;background:${b.color}"></i></div><b>${n}</b></div>`,
      )
      .join(
        "",
      )}<small>0–100，均為遊戲平衡值，非官方性能或實測重量。</small></div><div class="detail-record"><span class="eyebrow">COMBAT STYLE</span><p><b>${COMBAT_STYLE[b.type].label}</b><br>${COMBAT_STYLE[b.type].description}</p><span class="eyebrow">個體特性 · V1</span><p>慣量 ${traits.inertia.toFixed(2)} · 穩定 ${traits.balance.toFixed(2)}<br>接觸 ${traits.contact.toFixed(2)} · 機動 ${traits.mobility.toFixed(2)}<br>抓軌 ${traits.grip.toFixed(2)} · 鎖定 ${traits.lock.toFixed(2)}</p><small>${TRAIT_NOTE}</small><p><a href="${traits.source}" target="_blank" rel="noopener">戰刃參考 ↗</a> · <a href="${traits.bitSource}" target="_blank" rel="noopener">軸心參考 ↗</a></p><span class="eyebrow">MATCHUP</span><p>優勢：${TYPE[b.type].strong}<br>留意：${TYPE[b.type].weak}</p><span class="eyebrow">YOUR RECORD</span><p>${br?.played ?? 0} 場出戰 · ${pct(br?.wins ?? 0, br?.played ?? 0)}% 勝率</p><a href="${b.source}" target="_blank" rel="noopener">官方產品資料 ↗</a></div></div></section></div>`;
  arena?.setBeys([b]);
  arena?.attach(byId("detail-stage")!, "inspect");
  document.body.classList.add("modal-open");
  byId("modal-root")!.querySelector<HTMLButtonElement>("button")?.focus();
}
function closeModal() {
  if(importSaving)return;
  pendingImport=null;importRead++;
  detailId = null;
  byId("modal-root")!.innerHTML = "";
  document.body.classList.remove("modal-open");
  if (modalReturnBeys.length) arena?.setBeys(modalReturnBeys);
  attachStage();
}
function importPreview(name:string,p:Profile){
  pendingImport=p;const incoming=backupSummary(p),current=backupSummary(profile);
  byId("modal-root")!.innerHTML=`<div class="modal-backdrop"><section class="help-modal" role="dialog" aria-modal="true" aria-labelledby="import-title"><h2 id="import-title">匯入備份預覽</h2><p>${safe(name)}</p><div class="table-scroll"><table><thead><tr><th>紀錄</th><th>目前本機</th><th>此備份</th></tr></thead><tbody>${([["單人局數","cpu"],["雙人1P局數","local"],["最近賽事","recent"],["可重播回合","rounds"]]as const).map(([label,key])=>`<tr><th>${label}</th><td>${current[key]}</td><td>${incoming[key]}</td></tr>`).join("")}</tbody></table></div><p>備份格式 v1 · 引擎版本：${incoming.engines.join("、")||"尚無重播"}</p><p>確認後會取代全部本機戰績，不會合併。建議先取消並匯出目前的備份。</p><p id="import-status" role="status" tabindex="-1"></p><div class="center-actions">${btn("取消匯入","cancel-import","secondary")}${btn("確認覆蓋匯入","confirm-import","primary")}</div></section></div>`;
  document.body.classList.add("modal-open");byId("modal-root")!.querySelector<HTMLButtonElement>('button')?.focus();
}
async function confirmImport(target:HTMLElement){
  const imported=pendingImport;if(!imported||importSaving)return;pendingImport=null;importSaving=true;
  const buttons=byId('modal-root')!.querySelectorAll<HTMLButtonElement>('button');buttons.forEach(b=>b.disabled=true);
  const status=byId('import-status')!;status.textContent='儲存中，請稍候…';status.focus();
  try{await saveProfile(imported);profile=imported;persisted=true;importSaving=false;if(target.isConnected)closeModal();if(screen==='stats')stats();toast('戰績備份已匯入。');}
  catch{importSaving=false;if(target.isConnected){pendingImport=imported;buttons.forEach(b=>b.disabled=false);status.textContent='儲存失敗，可重試或取消。';}toast('無法保存備份，原有戰績未變更。');}
  finally{importSaving=false;}
}
function replayControls(){
  if(!replayIndex)return'';
  return `<section class="replay-controls" aria-label="重播操作">${signatureBadges(battle)}<label>時間跳轉 <output id="replay-position">0.0 / ${replayIndex.duration.toFixed(1)} 秒</output><input id="replay-seek" type="range" min="0" max="${replayIndex.duration}" step="0.1" value="0" aria-label="重播時間"></label><div class="replay-moments">${replayIndex.moments.map((m,i)=>btn(`${m.kind==='start'?'開場':m.kind==='finish'?'終結':'碰撞'} ${m.time.toFixed(1)}s`,'replay-moment','secondary',`data-value="${m.time}"`)).join('')}</div><div class="replay-views" role="group" aria-label="重播鏡位">${[['auto','追蹤鏡位'],['top','俯視鏡位'],['side','側面鏡位']].map(([value,label])=>btn(label,'replay-view','secondary',`data-value="${value}" aria-pressed="${value==='auto'}"`)).join('')}</div><p class="replay-note">第 ${replay?.engineVersion??1} 代引擎 · 拖曳後暫停於指定時間。碰撞點取本場最強且相隔0.75秒的最多5次撞擊；跳轉不補播過去音效，也不寫入戰績。</p></section>`;
}
function seekReplay(seconds:number){
 if(screen!=='replay'||!replay||!Number.isFinite(seconds))return;
 try{const next=replayAt(replay,Math.max(0,seconds));sound.stopEffects();sound.update(null,false,null);battle=next;previousPoses=capturePoses(next);accumulator=0;processed=!!next.result;finishStart=0;replayScrubbing=false;replayComplete=!!next.result;arena?.seekBattle(next);setPaused(true);byId('battle-message')!.innerHTML='';byId('battle-message')!.classList.remove('finish-overlay');updateHud();updateReplayPosition();}
 catch{toast('此紀錄暫時無法跳轉，原有戰績未變更。');}
}
function updateReplayPosition(){
 if(screen!=='replay'||!battle||!replayIndex||replayScrubbing)return;
 const slider=byId('replay-seek')as HTMLInputElement|null;if(slider&&Number(slider.value)!==Number(battle.time.toFixed(1)))slider.value=battle.time.toFixed(1);
 const out=byId('replay-position');const label=`${battle.time.toFixed(1)} / ${replayIndex.duration.toFixed(1)} 秒`;if(out&&out.textContent!==label)out.textContent=label;
}
function deviceCheck(){
  if(["launch","countdown","battle","replay"].includes(screen))setPaused(true);
  byId("modal-root")!.innerHTML=`<div class="modal-backdrop"><section class="help-modal device-check" role="dialog" aria-modal="true" aria-labelledby="device-title">${btn("×","close-modal","close-button",'aria-label="關閉裝置檢查"')}<div class="eyebrow">DEVICE CHECK</div><h2 id="device-title">手機與音訊檢查</h2><p>先開始紀錄，再繼續對戰。僅統計前景中未暫停的對戰；每分鐘保留幀率摘要，方便比較長時間表現。</p><pre id="device-check-summary"></pre><div class="device-actions">${btn(deviceLog.running?"停止紀錄":"開始新紀錄","device-record","primary")}${btn("匯出檢查紀錄","device-export","secondary")}${btn("恢復音訊","audio-recover","secondary")}${btn("測試聲音","device-tone","secondary")}</div><output id="device-tone-status" aria-live="polite"></output><p>實機項目請依實際聽感與操作勾選，不會自動判定通過。發熱請在連玩15分鐘後檢查。</p><div class="device-cases">${Object.entries(DEVICE_CASES).map(([key,label])=>`<label>${label}<select data-device-case="${key}" aria-label="${label}">${[["untested","未測試"],["pass","通過"],["fail","異常"]].map(([value,text])=>`<option value="${value}" ${deviceLog.checks[key as keyof typeof DEVICE_CASES]===value?"selected":""}>${text}</option>`).join("")}</select></label>`).join("")}</div><p class="muted">紀錄每5秒及切換背景時保存於此瀏覽器；開始新紀錄會取代保存內容。重開後可匯出保存紀錄，不會自動續錄。內容含瀏覽器、資源數與最近音訊事件，不含戰績或錄音。瀏覽器無法量測手機溫度。</p></section></div>`;
  const panel=byId('device-check-summary')!;
  panel.insertAdjacentHTML('afterend',`<p id="device-draft-status"></p><div class="device-actions">${btn('匯出保存紀錄','device-draft-export','secondary',savedDeviceDraft?'':'disabled')}${btn('清除保存紀錄','device-draft-clear','secondary',savedDeviceDraft&&!deviceLog.running?'':'disabled')}</div>`);
  document.body.classList.add("modal-open");updateDeviceCheck();byId("modal-root")!.querySelector<HTMLButtonElement>("button")?.focus();
}
function deviceReport():DeviceReport{return {...deviceLog.report(performance.now()),userAgent:navigator.userAgent,viewport:{width:innerWidth,height:innerHeight,pixelRatio:devicePixelRatio},audio:sound.diagnostics()};}
function saveDeviceDraft(){
  if(!deviceLog.hasRecord)return;const report=deviceReport();
  deviceDraftFailed=!deviceDraft.save(report);deviceDraftAt=performance.now();
  if(!deviceDraftFailed)savedDeviceDraft=deviceDraft.load();
}
function exportDeviceReport(report:object){
  const url=URL.createObjectURL(new Blob([JSON.stringify({...report,exportedAt:new Date().toISOString()},null,2)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download=`spinforge-device-${new Date().toISOString().slice(0,10)}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function updateDeviceCheck(){
  const panel=byId("device-check-summary");if(!panel)return;
  const r=deviceLog.report(performance.now()),audio=sound.diagnostics(),seconds=(ms:number)=>Math.floor(ms/1000)+"秒";
  const draftStatus=byId('device-draft-status');
  if(draftStatus)draftStatus.textContent=deviceDraftFailed?'無法保存到此瀏覽器，請直接匯出檢查紀錄。':savedDeviceDraft?`上次保存：${new Date(savedDeviceDraft.savedAt).toLocaleString()} · v${savedDeviceDraft.report.version} · ${seconds(savedDeviceDraft.report.elapsedMs)}${savedDeviceDraft.interrupted?' · 當時尚未停止，重開後視為已中止':''}`:'尚無保存紀錄。';
  const exportSaved=document.querySelector<HTMLButtonElement>('[data-action=device-draft-export]'),clearSaved=document.querySelector<HTMLButtonElement>('[data-action=device-draft-clear]');
  if(exportSaved)exportSaved.disabled=!savedDeviceDraft;if(clearSaved)clearSaved.disabled=!savedDeviceDraft||deviceLog.running;
  const audioState=({running:audio.ready?"運作中":"等待恢復",suspended:"已暫停",interrupted:"中斷中",closed:"已關閉",unavailable:"此瀏覽器未提供",["not-started"]:"尚未啟用"} as Record<string,string>)[audio.state]??audio.state;
  panel.textContent=`${r.running?"紀錄中":deviceLog.hasRecord?"已停止":"尚未紀錄"} · 經過 ${seconds(r.elapsedMs)}\n有效對戰 ${seconds(r.activeMs)} · ${r.frames} 幀\n平均 ${r.fps?.toFixed(1)??"—"} FPS · 近期 ${r.recentFps?.toFixed(1)??"—"} FPS\n95% 幀間隔 ${r.p95AtLeast1000Ms?"≥ 1000":"≤ "+(r.p95FrameMs??"—")} ms\n幾何 ${r.gpu?.geometries??"—"} · 貼圖 ${r.gpu?.textures??"—"} · 程式 ${r.gpu?.programs??"—"}\nJS記憶體 ${r.heapBytes===null?"此瀏覽器未提供":"約 "+(r.heapBytes/1048576).toFixed(1)+" MB"}\n音訊 ${audioState} · 聲源 ${audio.sources} · 配樂 ${Math.round(audio.musicVolume*100)}%${audio.muted?" · 靜音":""}`;
}
function help() {
  byId("modal-root")!.innerHTML =
    `<div class="modal-backdrop"><section class="help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title">${btn("×", "close-modal", "close-button", 'aria-label="關閉規則"')}<div class="eyebrow">HOW TO PLAY</div><h2 id="help-title">三顆王牌，先搶四分。</h2><ol><li>各選三顆不同戰刃，排定先鋒、中堅、大將。</li><li>設定落點、傾角與內外切方向，在黃綠最佳區鎖定蓄力。1P 用 A / S / D 與空白鍵；2P 用方向鍵與 Enter。</li><li>交戰中可進行三次節奏應援：1P空白鍵、2P Enter或各自的觸控按鍵，白線接近中央綠區時按下。完美、合拍與偏差會給予不同長度的短暫抓軌輔助，每次冷卻四秒。靠近齒軌再用更有效，低轉速無法使用；不補充轉速，也不直接決定勝負。舊戰績保留原本的一次呼喊規則。</li><li>單場以 1× 模擬時間計算，維持 15–40 秒。前 15 秒保留最低 3% 轉速、40% 鎖扣與盤緣保護，碰撞仍會削弱狀態；30 秒後增加雙方耗轉，由場上狀態決勝。舊重播沿用原規則。</li><li>攻擊型擅長外圈追擊；防禦型守中反擊；持久型低速巡航與傳能；平衡型依傾角與軸心接觸改變攻守路徑。出口與畫面護牆開口一致，重擊與齒軌衝刺能將對手送出盤外。</li><li>旋轉終結 1 分、越界與爆裂 2 分、極限終結 3 分。雙方同時終結重打。</li><li>三場後依原順序循環，先得 4 分獲勝。戰績可備份並重播。</li></ol><p>發射力量決定初始能量；傾角與內外切方向改變姿態和路徑。運氣只小幅影響效率（±3%）、方向（±2°）和摩擦（±2%），相同種子可重現，不抽籤決勝。數值是遊戲平衡設定；相性由模擬表現產生。Beyblade 與型號名稱屬原權利人；本作為非官方粉絲作品，產品圖片來自 BeyGear 與 Takara Tomy，3D 側面為近似模型，聲音為原創合成。</p>${btn("裝置檢查", "device-check", "secondary")}${btn("準備好了 →", "close-modal", "primary")}</section></div>`;
  document.body.classList.add("modal-open");
  byId("modal-root")!.querySelector<HTMLButtonElement>("button")?.focus();
}
function askExit() {
  if (screen === "replay") {
    screen = "stats";
    replay = null;
    replayMatch = null;
    stats();
    return;
  }
  setPaused(true);
  byId("modal-root")!.innerHTML =
    `<div class="modal-backdrop"><section class="help-modal" role="dialog" aria-modal="true" aria-labelledby="exit-title"><h2 id="exit-title">離開這場對戰？</h2><p>未完成的對戰不會寫入戰績。</p><div class="center-actions">${btn("繼續對戰", "cancel-exit", "primary")}${btn("離開對戰", "confirm-exit", "secondary")}</div></section></div>`;
  document.body.classList.add("modal-open");
  byId("modal-root")!.querySelector<HTMLButtonElement>("button")?.focus();
}
function setPaused(value: boolean) {
  if(value&&!paused){pauseStarted=performance.now();if(screen==="countdown"||launchCountdown.cue===0)launchCountdown.freeze(pauseStarted);}
  if(value){deviceLog.frame(performance.now(),false);clearPlayerTouch();sound.update(battle,false,null);}
  if (!value && paused) {
    const elapsed = performance.now() - pauseStarted;
    if (screen === "countdown" || launchCountdown.cue===0) launchCountdown.shift(elapsed);
    if (finishStart) finishStart += elapsed;
    lastFrame = performance.now();
  }
  if (value && !paused) {
    pausedFinishAnimations = byId("battle-message")?.getAnimations({subtree:true}).filter(a => a.playState === "running") ?? [];
    pausedFinishAnimations.forEach(a => a.pause());
  } else if (!value && paused) {
    pausedFinishAnimations.forEach(a => { if (a.playState === "paused") a.play(); });
    pausedFinishAnimations = [];
  }
  paused = value;
  updateSupportHud();
  const practiceSelect=byId('practice-bey')as HTMLSelectElement|null;if(practiceSelect)practiceSelect.disabled=value||locked[0];
  const overlay = byId("pause-overlay");
  if (overlay) {overlay.hidden = !paused;overlay.querySelector('button')!.textContent=screen==='replay'&&replayComplete?'從頭重播 →':'繼續對戰 →';}
  const p = byId("pause-button");
  if (p) p.textContent = paused ? screen==='replay'&&replayComplete?"從頭重播":"繼續" : "暫停";
}
function togglePause(){
  replayScrubbing=false;
  if(screen==='replay'&&paused&&replayComplete)seekReplay(0);
  setPaused(!paused);
}
function startReplay(id: string, index: number) {
  practiceId=null;
  const m =
    profile.recent.find((m) => m.id === id) ??
    (match?.id === id ? match : null);
  if (!m) return;
  const r = m.rounds[index];
  if (!r) return;
  try{replayIndex=replayMoments(r);}catch{toast('無法定位此重播，原有紀錄未變更。');return;}
  replayScrubbing=false;replayComplete=false;
  replay = r;
  replayMatch = m;
  match = { ...m, slot: r.slot };
  historyId = m.id;
  inputs = r.inputs;
  screen = "replay";
  paused = false;
  processed = false;
  finishStart = 0;
  accumulator = 0;
  battle = createBattle(
    getBey(r.beys[0]),
    getBey(r.beys[1]),
    r.inputs,
    r.seed,
    r.engineVersion ?? 1,
  );
  battle.supportVersion=r.supportVersion;
  previousPoses = capturePoses(battle);
  arena?.setBeys(r.beys.map(getBey));
  renderArena();
}
app.addEventListener("input", (e) => {
  const input = e.target as HTMLInputElement;
  if (input.id !== "music-volume") return;
  sound.unlock();
  sound.setMusicVolume(Number(input.value) / 100);
  const label = document.getElementById("music-volume-label");
  if (label) label.textContent = `${Math.round(sound.volume * 100)}%`;
});
app.addEventListener("click", (e) => {
  const target = (e.target as HTMLElement).closest<HTMLElement>(
    "[data-action]",
  );
  if (!target || target.hasAttribute("disabled")) return;
  const a = target.dataset.action;
  const v = target.dataset.value;
  if(a!=="audio-recover")sound.unlock();
  if (
    ["home", "play", "catalog", "stats"].includes(a ?? "") &&
    ["launch", "countdown", "battle"].includes(screen)
  ) {
    askExit();
    return;
  }
  switch (a) {
    case "home":
      home();
      break;
    case "play":
      startTeam();
      break;
    case "practice":startPractice();break;
    case "quick-battle":
      quickBattle();
      break;
    case "catalog":
      catalog();
      break;
    case "stats":
      stats();
      break;
    case "mode":
      mode = v as Mode;
      home();
      break;
    case "difficulty":
      difficulty = v as Difficulty;
      home();
      break;
    case "device-check":deviceCheck();break;
    case "device-record":
      if(deviceLog.running){deviceLog.stop(performance.now());saveDeviceDraft();target.textContent="開始新紀錄";updateDeviceCheck();}
      else{deviceLog.start(performance.now());deviceSampleAt=0;saveDeviceDraft();closeModal();}
      break;
    case 'device-draft-clear':
      if(!deviceLog.running){deviceDraftFailed=!deviceDraft.clear();if(!deviceDraftFailed)savedDeviceDraft=null;updateDeviceCheck();}break;
    case 'device-draft-export':
      if(savedDeviceDraft)exportDeviceReport({...savedDeviceDraft.report,draft:{savedAt:savedDeviceDraft.savedAt,interrupted:savedDeviceDraft.interrupted}});break;
    case "device-tone":{
      const audio=sound.diagnostics(),status=byId("device-tone-status");
      if(audio.ready&&!audio.muted)sound.tone(440,.15,"sine",.15);
      if(status)status.textContent=audio.muted?"目前靜音，請先開啟音效。":audio.ready?"已送出短測試音，請依實際聽感勾選。":"音訊尚未恢復，請按恢復音訊後再試。";
      break;
    }
    case "device-export":{
      exportDeviceReport(deviceReport());break;
    }
    case "audio-recover":
      sound.recoverAudio();updateAudioStatus();
      break;
    case "sound":
      sound.toggle();updateAudioStatus();
      target.textContent = sound.muted ? "音效 關" : "音效 開";
      break;
    case "help":
      if (["battle", "countdown", "launch", "replay"].includes(screen))
        setPaused(true);
      help();
      break;
    case "line":
      filter.line = v!;
      if (screen === "team") renderTeam();
      else catalog();
      break;
    case "detail":
      showDetail(target.dataset.id!);
      break;
    case "model-side":
    case "model-bottom":
      if (arena) arena.pitch = a === "model-side" ? 0.1 : -0.5;
      break;
    case "model-explode":
      if (arena) {
        arena.exploded = !arena.exploded;
        target.setAttribute("aria-pressed", String(arena.exploded));
        target.textContent = arena.exploded ? "組合視圖" : "三段拆解";
        arena.renderer.domElement.dataset.assembly = arena.exploded
          ? "exploded"
          : "assembled";
      }
      break;
    case "close-up":
      if (arena) {
        arena.closeUp = !arena.closeUp;
        target.setAttribute("aria-pressed", String(arena.closeUp));
      }
      break;
    case "fullscreen":
      if (!app.requestFullscreen) {
        toast("此瀏覽器暫不支援全螢幕，已使用放大對戰版面。");
        break;
      }
      (document.fullscreenElement
        ? document.exitFullscreen()
        : app.requestFullscreen()
      ).catch(() => toast("無法切換全螢幕，仍可使用放大對戰版面。"));
      break;
    case "close-modal":
      closeModal();
      break;
    case "quick":
      teams[teamPlayer] = ["attack", "defense", "stamina"].map((t) =>
        BEYS.find((b) => b.type === t)!,
      );
      renderTeam(true);
      break;
    case "random-team":
      if(screen!=="team")break;
      teams[teamPlayer]=randomTeam(crypto.getRandomValues(new Uint32Array(1))[0]);
      renderTeam(true);
      break;
    case "select": {
      const b = getBey(target.dataset.id!),
        t = teams[teamPlayer],
        i = t.findIndex((v) => v.id === b.id);
      if (i >= 0) t.splice(i, 1);
      else if (t.length < 3 && !t.some((v) => v.blade === b.blade)) t.push(b);
      renderTeam(true);
      break;
    }
    case "move": {
      const i = Number(target.dataset.index),
        j = i + Number(target.dataset.direction),
        t = teams[teamPlayer];
      if (j >= 0 && j < t.length) [t[i], t[j]] = [t[j], t[i]];
      renderTeam(true);
      break;
    }
    case "confirm-team":
      confirmTeam();
      break;
    case "handoff":
      teamPlayer = 1;
      renderTeam();
      break;
    case "begin-match":
      beginMatch();
      break;
    case "angle-step":{
      const p=Number(target.dataset.player),delta=Number(v);
      if((p===0||p===1)&&(delta===-1||delta===1))setLaunchAngle(p,inputs[p].angle+delta);
      break;
    }
    case "direction":
    case "lane": {
      const p = Number(target.dataset.player);
      if (locked[p] || paused || screen !== "launch") break;
      if(a==="direction")inputs[p].direction=Number(v) as -1|0|1;
      else inputs[p].lane=Number(v);
      const group = target.parentElement!;
      group
        .querySelectorAll("button")
        .forEach((b) => {b.classList.remove("selected");if(a==="direction")b.setAttribute("aria-pressed","false");});
      target.classList.add("selected");
      if(a==="direction")target.setAttribute("aria-pressed","true");
      break;
    }
    case "lock":
      lock(Number(target.dataset.player) as 0 | 1);
      break;
    case "shout":
      if (screen === "battle" && !paused && battle) {
        const p=Number(target.dataset.player);
        if((p===0||p===1)&&(p===0||match?.mode==='local')&&(launchCountdown.cue!==0||launchCountdown.started))useShout(p);
      }
      break;
    case "pause":
      togglePause();
      break;
    case "skip-highlight":
      skipHighlight();
      break;
    case "speed":
      speed = speed === 1 ? 2 : speed === 2 ? 4 : 1;
      target.textContent = speed + "×";
      break;
    case "next-round":
      prepareRound();
      break;
    case "rematch":
      if (match) {
        teams = match.teams.map((t) => t.map(getBey));
        mode = match.mode;
        difficulty = match.difficulty;
        beginMatch();
      }
      break;
    case "exit":
      askExit();
      break;
    case "cancel-exit":
      closeModal();
      setPaused(false);
      break;
    case "confirm-exit":
      closeModal();
      home();
      break;
    case "stats-mode":
      statsMode = v as Mode;
      stats();
      break;
    case "export": {
      const blob = new Blob([exportProfile(profile)], {
          type: "application/json",
        }),
        url = URL.createObjectURL(blob),
        link = document.createElement("a");
      link.href = url;
      link.download = `spinforge-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      break;
    }
    case "cancel-import":closeModal();break;
    case "confirm-import":void confirmImport(target);break;
    case "replay-moment":seekReplay(Number(v));break;
    case "replay-view":
      if(screen==='replay'&&arena&&['auto','top','side'].includes(v!)){arena.setReplayView(v as 'auto'|'top'|'side');target.parentElement!.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===target)));}break;
    case "import":
      (byId("backup-file") as HTMLInputElement).click();
      break;
    case "replay":
      startReplay(target.dataset.match!, Number(target.dataset.index));
      break;
  }
});
app.addEventListener("input", (e) => {
  const el = e.target as HTMLInputElement;
  if(el.id==='replay-seek'){setPaused(true);replayScrubbing=true;byId('replay-position')!.textContent=Number(el.value).toFixed(1)+' / '+replayIndex!.duration.toFixed(1)+' 秒';}
  if (el.id === "search") {
    filter.query = el.value;
    byId("catalog-list")!.innerHTML = cards();
  }
  if (el.dataset.angle !== undefined) {
    const p = Number(el.dataset.angle);
    if(p===0||p===1)setLaunchAngle(p,Number(el.value));
  }
});
app.addEventListener("change", async (e) => {
  const el = e.target as HTMLInputElement;
  if(el.id==='replay-seek'){seekReplay(Number(el.value));return;}
  if(el.id==='practice-bey'){if(practiceId&&screen==='launch'&&!paused)startPractice(el.value);return;}
  if(el.dataset.deviceCase){deviceLog.setCheck(el.dataset.deviceCase,el.value);saveDeviceDraft();updateDeviceCheck();return;}
  if(el.dataset.direction!==undefined){
    const p=Number(el.dataset.direction);
    if(screen==="launch"&&!paused&&!locked[p]&&[-1,0,1].includes(Number(el.value)))inputs[p].direction=Number(el.value) as -1|0|1;
  }
  if (el.id === "type-filter" || el.id === "sort") {
    if (el.id === "sort") filter.sort = el.value;
    else filter.type = el.value;
    byId("catalog-list")!.innerHTML = cards();
  }
  if (el.id === "backup-file" && el.files?.[0]&&!importSaving) {
    const file=el.files[0],request=++importRead;el.value='';
    try{if(file.size>2_000_000)throw new Error('備份檔上限為 2 MB');const imported=parseBackup(await file.text());if(request===importRead&&screen==='stats')importPreview(file.name,imported);}
    catch(err){if(request===importRead)toast(err instanceof Error?err.message:'無法讀取備份，原有戰績未變更。');}
  }
});
document.addEventListener("keydown", (e) => {
  const modal =
    byId("modal-root")?.querySelector<HTMLElement>('[role="dialog"]');
  if (modal) {
    if(importSaving&&(e.key==='Escape'||e.key==='Tab')){e.preventDefault();return;}
    if (e.key === "Escape") {
      e.preventDefault();
      closeModal();
    }
    if (e.key === "Tab") {
      const focus = [
        ...modal.querySelectorAll<HTMLElement>("button,a,input,select"),
      ];
      if (!focus.length) return;
      const first = focus[0],
        last = focus.at(-1)!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    return;
  }
  if((e.target as HTMLElement).closest('#battle-controls[data-mode="local"] button')&&(e.code==="Space"||e.key==="Enter"))return;
  if ((e.target as HTMLElement).matches("input,select,textarea") || e.repeat)
    return;
  if (e.key !== "Escape" && (e.target as HTMLElement).closest(".music-controls,#audio-notice,.replay-controls"))
    return;
  if (screen === "launch") {
    const mapping: Record<string, [number, number]> = {
      a: [0, 0],
      s: [0, 1],
      d: [0, 2],
      ArrowLeft: [1, 0],
      ArrowDown: [1, 1],
      ArrowRight: [1, 2],
    };
    const m = mapping[e.key];
    if (m && (m[0] === 0 || match?.mode === "local")) {
      e.preventDefault();
      document
        .querySelector<HTMLButtonElement>(
          `[data-action="lane"][data-player="${m[0]}"][data-value="${m[1]}"]`,
        )
        ?.click();
    }
    if (e.code === "Space") {
      e.preventDefault();
      lock(0);
    }
    if (e.key === "Enter" && match?.mode === "local") {
      e.preventDefault();
      lock(1);
    }
  } else if (screen === "battle" && (e.code === "Space" || e.key === "Enter")) {
    e.preventDefault();
    const p = e.code === "Space" ? 0 : 1;
    if (p === 0 || match?.mode === "local") byId(`shout-${p}`)?.click();
  }
  if (
    e.key === "Escape" &&
    ["launch", "battle", "countdown", "replay"].includes(screen)
  )
    togglePause();
});
function pauseForBackground(){
  deviceLog.frame(performance.now(),false);
  sound.setBackground(true);
  if(["battle","launch","countdown","replay"].includes(screen))setPaused(true);
  if(deviceLog.running)saveDeviceDraft();
}
document.addEventListener("visibilitychange",()=>{if(document.hidden)pauseForBackground();else sound.setBackground(false);});
window.addEventListener("pagehide",pauseForBackground);
window.addEventListener("pageshow",()=>{if(!document.hidden)sound.setBackground(false);});
document.addEventListener("touchend",e=>{if(e.isTrusted)sound.unlock();},{passive:true});
document.addEventListener("keydown",e=>{if(e.isTrusted&&!e.repeat)sound.unlock();},true);
document.addEventListener("fullscreenchange", () => {
  const button = document.querySelector('[data-action="fullscreen"]');
  if (button)
    button.textContent = document.fullscreenElement ? "退出全螢幕" : "全螢幕";
});
function updateHud() {
  if (!battle) return;
  battle.tops.forEach((t, p) => {
    const rpm = byId(`rpm-${p}`),
      burst = byId(`burst-${p}`),
      bar = byId(`rpm-bar-${p}`),
      bb = byId(`burst-bar-${p}`);
    if (rpm) rpm.textContent = Math.round(t.rpm * 100) + "%";
    if (burst) burst.textContent = Math.max(0, Math.round(t.burst)).toString();
    if (bar) bar.style.transform = `scaleX(${Math.max(0, Math.min(1, t.rpm))})`;
    if (bb)
      bb.style.transform = `scaleX(${Math.max(0, Math.min(1, t.burst / t.bey.stats.burst))})`;
  });
  const timer = byId("battle-time");
  const timeText=battle.time.toFixed(1)+" 秒";
  if (timer&&timer.textContent!==timeText) timer.textContent=timeText;
  const phase = byId("battle-phase");
  const phaseText=(battle.version ?? 1) < 3 ? "舊版規則重播" : battle.time < 15 ? "開場穩定期 · 15 秒解除" : battle.time <= 30 ? "自由交戰" : "末段耗轉";
  if (phase&&phase.textContent!==phaseText) phase.textContent=phaseText;
}
function frame(time: number) {
  const realDt = Math.max(0, Math.min(0.25, (time - lastFrame) / 1000 || 0));
  lastFrame = time;
  now = time;
  const active = (screen === "battle" || screen === "replay") && !paused && (screen!=="battle"||launchCountdown.cue!==0||launchCountdown.started);
  if (screen === "launch" && !paused)
    for (const p of [0, 1]) {
      if (!locked[p]) {
        const bar = byId(`charge-${p}`);
        if (bar) bar.style.left = chargePhase(p) * 100 + "%";
      }
    }
  if (!paused && (screen === "countdown" || screen === "battle" && launchCountdown.cue===0)) {
    const action=launchCountdown.step(time,cue=>sound.countdownReady?sound.countdown(cue,launchCountdown.progress(time)>=2.45):null);
    if(action==='show'){
      if(launchCountdown.cue===0)startBattle();
      else{const msg=byId('battle-message')!,cue=launchCountdown.cue;msg.dataset.count=String(cue);msg.innerHTML=`<i class="count-ring" aria-hidden="true"></i><strong class="count-beat">${cue}</strong><span>READY TO LAUNCH</span>`;}
    }
    const launchAge=launchCountdown.takeLaunch(time);
    if(launchAge!==null&&battle){
      const msg=byId('battle-message')!;msg.dataset.launchAge=String(launchAge);msg.classList.remove('awaiting-launch');msg.insertAdjacentHTML('afterbegin','<i class="launch-streaks" aria-hidden="true"></i>');
      msg.getAnimations({subtree:true}).forEach(a=>a.currentTime=launchAge*1000);arena?.launch(battle,launchAge,realDt);
    }
  }
  if (active && battle) {
    if (!battle.result) {
      accumulator += realDt * speed * (arena?.playbackScale ?? 1);
      while (accumulator >= DT && !battle.result) {
        if (replay) {
          for (const p of [0, 1] as const)
            if (replay.shouts[p].includes(battle.tick)){if(battle.supportVersion===1)useShout(p);else shout(battle,p);}
        } else if (
          match?.mode === "cpu" &&
          match.difficulty === "hard" &&
          (battle.supportVersion===1?shouldSupport(battle,1):battle.time>5&&!battle.tops[1].shouted&&Math.hypot(battle.tops[1].x,battle.tops[1].z)>2.5)
        )
          {if(battle.supportVersion===1)useShout(1);else shout(battle,1);}
        capturePoses(battle, previousPoses);
        stepBattle(battle);
        if(!replay)highlightRecorder.record(battle);
        for (const event of battle.events) {
          const dashHit=arena?.event(event,battle) ?? false;
          sound.event(event,dashHit,undefined,battle);
          if (event.type === "dash") {
            if(battle.supportVersion===1&&battle.time<battle.tops[event.player].boostUntil){const feedback=byId(`support-feedback-${event.player}`);if(feedback)feedback.textContent='應援期間觸發極限衝刺！';}
            const msg = byId("battle-message");
            if (msg) {
              const top=battle.tops[event.player];
              msg.innerHTML = `<span class="dash-message">XTREME DASH<small>${event.player+1}P ${SPIN[top.bey.spin].arrow} ${SPIN[top.bey.spin].label} · ${safe(top.bey.bit)}</small></span>`;
              dashMessageUntil=battle.time+.65;
            }
          }
        }
        accumulator -= DT;
      }
      if(!battle.result&&battle.time>=dashMessageUntil) byId("battle-message")?.querySelector(".dash-message")?.remove();
      if(battle.time>=1.1&&launchCountdown.cue===null)byId("battle-message")?.querySelectorAll(".shoot,.launch-streaks").forEach(el=>el.remove());
      if (battle.result || time - lastHudTime >= 100) {
        updateHud();
        lastHudTime = time;
      }
    }
    if (battle.result && !processed) {
      processed = true;
      finishStart = time;
      const finishRate=arena?.finish(battle) ?? 1;
      const r = battle.result, f = FINISH[r.finish];
      sound.finish(r,finishRate,false,0,battle,arena?.finishBeat);
      const winnerLabel = r.winner === 0 ? "1P" : match?.mode === "cpu" ? "CPU" : "2P";
      const kind = r.winner === null ? "draw" : r.finish;
      const before = match?.scores ?? [0, 0], after = scorePreview(r, before);
      const message = byId("battle-message")!;
      message.classList.add("finish-overlay");
      message.dataset.finish = kind;
      message.style.setProperty("--finish-color", FINISH_COLORS[kind]);
      message.innerHTML = `<div class="finish-card"><span class="eyebrow">${r.winner === null ? "DOUBLE FINISH / DRAW" : "ROUND DECIDED"}</span><strong class="finish-text">${r.winner === null ? "DRAW" : f.en}</strong><span class="finish-subtitle">${r.winner === null ? "雙方同時終結・本場重打" : f.label}</span><div class="finish-victor">${r.winner === null ? "保持原出場順序" : `<b>${winnerLabel} WIN</b><span>${safe(battle.tops[r.winner].bey.zhName)}</span><em>+${r.points}</em>`}</div>${practiceId?'<p class="finish-score">發射練習・不計入戰績</p>':replay ? '<p class="finish-score">對戰重播・不計入戰績</p>' : `<div class="finish-score"><span>比分</span><b>${before[0]} : ${before[1]}</b><i>→</i><strong>${after[0]} : ${after[1]}</strong></div>`}</div>`;
    }
    if(highlight) {
      const frame=highlight.advance(realDt);
      highlightMotionDt=frame.motionDt;
      arena?.trackHighlight(frame.hold,frame.impact);
      const target=frame.phase==="finish"?arena?.models[1-battle.result!.winner!]?.position:frame.hold==="impact"?frame.impact:null;
      const pan=arena&&target?arena.soundPan(target.x,target.z):0;
      sound.setReplay(frame.hold==="impact"?"impact":frame.hold==="finish"?"decision":frame.phase==="finish"?"finish":"tracking",pan,frame.impact?.dashPlayer!=null);
      for(const event of frame.events){const dashHit=arena?.event(event,frame.battle,event.dashPlayer)??false;sound.event(event,dashHit,arena?.soundPan(event.x,event.z),frame.battle);}
      if(frame.phase==="finish"&&!highlightFinishing){
        highlightFinishing=true;arena?.showHighlightFinish(frame.battle);
        const shot=byId("highlight-shot");if(shot)shot.textContent="終結追蹤鏡位 · 落盤慢動作";
      }
      if(frame.phase==="finish"&&frame.hold!=="finish"&&!highlightFinishSound){highlightFinishSound=true;sound.finish(frame.battle.result!,HIGHLIGHT_RATE,true,pan,frame.battle,arena?.finishBeat);}
      const moment=byId("highlight-moment"),label=highlightPrompt(battle.result!.finish,frame.hold,frame.phase==="finish",frame.impact?.dashPlayer!=null);
      if(moment&&moment.textContent!==label)moment.textContent=label;
      const panel=byId("highlight-panel"),momentState=frame.hold??"";
      if(panel&&panel.dataset.moment!==momentState)panel.dataset.moment=momentState;
      const progress=byId("highlight-progress");if(progress)progress.style.transform=`scaleX(${frame.progress})`;
      if(frame.done)skipHighlight();
    }
    if ((screen==="battle"||screen==="replay") && battle.result && processed && !highlight && time - finishStart > 2300) {
      if (replay) {
        const r = replay;
        const same = JSON.stringify(battle.result) === JSON.stringify(r.result);
        toast(
          same
            ? "重播完成，結果與原對戰一致。"
            : "重播完成；模擬版本可能與原始紀錄不同。",
        );
        replayComplete=true;setPaused(true);
      } else if(!highlightShown) {
        highlightShown=true;
        if(!beginHighlight())roundEnded();
      } else roundEnded();
    }
  }
  if (!document.hidden&&(!paused||arena?.needsRender)&&((arena && byId("stage")?.isConnected) || detailId))
    arena?.draw(
      paused ? 0 : highlight?highlightMotionDt*HIGHLIGHT_RATE:realDt,
      detailId
        ? null
        : ["countdown", "battle", "replay"].includes(screen)
          ? highlight?.battle ?? battle
          : null,
      highlight?[]:previousPoses,
      highlight||battle?.result ? 1 : accumulator / DT,
      screen === "countdown"
        ? launchCountdown.progress(paused ? pauseStarted : time)
        : null,
      paused?0:realDt,
    );
  updateSupportHud();
  sound.update(
    highlight?.battle ?? battle,
    active && (highlight?!highlight.battle.result:!battle?.result),
    musicFor({ screen, paused, hidden: document.hidden,
      finished: !!battle?.result,
      matchPoint: !!match && Math.max(...match.scores) >= 3 }),
    !paused&&(screen==='countdown'||screen==='battle'&&launchCountdown.cue===0),
    screen==="battle"||screen==="replay"?arena?.friction??null:null,
  );
  if(time-audioUiAt>=200){audioUiAt=time;updateAudioStatus();}
  deviceLog.frame(time,!paused&&!document.hidden&&!!arena&&(screen==="battle"||screen==="replay"));
  if(time-deviceSampleAt>=1000){
    deviceSampleAt=time;
    if(deviceLog.running){
      const info=arena?.renderer.info,canvas=arena?.renderer.domElement,heap=(performance as Performance&{memory?:{usedJSHeapSize:number}}).memory;
      deviceLog.sample(info&&canvas?{geometries:info.memory.geometries,textures:info.memory.textures,programs:info.programs?.length??0,drawCalls:info.render.calls,triangles:info.render.triangles,pixels:canvas.width*canvas.height}:null,heap?.usedJSHeapSize??null);
      if(time-deviceDraftAt>=5000)saveDeviceDraft();
    }
    updateDeviceCheck();
  }
  if(time-replayHudAt>=100){replayHudAt=time;updateReplayPosition();}
  requestAnimationFrame(frame);
}
home();
requestAnimationFrame(frame);
loadProfile()
  .then((p) => {
    profile = p;
    if (screen === "home") home();
  })
  .catch(() => {
    persisted = false;
    if (screen === "home") home();
    toast("本機儲存暫不可用。仍可遊玩，結束後請匯出戰績備份。");
  });
