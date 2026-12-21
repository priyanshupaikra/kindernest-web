import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ApiErrorPayload, CanonicalErrorCode } from '../errors/api-error';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<{
      code?: (s: number) => { send: (body: unknown) => unknown };
      status?: (s: number) => { send: (body: unknown) => unknown };
      statusCode?: number;
      setHeader?: (k: string, v: string) => void;
      end?: (body: string) => void;
    }>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let payload: ApiErrorPayload;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const response = exception.getResponse();

      if (
        typeof response === 'object' &&
        response !== null &&
        'error' in response &&
        typeof (response as ApiErrorPayload).error?.code === 'string'
      ) {
        payload = response as ApiErrorPayload;
      } else {
        const message =
          typeof response === 'string'
            ? response
            : ((response as { message?: string | string[] })?.message ?? exception.message);
        payload = {
          error: {
            code: this.mapStatusToCode(status),
            message: Array.isArray(message) ? message.join('; ') : String(message),
          },
        };
      }
    } else {
      console.error('[ApiExceptionFilter 500]', exception);
      const message =
        exception instanceof Error ? exception.message : 'Internal server error';
      payload = {
        error: {
          code: 'INTERNAL_ERROR',
          message,
        },
      };
    }

    if (typeof reply.code === 'function') {
      return reply.code(status).send(payload);
    }
    if (typeof reply.status === 'function') {
      return reply.status(status).send(payload);
    }
    if (typeof reply.end === 'function') {
      reply.statusCode = status;
      reply.setHeader?.('Content-Type', 'application/json');
      reply.end(JSON.stringify(payload));
    }
  }

  private mapStatusToCode(status: number): CanonicalErrorCode {
    switch (status) {
      case HttpStatus.UNAUTHORIZED:
        return 'UNAUTHORIZED';
      case HttpStatus.FORBIDDEN:
        return 'FORBIDDEN_ROLE';
      case HttpStatus.NOT_FOUND:
        return 'NOT_FOUND';
      case HttpStatus.UNPROCESSABLE_ENTITY:
      case HttpStatus.BAD_REQUEST:
        return 'VALIDATION_ERROR';
      case HttpStatus.PAYMENT_REQUIRED:
        return 'PAYMENT_DECLINED';
      default:
        return 'INTERNAL_ERROR';
    }
  }
}
