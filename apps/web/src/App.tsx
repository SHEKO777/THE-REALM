import { lazy, Suspense } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "./features/auth/context";
import { Guard } from "./features/auth/Guard";
import { LoginPage } from "./features/auth/LoginPage";
import { RegisterPage } from "./features/auth/RegisterPage";
import { ForgotPage } from "./features/auth/ForgotPage";
import { ResetPage } from "./features/auth/ResetPage";
import { PlayerGuard } from "./features/player/PlayerGuard";
import { CreateCharacterPage } from "./features/player/CreateCharacterPage";
import { CharacterPage } from "./pages/CharacterPage";
import { AdminPage } from "./pages/AdminPage";
import { ChatPage } from "./pages/ChatPage";
import { EventsPage } from "./pages/EventsPage";
import { AlliancesPage } from "./pages/AlliancesPage";
import { InventoryPage } from "./pages/InventoryPage";
import { HeroesPage } from "./pages/HeroesPage";
import { ScoutingPage } from "./pages/ScoutingPage";
import { CaravansPage } from "./pages/CaravansPage";
import { MarketPage } from "./pages/MarketPage";
import { TradingPage } from "./pages/TradingPage";
import { RankingsPage } from "./pages/RankingsPage";
import { QuestsPage } from "./pages/QuestsPage";
import { ArmyPage } from "./pages/ArmyPage";
import { BattlesPage } from "./pages/BattlesPage";
import { OverviewPage } from "./pages/OverviewPage";
import { SettingsPage } from "./pages/SettingsPage";

// --- The main world map ------------------------------------------------------
// Version B is the ONLY user-facing world map (this task): /map always renders
// the Version B region map. The legacy circular/grid map page, its query-string
// version selector and the default-map switch were removed after an audit of
// every reference — see docs/PROGRESS_MAP_UI_SPAWNTEST.md. The legacy
// grid-world systems on the SERVER (worlds, tests, shared services) are
// untouched.
const MapPageB = lazy(() =>
  import("./pages/MapPageB").then((m) => ({ default: m.MapPageB })),
);

const queryClient = new QueryClient();

// Dev-only living spec. Lazy + unregistered in prod, so it never ships
// as a user route nor meaningfully grows the production bundle.
const UiPreview = import.meta.env.DEV
  ? lazy(() => import("./pages/UiPreview").then((m) => ({ default: m.UiPreview })))
  : null;

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot" element={<ForgotPage />} />
            <Route path="/reset" element={<ResetPage />} />
            <Route
              path="/create-character"
              element={
                <Guard>
                  <CreateCharacterPage />
                </Guard>
              }
            />
            <Route
              path="/"
              element={
                <Guard>
                  <PlayerGuard>
                    <OverviewPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/character"
              element={
                <Guard>
                  <PlayerGuard>
                    <CharacterPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/map"
              element={
                <Guard>
                  <PlayerGuard>
                    <Suspense fallback={<p>Loading…</p>}>
                      <MapPageB />
                    </Suspense>
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/army"
              element={
                <Guard>
                  <PlayerGuard>
                    <ArmyPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/battles"
              element={
                <Guard>
                  <PlayerGuard>
                    <BattlesPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/quests"
              element={
                <Guard>
                  <PlayerGuard>
                    <QuestsPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/achievements"
              element={
                <Guard>
                  <PlayerGuard>
                    <QuestsPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/rankings"
              element={
                <Guard>
                  <PlayerGuard>
                    <RankingsPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/inventory"
              element={
                <Guard>
                  <PlayerGuard>
                    <InventoryPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/heroes"
              element={
                <Guard>
                  <PlayerGuard>
                    <HeroesPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/scouting"
              element={
                <Guard>
                  <PlayerGuard>
                    <ScoutingPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/caravans"
              element={
                <Guard>
                  <PlayerGuard>
                    <CaravansPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/market"
              element={
                <Guard>
                  <PlayerGuard>
                    <MarketPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/trading"
              element={
                <Guard>
                  <PlayerGuard>
                    <TradingPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/alliances"
              element={
                <Guard>
                  <PlayerGuard>
                    <AlliancesPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/events"
              element={
                <Guard>
                  <PlayerGuard>
                    <EventsPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/chat"
              element={
                <Guard>
                  <PlayerGuard>
                    <ChatPage />
                  </PlayerGuard>
                </Guard>
              }
            />
            <Route
              path="/admin"
              element={
                <Guard>
                  <AdminPage />
                </Guard>
              }
            />
            <Route
              path="/settings"
              element={
                <Guard>
                  <SettingsPage />
                </Guard>
              }
            />
            {import.meta.env.DEV && UiPreview && (
              <Route
                path="/ui-preview"
                element={
                  <Suspense fallback={<p>Loading…</p>}>
                    <UiPreview />
                  </Suspense>
                }
              />
            )}
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
