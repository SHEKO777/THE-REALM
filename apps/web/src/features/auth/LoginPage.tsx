import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useNavigate, Link } from "react-router-dom";
import { AuthLayout } from "@/components/layout/AuthLayout";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { authApi } from "./api";
import { useAuth } from "./context";

const Schema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});

export function LoginPage() {
  const nav = useNavigate();
  const { refresh } = useAuth();
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof Schema>>({
    resolver: zodResolver(Schema),
  });
  return (
    <AuthLayout>
      <h1 className="mb-5 font-display text-xl text-parchment-100">Log in</h1>
      <form
        className="grid gap-4"
        onSubmit={handleSubmit(async (v) => {
          setServerError(null);
          try {
            await authApi.login(v.email, v.password);
            await refresh();
            nav("/");
          } catch (e) {
            setServerError(e instanceof Error ? e.message : "Login failed.");
          }
        })}
      >
        <FormField label="Email" error={formState.errors.email?.message}>
          <Input type="email" autoComplete="email" {...register("email")} />
        </FormField>
        <FormField label="Password" error={formState.errors.password?.message}>
          <Input type="password" autoComplete="current-password" {...register("password")} />
        </FormField>
        {serverError && (
          <p role="alert" className="text-sm text-blood-400">
            {serverError}
          </p>
        )}
        <Button type="submit" loading={formState.isSubmitting}>
          Log in
        </Button>
      </form>
      <p className="mt-4 text-sm text-parchment-500">
        No account?{" "}
        <Link to="/register" className="text-gold-400 hover:text-gold-300">
          Register
        </Link>{" "}
        ·{" "}
        <Link to="/forgot" className="text-gold-400 hover:text-gold-300">
          Forgot password?
        </Link>
      </p>
    </AuthLayout>
  );
}
