import { NextFunction, Request, Response } from "express";
import type { FeatureRelease } from "@prisma/client";
import { prisma } from "./prisma";

// ============================================================================
// Lançamento faseado de funcionalidades novas — pedido do utilizador de
// 2026-10-13: "quero primeiro lançar as atualizações apenas para o
// administrador e só depois de ele aprovar lançar para o resto".
//
// Cada funcionalidade nova fica registada em FEATURES com uma chave. Enquanto
// não for aprovada (linha em feature_releases com released = true), só os
// utilizadores ADMINISTRADOR a veem no menu e conseguem usar a sua API; os
// restantes perfis recebem 404, como se ela ainda não existisse. O
// administrador aprova-a dentro da aplicação (página da própria
// funcionalidade), o que a liberta para todos de imediato, sem novo deploy.
//
// Para uma funcionalidade futura: acrescentar a chave a FEATURES, proteger as
// rotas com requireFeature("chave") e, no frontend, usar useFeature("chave").
// ============================================================================

export const FEATURES = {
  // Partes da Central sempre abertas até 2026-12-23; agora o administrador
  // também as pode dar pessoa a pessoa no ecrã Acessos (ver OPEN_BY_DEFAULT).
  ordensServico: "Ordens de Serviço",
  lerCodigo: "Ler Código",
  materialLacagem: "Material em Lacagem",
  listagens: "Listagens Imprimíveis",
  materialPedir: "Material a Pedir",
  // Separadores de Clientes, cada um com o seu acesso (ver FEATURE_PARTS).
  clientesListagem: "Clientes: Listagem e ficha",
  clientesAnalytics: "Clientes: Analytics",
  clientesOportunidades: "Clientes: Oportunidades",
  powderStock: "Pó em Stock",
  glassOrders: "Pedidos de Vidros",
  osSidePanel: "Painel lateral das OS",
  cutPlans: "Otimização de Corte",
  orcamentos: "Orçamentos",
  compras: "Compras",
  inicio: "Ecrã Inicial (Central Minho Ferragens)",
  horas: "Controlo de Horas",
  kmViaturas: "Km das Carrinhas",
  chat: "Chat interno",
  financeiro: "Financeiro",
  relatorios: "Relatórios de gestão (produção e atividade)",
  financeiroAgenda: "Financeiro: calendário, transferências e pagamentos",
  etiquetaPainel: "Nova etiqueta dos painéis",
  menuHover: "Menu lateral que abre ao passar o rato",
  abas: "Abas (várias páginas abertas) e Início só com ícones",
  barrasPerfil: "Plano de corte: barras disponíveis por perfil (guias, larguras até 1400 e acima)",
  moverAbas: "Arrastar as abas de cima para mudar a ordem",
  folhaCorte: "Plano de corte: folha para a produção (lista de corte, barras e mosquiteiras)",
  planeamento: "Planeamento semanal (OS por dia, colaboradores, entregas, lacagens e carrinhas)",
  corteMosquiteiras: "Plano de corte: quadro das mosquiteiras logo à vista e descontos nas Notas",
  listagemVidros: "Pedidos de Vidros: tirar listagem (imprimir/PDF e CSV)",
  filtrosMultiplos: "Listagens: escolher várias opções no mesmo filtro",
  retomarSuspensa: "Botão Retomar produção nas OS suspensas",
  osNovaAba: "Botão Abrir em nova aba no painel lateral das OS",
  listagemAcabamento: "Coluna Acabamento na Listagem de Ordens de Serviço",
  filtrosDatas: "Listagens: intervalo de datas (lançamento da OS e entrada numa etapa, ex.: Lacagem)",
  medidasOS: "Medidas nas OS (leitura do PDF, editar medidas, etiquetas e corte das mosquiteiras)",
  guiaLacagem: "Material em Lacagem: submeter a guia (foto ou PDF) para enviar ou retirar as OS da Lacagem",
  fichaNova: "Ficha de Produção com layout novo (etapa atual, tabela de etapas com data e rubrica, notas)",
  objetivos: "Objetivos: faturação e negócio fechado contra os objetivos do mês, trimestre e ano, para toda a equipa",
  leituraCodigo: "Ler código de barras: janela com a OS, a etapa atual e o botão para passar à seguinte (também com leitor USB)",
  orcamentosRevenda: "Orçamentos: estores e mosquiteiras (revenda)",
  documentos: "Documentos (catálogos, tabelas de preço, por departamento)",
  homepageCentral: "Homepage Central simplificada por departamentos (Produção, Administrativo, Financeiro, Comercial, Objetivos)",
  clientes: "Clientes: listagem e área comercial com filtros por zona e comercial",
  prospecao: "Prospeção: potenciais clientes com orçamentos e notas",
} as const;

export type FeatureKey = keyof typeof FEATURES;

// Funcionalidades de acesso restrito (pedido do utilizador de 2026-10-20:
// os Orçamentos são "apenas para João Costa e David Costa"). Nunca são
// lançadas para todos: só os administradores e os utilizadores escolhidos
// pelo administrador (testerUserIds) as veem, mesmo depois de aprovadas.
// 2026-10-24: o João pediu para abrir os Orçamentos a todos "para já"
// (os preços continuam bloqueados — só o administrador os altera).
// 2026-12-23: continuam abertos por omissão, mas já se podem dar pessoa a
// pessoa no ecrã Acessos (ver OPEN_BY_DEFAULT).
// Financeiro (2026-10-24): "apenas eu" — nunca para todos. 2026-10-25: aberto
// também à Alice Sousa (escolhida em testerUserIds).
export const RESTRICTED_FEATURES: ReadonlySet<string> = new Set<string>(["financeiro", "financeiroAgenda", "relatorios", "homepageCentral"]);

// ---------------------------------------------------------------------------
// Acesso por partes (pedido do João de 2026-12-23: dar acesso por separador,
// ex.: as 3 abas de Clientes, e não aos detalhes).
// ---------------------------------------------------------------------------

/** Abertas a todos enquanto o administrador não mexer nelas. */
export const OPEN_BY_DEFAULT: ReadonlySet<string> = new Set([
  "ordensServico",
  "lerCodigo",
  "materialLacagem",
  "listagens",
  "materialPedir",
  "orcamentos",
]);

/**
 * Área feita de separadores: está disponível a quem tiver pelo menos um.
 * Um separador ainda sem linha própria herda o acesso que a área já tinha,
 * para ninguém ganhar nem perder acesso ao publicar.
 */
export const FEATURE_PARTS: Partial<Record<FeatureKey, FeatureKey[]>> = {
  clientes: ["clientesListagem", "clientesAnalytics", "clientesOportunidades"],
};

/**
 * Partes que se dão pessoa a pessoa. Quem não as tem vê-as na mesma no menu,
 * com cadeado, e pode pedir acesso (pedido do João de 2026-12-24). As outras
 * funcionalidades (detalhes) continuam escondidas. Uma parte nova entra aqui
 * e em frontend/src/accessParts.ts.
 */
export const ACCESS_PARTS: ReadonlySet<string> = new Set<FeatureKey>([
  "ordensServico", "lerCodigo", "planeamento", "materialLacagem", "cutPlans", "listagens",
  "compras", "materialPedir", "glassOrders", "powderStock",
  "clientesListagem", "clientesAnalytics", "clientesOportunidades", "prospecao", "orcamentos",
  "horas", "kmViaturas",
  "objetivos", "relatorios", "financeiro", "financeiroAgenda", "documentos",
  "chat",
]);

// A linha "orcamentos" é do tempo em que era restrito e deixou de contar
// quando se abriu a todos; usa-se outra para não voltar a valer sem querer.
const ROW_KEYS: Partial<Record<FeatureKey, string>> = { orcamentos: "orcamentosAcesso" };
export const featureRowKey = (key: FeatureKey): string => ROW_KEYS[key] ?? key;

type AccessRow = Pick<FeatureRelease, "key" | "released" | "releasedAt" | "testerUserIds">;

/** Acesso em vigor de uma funcionalidade, já com heranças e valores por omissão. */
export function featureAccess(key: FeatureKey, rows: AccessRow[]) {
  const parent = (Object.keys(FEATURE_PARTS) as FeatureKey[]).find((k) => FEATURE_PARTS[k]!.includes(key));
  const row = rows.find((r) => r.key === featureRowKey(key)) ?? (parent && rows.find((r) => r.key === parent));
  return {
    released: !RESTRICTED_FEATURES.has(key) && (row ? row.released : OPEN_BY_DEFAULT.has(key)),
    releasedAt: row?.releasedAt ?? null,
    testerUserIds: row?.testerUserIds ?? [],
  };
}

const NO_TEMP: ReadonlyMap<string, Date> = new Map();

/** Acessos temporários em vigor de uma pessoa: chave -> até quando. */
export async function activeTempAccess(userId: string): Promise<Map<string, Date>> {
  const rows = await prisma.accessRequest.findMany({
    where: { userId, status: "ACEITE", expiresAt: { gt: new Date() } },
    orderBy: { expiresAt: "asc" },
  });
  return new Map(rows.map((r) => [r.featureKey, r.expiresAt!]));
}

/** Regra única de acesso, usada pelas rotas e pelo menu. */
export function featureAvailable(
  key: FeatureKey,
  rows: AccessRow[],
  user: { id: string; role: string },
  temp: ReadonlyMap<string, Date> = NO_TEMP
): boolean {
  if (user.role === "ADMINISTRADOR") return true;
  const parts = FEATURE_PARTS[key];
  if (parts) return parts.some((p) => featureAvailable(p, rows, user, temp));
  const a = featureAccess(key, rows);
  return a.released || a.testerUserIds.includes(user.id) || temp.has(key);
}

export function isFeatureKey(value: string): value is FeatureKey {
  return Object.prototype.hasOwnProperty.call(FEATURES, value);
}

/**
 * A funcionalidade está disponível para este utilizador? Sim se for
 * administrador, se já tiver sido aprovada para todos, ou se este
 * utilizador tiver sido escolhido para a testar (testerUserIds).
 */
export async function canUseFeature(
  key: FeatureKey,
  user?: { id: string; role: string } | null
): Promise<boolean> {
  if (!user) return false;
  if (user.role === "ADMINISTRADOR") return true;
  const [rows, temp] = await Promise.all([prisma.featureRelease.findMany(), activeTempAccess(user.id)]);
  return featureAvailable(key, rows, user, temp);
}

/**
 * Middleware: bloqueia a rota a quem não é administrador enquanto a
 * funcionalidade não tiver sido aprovada. Com várias chaves, basta ter uma.
 * Usar depois de requireAuth.
 */
export function requireFeature(...keys: FeatureKey[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.user;
      if (user?.role === "ADMINISTRADOR") return next();
      if (user) {
        const [rows, temp] = await Promise.all([prisma.featureRelease.findMany(), activeTempAccess(user.id)]);
        if (keys.some((k) => featureAvailable(k, rows, user, temp))) return next();
      }
      return res.status(404).json({ error: "Não tens acesso a esta área." });
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Muda o acesso permanente de uma funcionalidade. Na primeira alteração parte
 * do acesso em vigor (herdado ou por omissão), para só mudar o que foi pedido.
 * Quem perde o acesso perde também o temporário que tivesse.
 */
export async function setFeatureAccess(
  key: FeatureKey,
  change: { released?: boolean; testerUserIds?: string[] },
  adminId: string
) {
  const atual = featureAccess(key, await prisma.featureRelease.findMany());
  const testers = change.testerUserIds && [...new Set(change.testerUserIds)];
  const data = {
    ...(change.released !== undefined
      ? { released: change.released, releasedAt: change.released ? new Date() : null, releasedById: change.released ? adminId : null }
      : {}),
    ...(testers ? { testerUserIds: testers } : {}),
  };
  const rowKey = featureRowKey(key);
  await prisma.featureRelease.upsert({
    where: { key: rowKey },
    create: { key: rowKey, released: atual.released, releasedAt: atual.releasedAt, testerUserIds: atual.testerUserIds, ...data },
    update: data,
  });
  const removed = testers ? atual.testerUserIds.filter((id) => !testers.includes(id)) : [];
  if (change.released === false) await endTempAccess(key);
  else if (removed.length) await endTempAccess(key, removed);

  // Pedidos por decidir de quem passou a ter acesso ficam aceites.
  const depois = featureAccess(key, await prisma.featureRelease.findMany());
  await prisma.accessRequest.updateMany({
    where: { featureKey: key, status: "PENDENTE", ...(depois.released ? {} : { userId: { in: depois.testerUserIds } }) },
    data: { status: "ACEITE", decidedAt: new Date(), decidedById: adminId },
  });
}

/** Termina já os acessos temporários a uma parte (de todos ou só destas pessoas). */
export async function endTempAccess(key: FeatureKey, userIds?: string[]) {
  const now = new Date();
  await prisma.accessRequest.updateMany({
    where: { featureKey: key, status: "ACEITE", expiresAt: { gt: now }, ...(userIds ? { userId: { in: userIds } } : {}) },
    data: { expiresAt: now },
  });
}
