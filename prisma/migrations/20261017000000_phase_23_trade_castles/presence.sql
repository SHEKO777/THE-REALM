-- Presence check for the apply script: true when this migration's effects exist.
SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'TradeCastle') AS ok;
