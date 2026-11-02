import { useNavigate } from "react-router-dom";
import { GameShell } from "@/components/layout/GameShell";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Card";
import { useAuth } from "@/features/auth/context";

export function SettingsPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <GameShell>
      <div className="grid max-w-2xl gap-4">
        <h1 className="font-display text-xl text-parchment-100">Settings</h1>
        <Panel title="Account">
          <dl className="grid gap-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-parchment-500">Email</dt>
              <dd className="truncate text-parchment-100">{user?.email}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-parchment-500">Role</dt>
              <dd className="text-parchment-100">{user?.role}</dd>
            </div>
          </dl>
        </Panel>
        <Panel title="Session">
          <Button
            variant="danger"
            onClick={() => {
              void logout().then(() => navigate("/login"));
            }}
          >
            Log out
          </Button>
        </Panel>
        {user?.role === "ADMIN" && (
          <Panel title="Administration">
            <Button variant="secondary" onClick={() => navigate("/admin")}>
              Open admin panel
            </Button>
          </Panel>
        )}
      </div>
    </GameShell>
  );
}
