-- `updated_at` is written by every turn_usage change, including minting a new
-- credential. Using it as the age of the bandwidth reading let a fresh
-- credential make an old reading look fresh, which could let the gate trust an
-- understated total. `measured_at` is written only by a measurement, so the
-- gate can age the reading honestly. Existing rows keep 0 = "never measured".
ALTER TABLE turn_usage ADD COLUMN measured_at INTEGER NOT NULL DEFAULT 0;
