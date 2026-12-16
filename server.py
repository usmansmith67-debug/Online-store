#!/usr/bin/env python3
"""ShopEasy's dependency-free SQLite API and static development server."""

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import uuid
from datetime import datetime, timedelta, timezone
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit


ROOT = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("SHOPEASY_DB", ROOT / "shopeasy.sqlite3"))
SESSION_COOKIE = "shopeasy_session"
VISITOR_COOKIE = "shopeasy_visitor"
SESSION_HOURS = 8
ACTIVE_VISITOR_SECONDS = 5 * 60
MAX_JSON_BYTES = 1_000_000
MAX_IMAGE_BYTES = 3_000_000
ALLOWED_STATUSES = {
    "pending", "confirmed", "processing", "shipped", "delivered", "cancelled", "returned"
}
PAYMENT_METHODS = {"Cash on Delivery", "Easypaisa", "JazzCash", "Bank Transfer"}
IMAGE_MIMES = {
    ".jpg": (b"\xff\xd8\xff", "image/jpeg"),
    ".png": (b"\x89PNG\r\n\x1a\n", "image/png"),
    ".webp": (b"RIFF", "image/webp")
}
_secret_lock = threading.Lock()
_app_secret = None


class ClosingConnection(sqlite3.Connection):
    def __exit__(self, exc_type, exc_value, traceback):
        try:
            return super().__exit__(exc_type, exc_value, traceback)
        finally:
            self.close()


class APIError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH, timeout=10, factory=ClosingConnection)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 10000")
    return connection


def app_secret():
    global _app_secret
    if _app_secret is None:
        with _secret_lock:
            if _app_secret is None:
                with connect() as db:
                    row = db.execute("SELECT value FROM settings WHERE key='app_secret'").fetchone()
                    if row is None:
                        value = secrets.token_hex(32)
                        db.execute("INSERT INTO settings (key, value) VALUES ('app_secret', ?)", (value,))
                        _app_secret = value.encode("ascii")
                    else:
                        _app_secret = row["value"].encode("ascii")
    return _app_secret


def make_password_hash(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    return salt.hex(), hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 310_000).hex()


def verify_password(password, salt_hex, digest_hex):
    try:
        _, candidate = make_password_hash(password, bytes.fromhex(salt_hex))
        return hmac.compare_digest(candidate, digest_hex)
    except (ValueError, TypeError):
        return False


def validate_email(email):
    email = str(email or "").strip().lower()
    if len(email) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise APIError(HTTPStatus.BAD_REQUEST, "Enter a valid email address.")
    return email


def initialize_database():
    with connect() as db:
        db.executescript("""
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE COLLATE NOCASE,
                phone TEXT NOT NULL DEFAULT '',
                role TEXT NOT NULL CHECK(role IN ('customer','admin')),
                active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
                password_salt TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS login_attempts (
                email_hash TEXT PRIMARY KEY,
                failures INTEGER NOT NULL,
                window_started TEXT NOT NULL,
                locked_until TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS categories (
                slug TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE
            );
            CREATE TABLE IF NOT EXISTS products (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                category TEXT NOT NULL REFERENCES categories(slug),
                price_cents INTEGER NOT NULL CHECK(price_cents > 0),
                compare_at_cents INTEGER NOT NULL DEFAULT 0 CHECK(compare_at_cents >= 0),
                stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
                image TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                featured INTEGER NOT NULL DEFAULT 0 CHECK(featured IN (0,1)),
                active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS orders (
                id TEXT PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                customer_name TEXT NOT NULL,
                customer_email TEXT NOT NULL,
                customer_phone TEXT NOT NULL,
                address TEXT NOT NULL,
                city TEXT NOT NULL,
                postal_code TEXT NOT NULL,
                payment_method TEXT NOT NULL,
                payment_status TEXT NOT NULL DEFAULT 'Pending'
                    CHECK(payment_status IN ('Pending','Paid','Failed','Refunded')),
                status TEXT NOT NULL DEFAULT 'pending'
                    CHECK(status IN ('pending','confirmed','processing','shipped','delivered','cancelled','returned')),
                tracking TEXT NOT NULL DEFAULT '',
                subtotal_cents INTEGER NOT NULL,
                total_cents INTEGER NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS order_items (
                id INTEGER PRIMARY KEY,
                order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
                product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
                product_name TEXT NOT NULL,
                quantity INTEGER NOT NULL CHECK(quantity > 0),
                unit_price_cents INTEGER NOT NULL CHECK(unit_price_cents > 0)
            );
            CREATE TABLE IF NOT EXISTS order_history (
                id INTEGER PRIMARY KEY,
                order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
                status TEXT NOT NULL,
                note TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS visitor_events (
                id INTEGER PRIMARY KEY,
                visitor_hash TEXT NOT NULL,
                path TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS visitors (
                visitor_hash TEXT PRIMARY KEY,
                first_seen TEXT NOT NULL,
                last_seen TEXT NOT NULL,
                visits INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS notifications (
                id INTEGER PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                kind TEXT NOT NULL,
                message TEXT NOT NULL,
                created_at TEXT NOT NULL,
                read_at TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
            CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
            CREATE INDEX IF NOT EXISTS idx_visitor_events_created ON visitor_events(created_at);
            CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);
        """)
        db.executemany(
            "INSERT OR IGNORE INTO categories(slug,name) VALUES (?,?)",
            [("electronics", "Electronics"), ("fashion", "Fashion"), ("home", "Home & Living")]
        )
        db.execute(
            "INSERT OR IGNORE INTO settings(key,value) VALUES ('app_secret',?)",
            (secrets.token_hex(32),)
        )

        # These are the storefront's existing illustrative listings; inventory starts at zero.
        seed = [
            ("watch", "Smart Watch Series 8", "electronics", 19999, 24999, "assets/images/watch.jpg"),
            ("earbuds", "Wireless Earbuds", "electronics", 5999, 7499, "assets/images/earbuds.jpg"),
            ("backpack", "Laptop Backpack", "fashion", 3999, 4999, "assets/images/backpack.jpg"),
            ("camera", "Canon DSLR Camera", "electronics", 49999, 59999, "assets/images/camera.jpg"),
            ("plant", "Indoor Plant", "home", 2499, 2999, "assets/images/plant.jpg")
        ]
        for product_id, name, category, price, compare_at, image in seed:
            db.execute("""
                INSERT OR IGNORE INTO products
                    (id,name,category,price_cents,compare_at_cents,stock,image,featured,created_at)
                VALUES (?,?,?,?,?,0,?,1,?)
            """, (product_id, name, category, price, compare_at, image, utc_now()))


def create_admin(email, name, password):
    email = validate_email(email)
    name = str(name).strip()
    if not 2 <= len(name) <= 100:
        raise ValueError("Admin name must contain 2 to 100 characters.")
    if not 12 <= len(password) <= 1024:
        raise ValueError("Admin password must contain 12 to 1024 characters.")
    salt, digest = make_password_hash(password)
    with connect() as db:
        db.execute("""
            INSERT INTO users(name,email,role,active,password_salt,password_hash,created_at)
            VALUES (?,?, 'admin',1,?,?,?)
        """, (name.strip(), email, salt, digest, utc_now()))


def hashed_token(token, purpose):
    return hmac.new(app_secret(), f"{purpose}:{token}".encode(), hashlib.sha256).hexdigest()


def record_notification(db, user_id, kind, message):
    db.execute(
        "INSERT INTO notifications(user_id,kind,message,created_at) VALUES (?,?,?,?)",
        (user_id, kind, message[:300], utc_now())
    )


def product_json(row):
    return {
        "id": row["id"], "name": row["name"], "category": row["category"],
        "price": row["price_cents"] / 100, "compareAt": row["compare_at_cents"] / 100,
        "stock": row["stock"], "image": row["image"], "description": row["description"],
        "featured": bool(row["featured"]), "active": bool(row["active"])
    }


def order_json(db, row, include_customer=True):
    items = db.execute(
        "SELECT product_id,product_name,quantity,unit_price_cents FROM order_items WHERE order_id=?",
        (row["id"],)
    ).fetchall()
    history = db.execute(
        "SELECT status,note,created_at FROM order_history WHERE order_id=? ORDER BY id",
        (row["id"],)
    ).fetchall()
    result = {
        "id": row["id"], "createdAt": row["created_at"], "status": row["status"],
        "paymentMethod": row["payment_method"], "paymentStatus": row["payment_status"],
        "subtotal": row["subtotal_cents"] / 100, "total": row["total_cents"] / 100,
        "tracking": row["tracking"],
        "items": [{
            "id": item["product_id"], "name": item["product_name"],
            "quantity": item["quantity"], "price": item["unit_price_cents"] / 100
        } for item in items],
        "history": [dict(item) for item in history]
    }
    if include_customer:
        result["customer"] = {
            "name": row["customer_name"], "email": row["customer_email"],
            "phone": row["customer_phone"], "address": row["address"],
            "city": row["city"], "postalCode": row["postal_code"]
        }
    return result


class ShopEasyHandler(SimpleHTTPRequestHandler):
    server_version = "ShopEasy/1.0"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, format_string, *args):
        # Requests and source addresses may contain personal or tracking data.
        return

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy", "frame-ancestors 'none'")
        super().end_headers()

    def do_GET(self):
        if urlsplit(self.path).path.startswith("/api/"):
            self.handle_api("GET")
        else:
            super().do_GET()

    def list_directory(self, path):
        self.send_error(HTTPStatus.FORBIDDEN, "Directory listing is disabled.")
        return None

    def send_head(self):
        resolved = Path(self.translate_path(self.path)).resolve()
        restricted = {
            DB_PATH.resolve(), Path(str(DB_PATH) + "-wal").resolve(),
            Path(str(DB_PATH) + "-shm").resolve(), (ROOT / "server.py").resolve(),
            (ROOT / "test_server.py").resolve()
        }
        relative_parts = resolved.relative_to(ROOT).parts
        if resolved in restricted or any(part.startswith(".") or part == "__pycache__" for part in relative_parts):
            self.send_error(HTTPStatus.NOT_FOUND, "Not found.")
            return None
        return super().send_head()

    def do_POST(self):
        self.handle_api("POST")

    def do_PATCH(self):
        self.handle_api("PATCH")

    def do_DELETE(self):
        self.handle_api("DELETE")

    def send_json(self, payload, status=HTTPStatus.OK, headers=None):
        body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        if headers:
            for name, value in headers:
                self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def json_body(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise APIError(HTTPStatus.BAD_REQUEST, "Invalid request length.")
        image_request = urlsplit(self.path).path == "/api/admin/images"
        body_limit = (MAX_IMAGE_BYTES * 4 // 3) + 4096 if image_request else MAX_JSON_BYTES
        if length < 1 or length > body_limit:
            raise APIError(HTTPStatus.BAD_REQUEST, "Request body is missing or too large.")
        if self.headers.get_content_type() != "application/json":
            raise APIError(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Send JSON with Content-Type application/json.")
        try:
            data = json.loads(self.rfile.read(length))
        except (json.JSONDecodeError, UnicodeDecodeError):
            raise APIError(HTTPStatus.BAD_REQUEST, "Request body must be valid JSON.")
        if not isinstance(data, dict):
            raise APIError(HTTPStatus.BAD_REQUEST, "Request body must be a JSON object.")
        return data

    def cookie_value(self, name):
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get("Cookie", ""))
        except Exception:
            return ""
        morsel = cookies.get(name)
        return morsel.value if morsel else ""

    def set_cookie(self, name, value, max_age, http_only=True):
        secure = "; Secure" if os.environ.get("SHOPEASY_SECURE_COOKIE") == "1" else ""
        http_only_value = "; HttpOnly" if http_only else ""
        return (f"{name}={value}; Path=/; Max-Age={max_age}; SameSite=Strict"
                f"{http_only_value}{secure}")

    def current_user(self, required_role=None):
        raw_token = self.cookie_value(SESSION_COOKIE)
        if not raw_token:
            raise APIError(HTTPStatus.UNAUTHORIZED, "Please sign in.")
        with connect() as db:
            row = db.execute("""
                SELECT u.id,u.name,u.email,u.phone,u.role,u.active,u.created_at,s.expires_at
                FROM sessions s JOIN users u ON u.id=s.user_id
                WHERE s.token_hash=?
            """, (hashed_token(raw_token, "session"),)).fetchone()
            if not row or not row["active"] or row["expires_at"] <= utc_now():
                if row:
                    db.execute("DELETE FROM sessions WHERE token_hash=?", (hashed_token(raw_token, "session"),))
                raise APIError(HTTPStatus.UNAUTHORIZED, "Please sign in again.")
            if required_role and row["role"] != required_role:
                raise APIError(HTTPStatus.FORBIDDEN, "You do not have permission to access this resource.")
            return dict(row)

    def check_request_origin(self):
        origin = self.headers.get("Origin")
        if not origin:
            return
        parsed = urlsplit(origin)
        host = self.headers.get("Host", "")
        if parsed.netloc != host or parsed.scheme not in ("http", "https"):
            raise APIError(HTTPStatus.FORBIDDEN, "Cross-origin requests are not allowed.")

    def handle_api(self, method):
        path = unquote(urlsplit(self.path).path)
        try:
            if method in {"POST", "PATCH", "DELETE"}:
                self.check_request_origin()
            if method == "POST" and path in ("/api/auth/register", "/api/auth/login", "/api/admin/login"):
                body = self.json_body()
                self.auth_route(path, body)
                return
            if method == "POST" and path == "/api/visitors/page":
                self.track_visitor()
                return
            if method == "GET" and path == "/api/products":
                with connect() as db:
                    rows = db.execute("SELECT * FROM products WHERE active=1 ORDER BY featured DESC,created_at DESC").fetchall()
                self.send_json({"products": [product_json(row) for row in rows]})
                return
            if method == "GET" and path == "/api/categories":
                with connect() as db:
                    rows = db.execute("SELECT slug,name FROM categories ORDER BY name").fetchall()
                self.send_json({"categories": [dict(row) for row in rows]})
                return
            if path == "/api/auth/logout" and method == "POST":
                self.logout()
                return
            if path == "/api/me" and method == "GET":
                user = self.current_user()
                self.send_json({"user": {key: user[key] for key in ("id", "name", "email", "phone", "role", "created_at")}})
                return
            if path == "/api/me" and method == "PATCH":
                self.update_profile(self.json_body())
                return
            if path == "/api/orders" and method == "POST":
                self.create_order(self.json_body())
                return
            if path == "/api/orders" and method == "GET":
                self.customer_orders()
                return
            if path.startswith("/api/orders/") and method == "POST" and path.endswith("/cancel"):
                self.cancel_customer_order(path.split("/")[-2])
                return
            if path.startswith("/api/admin/"):
                self.admin_route(method, path)
                return
            raise APIError(HTTPStatus.NOT_FOUND, "API route not found.")
        except APIError as error:
            self.send_json({"error": error.message}, error.status)
        except sqlite3.IntegrityError:
            self.send_json({"error": "The requested change conflicts with existing data."}, HTTPStatus.CONFLICT)
        except (ValueError, TypeError, KeyError) as error:
            self.send_json({"error": str(error) or "Invalid request data."}, HTTPStatus.BAD_REQUEST)

    def auth_route(self, path, body):
        if path == "/api/auth/register":
            name = str(body.get("name", "")).strip()
            password = str(body.get("password", ""))
            email = validate_email(body.get("email"))
            if len(name) < 2 or len(name) > 100 or len(password) < 10:
                raise APIError(HTTPStatus.BAD_REQUEST, "Name must be at least 2 characters and password at least 10.")
            salt, digest = make_password_hash(password)
            try:
                with connect() as db:
                    cursor = db.execute("""
                        INSERT INTO users(name,email,phone,role,active,password_salt,password_hash,created_at)
                        VALUES (?,?,?,'customer',1,?,?,?)
                    """, (name, email, str(body.get("phone", ""))[:40], salt, digest, utc_now()))
                    user_id = cursor.lastrowid
                    record_notification(db, None, "customer_registered", f"New customer registered: {name}")
            except sqlite3.IntegrityError:
                raise APIError(HTTPStatus.CONFLICT, "An account with that email already exists.")
            self.start_session(user_id, HTTPStatus.CREATED)
            return

        email = validate_email(body.get("email"))
        password = str(body.get("password", ""))
        admin_only = path == "/api/admin/login"
        if len(password) > 1024:
            raise APIError(HTTPStatus.UNAUTHORIZED, "Email or password is incorrect.")
        email_hash = hashed_token(email, "login-email")
        now = datetime.now(timezone.utc)
        with connect() as db:
            attempt = db.execute("SELECT * FROM login_attempts WHERE email_hash=?", (email_hash,)).fetchone()
            if attempt and attempt["locked_until"] and attempt["locked_until"] > now.isoformat(timespec="seconds"):
                raise APIError(HTTPStatus.TOO_MANY_REQUESTS, "Too many sign-in attempts. Try again later.")
        with connect() as db:
            row = db.execute("SELECT * FROM users WHERE email=? COLLATE NOCASE", (email,)).fetchone()
        valid = row and row["active"] and verify_password(password, row["password_salt"], row["password_hash"])
        if not valid or (admin_only and row["role"] != "admin"):
            with connect() as db:
                attempt = db.execute("SELECT * FROM login_attempts WHERE email_hash=?", (email_hash,)).fetchone()
                if attempt and (now - datetime.fromisoformat(attempt["window_started"])).total_seconds() < 900:
                    failures = attempt["failures"] + 1
                    locked_until = (now + timedelta(minutes=15)).isoformat(timespec="seconds") if failures >= 8 else ""
                    db.execute("UPDATE login_attempts SET failures=?,locked_until=? WHERE email_hash=?",
                               (failures, locked_until, email_hash))
                else:
                    db.execute("""
                        INSERT INTO login_attempts(email_hash,failures,window_started,locked_until)
                        VALUES (?,1,?,'')
                        ON CONFLICT(email_hash) DO UPDATE SET failures=1,window_started=excluded.window_started,locked_until=''
                    """, (email_hash, now.isoformat(timespec="seconds")))
            raise APIError(HTTPStatus.UNAUTHORIZED, "Email or password is incorrect.")
        if not admin_only and row["role"] != "customer":
            raise APIError(HTTPStatus.FORBIDDEN, "Use the administrator sign-in page.")
        with connect() as db:
            db.execute("DELETE FROM login_attempts WHERE email_hash=?", (email_hash,))
        self.start_session(row["id"])

    def start_session(self, user_id, status=HTTPStatus.OK):
        token = secrets.token_urlsafe(32)
        expires = (datetime.now(timezone.utc) + timedelta(hours=SESSION_HOURS)).isoformat(timespec="seconds")
        with connect() as db:
            db.execute("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,?)",
                       (hashed_token(token, "session"), user_id, expires))
            user = db.execute("SELECT id,name,email,phone,role,created_at FROM users WHERE id=?", (user_id,)).fetchone()
        self.send_json({"user": dict(user)}, status, [
            ("Set-Cookie", self.set_cookie(SESSION_COOKIE, token, SESSION_HOURS * 3600))
        ])

    def logout(self):
        token = self.cookie_value(SESSION_COOKIE)
        if token:
            with connect() as db:
                db.execute("DELETE FROM sessions WHERE token_hash=?", (hashed_token(token, "session"),))
        self.send_json({"ok": True}, headers=[
            ("Set-Cookie", self.set_cookie(SESSION_COOKIE, "", 0))
        ])

    def track_visitor(self):
        body = self.json_body()
        path = str(body.get("path", "/"))[:100]
        if not re.fullmatch(r"/[a-z0-9/_-]*", path):
            raise APIError(HTTPStatus.BAD_REQUEST, "Invalid analytics page.")
        token = self.cookie_value(VISITOR_COOKIE)
        is_new = not re.fullmatch(r"[a-f0-9]{64}", token)
        if is_new:
            token = secrets.token_hex(32)
        visitor_hash = hashed_token(token, "visitor")
        now = utc_now()
        with connect() as db:
            row = db.execute("SELECT visits FROM visitors WHERE visitor_hash=?", (visitor_hash,)).fetchone()
            if row:
                db.execute("UPDATE visitors SET last_seen=?,visits=visits+1 WHERE visitor_hash=?", (now, visitor_hash))
            else:
                db.execute("INSERT INTO visitors(visitor_hash,first_seen,last_seen,visits) VALUES (?,?,?,1)",
                           (visitor_hash, now, now))
            db.execute("INSERT INTO visitor_events(visitor_hash,path,created_at) VALUES (?,?,?)",
                       (visitor_hash, path, now))
        headers = []
        if is_new:
            headers.append(("Set-Cookie", self.set_cookie(VISITOR_COOKIE, token, 365 * 24 * 3600, False)))
        self.send_json({"ok": True}, headers=headers)

    def create_order(self, body):
        customer = body.get("customer")
        items = body.get("items")
        if not isinstance(customer, dict) or not isinstance(items, list) or not items or len(items) > 50:
            raise APIError(HTTPStatus.BAD_REQUEST, "Provide customer details and at least one product.")
        name = str(customer.get("name", "")).strip()
        email = validate_email(customer.get("email"))
        phone = str(customer.get("phone", "")).strip()
        address = str(customer.get("address", "")).strip()
        city = str(customer.get("city", "")).strip()
        postal_code = str(customer.get("postalCode", "")).strip()
        method = str(body.get("paymentMethod", "Cash on Delivery"))
        if not all((name, phone, address, city, postal_code)) or len(name) > 100 or len(address) > 300:
            raise APIError(HTTPStatus.BAD_REQUEST, "Complete all shipping and contact fields.")
        if method not in PAYMENT_METHODS:
            raise APIError(HTTPStatus.BAD_REQUEST, "Choose a supported payment method.")
        user = None
        try:
            user = self.current_user("customer")
        except APIError as error:
            if error.status != HTTPStatus.UNAUTHORIZED:
                raise
        order_id = f"SE-{uuid.uuid4().hex[:12].upper()}"
        with connect() as db:
            db.execute("BEGIN IMMEDIATE")
            subtotal = 0
            normalized = []
            for item in items:
                if not isinstance(item, dict):
                    raise APIError(HTTPStatus.BAD_REQUEST, "Each order item must be a product object.")
                product_id = str(item.get("id", ""))
                quantity = item.get("quantity")
                if not isinstance(quantity, int) or quantity < 1 or quantity > 99:
                    raise APIError(HTTPStatus.BAD_REQUEST, "Product quantity must be between 1 and 99.")
                product = db.execute("SELECT * FROM products WHERE id=? AND active=1", (product_id,)).fetchone()
                if not product or product["stock"] < quantity:
                    raise APIError(HTTPStatus.CONFLICT, f"{product['name'] if product else 'A product'} is unavailable or has insufficient stock.")
                subtotal += product["price_cents"] * quantity
                normalized.append((product, quantity))
            db.execute("""
                INSERT INTO orders(id,user_id,customer_name,customer_email,customer_phone,address,city,postal_code,
                    payment_method,subtotal_cents,total_cents,created_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
            """, (order_id, user["id"] if user else None, name, email, phone, address, city, postal_code,
                  method, subtotal, subtotal, utc_now()))
            for product, quantity in normalized:
                db.execute("INSERT INTO order_items(order_id,product_id,product_name,quantity,unit_price_cents) VALUES (?,?,?,?,?)",
                           (order_id, product["id"], product["name"], quantity, product["price_cents"]))
                db.execute("UPDATE products SET stock=stock-? WHERE id=?", (quantity, product["id"]))
                remaining = product["stock"] - quantity
                if remaining == 0:
                    record_notification(db, None, "out_of_stock", f"{product['name']} is out of stock.")
            db.execute("INSERT INTO order_history(order_id,status,note,created_at) VALUES (?,'pending','Order placed',?)",
                       (order_id, utc_now()))
            record_notification(db, None, "new_order", f"New order {order_id} placed.")
        with connect() as db:
            row = db.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone()
            result = order_json(db, row)
        self.send_json({"order": result}, HTTPStatus.CREATED)

    def customer_orders(self):
        user = self.current_user("customer")
        with connect() as db:
            rows = db.execute("SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC", (user["id"],)).fetchall()
            result = [order_json(db, row, False) for row in rows]
        self.send_json({"orders": result})

    def update_profile(self, body):
        user = self.current_user("customer")
        name = str(body.get("name", "")).strip()
        phone = str(body.get("phone", "")).strip()[:40]
        if not 2 <= len(name) <= 100:
            raise APIError(HTTPStatus.BAD_REQUEST, "Name must contain 2 to 100 characters.")
        with connect() as db:
            db.execute("UPDATE users SET name=?,phone=? WHERE id=?", (name, phone, user["id"]))
        self.send_json({"ok": True})

    def cancel_customer_order(self, order_id):
        user = self.current_user("customer")
        with connect() as db:
            row = db.execute("SELECT * FROM orders WHERE id=? AND user_id=?", (order_id, user["id"])).fetchone()
            if not row:
                raise APIError(HTTPStatus.NOT_FOUND, "Order not found.")
            if row["status"] not in ("pending", "confirmed"):
                raise APIError(HTTPStatus.CONFLICT, "This order can no longer be cancelled.")
            db.execute("UPDATE orders SET status='cancelled' WHERE id=?", (order_id,))
            db.execute("INSERT INTO order_history(order_id,status,note,created_at) VALUES (?,'cancelled','Cancelled by customer',?)",
                       (order_id, utc_now()))
            record_notification(db, None, "customer_cancelled", f"Customer cancelled order {order_id}.")
            for item in db.execute("SELECT product_id,quantity FROM order_items WHERE order_id=?", (order_id,)):
                if item["product_id"]:
                    db.execute("UPDATE products SET stock=stock+? WHERE id=?", (item["quantity"], item["product_id"]))
        self.send_json({"ok": True})

    def admin_route(self, method, path):
        admin = self.current_user("admin")
        if path == "/api/admin/summary" and method == "GET":
            self.admin_summary()
        elif path == "/api/admin/analytics" and method == "GET":
            self.admin_analytics()
        elif path == "/api/admin/customers" and method == "GET":
            self.admin_customers()
        elif path.startswith("/api/admin/customers/") and method == "GET":
            self.customer_detail(int(path.rsplit("/", 1)[1]))
        elif path.startswith("/api/admin/customers/") and method == "PATCH":
            self.update_customer(int(path.rsplit("/", 1)[1]), self.json_body())
        elif path == "/api/admin/orders" and method == "GET":
            self.admin_orders()
        elif path.startswith("/api/admin/orders/") and method == "PATCH":
            self.update_order(path.rsplit("/", 1)[1], self.json_body())
        elif path == "/api/admin/payments" and method == "GET":
            self.admin_payments()
        elif path == "/api/admin/products" and method == "GET":
            self.admin_products()
        elif path == "/api/admin/products" and method == "POST":
            self.save_product(self.json_body(), None)
        elif path.startswith("/api/admin/products/") and method == "PATCH":
            self.save_product(self.json_body(), path.rsplit("/", 1)[1])
        elif path.startswith("/api/admin/products/") and method == "DELETE":
            self.delete_product(path.rsplit("/", 1)[1])
        elif path == "/api/admin/categories" and method == "GET":
            self.admin_categories()
        elif path == "/api/admin/categories" and method == "POST":
            self.save_category(self.json_body())
        elif path.startswith("/api/admin/categories/") and method == "DELETE":
            self.delete_category(path.rsplit("/", 1)[1])
        elif path == "/api/admin/notifications" and method == "GET":
            self.admin_notifications()
        elif path.startswith("/api/admin/notifications/") and method == "PATCH":
            self.mark_notification(int(path.rsplit("/", 1)[1]))
        elif path == "/api/admin/images" and method == "POST":
            self.upload_image(self.json_body())
        elif path == "/api/admin/logout" and method == "POST":
            self.logout()
        elif path == "/api/admin/me" and method == "GET":
            self.send_json({"user": {key: admin[key] for key in ("id", "name", "email", "role")}})
        else:
            raise APIError(HTTPStatus.NOT_FOUND, "Admin API route not found.")

    def admin_summary(self):
        today = datetime.now(timezone.utc).date()
        week_start = today - timedelta(days=today.weekday())
        month_start = today.replace(day=1)

        def visitor_count(db, start, end=None, unique=False):
            column = "COUNT(DISTINCT visitor_hash)" if unique else "COUNT(*)"
            sql = f"SELECT {column} AS n FROM visitor_events WHERE date(created_at)>=?"
            args = [start.isoformat()]
            if end:
                sql += " AND date(created_at)<?"
                args.append(end.isoformat())
            return db.execute(sql, args).fetchone()["n"]

        with connect() as db:
            counts = {row["status"]: row["count"] for row in db.execute(
                "SELECT status,COUNT(*) AS count FROM orders GROUP BY status")}
            revenue = db.execute("SELECT COALESCE(SUM(total_cents),0) AS value FROM orders WHERE payment_status='Paid'").fetchone()["value"]
            values = {
                "visitors": db.execute("SELECT COUNT(*) AS n FROM visitor_events").fetchone()["n"],
                "uniqueVisitors": db.execute("SELECT COUNT(*) AS n FROM visitors").fetchone()["n"],
                "returningVisitors": db.execute("SELECT COUNT(*) AS n FROM visitors WHERE visits>1").fetchone()["n"],
                "visitorsToday": visitor_count(db, today),
                "uniqueVisitorsToday": visitor_count(db, today, unique=True),
                "visitorsThisWeek": visitor_count(db, week_start),
                "uniqueVisitorsThisWeek": visitor_count(db, week_start, unique=True),
                "visitorsThisMonth": visitor_count(db, month_start),
                "uniqueVisitorsThisMonth": visitor_count(db, month_start, unique=True),
                "activeVisitors": db.execute("SELECT COUNT(*) AS n FROM visitors WHERE last_seen>=?",
                    ((datetime.now(timezone.utc)-timedelta(seconds=ACTIVE_VISITOR_SECONDS)).isoformat(timespec="seconds"),)).fetchone()["n"],
                "registeredUsers": db.execute("SELECT COUNT(*) AS n FROM users WHERE role='customer'").fetchone()["n"],
                "products": db.execute("SELECT COUNT(*) AS n FROM products WHERE active=1").fetchone()["n"],
                "orders": db.execute("SELECT COUNT(*) AS n FROM orders").fetchone()["n"],
                "revenue": revenue / 100,
                "pendingNotifications": db.execute("SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL").fetchone()["n"]
            }
            values["orderStatuses"] = {status: counts.get(status, 0) for status in sorted(ALLOWED_STATUSES)}
        self.send_json(values)

    def admin_analytics(self):
        now = datetime.now(timezone.utc)
        today = now.date()

        def month_start(offset):
            index = today.year * 12 + today.month - 1 - offset
            return datetime(index // 12, index % 12 + 1, 1, tzinfo=timezone.utc).date()

        with connect() as db:
            visitor_days = []
            sales_days = []
            for offset in range(29, -1, -1):
                day = (now - timedelta(days=offset)).date().isoformat()
                visitor_days.append({
                    "date": day,
                    "visits": db.execute("SELECT COUNT(*) n FROM visitor_events WHERE substr(created_at,1,10)=?", (day,)).fetchone()["n"],
                    "unique": db.execute("SELECT COUNT(DISTINCT visitor_hash) n FROM visitor_events WHERE substr(created_at,1,10)=?", (day,)).fetchone()["n"]
                })
                sales_days.append({
                    "date": day,
                    "revenue": db.execute("SELECT COALESCE(SUM(total_cents),0) n FROM orders WHERE payment_status='Paid' AND substr(created_at,1,10)=?", (day,)).fetchone()["n"] / 100
                })
            visitor_weeks = []
            sales_weeks = []
            current_week = today - timedelta(days=today.weekday())
            for offset in range(11, -1, -1):
                start = current_week - timedelta(weeks=offset)
                end = start + timedelta(days=7)
                visitor_weeks.append({
                    "date": start.isoformat(),
                    "visits": db.execute("SELECT COUNT(*) n FROM visitor_events WHERE date(created_at)>=? AND date(created_at)<?",
                                         (start.isoformat(), end.isoformat())).fetchone()["n"],
                    "unique": db.execute("SELECT COUNT(DISTINCT visitor_hash) n FROM visitor_events WHERE date(created_at)>=? AND date(created_at)<?",
                                         (start.isoformat(), end.isoformat())).fetchone()["n"]
                })
                sales_weeks.append({
                    "date": start.isoformat(),
                    "revenue": db.execute("SELECT COALESCE(SUM(total_cents),0) n FROM orders WHERE payment_status='Paid' AND date(created_at)>=? AND date(created_at)<?",
                                          (start.isoformat(), end.isoformat())).fetchone()["n"] / 100
                })
            visitor_months = []
            sales_months = []
            for offset in range(11, -1, -1):
                start = month_start(offset)
                end = month_start(offset - 1) if offset else month_start(-1)
                visitor_months.append({
                    "date": start.isoformat(),
                    "visits": db.execute("SELECT COUNT(*) n FROM visitor_events WHERE date(created_at)>=? AND date(created_at)<?",
                                         (start.isoformat(), end.isoformat())).fetchone()["n"],
                    "unique": db.execute("SELECT COUNT(DISTINCT visitor_hash) n FROM visitor_events WHERE date(created_at)>=? AND date(created_at)<?",
                                         (start.isoformat(), end.isoformat())).fetchone()["n"]
                })
                sales_months.append({
                    "date": start.isoformat(),
                    "revenue": db.execute("SELECT COALESCE(SUM(total_cents),0) n FROM orders WHERE payment_status='Paid' AND date(created_at)>=? AND date(created_at)<?",
                                          (start.isoformat(), end.isoformat())).fetchone()["n"] / 100
                })
            pages = db.execute("""
                SELECT path,COUNT(*) AS views,COUNT(DISTINCT visitor_hash) AS visitors
                FROM visitor_events GROUP BY path ORDER BY views DESC LIMIT 10
            """).fetchall()
            products = db.execute("""
                SELECT oi.product_name AS name, SUM(oi.quantity) AS quantity,
                    SUM(oi.quantity*oi.unit_price_cents)/100.0 AS sales
                FROM order_items oi JOIN orders o ON o.id=oi.order_id
                WHERE o.status NOT IN ('cancelled','returned')
                GROUP BY oi.product_name ORDER BY quantity DESC LIMIT 5
            """).fetchall()
            categories = db.execute("""
                SELECT c.name,COALESCE(SUM(oi.quantity),0) AS quantity
                FROM categories c LEFT JOIN products p ON p.category=c.slug
                LEFT JOIN order_items oi ON oi.product_id=p.id
                LEFT JOIN orders o ON o.id=oi.order_id AND o.status NOT IN ('cancelled','returned')
                GROUP BY c.slug ORDER BY quantity DESC
            """).fetchall()
            completed = db.execute("SELECT COUNT(*) n,COALESCE(AVG(total_cents),0) avg FROM orders WHERE status='delivered'").fetchone()
            yearly = []
            for year in range(today.year - 4, today.year + 1):
                total = db.execute("""
                    SELECT COALESCE(SUM(total_cents),0) AS amount FROM orders
                    WHERE payment_status='Paid' AND substr(created_at,1,4)=?
                """, (str(year),)).fetchone()["amount"]
                yearly.append({"year": year, "date": f"{year}-01-01", "label": str(year), "revenue": total / 100})
        self.send_json({
            "visitorsByDay": visitor_days, "visitorsByWeek": visitor_weeks, "visitorsByMonth": visitor_months,
            "salesByDay": sales_days, "salesByWeek": sales_weeks, "salesByMonth": sales_months,
            "topPages": [dict(row) for row in pages], "bestSellers": [dict(row) for row in products],
            "popularCategories": [dict(row) for row in categories],
            "completedOrders": completed["n"], "averageOrderValue": completed["avg"] / 100,
            "yearlySales": yearly
        })

    def admin_customers(self):
        query = parse_qs(urlsplit(self.path).query)
        search = (query.get("q", [""])[0] or "").strip()[:100]
        status = query.get("status", ["all"])[0]
        sql = """
            SELECT u.id,u.name,u.email,u.phone,u.created_at,u.active,
                COUNT(DISTINCT o.id) AS orders,
                COALESCE(SUM(CASE WHEN o.payment_status='Paid' THEN o.total_cents ELSE 0 END),0) AS spending
            FROM users u LEFT JOIN orders o ON o.user_id=u.id
            WHERE u.role='customer' AND (u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)
        """
        args = [f"%{search}%"] * 3
        if status == "active":
            sql += " AND u.active=1"
        elif status == "inactive":
            sql += " AND u.active=0"
        sql += " GROUP BY u.id ORDER BY u.created_at DESC LIMIT 500"
        with connect() as db:
            rows = db.execute(sql, args).fetchall()
        self.send_json({"customers": [{
            "id": row["id"], "name": row["name"], "email": row["email"], "phone": row["phone"],
            "createdAt": row["created_at"], "active": bool(row["active"]), "orders": row["orders"],
            "spending": row["spending"] / 100
        } for row in rows]})

    def update_customer(self, customer_id, body):
        active = body.get("active")
        if not isinstance(active, bool):
            raise APIError(HTTPStatus.BAD_REQUEST, "Account status must be true or false.")
        with connect() as db:
            cursor = db.execute("UPDATE users SET active=? WHERE id=? AND role='customer'", (int(active), customer_id))
            if not cursor.rowcount:
                raise APIError(HTTPStatus.NOT_FOUND, "Customer not found.")
            if not active:
                db.execute("DELETE FROM sessions WHERE user_id=?", (customer_id,))
        self.send_json({"ok": True})

    def customer_detail(self, customer_id):
        with connect() as db:
            user = db.execute("""
                SELECT id,name,email,phone,created_at,active FROM users
                WHERE id=? AND role='customer'
            """, (customer_id,)).fetchone()
            if not user:
                raise APIError(HTTPStatus.NOT_FOUND, "Customer not found.")
            rows = db.execute("SELECT * FROM orders WHERE user_id=? ORDER BY created_at DESC", (customer_id,)).fetchall()
            result = {
                "customer": {**dict(user), "active": bool(user["active"])},
                "orders": [order_json(db, row) for row in rows]
            }
        self.send_json(result)

    def admin_orders(self):
        query = parse_qs(urlsplit(self.path).query)
        search = (query.get("q", [""])[0] or "").strip()[:100]
        status = query.get("status", ["all"])[0]
        sql = "SELECT * FROM orders WHERE (id LIKE ? OR customer_name LIKE ? OR customer_email LIKE ?)"
        args = [f"%{search}%"] * 3
        if status in ALLOWED_STATUSES:
            sql += " AND status=?"
            args.append(status)
        sql += " ORDER BY created_at DESC LIMIT 500"
        with connect() as db:
            rows = db.execute(sql, args).fetchall()
            result = [order_json(db, row) for row in rows]
        self.send_json({"orders": result})

    def update_order(self, order_id, body):
        status = str(body.get("status", ""))
        tracking = str(body.get("tracking", ""))[:120]
        note = str(body.get("note", ""))[:300]
        if status not in ALLOWED_STATUSES:
            raise APIError(HTTPStatus.BAD_REQUEST, "Choose a valid order status.")
        with connect() as db:
            row = db.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone()
            if not row:
                raise APIError(HTTPStatus.NOT_FOUND, "Order not found.")
            old_status = row["status"]
            if old_status in ("delivered", "cancelled", "returned") and status != old_status:
                raise APIError(HTTPStatus.CONFLICT, "Delivered, cancelled, and returned orders are final.")
            db.execute("UPDATE orders SET status=?,tracking=? WHERE id=?", (status, tracking, order_id))
            if status != old_status or tracking != row["tracking"]:
                db.execute("INSERT INTO order_history(order_id,status,note,created_at) VALUES (?,?,?,?)",
                           (order_id, status, note or (f"Tracking updated: {tracking}" if tracking else f"Status changed to {status}"), utc_now()))
                if row["user_id"]:
                    record_notification(db, row["user_id"], "order_update", f"Order {order_id} is now {status}.")
            if status == "cancelled" and old_status != "cancelled":
                record_notification(db, None, "admin_cancelled", f"Order {order_id} was cancelled.")
                for item in db.execute("SELECT product_id,quantity FROM order_items WHERE order_id=?", (order_id,)):
                    if item["product_id"]:
                        db.execute("UPDATE products SET stock=stock+? WHERE id=?", (item["quantity"], item["product_id"]))
            updated = db.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone()
            result = order_json(db, updated)
        self.send_json({"order": result})

    def admin_payments(self):
        with connect() as db:
            rows = db.execute("""
                SELECT id,customer_name,payment_method,total_cents,payment_status,created_at
                FROM orders ORDER BY created_at DESC LIMIT 500
            """).fetchall()
        self.send_json({"payments": [{
            "orderId": row["id"], "customer": row["customer_name"], "method": row["payment_method"],
            "amount": row["total_cents"] / 100, "status": row["payment_status"], "date": row["created_at"]
        } for row in rows]})

    def admin_products(self):
        with connect() as db:
            rows = db.execute("SELECT * FROM products ORDER BY created_at DESC").fetchall()
        self.send_json({"products": [product_json(row) for row in rows]})

    def save_product(self, body, product_id):
        name = str(body.get("name", "")).strip()
        category = str(body.get("category", ""))
        image = str(body.get("image", ""))
        description = str(body.get("description", ""))[:2000]
        try:
            price = round(float(body.get("price")) * 100)
            compare_at = round(float(body.get("compareAt") or 0) * 100)
            stock = int(body.get("stock", 0))
        except (ValueError, TypeError):
            raise APIError(HTTPStatus.BAD_REQUEST, "Price, discount price, and stock must be valid numbers.")
        featured = body.get("featured") is True
        if not 2 <= len(name) <= 150 or price <= 0 or compare_at < 0 or stock < 0 or stock > 1_000_000:
            raise APIError(HTTPStatus.BAD_REQUEST, "Enter a name, positive price, nonnegative discount and stock.")
        if not re.fullmatch(r"assets/images/[a-zA-Z0-9._/-]+", image) or ".." in image:
            raise APIError(HTTPStatus.BAD_REQUEST, "Choose a valid product image.")
        with connect() as db:
            if not db.execute("SELECT 1 FROM categories WHERE slug=?", (category,)).fetchone():
                raise APIError(HTTPStatus.BAD_REQUEST, "Choose an existing category.")
            current = db.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone() if product_id else None
            if product_id and not current:
                raise APIError(HTTPStatus.NOT_FOUND, "Product not found.")
            if product_id:
                db.execute("""
                    UPDATE products SET name=?,category=?,price_cents=?,compare_at_cents=?,stock=?,image=?,
                        description=?,featured=?,active=1 WHERE id=?
                """, (name, category, price, compare_at, stock, image, description, int(featured), product_id))
                if current["stock"] > 0 and stock == 0:
                    record_notification(db, None, "out_of_stock", f"{name} is out of stock.")
                saved_id = product_id
            else:
                saved_id = f"p-{uuid.uuid4().hex[:12]}"
                db.execute("""
                    INSERT INTO products(id,name,category,price_cents,compare_at_cents,stock,image,description,featured,created_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?)
                """, (saved_id, name, category, price, compare_at, stock, image, description, int(featured), utc_now()))
            row = db.execute("SELECT * FROM products WHERE id=?", (saved_id,)).fetchone()
        self.send_json({"product": product_json(row)}, HTTPStatus.OK if product_id else HTTPStatus.CREATED)

    def delete_product(self, product_id):
        with connect() as db:
            cursor = db.execute("UPDATE products SET active=0 WHERE id=?", (product_id,))
            if not cursor.rowcount:
                raise APIError(HTTPStatus.NOT_FOUND, "Product not found.")
        self.send_json({"ok": True})

    def admin_categories(self):
        with connect() as db:
            rows = db.execute("SELECT c.slug,c.name,COUNT(p.id) AS product_count FROM categories c LEFT JOIN products p ON p.category=c.slug AND p.active=1 GROUP BY c.slug ORDER BY c.name").fetchall()
        self.send_json({"categories": [dict(row) for row in rows]})

    def save_category(self, body):
        name = str(body.get("name", "")).strip()
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
        if not 2 <= len(name) <= 60 or not re.fullmatch(r"[a-z0-9-]{2,60}", slug):
            raise APIError(HTTPStatus.BAD_REQUEST, "Category name must contain 2 to 60 valid characters.")
        with connect() as db:
            db.execute("INSERT INTO categories(slug,name) VALUES (?,?)", (slug, name))
        self.send_json({"category": {"slug": slug, "name": name}}, HTTPStatus.CREATED)

    def delete_category(self, slug):
        with connect() as db:
            if db.execute("SELECT 1 FROM products WHERE category=? AND active=1", (slug,)).fetchone():
                raise APIError(HTTPStatus.CONFLICT, "Move or archive this category's products first.")
            if slug in {"electronics", "fashion", "home"}:
                raise APIError(HTTPStatus.CONFLICT, "Built-in categories cannot be deleted.")
            cursor = db.execute("DELETE FROM categories WHERE slug=?", (slug,))
            if not cursor.rowcount:
                raise APIError(HTTPStatus.NOT_FOUND, "Category not found.")
        self.send_json({"ok": True})

    def admin_notifications(self):
        query = parse_qs(urlsplit(self.path).query)
        with connect() as db:
            rows = db.execute("SELECT id,kind,message,created_at,read_at FROM notifications ORDER BY created_at DESC LIMIT 200").fetchall()
        self.send_json({"notifications": [dict(row) for row in rows]})

    def mark_notification(self, notification_id):
        with connect() as db:
            cursor = db.execute("UPDATE notifications SET read_at=? WHERE id=?", (utc_now(), notification_id))
            if not cursor.rowcount:
                raise APIError(HTTPStatus.NOT_FOUND, "Notification not found.")
        self.send_json({"ok": True})

    def upload_image(self, body):
        data_url = str(body.get("dataUrl", ""))
        match = re.fullmatch(r"data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)", data_url)
        if not match:
            raise APIError(HTTPStatus.BAD_REQUEST, "Upload a JPEG, PNG, or WebP image.")
        try:
            data = base64.b64decode(match.group(2), validate=True)
        except ValueError:
            raise APIError(HTTPStatus.BAD_REQUEST, "Image data is invalid.")
        if not data or len(data) > MAX_IMAGE_BYTES:
            raise APIError(HTTPStatus.BAD_REQUEST, "Images must be at most 3 MB.")
        mime_to_ext = {"jpeg": ".jpg", "png": ".png", "webp": ".webp"}
        extension = mime_to_ext[match.group(1)]
        signature, mime = IMAGE_MIMES[extension]
        if not data.startswith(signature) or (extension == ".webp" and data[8:12] != b"WEBP"):
            raise APIError(HTTPStatus.BAD_REQUEST, "Image format does not match its file contents.")
        directory = ROOT / "assets" / "images" / "uploads"
        directory.mkdir(parents=True, exist_ok=True)
        file_name = f"{uuid.uuid4().hex}{extension}"
        (directory / file_name).write_bytes(data)
        self.send_json({"image": f"assets/images/uploads/{file_name}"}, HTTPStatus.CREATED)

    def translate_path(self, path):
        # Static serving is restricted to the project root.
        parsed = urlsplit(path)
        relative = unquote(parsed.path).lstrip("/")
        resolved = (ROOT / relative).resolve()
        try:
            resolved.relative_to(ROOT)
        except ValueError:
            return str(ROOT / "__not_found__")
        return str(resolved)


def main():
    initialize_database()
    if len(sys.argv) > 1 and sys.argv[1] == "create-admin":
        if len(sys.argv) != 4:
            print("Usage: python server.py create-admin <email> <name>")
            return 2
        import getpass
        password = getpass.getpass("Admin password (12+ characters): ")
        try:
            create_admin(sys.argv[2], sys.argv[3], password)
        except (ValueError, sqlite3.IntegrityError) as error:
            print(f"Could not create admin: {error}", file=sys.stderr)
            return 1
        print(f"Administrator {sys.argv[2]} created.")
        return 0

    host = os.environ.get("SHOPEASY_HOST", "127.0.0.1")
    port = int(os.environ.get("SHOPEASY_PORT", "8000"))
    server = ThreadingHTTPServer((host, port), ShopEasyHandler)
    print(f"ShopEasy API and storefront listening on http://{host}:{port}")
    print("Use HTTPS through a trusted reverse proxy before deploying on a public network.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping ShopEasy.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
