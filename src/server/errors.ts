// A failure the caller should see as is: HTTP status, a stable code and a human-readable message.
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public extra?: Record<string, unknown>) {
    super(message)
  }
}
export const bad = (message: string, code = 'bad_request') => new ApiError(400, code, message)
