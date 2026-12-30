import { createContext, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import type { Abilities } from "@green/domain";
import { api, ApiError, configureApi } from "./api";
import { Logo } from "./logo";
import { forgetLocalData } from "./memory";
import { ThemeButton } from "./theme-button";

interface AppConfig {
  authMode: "local" | "supabase";
  supabaseUrl: string | null;
  supabaseKey: string | null;
  timeZone: string;
}

export interface Me {
  user: { id: number; name: string; email: string; isAdmin: boolean };
  abilities: Abilities;
  stamp: string;
}

/** De quanto em quanto tempo a tela confere se o acesso mudou. */
const RECHECK_MS = 60_000;

/** `entered`: entrou pelo formulário agora (e não apenas recarregou a página). */
const SessionContext = createContext<{ me: Me; entered: boolean; logout: () => void } | null>(null);
export const useSession = () => useContext(SessionContext)!;
/** O que a pessoa pode fazer. Só decide o que aparece; quem recusa é a API. */
export const useAbilities = () => useSession().me.abilities;

const KEY = "green.token";
const EXPIRED = "Sua sessão expirou. Entre novamente para continuar de onde parou.";
const NO_ACCESS = "Acesso não autorizado para este usuário.";
const LINK_FAILED = "O link para definir a senha expirou ou já foi usado. Informe o e-mail e use “Esqueci minha senha” para receber outro.";

/**
 * O Supabase devolve o link vencido ou já usado como erro no endereço (#error_code=… ou ?error_code=…).
 * Lê uma vez e limpa o endereço; a leitura fica guardada porque o React pode chamar o inicializador duas vezes.
 */
let linkFailure: string | undefined;
function linkError(): string {
  if (linkFailure !== undefined) return linkFailure;
  const failed = [window.location.hash.slice(1), window.location.search.slice(1)]
    .map((part) => new URLSearchParams(part))
    .some((params) => params.has("error_code") || params.has("error_description"));
  if (failed) window.history.replaceState(null, "", window.location.pathname);
  return (linkFailure = failed ? LINK_FAILED : "");
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [status, setStatus] = useState<"loading" | "login" | "recovery" | "ready">("loading");
  const [error, setError] = useState("");
  // Aviso do link de senha vencido: separado do erro, que o /me sem sessão (401) limpa na carga inicial.
  const [notice, setNotice] = useState(linkError);
  // Chegou pelo link de redefinir senha: a tela de nova senha não pode ser trocada pelo /me que responde depois.
  const recovering = useRef(false);
  const [entered, setEntered] = useState(false);
  const navigate = useNavigate();

  const supabase = useMemo<SupabaseClient | null>(
    () => (config?.authMode === "supabase" ? createClient(config.supabaseUrl!, config.supabaseKey!) : null),
    [config],
  );

  useEffect(() => {
    api<AppConfig>("/config").then(setConfig, (e) => setError(e.message));
  }, []);

  const reset = () => {
    sessionStorage.removeItem(KEY);
    queryClient.clear();
    forgetLocalData();
    setMe(null);
    setStatus("login");
  };
  // Quem sai por vontade própria não deixa o endereço para a próxima pessoa; quem teve a sessão vencida volta a ele.
  const logout = () => {
    void supabase?.auth.signOut();
    navigate("/", { replace: true });
    reset();
  };

  /** Carrega a pessoa. Devolve a mensagem da falha (vazia se entrou), para o formulário mostrar logo após o "Entrar". */
  const load = async (): Promise<string> => {
    try {
      const next = await api<Me>("/me");
      if (recovering.current) return "";
      setMe(next);
      setError("");
      setNotice("");
      setStatus("ready");
      return "";
    } catch (e) {
      if (recovering.current) return "";
      const message = e instanceof Error ? e.message : "Não foi possível concluir a operação.";
      setError(e instanceof ApiError && e.status !== 401 ? message : "");
      setStatus("login");
      return message;
    }
  };

  /** Cargo, exceção ou equipe mudou: descarta o que foi carregado com o acesso antigo. */
  const current = useRef<Me | null>(null);
  current.current = me;
  const checking = useRef(false);
  const recheck = async () => {
    if (!current.current || checking.current) return;
    checking.current = true;
    try {
      const next = await api<Me>("/me");
      const before = current.current;
      // Outra conta entrou em outra aba: recarrega para não misturar nada das duas.
      if (before && next.user.id !== before.user.id) return window.location.reload();
      if (before && next.stamp !== before.stamp) {
        current.current = next;
        forgetLocalData();
        setMe(next);
        await queryClient.resetQueries();
      }
    } catch {
      /* sessão encerrada é tratada pela própria chamada; sem rede, tenta na próxima */
    } finally {
      checking.current = false;
    }
  };

  useEffect(() => {
    const visible = () => document.visibilityState === "visible" && void recheck();
    const timer = window.setInterval(visible, RECHECK_MS);
    window.addEventListener("focus", visible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", visible);
    };
    // recheck só usa referências e setters estáveis.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!config) return;
    configureApi({
      token: async () => (supabase ? ((await supabase.auth.getSession()).data.session?.access_token ?? null) : sessionStorage.getItem(KEY)),
      onUnauthorized: (message) => {
        const signedIn = !!current.current || !!sessionStorage.getItem(KEY);
        void supabase?.auth.signOut();
        setError(message || (signedIn ? EXPIRED : ""));
        reset();
      },
      onForbidden: () => void recheck(),
    });
    const subscription = supabase?.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        recovering.current = true;
        setStatus("recovery");
      }
    });
    void load();
    return () => subscription?.data.subscription.unsubscribe();
    // load e reset só usam setters estáveis; reconfigura apenas quando a configuração muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, supabase]);

  if (status === "ready" && me) return <SessionContext.Provider value={{ me, entered, logout }}>{children}</SessionContext.Provider>;
  if (status === "loading") {
    return (
      <div className="green-login" role="status">
        {!error ? "Carregando…" : <div className="text-center"><p>{error}</p><button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Tentar novamente</button></div>}
      </div>
    );
  }
  if (status === "recovery") {
    return (
      <NewPassword
        supabase={supabase!}
        onDone={async () => {
          recovering.current = false;
          await load();
        }}
      />
    );
  }

  return (
    <Login
      supabase={supabase}
      initialError={error || notice}
      onSubmit={async (email, password) => {
        if (supabase) {
          const { error: failure } = await supabase.auth.signInWithPassword({ email, password });
          if (failure) throw new Error("E-mail ou senha inválidos.");
        } else {
          const { token } = await api<{ token: string }>("/auth/local-login", { body: { email, password } });
          sessionStorage.setItem(KEY, token);
        }
        // A senha passou, mas o CRM pode recusar (sem perfil, conta inativa) ou estar sem banco: a mensagem vai ao formulário.
        const failure = await load();
        if (failure) throw new Error(failure);
        setEntered(true);
      }}
    />
  );
}

function Login({ onSubmit, supabase, initialError }: { onSubmit: (email: string, password: string) => Promise<void>; supabase: SupabaseClient | null; initialError: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; kind: "danger" | "success" } | null>(initialError ? { text: initialError, kind: "danger" } : null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await onSubmit(email, password);
    } catch (e) {
      setMessage({ text: (e as Error).message, kind: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const forgot = async () => {
    if (!email) return setMessage({ text: "Informe o e-mail.", kind: "danger" });
    await supabase!.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
    setMessage({ text: "Se o e-mail existir, você receberá o link para definir a senha.", kind: "success" });
  };

  return (
    <main className="green-login">
      <div className="green-login-theme"><ThemeButton /></div>
      <form className="green-login-card" onSubmit={submit}>
        <h1 className="green-login-brand"><Logo />green<span> CRM</span></h1>
        <p className="text-off">Entre para ver a sua carteira.</p>
        {message && <div className={`alert alert-${message.kind}`} role="alert">{message.text}</div>}
        {message?.text === NO_ACCESS && <p className="small">A conta pode estar desativada ou sem perfil no Green CRM. Fale com um administrador.</p>}
        <label className="mb-3">E-mail
          <input className="form-control" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="mb-3">Senha
          <input className="form-control" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button className="btn btn-primary" disabled={busy}>Entrar</button>
        {supabase
          ? <button type="button" className="btn btn-link mt-2" onClick={forgot}>Esqueci minha senha</button>
          : <p className="small text-off mt-3 mb-0">Esqueceu a senha? Peça a um administrador para redefinir.</p>}
      </form>
    </main>
  );
}

function NewPassword({ supabase, onDone }: { supabase: SupabaseClient; onDone: () => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  return (
    <main className="green-login">
      <form
        className="green-login-card"
        onSubmit={async (event) => {
          event.preventDefault();
          const { error: failure } = await supabase.auth.updateUser({ password });
          if (failure) setError("Não foi possível salvar a senha. Use pelo menos 8 caracteres.");
          else await onDone();
        }}
      >
        <h1 className="h4 mb-3">Definir nova senha</h1>
        {error && <div className="alert alert-danger">{error}</div>}
        <label className="mb-3">Nova senha
          <input className="form-control" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button className="btn btn-primary">Salvar</button>
      </form>
    </main>
  );
}
