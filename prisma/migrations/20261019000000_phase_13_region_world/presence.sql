-- Presence check for the apply script: true when this migration's effects exist.
SELECT
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'World' AND column_name = 'kind')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'Tile' AND column_name = 'regionKey')
  AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'TileEdge')
  AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'KingdomSpawn')
  AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'KingdomSpawnTile')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'Player' AND column_name = 'worldId')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'Player' AND column_name = 'spawnId')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'Attack' AND column_name = 'worldId') AS ok;
