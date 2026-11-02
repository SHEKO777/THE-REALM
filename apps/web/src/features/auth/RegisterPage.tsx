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
  password: z.string().min(8).max(128),
});

export function RegisterPage() {
  const nav = useNavigate();
  const { refresh } = useAuth();
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof Schema>>({
    resolver: zodResolver(Schema),
  });
  return (
    <AuthLayout>
      <h1 className="mb-5 font-display text-xl text-parchment-100">Register</h1>
      <form
        className="grid gap-4"
        onSubmit={handleSubmit(async (v) => {
          setServerError(null);
          try {
            await authApi.register(v.email, v.password);
            await refresh();
            nav("/");
          } catch (e) {
            setServerError(e instanceof Error ? e.message : "Registration failed.");
          }
        })}
      >
        <FormField label="Email" error={formState.errors.email?.message}>
          <Input type="email" autoComplete="email" {...register("email")} />
        </FormField>
        <FormField label="Password (min 8)" error={formState.errors.password?.message}>
          <Input type="password" autoComplete="new-password" {...register("password")} />
        </FormField>
        {serverError && (
          <p role="alert" className="text-sm text-blood-400">
            {serverError}
          </p>
        )}
        <Button type="submit" loading={formState.isSubmitting}>
          Create account
        </Button>
      </form>
      <p className="mt-4 text-sm text-parchment-500">
        Have an account?{" "}
        <Link to="/login" className="text-gold-400 hover:text-gold-300">
          Log in
        </Link>
      </p>
    </AuthLayout>
  );
}
