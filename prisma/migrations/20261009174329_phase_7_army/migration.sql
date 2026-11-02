-- CreateTable
CREATE TABLE "Army" (
    "id" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "lastUpkeepAt" TIMESTAMPTZ NOT NULL,
    "starvingSince" TIMESTAMPTZ,
    "lastDesertionAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "Army_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ArmyUnit" (
    "id" UUID NOT NULL,
    "armyId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ArmyUnit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Army_playerId_key" ON "Army"("playerId");

-- CreateIndex
CREATE INDEX "ArmyUnit_armyId_idx" ON "ArmyUnit"("armyId");

-- CreateIndex
CREATE UNIQUE INDEX "ArmyUnit_armyId_type_key" ON "ArmyUnit"("armyId", "type");

-- AddForeignKey
ALTER TABLE "Army" ADD CONSTRAINT "Army_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ArmyUnit" ADD CONSTRAINT "ArmyUnit_armyId_fkey" FOREIGN KEY ("armyId") REFERENCES "Army"("id") ON DELETE CASCADE ON UPDATE CASCADE;
