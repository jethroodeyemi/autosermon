/**
 * Prisma client.
 *
 * Next's dev server reloads modules on every edit, which would otherwise open a
 * new pool each time until Postgres refuses connections. The instance is
 * cached on globalThis in development for exactly that reason.
 */
import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient }

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error']
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma
