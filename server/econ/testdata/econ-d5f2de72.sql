-- ECON tables exactly as commit d5f2de72 (a pre-release build) created them on a fresh year.sqlite, with its econ_meta rows.
-- Generated from git show d5f2de72:server/econ/store.js (openEconStore on a new YEAR store). Test fixture only.
CREATE TABLE econ_enrol (
    holder INTEGER NOT NULL, course_id TEXT NOT NULL, at INTEGER NOT NULL,
    grandfathered INTEGER NOT NULL DEFAULT 0 CHECK (grandfathered IN (0, 1)),
    PRIMARY KEY (holder, course_id)
  );
CREATE TABLE econ_ip (
    holder INTEGER NOT NULL, day_key TEXT NOT NULL, ip_hash TEXT NOT NULL,
    PRIMARY KEY (holder, day_key, ip_hash)
  );
CREATE TABLE econ_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    holder INTEGER NOT NULL,
    kind TEXT NOT NULL,
    qty INTEGER NOT NULL CHECK (qty > 0),
    bound INTEGER NOT NULL DEFAULT 0 CHECK (bound IN (0, 1)),
    bind_contents INTEGER NOT NULL DEFAULT 0 CHECK (bind_contents IN (0, 1)),
    place TEXT NOT NULL CHECK (place IN ('bag', 'pending', 'worn', 'listed')),
    slot INTEGER,
    wear_slot TEXT,
    listing INTEGER,
    created INTEGER NOT NULL,
    origin INTEGER NOT NULL
  );
CREATE TABLE econ_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    holder INTEGER NOT NULL, at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    item_kind TEXT, qty_delta INTEGER NOT NULL DEFAULT 0,
    silver_delta INTEGER NOT NULL DEFAULT 0,
    dept_id TEXT, pass_delta INTEGER NOT NULL DEFAULT 0,
    item_id INTEGER, listing INTEGER, counterparty INTEGER,
    req_id TEXT, note TEXT
  );
CREATE TABLE econ_listings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    seller INTEGER NOT NULL, seller_name TEXT NOT NULL, kind TEXT NOT NULL,
    qty_start INTEGER NOT NULL CHECK (qty_start > 0), qty_left INTEGER NOT NULL CHECK (qty_left >= 0),
    unit_price INTEGER NOT NULL CHECK (unit_price > 0),
    fee INTEGER NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('open', 'sold', 'cancelled', 'expired', 'removed')),
    closed_at INTEGER
  );
CREATE TABLE econ_meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE econ_passes (
    holder INTEGER NOT NULL, dept_id TEXT NOT NULL,
    n INTEGER NOT NULL CHECK (n >= 0 AND n <= 4),
    PRIMARY KEY (holder, dept_id)
  );
CREATE TABLE econ_requests (
    holder INTEGER NOT NULL, req_id TEXT NOT NULL, at INTEGER NOT NULL, result TEXT NOT NULL,
    PRIMARY KEY (holder, req_id)
  );
CREATE TABLE econ_tasks (
    holder INTEGER NOT NULL, seq INTEGER NOT NULL CHECK (seq > 0),
    def_id TEXT NOT NULL, dept_id TEXT NOT NULL, place TEXT NOT NULL,
    created INTEGER NOT NULL, arrived_at INTEGER,
    PRIMARY KEY (holder, seq)
  );
CREATE TABLE econ_wallet (
    holder INTEGER PRIMARY KEY,
    silver INTEGER NOT NULL DEFAULT 0 CHECK (silver >= 0 AND silver <= 100000000),
    bag_pages INTEGER NOT NULL DEFAULT 1 CHECK (bag_pages BETWEEN 1 AND 3),
    guest_merged_at INTEGER,
    tasks_done INTEGER NOT NULL DEFAULT 0,
    task_seq INTEGER NOT NULL DEFAULT 0 CHECK (task_seq >= 0),
    last_task_at INTEGER,
    seen_ledger_id INTEGER NOT NULL DEFAULT 0,
    rev INTEGER NOT NULL DEFAULT 0
  );
CREATE INDEX econ_items_holder ON econ_items(holder, place);
CREATE UNIQUE INDEX econ_items_slot ON econ_items(holder, slot) WHERE place = 'bag';
CREATE UNIQUE INDEX econ_items_worn ON econ_items(holder, wear_slot) WHERE place = 'worn';
CREATE INDEX econ_ledger_buy ON econ_ledger(item_kind, id) WHERE kind = 'buy';
CREATE INDEX econ_ledger_holder ON econ_ledger(holder, id);
CREATE INDEX econ_ledger_listing ON econ_ledger(listing) WHERE listing IS NOT NULL;
CREATE INDEX econ_listings_open ON econ_listings(state, kind, unit_price, created);
CREATE INDEX econ_listings_seller ON econ_listings(seller, state);
CREATE TRIGGER econ_ledger_no_delete BEFORE DELETE ON econ_ledger
    WHEN (SELECT v FROM econ_meta WHERE k = 'forget_open') IS NOT '1'
    BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER econ_ledger_no_update BEFORE UPDATE ON econ_ledger BEGIN SELECT RAISE(ABORT, 'append-only'); END;
INSERT OR REPLACE INTO econ_meta (k, v) VALUES ('econ_launch_at', '1700000000000');
INSERT OR REPLACE INTO econ_meta (k, v) VALUES ('forget_open', '0');
INSERT OR REPLACE INTO econ_meta (k, v) VALUES ('schema_version', '1');
