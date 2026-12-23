import { ReactNode } from "react";
import { Route } from "react-router-dom";
import { useFeature } from "./contexts/FeaturesContext";
import { ServiceOrdersListPage } from "./pages/ServiceOrdersListPage";
import { ServiceOrderDetailPage } from "./pages/ServiceOrderDetailPage";
import { ProductsPage } from "./pages/ProductsPage";
import { StagesPage } from "./pages/StagesPage";
import { ProductionLinesPage } from "./pages/ProductionLinesPage";
import { SuppliersPage } from "./pages/SuppliersPage";
import { UsersPage } from "./pages/UsersPage";
import { AcessosPage } from "./pages/AcessosPage";
import { PrintableListPage } from "./pages/PrintableListPage";
import { MaterialLacagemPage } from "./pages/MaterialLacagemPage";
import { MaterialRequestsPage } from "./pages/MaterialRequestsPage";
import { ScanPage } from "./pages/ScanPage";
import { PowderStockPage } from "./pages/PowderStockPage";
import { GlassOrdersPage } from "./pages/GlassOrdersPage";
import { OrcamentosPage } from "./pages/OrcamentosPage";
import { ComprasPage } from "./pages/ComprasPage";
import { EmailsPage } from "./pages/EmailsPage";
import { CutPlanNewPage, CutPlanPage, CutPlansPage } from "./pages/CutPlansPage";
import { TelegramPage } from "./pages/TelegramPage";
import { HomePage } from "./pages/HomePage";
import { HorasPage } from "./pages/HorasPage";
import { KmPage } from "./pages/KmPage";
import { FinanceiroPage } from "./pages/FinanceiroPage";
import { RelatoriosPage } from "./pages/RelatoriosPage";
import { ChatPage } from "./pages/ChatPage";
import { PlaneamentoPage } from "./pages/PlaneamentoPage";
import { ObjetivosPage } from "./pages/ObjetivosPage";
import { DocumentosPage } from "./pages/DocumentosPage";
import { ClientesPage } from "./pages/ClientesPage";
import { ProspecaoPage } from "./pages/ProspecaoPage";
import { AdminDashboardPage } from "./pages/AdminDashboardPage";

// ============================================================================
// Páginas da área protegida, num só sítio: usadas pelo App (rota normal) e
// pelas abas da Central (cada aba desenha estas mesmas rotas com o seu
// próprio endereço — ver Layout / TabsContext, pedido de 2026-10-25).
// ============================================================================

// "/" mostra o novo ecrã inicial a quem já o tem (em teste: só o
// administrador); os restantes continuam a ver as Ordens de Serviço.
export function RootPage() {
  const inicio = useFeature("inicio");
  if (inicio.loading) return null;
  return inicio.available ? <HomePage /> : <Parte k="ordensServico"><ServiceOrdersListPage /></Parte>;
}

// Página que o administrador dá pessoa a pessoa em Acessos (2026-12-23).
function Parte({ k, children }: { k: string; children: ReactNode }) {
  const f = useFeature(k);
  if (f.loading) return null;
  if (f.available) return <>{children}</>;
  return (
    <div className="card">
      <p className="muted" style={{ margin: 0 }}>Não tens acesso a esta área. Escolhe outra no menu ou pede acesso ao administrador.</p>
    </div>
  );
}

export const protectedRoutes = (
  <>
    <Route path="/" element={<RootPage />} />
    <Route path="/ordens-servico" element={<Parte k="ordensServico"><ServiceOrdersListPage /></Parte>} />
    <Route path="/scan" element={<Parte k="lerCodigo"><ScanPage /></Parte>} />
    <Route path="/service-orders/:id" element={<ServiceOrderDetailPage />} />
    <Route path="/material-lacagem" element={<Parte k="materialLacagem"><MaterialLacagemPage /></Parte>} />
    <Route path="/planeamento" element={<PlaneamentoPage />} />
    <Route path="/objetivos" element={<ObjetivosPage />} />
    <Route path="/material-a-pedir" element={<Parte k="materialPedir"><MaterialRequestsPage /></Parte>} />
    <Route path="/po-em-stock" element={<PowderStockPage />} />
    <Route path="/pedidos-vidros" element={<GlassOrdersPage />} />
    <Route path="/otimizacao-corte" element={<CutPlansPage />} />
    <Route path="/otimizacao-corte/novo" element={<CutPlanNewPage />} />
    <Route path="/otimizacao-corte/:id" element={<CutPlanPage />} />
    <Route path="/orcamentos" element={<OrcamentosPage />} />
    <Route path="/clientes" element={<ClientesPage />} />
    <Route path="/prospecao" element={<ProspecaoPage />} />
    <Route path="/compras" element={<ComprasPage />} />
    <Route path="/controlo-horas" element={<HorasPage />} />
    <Route path="/km-carrinhas" element={<KmPage />} />
    <Route path="/chat" element={<ChatPage />} />
    <Route path="/financeiro" element={<FinanceiroPage />} />
    <Route path="/relatorios" element={<RelatoriosPage />} />
    <Route path="/documentos" element={<DocumentosPage />} />
    <Route path="/reports" element={<Parte k="listagens"><PrintableListPage /></Parte>} />
    <Route path="/products" element={<ProductsPage />} />
    <Route path="/stages" element={<StagesPage />} />
    <Route path="/production-lines" element={<ProductionLinesPage />} />
    <Route path="/suppliers" element={<SuppliersPage />} />
    <Route path="/users" element={<UsersPage />} />
    <Route path="/acessos" element={<AcessosPage />} />
    <Route path="/avisos-telegram" element={<TelegramPage />} />
    <Route path="/emails-automaticos" element={<EmailsPage />} />
    <Route path="/admin" element={<AdminDashboardPage />} />
  </>
);
