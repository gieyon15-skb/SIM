-- Parts inventory schema, PostgreSQL 16+. Runs on the main PC; other PCs connect over the LAN.
-- Money is East Caribbean dollars (XCD), 2 decimals. Sell prices include tax.
-- Every part is counted singly (no pairs or sets). No sales detail: 'out' just removes stock.
-- Stock is the sum of stock_movements. stock_levels is a cache kept by trigger
-- in the same transaction; its row lock + CHECK make overselling impossible
-- even when several PCs sell the last unit at the same moment.

CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE makes (
  make_id  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name     citext NOT NULL UNIQUE CHECK (btrim(name) <> '')
);

CREATE TABLE models (
  model_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  make_id  bigint NOT NULL REFERENCES makes ON DELETE RESTRICT,
  name     citext NOT NULL CHECK (btrim(name) <> ''),
  UNIQUE (make_id, name)
);

CREATE TABLE categories (
  category_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        citext NOT NULL UNIQUE CHECK (btrim(name) <> '')
);

CREATE TABLE suppliers (
  supplier_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        citext NOT NULL UNIQUE,
  phone       text,
  email       text,
  notes       text,
  active      boolean NOT NULL DEFAULT true
);

CREATE TABLE locations (
  location_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        citext NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z][0-9]{1,2}$'),  -- e.g. A1
  description text,
  active      boolean NOT NULL DEFAULT true
);

CREATE TABLE parts (
  part_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  part_code     citext NOT NULL UNIQUE CHECK (btrim(part_code) <> ''),
  name          text   NOT NULL CHECK (btrim(name) <> ''),
  category_id   bigint REFERENCES categories ON DELETE RESTRICT,
  cost_price    numeric(12,2) CHECK (cost_price >= 0),   -- XCD, what you pay
  sell_price    numeric(12,2) CHECK (sell_price >= 0),   -- XCD, tax included
  reorder_level integer NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  preferred_supplier_id bigint REFERENCES suppliers ON DELETE RESTRICT,
  notes         text,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- What a part fits: a make, optionally a model and year range.
CREATE TABLE part_fitments (
  fitment_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  part_id    bigint NOT NULL REFERENCES parts ON DELETE CASCADE,
  make_id    bigint NOT NULL REFERENCES makes ON DELETE RESTRICT,
  model_id   bigint REFERENCES models ON DELETE RESTRICT,
  year_from  smallint CHECK (year_from BETWEEN 1950 AND 2100),
  year_to    smallint CHECK (year_to   BETWEEN 1950 AND 2100),
  CHECK (year_to IS NULL OR year_from IS NULL OR year_to >= year_from),
  UNIQUE NULLS NOT DISTINCT (part_id, make_id, model_id, year_from, year_to)
);

CREATE TABLE part_suppliers (
  part_id            bigint NOT NULL REFERENCES parts ON DELETE CASCADE,
  supplier_id        bigint NOT NULL REFERENCES suppliers ON DELETE RESTRICT,
  supplier_part_code text,
  last_cost          numeric(12,2) CHECK (last_cost >= 0),
  PRIMARY KEY (part_id, supplier_id)
);

-- Stock counts: the opening balance now, and periodic recounts later.
CREATE TABLE stock_counts (
  count_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at  timestamptz NOT NULL DEFAULT now(),
  posted_at   timestamptz,
  note        text
);
CREATE TABLE stock_count_lines (
  count_id    bigint  NOT NULL REFERENCES stock_counts ON DELETE CASCADE,
  part_id     bigint  NOT NULL REFERENCES parts ON DELETE RESTRICT,
  location_id bigint  NOT NULL REFERENCES locations ON DELETE RESTRICT,
  counted_qty integer NOT NULL CHECK (counted_qty >= 0),
  counted_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (count_id, part_id, location_id)
);

-- The source of truth. Insert only.
CREATE TABLE stock_movements (
  movement_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  part_id       bigint  NOT NULL REFERENCES parts ON DELETE RESTRICT,
  location_id   bigint  NOT NULL REFERENCES locations ON DELETE RESTRICT,
  qty_change    integer NOT NULL CHECK (qty_change <> 0),
  movement_type text    NOT NULL CHECK (movement_type IN
                  ('count','in','out','adjust','transfer')),
  transfer_id   uuid,
  count_id      bigint REFERENCES stock_counts,
  unit_cost     numeric(12,2),        -- XCD, optional, on 'in'
  supplier_id   bigint REFERENCES suppliers ON DELETE RESTRICT,
  reference     text,                 -- optional note: delivery slip, job, etc.
  note          text,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  recorded_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (movement_type <> 'in'  OR qty_change > 0),
  CHECK (movement_type <> 'out' OR qty_change < 0),
  CHECK (movement_type <> 'transfer' OR transfer_id IS NOT NULL),
  CHECK (movement_type <> 'count' OR count_id IS NOT NULL)
);
CREATE INDEX ON stock_movements (part_id, location_id);
CREATE INDEX ON stock_movements (occurred_at);
CREATE INDEX ON part_fitments (make_id, model_id, year_from, year_to);

-- Cache of current stock, maintained only by the trigger below.
CREATE TABLE stock_levels (
  part_id     bigint  NOT NULL REFERENCES parts ON DELETE RESTRICT,
  location_id bigint  NOT NULL REFERENCES locations ON DELETE RESTRICT,
  qty         integer NOT NULL CHECK (qty >= 0),
  PRIMARY KEY (part_id, location_id)
);

CREATE FUNCTION apply_movement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- UPDATE first: the row lock serialises concurrent sales of the same part+shelf.
  UPDATE stock_levels SET qty = qty + NEW.qty_change
   WHERE part_id = NEW.part_id AND location_id = NEW.location_id;
  IF NOT FOUND THEN
    INSERT INTO stock_levels AS s (part_id, location_id, qty)
    VALUES (NEW.part_id, NEW.location_id, NEW.qty_change)
    ON CONFLICT (part_id, location_id) DO UPDATE SET qty = s.qty + EXCLUDED.qty;
  END IF;
  RETURN NEW;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'not enough stock of part % on location %', NEW.part_id, NEW.location_id
    USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER trg_apply_movement AFTER INSERT ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION apply_movement();

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'stock movements are append-only; post an adjust instead'; END $$;
CREATE TRIGGER trg_no_update BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER trg_no_truncate BEFORE TRUNCATE ON stock_movements
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

-- Post a count: one 'count' movement per line for the difference from current stock.
-- Locations not on the count are left alone.
CREATE FUNCTION post_stock_count(p_count bigint) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  PERFORM 1 FROM stock_counts WHERE count_id = p_count AND posted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'count % not found or already posted', p_count; END IF;
  INSERT INTO stock_movements (part_id, location_id, qty_change, movement_type, count_id)
  SELECT l.part_id, l.location_id, l.counted_qty - COALESCE(s.qty, 0), 'count', p_count
  FROM stock_count_lines l
  LEFT JOIN stock_levels s USING (part_id, location_id)
  WHERE l.count_id = p_count AND l.counted_qty <> COALESCE(s.qty, 0);
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE stock_counts SET posted_at = now() WHERE count_id = p_count;
  RETURN n;
END $$;

CREATE VIEW stock_on_hand AS
SELECT p.part_id, p.part_code, p.name, l.code AS location, s.qty
FROM stock_levels s JOIN parts p USING (part_id) JOIN locations l USING (location_id)
WHERE s.qty > 0;

CREATE VIEW part_totals AS
SELECT p.part_id, p.part_code, p.name, p.reorder_level,
       COALESCE(SUM(s.qty), 0)::int AS qty,
       COALESCE(SUM(s.qty), 0) <= p.reorder_level AS needs_reorder
FROM parts p LEFT JOIN stock_levels s USING (part_id)
WHERE p.active
GROUP BY p.part_id;

-- Audit: rebuild stock from the log and compare to the cache. Should return 0 rows.
CREATE VIEW stock_level_drift AS
SELECT COALESCE(m.part_id, s.part_id) AS part_id, COALESCE(m.location_id, s.location_id) AS location_id,
       m.qty AS from_log, s.qty AS cached
FROM (SELECT part_id, location_id, SUM(qty_change)::int AS qty FROM stock_movements GROUP BY 1,2) m
FULL JOIN stock_levels s USING (part_id, location_id)
WHERE COALESCE(m.qty,0) <> COALESCE(s.qty,0);

-- Starting shelves: aisles A-D, shelves 1-3.
INSERT INTO locations (code)
SELECT a || n FROM unnest(ARRAY['A','B','C','D']) a, generate_series(1,3) n ORDER BY 1;
