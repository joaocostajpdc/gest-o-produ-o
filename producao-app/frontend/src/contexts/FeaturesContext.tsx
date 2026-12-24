import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { api } from "../api/client";
import { FeatureState } from "../types";
import { useAuth } from "./AuthContext";

// ============================================================================
// Lançamento faseado de funcionalidades novas — pedido do utilizador de
// 2026-10-13: "quero primeiro lançar as atualizações apenas para o
// administrador e só depois de ele aprovar lançar para o resto".
//
// Carrega uma vez, depois do login, o estado de cada funcionalidade nova
// (GET /api/features). "available" diz se este utilizador a pode usar (o
// administrador pode sempre; os outros só depois de aprovada); "released" diz
// se já foi aprovada para todos. O backend aplica a mesma regra em cada rota
// (requireFeature), isto serve só para mostrar/esconder no menu.
// ============================================================================

interface FeaturesContextValue {
  features: FeatureState[];
  loading: boolean;
  refresh: () => Promise<void>;
  setReleased: (key: string, released: boolean) => Promise<void>;
  setTesters: (key: string, testerUserIds: string[]) => Promise<void>;
  setAccess: (key: string, access: { released?: boolean; testerUserIds?: string[] }) => Promise<void>;
}

const FeaturesContext = createContext<FeaturesContextValue | undefined>(undefined);

export function FeaturesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [features, setFeatures] = useState<FeatureState[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setFeatures([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    api
      .get<FeatureState[]>("/features")
      .then(setFeatures)
      .catch(() => setFeatures([]))
      .finally(() => setLoading(false));
  }, [user]);

  // Volta a ler os acessos sem recarregar a página: um pedido aprovado ou um
  // acesso temporário que acabou (2026-12-24) nota-se em até um minuto.
  const refresh = useCallback(async () => {
    try {
      const novo = await api.get<FeatureState[]>("/features");
      setFeatures((prev) => (JSON.stringify(prev) === JSON.stringify(novo) ? prev : novo));
    } catch {
      /* fica com o que já tinha */
    }
  }, []);
  useEffect(() => {
    if (!user) return;
    const t = setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", refresh);
    };
  }, [user, refresh]);

  const setAccess = useCallback(async (key: string, access: { released?: boolean; testerUserIds?: string[] }) => {
    const updated = await api.put<FeatureState>(`/features/${key}`, access);
    setFeatures((prev) => prev.map((f) => (f.key === key ? { ...f, ...updated } : f)));
  }, []);
  const setReleased = useCallback((key: string, released: boolean) => setAccess(key, { released }), [setAccess]);
  const setTesters = useCallback((key: string, testerUserIds: string[]) => setAccess(key, { testerUserIds }), [setAccess]);

  return (
    <FeaturesContext.Provider value={{ features, loading, refresh, setReleased, setTesters, setAccess }}>
      {children}
    </FeaturesContext.Provider>
  );
}

export function useFeatures(): FeaturesContextValue {
  const ctx = useContext(FeaturesContext);
  if (!ctx) throw new Error("useFeatures deve ser usado dentro de <FeaturesProvider>.");
  return ctx;
}

export function useFeature(key: string) {
  const { features, loading } = useFeatures();
  const f = features.find((x) => x.key === key);
  return {
    loading,
    available: !!f?.available,
    // Aparece no menu: tem acesso, ou é uma parte que pode pedir (com cadeado).
    visible: !!f?.available || !!f?.part,
    locked: !f?.available && !!f?.part,
    request: f?.request ?? null,
    released: !!f?.released,
    name: f?.name ?? key,
    testerUserIds: f?.testerUserIds ?? [],
  };
}
