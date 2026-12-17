import { Controller, Get, HttpCode, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaClient } from '@fpp/database';
import { Public } from '../../common/auth/public.decorator';

@ApiTags('health')
@Public()
@SkipThrottle({ default: true, strict: true })
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaClient) {}

  @Get('live')
  @HttpCode(200)
  @ApiOperation({ summary: 'Liveness probe: the process is up' })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe: dependencies are reachable' })
  async ready(): Promise<{ status: 'ok'; checks: { database: 'up' } }> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException('Database is unreachable');
    }
    return { status: 'ok', checks: { database: 'up' } };
  }
}
