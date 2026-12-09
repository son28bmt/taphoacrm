import { PrismaClient } from '@prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';

export function createPrisma(databaseUrl) {
  return new PrismaClient({adapter:new PrismaMariaDb(databaseUrl)});
}
