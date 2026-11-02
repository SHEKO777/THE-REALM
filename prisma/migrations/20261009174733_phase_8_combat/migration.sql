-- CreateTable
CREATE TABLE "Attack" (
    "id" UUID NOT NULL,
    "attackerPlayerId" UUID NOT NULL,
    "defenderPlayerId" UUID,
    "fromX" INTEGER NOT NULL,
    "fromY" INTEGER NOT NULL,
    "toX" INTEGER NOT NULL,
    "toY" INTEGER NOT NULL,
    "units" JSONB NOT NULL,
    "powerMult" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'MARCHING',
    "departsAt" TIMESTAMPTZ NOT NULL,
    "arrivesAt" TIMESTAMPTZ NOT NULL,
    "resolvedAt" TIMESTAMPTZ,
    "result" JSONB,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Attack_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Attack_status_arrivesAt_idx" ON "Attack"("status", "arrivesAt");

-- CreateIndex
CREATE INDEX "Attack_attackerPlayerId_idx" ON "Attack"("attackerPlayerId");

-- CreateIndex
CREATE INDEX "Attack_defenderPlayerId_idx" ON "Attack"("defenderPlayerId");

-- AddForeignKey
ALTER TABLE "Attack" ADD CONSTRAINT "Attack_attackerPlayerId_fkey" FOREIGN KEY ("attackerPlayerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attack" ADD CONSTRAINT "Attack_defenderPlayerId_fkey" FOREIGN KEY ("defenderPlayerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;
