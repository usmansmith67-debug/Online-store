import http.cookiejar
import json
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import server


class APIIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        server.DB_PATH = Path(self.temp_dir.name) / "test.sqlite3"
        server._app_secret = None
        server.initialize_database()
        server.create_admin("admin@example.test", "Test Admin", "a-very-long-test-password")
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.ShopEasyHandler)
        self.httpd.daemon_threads = False
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.origin = f"http://127.0.0.1:{self.httpd.server_port}"

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=2)
        self.temp_dir.cleanup()

    def client(self):
        jar = http.cookiejar.CookieJar()
        return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

    def request(self, client, path, method="GET", body=None):
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(
            self.origin + path, data=data, method=method,
            headers={"Origin": self.origin, **({"Content-Type": "application/json"} if data is not None else {})}
        )
        try:
            response = client.open(request)
        except urllib.error.HTTPError as error:
            response = error
        try:
            payload = json.loads(response.read()) if response.headers.get_content_type() == "application/json" else {}
            return response.code, payload
        finally:
            response.close()

    def register_customer(self, client=None):
        client = client or self.client()
        status, result = self.request(client, "/api/auth/register", "POST", {
            "name": "Casey Customer", "email": "casey@example.test", "password": "customer-password-123"
        })
        self.assertEqual(status, 201)
        return client, result["user"]

    def login_admin(self, client=None):
        client = client or self.client()
        status, result = self.request(client, "/api/admin/login", "POST", {
            "email": "admin@example.test", "password": "a-very-long-test-password"
        })
        self.assertEqual(status, 200)
        return client, result["user"]

    def test_registration_hashes_password_and_customer_cannot_access_admin(self):
        client, user = self.register_customer()
        self.assertEqual(user["role"], "customer")
        db = sqlite3.connect(server.DB_PATH)
        try:
            salt, digest, role = db.execute(
                "SELECT password_salt,password_hash,role FROM users WHERE email=?",
                ("casey@example.test",)
            ).fetchone()
        finally:
            db.close()
        self.assertNotEqual(digest, "customer-password-123")
        self.assertNotEqual(salt, "")
        self.assertEqual(role, "customer")
        self.assertEqual(self.request(client, "/api/admin/summary")[0], 403)
        self.assertEqual(self.request(self.client(), "/api/admin/summary")[0], 401)

    def test_admin_login_rejects_customer_accounts(self):
        self.register_customer()
        status, result = self.request(self.client(), "/api/admin/login", "POST", {
            "email": "casey@example.test", "password": "customer-password-123"
        })
        self.assertEqual(status, 401)
        self.assertIn("incorrect", result["error"])

    def test_order_status_tracking_and_payment_verification_are_server_backed(self):
        customer, _ = self.register_customer()
        admin, _ = self.login_admin()
        db = sqlite3.connect(server.DB_PATH)
        try:
            db.execute("UPDATE products SET stock=1 WHERE id='watch'")
            db.commit()
        finally:
            db.close()
        status, result = self.request(customer, "/api/orders", "POST", {
            "customer": {
                "name": "Casey Customer", "email": "casey@example.test", "phone": "555-0101",
                "address": "1 Sample Road", "city": "Lahore", "postalCode": "54000"
            },
            "paymentMethod": "Cash on Delivery",
            "items": [{"id": "watch", "quantity": 1}]
        })
        self.assertEqual(status, 201)
        order_id = result["order"]["id"]
        self.assertEqual(result["order"]["paymentStatus"], "Pending")
        self.assertEqual(result["order"]["total"], 199.99)
        self.assertEqual(self.request(customer, "/api/orders")[1]["orders"][0]["status"], "pending")
        status, result = self.request(admin, f"/api/admin/orders/{order_id}", "PATCH", {
            "status": "shipped", "tracking": "TRACK-123"
        })
        self.assertEqual(status, 200)
        self.assertEqual(result["order"]["tracking"], "TRACK-123")
        customer_order = self.request(customer, "/api/orders")[1]["orders"][0]
        self.assertEqual(customer_order["status"], "shipped")
        self.assertEqual(customer_order["tracking"], "TRACK-123")
        self.assertGreaterEqual(len(customer_order["history"]), 2)
        self.assertEqual(self.request(admin, "/api/admin/payments")[1]["payments"][0]["status"], "Pending")
        summary = self.request(admin, "/api/admin/summary")[1]
        self.assertEqual(summary["revenue"], 0)
        self.assertEqual(summary["orderStatuses"]["shipped"], 1)

    def test_visitor_metrics_are_anonymous_and_active(self):
        visitor = self.client()
        for path in ("/", "/products"):
            status, _ = self.request(visitor, "/api/visitors/page", "POST", {"path": path})
            self.assertEqual(status, 200)
        admin, _ = self.login_admin()
        summary = self.request(admin, "/api/admin/summary")[1]
        self.assertEqual(summary["visitors"], 2)
        self.assertEqual(summary["uniqueVisitors"], 1)
        self.assertEqual(summary["returningVisitors"], 1)
        self.assertEqual(summary["activeVisitors"], 1)
        analytics = self.request(admin, "/api/admin/analytics")[1]
        self.assertEqual(sum(day["visits"] for day in analytics["visitorsByDay"]), 2)
        self.assertTrue(analytics["visitorsByWeek"])
        self.assertTrue(analytics["visitorsByMonth"])
        db = sqlite3.connect(server.DB_PATH)
        try:
            columns = {row[1] for row in db.execute("PRAGMA table_info(visitor_events)")}
        finally:
            db.close()
        self.assertNotIn("ip", columns)
        self.assertNotIn("email", columns)

    def test_stock_is_enforced_and_sensitive_files_are_not_served(self):
        guest = self.client()
        status, result = self.request(guest, "/api/orders", "POST", {
            "customer": {
                "name": "Guest Customer", "email": "guest@example.test", "phone": "555-0102",
                "address": "2 Sample Road", "city": "Lahore", "postalCode": "54000"
            },
            "paymentMethod": "Cash on Delivery",
            "items": [{"id": "watch", "quantity": 1}]
        })
        self.assertEqual(status, 409)
        self.assertIn("unavailable", result["error"])
        status, _ = self.request(guest, "/shopeasy.sqlite3")
        self.assertEqual(status, 404)


if __name__ == "__main__":
    unittest.main()
