-- Preset makes and part names, short codes for building local part codes (AF-T-1),
-- and the manufacturer's own part number.

-- Makes get a short code used in part codes: Toyota = T, so a Toyota air filter is AF-T-1.
ALTER TABLE makes ADD COLUMN code citext UNIQUE CHECK (code ~ '^[A-Za-z0-9]{1,4}$');

INSERT INTO makes (name, code) VALUES
  ('Toyota','T'), ('Nissan','N'), ('Honda','H'), ('Mitsubishi','M'), ('Mazda','MZ'),
  ('Suzuki','S'), ('Subaru','SB'), ('Daihatsu','D'), ('Isuzu','I'), ('Lexus','L'),
  ('Infiniti','IN'), ('Acura','AC'), ('Hyundai','HY'), ('Kia','K'), ('Ford','F'),
  ('Chevrolet','C'), ('Dodge','DG'), ('Jeep','J'), ('Chrysler','CH'), ('GMC','G'),
  ('BMW','B'), ('Mercedes-Benz','MB'), ('Volkswagen','VW'), ('Audi','A'), ('Land Rover','LR'),
  ('Peugeot','P'), ('Renault','R'), ('Volvo','V'), ('Mini','MI'), ('Fiat','FI'),
  ('Opel','O'), ('Proton','PR'), ('Geely','GE'), ('Chery','CY'), ('Great Wall','GW'),
  ('JAC','JA'), ('BYD','BY'), ('MG','MG'), ('Tata','TA'), ('Mahindra','MA')
ON CONFLICT (name) DO UPDATE SET code = EXCLUDED.code;

-- Any make typed in before this update gets a code from its first letters, made unique.
DO $$
DECLARE r record; base text; c text; n int;
BEGIN
  FOR r IN SELECT make_id, name FROM makes WHERE code IS NULL ORDER BY make_id LOOP
    base := upper(left(regexp_replace(r.name::text, '[^A-Za-z0-9]', '', 'g'), 2));
    IF base = '' THEN base := 'X'; END IF;
    c := base; n := 1;
    WHILE EXISTS (SELECT 1 FROM makes WHERE code = c) LOOP n := n + 1; c := base || n; END LOOP;
    UPDATE makes SET code = c WHERE make_id = r.make_id;
  END LOOP;
END $$;
ALTER TABLE makes ALTER COLUMN code SET NOT NULL;

-- Common part names to pick from. Typing a new name adds it here with its own code.
CREATE TABLE part_types (
  part_type_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name         citext NOT NULL UNIQUE CHECK (btrim(name) <> ''),
  code         citext NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9]{1,5}$')
);
INSERT INTO part_types (name, code) VALUES
  ('Air filter','AF'), ('Oil filter','OF'), ('Fuel filter','FF'), ('Cabin filter','CF'),
  ('Spark plug','SP'), ('Ignition coil','IC'), ('Glow plug','GP'),
  ('Brake pads','BP'), ('Brake shoes','BS'), ('Brake disc','BD'), ('Brake drum','BRD'),
  ('Brake caliper','BC'), ('Brake master cylinder','BMC'), ('Wheel cylinder','WC'), ('Brake hose','BH'),
  ('Shock absorber','SH'), ('Strut','ST'), ('Strut mount','SM'), ('Coil spring','CS'),
  ('Ball joint','BJ'), ('Tie rod end','TR'), ('Rack end','RE'), ('Control arm','CA'),
  ('Stabilizer link','SL'), ('Bushing','BU'), ('CV joint','CV'), ('CV axle','CVA'), ('CV boot','CVB'),
  ('Wheel bearing','WB'), ('Wheel hub','WH'), ('Engine mount','EM'), ('Transmission mount','TM'),
  ('Timing belt','TB'), ('Timing chain kit','TC'), ('Drive belt','DB'), ('Belt tensioner','BT'), ('Idler pulley','IP'),
  ('Water pump','WP'), ('Thermostat','TH'), ('Radiator','RD'), ('Radiator hose','RH'), ('Radiator cap','RC'),
  ('Cooling fan','FAN'), ('Fuel pump','FP'), ('Injector','INJ'), ('Clutch kit','CK'), ('Clutch master cylinder','CMC'),
  ('Clutch slave cylinder','CSC'), ('Alternator','ALT'), ('Starter','STR'), ('Battery','BAT'),
  ('Oxygen sensor','O2'), ('Mass air flow sensor','MAF'), ('Crankshaft sensor','CKP'), ('Camshaft sensor','CMP'),
  ('Valve cover gasket','VCG'), ('Head gasket','HG'), ('Oil seal','OS'), ('Gasket kit','GK'),
  ('Wiper blade','WI'), ('Headlight','HL'), ('Tail light','TL'), ('Bulb','BLB'), ('Side mirror','MIR'),
  ('Horn','HRN'), ('Relay','RLY'), ('Fuse','FUS'), ('AC compressor','ACC'), ('AC filter drier','ACD');

-- Parts: what kind of part it is, and the manufacturer's own number.
ALTER TABLE parts ADD COLUMN part_type_id bigint REFERENCES part_types ON DELETE RESTRICT;
ALTER TABLE parts ADD COLUMN mfr_code text;
CREATE INDEX ON parts (lower(mfr_code));
UPDATE parts p SET part_type_id = t.part_type_id FROM part_types t WHERE t.name = p.name::citext;
