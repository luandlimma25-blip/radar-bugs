import os, sqlite3, statistics, threading, time
from datetime import datetime, timezone
from flask import Flask, render_template, request, redirect, url_for, flash
import requests
from apscheduler.schedulers.background import BackgroundScheduler

APP_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(APP_DIR, "radar.db")
app = Flask(__name__)
app.secret_key = os.getenv("SECRET_KEY", "change-this-before-deploying")

def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    with db() as c:
        c.execute("""CREATE TABLE IF NOT EXISTS watches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            query TEXT NOT NULL, max_price REAL, drop_percent REAL DEFAULT 35,
            active INTEGER DEFAULT 1, created_at TEXT)""")
        c.execute("""CREATE TABLE IF NOT EXISTS observations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            watch_id INTEGER, item_id TEXT, title TEXT, price REAL,
            permalink TEXT, seller TEXT, condition TEXT, seen_at TEXT)""")
        c.execute("""CREATE TABLE IF NOT EXISTS alerts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            watch_id INTEGER, title TEXT, price REAL, old_price REAL,
            permalink TEXT, created_at TEXT)""")

def telegram(message):
    token, chat = os.getenv("TELEGRAM_BOT_TOKEN"), os.getenv("TELEGRAM_CHAT_ID")
    if not token or not chat:
        return
    try:
        requests.post(f"https://api.telegram.org/bot{token}/sendMessage",
                      json={"chat_id": chat, "text": message, "disable_web_page_preview": False},
                      timeout=10).raise_for_status()
    except requests.RequestException as e:
        app.logger.warning("Telegram notification failed: %s", e)

def scan_watch(w):
    token = os.getenv("ML_ACCESS_TOKEN")
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    try:
        response = requests.get("https://api.mercadolibre.com/sites/MLB/search",
                                params={"q": w["query"], "limit": 30}, headers=headers, timeout=20)
        response.raise_for_status()
        results = response.json().get("results", [])
    except requests.RequestException as e:
        app.logger.warning("Mercado Livre search failed for %s: %s", w["query"], e)
        return
    for item in results:
        price = item.get("price")
        if not isinstance(price, (int, float)):
            continue
        item_id = item.get("id", "")
        with db() as c:
            rows = c.execute("""SELECT price FROM observations WHERE item_id=?
                                ORDER BY id DESC LIMIT 20""", (item_id,)).fetchall()
            previous = [float(x["price"]) for x in rows]
            c.execute("""INSERT INTO observations
                (watch_id,item_id,title,price,permalink,seller,condition,seen_at)
                VALUES (?,?,?,?,?,?,?,?)""",
                (w["id"], item_id, item.get("title",""), price, item.get("permalink",""),
                 (item.get("seller") or {}).get("nickname",""),
                 item.get("condition",""), datetime.now(timezone.utc).isoformat()))
            baseline = statistics.median(previous) if len(previous) >= 3 else None
            threshold = float(w["drop_percent"] or 35)
            is_drop = baseline and price <= baseline * (1 - threshold/100)
            under_max = w["max_price"] is not None and price <= float(w["max_price"])
            if is_drop or under_max:
                exists = c.execute("SELECT id FROM alerts WHERE watch_id=? AND title=? AND price=? AND created_at > datetime('now','-12 hours')",
                                   (w["id"], item.get("title",""), price)).fetchone()
                if not exists:
                    old = baseline if baseline else float(w["max_price"] or price)
                    c.execute("""INSERT INTO alerts(watch_id,title,price,old_price,permalink,created_at)
                                 VALUES(?,?,?,?,?,?)""",
                              (w["id"], item.get("title",""), price, old, item.get("permalink",""),
                               datetime.now(timezone.utc).isoformat()))
                    telegram(f"🚨 RADAR BUGS\n{item.get('title','')}\nPreço: R$ {price:.2f}\nReferência: R$ {old:.2f}\n{item.get('permalink','')}")

def scan_all():
    with db() as c:
        watches = c.execute("SELECT * FROM watches WHERE active=1").fetchall()
    for w in watches:
        scan_watch(w)
        time.sleep(1)

@app.route("/")
def index():
    with db() as c:
        watches = c.execute("SELECT * FROM watches ORDER BY id DESC").fetchall()
        alerts = c.execute("SELECT * FROM alerts ORDER BY id DESC LIMIT 30").fetchall()
    return render_template("index.html", watches=watches, alerts=alerts)

@app.post("/add")
def add():
    query = request.form.get("query","").strip()
    if not query:
        flash("Digite o nome do produto.")
        return redirect(url_for("index"))
    max_price = request.form.get("max_price") or None
    drop = request.form.get("drop_percent") or 35
    with db() as c:
        c.execute("INSERT INTO watches(query,max_price,drop_percent,created_at) VALUES(?,?,?,?)",
                  (query, max_price, drop, datetime.now(timezone.utc).isoformat()))
    flash("Produto adicionado ao monitoramento.")
    return redirect(url_for("index"))

@app.post("/scan")
def scan():
    threading.Thread(target=scan_all, daemon=True).start()
    flash("Verificação iniciada. Atualize a página em instantes.")
    return redirect(url_for("index"))

@app.post("/toggle/<int:watch_id>")
def toggle(watch_id):
    with db() as c:
        c.execute("UPDATE watches SET active=1-active WHERE id=?", (watch_id,))
    return redirect(url_for("index"))

@app.post("/delete/<int:watch_id>")
def delete(watch_id):
    with db() as c:
        c.execute("DELETE FROM watches WHERE id=?", (watch_id,))
    return redirect(url_for("index"))

init_db()
if os.getenv("RUN_SCHEDULER", "true").lower() == "true":
    scheduler = BackgroundScheduler(daemon=True)
    scheduler.add_job(scan_all, "interval", minutes=int(os.getenv("SCAN_INTERVAL_MINUTES", "30")))
    scheduler.start()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "5000")))
