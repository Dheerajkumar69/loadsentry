import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';

export function errorHandler(
  error: FastifyError,
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  // Log with correlation ID but never expose stack traces to client
  request.log.error({
    err: { message: error.message, code: error.code },
    requestId: request.id,
  }, 'Request error');

  // Validation errors from Fastify/Zod
  if (error.statusCode === 400 || error.validation) {
    reply.status(400).send({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request data',
        details: error.validation ?? undefined,
      },
    });
    return;
  }

  if (error.statusCode === 401) {
    reply.status(401).send({
      error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
    });
    return;
  }

  if (error.statusCode === 403) {
    reply.status(403).send({
      error: { code: 'FORBIDDEN', message: 'Insufficient permissions' },
    });
    return;
  }

  if (error.statusCode === 404) {
    reply.status(404).send({
      error: { code: 'NOT_FOUND', message: 'Resource not found' },
    });
    return;
  }

  if (error.statusCode === 429) {
    reply.status(429).send({
      error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests' },
    });
    return;
  }

  // Default: internal server error — never expose details
  reply.status(500).send({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An internal error occurred',
    },
  });
}
