import { HttpException, HttpStatus } from '@nestjs/common';

export const PROBLEM_TYPE_BASE = 'https://errors.fpp.dev/';

export interface FieldError {
  path: string;
  message: string;
}

/**
 * An HTTP error rendered as RFC 9457 Problem Details. `type` is a stable,
 * documented slug clients can branch on; `detail` is for humans.
 */
export class ProblemException extends HttpException {
  constructor(
    status: HttpStatus,
    readonly problemType: string,
    readonly title: string,
    readonly detail?: string,
    readonly errors?: FieldError[],
  ) {
    super({ type: problemType, title, detail }, status);
  }
}

export const Problems = {
  badRequest: (type: string, detail: string) =>
    new ProblemException(HttpStatus.BAD_REQUEST, type, 'Bad request', detail),
  unauthorized: (detail = 'Authentication is required.', type = 'unauthorized') =>
    new ProblemException(HttpStatus.UNAUTHORIZED, type, 'Unauthorized', detail),
  forbidden: (detail = 'You do not have permission to perform this action.') =>
    new ProblemException(HttpStatus.FORBIDDEN, 'forbidden', 'Forbidden', detail),
  notFound: (resource: string) =>
    new ProblemException(
      HttpStatus.NOT_FOUND,
      'not-found',
      'Not found',
      `${resource} was not found.`,
    ),
  conflict: (type: string, detail: string) =>
    new ProblemException(HttpStatus.CONFLICT, type, 'Conflict', detail),
  unprocessable: (type: string, detail: string) =>
    new ProblemException(HttpStatus.UNPROCESSABLE_ENTITY, type, 'Business rule violated', detail),
  tooManyRequests: (detail: string, type = 'rate-limited') =>
    new ProblemException(HttpStatus.TOO_MANY_REQUESTS, type, 'Too many requests', detail),
};
