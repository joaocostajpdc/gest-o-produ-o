import { prisma } from "../config/prisma";
import { analyzePurchasePatterns, isAlert } from "./clientPurchasePatterns";

// ============================================================================
// Oportunidades por cliente (2026-12-22).
//
// Usa só os totais das encomendas importadas em Objetivos (sales_documents),
// pelo que funciona mesmo sem linhas de artigos. Motivos:
//  - ATRASADO: passou o intervalo habitual entre encomendas (mesma regra do
//    material regular, aplicada às datas das encomendas);
//  - QUEBRA: últimos 90 dias abaixo do mesmo período do ano anterior;
//  - PARADO: encomendava (≥ 3 datas em 12 meses), sem intervalo fiável, e não
//    encomenda há 60 dias.
// Os motivos são sempre calculados; em client_opportunities (articleKey
// CLIENT_OPP_KEY) fica só o seguimento: contactado, adiado e observações.
// ============================================================================

export const CLIENT_OPP_KEY = "cliente";

export const CLIENT_OPP_CONFIG = {
  compareDays: 90,
  dropShare: 0.3, // quebra: pelo menos 30% abaixo do ano anterior…
  dropMinValue: 500, // …e só com pelo menos 500 € nesse período
  stoppedDays: 60,
  stoppedMinDates: 3,
};

export type ClientOppReason = "ATRASADO" | "QUEBRA" | "PARADO";

export interface OrderTotal {
  date: Date;
  net: number;
}

export interface ClientOpportunityInfo {
  reasons: ClientOppReason[];
  lastOrderAt: string;
  expectedAt: string | null;
  daysSince: number;
  habitualIntervalDays: number | null;
  valueNow: number;
  valueLastYear: number;
  /** Quebra: diferença para o ano anterior; restantes: valor habitual de uma encomenda. */
  valueAtStake: number;
}

const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Cálculo puro. `ref` = data até à qual há encomendas importadas. */
export function analyzeClientOrders(orders: OrderTotal[], ref: Date): ClientOpportunityInfo | null {
  const cfg = CLIENT_OPP_CONFIG;
  const valid = orders.filter((o) => o.net > 0 && o.date <= ref);
  if (!valid.length) return null;

  const last = new Date(Math.max(...valid.map((o) => o.date.getTime())));
  const daysSince = Math.floor((ref.getTime() - last.getTime()) / DAY);

  const [cadence] = analyzePurchasePatterns(
    valid.map((o) => ({ articleKey: CLIENT_OPP_KEY, articleName: CLIENT_OPP_KEY, date: o.date, quantity: 1 })),
    { today: ref }
  );

  const sumBetween = (from: Date, to: Date) => valid.reduce((s, o) => (o.date > from && o.date <= to ? s + o.net : s), 0);
  const refLastYear = new Date(ref);
  refLastYear.setUTCFullYear(refLastYear.getUTCFullYear() - 1);
  const back = (d: Date) => new Date(d.getTime() - cfg.compareDays * DAY);
  const valueNow = r2(sumBetween(back(ref), ref));
  const valueLastYear = r2(sumBetween(back(refLastYear), refLastYear));

  const reasons: ClientOppReason[] = [];
  if (cadence && isAlert(cadence.status)) reasons.push("ATRASADO");
  if (valueLastYear >= cfg.dropMinValue && valueNow <= (1 - cfg.dropShare) * valueLastYear) reasons.push("QUEBRA");
  if (cadence && !cadence.nextExpectedAt && cadence.purchaseDates >= cfg.stoppedMinDates && daysSince >= cfg.stoppedDays) reasons.push("PARADO");
  if (!reasons.length) return null;

  const recent = valid.filter((o) => o.date > refLastYear);
  return {
    reasons,
    lastOrderAt: last.toISOString().slice(0, 10),
    expectedAt: cadence?.nextExpectedAt ?? null,
    daysSince,
    habitualIntervalDays: cadence?.habitualIntervalDays ?? null,
    valueNow,
    valueLastYear,
    valueAtStake: reasons.includes("QUEBRA") ? r2(valueLastYear - valueNow) : r2(median(recent.map((o) => o.net))),
  };
}

type ClientRef = { id: string; externalId: string };

/** Atualiza o seguimento de um cliente a partir dos motivos calculados. */
async function syncClient(clientId: string, info: ClientOpportunityInfo | null) {
  const open = { clientId, articleKey: CLIENT_OPP_KEY, status: { not: "RESOLVIDA" } };
  const resolved = { status: "RESOLVIDA", resolvedAt: new Date() };
  if (!info) {
    await prisma.clientOpportunity.updateMany({ where: open, data: resolved });
    return;
  }
  const lastPurchaseAt = new Date(`${info.lastOrderAt}T00:00:00Z`);
  // Encomendou depois do último seguimento e voltou a atrasar-se/parar: é uma
  // oportunidade nova. Só em quebra, encomendar não encerra o seguimento.
  if (info.reasons.some((r) => r !== "QUEBRA")) {
    await prisma.clientOpportunity.updateMany({ where: { ...open, lastPurchaseAt: { lt: lastPurchaseAt } }, data: resolved });
  }
  if (await prisma.clientOpportunity.findFirst({ where: open, select: { id: true } })) return;
  const expectedAt = info.expectedAt ? new Date(`${info.expectedAt}T00:00:00Z`) : lastPurchaseAt;
  await prisma.clientOpportunity.upsert({
    where: { clientId_articleKey_lastPurchaseAt: { clientId, articleKey: CLIENT_OPP_KEY, lastPurchaseAt } },
    create: { clientId, articleKey: CLIENT_OPP_KEY, articleName: "Cliente a contactar", lastPurchaseAt, expectedAt },
    update: { status: "ABERTA", expectedAt, resolvedAt: null, snoozedUntil: null, contactedAt: null, contactedById: null },
  });
}

/**
 * Calcula e sincroniza as oportunidades dos clientes indicados (já filtrados
 * pela carteira do utilizador). A referência é a data da última encomenda
 * importada, e não hoje: com o mapa desatualizado, todos pareceriam atrasados.
 */
export async function loadClientOpportunities(clients: ClientRef[], today = new Date()) {
  const latest = await prisma.salesDocument.aggregate({ where: { kind: "ENCOMENDAS", date: { lte: today } }, _max: { date: true } });
  const ref = latest._max.date;
  const byClient = new Map<string, ClientOpportunityInfo>();
  if (!ref || !clients.length) return { dataUntil: ref ? ref.toISOString().slice(0, 10) : null, byClient };

  const from = new Date(ref);
  from.setUTCFullYear(from.getUTCFullYear() - 1);
  from.setTime(from.getTime() - CLIENT_OPP_CONFIG.compareDays * DAY);
  const docs = await prisma.salesDocument.findMany({
    where: { kind: "ENCOMENDAS", clientCode: { in: clients.map((c) => c.externalId) }, date: { gte: from, lte: ref } },
    select: { clientCode: true, date: true, net: true },
  });
  const byCode = new Map<string, OrderTotal[]>();
  for (const d of docs) {
    const list = byCode.get(d.clientCode!) ?? [];
    list.push(d);
    byCode.set(d.clientCode!, list);
  }
  for (const c of clients) {
    const info = analyzeClientOrders(byCode.get(c.externalId) ?? [], ref);
    await syncClient(c.id, info);
    if (info) byClient.set(c.id, info);
  }
  return { dataUntil: ref.toISOString().slice(0, 10), byClient };
}
