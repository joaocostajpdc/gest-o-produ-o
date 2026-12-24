import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { api } from "../api/client";
import { nomeParte } from "../accessParts";
import { useAuth } from "../contexts/AuthContext";
import { useFeature, useFeatures } from "../contexts/FeaturesContext";

// ============================================================================
// Pedidos de acesso (pedido do João de 2026-12-24): quem não tem uma parte
// vê-a na mesma, com "Acesso negado" e um botão para pedir; o administrador
// recebe um aviso em qualquer página e dá por um tempo, para sempre ou recusa.
// ============================================================================

const POLL_MS = 60_000;

interface Pedido {
  id: string;
  featureKey: string;
  createdAt: string;
  user: { id: string; name: string };
}
interface Temporario {
  userId: string;
  featureKey: string;
  expiresAt: string;
}
interface Ctx {
  pending: Pedido[];
  temporary: Temporario[];
  reload: () => Promise<void>;
}

const AccessRequestsContext = createContext<Ctx>({ pending: [], temporary: [], reload: async () => undefined });
export const useAccessRequests = () => useContext(AccessRequestsContext);

/** Data curta em português; com horas se não acabar no fim do dia. */
export function ate(iso: string) {
  const d = new Date(iso);
  const dia = d.toLocaleDateString("pt-PT", { day: "2-digit", month: "2-digit", year: "numeric" });
  return d.getHours() === 23 && d.getMinutes() === 59 ? dia : `${dia} ${d.toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })}`;
}

export function AccessRequestsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const admin = user?.role === "ADMINISTRADOR";
  const [data, setData] = useState<{ pending: Pedido[]; temporary: Temporario[] }>({ pending: [], temporary: [] });
  const reload = useCallback(async () => {
    if (!admin) return;
    await api.get<typeof data>("/access-requests").then(setData).catch(() => undefined);
  }, [admin]);
  useEffect(() => {
    if (!admin) return;
    reload();
    const t = setInterval(reload, POLL_MS);
    window.addEventListener("focus", reload);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", reload);
    };
  }, [admin, reload]);
  return <AccessRequestsContext.Provider value={{ ...data, reload }}>{children}</AccessRequestsContext.Provider>;
}

/** Escolher até quando: devolve a data (ISO) ou null = para sempre. */
export function DuracaoAcesso({ onEscolher, disabled }: { onEscolher: (until: string | null) => void; disabled?: boolean }) {
  const [data, setData] = useState("");
  const fimDoDia = (d: Date) => {
    d.setHours(23, 59, 59, 0);
    return d.toISOString();
  };
  const daqui = (dias: number) => {
    const d = new Date();
    d.setDate(d.getDate() + dias);
    return fimDoDia(d);
  };
  const hoje = new Date();
  const min = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
  return (
    <div className="ar-duracao">
      <button type="button" className="btn" disabled={disabled} onClick={() => onEscolher(null)}>Para sempre</button>
      <button type="button" className="btn secondary" disabled={disabled} onClick={() => onEscolher(daqui(0))}>Só hoje</button>
      <button type="button" className="btn secondary" disabled={disabled} onClick={() => onEscolher(daqui(7))}>1 semana</button>
      <button type="button" className="btn secondary" disabled={disabled} onClick={() => onEscolher(daqui(30))}>30 dias</button>
      <span className="ar-data">
        <input type="date" aria-label="Dar acesso até" min={min} value={data} onChange={(e) => setData(e.target.value)} />
        <button type="button" className="btn secondary" disabled={disabled || !data || data < min} onClick={() => onEscolher(fimDoDia(new Date(`${data}T12:00:00`)))}>
          Até esta data
        </button>
      </span>
    </div>
  );
}

/** Pedidos por decidir, com os botões para dar ou recusar. */
export function PedidosLista() {
  const { pending, reload } = useAccessRequests();
  const { refresh } = useFeatures();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function decidir(p: Pedido, body: { aceitar: boolean; until?: string | null }) {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/access-requests/${p.id}/decidir`, body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível guardar.");
    }
    await Promise.all([reload(), refresh()]);
    setBusy(false);
  }
  return (
    <>
      {error && <p className="error-text">{error}</p>}
      {pending.map((p) => (
        <div key={p.id} className="ar-pedido">
          <div>
            <strong>{p.user.name}</strong> pede acesso a <strong>{nomeParte(p.featureKey)}</strong>
            <span className="muted"> · {new Date(p.createdAt).toLocaleString("pt-PT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
          </div>
          <DuracaoAcesso disabled={busy} onEscolher={(until) => decidir(p, { aceitar: true, until })} />
          <button type="button" className="ac-link ar-recusar" disabled={busy} onClick={() => decidir(p, { aceitar: false })}>
            Recusar
          </button>
        </div>
      ))}
    </>
  );
}

/** Aviso ao administrador, no canto de qualquer página. */
export function PedidosAviso() {
  const { pending } = useAccessRequests();
  const { pathname } = useLocation();
  const [vistos, setVistos] = useState<string[]>([]);
  const novos = pending.filter((p) => !vistos.includes(p.id));
  // No ecrã Acessos a lista já está no topo da página.
  if (!novos.length || pathname === "/acessos" || window.self !== window.top) return null;
  return (
    <aside className="ar-aviso" role="status">
      <div className="ar-aviso-topo">
        <strong>{novos.length === 1 ? "Pedido de acesso" : `${novos.length} pedidos de acesso`}</strong>
        <button type="button" className="ftb-close" aria-label="Decidir depois" title="Decidir depois (fica em Acessos)" onClick={() => setVistos(pending.map((p) => p.id))}>
          ✕
        </button>
      </div>
      <PedidosLista />
    </aside>
  );
}

export function IconCadeado() {
  return (
    <svg className="ar-cadeado" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Sem acesso">
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

/** Ecrã de uma parte a que a pessoa não tem acesso. */
export function AcessoNegado({ k }: { k: string }) {
  const f = useFeature(k);
  const { refresh } = useFeatures();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function pedir() {
    setBusy(true);
    setError(null);
    try {
      await api.post("/access-requests", { key: k });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível enviar o pedido.");
    }
    await refresh();
    setBusy(false);
  }
  return (
    <div className="card ar-negado">
      <IconCadeado />
      <h3>Acesso negado</h3>
      <p>Não tens acesso a “{nomeParte(k)}”.</p>
      {f.request === "PENDENTE" ? (
        <p className="ar-enviado">Pedido enviado. A página abre sozinha quando o administrador aprovar.</p>
      ) : (
        <>
          {f.request === "RECUSADO" && <p className="muted">O último pedido foi recusado.</p>}
          <button type="button" className="btn" disabled={busy} onClick={pedir}>
            {busy ? "A enviar…" : "Pedir acesso"}
          </button>
        </>
      )}
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}
