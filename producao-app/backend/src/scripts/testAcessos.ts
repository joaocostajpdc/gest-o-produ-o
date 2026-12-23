// Testes do acesso por partes (2026-12-23). Só numa base de dados local:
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
