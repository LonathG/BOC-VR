"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { AuthFrame } from "@/components/AuthFrame";
import { Button, ErrorNote, Field, Input } from "@/components/ui";

export default function SetupPage() {
  const router = useRouter();
  const [form, setForm] = useState({ name: "", email: "", password: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ needsSetup: boolean }>("/api/auth/setup-status").then(s => !s.needsSetup && router.replace("/login")).catch(() => {});
  }, [router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (form.password !== form.confirm) return setError("Passwords do not match.");
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/setup", { method: "POST", body: { name: form.name, email: form.email, password: form.password } });
      router.replace("/");
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <AuthFrame title="Create the administrator account" subtitle="First-time setup. This is only available on the server PC and only until the first account exists.">
      <form onSubmit={submit} className="space-y-4">
        {error && <ErrorNote>{error}</ErrorNote>}
        <Field label="Full name"><Input value={form.name} onChange={set("name")} required autoFocus /></Field>
        <Field label="Email"><Input type="email" autoComplete="username" value={form.email} onChange={set("email")} required /></Field>
        <Field label="Password" hint="At least 10 characters, letters and numbers.">
          <Input type="password" autoComplete="new-password" value={form.password} onChange={set("password")} required />
        </Field>
        <Field label="Confirm password"><Input type="password" autoComplete="new-password" value={form.confirm} onChange={set("confirm")} required /></Field>
        <Button variant="primary" className="w-full" disabled={busy}>{busy ? "Creating…" : "Create account"}</Button>
      </form>
    </AuthFrame>
  );
}
