-- Presence check for the apply script: true when this migration's effects exist.
SELECT
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'Trade' AND column_name = 'castleId')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'Trade' AND column_name = 'settledAt') AS ok;
