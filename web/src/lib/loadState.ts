// What useApi shows for a path. Pure: test/load-state-web.test.ts runs it in Node.

/** A failed load: the message for display, the HTTP status and the API's code when the API answered. */
export interface LoadError {
  message: string;
  status?: number;
  code?: string;
}

/** The last result of useApi, with the path it was loaded for. */
export interface LoadState<T> {
  path: string;
  data?: T;
  error?: LoadError;
}

/** The error of any thrown value: ApiError (or anything with a numeric status) keeps its status and code. */
export function loadError(e: unknown): LoadError {
  const { message, status, code } = (typeof e === 'object' && e !== null ? e : {}) as {
    message?: unknown;
    status?: unknown;
    code?: unknown;
  };
  return {
    message: typeof message === 'string' && message ? message : 'Unbekannter Fehler',
    ...(typeof status === 'number' ? { status } : {}),
    ...(typeof code === 'string' ? { code } : {}),
  };
}

/**
 * What the hook returns for `path`. A result for another path counts as missing (loading), so a page never shows
 * the previous record under a new URL. On the same path the last result stays while it loads again (refresh()).
 * A null path loads nothing.
 */
export function view<T>(state: LoadState<T> | undefined, path: string | null) {
  const own = path !== null && state?.path === path ? state : undefined;
  return {
    data: own?.data,
    /** The message, '' without an error. */
    error: own?.error?.message ?? '',
    /** The HTTP status of the error (e.g. 404), undefined without one or when the API was not reached. */
    errorStatus: own?.error?.status,
    /** The API's machine-readable reason, e.g. 'approval_required'. */
    errorCode: own?.error?.code,
    /** Nothing loaded for this path yet. */
    loading: path !== null && own === undefined,
  };
}
