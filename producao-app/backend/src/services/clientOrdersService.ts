import { prisma } from "../config/prisma";

// ============================================================================
// Encomendas do cliente ↔ faturas (Ficha de Cliente, 2026-12-14).
//
// Fonte: os documentos já importados em Objetivos (sales_documents) e as
// linhas de artigos, quando existem (sales_document_lines). Nada é copiado
// para tabelas paralelas: o estado de cada encomenda é calculado a pedido,
// por cliente, pelo que uma importação nova (ou os documentos antigos) entram
// logo no cálculo. Só as decisões manuais (confirmar / rejeitar uma
// correspondência) ficam guardadas, em sales_order_matches.
//
// Correspondência, por ordem de fiabilidade:
//  1. CONFIRMADA — decisão manual de um utilizador.
//  2. REFERENCIA — a linha da fatura indica a encomenda de origem.
//  3. ARTIGOS    — mesma referência de artigo, quantidades, fatura depois da
//                  encomenda (até 180 dias), por ordem cronológica.
//  4. VALOR      — documentos só com totais: uma fatura do mesmo cliente com
//                  exatamente o mesmo valor líquido, até 120 dias depois, e
//                  sem alternativa (nem outra fatura para a encomenda, nem
//                  outra encomenda para a fatura).
//  5. VALOR_COMBINADO — uma fatura igual, ao cêntimo, à soma de 2 a 4
//                  encomendas do cliente dos 45 dias anteriores, e só uma
//                  combinação possível.
// Uma fatura do mesmo cliente, por si só, nunca marca a encomenda como
// faturada. Quando há mais de uma hipótese, a encomenda fica pendente com a
// sugestão para validar.
// ============================================================================

export type OrderStatus = "PENDENTE" | "PARCIAL" | "FATURADA" | "ANULADA";
export type MatchMethod = "CONFIRMADA" | "REFERENCIA" | "ARTIGOS" | "VALOR" | "VALOR_COMBINADO";

export const STATUS_LABEL: Record<OrderStatus, string> = {
  PENDENTE: "Pendente",
  PARCIAL: "Parcialmente entregue",
  FATURADA: "Entregue/Faturada",
  ANULADA: "Anulada",
};
export const METHOD_LABEL: Record<MatchMethod | "SUGERIDA", string> = {
  CONFIRMADA: "Confirmada manualmente",
  REFERENCIA: "Referência da encomenda na fatura",
  ARTIGOS: "Artigos e quantidades",
  VALOR: "Mesmo valor (único)",
  VALOR_COMBINADO: "Soma de encomendas (única)",
  SUGERIDA: "Sugestão — validar",
};

export interface LineIn {
  lineNo: number;
  articleRef: string | null;
  articleName: string;
  quantity: number | null;
  unit: string | null;
  unitPrice: number | null;
  net: number;
  status: string | null;
  cancelled: boolean;
  sourceRef?: string | null;
}

export interface DocIn {
  docType: string;
  docNumber: string;
  date: Date;
  net: number;
  /** false quando só existem linhas (ex.: encomenda anulada, fora dos totais). */
  inTotals: boolean;
  lines: LineIn[];
  source?: { filename: string | null; importedAt: string | null } | null;
}

export interface Decision {
  orderDocType: string;
  orderDocNumber: string;
  invoiceDocType: string;
  invoiceDocNumber: string;
  decision: string; // CONFIRMADA | REJEITADA
  userName?: string | null;
}

export interface OrderLineOut {
  lineNo: number;
  articleRef: string | null;
  articleName: string;
  unit: string | null;
  net: number;
  cancelled: boolean;
  quantity: number | null;
  invoicedQty: number | null;
  pendingQty: number | null;
}

export interface OrderInvoiceOut {
  docType: string;
  docNumber: string;
  date: string;
  net: number;
  method: MatchMethod | "SUGERIDA";
  methodLabel: string;
  value: number; // valor desta encomenda atribuído à fatura
  decidedBy?: string | null;
}

export interface OrderOut {
  docType: string;
  docNumber: string;
  date: string;
  status: OrderStatus;
  statusLabel: string;
  total: number;
  invoicedValue: number;
  pendingValue: number;
  quantity: number | null;
  invoicedQty: number | null;
  pendingQty: number | null;
  hasLines: boolean;
  lines: OrderLineOut[];
  invoices: OrderInvoiceOut[];
  suggestions: OrderInvoiceOut[];
  validation: string[];
  source: { filename: string | null; importedAt: string | null } | null;
}

export interface InvoiceOut {
  docType: string;
  docNumber: string;
  date: string;
  net: number;
  allocated: number;
  orders: string[];
  creditedBy: string | null;
}

export interface ReconcileResult {
  orders: OrderOut[];
  invoices: InvoiceOut[];
  summary: {
    pendingCount: number; // pendentes + parciais
    pendingOnlyCount: number;
    partialCount: number;
    pendingValue: number; // valor das encomendas pendentes (sem faturação)
    partialPendingValue: number; // por entregar nas parcialmente faturadas
    validationCount: number;
    validationValue: number; // parte do valor pendente em encomendas a validar
    deliveredCount: number;
    cancelledCount: number;
    unlinkedCreditNotes: number;
  };
  /**
   * Quantidade encomendada e ainda por faturar, por artigo, só das encomendas
   * dos últimos staleDays dias: uma encomenda antiga sem fatura identificada é
   * para validar e não deve esconder um alerta de material regular.
   */
  pendingByArticle: Record<string, number>;
  /** Por artigo: quantidade encomendada e faturada (encomendas não anuladas + faturas diretas). */
  /** Chave de artigo usada no cálculo (para cruzar com o material regular). */
  articleKey: (l: { articleRef: string | null; articleName: string }) => string;
  articleTotals: Map<string, { ref: string | null; name: string; ordered: number; invoiced: number; orderedValue: number; invoicedValue: number; dates: Set<string>; invoicedDates: Set<string>; lastAt: string | null }>;
}

export const RECONCILE_CONFIG = {
  articleWindowDays: 180,
  valueWindowDays: 120,
  comboWindowDays: 45,
  comboMaxOrders: 4,
  comboMaxCandidates: 14,
  staleDays: 60,
};

const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const cents = (n: number) => Math.round(n * 100);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const normText = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const docKey = (d: { docType: string; docNumber: string }) => `${d.docType}|${d.docNumber}`;
const isCredit = (docType: string) => /cr[eé]dito|devolu/i.test(docType);
const ORDER_NO = /\d{4}\/\d+/;

/**
 * Chave de artigo: a referência; quando a mesma referência aparece com
 * designações diferentes (referências genéricas, ex. "DC"), referência +
 * designação; sem referência, a designação normalizada.
 */
export function articleKeyer(lines: { articleRef: string | null; articleName: string }[]) {
  const namesByRef = new Map<string, Set<string>>();
  for (const l of lines) {
    if (!l.articleRef) continue;
    const set = namesByRef.get(l.articleRef) ?? new Set<string>();
    set.add(normText(l.articleName));
    namesByRef.set(l.articleRef, set);
  }
  return (l: { articleRef: string | null; articleName: string }) =>
    !l.articleRef
      ? `nome:${normText(l.articleName)}`
      : (namesByRef.get(l.articleRef)?.size ?? 0) > 1
        ? `ref:${l.articleRef}|${normText(l.articleName)}`
        : `ref:${l.articleRef}`;
}

interface OLine extends LineIn {
  key: string;
  qty: number; // encomendada (>0) ou 0 se sem quantidade
  invQty: number;
  invValue: number; // valor faturado desta linha (para linhas sem quantidade)
}
interface Order {
  doc: DocIn;
  key: string;
  lines: OLine[];
  cancelled: boolean;
  net: number;
  valueAlloc: number; // valor atribuído por correspondência ao documento inteiro
  links: Map<string, { method: MatchMethod; value: number; decidedBy?: string | null }>;
  suggestions: Set<string>;
  validation: string[];
}
interface ILine extends LineIn {
  key: string;
  remQty: number;
  remValue: number;
}
interface Invoice {
  doc: DocIn;
  key: string;
  lines: ILine[];
  remValue: number;
  untouched: boolean;
  credited: string | null;
  orders: Set<string>;
}

/** Cálculo puro: estado de cada encomenda a partir das encomendas, faturas e decisões de um cliente. */
export function reconcileOrders(orderDocs: DocIn[], invoiceDocs: DocIn[], decisions: Decision[] = [], today = new Date()): ReconcileResult {
  const cfg = RECONCILE_CONFIG;
  const keyOf = articleKeyer([...orderDocs, ...invoiceDocs].flatMap((d) => d.lines));

  const orders: Order[] = orderDocs.map((doc) => {
    const lines: OLine[] = doc.lines.map((l) => ({ ...l, key: keyOf(l), qty: l.quantity != null && l.quantity > 0 ? l.quantity : 0, invQty: 0, invValue: 0 }));
    const live = lines.filter((l) => !l.cancelled);
    const cancelled = /anulad/i.test(doc.docType) || (lines.length > 0 && live.length === 0);
    const net = doc.inTotals ? doc.net : r2(live.reduce((a, l) => a + l.net, 0));
    return { doc, key: docKey(doc), lines, cancelled, net, valueAlloc: 0, links: new Map(), suggestions: new Set(), validation: [] };
  });
  const byOrderKey = new Map(orders.map((o) => [o.key, o]));
  const byOrderNumber = new Map<string, Order[]>();
  for (const o of orders) byOrderNumber.set(o.doc.docNumber, [...(byOrderNumber.get(o.doc.docNumber) ?? []), o]);

  const allInvoices: Invoice[] = invoiceDocs.map((doc) => ({
    doc,
    key: docKey(doc),
    lines: doc.lines
      .filter((l) => !l.cancelled)
      .map((l) => ({ ...l, key: keyOf(l), remQty: l.quantity != null && l.quantity > 0 ? l.quantity : 0, remValue: l.net })),
    remValue: doc.net,
    untouched: true,
    credited: null,
    orders: new Set(),
  }));
  const byInvoiceKey = new Map(allInvoices.map((i) => [i.key, i]));

  // Notas de crédito: uma NC que anula exatamente uma única fatura anterior
  // tira essa fatura da correspondência. As restantes ficam por associar.
  const credits = allInvoices.filter((i) => i.doc.net < 0 || isCredit(i.doc.docType));
  let unlinkedCreditNotes = 0;
  for (const nc of credits) {
    const ref = nc.doc.lines.map((l) => l.sourceRef ?? "").join(" ");
    let target = allInvoices.filter((i) => i !== nc && !i.credited && i.doc.net > 0 && ref && ref.includes(i.doc.docNumber));
    if (target.length !== 1) {
      target = allInvoices.filter(
        (i) => i !== nc && !i.credited && i.doc.net > 0 && cents(i.doc.net) === -cents(nc.doc.net) && i.doc.date <= nc.doc.date
      );
    }
    if (target.length === 1) target[0].credited = `${nc.doc.docType} ${nc.doc.docNumber}`;
    else unlinkedCreditNotes++;
  }
  const invoices = allInvoices.filter((i) => i.doc.net > 0 && !isCredit(i.doc.docType) && !i.credited);

  const rejected = new Set(decisions.filter((d) => d.decision === "REJEITADA").map((d) => `${d.orderDocType}|${d.orderDocNumber}#${d.invoiceDocType}|${d.invoiceDocNumber}`));
  const isRejected = (o: Order, i: Invoice) => rejected.has(`${o.key}#${i.key}`);
  const live = (o: Order) => o.lines.filter((l) => !l.cancelled);
  const orderInvoiced = (o: Order) =>
    r2(o.valueAlloc + live(o).reduce((a, l) => a + (l.qty > 0 ? (l.net * Math.min(l.invQty, l.qty)) / l.qty : l.invValue), 0));
  const orderRemaining = (o: Order) => r2(Math.max(0, o.net - orderInvoiced(o)));

  const link = (o: Order, i: Invoice, method: MatchMethod, value: number, decidedBy?: string | null) => {
    const cur = o.links.get(i.key);
    o.links.set(i.key, { method: cur && cur.method === "CONFIRMADA" ? "CONFIRMADA" : cur?.method ?? method, value: r2((cur?.value ?? 0) + value), decidedBy: cur?.decidedBy ?? decidedBy });
    i.orders.add(o.key);
    i.untouched = false;
  };

  /** Atribui quantidades das linhas da fatura às linhas da encomenda com o mesmo artigo. */
  const allocateArticles = (o: Order, i: Invoice, method: MatchMethod, only?: (l: ILine) => boolean, decidedBy?: string | null) => {
    let moved = 0;
    for (const il of i.lines) {
      if (il.remQty <= 0 || (only && !only(il))) continue;
      for (const ol of live(o)) {
        if (ol.key !== il.key || ol.qty <= 0 || ol.invQty >= ol.qty) continue;
        const q = Math.min(il.remQty, ol.qty - ol.invQty);
        ol.invQty = r3(ol.invQty + q);
        const share = il.quantity ? (il.net * q) / il.quantity : 0;
        il.remQty = r3(il.remQty - q);
        il.remValue = r2(il.remValue - share);
        i.remValue = r2(i.remValue - share);
        moved += (ol.net * q) / ol.qty;
        if (il.remQty <= 0) break;
      }
    }
    if (moved > 0) link(o, i, method, moved, decidedBy);
    return moved;
  };

  /** Atribui valor do documento inteiro (sem linhas comparáveis). */
  const allocateValue = (o: Order, i: Invoice, method: MatchMethod, decidedBy?: string | null) => {
    const v = r2(Math.min(orderRemaining(o), i.remValue));
    if (v <= 0) return 0;
    // com linhas na encomenda: distribui proporcionalmente pelas linhas
    const lines = live(o);
    const before = orderRemaining(o);
    if (lines.length && before > 0) {
      const f = v / before;
      for (const l of lines) {
        if (l.qty > 0) l.invQty = r3(l.invQty + (l.qty - l.invQty) * f);
        else l.invValue = r2(l.invValue + (l.net - l.invValue) * f);
      }
    } else o.valueAlloc = r2(o.valueAlloc + v);
    i.remValue = r2(i.remValue - v);
    link(o, i, method, v, decidedBy);
    return v;
  };

  const open = (o: Order) => !o.cancelled && orderRemaining(o) > 0.005;
  const hasQtyLines = (d: { lines: { quantity: number | null; cancelled: boolean }[] }) => d.lines.some((l) => !l.cancelled && (l.quantity ?? 0) > 0);

  // 1. decisões manuais confirmadas
  for (const d of decisions) {
    if (d.decision !== "CONFIRMADA") continue;
    const o = byOrderKey.get(`${d.orderDocType}|${d.orderDocNumber}`);
    const i = byInvoiceKey.get(`${d.invoiceDocType}|${d.invoiceDocNumber}`);
    if (!o || !i || o.cancelled || !invoices.includes(i)) continue;
    if (hasQtyLines(o.doc) && hasQtyLines(i.doc)) allocateArticles(o, i, "CONFIRMADA", undefined, d.userName);
    if (open(o) && i.remValue > 0.005 && !o.links.has(i.key)) allocateValue(o, i, "CONFIRMADA", d.userName);
    else if (o.links.has(i.key)) o.links.get(i.key)!.decidedBy = d.userName ?? null;
  }

  // 2. referência da encomenda nas linhas da fatura
  for (const i of invoices) {
    for (const il of i.lines) {
      const m = (il.sourceRef ?? "").match(ORDER_NO);
      if (!m) continue;
      const cands = (byOrderNumber.get(m[0]) ?? []).filter((o) => !o.cancelled && !isRejected(o, i));
      if (cands.length !== 1) continue;
      const o = cands[0];
      if (hasQtyLines(o.doc) && il.remQty > 0) {
        const moved = allocateArticles(o, i, "REFERENCIA", (x) => x === il);
        if (!moved && il.remQty > 0) o.validation.push(`A fatura ${i.doc.docType} ${i.doc.docNumber} refere esta encomenda, mas o artigo "${il.articleName}" não consta dela.`);
      } else if (open(o) && il.remValue > 0) {
        const v = r2(Math.min(orderRemaining(o), il.remValue));
        o.valueAlloc = r2(o.valueAlloc + v);
        il.remValue = r2(il.remValue - v);
        i.remValue = r2(i.remValue - v);
        link(o, i, "REFERENCIA", v);
      }
    }
  }

  // 3. artigos e quantidades (encomenda e fatura com linhas)
  const chrono = <T extends { doc: DocIn }>(a: T, b: T) => a.doc.date.getTime() - b.doc.date.getTime() || a.doc.docNumber.localeCompare(b.doc.docNumber, "pt", { numeric: true });
  const orderedOrders = [...orders].sort(chrono);
  const orderedInvoices = [...invoices].sort(chrono);
  for (const o of orderedOrders) {
    if (!open(o) || !hasQtyLines(o.doc)) continue;
    for (const i of orderedInvoices) {
      if (!open(o)) break;
      const days = (i.doc.date.getTime() - o.doc.date.getTime()) / DAY;
      if (days < 0 || days > cfg.articleWindowDays || isRejected(o, i) || !hasQtyLines(i.doc)) continue;
      allocateArticles(o, i, "ARTIGOS", (l) => !ORDER_NO.test(l.sourceRef ?? ""));
    }
  }

  // 4. documento inteiro com o mesmo valor, sem alternativa
  const wholeOrder = (o: Order) => open(o) && o.links.size === 0 && o.net > 0;
  const wholeInvoice = (i: Invoice) => i.untouched && !i.credited;
  const valueCands = (o: Order) =>
    orderedInvoices.filter((i) => {
      const days = (i.doc.date.getTime() - o.doc.date.getTime()) / DAY;
      return wholeInvoice(i) && cents(i.doc.net) === cents(o.net) && days >= 0 && days <= cfg.valueWindowDays && !isRejected(o, i);
    });
  for (let changed = true; changed; ) {
    changed = false;
    const candsByOrder = new Map<Order, Invoice[]>();
    const ordersByInvoice = new Map<Invoice, Order[]>();
    for (const o of orderedOrders) {
      if (!wholeOrder(o)) continue;
      const c = valueCands(o);
      candsByOrder.set(o, c);
      for (const i of c) ordersByInvoice.set(i, [...(ordersByInvoice.get(i) ?? []), o]);
    }
    for (const [o, c] of candsByOrder) {
      if (c.length === 1 && (ordersByInvoice.get(c[0])?.length ?? 0) === 1 && wholeInvoice(c[0])) {
        allocateValue(o, c[0], "VALOR");
        changed = true;
      }
    }
  }
  for (const o of orderedOrders) if (wholeOrder(o)) for (const i of valueCands(o)) o.suggestions.add(i.key);

  // 5. fatura = soma exata de 2 a 4 encomendas, combinação única
  for (const i of orderedInvoices) {
    if (!wholeInvoice(i)) continue;
    const pool = orderedOrders
      .filter((o) => {
        const days = (i.doc.date.getTime() - o.doc.date.getTime()) / DAY;
        return wholeOrder(o) && o.suggestions.size === 0 && days >= 0 && days <= cfg.comboWindowDays && !isRejected(o, i) && cents(o.net) < cents(i.doc.net);
      })
      .sort((a, b) => b.doc.date.getTime() - a.doc.date.getTime())
      .slice(0, cfg.comboMaxCandidates);
    const target = cents(i.doc.net);
    const found: Order[][] = [];
    const walk = (start: number, sum: number, pick: Order[]) => {
      if (found.length > 1) return;
      if (sum === target && pick.length >= 2) {
        found.push([...pick]);
        return;
      }
      if (pick.length >= cfg.comboMaxOrders || sum >= target) return;
      for (let k = start; k < pool.length; k++) walk(k + 1, sum + cents(pool[k].net), [...pick, pool[k]]);
    };
    walk(0, 0, []);
    if (found.length === 1) for (const o of found[0]) allocateValue(o, i, "VALOR_COMBINADO");
  }

  // ---------------------------------------------------------------------------
  // Resultado
  // ---------------------------------------------------------------------------
  const invOut = (i: Invoice, method: MatchMethod | "SUGERIDA", value: number, decidedBy?: string | null): OrderInvoiceOut => ({
    docType: i.doc.docType,
    docNumber: i.doc.docNumber,
    date: iso(i.doc.date),
    net: i.doc.net,
    method,
    methodLabel: METHOD_LABEL[method],
    value: r2(value),
    decidedBy: decidedBy ?? null,
  });

  const pendingByArticle: Record<string, number> = {};
  const articleTotals: ReconcileResult["articleTotals"] = new Map();
  const touch = (key: string, l: { articleRef: string | null; articleName: string }) => {
    let a = articleTotals.get(key);
    if (!a) articleTotals.set(key, (a = { ref: l.articleRef, name: l.articleName, ordered: 0, invoiced: 0, orderedValue: 0, invoicedValue: 0, dates: new Set(), invoicedDates: new Set(), lastAt: null }));
    return a;
  };

  const out: OrderOut[] = orders.map((o) => {
    const lines = live(o);
    const qtyLines = lines.filter((l) => l.qty > 0);
    const invoicedValue = o.cancelled ? 0 : Math.min(o.net, orderInvoiced(o));
    const pendingValue = o.cancelled ? 0 : r2(Math.max(0, o.net - invoicedValue));
    const quantity = qtyLines.length ? r3(qtyLines.reduce((a, l) => a + l.qty, 0)) : null;
    const invoicedQty = qtyLines.length ? r3(qtyLines.reduce((a, l) => a + Math.min(l.invQty, l.qty), 0)) : null;
    let status: OrderStatus;
    if (o.cancelled) status = "ANULADA";
    else if (o.net <= 0 && !qtyLines.length) status = o.links.size ? "FATURADA" : "PENDENTE";
    else if (pendingValue <= 0.01 && (!qtyLines.length || qtyLines.every((l) => l.invQty >= l.qty - 1e-6))) status = "FATURADA";
    else if (invoicedValue > 0.01 || (invoicedQty ?? 0) > 0) status = "PARCIAL";
    else status = "PENDENTE";

    const validation = [...o.validation];
    if (status === "PENDENTE" || status === "PARCIAL") {
      if (o.suggestions.size) validation.push("Há fatura(s) com o mesmo valor, sem correspondência única: confirmar qual corresponde.");
      if (o.net <= 0 && !qtyLines.length) validation.push("Encomenda sem valor: não é possível cruzar com faturas pelo valor.");
      const age = (today.getTime() - o.doc.date.getTime()) / DAY;
      if (age > cfg.staleDays && !o.suggestions.size)
        validation.push(`Sem fatura correspondente identificada há ${Math.floor(age)} dias: confirmar se ainda está pendente.`);
    }

    for (const l of o.lines) {
      const a = touch(l.key, l);
      if (l.cancelled || o.cancelled) continue;
      a.ordered = r3(a.ordered + l.qty);
      a.orderedValue = r2(a.orderedValue + l.net);
      a.dates.add(iso(o.doc.date));
      if (!a.lastAt || iso(o.doc.date) > a.lastAt) a.lastAt = iso(o.doc.date);
      const inv = l.qty > 0 ? Math.min(l.invQty, l.qty) : 0;
      if (inv > 0) {
        a.invoiced = r3(a.invoiced + inv);
        a.invoicedValue = r2(a.invoicedValue + (l.net * inv) / l.qty);
        a.invoicedDates.add(iso(o.doc.date));
      }
      const recent = (today.getTime() - o.doc.date.getTime()) / DAY <= cfg.staleDays;
      if (l.qty > inv && recent) pendingByArticle[l.key] = r3((pendingByArticle[l.key] ?? 0) + (l.qty - inv));
    }

    return {
      docType: o.doc.docType,
      docNumber: o.doc.docNumber,
      date: iso(o.doc.date),
      status,
      statusLabel: STATUS_LABEL[status],
      total: r2(o.net),
      invoicedValue: r2(invoicedValue),
      pendingValue,
      quantity,
      invoicedQty,
      pendingQty: quantity != null && invoicedQty != null ? r3(quantity - invoicedQty) : null,
      hasLines: o.lines.length > 0,
      lines: o.lines.map((l) => ({
        lineNo: l.lineNo,
        articleRef: l.articleRef,
        articleName: l.articleName,
        unit: l.unit,
        net: l.net,
        cancelled: l.cancelled || o.cancelled,
        quantity: l.quantity,
        invoicedQty: l.qty > 0 ? r3(Math.min(l.invQty, l.qty)) : null,
        pendingQty: l.qty > 0 && !l.cancelled && !o.cancelled ? r3(Math.max(0, l.qty - l.invQty)) : null,
      })),
      invoices: [...o.links.entries()].map(([k, v]) => invOut(byInvoiceKey.get(k)!, v.method, v.value, v.decidedBy)),
      suggestions: status === "FATURADA" ? [] : [...o.suggestions].map((k) => invOut(byInvoiceKey.get(k)!, "SUGERIDA", 0)),
      validation,
      source: o.doc.source ?? null,
    };
  });

  // faturas com linhas não atribuídas a encomendas (vendas diretas) contam como faturado
  for (const i of invoices) {
    for (const l of i.lines) {
      if (l.remQty <= 0) continue;
      const a = touch(l.key, l);
      a.invoiced = r3(a.invoiced + l.remQty);
      a.invoicedValue = r2(a.invoicedValue + Math.max(0, l.remValue));
      a.invoicedDates.add(iso(i.doc.date));
      a.dates.add(iso(i.doc.date));
      if (!a.lastAt || iso(i.doc.date) > a.lastAt) a.lastAt = iso(i.doc.date);
    }
  }

  out.sort((a, b) => b.date.localeCompare(a.date) || b.docNumber.localeCompare(a.docNumber, "pt", { numeric: true }));
  const pend = out.filter((o) => o.status === "PENDENTE");
  const part = out.filter((o) => o.status === "PARCIAL");
  return {
    orders: out,
    invoices: allInvoices.map((i) => ({
      docType: i.doc.docType,
      docNumber: i.doc.docNumber,
      date: iso(i.doc.date),
      net: i.doc.net,
      allocated: r2(i.doc.net - i.remValue),
      orders: [...i.orders],
      creditedBy: i.credited,
    })),
    summary: {
      pendingCount: pend.length + part.length,
      pendingOnlyCount: pend.length,
      partialCount: part.length,
      pendingValue: r2(pend.reduce((a, o) => a + o.pendingValue, 0)),
      partialPendingValue: r2(part.reduce((a, o) => a + o.pendingValue, 0)),
      validationCount: out.filter((o) => (o.status === "PENDENTE" || o.status === "PARCIAL") && o.validation.length).length,
      validationValue: r2(out.filter((o) => (o.status === "PENDENTE" || o.status === "PARCIAL") && o.validation.length).reduce((a, o) => a + o.pendingValue, 0)),
      deliveredCount: out.filter((o) => o.status === "FATURADA").length,
      cancelledCount: out.filter((o) => o.status === "ANULADA").length,
      unlinkedCreditNotes,
    },
    pendingByArticle,
    articleKey: keyOf,
    articleTotals,
  };
}

// ---------------------------------------------------------------------------
// Carregamento a partir da base de dados (por cliente)
// ---------------------------------------------------------------------------

/**
 * Documentos do cliente: pelo código de cliente; os documentos sem código
 * (ex.: faturas-recibo) só pelo nome exato do cliente.
 */
export async function loadClientDocs(client: { externalId: string; name: string }) {
  const where = {
    OR: [{ clientCode: client.externalId }, { clientCode: null, clientName: { equals: client.name, mode: "insensitive" as const } }],
  };
  const docs = await prisma.salesDocument.findMany({ where, orderBy: { date: "asc" } });
  const keys = docs.map((d) => ({ kind: d.kind, docType: d.docType, docNumber: d.docNumber }));
  const lines = await prisma.salesDocumentLine.findMany({
    where: { OR: [{ clientCode: client.externalId }, ...(keys.length ? keys : [])] },
    orderBy: [{ docNumber: "asc" }, { lineNo: "asc" }],
  });
  const importIds = [...new Set(docs.map((d) => d.importId).concat(lines.map((l) => l.importId)).filter((x): x is string => !!x))];
  const imports = importIds.length ? await prisma.salesImport.findMany({ where: { id: { in: importIds } } }) : [];
  const impById = new Map(imports.map((i) => [i.id, i]));
  const source = (importId: string | null) => {
    const imp = importId ? impById.get(importId) : null;
    return imp ? { filename: imp.filename, importedAt: imp.createdAt.toISOString() } : null;
  };

  const build = (kind: "ENCOMENDAS" | "FATURACAO"): DocIn[] => {
    const map = new Map<string, DocIn>();
    for (const d of docs) {
      if (d.kind !== kind) continue;
      map.set(docKey(d), { docType: d.docType, docNumber: d.docNumber, date: d.date, net: d.net, inTotals: true, lines: [], source: source(d.importId) });
    }
    for (const l of lines) {
      if (l.kind !== kind) continue;
      const k = docKey(l);
      let d = map.get(k);
      if (!d) {
        // só linhas (encomenda anulada, fora dos totais)
        if (l.clientCode !== client.externalId) continue;
        map.set(k, (d = { docType: l.docType, docNumber: l.docNumber, date: l.date, net: 0, inTotals: false, lines: [], source: source(l.importId) }));
      }
      d.lines.push({
        lineNo: l.lineNo,
        articleRef: l.articleRef,
        articleName: l.articleName,
        quantity: l.quantity,
        unit: l.unit,
        unitPrice: l.unitPrice,
        net: l.net,
        status: l.status,
        cancelled: l.cancelled,
        sourceRef: l.sourceRef,
      });
    }
    return [...map.values()];
  };
  return { orders: build("ENCOMENDAS"), invoices: build("FATURACAO") };
}

export async function getClientOrders(client: { externalId: string; name: string }, today = new Date()) {
  const { orders, invoices } = await loadClientDocs(client);
  const decisions = orders.length
    ? await prisma.salesOrderMatch.findMany({
        where: { OR: orders.map((o) => ({ orderDocType: o.docType, orderDocNumber: o.docNumber })) },
      })
    : [];
  return reconcileOrders(orders, invoices, decisions, today);
}
