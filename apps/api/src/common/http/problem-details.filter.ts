import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ProblemDetails } from '@fpp/contracts';
import type { Request, Response } from 'express';
import { ZodSerializationException, ZodValidationException } from 'nestjs-zod';
import { ZodError } from 'zod';
import { PROBLEM_TYPE_BASE, ProblemException } from './problem.exception';

const STATUS_TYPES: Partial<Record<number, string>> = {
  400: 'bad-request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not-found',
  405: 'method-not-allowed',
  409: 'conflict',
  413: 'payload-too-large',
  422: 'unprocessable',
  429: 'rate-limited',
};

/**
 * Renders every error as `application/problem+json` (RFC 9457).
 * Unknown errors become an opaque 500: stack traces, SQL and internals are
 * logged with the request id but never sent to the client.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request & { id?: string }>();
    const response = http.getResponse<Response>();

    const problem = this.toProblem(exception);
    problem.instance = request.originalUrl;
    if (request.id !== undefined) problem.requestId = String(request.id);

    if (problem.status >= 500) {
      this.logger.error(
        { err: exception, requestId: problem.requestId },
        'Unhandled exception while processing request',
      );
    }

    response.status(problem.status).type('application/problem+json').json(problem);
  }

  private toProblem(exception: unknown): ProblemDetails {
    if (exception instanceof ProblemException) {
      return {
        type: PROBLEM_TYPE_BASE + exception.problemType,
        title: exception.title,
        status: exception.getStatus(),
        ...(exception.detail !== undefined && { detail: exception.detail }),
        ...(exception.errors !== undefined && { errors: exception.errors }),
      };
    }

    if (exception instanceof ZodValidationException) {
      const zodError = exception.getZodError();
      const issues = zodError instanceof ZodError ? zodError.issues : [];
      return {
        type: `${PROBLEM_TYPE_BASE}validation-failed`,
        title: 'Validation failed',
        status: HttpStatus.BAD_REQUEST,
        detail: 'The request did not match the expected schema.',
        errors: issues.map((issue) => ({
          path: issue.path.map(String).join('.') || '(root)',
          message: issue.message,
        })),
      };
    }

    if (exception instanceof HttpException && !(exception instanceof ZodSerializationException)) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      const message =
        typeof response === 'object' && response !== null && 'message' in response
          ? String(response.message)
          : exception.message;
      return {
        type: PROBLEM_TYPE_BASE + (STATUS_TYPES[status] ?? 'http-error'),
        title: HttpStatus[status]?.replaceAll('_', ' ').toLowerCase() ?? 'HTTP error',
        status,
        detail: message,
      };
    }

    return {
      type: `${PROBLEM_TYPE_BASE}internal-error`,
      title: 'Internal server error',
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      detail: 'An unexpected error occurred. Quote the request id when reporting it.',
    };
  }
}
