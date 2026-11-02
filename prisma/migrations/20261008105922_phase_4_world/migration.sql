-- CreateTable
CREATE TABLE "World" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "seed" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "World_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tile" (
    "id" UUID NOT NULL,
    "worldId" UUID NOT NULL,
    "x" INTEGER NOT NULL,
    "y" INTEGER NOT NULL,
    "terrain" TEXT NOT NULL,
    "ownerPlayerId" UUID,
    "isCapital" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Tile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "World_name_key" ON "World"("name");

-- CreateIndex
CREATE INDEX "Tile_ownerPlayerId_idx" ON "Tile"("ownerPlayerId");

-- CreateIndex
CREATE INDEX "Tile_worldId_isCapital_idx" ON "Tile"("worldId", "isCapital");

-- CreateIndex
CREATE UNIQUE INDEX "Tile_worldId_x_y_key" ON "Tile"("worldId", "x", "y");

-- AddForeignKey
ALTER TABLE "Tile" ADD CONSTRAINT "Tile_worldId_fkey" FOREIGN KEY ("worldId") REFERENCES "World"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tile" ADD CONSTRAINT "Tile_ownerPlayerId_fkey" FOREIGN KEY ("ownerPlayerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;
