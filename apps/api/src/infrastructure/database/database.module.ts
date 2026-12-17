import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createPrismaClient, PrismaClient } from '@fpp/database';
import { AppConfig } from '../../config/app-config';

@Global()
@Module({
  providers: [
    {
      provide: PrismaClient,
      inject: [AppConfig],
      useFactory: (config: AppConfig) =>
        createPrismaClient({ connectionString: config.env.DATABASE_URL }),
    },
  ],
  exports: [PrismaClient],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PrismaClient) private readonly prisma: PrismaClient) {}

  async onApplicationShutdown(): Promise<void> {
    await this.prisma.$disconnect();
  }
}
