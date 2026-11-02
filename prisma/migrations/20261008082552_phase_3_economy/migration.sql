-- CreateTable
CREATE TABLE "PlayerResource" (
    "id" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "amount" DECIMAL(20,6) NOT NULL,
    "lastCollectedAt" TIMESTAMPTZ NOT NULL,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "PlayerResource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GameEventLog" (
    "id" UUID NOT NULL,
    "playerId" UUID,
    "actorType" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GameEventLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LevelUpReward" (
    "id" UUID NOT NULL,
    "playerId" UUID NOT NULL,
    "level" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LevelUpReward_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlayerResource_playerId_idx" ON "PlayerResource"("playerId");

-- CreateIndex
CREATE UNIQUE INDEX "PlayerResource_playerId_type_key" ON "PlayerResource"("playerId", "type");

-- CreateIndex
CREATE INDEX "GameEventLog_playerId_createdAt_idx" ON "GameEventLog"("playerId", "createdAt");

-- CreateIndex
CREATE INDEX "LevelUpReward_playerId_idx" ON "LevelUpReward"("playerId");

-- CreateIndex
CREATE UNIQUE INDEX "LevelUpReward_playerId_level_key" ON "LevelUpReward"("playerId", "level");

-- AddForeignKey
ALTER TABLE "PlayerResource" ADD CONSTRAINT "PlayerResource_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameEventLog" ADD CONSTRAINT "GameEventLog_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LevelUpReward" ADD CONSTRAINT "LevelUpReward_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
