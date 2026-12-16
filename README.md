# ShopEasy

ShopEasy is a responsive HTML/CSS/JavaScript storefront with a small Python standard-library API and SQLite database. No third-party packages or build step are needed. Python 3.10+ is recommended.

## Run locally

From this folder:

```powershell
python server.py create-admin admin@example.com "ShopEasy Admin"
python server.py
```

The admin command securely prompts for a password (minimum 12 characters); credentials are not stored in source code. Open `http://127.0.0.1:8000` and use **Admin sign in** in the footer. The server binds to localhost by default.

Run the integration tests with:

```powershell
python -m unittest -v test_server
```

The SQLite database is created as `shopeasy.sqlite3` in this folder. Set `SHOPEASY_DB` to move it. Uploaded JPEG, PNG, and WebP product images (maximum 3 MB each) are stored under `assets/images/uploads/`.

## Implemented functionality

- Separate customer registration/sign-in and admin sign-in; server assigns customer roles, hashes passwords with PBKDF2, rate-limits failed sign-ins, and protects admin APIs with expiring HttpOnly, SameSite cookies.
- Server-backed customer profiles, account activation, orders, line items, stock checks, order history, status/tracking updates, and customer-side order tracking/cancellation.
- Admin overview, customer search/details, order and payment records, product/category/inventory management, notifications, sales summaries, and anonymous visitor analytics.
- Revenue and paid customer spending count only orders with a verified `Paid` payment status. The dashboard cannot mark payments as paid. Order placement uses server-validated database prices and inventory.
- Visitor analytics use a random first-party browser ID and store only its keyed hash, normalized page route, and timestamps. IP addresses, user agents, names, and emails are not collected for analytics. Registered customers and anonymous visitors are counted separately.

## Important setup and limitations

- The five products bundled with the original storefront are illustrative listings, not verified merchant catalog data. They are loaded into the database on first initialization with **zero stock**. Set real product prices, images, categories, and inventory in the admin before taking orders.
- Checkout persists an order but does not collect money. Payments remain **Pending** until a payment provider and server-to-server verification webhook are integrated. Email/SMS delivery, refunds, shipping rates, taxes, and currency configuration are also external integrations and are not enabled.
- The included `http.server`-based service is for local development, not a hardened public production server. Before deployment, run behind a maintained HTTPS reverse proxy, set `SHOPEASY_SECURE_COOKIE=1`, configure backups and database/file permissions, and use a production-grade server and operational monitoring.
- Registration currently creates accounts immediately; add email verification and an account-recovery email provider before public launch.
- Visitor counts are page views; unique/returning counts rely on the first-party cookie and can be affected by cleared cookies or multiple devices. “Active” means a visitor was seen in the last five minutes.
- Preserve the SQLite database and uploaded images when backing up the store. Both runtime data locations are excluded from Git by `.gitignore`.

## Project files

- `index.html`, `style.css`, `script.js`: storefront, customer account pages, and responsive admin dashboard.
- `server.py`: SQLite schema, authentication, authorization, validation, APIs, visitor tracking, and local HTTP server.
- `test_server.py`: backend integration tests for authentication, access control, orders, payments, stock, and analytics.
- `assets/`: existing storefront images and SVG icons.
