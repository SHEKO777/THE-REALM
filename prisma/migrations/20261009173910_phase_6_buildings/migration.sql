-- CreateTable
CREATE TABLE "TerritoryBuilding" (
    "id" UUID NOT NULL,
    "tileId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "TerritoryBuilding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TerritoryBuilding_tileId_idx" ON "TerritoryBuilding"("tileId");

-- CreateIndex
CREATE UNIQUE INDEX "TerritoryBuilding_tileId_type_key" ON "TerritoryBuilding"("tileId", "type");

-- AddForeignKey
ALTER TABLE "TerritoryBuilding" ADD CONSTRAINT "TerritoryBuilding_tileId_fkey" FOREIGN KEY ("tileId") REFERENCES "Tile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
