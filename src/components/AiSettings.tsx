import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowLeft, Check, ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  accounts,
  fillForm,
  signInChoices,
  signInMethods,
  type Answers,
  type Attempt,
  type FormField,
  type Service,
  type SignInMethod,
} from "../lib/accounts";
import { api, type AiModel, type AiSettings, type Untagged } from "../lib/api";
import { activeModel, testModel } from "../lib/llm";
import { MOST_AT_ONCE, tagsAtOnce } from "../lib/tagQueue";
import { Button, Checkbox, cx, Dialog, Field, Input, Spinner, Switch } from "./ui";

/** Now, written the way recipes' saved times are, so the two can be compared. */
const now = () => `${new Date().toISOString().slice(0, 19)}Z`;
type SaveAi = (change: Partial<AiSettings>) => Promise<void>;
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-[15px] leading-snug text-tomato">
      {children}
    </p>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t border-line pt-5">
      <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Turning it on

export function AiTab({ ai, onSave }: { ai: AiSettings | undefined; onSave: SaveAi }) {
  const [status, setStatus] = useState<{ installed: boolean; downloadSize: number | null } | null>(null);
  const [downloading, setDownloading] = useState(false);
  useEffect(() => {
    void api.opencodeStatus().then(setStatus);
  }, []);

  const turnOn = () => onSave({ on: true, model: ai?.model ?? "", autoTag: ai?.autoTag ?? true, tagFrom: now() });
  const available = !status || status.installed || status.downloadSize !== null;

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-6">
        <div>
          <h3 id="use-ai" className="text-[17px] font-semibold text-ink">
            Use AI
          </h3>
          <p className="mt-1 text-[15px] leading-relaxed text-ink-soft">
            An AI model can choose tags for new recipes, and read recipes from pages that Recipe Box can’t read by
            itself. Recipes and pages it works on are sent to the AI service you choose.
          </p>
        </div>
        <Switch
          labelledBy="use-ai"
          on={Boolean(ai?.on)}
          disabled={!status || (!available && !ai?.on)}
          onChange={(on) => {
            if (!on) void onSave({ on: false });
            else if (status!.installed) void turnOn();
            else setDownloading(true);
          }}
        />
      </div>
      {!available && <p className="text-[15px] text-ink-soft">AI isn’t available on this kind of computer.</p>}
      {ai?.on && <AiSetup ai={ai} onSave={onSave} />}
      <DownloadDialog
        open={downloading}
        size={status?.downloadSize ?? 0}
        onClose={() => setDownloading(false)}
        onDone={() => {
          setDownloading(false);
          setStatus((s) => s && { ...s, installed: true });
          void turnOn();
        }}
      />
    </div>
  );
}

function DownloadDialog({ open, size, onClose, onDone }: { open: boolean; size: number; onClose: () => void; onDone: () => void }) {
  /** Bytes so far, or null when it isn't downloading. */
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = done !== null;
  const megabytes = (bytes: number) => Math.round(bytes / 1e6);

  const download = async () => {
    setError(null);
    setDone(0);
    try {
      if (await api.installOpencode(setDone)) onDone();
    } catch (e) {
      setError(words(e));
    }
    setDone(null);
  };
  const close = () => {
    if (busy) void api.cancelOpencodeInstall();
    setError(null);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Download opencode?"
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {busy ? "Cancel" : "Not now"}
          </Button>
          {!busy && (
            <Button variant="primary" onClick={download}>
              {error ? "Try again" : "Download"}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-[15px] leading-relaxed text-ink-soft">
          Recipe Box reaches AI services through a free program called opencode. It’s a {megabytes(size)} MB download,
          and it’s kept with Recipe Box’s own files.
        </p>
        {busy && (
          <div>
            <div
              role="progressbar"
              aria-label="Download"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((done / size) * 100)}
              className="h-2 overflow-hidden rounded-full bg-umber/15"
            >
              <div className="h-full rounded-full bg-leaf" style={{ width: `${(done / size) * 100}%` }} />
            </div>
            <p className="mt-2 text-sm text-ink-soft tabular-nums">
              {done > size * 0.99 ? "Unpacking…" : `${megabytes(done)} of ${megabytes(size)} MB`}
            </p>
          </div>
        )}
        {error && <Problem>{error}</Problem>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Accounts, the model, and tagging, once it's on

function AiSetup({ ai, onSave }: { ai: AiSettings; onSave: SaveAi }) {
  const [services, setServices] = useState<Service[] | null>(null);
  const [models, setModels] = useState<AiModel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const load = useCallback(async (signedInTo?: string) => {
    setError(null);
    try {
      setServices(await accounts.services());
      // A new account's models can take a few seconds to be listed.
      for (let tries = 0; tries < 10; tries++) {
        const models = await api.opencodeModels();
        setModels(models);
        if (!signedInTo || models.some((m) => m.integration === signedInTo)) break;
        await new Promise((done) => setTimeout(done, 800));
      }
    } catch (e) {
      setError(words(e));
    }
  }, []);
  useEffect(() => {
    void load();
    return () => void api.closeAccounts();
  }, [load]);

  const signedIn = (services ?? []).flatMap((service) => service.connections.map((connection) => ({ service, connection })));

  return (
    <>
      <Tagging ai={ai} onSave={onSave} />
      <Section title="Accounts">
        {error ? (
          <div className="flex items-center justify-between gap-4">
            <Problem>{error}</Problem>
            <Button size="sm" onClick={() => load()}>
              Try again
            </Button>
          </div>
        ) : !services ? (
          <p className="flex items-center gap-2.5 text-[15px] text-ink-soft">
            <Spinner /> Starting opencode…
          </p>
        ) : (
          <>
            {signedIn.length > 0 ? (
              <ul className="divide-y divide-line">
                {signedIn.map(({ service, connection }) => (
                  <li key={connection.type === "env" ? connection.name : connection.id} className="flex min-h-11 items-center gap-3 py-1.5">
                    <span className="min-w-0 flex-1 truncate text-[15px] text-ink">
                      {service.name}
                      <span className="ml-2.5 text-sm text-ink-faint">
                        {connection.type === "env" ? `Key in ${connection.name}` : connection.label !== service.name && connection.label}
                      </span>
                    </span>
                    {connection.type === "credential" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Sign out of ${service.name}`}
                        onClick={() => accounts.signOut(connection.id).then(() => load(), (e) => setError(words(e)))}
                      >
                        Sign out
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[15px] leading-relaxed text-ink-soft">
                Sign in to an AI service to use its models.
                {models && models.length > 0 && " The ones listed now work without an account."}
              </p>
            )}
            <Button onClick={() => setSigningIn(true)}>Sign in to a service…</Button>
          </>
        )}
      </Section>

      <Section title="Model">
        <ModelPicker models={models} value={ai.model} onChange={(model) => void onSave({ model })} />
      </Section>

      <SignInDialog
        open={signingIn}
        services={services ?? []}
        onClose={() => setSigningIn(false)}
        onDone={(id) => {
          setSigningIn(false);
          void load(id);
        }}
      />
    </>
  );
}

function ModelPicker({ models, value, onChange }: { models: AiModel[] | null; value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(!value);
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const chosen = models?.find((m) => m.id === value);
  const providers = useMemo(() => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const groups = new Map<string, AiModel[]>();
    for (const model of models ?? []) {
      const text = `${model.provider} ${model.name} ${model.id}`.toLowerCase();
      if (!terms.every((term) => text.includes(term))) continue;
      groups.set(model.provider, [...(groups.get(model.provider) ?? []), model]);
    }
    return [...groups];
  }, [models, query]);

  if (!open) {
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-[15px] text-ink">
            {chosen?.name ?? value}
            {chosen && <span className="ml-2.5 text-sm text-ink-faint">{chosen.provider}</span>}
            {models && !chosen && (
              <span className="block text-sm text-ink-soft">It isn’t among the models you can use now. Sign in to its service, or choose another.</span>
            )}
          </p>
          <ModelCheck key={value} model={value} onFailed={setProblem} />
          <Button size="sm" onClick={() => setOpen(true)}>
            Change
          </Button>
        </div>
        {problem && <Problem>{problem}</Problem>}
      </div>
    );
  }
  if (!models) return <p className="text-[15px] text-ink-soft">The models you can use will be listed here.</p>;
  if (models.length === 0) return <p className="text-[15px] text-ink-soft">Sign in to a service to see its models.</p>;
  return (
    <div className="space-y-2">
      <Input type="search" aria-label="Search models" placeholder="Search models" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
      <div className="scrollbar-quiet max-h-64 overflow-y-auto overscroll-contain rounded ring-1 ring-line">
        {providers.length === 0 && <p className="px-3.5 py-3 text-[15px] text-ink-soft">No model matches “{query}”.</p>}
        {providers.map(([provider, list]) => (
          <div key={provider} role="group" aria-label={provider} className="py-1.5">
            <p className="px-3.5 py-1 text-sm font-semibold text-ink-faint">{provider}</p>
            {list.map((model) => (
              <button
                key={model.id}
                type="button"
                aria-pressed={model.id === value}
                onClick={() => {
                  onChange(model.id);
                  setProblem(null);
                  setQuery("");
                  setOpen(false);
                }}
                className={cx(
                  "flex w-full items-center gap-2 px-3.5 py-1.5 text-left text-[15px] hover:bg-umber/6 focus-visible:bg-umber/6",
                  model.id === value ? "font-semibold text-leaf-strong" : "text-ink",
                )}
              >
                {model.name}
                {model.id === value && <Check className="size-4" />}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Tags a made-up recipe with the model, for anyone who wants to know that it works. */
function ModelCheck({ model, onFailed }: { model: string; onFailed: (problem: string | null) => void }) {
  const [state, setState] = useState<"idle" | "checking" | "ok">("idle");
  // Choosing another model puts this one away, along with its answer.
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  const check = async () => {
    setState("checking");
    onFailed(null);
    const problem = await testModel(model).then(() => null, words);
    if (gone.current) return;
    setState(problem === null ? "ok" : "idle");
    onFailed(problem);
  };
  if (state === "ok") {
    return (
      <span role="status" className="inline-flex items-center gap-1.5 px-3 text-sm font-semibold text-leaf-strong">
        <Check className="size-4" /> Working
      </span>
    );
  }
  return (
    <Button variant="ghost" size="sm" onClick={check} disabled={state === "checking"}>
      {state === "checking" ? "Checking…" : "Check"}
    </Button>
  );
}

function Tagging({ ai, onSave }: { ai: AiSettings; onSave: SaveAi }) {
  const [waiting, setWaiting] = useState<Untagged | null>(null);
  const { tagFrom } = ai;
  const taggingAll = tagFrom === "";
  useEffect(() => {
    const count = () => void api.countUntagged(tagFrom).then(setWaiting);
    count();
    if (!taggingAll) return;
    const timer = window.setInterval(count, 3000);
    return () => window.clearInterval(timer);
  }, [tagFrom, taggingAll]);

  const recipes = (n: number, kind = "") => `${n.toLocaleString()} ${kind}${n === 1 ? "recipe" : "recipes"}`;
  const ready = activeModel(ai) !== null && ai.autoTag && waiting;

  return (
    <section className="space-y-4 border-t border-line pt-5">
      <div className="flex items-start justify-between gap-6">
        <div>
          <h3 id="auto-tag" className="text-[15px] font-semibold text-ink">
            Tag new recipes automatically
          </h3>
          <p className="mt-1 text-sm leading-snug text-ink-soft">Each recipe is one request to the AI service.</p>
        </div>
        <Switch
          labelledBy="auto-tag"
          on={ai.autoTag}
          // Recipes saved while it was off become older ones, which wait to be asked for.
          onChange={(on) => void onSave({ autoTag: on, tagFrom: now() })}
        />
      </div>
      {ready && taggingAll && waiting.newer > 0 && (
        <div className="flex items-center gap-3">
          <Spinner />
          <p className="flex-1 text-[15px] text-ink-soft tabular-nums">{recipes(waiting.newer)} left to tag</p>
          <Button size="sm" onClick={() => onSave({ tagFrom: now() })}>
            Stop
          </Button>
        </div>
      )}
      {ready && !taggingAll && waiting.older > 0 && (
        <Button size="sm" onClick={() => onSave({ tagFrom: "" })}>
          Tag {recipes(waiting.older, "older ")}
        </Button>
      )}
      <Advanced ai={ai} onSave={onSave} />
    </section>
  );
}

function Advanced({ ai, onSave }: { ai: AiSettings; onSave: SaveAi }) {
  const [open, setOpen] = useState(false);
  const saved = tagsAtOnce(ai);
  /** Where the slider is, which is saved once it's let go. */
  const [atOnce, setAtOnce] = useState(saved);
  const save = () => {
    if (atOnce !== saved) void onSave({ atOnce });
  };
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="-ml-1 inline-flex items-center gap-1 rounded px-1 text-sm font-semibold text-ink-soft hover:text-ink"
      >
        <ChevronDown className={cx("size-4 transition-transform duration-150", !open && "-rotate-90")} />
        Advanced
      </button>
      {open && (
        <div className="mt-3">
          <div className="flex items-center gap-4">
            <label htmlFor="at-once" className="text-[15px] text-ink">
              Recipes to tag at once
            </label>
            <input
              id="at-once"
              type="range"
              min={1}
              max={MOST_AT_ONCE}
              value={atOnce}
              onChange={(e) => setAtOnce(Number(e.target.value))}
              onPointerUp={save}
              onKeyUp={save}
              onBlur={save}
              className="slider min-w-0 flex-1"
              style={{ "--at": `${((atOnce - 1) / (MOST_AT_ONCE - 1)) * 100}%` } as CSSProperties}
            />
            <output htmlFor="at-once" className="w-4 text-right text-[15px] font-semibold text-ink tabular-nums">
              {atOnce}
            </output>
          </div>
          <p className="mt-1.5 text-sm leading-snug text-ink-soft">
            More is faster, but some AI services turn away requests when too many arrive together.
          </p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Signing in

function SignInDialog({
  open,
  services,
  onClose,
  onDone,
}: {
  open: boolean;
  services: Service[];
  onClose: () => void;
  onDone: (serviceID: string) => void;
}) {
  const [service, setService] = useState<Service | null>(null);
  const [method, setMethod] = useState<SignInMethod | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  useEffect(() => {
    if (!open) return;
    setService(null);
    setMethod(null);
    setAttempt(null);
  }, [open]);

  const methods = service ? signInMethods(service) : [];
  const cancelAttempt = () => {
    if (service && attempt) accounts.cancelSignIn(service.id, attempt.attemptID).catch(() => {});
    setAttempt(null);
  };
  const back = () => {
    if (attempt) cancelAttempt();
    else if (method && methods.length > 1) setMethod(null);
    else {
      setMethod(null);
      setService(null);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => {
        cancelAttempt();
        onClose();
      }}
      title={service ? service.name : "Sign in to a service"}
      width="max-w-xl"
    >
      <div className="space-y-5">
        {!service && (
          <ServiceList
            services={services}
            onChoose={(s) => {
              const ways = signInMethods(s);
              setService(s);
              setMethod(ways.length === 1 ? ways[0] : null);
            }}
          />
        )}
        {service && !method && (
          <ul className="divide-y divide-line">
            {methods.map((m) => (
              <li key={m.type === "key" ? "key" : m.id}>
                <Row onClick={() => setMethod(m)}>{m.label ?? "API key"}</Row>
              </li>
            ))}
          </ul>
        )}
        {service && method && !attempt && (
          <MethodForm
            // A new method starts with an empty form.
            key={method.type === "key" ? "key" : method.id}
            service={service}
            method={method}
            onAttempt={setAttempt}
            onDone={() => onDone(service.id)}
          />
        )}
        {service && attempt && <Waiting service={service} attempt={attempt} onDone={() => onDone(service.id)} />}
        {service && (
          <Button variant="ghost" size="sm" icon={<ArrowLeft className="size-4" />} onClick={back} className="-ml-3">
            Back
          </Button>
        )}
      </div>
    </Dialog>
  );
}

function Row({ onClick, note, children }: { onClick: () => void; note?: string; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 px-2 py-2.5 text-left text-[15px] text-ink hover:bg-umber/6">
      <span className="flex-1">{children}</span>
      {note && <span className="text-sm text-ink-faint">{note}</span>}
      <ChevronRight className="size-4 text-ink-faint" />
    </button>
  );
}

function ServiceList({ services, onChoose }: { services: Service[]; onChoose: (service: Service) => void }) {
  const [query, setQuery] = useState("");
  const { popular, others } = useMemo(() => signInChoices(services), [services]);
  const matching = (list: Service[]) => list.filter((s) => `${s.name} ${s.id}`.toLowerCase().includes(query.trim().toLowerCase()));
  const shown = [...matching(popular), ...matching(others)];
  return (
    <>
      <Input type="search" aria-label="Search services" placeholder="Search services" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
      {shown.length === 0 && <p className="text-[15px] text-ink-soft">No service matches “{query}”.</p>}
      <ul className="scrollbar-quiet max-h-96 divide-y divide-line overflow-y-auto overscroll-contain">
        {shown.map((s) => (
          <li key={s.id}>
            <Row onClick={() => onChoose(s)} note={s.connections.length > 0 ? "Signed in" : undefined}>
              {s.name}
            </Row>
          </li>
        ))}
      </ul>
    </>
  );
}

/** What a sign-in needs before it starts: the key, or the service's questions, or both. */
function MethodForm({
  service,
  method,
  onAttempt,
  onDone,
}: {
  service: Service;
  method: SignInMethod;
  onAttempt: (attempt: Attempt) => void;
  onDone: () => void;
}) {
  const [key, setKey] = useState("");
  const [typed, setTyped] = useState<Answers>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { shown, answers, ready } = fillForm(method.form, typed);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (method.type === "key") {
        await accounts.saveKey(service.id, key.trim(), answers);
        onDone();
      } else {
        const attempt = await accounts.signIn(service.id, method.id, answers);
        onAttempt(attempt);
        void openUrl(attempt.url);
      }
    } catch (e) {
      setError(words(e));
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {shown.map((field) => (
        <FormInput key={field.key} field={field} value={answers?.[field.key]} onChange={(value) => setTyped({ ...typed, [field.key]: value })} />
      ))}
      {method.type === "key" ? (
        <Field label={method.label ?? "API key"} hint={`You can make one on ${service.name}’s website, in your account there.`}>
          <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} autoFocus />
        </Field>
      ) : (
        <p className="text-[15px] leading-relaxed text-ink-soft">{method.label}. The sign-in page opens in your browser.</p>
      )}
      {error && <Problem>{error}</Problem>}
      <Button type="submit" variant="primary" disabled={busy || !ready || (method.type === "key" && !key.trim())}>
        {method.type === "key" ? "Save key" : busy ? "Opening…" : "Sign in"}
      </Button>
    </form>
  );
}

function FormInput({ field, value, onChange }: { field: FormField; value: Answers[string]; onChange: (value: Answers[string]) => void }) {
  const label = field.title ?? field.key;
  if (field.type === "boolean" || field.type === "external") {
    return (
      <div className="space-y-2">
        {field.type === "external" && (
          <Button size="sm" icon={<ExternalLink className="size-4" />} onClick={() => openUrl(field.url)}>
            Open the web page
          </Button>
        )}
        <label className="flex items-start gap-3 text-[15px] text-ink">
          <Checkbox checked={value === true} onChange={onChange} className="mt-[2px]" />
          <span>
            {label}
            {field.description && <span className="block text-sm text-ink-soft">{field.description}</span>}
          </span>
        </label>
      </div>
    );
  }
  if (field.type === "multiselect") {
    const chosen = Array.isArray(value) ? value : [];
    return (
      <fieldset className="space-y-1.5">
        <legend className="mb-1.5 text-sm font-semibold text-ink-soft">{label}</legend>
        {field.options.map((o) => (
          <label key={o.value} className="flex items-center gap-3 text-[15px] text-ink">
            <Checkbox
              checked={chosen.includes(o.value)}
              onChange={(on) => onChange(on ? [...chosen, o.value] : chosen.filter((v) => v !== o.value))}
            />
            {o.label}
          </label>
        ))}
      </fieldset>
    );
  }
  if (field.type === "string" && field.options && !field.custom) {
    return (
      <Field label={label} hint={field.description}>
        <select
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
          className="h-11 w-full rounded bg-field px-3 text-[15px] text-ink ring-1 ring-line focus:ring-2 focus:ring-leaf focus:outline-none"
        >
          <option value="" disabled={field.required}>
            {field.required ? "Choose one" : "None"}
          </option>
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
    );
  }
  const number = field.type !== "string";
  const suggestions = field.type === "string" ? field.options : undefined;
  return (
    <Field label={label} hint={field.description}>
      <Input
        type={number ? "number" : "text"}
        value={value === undefined ? "" : String(value)}
        placeholder={field.type === "string" ? field.placeholder : undefined}
        list={suggestions && `options-${field.key}`}
        onChange={(e) => onChange(number && e.target.value !== "" ? Number(e.target.value) : e.target.value)}
        spellCheck={false}
      />
      {suggestions && (
        <datalist id={`options-${field.key}`}>
          {suggestions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </datalist>
      )}
    </Field>
  );
}

/** While the browser has the sign-in. opencode hears from the service when it's done. */
function Waiting({ service, attempt, onDone }: { service: Service; attempt: Attempt; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The sign-in failed or ran out of time, so it has to be started again. */
  const [over, setOver] = useState(false);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    let timer = 0;
    let stopped = false;
    const poll = async () => {
      try {
        const status = await accounts.signInStatus(service.id, attempt.attemptID);
        if (stopped) return;
        if (status.status === "complete") return doneRef.current();
        if (status.status !== "pending") {
          setOver(true);
          setError(status.status === "failed" ? status.message : "The sign-in ran out of time.");
          return;
        }
      } catch (e) {
        if (stopped) return;
        setOver(true);
        setError(words(e));
        return;
      }
      timer = window.setTimeout(poll, 700);
    };
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [service.id, attempt.attemptID]);

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      await accounts.finishSignIn(service.id, attempt.attemptID, code.trim());
      if (attempt.mode === "code") return doneRef.current();
    } catch (e) {
      setError(words(e));
    }
    setSending(false);
  };

  return (
    <div className="space-y-4">
      {!over && (
        <>
          <p className="flex items-center gap-2.5 text-[15px] text-ink">
            <Spinner /> Waiting for your sign-in in the browser
          </p>
          <p className="text-[15px] leading-relaxed text-ink-soft select-text">{attempt.instructions}</p>
          {attempt.notice && <p className="text-[15px] leading-relaxed text-ink select-text">{attempt.notice}</p>}
          <div className="flex gap-2">
            <Button size="sm" icon={<ExternalLink className="size-4" />} onClick={() => openUrl(attempt.url)}>
              Open the page again
            </Button>
            <Button size="sm" variant="ghost" onClick={() => navigator.clipboard.writeText(attempt.url)}>
              Copy its address
            </Button>
          </div>
          {(attempt.mode === "code" || attempt.paste) && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <Field
                label={attempt.mode === "code" ? "Code from the browser" : "If the browser ends on an error page"}
                hint={attempt.mode === "code" ? undefined : "Copy that page’s address and paste it here."}
              >
                <span className="flex gap-2">
                  <Input value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} autoComplete="off" />
                  <Button type="submit" className="h-11" disabled={!code.trim() || sending}>
                    Continue
                  </Button>
                </span>
              </Field>
            </form>
          )}
        </>
      )}
      {error && <Problem>{error}</Problem>}
      {over && <p className="text-[15px] text-ink-soft">Go back to try again.</p>}
    </div>
  );
}
