import { NextResponse } from "next/server";

interface SuccessResponse<T = unknown> {
  success: true;
  message: string;
  data: T;
}

interface ErrorResponse {
  success: false;
  message: string;
  error: string;
  /**
   * Field-level validation details (optional). Lets the UI point at the exact
   * input that failed instead of showing an opaque message — the public order
   * endpoint returns `{ field, message }[]` for Zod rejections.
   */
  issues?: Array<{ field: string; message: string }>;
}

interface PaginatedData<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export function successResponse<T>(data: T, message: string = "Success", status: number = 200) {
  const body: SuccessResponse<T> = {
    success: true,
    message,
    data,
  };
  return NextResponse.json(body, { status });
}

export function createdResponse<T>(data: T, message: string = "Created successfully") {
  return successResponse(data, message, 201);
}

export function errorResponse(
  message: string,
  error: string = "ERROR",
  status: number = 500,
  issues?: Array<{ field: string; message: string }>,
  /** Machine-readable extras (e.g. `{ featureKey }` on FEATURE_LOCKED). */
  extra?: Record<string, unknown>
) {
  const body: ErrorResponse & Record<string, unknown> = {
    ...(extra ?? {}),
    success: false,
    message,
    error,
  };
  if (issues && issues.length > 0) body.issues = issues;
  return NextResponse.json(body, { status });
}

export function paginatedResponse<T>(
  items: T[],
  total: number,
  page: number,
  limit: number,
  message: string = "Success"
) {
  const data: PaginatedData<T> = {
    items,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
  return successResponse(data, message);
}
