import { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { DomainError } from '../../domain/errors';
import { Logger } from '../logger';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

const STATUS_BY_DOMAIN_CODE: Record<string, number> = {
  INVALID_TRANSITION: 409,
  EVENT_CONFLICT: 409,
  LATE_FINAL_EVENT: 409,
  EVENT_IN_FUTURE: 422,
  SHIPMENT_NOT_FOUND: 404,
};

const CODE_BY_CLIENT_STATUS: Record<number, string> = {
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
};

const MESSAGE_BY_CLIENT_STATUS: Record<number, string> = {
  413: 'The request body is too large',
  415: 'The request body encoding is not supported',
};

function isClientError(error: unknown): error is { status: number } {
  const status = (error as { status?: unknown } | undefined)?.status;
  return typeof status === 'number' && status >= 400 && status < 500;
}

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new HttpError(404, 'NOT_FOUND', 'Route not found'));
};


export function errorHandler(logger: Logger): ErrorRequestHandler {

// eslint-disable-next-line @typescript-eslint/no-unused-vars
  return (error, req, res, _next) => {
    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'Unexpected error';
    let details: unknown;

    if (error instanceof HttpError) {
      status = error.status;
      code = error.code;
      message = error.message;
      details = error.details;
    } else if (error instanceof ZodError) {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'The request is not valid';
      details = error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message }));
    } else if (error instanceof DomainError) {
      status = STATUS_BY_DOMAIN_CODE[error.code] ?? 422;
      code = error.code;
      message = error.message;
    } else if (error?.type === 'entity.parse.failed') {
      status = 400;
      code = 'INVALID_JSON';
      message = 'The request body is not valid JSON';
    } else if (isClientError(error)) {
      status = error.status;
      code = CODE_BY_CLIENT_STATUS[status] ?? 'BAD_REQUEST';
      message = MESSAGE_BY_CLIENT_STATUS[status] ?? 'The request is not valid';
    }

    if (status >= 500) {
      logger.error({ err: error, method: req.method, path: req.path }, 'unexpected error');
    }

    res.status(status).json({ error: { code, message, details } });
  };
}