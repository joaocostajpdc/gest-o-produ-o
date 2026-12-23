import { useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useFeature } from "../contexts/FeaturesContext";

// ============================================================================
// Orçamentos de chapas quinadas e painéis (pedido do utilizador de
// 2026-10-20) — substitui a folha Excel de orçamentação. O programa de
// orçamentos (public/orcamentos-app) é mostrado aqui dentro e usa a sessão
// e a base de dados da Gestão de Produção (API /api/orcamentos).
// Acesso restrito: só João Costa e David Costa (ver featureReleases.ts).
// ============================================================================

export function OrcamentosPage() {
  const feature = useFeature("orcamentos");
  const { search } = useLocation();
  // ?abrir=<id> abre um orçamento; ?novo=<tipo>&id=<id>&prospeto=<id> cria um a
  // partir da Prospeção (o id já vem definido: recarregar não duplica).
  const [initialSearch] = useState(search);

  if (feature.loading) return <div className="muted">A carregar...</div>;
  if (!feature.available) return <Navigate to="/" replace />;

  return (
    <iframe
      title="Orçamentos"
      src={`/orcamentos-app/index.html${initialSearch}`}
      style={{
        display: "block",
        width: "100%",
        height: "calc(100dvh - 40px)",
        minHeight: 600,
        border: "1px solid #e2e8f0",
        borderRadius: 8,
        background: "#fff",
      }}
    />
  );
}
