import {
  HttpMethodSchema,
  HttpHeadersSchema,
  HttpBodySchema,
  EndpointSchema,
  type HttpMethod,
} from '@loadsentry/shared-schemas';

export interface ValidatedRequestShape {
  method: HttpMethod;
  headers?: Record<string, string>;
  body?: string;
  endpoints?: Array<{
    path: string;
    method: HttpMethod;
    weight: number;
    expectedStatus?: number[];
    headers?: Record<string, string>;
    body?: string;
  }>;
}

const BODY_ALLOWED_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function validateRunHttpConfig(
  input: {
    method?: unknown;
    headers?: unknown;
    body?: unknown;
    endpoints?: unknown;
  },
  isPathAuthorized: (path: string, authorizedPaths: unknown) => boolean,
  authorizedPaths: unknown
): { value?: ValidatedRequestShape; error?: string } {
  const methodInput = input.method ?? 'GET';
  const methodRes = HttpMethodSchema.safeParse(
    typeof methodInput === 'string' ? methodInput.toUpperCase() : methodInput
  );
  if (!methodRes.success) {
    return { error: 'Invalid HTTP method. Allowed: GET, POST, PUT, PATCH, DELETE, HEAD' };
  }
  const method = methodRes.data;

  let headers: Record<string, string> | undefined;
  if (input.headers !== undefined && input.headers !== null) {
    const hRes = HttpHeadersSchema.safeParse(input.headers);
    if (!hRes.success) {
      return { error: hRes.error.issues[0]?.message ?? 'Invalid custom headers' };
    }
    headers = hRes.data;
  }

  let body: string | undefined;
  if (input.body !== undefined && input.body !== null && input.body !== '') {
    if (!BODY_ALLOWED_METHODS.has(method) && !input.endpoints) {
      return { error: `Request body is not allowed for ${method} requests` };
    }
    const bRes = HttpBodySchema.safeParse(input.body);
    if (!bRes.success) {
      return { error: bRes.error.issues[0]?.message ?? 'Invalid request body' };
    }
    body = bRes.data;
  }

  let endpoints: ValidatedRequestShape['endpoints'];
  if (input.endpoints !== undefined && input.endpoints !== null) {
    if (!Array.isArray(input.endpoints) || input.endpoints.length === 0 || input.endpoints.length > 20) {
      return { error: 'Endpoints must be an array of 1 to 20 items' };
    }
    const parsedEndpoints: NonNullable<ValidatedRequestShape['endpoints']> = [];
    for (const rawEp of input.endpoints) {
      const epRes = EndpointSchema.safeParse(rawEp);
      if (!epRes.success) {
        return { error: epRes.error.issues[0]?.message ?? 'Invalid endpoint definition' };
      }
      const ep = epRes.data;
      if (!isPathAuthorized(ep.path, authorizedPaths)) {
        return { error: `Endpoint path "${ep.path}" is outside the target's authorized path scope` };
      }
      if (ep.body !== undefined && ep.body !== '' && !BODY_ALLOWED_METHODS.has(ep.method)) {
        return { error: `Request body is not allowed for ${ep.method} endpoint "${ep.path}"` };
      }
      parsedEndpoints.push({
        path: ep.path,
        method: ep.method,
        weight: ep.weight,
        expectedStatus: ep.expectedStatus,
        ...(ep.headers ? { headers: ep.headers } : {}),
        ...(ep.body !== undefined ? { body: ep.body } : {}),
      });
    }
    endpoints = parsedEndpoints;
  }

  return {
    value: {
      method,
      ...(headers ? { headers } : {}),
      ...(body !== undefined ? { body } : {}),
      ...(endpoints ? { endpoints } : {}),
    },
  };
}
