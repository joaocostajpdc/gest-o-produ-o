import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import type { AuthenticatedUser } from "../middleware/auth";
import { getPortfolio } from "./clientAccess";

// Prospeção: o administrador vê tudo; um comercial (marcado em Clientes ›
// Atribuições) só vê os contactos de que é responsável; os restantes, nenhum.
export async function prospectScope(user: AuthenticatedUser | undefined): Promise<Prisma.ProspectWhereInput> {
  const p = await getPortfolio(user);
  if (p.kind === "ALL") return {};
  if (p.kind === "COMERCIAL") return { ownerId: user!.id };
  return { id: "__none__" };
}

export async function scopedProspect(user: AuthenticatedUser | undefined, id: string) {
  return prisma.prospect.findFirst({ where: { AND: [{ id }, await prospectScope(user)] } });
}
