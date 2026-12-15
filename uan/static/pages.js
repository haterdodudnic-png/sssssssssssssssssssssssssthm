/* U.A.N · páginas: feed, perfil, busca, mensagens, privacidade, administração */
const POSTS = {};   // id -> mídia (para o visualizador)
const postHTML = p => {
  POSTS[p.id] = p.media;
  return `<article class="card post" data-pid="${p.id}"><a href="#/u/${p.username}">${av(p.display, "", p.avatar)}</a><div class="pb">
   <div class="ph"><a class="n" href="#/u/${p.username}">${esc(p.display)}${p.verified ? VER : ""}</a><span class="mut">@${p.username} · ${ago(p.created)}</span></div>
   ${p.place ? `<a class="place-tag" href="#/local/${p.place.id}">📍 ${esc(p.place.name)}</a>` : ""}
   ${p.text ? `<p>${esc(p.text)}</p>` : ""}${mediaBlock(p.media)}
   <div class="pa"><button data-act="like" class="${p.liked ? "on" : ""}" aria-label="Curtir">♥ <b>${p.likes}</b></button>
   <button data-act="cm" aria-label="Comentários">💬 <b>${p.comments || 0}</b></button>
   ${p.mine ? '<button data-act="del">Excluir</button>' : ""}</div></div></article>`;
};
const toggleComments = async (art, pid) => {
  let box = art.querySelector(".cms");
  if (box) { box.remove(); return; }
  box = document.createElement("div"); box.className = "cms"; art.querySelector(".pb").append(box);
  const draw = async () => {
    const l = await api(`/posts/${pid}/comments`).catch(() => []);
    box.innerHTML = l.map(c => `<div class="cm" data-cid="${c.id}"><a href="#/u/${c.username}"><b>${esc(c.display)}</b></a> <span class="mut">${ago(c.created)}</span>${c.mine ? ' <button class="cdel" aria-label="Excluir comentário">×</button>' : ""}<div>${esc(c.text)}</div></div>`).join("") || '<div class="mut">Sem comentários ainda.</div>';
    box.insertAdjacentHTML("beforeend", '<div class="cmf"><input maxlength="300" placeholder="Comente…" aria-label="Comentário"><button class="btn s">Enviar</button></div>');
    const n = art.querySelector("[data-act=cm] b"); if (n) n.textContent = l.length;
    const inp = $("input", box), send = async () => { const t = inp.value.trim(); if (!t) return; inp.disabled = true; try { await api(`/posts/${pid}/comments`, "POST", {text: t}); } catch (e) { inp.disabled = false; return; } draw(); };
    $(".cmf button", box).onclick = send; inp.onkeydown = e => { if (e.key === "Enter") send(); };
    box.querySelectorAll(".cdel").forEach(b => b.onclick = async () => { await api("/comments/" + b.closest(".cm").dataset.cid, "DELETE").catch(() => null); draw(); });
  };
  draw();
};
const postList = (l, empty) => l.length ? l.map(postHTML).join("") : `<div class="empty">${empty || "Nada por aqui ainda."}</div>`;

/* lista paginada (rolagem infinita) */
function feedList(box, path, {empty, mode, live} = {}) {
  let last = null, done = false, busy = false;
  const base = () => (path.includes("?") ? path + "&" : path + "?") + (mode ? "mode=" + mode + "&" : "");
  box.innerHTML = '<div class="list"></div><div class="sent mut" style="text-align:center;padding:14px"></div>';
  const list = $(".list", box), sent = $(".sent", box);
  const load = async () => {
    if (busy || done) return; busy = true; sent.textContent = "Carregando…";
    try {
      const r = await api(base() + (last ? "before=" + last : ""));
      if (!Array.isArray(r)) throw r;
      if (!last && !r.length) list.innerHTML = `<div class="empty">${empty || "Nada por aqui ainda."}</div>`;
      else { list.insertAdjacentHTML("beforeend", r.map(postHTML).join("")); bindMedia(list, POSTS); }
      if (r.length) last = r[r.length - 1].id; if (r.length < 8) done = true;
      sent.textContent = done && last ? "Você chegou ao fim." : "";
    } catch (e) { sent.innerHTML = `<button class="btn ghost sm">Falha ao carregar. Tentar de novo</button>`; $("button", sent).onclick = load; }
    busy = false;
  };
  const io = new IntersectionObserver(es => es[0].isIntersecting && load(), {rootMargin: "600px"}); io.observe(sent);
  pageCleanups.push(() => io.disconnect());
  box.onclick = async e => {
    const b = e.target.closest("[data-act]"); if (!b) return; const pid = +b.closest("[data-pid]").dataset.pid;
    if (!needMember()) return;
    if (b.dataset.act === "like") { const r = await api(`/posts/${pid}/like`, "POST").catch(() => null); if (r) { b.classList.toggle("on", r.liked); $("b", b).textContent = r.likes; } }
    else if (b.dataset.act === "del") { if (confirm("Excluir este post?")) { await api("/posts/" + pid, "DELETE"); b.closest("article").remove(); } }
    else if (b.dataset.act === "cm") toggleComments(b.closest("article"), pid);
  };
  pageOn("post.likes", d => { const a = $(`[data-pid="${d.id}"] [data-act=like] b`, box); if (a) a.textContent = d.likes; });
  pageOn("post.comments", d => { const a = $(`[data-pid="${d.id}"] [data-act=cm] b`, box); if (a) a.textContent = d.comments; });
  pageOn("post.deleted", d => $(`[data-pid="${d.id}"]`, box)?.remove());
  pageOn("media.ready", () => { });
  load(); return {reload: () => { last = null; done = false; load(); }};
}
/* ---------------- feed ---------------- */
views.feed = () => {
  let mode = "all", L;
  const comp = isMobile() ? '<div class="card" id="fakec" style="color:var(--mut);cursor:text">O que está acontecendo na U.A.N?</div>' : '<div class="card" id="composer-host"></div>';
  const tabs = '<div class="tabsf"><button id="fa" class="on">Para você</button><button id="ff">Seguindo</button></div>';
  $("#main").innerHTML = comp + tabs + '<div id="newp" class="newpill" hidden><button class="btn">↑ <span></span> novo(s) post(s)</button></div><div id="list"></div>';
  if (!isMobile()) buildComposer($("#composer-host"), {onPosted: () => load()});
  else $("#fakec").onclick = () => openComposer();
  const load = () => { $("#newp").hidden = true; newN = 0; L = feedList($("#list"), "/feed", {mode, empty: mode === "following" ? "Siga pessoas para ver os posts delas aqui." : "A U.A.N está vazia. Publique o primeiro post!"}); };
  let newN = 0;
  $("#fa").onclick = () => { mode = "all"; $("#fa").className = "on"; $("#ff").className = ""; load(); };
  $("#ff").onclick = () => { mode = "following"; $("#ff").className = "on"; $("#fa").className = ""; load(); };
  pageOn("feed.new", d => { if (d.author === me.username) return; newN++; $("#newp").hidden = false; $("#newp span").textContent = newN; });
  $("#newp button").onclick = () => { load(); scrollTo({top: 0, behavior: "smooth"}); };
  load();
};

/* ---------------- perfil ---------------- */
views.u = async name => {
  let d;
  try { d = await api("/users/" + encodeURIComponent(name)); }
  catch (e) { return $("#main").innerHTML = `<div class="card empty">${esc(e.error || "Perfil não encontrado.")}</div>`; }
  const u = d.user, pm = d.perm;
  $("#main").innerHTML = `<div class="card"><div class="row sp wrap"><div class="row">${av(u.display, "big", u.avatar)}<div><div class="head" style="margin:0">${esc(u.display)}</div><div class="mut">@${u.username}</div></div></div><div id="act" class="row wrap"></div></div>
   <p>${esc(u.bio) || '<span class="mut">Sem bio ainda.</span>'}</p><div class="row"><span><b>${u.followers}</b> seguidores</span><span><b>${u.following}</b> seguindo</span></div><div id="edit"></div></div>
   <div class="card" id="vis"></div><div id="lst"></div>`;
  const act = $("#act");
  if (d.me) {
    act.innerHTML = '<button class="btn ghost" id="ed">Editar perfil</button><a class="btn soft" href="#/privacy">🔒 Privacidade</a><button class="btn soft" id="pw">🔑 Senha</button><button class="btn soft" id="lo">🚪 Sair</button>';
    $("#lo").onclick = () => logout();
    $("#pw").onclick = () => {
      const m = openModal(`<h2>🔑 Trocar minha senha</h2><input id="p0" type="password" placeholder="Senha atual" autocomplete="current-password" style="margin:10px 0"><input id="p1" type="password" placeholder="Nova senha (6 a 72 caracteres)" maxlength="72" autocomplete="new-password"><div class="err" id="pe" role="alert"></div><button class="btn" id="ps">Salvar nova senha</button>`);
      $("#ps", m).onclick = async () => { try { await api("/me/password", "PUT", {current: $("#p0", m).value, new: $("#p1", m).value}); m.close(); toast("Senha alterada ✓", "ok"); } catch (e) { $("#pe", m).textContent = e.error || "Não foi possível trocar a senha."; } };
    };
    $("#ed").onclick = () => {
      $("#edit").innerHTML = `<div class="row wrap" style="margin:8px 0"><button class="btn soft sm" id="ph">📷 Trocar foto</button>${u.avatar ? '<button class="btn ghost sm" id="pr">Remover foto</button>' : ""}<input type="file" id="pf" accept="image/jpeg,image/png,image/webp" hidden></div>
        <input id="dn" value="${esc(u.display)}" maxlength="40" style="margin:8px 0"><textarea id="bi" maxlength="160" placeholder="Sua bio">${esc(u.bio)}</textarea><button class="btn" id="sv">Salvar</button>`;
      $("#sv").onclick = async () => { await api("/me", "PUT", {display: $("#dn").value, bio: $("#bi").value}); me = await api("/me"); route(); };
      $("#ph").onclick = () => $("#pf").click();
      $("#pf").onchange = async e => { const f = e.target.files[0]; if (!f) return; const fd = new FormData(); fd.append("photo", f);
        try { await api("/me/avatar", "POST", fd); me = await api("/me"); toast("Foto atualizada", "ok"); boot(); } catch (er) { toast(er.error || "Não foi possível trocar a foto.", "err"); } };
      if ($("#pr")) $("#pr").onclick = async () => { await api("/me/avatar", "DELETE"); me = await api("/me"); toast("Foto removida", "ok"); boot(); };
    };
  } else {
    const dis = (ok, why) => ok ? "" : `disabled title="${why}"`;
    act.innerHTML = `<button class="btn ghost" id="msg">✉ Mensagem</button>
     <button class="btn soft" id="c1" ${dis(pm.call, "Esta pessoa limitou quem pode ligar")} aria-label="Ligar">📞</button><button class="btn soft" id="c2" ${dis(pm.call, "Esta pessoa limitou quem pode ligar")} aria-label="Videochamada">🎥</button>
     <button class="btn ${d.following ? "ghost" : ""}" id="fl">${d.following ? "Seguindo" : "Seguir"}</button>
     <button class="btn soft" id="cf" title="Amigos próximos veem o que você restringiu na Privacidade">${d.close ? "★ Amigo próximo" : "☆ Amigo próximo"}</button>`;
    $("#msg").onclick = () => (location.hash = "#/chat/" + u.username);
    $("#c1").onclick = () => startCall([u.username], false); $("#c2").onclick = () => startCall([u.username], true);
    $("#fl").onclick = async () => { await api(`/users/${u.username}/follow`, "POST"); route(); };
    $("#cf").onclick = async () => { await api(`/close-friends/${u.username}`, d.close ? "DELETE" : "POST"); toast(d.close ? "Removido dos amigos próximos" : "Adicionado aos amigos próximos", "ok"); route(); };
  }
  const pl = await apiQ("/users/" + u.username + "/places").catch(() => ({items: []}));
  $("#vis").innerHTML = pl.hidden ? '<span class="mut">🔒 Esta pessoa mantém os locais visitados privados.</span>' : (pl.items.length ? `<b>📍 Locais visitados</b><div class="row wrap" style="margin-top:8px">${pl.items.map(p => `<a class="chip" href="#/local/${p.id}">${esc(p.name)} · ${p.n}</a>`).join("")}</div>` : '<span class="mut">📍 Nenhum local visitado ainda.</span>');
  feedList($("#lst"), `/users/${encodeURIComponent(u.username)}`, {empty: "Nenhum post ainda."}); // reutiliza o mesmo endpoint (posts vêm em .posts)
};
/* o endpoint de perfil devolve objeto; adaptamos feedList para ele */
const _fl = feedList;
feedList = function (box, path, o) { if (path.startsWith("/users/") && !path.endsWith("/places")) return profilePosts(box, path); return _fl(box, path, o); };
function profilePosts(box, path) {
  let last = null, done = false, busy = false;
  box.innerHTML = '<div class="list"></div><div class="sent mut" style="text-align:center;padding:14px"></div>';
  const list = $(".list", box), sent = $(".sent", box);
  const load = async () => {
    if (busy || done) return; busy = true;
    try { const r = await api(path + (last ? "?before=" + last : "")); const ps = r.posts || [];
      if (!last && !ps.length) list.innerHTML = '<div class="empty">Nenhum post ainda.</div>'; else { list.insertAdjacentHTML("beforeend", ps.map(postHTML).join("")); bindMedia(list, POSTS); }
      if (ps.length) last = ps[ps.length - 1].id; if (ps.length < 8) done = true; } catch { }
    busy = false;
  };
  const io = new IntersectionObserver(es => es[0].isIntersecting && load(), {rootMargin: "600px"}); io.observe(sent); pageCleanups.push(() => io.disconnect());
  box.onclick = async e => { const b = e.target.closest("[data-act]"); if (!b || !needMember()) return; const pid = +b.closest("[data-pid]").dataset.pid;
    if (b.dataset.act === "like") { const r = await api(`/posts/${pid}/like`, "POST").catch(() => null); if (r) { b.classList.toggle("on", r.liked); $("b", b).textContent = r.likes; } }
    else if (b.dataset.act === "del") { if (confirm("Excluir este post?")) { await api("/posts/" + pid, "DELETE"); b.closest("article").remove(); } } else if (b.dataset.act === "cm") toggleComments(b.closest("article"), pid); };
  load();
}

/* ---------------- busca ---------------- */
views.search = () => {
  if (!needMember()) return location.hash = "#/feed";
  $("#main").innerHTML = '<div class="head">Buscar pessoas</div><input id="s" placeholder="Nome ou @usuário" autofocus><div id="res" style="margin-top:12px"></div>';
  let w; const go = async () => {
    const r = await api("/search?q=" + encodeURIComponent($("#s").value));
    $("#res").innerHTML = r.length ? r.map(u => `<a class="card item" href="#/u/${u.username}">${av(u.display, "", u.avatar)}<div class="t"><b>${esc(u.display)}</b><span class="mut">@${u.username} · ${u.followers} seguidores</span></div></a>`).join("") : '<div class="empty">Ninguém encontrado.</div>';
  };
  $("#s").oninput = () => { clearTimeout(w); w = setTimeout(go, 250); }; go();
};

/* ---------------- mensagens ---------------- */
views.chats = async () => {
  if (!needMember()) return location.hash = "#/feed";
  const draw = async () => {
    const c = await api("/chats");
    $("#main").innerHTML = `<div class="row sp"><div class="head">Mensagens</div><button class="btn soft sm" id="gc">👥 Chamada em grupo</button></div>` + (c.length ? c.map(x => `<a class="card item" href="#/chat/${x.username}">${av(x.display, "", x.avatar)}<div class="t"><b>${esc(x.display)}</b><span class="mut">${esc(x.text)}</span></div>${x.unread ? `<span class="badge">${x.unread}</span>` : ""}</a>`).join("") : '<div class="card empty">Nenhuma conversa. Abra um perfil e toque em Mensagem.</div>');
    $("#gc").onclick = () => groupCallDlg();
  };
  pageOn("chat.msg", draw); draw();
};
function groupCallDlg(preset = []) {
  const picked = new Set(preset); const cap = (rtc.call_max || 20) - 1;
  const m = openModal(`<h2>👥 Chamada em grupo</h2><div class="mut">Até ${cap + 1} pessoas na chamada. Só aparecem pessoas que aceitam suas chamadas.</div><input id="gs" placeholder="Buscar pessoas…" style="margin:10px 0"><div id="gr" style="max-height:34vh;overflow:auto"></div>
   <div id="gp" class="row wrap" style="margin:8px 0"></div><div class="row sp"><button class="btn soft" id="gv" disabled>📞 Voz</button><button class="btn" id="gx" disabled>🎥 Vídeo</button></div>`);
  const chips = () => { $("#gp", m).innerHTML = [...picked].map(n => `<span class="chip">@${esc(n)} <a data-x="${esc(n)}" style="cursor:pointer">✕</a></span>`).join(""); $$("[data-x]", m).forEach(a => a.onclick = () => { picked.delete(a.dataset.x); chips(); }); $("#gv", m).disabled = $("#gx", m).disabled = !picked.size; };
  let w; const go = async () => { const r = await api("/search?q=" + encodeURIComponent($("#gs", m).value)); $("#gr", m).innerHTML = r.filter(u => u.username !== me.username).map(u => `<div class="item card" data-n="${u.username}" style="padding:8px;margin-bottom:4px">${av(u.display, "sm", u.avatar)}<div class="t"><b>${esc(u.display)}</b><span class="mut">@${u.username}</span></div></div>`).join("");
    $$("[data-n]", m).forEach(e => e.onclick = () => { if (picked.size < cap) picked.add(e.dataset.n); chips(); }); };
  $("#gs", m).oninput = () => { clearTimeout(w); w = setTimeout(go, 250); };
  $("#gv", m).onclick = () => { m.close(); startCall([...picked], false); }; $("#gx", m).onclick = () => { m.close(); startCall([...picked], true); };
  chips(); go();
}
views.chat = async name => {
  if (!needMember()) return location.hash = "#/feed";
  $("#main").innerHTML = `<div class="chat"><div class="head row sp"><span><a href="#/chats">‹</a> <a href="#/u/${esc(name)}">@${esc(name)}</a></span><span class="row"><button class="btn soft sm" id="v1" aria-label="Ligar">📞</button><button class="btn soft sm" id="v2" aria-label="Videochamada">🎥</button><button class="btn soft sm" id="v3" aria-label="Adicionar pessoas">👥</button></span></div>
   <div id="msgs"></div><div class="err" id="ce"></div><div class="row" style="margin-top:6px"><button class="btn soft" id="ph" aria-label="Enviar foto">📷</button><input id="mt" maxlength="1000" placeholder="Escreva uma mensagem" autocomplete="off"><button class="btn" id="sd">Enviar</button></div><input type="file" id="pf" accept="image/*" hidden></div>`;
  $("#v1").onclick = () => startCall([name], false); $("#v2").onclick = () => startCall([name], true); $("#v3").onclick = () => groupCallDlg([name]);
  let last = 0;
  const pull = async () => {
    let m; try { m = await api(`/messages/${encodeURIComponent(name)}?after=${last}`); } catch { return; }
    if (!m.length) return; const box = $("#msgs"); if (!box) return;
    const bottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80 || !last;
    box.insertAdjacentHTML("beforeend", m.map(x => x.text.startsWith("📞") ? `<div class="m sys">${esc(x.text)} · ${ago(x.created)}</div>` : `<div class="m ${x.mine ? "me" : ""}">${x.media ? `<img src="${esc(x.media.thumb)}" data-full="${esc(x.media.url)}" alt="Foto">` : ""}${x.text ? esc(x.text) : ""}</div>`).join(""));
    $$("#msgs img[data-full]").forEach(i => i.onclick = () => openViewer([{url: i.dataset.full}]));
    last = m[m.length - 1].id; if (bottom) box.scrollTop = box.scrollHeight; unread();
  };
  const send = async (extra = {}) => {
    const t = $("#mt").value.trim(); if (!t && !extra.media_id) return; $("#mt").value = ""; $("#ce").textContent = "";
    try { await api("/messages/" + encodeURIComponent(name), "POST", {text: t, ...extra}); pull(); } catch (e) { $("#ce").textContent = e.error || "Erro ao enviar."; }
  };
  $("#sd").onclick = () => send(); $("#mt").onkeydown = e => { if (e.key === "Enter") send(); };
  $("#ph").onclick = () => $("#pf").click();
  $("#pf").onchange = async e => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; $("#ce").textContent = "Enviando foto…";
    try { const r = await uploadFile(f).promise; await send({media_id: r.id}); $("#ce").textContent = ""; } catch (er) { $("#ce").textContent = er.error || "Falha ao enviar a foto."; } };
  pageOn("chat.msg", pull); await pull(); $("#mt").focus();
};

/* ---------------- Privacidade ---------------- */
views.privacy = async () => {
  const d = await api("/privacy");
  const LV = [["all", "Todos"], ["close", "Amigos próximos"], ["none", "Ninguém"]];
  const rows = [["photos", "📷 Quem pode me enviar fotos", "Controla fotos nas mensagens diretas."], ["calls", "📞 Quem pode iniciar chamadas de vídeo e voz comigo", "Inclui chamadas em grupo."], ["locations", "📍 Quem pode ver minhas localizações passadas", "Vale para o selo nos posts, seu perfil e o Feed do Local."]];
  $("#main").innerHTML = `<div class="head">🔒 Privacidade</div><div class="card">${rows.map(([k, t, s]) => `<div class="prow"><div><b>${t}</b><div class="mut">${s}</div></div><div class="seg" role="radiogroup" aria-label="${t}" style="margin-top:8px" data-k="${k}">${LV.map(([v, n]) => `<button role="radio" aria-checked="${d[k] === v}" data-v="${v}">${n}</button>`).join("")}</div></div>`).join("")}
</div>
   <div class="card"><b>★ Amigos próximos</b><div class="mut">Quem está aqui passa nas opções marcadas como “Amigos próximos”. Adicione pessoas pelo perfil delas.</div><div id="cfl" class="row wrap" style="margin-top:8px"></div></div>
   <div class="card"><b>🔔 Avisos de chamadas</b><div class="mut">Para tocar e avisar quando a aba estiver em segundo plano.</div><button class="btn soft" id="nt" style="margin-top:8px">Ativar notificações</button> <button class="btn soft" id="mc" style="margin-top:8px">Testar microfone e câmera</button></div>`;
  const cf = () => { $("#cfl").innerHTML = d.close_friends.map(f => `<span class="chip"><a href="#/u/${f.username}">@${f.username}</a> <a data-r="${f.username}" style="cursor:pointer" aria-label="Remover">✕</a></span>`).join("") || '<span class="mut">Ninguém ainda.</span>'; $$("[data-r]").forEach(a => a.onclick = async () => { await api("/close-friends/" + a.dataset.r, "DELETE"); d.close_friends = d.close_friends.filter(x => x.username !== a.dataset.r); cf(); }); }; cf();
  const save = async b => { try { await api("/privacy", "PUT", b); toast("Salvo ✓", "ok"); } catch { toast("Não foi possível salvar. Tente de novo.", "err"); route(); } };
  $$(".seg").forEach(s => $$("button", s).forEach(b => b.onclick = () => { $$("button", s).forEach(x => x.setAttribute("aria-checked", x === b)); save({[s.dataset.k]: b.dataset.v}); }));
  $("#nt").onclick = async () => { if (!("Notification" in window)) return toast("Seu navegador não suporta notificações.", "err"); const r = await Notification.requestPermission(); toast(r === "granted" ? "Notificações ativadas" : "Permissão negada no navegador", r === "granted" ? "ok" : "err"); };
  $("#mc").onclick = async () => { try { const s = await navigator.mediaDevices.getUserMedia({audio: true, video: true}); s.getTracks().forEach(t => t.stop()); toast("Microfone e câmera funcionando ✓", "ok"); } catch (e) { toast("Sem acesso ao microfone/câmera: libere a permissão no navegador.", "err"); } };
};


/* ---------------- Administração (criador e adms) ---------------- */
const ROLE_LABEL = {creator: "Criador", admin: "Administrador", user: "Conta comum"};
views.admin = async () => {
  if (!me || !(me.role === "creator" || me.role === "admin")) return location.hash = "#/feed";
  const isCreator = me.role === "creator";
  let list = [];
  try { list = await api("/admin/users"); } catch (e) { return $("#main").innerHTML = `<div class="card empty">${esc(e.error || "Sem permissão.")}</div>`; }
  $("#main").innerHTML = `<div class="head">🛡 Administração</div>
    <div class="card"><b>➕ Criar conta personalizada</b><div class="mut">Defina você mesmo o usuário, o nome, a foto e a senha. Entregue os dados à pessoa: ela entra pela tela de login.</div>
      <div class="row" style="margin-top:10px"><button type="button" class="gphoto" id="np" aria-label="Foto da conta" style="margin:0"><span id="npi">📷<small>Foto (opcional)</small></span></button>
      <div class="grow" style="display:grid;gap:8px"><input id="nu" placeholder="Usuário (a-z, 0-9 e _)" maxlength="20" autocapitalize="none" autocomplete="off" spellcheck="false"><input id="nd" placeholder="Nome de exibição (opcional)" maxlength="40" autocomplete="off"></div></div>
      <input type="file" id="nf" accept="image/jpeg,image/png,image/webp" hidden>
      <textarea id="nb" maxlength="160" placeholder="Bio (opcional)" style="margin-top:8px"></textarea>
      <div class="row wrap" style="margin-top:8px"><input id="nw" type="text" placeholder="Senha (6 a 72 caracteres)" maxlength="72" autocomplete="off" class="grow"><button class="btn soft" id="ng" type="button">🎲 Gerar</button></div>
      ${isCreator ? '<label class="row" style="margin-top:8px"><input type="checkbox" id="na" style="width:auto"> Tornar administrador</label>' : ""}
      <div class="err" id="ae" role="alert"></div><button class="btn" id="nc">Criar conta</button></div>
    <div class="card"><b>👥 Contas (${list.length})</b><div id="al" style="margin-top:8px"></div></div>`;
  let file = null;
  $("#np").onclick = () => $("#nf").click();
  $("#nf").onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { $("#ae").textContent = "Use uma foto JPG, PNG ou WebP."; return; }
    $("#ae").textContent = ""; file = f; $("#npi").innerHTML = `<img src="${URL.createObjectURL(f)}" alt="Foto escolhida">`;
  };
  $("#nu").oninput = e => { e.target.value = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""); };
  $("#ng").onclick = () => { const A = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789", r = crypto.getRandomValues(new Uint32Array(12)); $("#nw").value = [...r].map(n => A[n % A.length]).join(""); };
  $("#nc").onclick = async () => {
    const u = $("#nu").value.trim(), pw = $("#nw").value, err = $("#ae"); err.textContent = "";
    if (u.length < 3) return err.textContent = "O usuário precisa de 3 a 20 caracteres.";
    if (pw.length < 6) return err.textContent = "A senha precisa de pelo menos 6 caracteres.";
    const b = $("#nc"); b.disabled = true;
    const fd = new FormData(); fd.append("username", u); fd.append("password", pw); fd.append("display", $("#nd").value); fd.append("bio", $("#nb").value);
    fd.append("role", $("#na")?.checked ? "admin" : "user"); if (file) fd.append("photo", file);
    try { await api("/admin/users", "POST", fd);
      openModal(`<h2>✔ Conta criada</h2><div class="mut">Anote e entregue agora: a senha não fica visível depois.</div><div class="card" style="margin:10px 0;font-family:ui-monospace,Consolas,monospace;line-height:1.7">Usuário: <b>${esc(u)}</b><br>Senha: <b>${esc(pw)}</b></div><button class="btn" id="cp">Copiar dados</button>`);
      $("#cp").onclick = () => navigator.clipboard?.writeText(`Usuário: ${u}\nSenha: ${pw}`).then(() => toast("Copiado ✓", "ok"), () => toast("Não foi possível copiar.", "err"));
      views.admin(); }
    catch (e) { err.textContent = e.error || "Não foi possível criar a conta."; b.disabled = false; }
  };
  $("#al").innerHTML = list.map(u => `<div class="row sp wrap" style="padding:8px 0;border-top:1px solid var(--line)" data-u="${esc(u.username)}">
      <a class="row grow" href="#/u/${esc(u.username)}" style="min-width:180px">${av(u.display, "sm", u.avatar)}<div class="t"><b>${esc(u.display)}</b><div class="mut">@${esc(u.username)} · ${ROLE_LABEL[u.role]}${u.has_pw ? "" : " · sem senha"}</div></div></a>
      ${u.manageable ? `<span class="row wrap">${isCreator ? `<button class="btn soft sm" data-a="role">${u.role === "admin" ? "Tirar adm" : "Tornar adm"}</button>` : ""}<button class="btn soft sm" data-a="pw">Nova senha</button><button class="btn danger sm" data-a="del">Excluir</button></span>` : ""}</div>`).join("");
  $("#al").onclick = async e => {
    const b = e.target.closest("[data-a]"); if (!b) return; const name = b.closest("[data-u]").dataset.u, u = list.find(x => x.username === name);
    try {
      if (b.dataset.a === "del") { if (!confirm(`Excluir @${name}? Posts, mensagens e fotos dessa conta serão apagados. Isso não tem volta.`)) return; await api("/admin/users/" + name, "DELETE"); toast("Conta excluída", "ok"); }
      else if (b.dataset.a === "role") { await api(`/admin/users/${name}/role`, "PUT", {role: u.role === "admin" ? "user" : "admin"}); toast("Cargo atualizado", "ok"); }
      else if (b.dataset.a === "pw") { const pw = prompt(`Nova senha para @${name} (6 a 72 caracteres):`); if (!pw) return; await api(`/admin/users/${name}/password`, "PUT", {password: pw}); toast("Senha redefinida; as sessões dessa conta foram encerradas.", "ok"); return; }
      views.admin();
    } catch (er) { toast(er.error || "Não foi possível concluir.", "err"); }
  };
};
