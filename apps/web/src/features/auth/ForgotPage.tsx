import { useState } from "react";
import { Link } from "react-router-dom";
import { AuthLayout } from "@/components/layout/AuthLayout";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { authApi } from "./api";

export function ForgotPage() {
  const [email, setEmail] = useState("");
  const [done, setDone] = useState(false);
  return (
    <AuthLayout>
      <h1 className="mb-5 font-display text-xl text-parchment-100">Forgot password</h1>
      {done ? (
        <p className="text-sm text-parchment-300">
          If the email exists, a reset link was created. Check the server terminal in dev.
        </p>
      ) : (
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            await authApi.forgot(email);
            setDone(true);
          }}
        >
          <FormField label="Email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </FormField>
          <Button type="submit">Send reset link</Button>
        </form>
      )}
      <p className="mt-4 text-sm text-parchment-500">
        <Link to="/login" className="text-gold-400 hover:text-gold-300">
          Back to login
        </Link>
      </p>
    </AuthLayout>
  );
}
