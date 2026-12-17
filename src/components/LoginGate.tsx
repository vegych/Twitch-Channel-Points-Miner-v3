import { useEffect, useState } from "react";

type GateState = "loading" | "login" | "telegram" | "ok";

/**
 * Экран входа. Панель может быть закрыта паролем (PANEL_PASSWORD)
 * или авторизацией через Telegram.
 */
export function LoginGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<GateState>("loading");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [telegramPanel, setTelegramPanel] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/auth/status");
        const data = await res.json();

        if (data.authenticated) {
          setState("ok");
        } else if (!data.passwordRequired) {
          setTelegramPanel(Boolean(data.miniAppEnabled));
          setHint(
            data.telegramError ||
              (data.miniAppEnabled
                ? "Откройте бота и нажмите «Панель» — вход произойдёт автоматически."
                : data.local === false
                  ? "Панель открыта не с этого устройства. Используйте exe/APK или локальный браузер."
                  : ""),
          );
          setState("telegram");
        } else {
          setState("login");
        }
      } catch {
        // Сервер недоступен — не блокируем интерфейс целиком.
        setState("ok");
      }
    })();
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();

      if (data.success) setState("ok");
      else setError(data.error || "Неверный пароль");
    } catch {
      setError("Сервер недоступен");
    } finally {
      setBusy(false);
    }
  };

  if (state === "loading") {
    return (
      <div className="min-h-screen bg-[#090d16] text-slate-400 flex items-center justify-center font-mono text-sm">
        подключение…
      </div>
    );
  }

  if (state === "ok") return <>{children}</>;

  if (state === "telegram") {
    return (
      <div className="min-h-screen bg-[#090d16] text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-3 text-center">
          <h1 className="text-lg font-bold text-white">
            {telegramPanel ? "Панель доступна в Telegram" : "Панель недоступна"}
          </h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            {telegramPanel
              ? "Откройте бота и нажмите «Панель». Прямой доступ по адресу закрыт — это защита OAuth-токена."
              : "Откройте exe/APK или локальную панель на этом устройстве."}
          </p>
          {hint && (
            <p className="text-[11px] text-amber-400/90 leading-relaxed border-t border-slate-800 pt-3">
              {hint}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex items-center justify-center p-6">
      <form
        onSubmit={submit}
        className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl"
      >
        <div className="space-y-1">
          <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-purple-300">Twitch Channel Points Miner v3</p>
          <h1 className="text-lg font-bold text-white">TCPM v3</h1>
          <p className="text-xs text-slate-400">Пароль панели (PANEL_PASSWORD)</p>
        </div>

        <input
          type="password"
          autoFocus
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:border-purple-500 focus:outline-none"
        />

        {error && <p className="text-xs text-rose-400">{error}</p>}

        <button
          type="submit"
          disabled={busy || !password}
          className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-bold text-sm transition"
        >
          {busy ? "Проверка…" : "Войти"}
        </button>
      </form>
    </div>
  );
}
