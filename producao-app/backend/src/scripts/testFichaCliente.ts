// Testes da Ficha de Cliente (2026-12-11). Correr APENAS contra uma base de
// dados local de teste — o script apaga e cria dados:
//   DATABASE_URL=postgresql://…/ficha_test npx tsx src/scripts/testFichaCliente.ts
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { prisma } from "../config/prisma";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { analyzePurchasePatterns, PurchaseLine } from "../services/clientPurchasePatterns";
import { analyzeClientOrders } from "../services/clientOpportunities";
import { importSalesMap, parseSalesMapXls } from "../services/objetivosService";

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

// ---------------------------------------------------------------------------
// 1. Padrões de compra (puro)
// ---------------------------------------------------------------------------
const today = new Date("2026-12-11T00:00:00Z");
const daysAgo = (n: number) => new Date(today.getTime() - n * 86_400_000);
const monthly = (lastDaysAgo: number, n = 5, qty = 4): PurchaseLine[] =>
  Array.from({ length: n }, (_, i) => ({ articleKey: "COLA", articleName: "Cola Veda", date: daysAgo(lastDaysAgo + i * 30), quantity: qty }));

async function patternTests() {
  await t("compras regulares → Regular", () => {
    const [p] = analyzePurchasePatterns(monthly(5), { today });
    assert.equal(p.status, "REGULAR");
    assert.equal(p.habitualQuantity, 4);
    assert.equal(p.habitualIntervalDays, 30);
  });
  await t("dentro dos últimos 20% → Compra próxima", () => {
    assert.equal(analyzePurchasePatterns(monthly(26), { today })[0].status, "COMPRA_PROXIMA");
  });
  await t("dentro da tolerância não alerta", () => {
    assert.equal(analyzePurchasePatterns(monthly(35), { today })[0].status, "COMPRA_PROXIMA");
  });
  await t("compras em atraso → Em atraso", () => {
    const [p] = analyzePurchasePatterns(monthly(40), { today });
    assert.equal(p.status, "EM_ATRASO");
    assert.equal(p.daysLate, 10);
  });
  await t("atraso > 150% → Atraso significativo", () => {
    assert.equal(analyzePurchasePatterns(monthly(50), { today })[0].status, "ATRASO_SIGNIFICATIVO");
  });
  await t("encomenda pendente suficiente → sem alerta", () => {
    assert.equal(analyzePurchasePatterns(monthly(50), { today, pendingByArticle: { COLA: 4 } })[0].status, "ENCOMENDA_PENDENTE");
  });
  await t("encomenda pendente insuficiente mantém alerta", () => {
    assert.equal(analyzePurchasePatterns(monthly(50), { today, pendingByArticle: { COLA: 1 } })[0].status, "ATRASO_SIGNIFICATIVO");
  });
  await t("menos de 3 datas → Dados insuficientes", () => {
    assert.equal(analyzePurchasePatterns(monthly(60, 2), { today })[0].status, "DADOS_INSUFICIENTES");
  });
  await t("compras irregulares → Dados insuficientes", () => {
    const lines = [5, 12, 100, 110, 300].map((d) => ({ articleKey: "X", articleName: "X", date: daysAgo(d), quantity: 1 }));
    assert.equal(analyzePurchasePatterns(lines, { today })[0].status, "DADOS_INSUFICIENTES");
  });
  await t("anulados excluídos e devoluções descontadas", () => {
    const lines: PurchaseLine[] = [
      ...monthly(40, 3),
      { articleKey: "COLA", articleName: "Cola Veda", date: daysAgo(10), quantity: 4, cancelled: true },
      { articleKey: "COLA", articleName: "Cola Veda", date: daysAgo(40), quantity: -4 },
    ];
    // a compra de há 40 dias foi devolvida e a de há 10 dias anulada: restam 2 datas
    assert.equal(analyzePurchasePatterns(lines, { today })[0].status, "DADOS_INSUFICIENTES");
  });
  await t("ordenação: atrasados primeiro", () => {
    const lines = [...monthly(5).map((l) => ({ ...l, articleKey: "A", articleName: "A" })), ...monthly(50)];
    assert.deepEqual(analyzePurchasePatterns(lines, { today }).map((p) => p.articleKey), ["COLA", "A"]);
  });
}

// Oportunidades por cliente, só com totais de encomendas (puro)
async function clientOppTests() {
  const orders = (days: number[], net = 1000) => days.map((d) => ({ date: daysAgo(d), net }));
  const reasons = (o: { date: Date; net: number }[]) => analyzeClientOrders(o, today)?.reasons ?? [];
  await t("cliente dentro do ritmo → sem oportunidade", () => assert.deepEqual(reasons(orders([5, 35, 65, 95])), []));
  await t("cliente passou o intervalo habitual → Atrasado", () => {
    const o = analyzeClientOrders(orders([50, 80, 110, 140]), today)!;
    assert.deepEqual(o.reasons, ["ATRASADO"]);
    assert.equal(o.valueAtStake, 1000);
    assert.equal(o.daysSince, 50);
  });
  await t("menos 30% do que no ano anterior → Em quebra, com a diferença", () => {
    const o = analyzeClientOrders([...orders([5, 35, 65], 100), ...orders([370, 400], 1000)], today)!;
    assert.deepEqual(o.reasons, ["QUEBRA"]);
    assert.equal(o.valueAtStake, 1700);
  });
  await t("quebra ignora valores pequenos e descidas ligeiras", () => {
    assert.deepEqual(reasons([...orders([5, 35, 65], 10), ...orders([370], 400)]), []);
    assert.deepEqual(reasons([...orders([5, 35, 65], 250), ...orders([370], 1000)]), []);
  });
  await t("compras irregulares e 60 dias sem encomendar → Parado", () => {
    assert.deepEqual(reasons(orders([70, 75, 180, 190, 330])), ["PARADO"]);
    assert.deepEqual(reasons(orders([50, 55, 180, 190, 330])), []);
  });
  await t("sem encomendas → sem oportunidade", () => assert.equal(analyzeClientOrders([], today), null));
}

// ---------------------------------------------------------------------------
// 2. API — restrição comercial/cliente
// ---------------------------------------------------------------------------
async function apiTests() {
  await prisma.clientOpportunity.deleteMany();
  await prisma.clientNote.deleteMany();
  await prisma.serviceOrder.deleteMany();
  await prisma.salesDocument.deleteMany();
  await prisma.salesDocumentLine.deleteMany();
  await prisma.salesImport.deleteMany();
  await prisma.orcamento.deleteMany({ where: { id: { startsWith: "teste-" } } });
  await prisma.client.deleteMany();
  await prisma.appSetting.deleteMany({ where: { key: "clientes.comerciais" } });
  await prisma.user.deleteMany({ where: { email: { endsWith: "@teste.local" } } });
  await prisma.featureRelease.upsert({ where: { key: "clientes" }, create: { key: "clientes", released: true }, update: { released: true } });

  const mk = (name: string, role: "ADMINISTRADOR" | "SUPERVISOR" | "OPERARIO") =>
    prisma.user.create({ data: { name, email: `${name.replace(/\W/g, "").toLowerCase()}@teste.local`, passwordHash: "x", role } });
  const [ua, ub, adm] = await Promise.all([mk("Ana Antunes", "SUPERVISOR"), mk("Bruno Bastos", "OPERARIO"), mk("Admin", "ADMINISTRADOR")]);
  const token = (u: { id: string; email: string; name: string; role: any }) => signToken({ id: u.id, email: u.email, name: u.name, role: u.role });
  const [ta, tb, tadm] = [token(ua), token(ub), token(adm)];
  const prod = await mk("Carlos Produção", "SUPERVISOR"); // só produção: não marcado como comercial
  const tprod = token(prod);
  const setMap = (value: Record<string, string[]>) =>
    prisma.appSetting.upsert({ where: { key: "clientes.comerciais" }, create: { key: "clientes.comerciais", value }, update: { value } });
  // A e B marcados como comerciais; carteira pelo próprio nome (correspondência inequívoca)
  const baseMap = { [ua.id]: [] as string[], [ub.id]: [] as string[] };
  await setMap(baseMap);

  const ca = await prisma.client.create({ data: { externalId: "100", name: "Cliente A", comercial: "ANA ANTUNES", taxNumber: "PT 501 000 001" } });
  const cb = await prisma.client.create({ data: { externalId: "200", name: "Cliente B", comercial: "Bruno Bastos", taxNumber: "502000002" } });
  const product = await prisma.product.create({ data: { externalId: `P-${Date.now()}`, name: "Portão" } as any });
  const day = 86_400_000;
  await prisma.serviceOrder.create({ data: { externalId: `OS-A1-${Date.now()}`, clientId: ca.id, productId: product.id, status: "EM_PRODUCAO", deadlineAt: new Date(Date.now() + 10 * day) } });
  await prisma.serviceOrder.create({ data: { externalId: `OS-A2-${Date.now()}`, clientId: ca.id, productId: product.id, status: "SUSPENSA", deadlineAt: new Date(Date.now() - 2 * day) } });
  await prisma.serviceOrder.create({ data: { externalId: `OS-A3-${Date.now()}`, clientId: ca.id, productId: product.id, status: "CONCLUIDA" } });
  const osB = await prisma.serviceOrder.create({ data: { externalId: `OS-B1-${Date.now()}`, clientId: cb.id, productId: product.id, status: "NAO_INICIADA" } });
  await prisma.salesDocument.createMany({
    data: [
      { kind: "FATURACAO", docType: "Fatura", docNumber: "T/1", date: new Date(), clientCode: "100", clientName: "Cliente A", gross: 123, net: 100, tax: 23, total: 123 },
      { kind: "FATURACAO", docType: "Nota de crédito", docNumber: "T/2", date: new Date(), clientCode: "100", clientName: "Cliente A", gross: -24.6, net: -20, tax: -4.6, total: -24.6 },
      { kind: "FATURACAO", docType: "Fatura", docNumber: "T/3", date: new Date(), clientCode: "200", clientName: "Cliente B", gross: 615, net: 500, tax: 115, total: 615 },
    ],
  });

  await prisma.orcamento.create({ data: { id: "teste-1", data: { num: "ORC 1", estado: "Aceite", cliente: { nif: "501000001" }, totais: { base: 250, total: 307.5 } } } });
  await prisma.orcamento.create({ data: { id: "teste-2", data: { num: "ORC 2", cliente: { nif: "502000002" } } } });

  const app = createApp();
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/clients`;
  const call = async (tk: string, path: string, init: RequestInit = {}) => {
    const r = await fetch(base + path, { ...init, headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json" } });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };

  try {
    await t("comercial A só lista os seus clientes", async () => {
      const r = await call(ta, "/comercial");
      assert.deepEqual(r.body.map((c: any) => c.id), [ca.id]);
      const f = await call(ta, `/comercial?comercial=${encodeURIComponent("Bruno Bastos")}`);
      assert.equal(f.body.length, 0);
    });
    await t("admin vê todos os clientes", async () => {
      assert.equal((await call(tadm, "/comercial")).body.length, 2);
    });
    await t("filtros e analytics só com os clientes do comercial", async () => {
      assert.deepEqual((await call(ta, "/comercial/meta")).body.comerciais, ["ANA ANTUNES"]);
      const an = (await call(tb, "/comercial/analytics?periodo=tudo")).body;
      assert.equal(an.kpis.totalOSGlobal, 1); // só a OS do cliente B (há 4 no total)
      assert.deepEqual(an.porCliente.map((r: any) => r.clientId), [cb.id]);
    });
    for (const path of ["", "/atividade", "/valores?meses=3", "/notas", "/material-regular"]) {
      await t(`API direta: A não acede a /comercial/:idB${path} (404)`, async () => {
        assert.equal((await call(ta, `/comercial/${cb.id}${path}`)).status, 404);
      });
    }
    await t("A não cria notas no cliente de B", async () => {
      const r = await call(ta, `/comercial/${cb.id}/notas`, { method: "POST", body: JSON.stringify({ content: "x" }) });
      assert.equal(r.status, 404);
      assert.equal(await prisma.clientNote.count({ where: { clientId: cb.id } }), 0);
    });
    await t("atividade: OS pendentes, faturas e orçamentos do próprio cliente", async () => {
      const r = await call(ta, `/comercial/${ca.id}/atividade`);
      assert.equal(r.status, 200);
      // O.S. pendentes: só NAO_INICIADA/EM_PRODUCAO/SUSPENSA, atrasada primeiro
      assert.deepEqual(r.body.osPendentes.map((o: any) => o.status), ["SUSPENSA", "EM_PRODUCAO"]);
      assert.equal(r.body.osPendentes[0].overdue, true);
      assert.equal(r.body.osPendentes[0].priority, "PRAZO_ULTRAPASSADO");
      assert.equal(r.body.encomendasPendentes, undefined); // passou para /encomendas (2026-12-14)
      assert.equal(r.body.faturas.length, 2);
      assert.deepEqual(r.body.orcamentos.map((o: any) => [o.num, o.base]), [["ORC 1", 250]]);
    });
    await t("gráfico: faturação líquida com notas de crédito", async () => {
      const r = await call(ta, `/comercial/${ca.id}/valores?meses=3`);
      assert.equal(r.body.total, 80);
      assert.equal(r.body.mensal.length, 3);
    });
    await t("notas: criar, fixar, editar e eliminar", async () => {
      const c = await call(ta, `/comercial/${ca.id}/notas`, { method: "POST", body: JSON.stringify({ content: "Liga às 2as" }) });
      assert.equal(c.status, 201);
      const id = c.body.id;
      assert.equal((await call(ta, `/comercial/${ca.id}/notas/${id}`, { method: "PATCH", body: JSON.stringify({ pinned: true }) })).body.pinned, true);
      assert.equal((await call(ta, `/comercial/${ca.id}/notas/${id}`, { method: "PATCH", body: JSON.stringify({ content: "Liga às 3as" }) })).body.content, "Liga às 3as");
      // nota de A acedida através do id de cliente de B → 404
      assert.equal((await call(tb, `/comercial/${cb.id}/notas/${id}`, { method: "DELETE" })).status, 404);
      assert.equal((await call(ta, `/comercial/${ca.id}/notas/${id}`, { method: "DELETE" })).status, 204);
    });
    await t("documentos: anexar, listar, descarregar e eliminar, só na carteira", async () => {
      const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 255, 10]);
      const send = (tk: string, clientId: string, body: Buffer) =>
        fetch(`${base}/comercial/${clientId}/documentos?name=${encodeURIComponent("Ficha de abertura – ção.pdf")}&type=application/pdf`, {
          method: "POST", body: new Uint8Array(body), headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/octet-stream" },
        });
      const created = await send(ta, ca.id, bytes);
      assert.equal(created.status, 201);
      const { id } = (await created.json()) as { id: string };
      assert.equal((await send(ta, cb.id, bytes)).status, 404);
      assert.equal((await send(ta, ca.id, Buffer.alloc(0))).status, 400);
      const list = await call(ta, `/comercial/${ca.id}/documentos`);
      assert.deepEqual(list.body.map((f: any) => [f.filename, f.size, f.data]), [["Ficha de abertura – ção.pdf", bytes.length, undefined]]);
      const get = (tk: string, clientId: string) => fetch(`${base}/comercial/${clientId}/documentos/${id}`, { headers: { Authorization: `Bearer ${tk}` } });
      const file = await get(ta, ca.id);
      assert.equal(file.headers.get("content-type"), "application/pdf");
      assert.ok(Buffer.from(await file.arrayBuffer()).equals(bytes));
      assert.equal((await get(tb, ca.id)).status, 404);
      assert.equal((await get(tb, cb.id)).status, 404); // id de A através do cliente de B
      assert.equal((await call(tb, `/comercial/${ca.id}/documentos`)).status, 404);
      assert.equal((await call(tb, `/comercial/${cb.id}/documentos/${id}`, { method: "DELETE" })).status, 404);
      const byAdmin = (await (await send(tadm, ca.id, bytes)).json()) as { id: string };
      assert.equal((await call(ta, `/comercial/${ca.id}/documentos/${byAdmin.id}`, { method: "DELETE" })).status, 403);
      for (const f of [id, byAdmin.id]) assert.equal((await call(tadm, `/comercial/${ca.id}/documentos/${f}`, { method: "DELETE" })).status, 204);
      assert.equal(await prisma.clientFile.count({ where: { clientId: ca.id } }), 0);
    });
    await t("material regular: sem linhas importadas devolve a limitação, sem inventar", async () => {
      const r = await call(ta, `/comercial/${ca.id}/material-regular`);
      assert.equal(r.body.available, false);
      assert.equal(r.body.items.length, 0);
    });
    await t("oportunidades: cada comercial só vê as dos seus clientes", async () => {
      const exp = new Date(Date.now() - 10 * 86_400_000);
      const ob = await prisma.clientOpportunity.create({ data: { clientId: cb.id, articleKey: "COLA", articleName: "Cola Veda", lastPurchaseAt: new Date("2026-10-01"), expectedAt: exp } });
      await prisma.clientOpportunity.create({ data: { clientId: ca.id, articleKey: "COLA", articleName: "Cola Veda", lastPurchaseAt: new Date("2026-10-01"), expectedAt: exp } });
      const la = (await call(ta, "/comercial/oportunidades")).body.items;
      assert.deepEqual(la.map((o: any) => o.clientId), [ca.id]);
      assert.equal((await call(ta, `/comercial/oportunidades/${ob.id}`, { method: "PATCH", body: JSON.stringify({ action: "contactado" }) })).status, 404);
      const okB = await call(tb, `/comercial/oportunidades/${ob.id}`, { method: "PATCH", body: JSON.stringify({ action: "adiar", notes: "Ligar em janeiro" }) });
      assert.equal(okB.body.status, "ADIADA");
      assert.equal((await call(tb, "/comercial/oportunidades")).body.items.length, 0); // adiada fica escondida
    });
    await t("oportunidades por cliente: carteira, seguimento e nova encomenda", async () => {
      const mkOrder = (code: string, n: number, i: number) => ({
        kind: "ENCOMENDAS", docType: "Encomenda Cliente", docNumber: `OPP/${code}/${i}`, date: new Date(Date.now() - n * day),
        clientCode: code, clientName: code, gross: 1230, net: 1000, tax: 230, total: 1230,
      });
      // um terceiro cliente, sem ficha, define a data até à qual há encomendas
      await prisma.salesDocument.createMany({
        data: [mkOrder("999", 0, 0), ...["100", "200"].flatMap((c) => [50, 80, 110, 140].map((n, i) => mkOrder(c, n, i)))],
      });
      const get = async (tk: string) => (await call(tk, "/comercial/oportunidades")).body;
      const a = await get(ta);
      assert.deepEqual(a.clientes.map((o: any) => [o.clientId, o.reasons]), [[ca.id, ["ATRASADO"]]]);
      assert.ok(a.items.every((o: any) => o.articleKey !== "cliente"));
      assert.ok(!/este cliente/.test(a.limitations.join()));
      assert.equal((await get(tadm)).clientes.length, 2);
      const id = a.clientes[0].id;
      assert.equal((await call(tb, `/comercial/oportunidades/${id}`, { method: "PATCH", body: JSON.stringify({ action: "contactado" }) })).status, 404);
      await call(ta, `/comercial/oportunidades/${id}`, { method: "PATCH", body: JSON.stringify({ action: "contactado", notes: "Liga em janeiro" }) });
      const again = (await get(ta)).clientes;
      assert.deepEqual(again.map((o: any) => [o.id, o.status, o.notes]), [[id, "CONTACTADA", "Liga em janeiro"]]);
      await call(ta, `/comercial/oportunidades/${id}`, { method: "PATCH", body: JSON.stringify({ action: "adiar" }) });
      assert.equal((await get(ta)).clientes.length, 0);
      await prisma.salesDocument.create({ data: mkOrder("100", 0, 9) });
      assert.equal((await get(ta)).clientes.length, 0);
      assert.equal((await prisma.clientOpportunity.findUniqueOrThrow({ where: { id } })).status, "RESOLVIDA");
      await prisma.salesDocument.deleteMany({ where: { docNumber: { startsWith: "OPP/" } } });
      await prisma.clientOpportunity.deleteMany({ where: { articleKey: "cliente" } });
    });
    await t("O.S.: comercial não abre nem lista OS de outro cliente; admin mantém acesso", async () => {
      const os = (tk: string, path: string) => fetch(base.replace("/clients", "/service-orders") + path, { headers: { Authorization: `Bearer ${tk}` } });
      assert.equal((await os(ta, `/${osB.id}`)).status, 404);
      assert.equal((await os(ta, `/${osB.id}/history`)).status, 404);
      assert.equal((await os(tb, `/${osB.id}`)).status, 200);
      assert.equal((await os(tadm, `/${osB.id}`)).status, 200);
      const list = await (await os(ta, "/")).json();
      const ids = (Array.isArray(list) ? list : list.items ?? list.orders ?? []).map((o: any) => o.clientId ?? o.client?.id);
      assert.ok(ids.length > 0 && ids.every((c: string) => c === ca.id), "lista de OS só com clientes de A");
    });
    await t("mudança de atribuição do cliente transfere o acesso", async () => {
      await prisma.client.update({ where: { id: cb.id }, data: { comercial: "Ana Antunes" } });
      assert.equal((await call(ta, `/comercial/${cb.id}/atividade`)).status, 200);
      assert.equal((await call(tb, `/comercial/${cb.id}/atividade`)).status, 404);
      assert.equal((await call(tb, "/comercial")).body.length, 0);
    });
    await t("SUPERVISOR não vê todos; sem '*' para não-administradores", async () => {
      assert.equal((await call(ta, "/comercial/atribuicoes")).status, 403);
      const bad = await call(tadm, "/comercial/atribuicoes", { method: "PUT", body: JSON.stringify({ map: { [ua.id]: ["*"] } }) });
      assert.equal(bad.status, 400);
      // mesmo gravado diretamente, "*" é ignorado
      await setMap({ [ua.id]: ["*"], [ub.id]: [] });
      assert.equal((await call(ta, "/comercial")).body.length, 2); // "*" ignorado → só pelo nome (A tem os 2 clientes nesta altura)
      await setMap({ [ua.id]: ["*", "nome inexistente"], [ub.id]: [] });
      assert.equal((await call(ta, "/comercial")).body.length, 0);
      await setMap(baseMap);
    });
    await t("nome atribuído a dois utilizadores é recusado", async () => {
      const r = await call(tadm, "/comercial/atribuicoes", { method: "PUT", body: JSON.stringify({ map: { [ua.id]: ["Ana Antunes"], [ub.id]: ["ANA ANTUNES"] } }) });
      assert.equal(r.status, 400);
    });
    await t("utilizadores com o mesmo nome: sem correspondência segura, sem acesso", async () => {
      const dup = await mk("Ana  Antúnes", "OPERARIO");
      assert.equal((await call(ta, "/comercial")).body.length, 0);
      assert.equal((await call(token(dup), "/comercial")).body.length, 0);
      await prisma.user.delete({ where: { id: dup.id } });
      assert.equal((await call(ta, "/comercial")).body.length, 2);
    });
    await t("atribuição explícita pelo administrador substitui a do nome", async () => {
      const r = await call(tadm, "/comercial/atribuicoes", { method: "PUT", body: JSON.stringify({ map: { [ub.id]: ["ana antunes"] } }) });
      assert.equal(r.status, 200);
      assert.equal((await call(tb, "/comercial")).body.length, 2);
      assert.equal((await call(ta, "/comercial")).body.length, 0); // nome agora é de B
      await setMap(baseMap);
    });
    await t("utilizador não marcado como comercial: sem carteira, permissões de produção intactas", async () => {
      assert.equal((await call(tprod, "/comercial")).body.length, 0);
      assert.equal((await call(tprod, `/comercial/${ca.id}/atividade`)).status, 404);
      const os = (tk: string, path: string) => fetch(base.replace("/clients", "/service-orders") + path, { headers: { Authorization: `Bearer ${tk}` } });
      assert.equal((await os(tprod, `/${osB.id}`)).status, 200);
      assert.equal((await (await os(tprod, "/pending-summary")).json()).length, 2); // NAO_INICIADA + EM_PRODUCAO de A e B
      assert.equal((await call(tprod, "")).body.length, 2); // lista simples para filtros de OS
    });
    await t("comercial: todos os endpoints de OS limitados à carteira", async () => {
      const api = (tk: string, path: string, init: RequestInit = {}) =>
        fetch(base.replace("/clients", "") + path, { ...init, headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json" } });
      await prisma.client.update({ where: { id: cb.id }, data: { comercial: "Bruno Bastos" } });
      const summary = await (await api(ta, "/service-orders/pending-summary")).json();
      assert.ok(summary.length > 0 && summary.every((o: any) => o.client.name === "Cliente A"));
      for (const p of ["", "/history", "/pdf", "/label-barcode"]) assert.equal((await api(ta, `/service-orders/${osB.id}${p}`)).status, 404, p);
      assert.equal((await api(ta, `/service-orders/${osB.id}/start`, { method: "POST" })).status, 404);
      assert.equal((await api(ta, "/service-orders/import", { method: "POST", body: "{}" })).status, 403);
      for (const p of ["/reports/service-orders", "/relatorios/producao", "/planeamento", "/cut-plans", "/glass-orders", "/lacagem-guias/x"])
        assert.equal((await api(ta, p)).status, 403, p);
      assert.notEqual((await api(tadm, "/reports/service-orders")).status, 403);
      const simple = (await call(ta, "")).body;
      assert.deepEqual(simple.map((c: any) => c.id), [ca.id]);
    });
    await t("condições de pagamento: só o administrador edita", async () => {
      const body = (v: unknown) => ({ method: "PATCH", body: JSON.stringify({ paymentTerms: v }) });
      assert.equal((await call(ta, `/comercial/${ca.id}/condicoes`, body("30 dias"))).status, 403);
      const ok = await call(tadm, `/comercial/${ca.id}/condicoes`, body("  30 dias  "));
      assert.equal(ok.body.paymentTerms, "30 dias");
      assert.equal((await call(ta, "/comercial")).body.find((c: any) => c.id === ca.id).paymentTerms, "30 dias");
      assert.equal((await call(tadm, `/comercial/${ca.id}/condicoes`, body(""))).body.paymentTerms, null);
      assert.equal((await call(tadm, `/comercial/${ca.id}/condicoes`, body(5))).status, 400);
    });
    await t("dados do cliente: só o administrador edita, retirar/repor da lista", async () => {
      const patch = (tok: string, b: unknown) => call(tok, `/comercial/${ca.id}/dados`, { method: "PATCH", body: JSON.stringify(b) });
      assert.equal((await patch(ta, { email: "x@y.pt" })).status, 403);
      const ok = await patch(tadm, { email: " novo@cliente.pt ", phone: "", zone: "Braga", creditlimit: "1 500,5", whatsappactive: true });
      assert.equal(ok.status, 200);
      assert.equal(ok.body.email, "novo@cliente.pt");
      assert.equal(ok.body.phone, null);
      assert.equal(ok.body.zone, "Braga");
      assert.equal(Number(ok.body.creditlimit), 1500.5);
      assert.equal(ok.body.whatsappactive, true);
      assert.equal(ok.body.paymentTerms, null); // campo não enviado fica igual
      assert.equal((await patch(tadm, { email: "invalido" })).status, 400);
      assert.equal((await patch(tadm, { creditlimit: "-3" })).status, 400);
      assert.equal((await patch(tadm, { status: 5 })).status, 400);
      assert.equal((await patch(tadm, { creditlimit: null })).body.creditlimit, null);
      // retirar: sai da lista (admin e comercial) e das oportunidades; histórico e ficha mantêm-se
      assert.ok((await patch(tadm, { archived: true })).body.archivedAt);
      assert.ok(!(await call(tadm, "/comercial")).body.some((c: any) => c.id === ca.id));
      assert.ok(!(await call(ta, "/comercial")).body.some((c: any) => c.id === ca.id));
      assert.ok((await call(tadm, "/comercial?retirados=1")).body.some((c: any) => c.id === ca.id));
      assert.ok(!(await call(ta, "/comercial?retirados=1")).body.some((c: any) => c.id === ca.id));
      assert.equal((await call(ta, `/comercial/${ca.id}/atividade`)).status, 200);
      assert.equal((await patch(tadm, { archived: false })).body.archivedAt, null);
      assert.ok((await call(ta, "/comercial")).body.some((c: any) => c.id === ca.id));
      // outro cliente fora da carteira continua protegido
      assert.equal((await call(ta, `/comercial/${cb.id}/dados`, { method: "PATCH", body: "{}" })).status, 403);
    });
    await t("ecrã de atribuições: estado por utilizador", async () => {
      const r = (await call(tadm, "/comercial/atribuicoes")).body;
      const a = r.users.find((u: any) => u.id === ua.id);
      assert.equal(a.comercial, true);
      assert.equal(a.source, "nome");
      assert.equal(a.clients, 1);
      assert.equal(r.users.find((u: any) => u.id === prod.id).comercial, false);
      assert.equal((await call(tadm, "/comercial/atribuicoes", { method: "PUT", body: JSON.stringify({ map: { [adm.id]: [] } }) })).status, 400);
    });
    await t("linhas de artigos: importação sem duplicar e sem alterar totais", async () => {
      const xls = (rows: string[][]) =>
        Buffer.from(`<table><tr><td>Data</td><td>Utilizador</td><td>Documento</td><td>Cliente</td><td>Cod.</td><td>Artigo</td><td>Preço Líquido</td><td>Quantidade</td><td>Uni</td><td>Desconto</td><td>Total Líquido</td><td>Estado</td></tr>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`)
          .join("")}</table>`);
      // formato real do Goldylocks: data aaaa-mm-dd, cliente "(código) nome", Cod. = código do artigo, Estado N/A
      const d = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
      const rows = [160, 130, 100, 70, 40].map((n, i) => [d(n), "u", `Encomenda Cliente 2026/${i + 1}`, "(100) Cliente A", "CV01", "Cola Veda", "5,00", "4", "uni", "0.00 %", "20,00", "N"]);
      rows.push([d(40), "u", "Encomenda Cliente 2026/5", "(100) Cliente A", "PAR9", "Parafuso", "1,00", "10", "uni", "0.00 %", "10,00", "N"]);
      rows.push([d(20), "u", "Encomenda Cliente 2026/9", "(100) Cliente A", "CV01", "Cola Veda", "5,00", "4", "uni", "0.00 %", "20,00", "A"]);
      const map = parseSalesMapXls(xls(rows));
      assert.equal(map.lines?.length, 7);
      assert.equal(map.docs.some((x) => x.docNumber === "2026/9"), false); // encomenda anulada fora dos totais
      await importSalesMap("ENCOMENDAS", map, "t.xls");
      await importSalesMap("ENCOMENDAS", parseSalesMapXls(xls(rows)), "t.xls"); // reimportação
      assert.equal(await prisma.salesDocumentLine.count(), 7); // a linha da anulada fica guardada, marcada (2026-12-14)
      assert.equal(await prisma.salesDocumentLine.count({ where: { cancelled: true } }), 1);
      const doc5 = await prisma.salesDocument.findFirst({ where: { docNumber: "2026/5" } });
      assert.equal(doc5?.net, 30); // total do documento igual ao de antes (soma das linhas)
      const l = await prisma.salesDocumentLine.findFirst({ where: { docNumber: "2026/1" } });
      assert.deepEqual([l?.articleRef, l?.articleName, l?.quantity, l?.unit, l?.unitPrice, l?.clientCode], ["CV01", "Cola Veda", 4, "uni", 5, "100"]);
      assert.equal((await prisma.salesDocument.findFirst({ where: { docNumber: "2026/1" } }))?.clientCode, "100");
      assert.equal(await prisma.salesDocument.count({ where: { docNumber: "2026/9" } }), 0);
    });
    await t("material regular com linhas reais: Cola Veda em atraso e oportunidade criada", async () => {
      const r = await call(ta, `/comercial/${ca.id}/material-regular`);
      assert.equal(r.body.available, true);
      const cola = r.body.items.find((i: any) => i.articleName === "Cola Veda");
      assert.equal(cola.status, "EM_ATRASO"); // a encomenda anulada de há 20 dias não conta
      assert.equal(cola.habitualQuantity, 4);
      assert.equal(r.body.items.find((i: any) => i.articleName === "Parafuso").status, "DADOS_INSUFICIENTES");
      const ops = (await call(ta, "/comercial/oportunidades")).body.items.filter((o: any) => o.articleName === "Cola Veda" && o.clientId === ca.id && o.articleKey === "ref:CV01");
      assert.equal(ops.length, 1);
      await call(ta, `/comercial/${ca.id}/material-regular`); // repetir não duplica
      assert.equal(await prisma.clientOpportunity.count({ where: { clientId: ca.id, articleKey: "ref:CV01" } }), 1);
      assert.equal((await call(tb, `/comercial/${ca.id}/material-regular`)).status, 404);
    });
    await t("nova compra resolve o alerta anterior", async () => {
      const today = new Date().toISOString().slice(0, 10);
      const html = `<table><tr><td>Data</td><td>Documento</td><td>Cliente</td><td>Cod.</td><td>Artigo</td><td>Quantidade</td><td>Total Líquido</td><td>Estado</td></tr><tr><td>${today}</td><td>Encomenda Cliente 2026/20</td><td>(100) Cliente A</td><td>CV01</td><td>Cola Veda</td><td>4</td><td>20,00</td><td>N</td></tr></table>`;
      await importSalesMap("ENCOMENDAS", parseSalesMapXls(Buffer.from(html)), "t2.xls");
      const r = await call(ta, `/comercial/${ca.id}/material-regular`);
      assert.equal(r.body.items.find((i: any) => i.articleKey === "ref:CV01").status, "REGULAR");
      const open = await prisma.clientOpportunity.count({ where: { clientId: ca.id, articleKey: "ref:CV01", status: { not: "RESOLVIDA" } } });
      assert.equal(open, 0);
    });
  } finally {
    server.close();
  }
}

(async () => {
  await patternTests();
  await clientOppTests();
  await apiTests();
  console.log(`\n${passed} testes passaram.`);
  await prisma.$disconnect();
})().catch(async (e) => {
  console.error("✗", e);
  await prisma.$disconnect();
  process.exit(1);
});
