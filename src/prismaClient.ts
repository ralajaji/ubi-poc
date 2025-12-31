import { PrismaClient } from '@prisma/client';

// Singleton PrismaClient instance to be reused across routes
const prisma = new PrismaClient();

export { prisma };
