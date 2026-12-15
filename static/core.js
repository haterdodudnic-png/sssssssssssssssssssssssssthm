/* U.A.N · núcleo: utilidades, API, tempo real (SSE), modais, login, casca e rotas */
const $ = (s, e = document) => e.querySelector(s);
const $$ = (s, e = document) => [...e.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const VER = '<span class="ver" title="Verificado">✔</span>';
const isMobile = () => matchMedia("(max-width:760px)").matches;
const av = (n, cls = "", img = "") => img ? `<div class="av ${cls}"><img src="${esc(img)}" alt="" loading="lazy"></div>` : `<div class="av ${cls}">${esc((n || "?")[0]).toUpperCase()}</div>`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const mmss = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s % 60).padStart(2, "0"); };
function ago(t) {
  const s = Date.now() / 1000 - t;
  if (s < 60) return "agora"; if (s < 3600) return Math.floor(s / 60) + " min";
  if (s < 86400) return Math.floor(s / 3600) + " h"; return Math.floor(s / 86400) + " d";
}
function h(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; }

let me = null, cfg = {}, rtc = {};
const bus = {};
const on = (ev, fn) => ((bus[ev] ||= []).push(fn), fn);
const off = (ev, fn) => { bus[ev] = (bus[ev] || []).filter(f => f !== fn); };
const emit = (ev, d) => (bus[ev] || []).slice().forEach(f => { try { f(d); } catch (e) { console.error(ev, e); } });
let pageCleanups = [];
const pageOn = (ev, fn) => { on(ev, fn); pageCleanups.push(() => off(ev, fn)); };

function toast(msg, kind = "") {
  let box = $("#toasts"); if (!box) { box = h('<div id="toasts" role="status" aria-live="polite"></div>'); document.body.append(box); }
  const t = h(`<div class="toast ${kind}"></div>`); t.textContent = msg; box.append(t); setTimeout(() => t.remove(), 4200);
}

/* ---------------- API ---------------- */
async function api(path, method = "GET", body, _x, opt = {}) {
  const r = await fetch("/api" + path, {method, headers: body && !(body instanceof FormData) ? {"Content-Type": "application/json"} : {}, body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined});
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) { if (!opt.quiet && me) { me = null; es?.close(); boot(); } throw d; }
  if (!r.ok) throw d;
  return d;
}
const apiQ = (p, m, b) => api(p, m, b, null, {quiet: true});
const needMember = () => { if (me) return true; boot(); return false; };

/* ---------------- tempo real ---------------- */
let es, wasLive = false;
const EVENTS = ["hello", "feed.new", "post.deleted", "post.likes", "post.comments", "chat.msg", "media.ready", "call.incoming", "call.cancelled", "call.state", "call.signal", "call.ended",
  "call.answered_elsewhere", "rooms.changed", "room.roster", "room.ended", "room.kicked", "room.invited", "room.hand", "room.invite_speaker", "room.forced_mute",
  "room.react", "room.chat", "room.signal"];
function connectEvents() {
  es?.close(); es = new EventSource("/api/events");
  EVENTS.forEach(n => es.addEventListener(n, e => emit(n, JSON.parse(e.data))));
  es.onopen = () => setLive(true);
  es.onerror = () => { setLive(false); fetch("/api/gate").then(r => r.json()).then(g => { if (me && g.stage !== "in") { me = null; es.close(); boot(); } }).catch(() => { }); };
}
function setLive(v) { $$(".live").forEach(d => d.classList.toggle("on", v)); if (v && wasLive) emit("reconnected"); wasLive = true; }

/* ---------------- modais ---------------- */
let modalStack = [];
function openModal(html, {full = false, onClose} = {}) {
  let ov = $("#overlay");
  if (!ov) { ov = h('<div id="overlay" role="dialog" aria-modal="true"></div>'); document.body.append(ov); }
  const m = h(`<div class="modal ${full ? "full" : ""}"><button class="close" aria-label="Fechar">×</button>${html}</div>`);
  ov.innerHTML = ""; ov.append(m);
  const close = () => { ov.remove(); modalStack = []; onClose && onClose(); };
  m.querySelector(".close").onclick = close;
  ov.onmousedown = e => { if (e.target === ov) close(); };
  m.close = close; modalStack = [m]; return m;
}
const closeModal = () => modalStack[0]?.close();
addEventListener("keydown", e => { if (e.key === "Escape" && modalStack[0] && !$("#viewer")) closeModal(); });

/* ---------------- entrada: só login (usuário + senha). Contas são criadas pelo criador e pelos adms. ---------------- */
function gateShell(inner) {
  document.body.classList.add("gated");
  $("#root").innerHTML = `<div class="gate"><div class="gcard"><div class="gmark">U.A.N</div><div class="gname">UNIFIED ALLY NETWORK</div>${inner}</div></div>`;
}
function gateLogin() {
  gateShell(`<p class="mut">Rede privada. Entre com o usuário e a senha da sua conta.</p>
    <input id="lu" placeholder="Usuário" maxlength="20" autocapitalize="none" autocomplete="username" autocorrect="off" spellcheck="false" aria-label="Usuário">
    <input id="lp" type="password" placeholder="Senha" maxlength="72" autocomplete="current-password" aria-label="Senha">
    <div class="err" id="ge" role="alert"></div>
    <button class="btn" id="go" disabled>Entrar</button>`);
  const u = $("#lu"), p = $("#lp"), go = $("#go");
  const ready = () => { go.disabled = !u.value.trim() || !p.value; };
  const submit = async () => {
    if (go.disabled) return; go.disabled = true; $("#ge").textContent = "";
    try {
      const r = await fetch("/api/login", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({username: u.value, password: p.value})});
      const d = await r.json().catch(() => ({})); if (!r.ok) throw d;
      location.hash = "#/feed"; boot();
    } catch (e) { $("#ge").textContent = e.error || "Não foi possível entrar. Tente de novo."; p.value = ""; p.focus(); ready(); }
  };
  u.oninput = p.oninput = ready; go.onclick = submit;
  u.onkeydown = p.onkeydown = e => { if (e.key === "Enter") submit(); };
  u.focus();
}
async function logout() {
  try { await fetch("/api/logout", {method: "POST"}); } catch { }
  location.hash = ""; boot();
}

/* ---------------- casca do app ---------------- */
async function boot() {
  es?.close(); me = null;
  let stage = "login";
  try { stage = (await (await fetch("/api/gate")).json()).stage; } catch { }
  if (stage !== "in") return gateLogin();
  document.body.classList.remove("gated");
  try { cfg = await apiQ("/limits"); } catch { }
  try { me = await apiQ("/me"); } catch { me = null; }
  if (!me) return gateLogin();
  try { rtc = await apiQ("/rtc-config"); } catch { rtc = {iceServers: []}; }
  const nav = `
    <a href="#/feed" data-v="feed"><span class="ico">🏠</span>Início</a>
    <a href="#/search" data-v="search" class="only-d"><span class="ico">🔍</span>Buscar</a>
    <a href="#/reunioes" data-v="reunioes"><span class="ico">🎙</span>Reuniões</a>
    <a href="#/new" class="cta" id="newbtn"><span class="ico">＋</span><span>Postar</span></a>
    <a href="#/chats" data-v="chats"><span class="ico">✉️</span>Mensagens<span class="badge" id="ub" hidden></span></a>
    <a href="#/u/${me.username}" data-v="u"><span class="ico">${me.avatar ? `<img class="navav" src="${esc(me.avatar)}" alt="">` : "👤"}</span>Perfil</a>
    <a href="#/privacy" data-v="privacy" class="only-d"><span class="ico">🔒</span>Privacidade</a>
    ${me.role === "creator" || me.role === "admin" ? '<a href="#/admin" data-v="admin" class="only-d"><span class="ico">🛡</span>Administração</a>' : ""}
    <a href="#/sair" id="outbtn" class="only-d"><span class="ico">🚪</span>Sair</a>`;
  $("#root").innerHTML = `<div id="topbar"><b>U.A.N</b><span><span class="live" title="Tempo real"></span><button id="tsearch" aria-label="Buscar">🔍</button><button id="tpriv" aria-label="Privacidade">🔒</button>${me.role === "creator" || me.role === "admin" ? '<button id="tadm" aria-label="Administração">🛡</button>' : ""}</span></div>
   <div id="app"><nav aria-label="Principal"><div class="logo">U.A.N <span class="live" title="Conectado em tempo real"></span></div>${nav}</nav><main id="main"></main><aside id="side"></aside></div>`;
  $("#tsearch").onclick = () => location.hash = "#/search"; $("#tpriv").onclick = () => location.hash = "#/privacy"; if ($("#tadm")) $("#tadm").onclick = () => location.hash = "#/admin";
  $("#newbtn").onclick = e => { e.preventDefault(); openComposer(); };
  $("#outbtn").onclick = e => { e.preventDefault(); logout(); };
  connectEvents();
  if (!cfg._u) { cfg._u = 1; on("chat.msg", unread); }
  unread();
  sideWidgets();
  route();
}
async function unread() {
  if (!me) return;
  try { const c = await apiQ("/chats"), n = c.reduce((a, x) => a + x.unread, 0), b = $("#ub"); if (b) { b.hidden = !n; b.textContent = n; } } catch { }
}
let sideTimer;
function sideWidgets() {
  const draw = async () => {
    const box = $("#side"); if (!box) return;
    const [rooms, places] = await Promise.all([apiQ("/rooms").catch(() => []), apiQ("/places/trending").catch(() => [])]);
    if (!Array.isArray(rooms) || !Array.isArray(places)) return;
    box.innerHTML = `<div class="card"><div class="row sp"><b>🎙 Reuniões ao vivo</b><a class="mut" href="#/reunioes">ver todas</a></div>
      ${rooms.slice(0, 3).map(r => `<a class="item" href="#/reunioes" style="margin-top:10px">${av(r.host.display, "sm", r.host.avatar)}<div class="t"><b>${esc(r.title)}</b><span class="mut"><span class="lvtag">● AO VIVO</span> ${r.speaker_count + r.listeners} participando</span></div></a>`).join("") || '<div class="mut" style="margin-top:8px">Nenhuma reunião agora. Que tal abrir uma?</div>'}</div>
      <div class="card"><b>📍 Locais em alta</b>${places.map(p => `<a class="item" href="#/local/${p.id}" style="margin-top:10px"><div class="t"><b>${esc(p.name)}</b><span class="mut">${p.n} post(s) esta semana</span></div></a>`).join("") || '<div class="mut" style="margin-top:8px">Marque um local no seu próximo post.</div>'}</div>`;
  };
  draw(); on("rooms.changed", draw); clearInterval(sideTimer); sideTimer = setInterval(draw, 60000);
}

/* ---------------- rotas ---------------- */
const views = {};
function route() {
  pageCleanups.forEach(f => f()); pageCleanups = [];
  const [, v = "feed", a] = location.hash.split("/");
  $$("nav a[data-v]").forEach(x => x.classList.toggle("on", x.dataset.v === (v === "chat" ? "chats" : v === "local" || v === "trending" ? "feed" : v) && (v !== "u" || !me || decodeURIComponent(a || "") === me.username)));
  scrollTo(0, 0);
  if (v === "new") { history.replaceState(null, "", "#/feed"); return route(); }
  (views[v] || views.feed)(a && decodeURIComponent(a));
}
addEventListener("hashchange", () => { if (me) route(); });
