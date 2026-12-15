"""
UNIFIED ALLY NETWORK - U.A.N
Rede social fechada em um único servidor Flask (SQLite, sem serviços externos de IA ou GIF).

    pip install flask pillow
    python app.py            # sobe o servidor (no Render, o link público é o do próprio Render)

Entrada: só login (usuário + senha). Não existe cadastro público: as contas são criadas pelo CRIADOR e pelos
ADMINISTRADORES (painel "Administração" dentro da rede, ou pelo shell deste terminal).
O criador é definido uma única vez no terminal:  /criador <usuario> <senha>
"""
import logging, os, re, secrets, shlex, sqlite3, sys, threading, time, urllib.request
from flask import Flask, Response, g, jsonify, request, send_from_directory, session
from werkzeug.security import check_password_hash, generate_password_hash

BASE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("DATA_DIR", BASE)
os.makedirs(DATA, exist_ok=True)
DB = os.path.join(DATA, "uan.db")
KEY = os.path.join(DATA, ".secret")
if not os.path.exists(KEY) and not os.environ.get("SECRET_KEY"):
    open(KEY, "w").write(secrets.token_hex(32))

ON_RENDER = bool(os.environ.get("RENDER"))                     # o Render define RENDER=true nos serviços dele
PING_SECONDS = max(5, int(os.environ.get("PING_SECONDS", 70)))   # intervalo do ping que mantém o serviço acordado
PW_MIN, PW_MAX = 6, 72
DUMMY_HASH = generate_password_hash(secrets.token_hex(8))
ROLES = ("creator", "admin", "user")
USER_RE = re.compile(r"^[a-z0-9_]{3,20}$")


class Edge:
    """Atrás do proxy do Render: usa o IP real do visitante e o https informado por ele.
    Só confia nesses cabeçalhos no Render, onde o serviço só é alcançável pelo proxy deles."""
    def __init__(self, wsgi):
        self.wsgi = wsgi

    def __call__(self, env, start):
        if ON_RENDER:
            ip = (env.get("HTTP_CF_CONNECTING_IP") or env.get("HTTP_TRUE_CLIENT_IP") or "").strip()
            if not ip:
                ip = (env.get("HTTP_X_FORWARDED_FOR") or "").split(",")[0].strip()
            if ip:
                env["REMOTE_ADDR"] = ip
            if (env.get("HTTP_X_FORWARDED_PROTO") or "").split(",")[0].strip() == "https":
                env["wsgi.url_scheme"] = "https"
        return self.wsgi(env, start)


app = Flask(__name__, static_folder=os.path.join(BASE, "static"))
app.secret_key = os.environ.get("SECRET_KEY") or open(KEY).read()
app.wsgi_app = Edge(app.wsgi_app)
app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax", PERMANENT_SESSION_LIFETIME=60 * 60 * 24 * 365)

SCHEMA = """
create table if not exists users(
  id integer primary key, username text unique not null, display text, bio text default '',
  avatar text, created real, pw text, role text default 'user', sv integer default 0);
create table if not exists posts(
  id integer primary key, user_id integer not null references users(id) on delete cascade,
  text text not null, created real, place_id integer);
create table if not exists likes(
  user_id integer references users(id) on delete cascade,
  post_id integer references posts(id) on delete cascade, primary key(user_id, post_id));
create table if not exists follows(
  follower_id integer references users(id) on delete cascade,
  followed_id integer references users(id) on delete cascade, primary key(follower_id, followed_id));
create table if not exists messages(
  id integer primary key, sender_id integer references users(id) on delete cascade,
  receiver_id integer references users(id) on delete cascade,
  text text not null, created real, read integer default 0, media_id integer);
create table if not exists comments(
  id integer primary key, post_id integer not null references posts(id) on delete cascade,
  user_id integer not null references users(id) on delete cascade, text text not null, created real);
create index if not exists ix_comments_post on comments(post_id);
create index if not exists ix_posts_place on posts(place_id);
"""


def q(sql, args=(), one=False, write=False):
    c = sqlite3.connect(DB, timeout=10)
    c.row_factory = sqlite3.Row
    c.execute("pragma foreign_keys=on")
    try:
        cur = c.execute(sql, args)
        if write:
            c.commit()
            return cur.lastrowid if cur.lastrowid else cur.rowcount
        return cur.fetchone() if one else cur.fetchall()
    finally:
        c.close()


def init_db():
    c = sqlite3.connect(DB)
    c.execute("pragma journal_mode=wal")
    c.executescript(SCHEMA)
    cols = {r[1] for r in c.execute("pragma table_info(users)")}       # bancos antigos (sem senha/cargo)
    for name, ddl in (("pw", "text"), ("role", "text default 'user'"), ("sv", "integer default 0")):
        if name not in cols:
            c.execute(f"alter table users add column {name} {ddl}")
    c.execute("create unique index if not exists ux_one_creator on users(role) where role='creator'")
    c.commit(); c.close()


def count(sql, *a):
    return q(sql, a, one=True)[0]


def pub(u):
    return dict(username=u["username"], display=u["display"] or u["username"], bio=u["bio"] or "",
                avatar=social.avurl(u["avatar"]),
                followers=count("select count(*) from follows where followed_id=?", u["id"]),
                following=count("select count(*) from follows where follower_id=?", u["id"]))


# ---------------------------------------------------------------- contas (senha e cargos)
def valid_pw(p):
    return isinstance(p, str) and PW_MIN <= len(p) <= PW_MAX


def is_staff(u):
    return bool(u) and u["role"] in ("creator", "admin")


def create_account(username, password, display=None, role="user", avatar=None):
    """Cria uma conta personalizada. Devolve (id, None) ou (None, mensagem de erro)."""
    username = (username or "").strip().lower()
    if not USER_RE.match(username):
        return None, "Usuário: 3 a 20 caracteres, só letras minúsculas, números e _."
    if not valid_pw(password):
        return None, f"A senha precisa ter de {PW_MIN} a {PW_MAX} caracteres."
    if role not in ROLES:
        return None, "Cargo inválido."
    try:
        uid = q("insert into users(username,display,avatar,created,pw,role,sv) values(?,?,?,?,?,?,0)",
                (username, (display or username).strip()[:40] or username, avatar, time.time(),
                 generate_password_hash(password), role), write=True)
    except sqlite3.IntegrityError:
        return None, "Esse nome de usuário já existe." if q("select 1 from users where username=?", (username,), one=True) \
            else "Já existe um criador."
    return uid, None


def set_password(uid, password):
    """Troca a senha e derruba as sessões abertas dessa conta (sv)."""
    q("update users set pw=?, sv=coalesce(sv,0)+1 where id=?", (generate_password_hash(password), uid), write=True)


def creator():
    return q("select * from users where role='creator'", one=True)


# ---------------------------------------------------------------- sessão
@app.before_request
def guard():
    g.user = None
    uid = session.get("uid")
    if uid:
        u = q("select * from users where id=?", (uid,), one=True)
        if u and session.get("sv", 0) == (u["sv"] or 0):
            g.user = u
        else:
            session.pop("uid", None); session.pop("sv", None)


def need_staff(f):
    from functools import wraps
    @wraps(f)
    def w(*a, **k):
        if not g.user:
            return jsonify(error="auth"), 401
        if not is_staff(g.user):
            return jsonify(error="Só o criador e os administradores podem fazer isso."), 403
        return f(*a, **k)
    return w


def need_login(f):
    from functools import wraps
    @wraps(f)
    def w(*a, **k):
        if not g.user:
            return jsonify(error="auth"), 401
        return f(*a, **k)
    return w


@app.get("/api/gate")
def gate():
    """Etapa deste navegador: login (tela de entrada) ou in (dentro da rede)."""
    return jsonify(stage="in" if g.user else "login")


@app.post("/api/login")
def login():
    if g.user:
        return jsonify(ok=True)
    d = request.get_json(silent=True) or {}
    name, pw = (d.get("username") or "").strip().lower().lstrip("@"), d.get("password")
    ip = request.remote_addr
    if social.too_many(("loginfail", ip), 8, 600) or social.too_many(("loginfail", name), 8, 600):
        return jsonify(error="Muitas tentativas erradas. Aguarde alguns minutos."), 429
    u = q("select * from users where username=?", (name,), one=True) if name else None
    # compara sempre um hash (mesmo sem usuário) para não revelar por tempo se a conta existe
    ok = check_password_hash(u["pw"] if u and u["pw"] else DUMMY_HASH, pw if isinstance(pw, str) else "")
    if not (u and u["pw"] and ok):
        social.rate(("loginfail", ip), 8, 600); social.rate(("loginfail", name), 8, 600)   # só erros contam
        return jsonify(error="Usuário ou senha incorretos."), 400
    session.clear()
    session.permanent = True
    session["uid"], session["sv"] = u["id"], u["sv"] or 0
    return jsonify(ok=True)


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


@app.get("/api/me")
@need_login
def me():
    return jsonify(dict(pub(g.user), priv=social.priv(g.user["id"]), role=g.user["role"] or "user"))


@app.put("/api/me")
@need_login
def update_me():
    d = request.get_json(silent=True) or {}
    q("update users set display=?, bio=? where id=?",
      ((d.get("display") or g.user["username"]).strip()[:40], (d.get("bio") or "").strip()[:160], g.user["id"]), write=True)
    return jsonify(ok=True)


@app.post("/api/me/avatar")
@need_login
def avatar_set():
    f = request.files.get("photo")
    if not f:
        return jsonify(error="Nenhuma foto recebida."), 400
    try:
        new = social.save_avatar(f)
    except ValueError as e:
        return jsonify(error=str(e)), 400
    social.drop_avatar(g.user["avatar"])
    q("update users set avatar=? where id=?", (new, g.user["id"]), write=True)
    return jsonify(ok=True, avatar=social.avurl(new))


@app.delete("/api/me/avatar")
@need_login
def avatar_del():
    social.drop_avatar(g.user["avatar"])
    q("update users set avatar=null where id=?", (g.user["id"],), write=True)
    return jsonify(ok=True)


@app.put("/api/me/password")
@need_login
def my_password():
    d = request.get_json(silent=True) or {}
    if not social.rate(("pwchg", g.user["id"]), 6, 600):
        return jsonify(error="Muitas tentativas. Aguarde alguns minutos."), 429
    if not (g.user["pw"] and check_password_hash(g.user["pw"], d.get("current") or "")):
        return jsonify(error="A senha atual está incorreta."), 400
    if not valid_pw(d.get("new")):
        return jsonify(error=f"A nova senha precisa ter de {PW_MIN} a {PW_MAX} caracteres."), 400
    set_password(g.user["id"], d["new"])
    u = q("select sv from users where id=?", (g.user["id"],), one=True)
    session["sv"] = u["sv"]                      # esta sessão continua; as outras caem
    return jsonify(ok=True)


# ---------------------------------------------------------------------- posts
def feed_rows(extra, params, viewer, before=None, limit=30):
    sql = """select p.id,p.text,p.created,p.user_id uid,p.place_id,u.username,u.display,u.avatar,
      (select count(*) from likes where post_id=p.id) likes,
      (select count(*) from comments where post_id=p.id) comments,
      exists(select 1 from likes where post_id=p.id and user_id=:me) liked,
      (p.user_id=:me) mine
      from posts p join users u on u.id=p.user_id where p.id<:before %s order by p.id desc limit %d""" % (extra, limit)
    return q(sql, dict(params, me=viewer, before=before or 2 ** 62))


def posts_out(rows, viewer=0):
    rows = social.decorate(rows, viewer)
    return [dict(r, liked=bool(r["liked"]), mine=bool(r["mine"]), avatar=social.avurl(r["avatar"]),
                 display=r["display"] or r["username"]) for r in rows]


@app.get("/api/feed")
@need_login
def feed():
    extra = ""
    if request.args.get("mode") == "following":
        extra = "and (p.user_id=:me or p.user_id in (select followed_id from follows where follower_id=:me))"
    me_ = g.user["id"]
    return jsonify(posts_out(feed_rows(extra, {}, me_, request.args.get("before", type=int)), me_))


@app.post("/api/posts")
@need_login
def new_post():
    prep, err = social.prepare_post(g.user, request.get_json(silent=True) or {})
    if err:
        return jsonify(error=err), 400
    pid = q("insert into posts(user_id,text,created,place_id) values(?,?,?,?)",
            (g.user["id"], prep["text"], time.time(), prep["place_id"]), write=True)
    social.finish_post(pid, prep, g.user)
    return jsonify(ok=True, id=pid)


@app.delete("/api/posts/<int:pid>")
@need_login
def del_post(pid):
    if q("select 1 from posts where id=? and user_id=?", (pid, g.user["id"]), one=True):
        social.purge_post_media(pid)
        q("delete from posts where id=? and user_id=?", (pid, g.user["id"]), write=True)
        social.hub.broadcast("post.deleted", dict(id=pid))
    return jsonify(ok=True)


@app.post("/api/posts/<int:pid>/like")
@need_login
def like(pid):
    if not q("select 1 from posts where id=?", (pid,), one=True):
        return jsonify(error="Post não existe."), 404
    if q("select 1 from likes where user_id=? and post_id=?", (g.user["id"], pid), one=True):
        q("delete from likes where user_id=? and post_id=?", (g.user["id"], pid), write=True)
    else:
        q("insert into likes values(?,?)", (g.user["id"], pid), write=True)
    n = count("select count(*) from likes where post_id=?", pid)
    social.hub.broadcast("post.likes", dict(id=pid, likes=n), skip=g.user["id"])
    return jsonify(liked=bool(q("select 1 from likes where user_id=? and post_id=?", (g.user["id"], pid), one=True)), likes=n)


# ---------------------------------------------------------------- comentários
@app.get("/api/posts/<int:pid>/comments")
@need_login
def comments_list(pid):
    rows = q("""select c.id,c.text,c.created,u.username,u.display,u.avatar,(c.user_id=?) mine from comments c
                join users u on u.id=c.user_id where c.post_id=? order by c.id limit 200""", (g.user["id"], pid))
    return jsonify([dict(r, mine=bool(r["mine"]), avatar=social.avurl(r["avatar"]), display=r["display"] or r["username"]) for r in rows])


@app.post("/api/posts/<int:pid>/comments")
@need_login
def comments_add(pid):
    t = ((request.get_json(silent=True) or {}).get("text") or "").strip()[:300]
    if not t:
        return jsonify(error="Escreva alguma coisa."), 400
    if not q("select 1 from posts where id=?", (pid,), one=True):
        return jsonify(error="Post não existe."), 404
    if not social.rate(("cm", g.user["id"]), 12, 60):
        return jsonify(error="Calma! Muitos comentários em pouco tempo."), 429
    cid = q("insert into comments(post_id,user_id,text,created) values(?,?,?,?)", (pid, g.user["id"], t, time.time()), write=True)
    n = count("select count(*) from comments where post_id=?", pid)
    social.hub.broadcast("post.comments", dict(id=pid, comments=n))
    return jsonify(id=cid, n=n)


@app.delete("/api/comments/<int:cid>")
@need_login
def comments_del(cid):
    c = q("select * from comments where id=?", (cid,), one=True)
    if not c or c["user_id"] != g.user["id"]:
        return jsonify(error="Não dá para excluir."), 403
    q("delete from comments where id=?", (cid,), write=True)
    n = count("select count(*) from comments where post_id=?", c["post_id"])
    social.hub.broadcast("post.comments", dict(id=c["post_id"], comments=n))
    return jsonify(ok=True, n=n)


# -------------------------------------------------------------------- perfis
def get_user(name):
    return q("select * from users where username=?", (name.lower(),), one=True)


@app.get("/api/users/<name>")
@need_login
def profile(name):
    u = get_user(name)
    if not u:
        return jsonify(error="Perfil não encontrado."), 404
    me_ = g.user["id"]
    rows = feed_rows("and p.user_id=:uid", {"uid": u["id"]}, me_, request.args.get("before", type=int))
    return jsonify(user=pub(u), me=u["id"] == me_, posts=posts_out(rows, me_),
                   perm=social.perms(u["id"], me_),
                   close=bool(q("select 1 from close_friends where user_id=? and friend_id=?", (me_, u["id"]), one=True)),
                   following=bool(q("select 1 from follows where follower_id=? and followed_id=?", (me_, u["id"]), one=True)))


@app.post("/api/users/<name>/follow")
@need_login
def follow(name):
    u = get_user(name)
    if not u or u["id"] == g.user["id"]:
        return jsonify(error="Não dá para seguir este perfil."), 400
    k = (g.user["id"], u["id"])
    if q("select 1 from follows where follower_id=? and followed_id=?", k, one=True):
        q("delete from follows where follower_id=? and followed_id=?", k, write=True)
    else:
        q("insert into follows values(?,?)", k, write=True)
    return jsonify(ok=True)


@app.get("/api/search")
@need_login
def search():
    s = re.sub(r"[%_]", "", (request.args.get("q") or "").strip().lower())
    rows = q("select * from users where username like ? or lower(display) like ? limit 30",
             (s + "%", "%" + s + "%")) if s else q("select * from users order by id desc limit 30")
    return jsonify([pub(u) for u in rows])


# ------------------------------------------------------------ administração (criador e adms)
def can_manage(actor, target):
    """Criador gerencia todos (menos a si mesmo nas ações destrutivas, tratado à parte); adm gerencia só contas comuns."""
    if actor["role"] == "creator":
        return True
    return actor["role"] == "admin" and (target["role"] or "user") == "user"


def staff_out(u):
    return dict(username=u["username"], display=u["display"] or u["username"], avatar=social.avurl(u["avatar"]),
                role=u["role"] or "user", has_pw=bool(u["pw"]), created=u["created"],
                posts=count("select count(*) from posts where user_id=?", u["id"]))


@app.get("/api/admin/users")
@need_staff
def admin_list():
    rows = q("select * from users order by case role when 'creator' then 0 when 'admin' then 1 else 2 end, id")
    return jsonify([dict(staff_out(u), manageable=can_manage(g.user, u) and u["id"] != g.user["id"]) for u in rows])


@app.post("/api/admin/users")
@need_staff
def admin_create():
    """Cria uma conta personalizada (multipart: username, password, display, bio, role, photo)."""
    f = request.form
    role = (f.get("role") or "user").strip()
    if role not in ("admin", "user") or (role == "admin" and g.user["role"] != "creator"):
        return jsonify(error="Só o criador pode criar administradores."), 403
    if not social.rate(("mkacc", g.user["id"]), 30, 600):
        return jsonify(error="Muitas contas criadas em pouco tempo. Aguarde um pouco."), 429
    username = (f.get("username") or "").strip().lower()
    if not USER_RE.match(username):
        return jsonify(error="Usuário: 3 a 20 caracteres, só letras minúsculas, números e _."), 400
    if q("select 1 from users where username=?", (username,), one=True):
        return jsonify(error="Esse nome de usuário já existe."), 400
    if not valid_pw(f.get("password")):
        return jsonify(error=f"A senha precisa ter de {PW_MIN} a {PW_MAX} caracteres."), 400
    avatar = None
    ph = request.files.get("photo")
    if ph and ph.filename:
        try:
            avatar = social.save_avatar(ph)
        except ValueError as e:
            return jsonify(error=str(e)), 400
    uid, err = create_account(username, f["password"], f.get("display"), role, avatar)
    if err:
        social.drop_avatar(avatar)
        return jsonify(error=err), 400
    bio = (f.get("bio") or "").strip()[:160]
    if bio:
        q("update users set bio=? where id=?", (bio, uid), write=True)
    return jsonify(ok=True, username=username)


def target_or_error(name):
    u = get_user(name)
    if not u:
        return None, (jsonify(error="Conta não encontrada."), 404)
    if not can_manage(g.user, u):
        return None, (jsonify(error="Você não tem permissão sobre essa conta."), 403)
    return u, None


@app.put("/api/admin/users/<name>/password")
@need_staff
def admin_reset_pw(name):
    u, err = target_or_error(name)
    if err:
        return err
    pw = (request.get_json(silent=True) or {}).get("password")
    if not valid_pw(pw):
        return jsonify(error=f"A senha precisa ter de {PW_MIN} a {PW_MAX} caracteres."), 400
    set_password(u["id"], pw)
    if u["id"] == g.user["id"]:
        session["sv"] = q("select sv from users where id=?", (u["id"],), one=True)["sv"]
    return jsonify(ok=True)


@app.put("/api/admin/users/<name>/role")
@need_staff
def admin_role(name):
    if g.user["role"] != "creator":
        return jsonify(error="Só o criador muda cargos."), 403
    u = get_user(name)
    role = (request.get_json(silent=True) or {}).get("role")
    if not u or u["role"] == "creator" or role not in ("admin", "user"):
        return jsonify(error="Não dá para mudar o cargo dessa conta."), 400
    q("update users set role=? where id=?", (role, u["id"]), write=True)
    return jsonify(ok=True)


def delete_account(u):
    for p in q("select id from posts where user_id=?", (u["id"],)):
        social.purge_post_media(p["id"])
    for m in q("select * from post_media where owner_id=?", (u["id"],)):
        social.drop_files(m)
    q("delete from post_media where owner_id=?", (u["id"],), write=True)
    social.drop_avatar(u["avatar"])
    q("delete from users where id=?", (u["id"],), write=True)


@app.delete("/api/admin/users/<name>")
@need_staff
def admin_delete(name):
    u, err = target_or_error(name)
    if err:
        return err
    if u["id"] == g.user["id"] or u["role"] == "creator":
        return jsonify(error="Essa conta não pode ser excluída."), 400
    delete_account(u)
    return jsonify(ok=True)


# ------------------------------------------------------------------ mensagens
@app.get("/api/chats")
@need_login
def chats():
    me_ = g.user["id"]
    rows = q("""select u.username,u.display,u.avatar,m.text,m.media_id,m.created,
      (select count(*) from messages where sender_id=u.id and receiver_id=? and read=0) unread
      from users u join messages m on m.id=(select max(id) from messages
        where (sender_id=u.id and receiver_id=?) or (sender_id=? and receiver_id=u.id))
      where u.id!=? order by m.id desc""", (me_, me_, me_, me_))
    return jsonify([dict(username=r["username"], display=r["display"] or r["username"], avatar=social.avurl(r["avatar"]),
                         text=r["text"] or "📷 Foto", created=r["created"], unread=r["unread"]) for r in rows])


@app.get("/api/messages/<name>")
@need_login
def messages(name):
    u = get_user(name)
    if not u:
        return jsonify(error="Usuário não encontrado."), 404
    me_, after = g.user["id"], request.args.get("after", 0, type=int)
    rows = q("""select id,sender_id=? mine,text,created,media_id from messages
      where id>? and ((sender_id=? and receiver_id=?) or (sender_id=? and receiver_id=?)) order by id""",
             (me_, after, me_, u["id"], u["id"], me_))
    q("update messages set read=1 where sender_id=? and receiver_id=?", (u["id"], me_), write=True)
    out = []
    for r in rows:
        m = q("select * from post_media where id=?", (r["media_id"],), one=True) if r["media_id"] else None
        out.append(dict(id=r["id"], mine=bool(r["mine"]), text=r["text"], created=r["created"], media=social.media_out(m) if m else None))
    return jsonify(out)


@app.post("/api/messages/<name>")
@need_login
def send(name):
    u = get_user(name)
    d = request.get_json(silent=True) or {}
    t = (d.get("text") or "").strip()[:1000]
    mid = d.get("media_id")
    if not u or u["id"] == g.user["id"] or (not t and not mid):
        return jsonify(error="Mensagem inválida."), 400
    if mid:
        if not social.allowed(u["id"], g.user["id"], "photos"):
            return jsonify(error=f"@{u['username']} não aceita fotos de você."), 403
        m = q("select * from post_media where id=? and owner_id=? and post_id is null and kind in ('image','gif')", (mid, g.user["id"]), one=True)
        if not m:
            return jsonify(error="Foto inválida ou expirada."), 400
        q("update post_media set ord=-1 where id=?", (mid,), write=True)     # marca como anexo de DM (não expira)
    q("insert into messages(sender_id,receiver_id,text,created,media_id) values(?,?,?,?,?)",
      (g.user["id"], u["id"], t, time.time(), mid or None), write=True)
    social.hub.emit(u["id"], "chat.msg", dict(with_=g.user["username"]))
    return jsonify(ok=True)


import social, live
social.setup(app, q, count, need_login, feed_rows, posts_out)
live.setup(app, q, count)


@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.after_request
def headers(r):
    r.headers.setdefault("Permissions-Policy", "camera=(self), microphone=(self), geolocation=(self), display-capture=(self)")
    r.headers.setdefault("X-Content-Type-Options", "nosniff")
    r.headers.setdefault("X-Robots-Tag", "noindex, nofollow, noarchive")      # rede fechada: fora dos buscadores
    return r


@app.get("/robots.txt")
def robots():
    return Response("User-agent: *\nDisallow: /\n", mimetype="text/plain")


@app.get("/healthz")
def healthz():
    """Leve e sem login: usado pelo health check do Render e pelo ping de keep-alive."""
    return Response("ok", mimetype="text/plain", headers={"Cache-Control": "no-store"})


# ============================================================ SHELL DO ADMINISTRADOR (este terminal)
HELP = """
  /criador <usuario> [senha]          define o CRIADOR (cria a conta ou promove a existente; pede a senha se omitida)
  /conta <usuario> [senha] [admin]    cria uma conta (comum, ou administradora com "admin")
  /senha <usuario> [nova senha]       redefine a senha de uma conta (derruba as sessões abertas dela)
  /adm <usuario>                      promove a administrador      /rebaixar <usuario>   volta a conta comum
  /usuarios [busca]                   lista as contas com o cargo
  /stats                              números gerais
  /ajuda                              mostra esta ajuda
  /sair                               encerra o servidor
"""
ROLE_NAME = {"creator": "criador", "admin": "adm", "user": "comum"}


def ask_pw(a, i):
    """Senha vinda do comando ou, se omitida, digitada sem eco."""
    if len(a) > i:
        return a[i]
    import getpass
    p = getpass.getpass("  senha: ")
    return p if p == getpass.getpass("  repita a senha: ") else None


def cmd(line):
    a = shlex.split(line)
    if not a:
        return
    c, a = a[0].lower().lstrip("/"), a[1:]
    if c in ("ajuda", "help", "?"):
        print(HELP)
    elif c == "criador":
        if not a:
            return print("  ! use /criador <usuario> [senha]")
        name = a[0].lower().lstrip("@")
        pw = ask_pw(a, 1)
        if not valid_pw(pw):
            return print(f"  ! senha inválida (precisa ter de {PW_MIN} a {PW_MAX} caracteres, e as duas digitadas iguais)")
        if not USER_RE.match(name):
            return print("  ! usuário: 3 a 20 caracteres, só letras minúsculas, números e _")
        old, u = creator(), get_user(name)
        if old and (not u or old["id"] != u["id"]):
            q("update users set role='admin' where id=?", (old["id"],), write=True)     # o criador anterior vira adm
            print(f"  (o criador anterior, @{old['username']}, agora é administrador)")
        if u:
            q("update users set role='creator' where id=?", (u["id"],), write=True)
            set_password(u["id"], pw)
        else:
            _, err = create_account(name, pw, role="creator")
            if err:
                return print("  !", err)
        print(f"  ✔ @{name} é o criador da U.A.N")
    elif c == "conta":
        if not a:
            return print("  ! use /conta <usuario> [senha] [admin]")
        role = "admin" if a[-1].lower() == "admin" and len(a) > 1 else "user"
        if role == "admin":
            a = a[:-1]
        pw = ask_pw(a, 1)
        _, err = create_account(a[0], pw, role=role) if valid_pw(pw) else (None, f"senha precisa ter de {PW_MIN} a {PW_MAX} caracteres (e as duas iguais)")
        print("  !", err) if err else print(f"  ✔ conta @{a[0].lower()} criada ({ROLE_NAME[role]})")
    elif c == "senha":
        u = get_user(a[0].lstrip("@")) if a else None
        if not u:
            return print("  ! use /senha <usuario> [nova senha] (a conta precisa existir)")
        pw = ask_pw(a, 1)
        if not valid_pw(pw):
            return print(f"  ! senha inválida (de {PW_MIN} a {PW_MAX} caracteres, e as duas iguais)")
        set_password(u["id"], pw)
        print(f"  ✔ senha de @{u['username']} redefinida")
    elif c in ("adm", "rebaixar"):
        u = get_user(a[0].lstrip("@")) if a else None
        if not u or u["role"] == "creator":
            return print(f"  ! use /{c} <usuario> (conta existente que não seja o criador)")
        q("update users set role=? where id=?", ("admin" if c == "adm" else "user", u["id"]), write=True)
        print(f"  ✔ @{u['username']} agora é {'administrador' if c == 'adm' else 'conta comum'}")
    elif c == "usuarios":
        s = "%" + (a[0].lower() if a else "") + "%"
        for u in q("select * from users where username like ? order by id", (s,)):
            print(f"  #{u['id']:<4} @{u['username']:<20} {ROLE_NAME.get(u['role'] or 'user', 'comum'):<8} "
                  f"{count('select count(*) from posts where user_id=?', u['id']):>5} posts  "
                  f"{count('select count(*) from follows where followed_id=?', u['id']):>5} seguidores"
                  f"{'' if u['pw'] else '  (sem senha: use /senha)'}")
    elif c == "stats":
        print(f"  contas: {count('select count(*) from users')} | posts: {count('select count(*) from posts')}"
              f" | mensagens: {count('select count(*) from messages')}")
    elif c in ("sair", "exit", "quit"):
        os._exit(0)
    else:
        print("  ! comando desconhecido (digite /ajuda)")


def panel():
    time.sleep(1.2)
    print("\n  Shell U.A.N pronto. Digite /ajuda para ver os comandos.\n")
    while True:
        try:
            cmd(input("uan> "))
        except EOFError:
            return
        except Exception as e:
            print("  ! erro:", e)


# ============================================================ KEEP-ALIVE (ping a cada 70 s, sempre)
def keepalive_url(port):
    """Endereço que o ping chama. No Render usa o endereço público (RENDER_EXTERNAL_URL), para a requisição
    passar pelo proxy deles e contar como tráfego; KEEPALIVE_URL força outro; sem nenhum dos dois, chama o próprio servidor."""
    base = (os.environ.get("KEEPALIVE_URL") or os.environ.get("RENDER_EXTERNAL_URL") or f"http://127.0.0.1:{port}").strip().rstrip("/")
    return base + "/healthz"


def start_keepalive(port):
    """Thread que dispara uma requisição a cada PING_SECONDS (70) segundos, repetidamente e para sempre.
    Erros nunca derrubam o laço: ele só tenta de novo no próximo intervalo."""
    url = keepalive_url(port)

    def run():
        failing, nxt = False, time.monotonic() + PING_SECONDS
        while True:
            time.sleep(max(0, nxt - time.monotonic()))
            nxt += PING_SECONDS                       # agenda pelo relógio: o intervalo não acumula atraso
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "UAN-keepalive"})
                with urllib.request.urlopen(req, timeout=25) as r:
                    r.read(16)
                if failing:
                    print("  ✔ keep-alive voltou a responder")
                failing = False
            except Exception as e:
                if not failing:                        # registra só o início de uma sequência de falhas
                    print(f"  ! keep-alive falhou ({type(e).__name__}: {e}); continuo tentando a cada {PING_SECONDS}s")
                failing = True
    threading.Thread(target=run, daemon=True, name="keepalive").start()
    print(f"  ⏱ keep-alive: uma requisição a cada {PING_SECONDS}s em {url}")


def seed_creator():
    """Sem disco permanente (plano grátis do Render) o banco nasce vazio a cada reinício. Com CREATOR_USER e CREATOR_PASS
    definidos, o criador é criado sozinho quando ainda não existe um."""
    name, pw = (os.environ.get("CREATOR_USER") or "").strip().lower().lstrip("@"), os.environ.get("CREATOR_PASS") or ""
    if not name or creator():
        return
    if not USER_RE.match(name) or not valid_pw(pw):
        return print("  ! CREATOR_USER/CREATOR_PASS inválidos (usuário: 3-20 a-z 0-9 _; senha: %d a %d caracteres)" % (PW_MIN, PW_MAX))
    u = get_user(name)
    if u:
        q("update users set role='creator' where id=?", (u["id"],), write=True)
        set_password(u["id"], pw)
    else:
        _, err = create_account(name, pw, role="creator")
        if err:
            return print("  !", err)
    print(f"  ✔ criador @{name} criado a partir das variáveis de ambiente")


def bootstrap():
    init_db()
    social.init(DB)
    seed_creator()


bootstrap()


if __name__ == "__main__":
    if len(sys.argv) > 1:          # python app.py criador <usuario> [senha]  (roda o comando sem abrir o servidor)
        cmd(shlex.join(sys.argv[1:]))
        sys.exit(0)
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    port = int(os.environ.get("PORT", 5000))
    host = os.environ.get("HOST", "0.0.0.0" if ON_RENDER else "127.0.0.1")   # Render: 0.0.0.0; no PC: só local (HOST=0.0.0.0 abre para a rede local)
    print(f"\n  UNIFIED ALLY NETWORK - U.A.N no ar: http://127.0.0.1:{port}")
    if not creator():
        print("  ⚠ Ainda não há criador: ninguém consegue entrar. Defina com:  /criador <usuario> <senha>")
    elif count("select count(*) from users where pw is null"):
        print("  ⚠ Há contas antigas sem senha (não conseguem entrar). Defina com:  /senha <usuario> <senha>")
    start_keepalive(port)
    if sys.stdin.isatty() or os.environ.get("UAN_SHELL"):
        threading.Thread(target=panel, daemon=True).start()
    else:
        print("  (sem terminal interativo: para gerenciar contas use  python app.py <comando>, ex.: python app.py criador seuuser)")
    app.run(host=host, port=port, threaded=True, use_reloader=False)
