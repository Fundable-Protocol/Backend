import type { Response } from "express"
import { getRequestId } from "../appMiddlewares/requestId.middleware"

export type ApiErrorPayload = {
  code: string
  message: string
  details?: Record<string, unknown>
}

export const sendSuccess = <T>(res: Response, data: T, status = 200) => {
  return res.status(status).json({
    success: true,
    data,
  })
}

export const sendError = (res: Response, status: number, error: ApiErrorPayload) => {
  const requestId =
    (res.locals?.requestId as string | undefined) ?? getRequestId()

  return res.status(status).json({
    success: false,
    ...(requestId ? { requestId } : {}),
    error: {
      code: error.code,
      message: error.message,
      details: error.details ?? {},
    },
  })
}

