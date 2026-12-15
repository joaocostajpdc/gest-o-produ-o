// Testes das encomendas da ficha de cliente (2026-12-14): cruzamento
// encomendas ↔ faturas. Correr APENAS contra uma base de dados local de teste
// (o script apaga e cria dados):
//   DATABASE_URL=postgresql://…/ficha_test npx tsx src/scripts/testEncomendasCliente.ts
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { prisma } from "../config/prisma";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { DocIn, LineIn, reconcileOrders } from "../services/clientOrdersService";
import { getSummary, importSalesMap, parseSalesMapXls } from "../services/objetivosService";

if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Recuso correr: DATABASE_URL não é local.");
  process.exit(1);
}

let passed = 0;
async function t(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log("✓", name);
}

const today = new Date("2026-12-14T00:00:00Z");
const d = (n: number) => new Date(today.getTime() - n * 86_400_000);
const line = (ref: string, qty: number, net: number, extra: Partial<LineIn> = {}): LineIn => ({
  lineNo: 1, articleRef: ref, articleName: `Artigo ${ref}`, quantity: qty, unit: "uni", unitPrice: net / qty, net, status: "N", cancelled: false, ...extra,
});
const doc = (docType: string, docNumber: string, daysAgo: number, net: number, lines: LineIn[] = []): DocIn => ({
  docType, docNumber, date: d(daysAgo), net, inTotals: true, lines: lines.map((l, i) => ({ ...l, lineNo: i + 1 })),
});
const enc = (n: string, daysAgo: number, net: number, lines: LineIn[] = []) => doc("Encomenda Cliente", n, daysAgo, net, lines);
const fat = (n: string, daysAgo: number, net: number, lines: LineIn[] = []) => doc("Fatura", n, daysAgo, net, lines);
const byNum = (r: ReturnType<typeof reconcileOrders>, n: string) => r.orders.find((o) => o.docNumber === n)!;

async function pureTests() {
  await t("fatura com referência à encomenda, só parte das quantidades → Parcialmente entregue", () => {
    const r = reconcileOrders(
      [enc("2026/1", 20, 150, [line("A1", 10, 100), line("B2", 5, 50)])],
      [fat("2026/7", 15, 60, [line("A1", 6, 60, { sourceRef: "ECL 2026/1" })])],
      [], today
    );
    const o = byNum(r, "2026/1");
    assert.equal(o.status, "PARCIAL");
    assert.deepEqual([o.quantity, o.invoicedQty, o.pendingQty], [15, 6, 9]);
    assert.equal(o.invoicedValue, 60);
    assert.equal(o.pendingValue, 90);
    assert.equal(o.invoices[0].method, "REFERENCIA");
    assert.equal(r.summary.partialPendingValue, 90);
    assert.equal(r.summary.pendingValue, 0);
  });
  await t("segunda fatura completa as quantidades → Entregue/Faturada", () => {
    const r = reconcileOrders(
      [enc("2026/1", 20, 150, [line("A1", 10, 100), line("B2", 5, 50)])],
      [fat("2026/7", 15, 60, [line("A1", 6, 60, { sourceRef: "2026/1" })]), fat("2026/9", 5, 90, [line("A1", 4, 40, { sourceRef: "2026/1" }), line("B2", 5, 50, { sourceRef: "2026/1" })])],
      [], today
    );
    const o = byNum(r, "2026/1");
    assert.equal(o.status, "FATURADA");
    assert.equal(o.pendingValue, 0);
    assert.equal(o.invoices.length, 2);
    assert.equal(r.summary.pendingCount, 0);
  });
  await t("sem referência: mesmo artigo e quantidades em fatura posterior → faturada por artigos", () => {
    const r = reconcileOrders([enc("2026/2", 10, 40, [line("C3", 4, 40)])], [fat("2026/11", 8, 40, [line("C3", 4, 40)])], [], today);
    assert.equal(byNum(r, "2026/2").status, "FATURADA");
    assert.equal(byNum(r, "2026/2").invoices[0].method, "ARTIGOS");
  });
  await t("fatura anterior à encomenda não conta", () => {
    const r = reconcileOrders([enc("2026/2", 10, 40, [line("C3", 4, 40)])], [fat("2026/3", 30, 40, [line("C3", 4, 40)])], [], today);
    assert.equal(byNum(r, "2026/2").status, "PENDENTE");
  });
  await t("fatura do mesmo cliente com outro valor não marca a encomenda como entregue", () => {
    const r = reconcileOrders([enc("2026/3", 5, 100)], [fat("2026/20", 3, 250)], [], today);
    const o = byNum(r, "2026/3");
    assert.equal(o.status, "PENDENTE");
    assert.equal(o.invoices.length, 0);
    assert.equal(r.summary.pendingValue, 100);
    assert.equal(r.summary.pendingCount, 1);
  });
  await t("só totais: mesmo valor, única hipótese → faturada por valor", () => {
    const r = reconcileOrders([enc("2026/4", 10, 123.45)], [fat("2026/21", 8, 123.45)], [], today);
    assert.equal(byNum(r, "2026/4").status, "FATURADA");
    assert.equal(byNum(r, "2026/4").invoices[0].method, "VALOR");
  });
  await t("duas encomendas com o mesmo valor e uma fatura → ficam pendentes, com sugestão para validar", () => {
    const r = reconcileOrders([enc("2026/5", 10, 80), enc("2026/6", 9, 80)], [fat("2026/22", 5, 80)], [], today);
    for (const n of ["2026/5", "2026/6"]) {
      assert.equal(byNum(r, n).status, "PENDENTE");
      assert.equal(byNum(r, n).suggestions[0].docNumber, "2026/22");
      assert.ok(byNum(r, n).validation.length > 0);
    }
    assert.equal(r.summary.validationCount, 2);
  });
  await t("fatura = soma exata de duas encomendas (única) → ambas faturadas", () => {
    const r = reconcileOrders([enc("2026/7", 12, 30.1), enc("2026/8", 10, 69.9), enc("2026/9", 9, 55)], [fat("2026/23", 5, 100)], [], today);
    assert.equal(byNum(r, "2026/7").status, "FATURADA");
    assert.equal(byNum(r, "2026/8").status, "FATURADA");
    assert.equal(byNum(r, "2026/7").invoices[0].method, "VALOR_COMBINADO");
    assert.equal(byNum(r, "2026/9").status, "PENDENTE");
  });
  await t("nota de crédito que anula a fatura → a encomenda volta a pendente", () => {
    const r = reconcileOrders([enc("2026/10", 10, 75)], [fat("2026/24", 8, 75), doc("Nota de Credito", "2026/2", 6, -75)], [], today);
    assert.equal(byNum(r, "2026/10").status, "PENDENTE");
    assert.equal(r.invoices.find((i) => i.docNumber === "2026/24")?.creditedBy, "Nota de Credito 2026/2");
    assert.equal(r.summary.unlinkedCreditNotes, 0);
  });
  await t("encomenda com todas as linhas anuladas → Anulada, sem valor pendente", () => {
    const o = enc("2026/11", 10, 0, [line("D4", 2, 20, { status: "A", cancelled: true })]);
    o.inTotals = false;
    const r = reconcileOrders([o], [fat("2026/25", 5, 20, [line("D4", 2, 20)])], [], today);
    assert.equal(byNum(r, "2026/11").status, "ANULADA");
    assert.equal(r.summary.cancelledCount, 1);
    assert.equal(r.summary.pendingValue, 0);
  });
  await t("decisões manuais: rejeitar desfaz a correspondência; confirmar aplica a sugestão", () => {
    const rej = reconcileOrders([enc("2026/4", 10, 123.45)], [fat("2026/21", 8, 123.45)], [
      { orderDocType: "Encomenda Cliente", orderDocNumber: "2026/4", invoiceDocType: "Fatura", invoiceDocNumber: "2026/21", decision: "REJEITADA" },
    ], today);
    assert.equal(byNum(rej, "2026/4").status, "PENDENTE");
    const conf = reconcileOrders([enc("2026/5", 10, 80), enc("2026/6", 9, 80)], [fat("2026/22", 5, 80)], [
      { orderDocType: "Encomenda Cliente", orderDocNumber: "2026/6", invoiceDocType: "Fatura", invoiceDocNumber: "2026/22", decision: "CONFIRMADA", userName: "Ana" },
    ], today);
    assert.equal(byNum(conf, "2026/6").status, "FATURADA");
    assert.equal(byNum(conf, "2026/6").invoices[0].method, "CONFIRMADA");
    assert.equal(byNum(conf, "2026/5").status, "PENDENTE");
    assert.equal(byNum(conf, "2026/5").suggestions.length, 0); // a fatura já está usada
  });
  await t("encomenda antiga sem fatura fica pendente e sinalizada para validar", () => {
    const r = reconcileOrders([enc("2026/12", 200, 50)], [], [], today);
    assert.equal(byNum(r, "2026/12").status, "PENDENTE");
    assert.match(byNum(r, "2026/12").validation[0], /200 dias/);
  });
}

async function apiTests() {
  await prisma.salesOrderMatch.deleteMany();
  await prisma.clientOpportunity.deleteMany();
  await prisma.clientNote.deleteMany();
  await prisma.serviceOrder.deleteMany();
  await prisma.salesDocument.deleteMany();
  await prisma.salesDocumentLine.deleteMany();
  await prisma.salesImport.deleteMany();
  await prisma.client.deleteMany();
  await prisma.appSetting.deleteMany({ where: { key: "clientes.comerciais" } });
  await prisma.user.deleteMany({ where: { email: { endsWith: "@teste.local" } } });
  await prisma.featureRelease.upsert({ where: { key: "clientes" }, create: { key: "clientes", released: true }, update: { released: true } });

  const mk = (name: string, role: "ADMINISTRADOR" | "SUPERVISOR") =>
    prisma.user.create({ data: { name, email: `${name.replace(/\W/g, "").toLowerCase()}@teste.local`, passwordHash: "x", role } });
  const [ua, ub] = await Promise.all([mk("Ana Antunes", "SUPERVISOR"), mk("Bruno Bastos", "SUPERVISOR")]);
  const token = (u: { id: string; email: string; name: string; role: any }) => signToken({ id: u.id, email: u.email, name: u.name, role: u.role });
  const [ta, tb] = [token(ua), token(ub)];
  await prisma.appSetting.create({ data: { key: "clientes.comerciais", value: { [ua.id]: [], [ub.id]: [] } } });
  const ca = await prisma.client.create({ data: { externalId: "100", name: "Cliente A", comercial: "Ana Antunes" } });
  await prisma.client.create({ data: { externalId: "200", name: "Cliente B", comercial: "Bruno Bastos" } });

  const xls = (head: string[], rows: string[][]) =>
    Buffer.from(`<table><tr>${head.map((h) => `<td>${h}</td>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`);
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const encHead = ["Data", "Utilizador", "Documento", "Cliente", "Cod.", "Artigo", "Preço Líquido", "Quantidade", "Uni", "Desconto", "Total Líquido", "Estado"];
  const encRows = [
    [day(30), "u", "Encomenda Cliente 2026/101", "(100) Cliente A", "A1", "Perfil A1", "10,00", "10", "uni", "0 %", "100,00", "N"], // parcial
    [day(30), "u", "Encomenda Cliente 2026/101", "(100) Cliente A", "B2", "Perfil B2", "10,00", "5", "uni", "0 %", "50,00", "N"],
    [day(25), "u", "Encomenda Cliente 2026/102", "(100) Cliente A", "C3", "Vedante C3", "5,00", "4", "uni", "0 %", "20,00", "N"], // faturada
    [day(10), "u", "Encomenda Cliente 2026/103", "(100) Cliente A", "A1", "Perfil A1", "10,00", "3", "uni", "0 %", "30,00", "N"], // pendente
    [day(9), "u", "Encomenda Cliente 2026/104", "(100) Cliente A", "D4", "Puxador D4", "7,00", "2", "uni", "0 %", "14,00", "A"], // anulada
    [day(8), "u", "Encomenda Cliente 2026/105", "(200) Cliente B", "A1", "Perfil A1", "10,00", "1", "uni", "0 %", "10,00", "N"],
  ];
  const fatHead = ["Data", "Utilizador", "Documento", "Cliente", "Cod.", "Artigo", "Preço Líquido", "Quantidade", "Uni", "Desconto", "Total Líquido", "Estado", "Doc. Origem"];
  const fatRows = [
    [day(20), "u", "Fatura 2026/501", "(100) Cliente A", "A1", "Perfil A1", "10,00", "6", "uni", "0 %", "60,00", "N", "Encomenda Cliente 2026/101"],
    [day(20), "u", "Fatura 2026/501", "(100) Cliente A", "C3", "Vedante C3", "5,00", "4", "uni", "0 %", "20,00", "N", ""],
    [day(5), "u", "Fatura 2026/502", "(100) Cliente A", "Z9", "Venda direta Z9", "8,00", "1", "uni", "0 %", "8,00", "N", ""],
    [day(4), "u", "Nota de Credito 2026/9", "(100) Cliente A", "Z9", "Venda direta Z9", "8,00", "1", "uni", "0 %", "8,00", "N", "Fatura 2026/502"],
  ];

  await t("importar relatórios XLS de encomendas e de faturas (tipo detetado), repetido sem duplicar", async () => {
    for (let k = 0; k < 2; k++) {
      await importSalesMap("ENCOMENDAS", parseSalesMapXls(xls(encHead, encRows)), "enc.xls");
      const fm = parseSalesMapXls(xls(fatHead, fatRows));
      await importSalesMap("FATURACAO", fm, "fat.xls");
    }
    assert.equal(await prisma.salesDocument.count({ where: { kind: "ENCOMENDAS" } }), 4); // a anulada fica fora dos totais
    assert.equal(await prisma.salesDocument.count({ where: { kind: "FATURACAO" } }), 3);
    assert.equal(await prisma.salesDocumentLine.count({ where: { kind: "FATURACAO" } }), 4);
    assert.equal((await prisma.salesDocument.findFirst({ where: { docNumber: "2026/9" } }))?.net, -8); // NC a menos
    const l = await prisma.salesDocumentLine.findFirst({ where: { docNumber: "2026/501", lineNo: 1 } });
    assert.equal(l?.sourceRef, "Encomenda Cliente 2026/101");
  });

  await t("totais de Objetivos continuam a ser a soma dos documentos (sem duplicar)", async () => {
    const now = new Date();
    const s = await getSummary("ANO", now.getUTCFullYear(), 1);
    // encomendas: 150 + 20 + 30 + 10 (a anulada não conta); faturação: 80 + 8 - 8
    if (new Date(Date.now() - 30 * 86_400_000).getUTCFullYear() === now.getUTCFullYear()) {
      assert.equal(s.encomendas.total, 210);
      assert.equal(s.faturacao.total, 80);
    }
  });

  const app = createApp();
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/clients`;
  const call = async (tk: string, path: string, init: RequestInit = {}) => {
    const r = await fetch(base + path, { ...init, headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json" } });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  try {
    await t("ficha: pendente, parcial, faturada e anulada, com faturas associadas", async () => {
      const r = await call(ta, `/comercial/${ca.id}/encomendas`);
      assert.equal(r.status, 200);
      const o = (n: string) => r.body.orders.find((x: any) => x.docNumber === n);
      assert.equal(o("2026/101").status, "PARCIAL");
      assert.deepEqual([o("2026/101").quantity, o("2026/101").invoicedQty, o("2026/101").pendingQty, o("2026/101").pendingValue], [15, 6, 9, 90]);
      assert.equal(o("2026/101").invoices[0].docNumber, "2026/501");
      assert.equal(o("2026/101").source.filename, "enc.xls");
      assert.equal(o("2026/102").status, "FATURADA");
      assert.equal(o("2026/103").status, "PENDENTE");
      assert.equal(o("2026/104").status, "ANULADA");
      assert.equal(o("2026/105"), undefined); // outro cliente
      assert.deepEqual(
        [r.body.summary.pendingCount, r.body.summary.pendingValue, r.body.summary.partialPendingValue],
        [2, 30, 90]
      );
    });
    await t("valores: pendentes separados do faturado", async () => {
      const r = await call(ta, `/comercial/${ca.id}/valores?meses=3`);
      assert.equal(r.body.total, 80);
      assert.equal(r.body.encomendasPendentes.pendingValue, 30);
      assert.equal(r.body.encomendasPendentes.partialPendingValue, 90);
      assert.equal(r.body.encomendasPendentes.pendingCount, 2);
    });
    await t("material regular: encomendado vs faturado por artigo", async () => {
      const r = await call(ta, `/comercial/${ca.id}/material-regular`);
      const a = (ref: string) => r.body.items.find((i: any) => i.articleRef === ref);
      assert.deepEqual([a("A1").orderedQty, a("A1").invoicedQty, a("A1").origin], [13, 6, "ENCOMENDADO_FATURADO"]);
      assert.equal(a("Z9"), undefined); // fatura anulada pela nota de crédito
      assert.equal(a("D4"), undefined); // anulada não conta
      assert.equal(a("C3").invoicedValue, 20);
    });
    await t("confirmar e desfazer correspondência; outro comercial não acede", async () => {
      const body = { orderDocType: "Encomenda Cliente", orderDocNumber: "2026/103", invoiceDocType: "Fatura", invoiceDocNumber: "2026/501", decision: "CONFIRMADA" };
      assert.equal((await call(tb, `/comercial/${ca.id}/encomendas`)).status, 404);
      assert.equal((await call(tb, `/comercial/${ca.id}/encomendas/correspondencia`, { method: "POST", body: JSON.stringify(body) })).status, 404);
      const bad = await call(ta, `/comercial/${ca.id}/encomendas/correspondencia`, { method: "POST", body: JSON.stringify({ ...body, orderDocNumber: "2026/105" }) });
      assert.equal(bad.status, 404); // encomenda de outro cliente
      const r = await call(ta, `/comercial/${ca.id}/encomendas/correspondencia`, { method: "POST", body: JSON.stringify(body) });
      assert.equal(r.status, 200);
      // a fatura 501 já tinha as quantidades de A1 atribuídas à 2026/101: só fica o que resta
      const o103 = r.body.orders.find((x: any) => x.docNumber === "2026/103");
      assert.equal(o103.invoices[0].method, "CONFIRMADA");
      assert.equal(await prisma.salesOrderMatch.count(), 1);
      const undo = await call(ta, `/comercial/${ca.id}/encomendas/correspondencia`, { method: "POST", body: JSON.stringify({ ...body, decision: null }) });
      assert.equal(undo.body.orders.find((x: any) => x.docNumber === "2026/103").status, "PENDENTE");
      assert.equal(await prisma.salesOrderMatch.count(), 0);
    });
  } finally {
    server.close();
  }
}

(async () => {
  await pureTests();
  await apiTests();
  console.log(`\n${passed} testes passaram.`);
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
