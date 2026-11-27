import { PrismaClient } from "@prisma/client";

export * from "@prisma/client";
export { requeueFailedVersion } from "./retry.js";

/** Make a Prisma client. Each app makes one and shares it. */
export function createPrismaClient(): PrismaClient {
  return new PrismaClient();
}

/** Can we reach Postgres? Uses a normal Prisma query, no plain SQL (C2). */
export async function postgresReachable(prisma: PrismaClient): Promise<boolean> {
  try {
    await prisma.document.findFirst({ select: { id: true } });
    return true;
  } catch {
    return false;
  }
}
