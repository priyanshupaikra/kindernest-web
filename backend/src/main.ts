import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module';
import { ApiExceptionFilter } from './common/filters/api-exception.filter';
import { RealtimeService, TcpGatewayService } from './modules/realtime/realtime.module';

async function bootstrap() {
  // Ensure Prisma BigInt fields serialize cleanly to JSON numbers
  (BigInt.prototype as unknown as { toJSON?: () => number }).toJSON = function () {
    return Number(this);
  };

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      logger: true,
      bodyLimit: 55 * 1024 * 1024, // 55 MB to support up to 50 MB video uploads
    }),
  );

  // Allow raw binary image/video uploads on PUT /api/v1/media/:id/upload
  const fastify = app.getHttpAdapter().getInstance();
  const rawBufferParser = (
    _req: unknown,
    body: Buffer,
    done: (err: Error | null, body?: Buffer) => void,
  ) => {
    done(null, body);
  };
  fastify.addContentTypeParser(/^(image|video)\//, { parseAs: 'buffer' }, rawBufferParser);
  fastify.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, rawBufferParser);

  // The notification service calls /api/notification-integration/* (no /v1), so exclude it from the prefix.
  app.setGlobalPrefix('api/v1', { exclude: ['api/notification-integration/(.*)'] });
  app.useGlobalFilters(new ApiExceptionFilter());
  const allowedOrigins = (process.env.CORS_ORIGIN?.split(',') ?? ['http://localhost:3001'])
    .map((o) => {
      const trimmed = o.trim();
      try {
        return new URL(trimmed).origin;
      } catch {
        return trimmed.replace(/\/+$/, '');
      }
    })
    .filter(Boolean);

  app.enableCors({
    origin: allowedOrigins,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Org-Id',
      'X-Branch-Id',
      'X-User-Id',
      'X-Role',
      'X-User-Role',
    ],
    credentials: true,
  });

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  app.get(RealtimeService).attachServer(app.getHttpServer());
  await app.get(TcpGatewayService).start();
}

bootstrap();
