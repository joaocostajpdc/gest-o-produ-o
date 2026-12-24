// Partes da Central que se dão pessoa a pessoa, com os nomes e a ordem do menu.
// Uma parte nova entra aqui e em ACCESS_PARTS (backend/config/featureReleases.ts).
export type Grupo = { title: string; rows: [key: string, label: string][] };

export const PARTES: Grupo[] = [
  {
    title: "Produção",
    rows: [
      ["ordensServico", "Ordens de Serviço"],
      ["lerCodigo", "Ler Código"],
      ["planeamento", "Planeamento Semanal"],
      ["materialLacagem", "Material em Lacagem"],
      ["cutPlans", "Otimização de Corte"],
      ["listagens", "Listagens Imprimíveis"],
    ],
  },
  {
    title: "Compras",
    rows: [
      ["compras", "Resumo de Compras"],
      ["materialPedir", "Material a Pedir"],
      ["glassOrders", "Pedidos de Vidros"],
      ["powderStock", "Pó em Stock"],
    ],
  },
  {
    title: "Comercial",
    rows: [
      ["clientesListagem", "Clientes: Listagem e ficha"],
      ["clientesAnalytics", "Clientes: Analytics"],
      ["clientesOportunidades", "Clientes: Oportunidades"],
      ["prospecao", "Prospeção"],
      ["orcamentos", "Orçamentos"],
    ],
  },
  { title: "Equipa e Frota", rows: [["horas", "Controlo de Horas"], ["kmViaturas", "Km das Carrinhas"]] },
  {
    title: "Gestão",
    rows: [
      ["objetivos", "Objetivos"],
      ["relatorios", "Relatório de Produção"],
      ["financeiro", "Cheques passados"],
      ["financeiroAgenda", "Cheques: Calendário e pagamentos"],
      ["documentos", "Catálogos e Tabelas"],
    ],
  },
  { title: "Comunicação", rows: [["chat", "Chat"]] },
];

const NOMES = new Map(PARTES.flatMap((g) => g.rows));
export const nomeParte = (key: string) => NOMES.get(key) ?? key;
