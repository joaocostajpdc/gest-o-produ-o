import { prisma } from "../config/prisma";

// ============================================================================
// Material regular — padrões de compra por artigo (Ficha de Cliente,
// 2026-12-11).
//
// O cálculo (analyzePurchasePatterns) é puro e trabalha sobre linhas reais de
// artigos (data, artigo, quantidade). A origem dessas linhas fica isolada em
// loadClientPurchaseLines: hoje a base de dados local NÃO guarda linhas de
// artigos (os mapas do Goldylocks importados em Objetivos ficam só com totais
// por documento), pelo que a função devolve a limitação em vez de inventar
// dados. Quando existir uma fonte de linhas sincronizada, basta ligá-la aí.
// ============================================================================

export interface PurchaseLine {
  articleKey: string; // código do artigo (ou nome normalizado)
  articleName: string;
  date: Date;
  quantity: number; // negativo = devolução / nota de crédito
  cancelled?: boolean; // documento anulado
}

export type PatternStatus =
  | "ATRASO_SIGNIFICATIVO"
  | "EM_ATRASO"
  | "COMPRA_PROXIMA"
  | "ENCOMENDA_PENDENTE"
  | "REGULAR"
  | "DADOS_INSUFICIENTES";

export const STATUS_LABEL: Record<PatternStatus, string> = {
  ATRASO_SIGNIFICATIVO: "Atraso significativo",
  EM_ATRASO: "Em atraso",
  COMPRA_PROXIMA: "Compra próxima",
  ENCOMENDA_PENDENTE: "Encomenda pendente",
  REGULAR: "Regular",
  DADOS_INSUFICIENTES: "Dados insuficientes",
};

const STATUS_ORDER: PatternStatus[] = [
  "ATRASO_SIGNIFICATIVO",
  "EM_ATRASO",
  "COMPRA_PROXIMA",
  "ENCOMENDA_PENDENTE",
  "REGULAR",
  "DADOS_INSUFICIENTES",
];

export const PATTERN_CONFIG = {
  windowMonths: 12,
  minDistinctDates: 3,
  nearShare: 0.2, // compra próxima: últimos 20% do intervalo
  toleranceShare: 0.2, // tolerância: 20% do intervalo…
  toleranceMinDays: 3, // …no mínimo 3 dias
  significantShare: 1.5, // atraso significativo: > 150% do intervalo
  maxIrregularity: 0.5, // desvio mediano / mediana acima disto = compras irregulares
};

export interface ArticlePattern {
  articleKey: string;
  articleName: string;
  status: PatternStatus;
  statusLabel: string;
  reason?: string;
  purchaseDates: number;
  habitualQuantity: number | null;
  habitualIntervalDays: number | null;
  lastPurchaseAt: string | null;
  lastQuantity: number | null;
  nextExpectedAt: string | null;
  daysLate: number;
  pendingQuantity: number;
}

const DAY = 86_400_000;

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Calcula, por artigo, o padrão de compra e o estado comercial.
 * pendingByArticle: quantidades já encomendadas e ainda não entregues.
 */
export function analyzePurchasePatterns(
  lines: PurchaseLine[],
  opts: { today?: Date; pendingByArticle?: Record<string, number> } = {}
): ArticlePattern[] {
  const cfg = PATTERN_CONFIG;
  const today = opts.today ?? new Date();
  const pending = opts.pendingByArticle ?? {};
  const from = new Date(today);
  from.setUTCMonth(from.getUTCMonth() - cfg.windowMonths);

  // artigo -> dia -> quantidade líquida (devoluções descontam no mesmo artigo)
  const byArticle = new Map<string, { name: string; days: Map<string, number> }>();
  for (const l of lines) {
    if (l.cancelled) continue;
    if (!(l.date instanceof Date) || Number.isNaN(l.date.getTime())) continue;
    if (l.date < from || l.date > today) continue;
    let a = byArticle.get(l.articleKey);
    if (!a) byArticle.set(l.articleKey, (a = { name: l.articleName, days: new Map() }));
    const k = dayKey(l.date);
    a.days.set(k, (a.days.get(k) ?? 0) + l.quantity);
  }

  const result: ArticlePattern[] = [];
  for (const [articleKey, a] of byArticle) {
    // devolução num dia sem compra desconta na compra anterior
    const sorted = [...a.days.entries()].sort(([x], [y]) => x.localeCompare(y));
    const purchases: { date: Date; qty: number }[] = [];
    for (const [k, q] of sorted) {
      if (q > 0) purchases.push({ date: new Date(`${k}T00:00:00Z`), qty: q });
      else if (q < 0 && purchases.length) {
        const last = purchases[purchases.length - 1];
        last.qty += q;
        if (last.qty <= 0) purchases.pop();
      }
    }

    const pendingQty = pending[articleKey] ?? 0;
    const base: ArticlePattern = {
      articleKey,
      articleName: a.name,
      status: "DADOS_INSUFICIENTES",
      statusLabel: STATUS_LABEL.DADOS_INSUFICIENTES,
      purchaseDates: purchases.length,
      habitualQuantity: null,
      habitualIntervalDays: null,
      lastPurchaseAt: purchases.length ? dayKey(purchases[purchases.length - 1].date) : null,
      lastQuantity: purchases.length ? round1(purchases[purchases.length - 1].qty) : null,
      nextExpectedAt: null,
      daysLate: 0,
      pendingQuantity: pendingQty,
    };

    if (purchases.length < cfg.minDistinctDates) {
      result.push({ ...base, reason: `Menos de ${cfg.minDistinctDates} datas de compra em ${cfg.windowMonths} meses.` });
      continue;
    }

    const intervals = purchases.slice(1).map((p, i) => (p.date.getTime() - purchases[i].date.getTime()) / DAY);
    const interval = median(intervals);
    const dev = median(intervals.map((x) => Math.abs(x - interval)));
    const habitualQty = round1(median(purchases.map((p) => p.qty)));
    if (interval < 1 || dev / interval > cfg.maxIrregularity) {
      result.push({ ...base, habitualQuantity: habitualQty, reason: "Compras irregulares: sem intervalo habitual fiável." });
      continue;
    }

    const last = purchases[purchases.length - 1].date;
    const next = new Date(last.getTime() + Math.round(interval) * DAY);
    const sinceLast = Math.floor((today.getTime() - last.getTime()) / DAY);
    const tolerance = Math.max(cfg.toleranceMinDays, cfg.toleranceShare * interval);
    const daysLate = Math.max(0, Math.round(sinceLast - interval));

    let status: PatternStatus;
    if (pendingQty > 0 && pendingQty >= habitualQty) status = "ENCOMENDA_PENDENTE";
    else if (sinceLast > Math.max(cfg.significantShare * interval, interval + tolerance)) status = "ATRASO_SIGNIFICATIVO";
    else if (sinceLast > interval + tolerance) status = "EM_ATRASO";
    else if (sinceLast >= (1 - cfg.nearShare) * interval) status = "COMPRA_PROXIMA";
    else status = "REGULAR";

    result.push({
      ...base,
      status,
      statusLabel: STATUS_LABEL[status],
      habitualQuantity: habitualQty,
      habitualIntervalDays: round1(interval),
      nextExpectedAt: dayKey(next),
      daysLate,
    });
  }

  return result.sort(
    (x, y) =>
      STATUS_ORDER.indexOf(x.status) - STATUS_ORDER.indexOf(y.status) ||
      y.daysLate - x.daysLate ||
      x.articleName.localeCompare(y.articleName, "pt")
  );
}

export const isAlert = (s: PatternStatus) => s === "EM_ATRASO" || s === "ATRASO_SIGNIFICATIVO";

// ---------------------------------------------------------------------------
// Origem dos dados
// ---------------------------------------------------------------------------

export type LinesSource =
  | { available: true; kind: "ENCOMENDAS" | "FATURACAO"; lines: PurchaseLine[]; pendingByArticle: Record<string, number> }
  | { available: false; reason: string };

export const NO_LINES_REASON =
  "Ainda não há linhas de artigos importadas para este cliente. As linhas são guardadas ao importar, em Objetivos, " +
  "o relatório de encomendas do Goldylocks (XLS ou PDF de linhas) com as colunas Artigo e Quantidade.";

const PENDING_STATUS = /pendente|em aberto|por (satisfazer|entregar|faturar)/i;
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Linhas reais de artigos do cliente (últimos 12 meses), a partir de
 * sales_document_lines. Usa as encomendas quando existem; caso contrário as
 * linhas de faturação — nunca as duas, para não contar a mesma compra 2×.
 * Linhas de encomendas com estado pendente contam também como encomenda
 * pendente do artigo.
 */
export async function loadClientPurchaseLines(
  client: { id: string; externalId: string },
  today = new Date(),
  keyOf?: (l: { articleRef: string | null; articleName: string }) => string
): Promise<LinesSource> {
  const from = new Date(today);
  from.setUTCMonth(from.getUTCMonth() - PATTERN_CONFIG.windowMonths);
  const rows = await prisma.salesDocumentLine.findMany({
    where: { clientCode: client.externalId, date: { gte: from, lte: today }, quantity: { not: null } },
    orderBy: { date: "asc" },
  });
  if (!rows.length) return { available: false, reason: NO_LINES_REASON };
  const kind = rows.some((r) => r.kind === "ENCOMENDAS") ? "ENCOMENDAS" : "FATURACAO";
  // Referências genéricas (ex.: "DC" usado para vários artigos) não servem de
  // chave: quando uma referência aparece com designações diferentes, a chave
  // passa a ser referência + designação.
  const namesByRef = new Map<string, Set<string>>();
  for (const r of rows) {
    if (r.kind !== kind || !r.articleRef) continue;
    const set = namesByRef.get(r.articleRef) ?? new Set<string>();
    set.add(norm(r.articleName));
    namesByRef.set(r.articleRef, set);
  }
  const lines: PurchaseLine[] = [];
  const pendingByArticle: Record<string, number> = {};
  for (const r of rows) {
    if (r.kind !== kind) continue;
    const articleKey = keyOf
      ? keyOf(r)
      : !r.articleRef
      ? `nome:${norm(r.articleName)}`
      : (namesByRef.get(r.articleRef)?.size ?? 0) > 1
        ? `ref:${r.articleRef}|${norm(r.articleName)}`
        : `ref:${r.articleRef}`;
    lines.push({ articleKey, articleName: r.articleName, date: r.date, quantity: r.quantity as number, cancelled: r.cancelled });
    if (kind === "ENCOMENDAS" && !r.cancelled && PENDING_STATUS.test(r.status ?? "") && (r.quantity ?? 0) > 0) {
      pendingByArticle[articleKey] = (pendingByArticle[articleKey] ?? 0) + (r.quantity as number);
    }
  }
  return { available: true, kind, lines, pendingByArticle };
}

/**
 * Regista/atualiza as oportunidades a partir dos padrões: cria uma por
 * (cliente, artigo, última compra) quando há atraso, e resolve as abertas de
 * compras anteriores quando entretanto houve uma compra nova.
 */
export async function syncOpportunities(clientId: string, patterns: ArticlePattern[]) {
  for (const p of patterns) {
    if (!p.lastPurchaseAt) continue;
    const lastPurchaseAt = new Date(`${p.lastPurchaseAt}T00:00:00Z`);
    await prisma.clientOpportunity.updateMany({
      where: { clientId, articleKey: p.articleKey, lastPurchaseAt: { lt: lastPurchaseAt }, status: { not: "RESOLVIDA" } },
      data: { status: "RESOLVIDA", resolvedAt: new Date() },
    });
    if (!isAlert(p.status) || !p.nextExpectedAt) continue;
    await prisma.clientOpportunity.upsert({
      where: { clientId_articleKey_lastPurchaseAt: { clientId, articleKey: p.articleKey, lastPurchaseAt } },
      create: {
        clientId,
        articleKey: p.articleKey,
        articleName: p.articleName,
        lastPurchaseAt,
        expectedAt: new Date(`${p.nextExpectedAt}T00:00:00Z`),
      },
      update: { articleName: p.articleName },
    });
  }
}
