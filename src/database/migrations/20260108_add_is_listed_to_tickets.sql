-- Add is_listed to tickets to separate listing state from QR lock
ALTER TABLE tickets
  ADD COLUMN IF NOT EXISTS is_listed BOOLEAN DEFAULT false;

-- Helpful index for querying listed tickets
CREATE INDEX IF NOT EXISTS idx_tickets_is_listed ON tickets(is_listed);

