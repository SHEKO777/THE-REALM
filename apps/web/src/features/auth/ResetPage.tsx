import { useState } from "react";
import { useSearchParams, Link, useNavigate } from "react-router-dom";
import { AuthLayout } from "@/components/layout/AuthLayout";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { authApi } from "./api";

export function ResetPage() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const token = params.get("token") ?? "";
  return (
    <AuthLayout>
      <h1 className="mb-5 font-display text-xl text-parchment-100">Reset password</h1>
      {!token && <p className="mb-3 text-sm text-blood-400">Missing token. Use the link from forgot-password.</p>}
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          try {
            await authApi.reset(token, password);
            nav("/login");
          } catch (err) {
            setError(err instanceof Error ? err.message : "Reset failed.");
          }
        }}
      >
        <FormField label="New password (min 8)">
          <Input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </FormField>
        {error && (
          <p role="alert" className="text-sm text-blood-400">
            {error}
          </p>
        )}
        <Button type="submit" disabled={!token}>
          Set new password
        </Button>
      </form>
      <p className="mt-4 text-sm text-parchment-500">
        <Link to="/login" className="text-gold-400 hover:text-gold-300">
          Back to login
        </Link>
      </p>
    </AuthLayout>
  );
}
