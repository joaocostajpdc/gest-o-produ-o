import { Link } from "react-router-dom";
import { describePath } from "./TabStrip";

// ============================================================================
// Caminho da página ("Produção › Ordens de Serviço"), estilo ERP — pedido do
// João de 2026-12-11 ("algo mais profissional"). Os grupos são os mesmos do
// menu lateral. Só mostra; não muda acessos.
// ============================================================================

const SECTIONS: [string, string][] = [
  ["/ordens-servico", "Produção"],
  ["/service-orders/", "Produção"],
  ["/scan", "Produção"],
  ["/planeamento", "Produção"],
  ["/material-lacagem", "Produção"],
  ["/otimizacao-corte", "Produção"],
  ["/reports", "Produção"],
  ["/compras", "Compras"],
  ["/material-a-pedir", "Compras"],
  ["/pedidos-vidros", "Compras"],
  ["/po-em-stock", "Compras"],
  ["/clientes", "Comercial"],
  ["/prospecao", "Comercial"],
  ["/orcamentos", "Comercial"],
  ["/controlo-horas", "Equipa e Frota"],
  ["/km-carrinhas", "Equipa e Frota"],
  ["/objetivos", "Gestão"],
  ["/relatorios", "Gestão"],
  ["/admin", "Gestão"],
  ["/financeiro", "Gestão"],
  ["/documentos", "Gestão"],
  ["/products", "Definições"],
  ["/stages", "Definições"],
  ["/production-lines", "Definições"],
  ["/suppliers", "Definições"],
  ["/users", "Definições"],
  ["/acessos", "Definições"],
  ["/avisos-telegram", "Definições"],
  ["/emails-automaticos", "Definições"],
];

export function Breadcrumb({ path }: { path: string }) {
  const pathname = path.split("?")[0];
  if (pathname === "/" || pathname === "/chat") return null;
  const section = SECTIONS.find(([p]) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : p + "/"))?.[1];
  const { title } = describePath(path);
  return (
    <nav className="breadcrumb" aria-label="Caminho">
      <Link to="/">Início</Link>
      {section && (
        <>
          <span className="breadcrumb-sep">›</span>
          <span>{section}</span>
        </>
      )}
      <span className="breadcrumb-sep">›</span>
      <span className="breadcrumb-current">{title}</span>
    </nav>
  );
}
