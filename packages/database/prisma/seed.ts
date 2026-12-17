/**
 * Seeds fictional demo data. Every institution, person and email domain below is
 * invented; `.example` is reserved by RFC 2606 and can never resolve to a real
 * organization. The seed is idempotent: running it twice leaves the same state.
 */
import 'dotenv/config';
import { hash } from '@node-rs/argon2';
import { createPrismaClient, type OrganizationRole } from '../src';

interface SeedOrganization {
  name: string;
  slug: string;
  settings: { baseCurrency: string; timezone: string };
  members: { email: string; displayName: string; role: OrganizationRole }[];
}

const ORGANIZATIONS: SeedOrganization[] = [
  {
    name: 'Atlas Ridge Bank (Fictional)',
    slug: 'atlas-ridge-bank',
    settings: { baseCurrency: 'USD', timezone: 'America/New_York' },
    members: [
      { email: 'olivia.admin@atlasridge.example', displayName: 'Olivia Hart', role: 'ORG_ADMIN' },
      {
        email: 'pedro.product@atlasridge.example',
        displayName: 'Pedro Alves',
        role: 'PRODUCT_MANAGER',
      },
      {
        email: 'fiona.analyst@atlasridge.example',
        displayName: 'Fiona Reyes',
        role: 'FINANCIAL_ANALYST',
      },
      {
        email: 'paulo.portfolio@atlasridge.example',
        displayName: 'Paulo Lima',
        role: 'PORTFOLIO_MANAGER',
      },
      { email: 'vera.viewer@atlasridge.example', displayName: 'Vera Costa', role: 'VIEWER' },
    ],
  },
  {
    name: 'Helios Bay Capital (Fictional)',
    slug: 'helios-bay-capital',
    settings: { baseCurrency: 'EUR', timezone: 'Europe/Lisbon' },
    members: [
      { email: 'henry.admin@heliosbay.example', displayName: 'Henry Moss', role: 'ORG_ADMIN' },
      // A user with memberships in two tenants demonstrates organization switching.
      { email: 'fiona.analyst@atlasridge.example', displayName: 'Fiona Reyes', role: 'VIEWER' },
    ],
  },
];

const PLATFORM_ADMIN = { email: 'platform.admin@fpp.example', displayName: 'Platform Operator' };

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  const password = process.env.SEED_DEMO_PASSWORD ?? 'Demo-Password-2026';

  const prisma = createPrismaClient({ connectionString, maxConnections: 2 });
  const passwordHash = await hash(password);

  try {
    await prisma.$transaction(async (tx) => {
      await tx.user.upsert({
        where: { email: PLATFORM_ADMIN.email },
        update: {},
        create: { ...PLATFORM_ADMIN, passwordHash, isPlatformAdmin: true },
      });

      for (const org of ORGANIZATIONS) {
        const organization = await tx.organization.upsert({
          where: { slug: org.slug },
          update: {},
          create: { name: org.name, slug: org.slug, settings: org.settings },
        });

        for (const member of org.members) {
          const user = await tx.user.upsert({
            where: { email: member.email },
            update: {},
            create: { email: member.email, displayName: member.displayName, passwordHash },
          });
          await tx.membership.upsert({
            where: { organizationId_userId: { organizationId: organization.id, userId: user.id } },
            update: {},
            create: { organizationId: organization.id, userId: user.id, role: member.role },
          });
        }
      }
    });

    const [users, organizations] = await Promise.all([
      prisma.user.count(),
      prisma.organization.count(),
    ]);
    console.warn(`Seed complete: ${organizations} organizations, ${users} users.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
