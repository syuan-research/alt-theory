import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelProviderAuth,
  getProviderAuthFlow,
  respondToProviderAuth,
  startProviderAuth,
} from "@/api/config";
import type {
  ProviderAuthFlow,
  ProviderAuthId,
  ProviderAuthMethod,
} from "@/api/types";
import { Button } from "@/components/ui/Button";
import { copyText } from "@/lib/clipboard";
import { openExternal } from "@/lib/native";
import { t } from "@/i18n";

export const OAUTH_PROVIDER_ICONS: Record<string, string> = {
  openrouter: "ph-compass",
  xai: "ph-lightning",
  "openai-codex": "ph-code",
  "github-copilot": "ph-github-logo",
  "kimi-coding": "ph-moon",
};

export function oauthProviderLabel(id: ProviderAuthId | string, fallback?: string): string {
  switch (id) {
    case "openrouter":
      return t("OpenRouter");
    case "xai":
      return t("Grok");
    case "openai-codex":
      return t("ChatGPT (Codex)");
    case "github-copilot":
      return t("GitHub Copilot");
    case "kimi-coding":
      return t("Kimi For Coding");
    default:
      return fallback ?? id;
  }
}

function plainAuthText(text: string): string {
  switch (text) {
    case "GitHub Enterprise URL/domain (blank for github.com)":
      return t("Company GitHub server address — leave blank for a normal GitHub account");
    case "Enabling models...":
      return t("Turning on the models included with your subscription…");
    case "Complete login in your browser, or paste the authorization code / redirect URL here:":
      return t("Complete sign-in in your browser, or paste the authorization code or redirect URL below.");
    default:
      return text;
  }
}

async function openSignInUrl(url: string): Promise<void> {
  if (await openExternal(url)) return;
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Single-hop OAuth sign-in flow shared between the configured OAuth provider
 * editor (inline re-login) and the Add provider list. Starts immediately in
 * browser mode when available, with a quiet switch to device code below.
 */
export function OAuthFlowPanel({
  providerId,
  providerName,
  onConnected,
  onCancel,
}: {
  providerId: ProviderAuthId;
  providerName?: string;
  onConnected: (provider: ProviderAuthId) => void | Promise<void>;
  onCancel: () => void;
}) {
  const displayName = oauthProviderLabel(providerId, providerName);
  const [auth, setAuth] = useState<ProviderAuthFlow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [linkCopied, setLinkCopied] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const activeFlowId = useRef<string | null>(null);
  const connectedNotified = useRef(false);
  const runToken = useRef(0);
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;

  const launch = useCallback(async (method: ProviderAuthMethod = "browser") => {
    const token = ++runToken.current;
    const previousId = activeFlowId.current;
    activeFlowId.current = null;
    if (previousId) {
      void cancelProviderAuth(previousId).catch(() => {});
    }
    connectedNotified.current = false;
    setAuth(null);
    setError(null);
    setInput("");
    setLinkCopied(false);
    setCodeCopied(false);
    try {
      const started = await startProviderAuth(providerId, method);
      if (token !== runToken.current) {
        void cancelProviderAuth(started.flowId).catch(() => {});
        return;
      }
      activeFlowId.current = started.flowId;
      setAuth(started);
    } catch (err) {
      if (token !== runToken.current) return;
      setError(err instanceof Error ? err.message : t("Authentication failed"));
    }
  }, [providerId]);

  useEffect(() => {
    void launch("browser");
    return () => {
      runToken.current += 1;
      const id = activeFlowId.current;
      activeFlowId.current = null;
      if (id) void cancelProviderAuth(id).catch(() => {});
    };
  }, [launch]);

  useEffect(() => {
    if (!auth || auth.status !== "running") return;
    let stopped = false;
    let timer = 0;
    const poll = async () => {
      try {
        const next = await getProviderAuthFlow(auth.flowId);
        if (stopped) return;
        setAuth(next);
        if (next.status === "error") {
          setError(next.error ?? t("Authentication failed"));
          activeFlowId.current = null;
          return;
        }
        if (next.status === "connected") {
          activeFlowId.current = null;
          if (!connectedNotified.current) {
            connectedNotified.current = true;
            await onConnectedRef.current(providerId);
          }
          return;
        }
        if (next.status === "running") {
          timer = window.setTimeout(poll, 450);
        }
      } catch (err) {
        if (!stopped) {
          setError(err instanceof Error ? err.message : t("Authentication failed"));
        }
      }
    };
    timer = window.setTimeout(poll, 200);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [auth?.flowId, auth?.status, providerId]);

  const authLinkEvent = [...(auth?.events ?? [])].reverse().find(
    (event) => event.type === "auth_url" || event.type === "device_code",
  );
  const authUrl =
    authLinkEvent?.type === "auth_url"
      ? authLinkEvent.url
      : authLinkEvent?.type === "device_code"
        ? authLinkEvent.verificationUri
        : null;
  const deviceEvent = [...(auth?.events ?? [])].reverse().find(
    (event) => event.type === "device_code",
  );
  const latestEvent = auth?.events.at(-1);

  useEffect(() => {
    if (!authUrl) return;
    let stopped = false;
    setLinkCopied(false);
    void copyText(authUrl).then((copied) => {
      if (!stopped) setLinkCopied(copied);
    });
    return () => {
      stopped = true;
    };
  }, [authUrl]);

  useEffect(() => {
    setCodeCopied(false);
  }, [deviceEvent?.type === "device_code" ? deviceEvent.userCode : null]);

  const respond = async (value: string) => {
    if (!auth?.prompt) return;
    try {
      setError(null);
      const next = await respondToProviderAuth(auth.flowId, auth.prompt.id, value);
      setInput("");
      setAuth(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Authentication failed"));
    }
  };

  const handleCancel = () => {
    const id = activeFlowId.current;
    activeFlowId.current = null;
    if (id) void cancelProviderAuth(id).catch(() => {});
    onCancel();
  };

  const authTrail = [...(auth?.events ?? [])]
    .map((event) =>
      event.type === "info"
        ? event.message
        : event.type === "progress"
          ? event.message
          : event.type === "auth_url"
            ? event.instructions
            : null,
    )
    .filter((line): line is string => Boolean(line))
    .map(plainAuthText)
    .filter((line, index, all) => line !== all[index - 1]);

  const done = auth?.status === "connected";

  return (
    <div className="auth-flow">
      <div className="auth-flow-head">
        <span>
          {t("Sign in to ")} <strong>{displayName}</strong>
        </span>
        <button type="button" className="link-btn" onClick={handleCancel}>
          {done ? t("Close") : t("Cancel")}
        </button>
      </div>

      {done ? (
        <p className="auth-step auth-done">
          <i className="ph ph-check" aria-hidden="true" /> {t("Connected to ")}
          {displayName}
        </p>
      ) : (
        <>
          {!auth?.prompt ? (
            <p className="auth-step">
              {latestEvent?.type === "progress"
                ? plainAuthText(latestEvent.message)
                : latestEvent?.type === "auth_url"
                  ? plainAuthText(latestEvent.instructions || "") ||
                    t("Finish signing in in your browser.")
                  : latestEvent?.type === "device_code"
                    ? t("Enter this code in the provider page:")
                    : t("Preparing the secure sign-in flow…")}
            </p>
          ) : null}

          {deviceEvent?.type === "device_code" ? (
            <div className="auth-linkrow">
              <button
                type="button"
                className="auth-code-copy"
                data-tip={codeCopied ? t("Copied") : t("Click to copy")}
                onClick={() =>
                  void copyText(deviceEvent.userCode).then((ok) => {
                    if (ok) setCodeCopied(true);
                  })
                }
              >
                <code>{deviceEvent.userCode}</code>
                <span className="auth-copy-badge" role="status">
                  <i className={`ph ${codeCopied ? "ph-check" : "ph-copy"}`} aria-hidden="true" />
                  {codeCopied ? t("Copied") : t("Copy")}
                </span>
              </button>
            </div>
          ) : null}

          {authUrl ? (
            <div className="auth-link-actions">
              <p className="fine" role="status">
                {linkCopied
                  ? t("Sign-in link copied. Click the link to copy again, or open it in your browser.")
                  : t("Click the sign-in link to copy, or open it in your browser.")}
              </p>
              <div className="auth-url-row">
                <button
                  type="button"
                  className="auth-url-copy"
                  aria-label={t("Sign-in link")}
                  data-tip={linkCopied ? t("Copied") : t("Click to copy")}
                  onClick={() =>
                    void copyText(authUrl).then((ok) => {
                      if (ok) setLinkCopied(true);
                    })
                  }
                >
                  <span className="auth-url-text">{authUrl}</span>
                  <span className={`auth-copy-badge${linkCopied ? " copied" : ""}`}>
                    <i className={`ph ${linkCopied ? "ph-check" : "ph-copy"}`} aria-hidden="true" />
                    {linkCopied ? t("Copied") : null}
                  </span>
                </button>
                <Button variant="secondary" onClick={() => void openSignInUrl(authUrl)}>
                  {t("Open in browser")}
                </Button>
              </div>
            </div>
          ) : null}

          {authTrail.length > 1 ? (
            <div className="auth-trail">
              {authTrail.map((line, index) => (
                <p className="fine" key={index}>
                  {line}
                </p>
              ))}
            </div>
          ) : null}

          {auth?.prompt ? (
            <p className="auth-step">{plainAuthText(auth.prompt.message)}</p>
          ) : null}
          {auth?.prompt?.type === "select" ? (
            <div className="auth-linkrow">
              {auth.prompt.options?.map((option) => (
                <button
                  type="button"
                  key={option.id}
                  className="add-btn"
                  onClick={() => void respond(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          ) : auth?.prompt ? (
            <form
              className="auth-response"
              onSubmit={(event) => {
                event.preventDefault();
                void respond(input);
              }}
            >
              <input
                value={input}
                type={auth.prompt.type === "secret" ? "password" : "text"}
                placeholder={auth.prompt.placeholder}
                aria-label={plainAuthText(auth.prompt.message)}
                onChange={(event) => setInput(event.target.value)}
              />
              <Button
                type="submit"
                variant="primary"
                disabled={!(auth.prompt.type === "text" && /\bblank\b/i.test(auth.prompt.message)) && !input}
              >
                {t("Continue")}
              </Button>
            </form>
          ) : null}

          {auth?.status === "running" && auth.alternateMethod ? (
            <div className="auth-alt-row">
              <button
                type="button"
                className="link-btn"
                onClick={() => void launch(auth.alternateMethod)}
              >
                {auth.alternateMethod === "device"
                  ? t("Or use device code")
                  : t("Use browser login instead")}
              </button>
            </div>
          ) : null}

          {error ? (
            <div className="auth-error-row">
              <p className="fine text-danger" role="alert">{error}</p>
              <button type="button" className="link-btn" onClick={() => void launch(auth?.method ?? "browser")}>
                {t("Try again")}
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
