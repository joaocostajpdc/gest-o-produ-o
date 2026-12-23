// Testes da Prospeção (2026-12-23). Correr APENAS contra uma base de dados
// local de teste vazia:
//   DATABASE_URL=postgresql://…/prospecao_test npx tsx src/scripts/testProspecao.ts
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp } from "../app";
import { prisma } from "../config/prisma";
import { signToken } from "../middleware/auth";

if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Recuso correr: DATABASE_URL não é local.");
  process.exit(1);
}
process.env.MAINTENANCE_DISABLED = "1";

let passed = 0;
async function t(name: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log("✓", name);
}

async function main() {
  const mk = (name: string, role: "ADMINISTRADOR" | "SUPERVISOR") =>
    prisma.user.create({ data: { name, email: `${name.replace(/\W/g, "")}-${Date.now()}@teste.local`, passwordHash: "x", role } });
  const adm = await mk("Admin Teste", "ADMINISTRADOR");
  const a = await mk("Ana Antunes", "SUPERVISOR");
  const b = await mk("Bruno Bastos", "SUPERVISOR");
  const c = await mk("Carlos Producao", "SUPERVISOR");
  const value = { [a.id]: [], [b.id]: [] };
  await prisma.appSetting.upsert({ where: { key: "clientes.comerciais" }, create: { key: "clientes.comerciais", value }, update: { value } });
  await prisma.client.create({ data: { externalId: `B-${Date.now()}`, name: "Cliente de B", comercial: "Bruno Bastos", taxNumber: "502000002" } });
  const orc = (id: string, nif: string) =>
    prisma.orcamento.create({ data: { id, data: { num: id, estado: "Em orçamento", cliente: { nome: id, nif }, totais: { base: 100 } } } });
  await orc("t-nif", "PT 509 000 009");
  await orc("t-livre", "");
  await orc("t-deB", "502000002");

  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = async (u: typeof adm, method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${signToken({ id: u.id, email: u.email, name: u.name, role: u.role })}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };

  try {
    await t("em teste: só o administrador acede", async () => {
      assert.equal((await call(a, "GET", "/prospects")).status, 404);
      assert.equal((await call(adm, "GET", "/prospects")).status, 200);
    });
    await prisma.featureRelease.upsert({ where: { key: "prospecao" }, create: { key: "prospecao", released: true }, update: { released: true } });

    const pa = (await call(a, "POST", "/prospects", { name: " Obra Nova ", taxNumber: "509000009", nextActionAt: "2027-01-05", ownerId: b.id })).body;
    await t("comercial cria sempre em seu nome", async () => {
      assert.equal(pa.name, "Obra Nova");
      assert.equal(pa.ownerId, a.id);
      assert.equal(pa.nextActionAt.slice(0, 10), "2027-01-05");
      assert.equal((await call(a, "POST", "/prospects", { name: " " })).status, 400);
    });
    await t("cada comercial só vê os seus; produção nenhum; admin todos", async () => {
      assert.equal((await call(a, "GET", "/prospects")).body.items.length, 1);
      assert.equal((await call(b, "GET", "/prospects")).body.items.length, 0);
      assert.equal((await call(adm, "GET", "/prospects")).body.items.length, 1);
      const prod = (await call(c, "GET", "/prospects")).body;
      assert.deepEqual([prod.items.length, prod.canCreate], [0, false]);
      assert.equal((await call(c, "POST", "/prospects", { name: "x" })).status, 403);
    });
    await t("API direta: B não acede à ficha de A", async () => {
      for (const [m, p] of [["GET", ""], ["PATCH", ""], ["DELETE", ""], ["GET", "/orcamentos"], ["PUT", "/orcamentos/t-livre"], ["GET", "/notas"], ["POST", "/notas"]])
        assert.equal((await call(b, m, `/prospects/${pa.id}${p}`, m === "GET" ? undefined : { name: "x", content: "x" })).status, 404, `${m} ${p}`);
    });
    await t("editar parcialmente não apaga os outros campos", async () => {
      const r = (await call(a, "PATCH", `/prospects/${pa.id}`, { status: "CONTACTADO" })).body;
      assert.deepEqual([r.status, r.taxNumber, r.ownerId], ["CONTACTADO", "509000009", a.id]);
      assert.equal((await call(a, "PATCH", `/prospects/${pa.id}`, { status: "XPTO" })).status, 400);
    });
    const orcs = async () => (await call(a, "GET", `/prospects/${pa.id}/orcamentos`)).body;
    await t("orçamentos: pelo NIF, associar, e nunca os de clientes de outro comercial", async () => {
      let r = await orcs();
      assert.deepEqual(r.items.map((o: { id: string }) => o.id), ["t-nif"]);
      assert.deepEqual(r.available.map((o: { id: string }) => o.id), ["t-livre"]);
      assert.equal((await call(a, "PUT", `/prospects/${pa.id}/orcamentos/t-deB`)).status, 404);
      assert.equal((await call(a, "PUT", `/prospects/${pa.id}/orcamentos/t-livre`)).status, 204);
      r = await orcs();
      assert.deepEqual(r.items.map((o: { id: string }) => o.id).sort(), ["t-livre", "t-nif"]);
      // NIF de um cliente de B escrito à mão não abre os orçamentos dele
      await call(a, "PATCH", `/prospects/${pa.id}`, { taxNumber: "502000002" });
      assert.deepEqual((await orcs()).items.map((o: { id: string }) => o.id), ["t-livre"]);
    });
    await t("orçamento já associado não passa para outro contacto", async () => {
      const pb = (await call(b, "POST", "/prospects", { name: "Contacto B" })).body;
      assert.equal((await call(b, "PUT", `/prospects/${pb.id}/orcamentos/t-livre`)).status, 409);
      // criar com o contacto de outro comercial: guarda sem ligação
      await call(b, "PUT", "/orcamentos/t-mau", { num: "M", prospectId: pa.id, linhas: [] });
      assert.equal((await orcs()).items.some((o: { id: string }) => o.id === "t-mau"), false);
    });
    await t("guardar no programa de orçamentos mantém a ligação", async () => {
      await call(a, "PUT", "/orcamentos/t-novo", { num: "N", prospectId: pa.id, linhas: [] });
      await call(a, "PUT", "/orcamentos/t-novo", { num: "N2", linhas: [] });
      await call(a, "PATCH", "/orcamentos/t-novo", { estado: "Aceite", prospectId: "outro" });
      const o = (await orcs()).items.find((x: { id: string }) => x.id === "t-novo");
      assert.deepEqual([o.num, o.estado, o.linked], ["N2", "Aceite", true]);
      assert.equal((await call(a, "DELETE", `/prospects/${pa.id}/orcamentos/t-novo`)).status, 204);
      // um ecrã aberto antes de desassociar não repõe a ligação ao guardar
      await call(a, "PUT", "/orcamentos/t-novo", { num: "N3", prospectId: pa.id, linhas: [] });
      assert.equal((await orcs()).items.some((x: { id: string }) => x.id === "t-novo"), false);
    });
    await t("notas: criar, fixar, editar; só o autor ou o administrador", async () => {
      const own = (await call(a, "POST", `/prospects/${pa.id}/notas`, { content: "Ligar" })).body;
      const byAdm = (await call(adm, "POST", `/prospects/${pa.id}/notas`, { content: "Prioridade" })).body;
      assert.equal((await call(a, "PATCH", `/prospects/${pa.id}/notas/${own.id}`, { content: "Ligar 2ª" })).body.content, "Ligar 2ª");
      assert.equal((await call(a, "PATCH", `/prospects/${pa.id}/notas/${byAdm.id}`, { pinned: true })).body.pinned, true);
      assert.equal((await call(a, "PATCH", `/prospects/${pa.id}/notas/${byAdm.id}`, { content: "x" })).status, 403);
      assert.equal((await call(a, "DELETE", `/prospects/${pa.id}/notas/${byAdm.id}`)).status, 403);
      assert.equal((await call(a, "GET", `/prospects/${pa.id}/notas`)).body[0].id, byAdm.id);
    });
    await t("admin muda o responsável; eliminar mantém os orçamentos", async () => {
      assert.equal((await call(adm, "PATCH", `/prospects/${pa.id}`, { ownerId: c.id })).status, 400);
      assert.equal((await call(adm, "PATCH", `/prospects/${pa.id}`, { ownerId: b.id })).body.ownerId, b.id);
      assert.equal((await call(a, "GET", `/prospects/${pa.id}`)).status, 404);
      assert.equal((await call(b, "DELETE", `/prospects/${pa.id}`)).status, 204);
      assert.equal(await prisma.prospectNote.count({ where: { prospectId: pa.id } }), 0);
      const kept = await prisma.orcamento.findUnique({ where: { id: "t-livre" } });
      assert.equal((kept?.data as { prospectId?: string }).prospectId, undefined);
    });
    console.log(`\n${passed} testes OK`);
  } finally {
    server.close();
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
