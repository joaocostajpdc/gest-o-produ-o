// Testes do acesso por partes (2026-12-23) e dos pedidos de acesso (2026-12-24). Só numa base de dados local:
// DATABASE_URL=... MAINTENANCE_DISABLED=1 npx tsx src/scripts/testAcessos.ts
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp } from "../app";
import { prisma } from "../config/prisma";
import { signToken } from "../middleware/auth";

let ok = 0;
async function t(name: string, fn: () => Promise<void>) {
  await fn();
  ok++;
  console.log(`✓ ${name}`);
}

async function main() {
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "")) throw new Error("Este teste apaga acessos: usar só numa base de dados local.");
  await prisma.featureRelease.deleteMany();
  await prisma.user.deleteMany({ where: { email: { endsWith: "@acessos.local" } } });
  const mk = async (name: string, role: "ADMINISTRADOR" | "OPERARIO") => {
    const u = await prisma.user.create({ data: { name, email: `${name.toLowerCase()}@acessos.local`, passwordHash: "x", role } });
    return { id: u.id, token: signToken({ id: u.id, email: u.email, name: u.name, role: u.role }) };
  };
  const [adm, rita, rui] = [await mk("Adm", "ADMINISTRADOR"), await mk("Rita", "OPERARIO"), await mk("Rui", "OPERARIO")];
  // Situação antes de publicar: Clientes só para a Rita; linha antiga dos Orçamentos fechada.
  await prisma.featureRelease.create({ data: { key: "clientes", testerUserIds: [rita.id] } });
  await prisma.featureRelease.create({ data: { key: "orcamentos", released: false } });

  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = async (u: { token: string }, path: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method: body ? "PUT" : "GET",
      headers: { Authorization: `Bearer ${u.token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const send = async (u: { token: string }, method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${u.token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const st = async (u: { token: string }, path: string) => (await call(u, path)).status;
  const LISTA = "/clients/comercial";
  const ANALYTICS = "/clients/comercial/analytics";
  const OPORT = "/clients/comercial/oportunidades";

  try {
    await t("ao publicar ninguém ganha nem perde acesso", async () => {
      for (const p of [LISTA, ANALYTICS, OPORT]) {
        assert.equal(await st(rita, p), 200, p);
        assert.equal(await st(rui, p), 404, p);
      }
      for (const p of ["/service-orders", "/reports/service-orders", "/material-requests", "/orcamentos/bootstrap"]) assert.equal(await st(rui, p), 200, p);
    });
    await t("tirar um separador só tira esse", async () => {
      assert.equal((await call(adm, "/features/clientesAnalytics", { testerUserIds: [] })).status, 200);
      assert.equal(await st(rita, ANALYTICS), 404);
      assert.equal(await st(rita, LISTA), 200);
      assert.equal(await st(rita, OPORT), 200);
    });
    await t("dar só Oportunidades não abre a listagem nem a ficha", async () => {
      await call(adm, "/features/clientesOportunidades", { testerUserIds: [rita.id, rui.id] });
      assert.equal(await st(rui, OPORT), 200);
      for (const p of [LISTA, ANALYTICS, `${LISTA}/meta`, `${LISTA}/x/notas`]) assert.equal((await call(rui, p)).body.error, "Não tens acesso a esta área.", p);
      const fs = (await call(rui, "/features")).body as { key: string; available: boolean }[];
      const av = (k: string) => fs.find((f) => f.key === k)!.available;
      assert.deepEqual(["clientes", "clientesListagem", "clientesOportunidades"].map(av), [true, false, true]);
    });
    await t("área sem nenhum separador fica fechada", async () => {
      await call(adm, "/features/clientesOportunidades", { testerUserIds: [rita.id] });
      const fs = (await call(rui, "/features")).body as { key: string; available: boolean }[];
      assert.equal(fs.find((f) => f.key === "clientes")!.available, false);
    });
    await t("tirar a uma pessoa uma parte que estava para todos", async () => {
      for (const [k, p] of [["listagens", "/reports/service-orders"], ["materialPedir", "/material-requests"], ["orcamentos", "/orcamentos/bootstrap"]]) {
        await call(adm, `/features/${k}`, { released: false, testerUserIds: [rita.id] });
        assert.equal(await st(rui, p), 404, p);
        assert.equal(await st(rita, p), 200, p);
        assert.equal(await st(adm, p), 200, p);
      }
    });
    await t("OS fecham quando não há nenhuma área que as use", async () => {
      for (const k of ["ordensServico", "lerCodigo"]) await call(adm, `/features/${k}`, { released: false });
      assert.equal(await st(rui, "/service-orders"), 200); // ainda tem Material em Lacagem
      await call(adm, "/features/materialLacagem", { released: false });
      assert.equal(await st(rui, "/service-orders"), 404);
      assert.equal(await st(adm, "/service-orders"), 200);
    });
    await t("só o administrador muda acessos e a área muda-se pelos separadores", async () => {
      assert.equal((await call(rui, "/features/listagens", { released: true })).status, 403);
      assert.equal((await call(adm, "/features/clientes", { released: true })).status, 400);
    });
    await t("dar a todos volta a abrir", async () => {
      await call(adm, "/features/listagens", { released: true });
      assert.equal(await st(rui, "/reports/service-orders"), 200);
    });
    // --- Pedidos de acesso (2026-12-24)
    const feature = async (u: { token: string }, key: string) =>
      ((await call(u, "/features")).body as { key: string; available: boolean; part: boolean; request: string | null; accessUntil: string | null }[]).find((f) => f.key === key)!;
    const pendentes = async () => (await call(adm, "/access-requests")).body.pending as { id: string; featureKey: string; user: { id: string } }[];
    const daqui = (ms: number) => new Date(Date.now() + ms).toISOString();
    const P = "/prospects";

    await t("sem acesso: a parte aparece, os dados não, e o pedido não se repete", async () => {
      const f = await feature(rui, "prospecao");
      assert.deepEqual([f.available, f.part], [false, true]);
      assert.equal((await feature(rui, "fichaNova")).part, false);
      assert.equal(await st(rui, P), 404);
      assert.equal((await send(rui, "POST", "/access-requests", { key: "prospecao" })).status, 201);
      assert.equal((await send(rui, "POST", "/access-requests", { key: "prospecao" })).status, 201);
      assert.equal((await pendentes()).length, 1);
      assert.equal((await feature(rui, "prospecao")).request, "PENDENTE");
      assert.equal(await st(rui, P), 404); // pedir não dá acesso
    });
    await t("pedidos inválidos são recusados", async () => {
      for (const key of ["fichaNova", "clientes", "homepageCentral", "xpto", "listagens"]) assert.equal((await send(rui, "POST", "/access-requests", { key })).status, 400, key);
    });
    await t("só o administrador vê e decide pedidos", async () => {
      const [p] = await pendentes();
      assert.equal(await st(rui, "/access-requests"), 403);
      assert.equal((await send(rui, "POST", `/access-requests/${p.id}/decidir`, { aceitar: true, until: null })).status, 403);
      assert.equal((await send(rui, "PUT", "/access-requests/acesso", { userId: rui.id, key: "prospecao", until: null })).status, 403);
      assert.equal(await st(rui, P), 404);
    });
    await t("acesso temporário abre só essa parte, só a essa pessoa, e acaba sozinho", async () => {
      const [p] = await pendentes();
      assert.equal((await send(adm, "POST", `/access-requests/${p.id}/decidir`, { aceitar: true, until: daqui(-1000) })).status, 400);
      assert.equal((await send(adm, "POST", `/access-requests/${p.id}/decidir`, { aceitar: true })).status, 400); // sem data não é "para sempre"
      assert.equal((await send(adm, "POST", `/access-requests/${p.id}/decidir`, { aceitar: true, until: daqui(1500) })).status, 200);
      assert.equal(await st(rui, P), 200);
      assert.equal(await st(rita, P), 404);
      assert.ok((await feature(rui, "prospecao")).accessUntil);
      assert.equal((await send(adm, "POST", `/access-requests/${p.id}/decidir`, { aceitar: false })).status, 409);
      await new Promise((r) => setTimeout(r, 1700));
      assert.equal(await st(rui, P), 404);
    });
    await t("recusar mantém fechado e deixa pedir outra vez", async () => {
      await send(rui, "POST", "/access-requests", { key: "prospecao" });
      const [p] = await pendentes();
      assert.equal((await send(adm, "POST", `/access-requests/${p.id}/decidir`, { aceitar: false })).status, 200);
      assert.equal(await st(rui, P), 404);
      assert.equal((await feature(rui, "prospecao")).request, "RECUSADO");
    });
    await t("para sempre dá acesso só a quem pediu", async () => {
      await send(rui, "POST", "/access-requests", { key: "prospecao" });
      const [p] = await pendentes();
      await send(adm, "POST", `/access-requests/${p.id}/decidir`, { aceitar: true, until: null });
      assert.equal(await st(rui, P), 200);
      assert.equal((await feature(rui, "prospecao")).accessUntil, null);
      assert.equal(await st(rita, P), 404);
      await call(adm, "/features/prospecao", { testerUserIds: [] });
      assert.equal(await st(rui, P), 404);
    });
    await t("dar para sempre um separador não tira o dos outros (acesso herdado)", async () => {
      await prisma.featureRelease.deleteMany({ where: { key: { in: ["clientes", "clientesAnalytics"] } } });
      await prisma.featureRelease.create({ data: { key: "clientes", testerUserIds: [rita.id] } });
      await send(adm, "PUT", "/access-requests/acesso", { userId: rui.id, key: "clientesAnalytics", until: null });
      assert.equal(await st(rui, ANALYTICS), 200);
      assert.equal(await st(rita, ANALYTICS), 200);
      assert.equal(await st(rui, LISTA), 404);
    });
    await t("tirar um acesso temporário, a um ou a todos, fecha logo", async () => {
      const dar = () => send(adm, "PUT", "/access-requests/acesso", { userId: rui.id, key: "prospecao", until: daqui(60_000) });
      await dar();
      assert.equal(await st(rui, P), 200);
      await send(adm, "DELETE", `/access-requests/acesso/${rui.id}/prospecao`);
      assert.equal(await st(rui, P), 404);
      await dar();
      await call(adm, "/features/prospecao", { released: false, testerUserIds: [] });
      assert.equal(await st(rui, P), 404);
    });
    await t("marcar o quadrado resolve o pedido pendente", async () => {
      await send(rui, "POST", "/access-requests", { key: "prospecao" });
      await call(adm, "/features/prospecao", { released: true });
      assert.equal((await pendentes()).length, 0);
    });
  } finally {
    server.close();
    await prisma.featureRelease.deleteMany();
    await prisma.user.deleteMany({ where: { email: { endsWith: "@acessos.local" } } });
    await prisma.$disconnect();
  }
  console.log(`${ok} testes passaram.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
