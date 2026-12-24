import { ReactNode } from "react";
import { Route } from "react-router-dom";
import { useFeature } from "./contexts/FeaturesContext";
import { AcessoNegado } from "./components/AccessRequests";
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
  return <AcessoNegado k={k} />;
}

export const protectedRoutes = (
  <>
    <Route path="/" element={<RootPage />} />
    <Route path="/ordens-servico" element={<Parte k="ordensServico"><ServiceOrdersListPage /></Parte>} />
    <Route path="/scan" element={<Parte k="lerCodigo"><ScanPage /></Parte>} />
    <Route path="/service-orders/:id" element={<ServiceOrderDetailPage />} />
    <Route path="/material-lacagem" element={<Parte k="materialLacagem"><MaterialLacagemPage /></Parte>} />
    <Route path="/planeamento" element={<Parte k="planeamento"><PlaneamentoPage /></Parte>} />
    <Route path="/objetivos" element={<Parte k="objetivos"><ObjetivosPage /></Parte>} />
    <Route path="/material-a-pedir" element={<Parte k="materialPedir"><MaterialRequestsPage /></Parte>} />
    <Route path="/po-em-stock" element={<Parte k="powderStock"><PowderStockPage /></Parte>} />
    <Route path="/pedidos-vidros" element={<Parte k="glassOrders"><GlassOrdersPage /></Parte>} />
    <Route path="/otimizacao-corte" element={<Parte k="cutPlans"><CutPlansPage /></Parte>} />
    <Route path="/otimizacao-corte/novo" element={<Parte k="cutPlans"><CutPlanNewPage /></Parte>} />
    <Route path="/otimizacao-corte/:id" element={<Parte k="cutPlans"><CutPlanPage /></Parte>} />
    <Route path="/orcamentos" element={<Parte k="orcamentos"><OrcamentosPage /></Parte>} />
    <Route path="/clientes" element={<ClientesPage />} />
    <Route path="/prospecao" element={<Parte k="prospecao"><ProspecaoPage /></Parte>} />
    <Route path="/compras" element={<Parte k="compras"><ComprasPage /></Parte>} />
    <Route path="/controlo-horas" element={<Parte k="horas"><HorasPage /></Parte>} />
    <Route path="/km-carrinhas" element={<Parte k="kmViaturas"><KmPage /></Parte>} />
    <Route path="/chat" element={<Parte k="chat"><ChatPage /></Parte>} />
    <Route path="/financeiro" element={<Parte k="financeiro"><FinanceiroPage /></Parte>} />
    <Route path="/relatorios" element={<Parte k="relatorios"><RelatoriosPage /></Parte>} />
    <Route path="/documentos" element={<Parte k="documentos"><DocumentosPage /></Parte>} />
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
