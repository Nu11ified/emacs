import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { createFileRoute } from "@tanstack/react-router";
import {
  Check,
  Clipboard,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  MonitorSmartphone,
  LogOut,
  Plus,
  ShieldCheck,
  Smartphone,
  Trash2,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button } from "../components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import type {
  ControlPlaneConfig,
  ControlPlaneConfigInput,
  CredentialInput,
  CredentialKind,
  CredentialRecord,
  EnrollmentSummary,
  SessionState,
} from "../lib/contracts";

export const Route = createFileRoute("/")({ component: CredentialVault });

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status}).`);
  return body;
}

async function authenticateWithPasskey(): Promise<SessionState> {
  const flow = await api<{
    flowId: string;
    options: Parameters<typeof startAuthentication>[0]["optionsJSON"];
  }>("/api/passkeys", {
    method: "POST",
    body: JSON.stringify({ action: "authentication-options" }),
  });
  const response = await startAuthentication({ optionsJSON: flow.options });
  return api<SessionState>("/api/passkeys", {
    method: "POST",
    body: JSON.stringify({ action: "authenticate", flowId: flow.flowId, response }),
  });
}

async function registerPasskey(csrfToken: string, name: string): Promise<void> {
  const flow = await api<{
    flowId: string;
    options: Parameters<typeof startRegistration>[0]["optionsJSON"];
  }>("/api/passkeys", {
    method: "POST",
    headers: { "x-csrf-token": csrfToken },
    body: JSON.stringify({ action: "registration-options" }),
  });
  const response = await startRegistration({ optionsJSON: flow.options });
  await api("/api/passkeys", {
    method: "POST",
    headers: { "x-csrf-token": csrfToken },
    body: JSON.stringify({ action: "register", flowId: flow.flowId, name, response }),
  });
}

function CredentialVault() {
  const queryClient = useQueryClient();
  const session = useQuery({
    queryKey: ["session"],
    queryFn: () => api<SessionState>("/api/session"),
    enabled: typeof window !== "undefined",
  });
  const credentials = useQuery({
    queryKey: ["credentials"],
    queryFn: async () =>
      (await api<{ credentials: ReadonlyArray<CredentialRecord> }>("/api/credentials"))
        .credentials,
    enabled: session.data?.authenticated === true,
  });
  const logout = useMutation({
    mutationFn: () => api<SessionState>("/api/session", { method: "DELETE" }),
    onSuccess: (nextSession) => {
      queryClient.setQueryData(["session"], nextSession);
      queryClient.removeQueries({ queryKey: ["credentials"] });
    },
  });
  const enrollmentId = typeof window === "undefined"
    ? undefined
    : new URLSearchParams(window.location.search).get("enrollment") ?? undefined;

  if (session.isPending) return <LoadingScreen />;
  if (!session.data?.authenticated) return <LoginScreen />;

  return (
    <main className="min-h-screen px-4 py-8 sm:px-8 lg:px-12">
      <div className="mx-auto max-w-6xl">
        <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.24em] text-cyan-300">
              <ShieldCheck className="size-4" /> encrypted at rest
            </div>
            <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">
              Credential Vault
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
              A private control plane for Cloudflare, Tailscale, and provider credentials.
            </p>
          </div>
          <Button variant="secondary" onClick={() => logout.mutate()} disabled={logout.isPending}>
            <LogOut className="size-4" /> Sign out
          </Button>
        </header>

        {enrollmentId ? (
          <EnrollmentApproval
            id={enrollmentId}
            session={session.data}
          />
        ) : null}

        <div className="space-y-6">
          <ControlPlaneSettings session={session.data} />
          <DeviceRegistry session={session.data} />
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <CredentialList
              records={credentials.data ?? []}
              loading={credentials.isPending}
              csrfToken={session.data.csrfToken ?? ""}
            />
            <div className="space-y-6">
              <PasskeySettings session={session.data} />
              <AddCredential csrfToken={session.data.csrfToken ?? ""} />
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

function ControlPlaneSettings({ session }: Readonly<{ session: SessionState }>) {
  const queryClient = useQueryClient();
  const configuration = useQuery({
    queryKey: ["control-plane"],
    queryFn: async () =>
      (await api<{ config?: ControlPlaneConfig }>("/api/control-plane")).config,
  });
  if (configuration.isPending) {
    return <LoaderCircle className="mx-auto size-5 animate-spin text-cyan-300" />;
  }
  return (
    <ControlPlaneForm
      key={configuration.data?.updatedAt ?? "new"}
      session={session}
      initial={configuration.data}
      onSaved={(config) => queryClient.setQueryData(["control-plane"], config)}
    />
  );
}

function ControlPlaneForm({
  session,
  initial,
  onSaved,
}: Readonly<{
  session: SessionState;
  initial?: ControlPlaneConfig;
  onSaved: (config: ControlPlaneConfig) => void;
}>) {
  const [form, setForm] = useState<ControlPlaneConfigInput>({
    gatewayInferenceUrl: initial?.gatewayInferenceUrl ?? "",
    gatewayManagementUrl: initial?.gatewayManagementUrl ?? "",
    tailscaleCapability: initial?.tailscaleCapability ?? "",
    tailscaleAllowedLogins: initial?.tailscaleAllowedLogins ?? "",
    cloudflareTeamDomain: initial?.cloudflareTeamDomain ?? "",
    cloudflareAccessAud: initial?.cloudflareAccessAud ?? "",
    cloudflareAllowedEmails: initial?.cloudflareAllowedEmails ?? "",
    cloudflareTunnelToken: initial?.cloudflareTunnelToken ?? "",
    objectStoreEndpoint: initial?.objectStoreEndpoint ?? "",
    objectStoreBucket: initial?.objectStoreBucket ?? "",
    objectStoreAccessKey: initial?.objectStoreAccessKey ?? "",
    objectStoreSecretKey: initial?.objectStoreSecretKey ?? "",
  });
  const save = useMutation({
    mutationFn: async () => {
      let authorization = session;
      if (!authorization.passkeyStepUp) authorization = await authenticateWithPasskey();
      return (await api<{ config: ControlPlaneConfig }>("/api/control-plane", {
        method: "PUT",
        headers: { "x-csrf-token": authorization.csrfToken ?? "" },
        body: JSON.stringify(form),
      })).config;
    },
    onSuccess: onSaved,
  });
  const set = (name: keyof ControlPlaneConfigInput, value: string) =>
    setForm((current) => ({ ...current, [name]: value }));
  const fields: ReadonlyArray<{
    name: keyof ControlPlaneConfigInput;
    label: string;
    secret?: boolean;
    required?: boolean;
    placeholder?: string;
  }> = [
    { name: "gatewayInferenceUrl", label: "Gateway inference URL", required: true, placeholder: "https://gateway.tailnet.ts.net" },
    { name: "gatewayManagementUrl", label: "Gateway management URL", placeholder: "https://ai-admin.example.com" },
    { name: "tailscaleCapability", label: "Tailscale application capability", required: true, placeholder: "example.com/cap/ai-gateway" },
    { name: "tailscaleAllowedLogins", label: "Allowed Tailscale logins", placeholder: "you@example.com" },
    { name: "cloudflareTeamDomain", label: "Cloudflare Access team domain", placeholder: "https://team.cloudflareaccess.com" },
    { name: "cloudflareAccessAud", label: "Cloudflare Access audience" },
    { name: "cloudflareAllowedEmails", label: "Cloudflare allowed emails", placeholder: "you@example.com" },
    { name: "cloudflareTunnelToken", label: "Cloudflare tunnel token", secret: true },
    { name: "objectStoreEndpoint", label: "CLIProxy R2 S3 endpoint", required: true, placeholder: "https://ACCOUNT.r2.cloudflarestorage.com" },
    { name: "objectStoreBucket", label: "CLIProxy R2 bucket", required: true },
    { name: "objectStoreAccessKey", label: "CLIProxy R2 access key", required: true, secret: true },
    { name: "objectStoreSecretKey", label: "CLIProxy R2 secret key", required: true, secret: true },
  ];
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2"><ShieldCheck className="size-5 text-cyan-300" /><CardTitle>Machine control plane</CardTitle></div>
        <CardDescription>One encrypted source of truth for gateway and workstation onboarding. Saving also writes CLIProxyAPI's authoritative configuration to its private R2 bucket.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-4 md:grid-cols-2"
          onSubmit={(event) => { event.preventDefault(); save.mutate(); }}
        >
          {fields.map((field) => (
            <div className="space-y-2" key={field.name}>
              <Label htmlFor={`control-${field.name}`}>{field.label}</Label>
              <Input
                id={`control-${field.name}`}
                type={field.secret ? "password" : "text"}
                value={String(form[field.name] ?? "")}
                onChange={(event) => set(field.name, event.target.value)}
                placeholder={field.placeholder}
                required={field.required}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          ))}
          <div className="md:col-span-2">
            {save.error ? <p className="mb-3 text-sm text-red-300">{save.error.message}</p> : null}
            <Button className="w-full" type="submit" disabled={save.isPending}>
              {save.isPending ? <LoaderCircle className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
              Save control-plane configuration
            </Button>
            {initial ? <p className="mt-2 text-center text-xs text-slate-500">Configuration version {initial.updatedAt}</p> : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function LoadingScreen() {
  return (
    <main className="grid min-h-screen place-items-center">
      <LoaderCircle className="size-7 animate-spin text-cyan-300" aria-label="Loading" />
    </main>
  );
}

function LoginScreen() {
  const queryClient = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const login = useMutation({
    mutationFn: () =>
      api<SessionState>("/api/session", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      }),
    onSuccess: (session) => {
      setPassword("");
      queryClient.setQueryData(["session"], session);
    },
  });
  const passkeyLogin = useMutation({
    mutationFn: authenticateWithPasskey,
    onSuccess: (session) => queryClient.setQueryData(["session"], session),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    login.mutate();
  }

  return (
    <main className="relative grid min-h-screen place-items-center overflow-hidden px-4 py-12">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_15%,rgba(34,211,238,0.12),transparent_28%),radial-gradient(circle_at_85%_80%,rgba(99,102,241,0.10),transparent_30%)]" />
      <Card className="relative w-full max-w-md">
        <CardHeader className="pb-4">
          <div className="mb-5 grid size-12 place-items-center rounded-xl border border-cyan-300/20 bg-cyan-300/10 text-cyan-300">
            <LockKeyhole className="size-6" />
          </div>
          <CardTitle className="text-2xl">Unlock your vault</CardTitle>
          <CardDescription>
            The password is verified with PBKDF2 and is never stored by the Worker.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={submit}>
            <div className="space-y-2">
              <Label htmlFor="username">Username</Label>
              <Input
                id="username"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={16}
                required
              />
            </div>
            {login.error ? (
              <p className="rounded-lg border border-red-400/15 bg-red-400/10 px-3 py-2 text-sm text-red-300">
                {login.error.message}
              </p>
            ) : null}
            <Button className="w-full" type="submit" disabled={login.isPending}>
              {login.isPending ? <LoaderCircle className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
              Unlock
            </Button>
            <div className="flex items-center gap-3 text-[10px] uppercase tracking-[0.2em] text-slate-600">
              <span className="h-px flex-1 bg-white/8" /> or <span className="h-px flex-1 bg-white/8" />
            </div>
            <Button
              className="w-full"
              type="button"
              variant="secondary"
              disabled={passkeyLogin.isPending}
              onClick={() => passkeyLogin.mutate()}
            >
              {passkeyLogin.isPending ? <LoaderCircle className="size-4 animate-spin" /> : <Fingerprint className="size-4" />}
              Use phone passkey
            </Button>
            {passkeyLogin.error ? <p className="text-sm text-red-300">{passkeyLogin.error.message}</p> : null}
          </form>
        </CardContent>
      </Card>
    </main>
  );
}

function EnrollmentApproval({
  id,
  session,
}: Readonly<{ id: string; session: SessionState }>) {
  const queryClient = useQueryClient();
  const enrollment = useQuery({
    queryKey: ["enrollment", id],
    queryFn: () => api<{ enrollment: EnrollmentSummary }>(`/api/enrollments/${encodeURIComponent(id)}`),
  });
  const decide = useMutation({
    mutationFn: async (action: "approve" | "deny") => {
      let authorization = session;
      if (!authorization.passkeyStepUp) {
        authorization = await authenticateWithPasskey();
        queryClient.setQueryData(["session"], authorization);
      }
      return api<{ enrollment: EnrollmentSummary }>(`/api/enrollments/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "x-csrf-token": authorization.csrfToken ?? "" },
        body: JSON.stringify({ action }),
      });
    },
    onSuccess: (result) => {
      queryClient.setQueryData(["enrollment", id], result);
      queryClient.invalidateQueries({ queryKey: ["enrollments"] });
    },
  });
  const request = enrollment.data?.enrollment;

  return (
    <Card className="mb-6 border-cyan-300/20 bg-cyan-300/[0.04]">
      <CardHeader>
        <div className="flex items-center gap-2 text-cyan-300">
          <Smartphone className="size-5" />
          <CardTitle>Device enrollment approval</CardTitle>
        </div>
        <CardDescription>Confirm the device, role, and key fingerprint before approving.</CardDescription>
      </CardHeader>
      <CardContent>
        {enrollment.isPending ? <LoaderCircle className="size-5 animate-spin text-cyan-300" /> : null}
        {enrollment.error ? <p className="text-sm text-red-300">{enrollment.error.message}</p> : null}
        {request ? (
          <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div><dt className="text-xs text-slate-500">Device</dt><dd className="text-slate-100">{request.name}</dd></div>
              <div><dt className="text-xs text-slate-500">Role</dt><dd className="text-slate-100">{request.role}</dd></div>
              <div><dt className="text-xs text-slate-500">Host</dt><dd className="text-slate-300">{request.hostname} · {request.platform}</dd></div>
              <div><dt className="text-xs text-slate-500">Key fingerprint</dt><dd><code className="text-cyan-300">{request.fingerprint}</code></dd></div>
            </dl>
            {request.status === "pending" ? (
              <div className="flex gap-2">
                <Button variant="secondary" disabled={decide.isPending} onClick={() => decide.mutate("deny")}>Deny</Button>
                <Button disabled={decide.isPending} onClick={() => decide.mutate("approve")}>
                  {decide.isPending ? <LoaderCircle className="size-4 animate-spin" /> : <Fingerprint className="size-4" />}
                  Approve with passkey
                </Button>
              </div>
            ) : <StatusBadge status={request.status} />}
          </div>
        ) : null}
        {decide.error ? <p className="mt-3 text-sm text-red-300">{decide.error.message}</p> : null}
      </CardContent>
    </Card>
  );
}

function StatusBadge({ status }: Readonly<{ status: EnrollmentSummary["status"] }>) {
  const active = status === "active" || status === "approved";
  return (
    <span className={`inline-flex w-fit rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider ${active ? "bg-emerald-300/10 text-emerald-300" : status === "pending" || status === "issuing" ? "bg-amber-300/10 text-amber-300" : "bg-slate-400/10 text-slate-400"}`}>
      {status}
    </span>
  );
}

function DeviceRegistry({ session }: Readonly<{ session: SessionState }>) {
  const queryClient = useQueryClient();
  const devices = useQuery({
    queryKey: ["enrollments"],
    queryFn: async () => (await api<{ enrollments: ReadonlyArray<EnrollmentSummary> }>("/api/enrollments")).enrollments,
  });
  const lifecycle = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "revoke" | "expire" }) => {
      let authorization = session;
      if (!authorization.passkeyStepUp) {
        authorization = await authenticateWithPasskey();
        queryClient.setQueryData(["session"], authorization);
      }
      return api(`/api/enrollments/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "x-csrf-token": authorization.csrfToken ?? "" },
        body: JSON.stringify({ action }),
      });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["enrollments"] }),
  });

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2"><MonitorSmartphone className="size-5 text-cyan-300" /><CardTitle>Enrolled devices</CardTitle></div>
        <CardDescription>Machine identities are role-scoped and can be expired or removed centrally.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {devices.isPending ? <LoaderCircle className="mx-auto size-5 animate-spin text-cyan-300" /> : null}
        {devices.data?.length === 0 ? <p className="text-sm text-slate-500">No enrollment requests yet.</p> : null}
        {devices.data?.map((device) => (
          <article key={device.id} className="grid gap-3 rounded-xl border border-white/8 bg-white/[0.025] p-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
            <div className="min-w-0">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <h3 className="font-medium text-slate-100">{device.name}</h3>
                <StatusBadge status={device.status} />
                <span className="text-xs text-cyan-300">{device.role}</span>
              </div>
              <p className="truncate text-xs text-slate-500">{device.hostname} · {device.platform} · {device.fingerprint}</p>
            </div>
            {device.status === "active" || device.status === "approved" || device.status === "pending" ? (
              <div className="flex gap-2">
                {device.status === "active" ? (
                  <Button size="sm" variant="secondary" disabled={lifecycle.isPending} onClick={() => lifecycle.mutate({ id: device.id, action: "expire" })}>Expire</Button>
                ) : null}
                <Button
                  size="sm"
                  variant="secondary"
                  className="text-red-300"
                  disabled={lifecycle.isPending}
                  onClick={() => {
                    if (window.confirm(`Revoke ${device.name}?`)) lifecycle.mutate({ id: device.id, action: "revoke" });
                  }}
                >Revoke</Button>
              </div>
            ) : null}
          </article>
        ))}
        {lifecycle.error ? <p className="text-sm text-red-300">{lifecycle.error.message}</p> : null}
      </CardContent>
    </Card>
  );
}

function PasskeySettings({ session }: Readonly<{ session: SessionState }>) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("Phone passkey");
  const register = useMutation({
    mutationFn: async () => {
      let authorization = session;
      if ((session.passkeyCount ?? 0) > 0 && !session.passkeyStepUp) {
        authorization = await authenticateWithPasskey();
        queryClient.setQueryData(["session"], authorization);
      }
      await registerPasskey(authorization.csrfToken ?? "", name);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["session"] }),
  });
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2"><Fingerprint className="size-5 text-cyan-300" /><CardTitle>Passkey approval</CardTitle></div>
        <CardDescription>{session.passkeyCount ?? 0} registered passkey{session.passkeyCount === 1 ? "" : "s"}. Add the first one after password login.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={128} aria-label="Passkey name" />
        <Button className="w-full" variant="secondary" disabled={register.isPending || !name.trim()} onClick={() => register.mutate()}>
          {register.isPending ? <LoaderCircle className="size-4 animate-spin" /> : <Smartphone className="size-4" />}
          Register passkey
        </Button>
        {register.error ? <p className="text-sm text-red-300">{register.error.message}</p> : null}
      </CardContent>
    </Card>
  );
}

function CredentialList({
  records,
  loading,
  csrfToken,
}: Readonly<{
  records: ReadonlyArray<CredentialRecord>;
  loading: boolean;
  csrfToken: string;
}>) {
  const queryClient = useQueryClient();
  const [visible, setVisible] = useState<ReadonlySet<string>>(new Set());
  const [copied, setCopied] = useState<string>();
  const remove = useMutation({
    mutationFn: (id: string) =>
      api<{ deleted: true }>(`/api/credentials/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { "x-csrf-token": csrfToken },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["credentials"] }),
  });

  async function copy(record: CredentialRecord) {
    await navigator.clipboard.writeText(record.value);
    setCopied(record.id);
    window.setTimeout(() => setCopied(undefined), 1500);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Stored credentials</CardTitle>
        <CardDescription>{records.length} encrypted record{records.length === 1 ? "" : "s"}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading ? <LoaderCircle className="mx-auto size-6 animate-spin text-cyan-300" /> : null}
        {!loading && records.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 px-6 py-12 text-center">
            <KeyRound className="mx-auto mb-3 size-6 text-slate-600" />
            <p className="text-sm text-slate-400">No credentials stored yet.</p>
          </div>
        ) : null}
        {records.map((record) => {
          const isVisible = visible.has(record.id);
          return (
            <article key={record.id} className="rounded-xl border border-white/8 bg-white/[0.025] p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="rounded-full bg-cyan-300/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
                      {record.kind}
                    </span>
                    <h3 className="truncate text-sm font-medium text-slate-100">{record.label}</h3>
                  </div>
                  <code className="block max-w-full truncate text-xs text-slate-500">
                    {isVisible ? record.value : "••••••••••••••••••••••••"}
                  </code>
                  {record.notes ? <p className="mt-2 text-xs leading-5 text-slate-500">{record.notes}</p> : null}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={isVisible ? "Hide credential" : "Show credential"}
                    onClick={() =>
                      setVisible((current) => {
                        const next = new Set(current);
                        if (next.has(record.id)) next.delete(record.id);
                        else next.add(record.id);
                        return next;
                      })
                    }
                  >
                    {isVisible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </Button>
                  <Button variant="ghost" size="icon" aria-label="Copy credential" onClick={() => copy(record)}>
                    {copied === record.id ? <Check className="size-4 text-emerald-300" /> : <Clipboard className="size-4" />}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-red-300"
                    aria-label="Delete credential"
                    disabled={remove.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete ${record.label}?`)) remove.mutate(record.id);
                    }}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>
            </article>
          );
        })}
        {remove.error ? <p className="text-sm text-red-300">{remove.error.message}</p> : null}
      </CardContent>
    </Card>
  );
}

function AddCredential({ csrfToken }: Readonly<{ csrfToken: string }>) {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<CredentialKind>("cloudflare");
  const [value, setValue] = useState("");
  const [notes, setNotes] = useState("");
  const create = useMutation({
    mutationFn: (credential: CredentialInput) =>
      api<{ credential: CredentialRecord }>("/api/credentials", {
        method: "POST",
        headers: { "x-csrf-token": csrfToken },
        body: JSON.stringify(credential),
      }),
    onSuccess: () => {
      setLabel("");
      setValue("");
      setNotes("");
      queryClient.invalidateQueries({ queryKey: ["credentials"] });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate({ label, kind, value, notes: notes || undefined });
  }

  return (
    <Card className="h-fit lg:sticky lg:top-8">
      <CardHeader>
        <CardTitle>Add credential</CardTitle>
        <CardDescription>Encrypted before it reaches persistent storage.</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={submit}>
          <div className="space-y-2">
            <Label htmlFor="label">Label</Label>
            <Input id="label" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Cloudflare tunnel token" maxLength={128} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="kind">Type</Label>
            <select
              id="kind"
              value={kind}
              onChange={(event) => setKind(event.target.value as CredentialKind)}
              className="flex h-10 w-full rounded-lg border border-white/10 bg-black/25 px-3 text-sm text-slate-100 outline-none focus:border-cyan-400/60"
            >
              <option value="cloudflare">Cloudflare</option>
              <option value="tailscale">Tailscale</option>
              <option value="provider">Provider</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="value">Secret value</Label>
            <Textarea id="value" value={value} onChange={(event) => setValue(event.target.value)} autoComplete="off" spellCheck={false} maxLength={16_384} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="notes">Notes</Label>
            <Textarea id="notes" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Purpose, rotation date, or scope" maxLength={2_000} />
          </div>
          {create.error ? <p className="text-sm text-red-300">{create.error.message}</p> : null}
          <Button className="w-full" type="submit" disabled={create.isPending}>
            {create.isPending ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}
            Store credential
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
