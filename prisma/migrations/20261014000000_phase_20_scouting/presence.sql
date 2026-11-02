-- Presence check for the apply script: true when this migration's effects exist.
SELECT
  EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'ScoutMission')
  AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'ExploredTile') AS ok;
