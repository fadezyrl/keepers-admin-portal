import type { ApiResponse } from "./types";
import { ADMIN_TOKEN_KEY, clearAdminSessionStorage } from "./adminSession";

export function getApiBase(): string {
  const base = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/$/, "");
  if (!base) {
    throw new Error(
      "Missing NEXT_PUBLIC_API_URL. Set it in frontend/.env (see .env.example).",
    );
  }
  return base;
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(ADMIN_TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) localStorage.setItem(ADMIN_TOKEN_KEY, token);
  else clearAdminSessionStorage();
}

export class ApiError extends Error {
  code: string;
  status: number;
  details?: unknown;

  constructor(message: string, code: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

type RequestOptions = {
  method?: string;
  body?: unknown;
  token?: string | null;
  auth?: boolean;
  headers?: Record<string, string>;
  formData?: FormData;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const {
    method = "GET",
    body,
    token,
    auth = true,
    headers = {},
    formData,
    signal,
    timeoutMs = 30000,
  } = options;

  const url = `${getApiBase()}${path.startsWith("/") ? path : `/${path}`}`;
  const reqHeaders: Record<string, string> = { ...headers };

  const bearer = token === undefined ? getStoredToken() : token;
  if (auth && bearer) {
    reqHeaders.Authorization = `Bearer ${bearer}`;
  }

  let payload: BodyInit | undefined;
  if (formData) {
    payload = formData;
  } else if (body !== undefined) {
    reqHeaders["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: reqHeaders,
      body: payload,
      signal: controller.signal,
    });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new ApiError(
        "API took too long to respond. If the backend is on Render free tier, it may be waking from sleep — wait ~30–60s and try again.",
        "TIMEOUT",
        408,
      );
    }
    throw err;
  } finally {
    clearTimeout(timeout);
    if (signal) signal.removeEventListener("abort", onAbort);
  }

  let json: ApiResponse<T> | null = null;
  try {
    json = (await res.json()) as ApiResponse<T>;
  } catch {
    throw new ApiError(
      res.statusText || "Invalid response from server",
      "INVALID_RESPONSE",
      res.status,
    );
  }

  if (!json || typeof json !== "object") {
    throw new ApiError("Invalid response from server", "INVALID_RESPONSE", res.status);
  }

  if (!json.success) {
    throw new ApiError(
      json.error?.message || "Request failed",
      json.error?.code || "REQUEST_FAILED",
      res.status,
      json.error?.details,
    );
  }

  return json.data;
}

export type UploadProgress = {
  loaded: number;
  total: number;
  percent: number;
};

/** XHR upload with progress events (browser FormData). */
export function uploadWithProgress<T>(
  path: string,
  formData: FormData,
  onProgress?: (progress: UploadProgress) => void,
  opts?: { token?: string | null; auth?: boolean },
): Promise<T> {
  const url = `${getApiBase()}${path.startsWith("/") ? path : `/${path}`}`;
  const auth = opts?.auth !== false;
  const bearer = opts?.token === undefined ? getStoredToken() : opts.token;

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Accept", "application/json");
    if (auth && bearer) {
      xhr.setRequestHeader("Authorization", `Bearer ${bearer}`);
    }
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || event.total <= 0) return;
      const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
      onProgress?.({ loaded: event.loaded, total: event.total, percent });
    };
    xhr.onload = () => {
      let json: ApiResponse<T> | null = null;
      try {
        json = JSON.parse(xhr.responseText) as ApiResponse<T>;
      } catch {
        reject(
          new ApiError("Invalid response from server", "INVALID_RESPONSE", xhr.status),
        );
        return;
      }
      if (!json?.success) {
        reject(
          new ApiError(
            json?.error?.message || "Request failed",
            json?.error?.code || "REQUEST_FAILED",
            xhr.status,
            json?.error?.details,
          ),
        );
        return;
      }
      resolve(json.data);
    };
    xhr.onerror = () => {
      reject(new ApiError("Network request failed", "NETWORK_ERROR", 0));
    };
    xhr.send(formData);
  });
}

/**
 * Hit /health to wake a sleeping Render free-tier service before auth.
 * Never throws — login should still be attempted even if wake fails.
 */
export async function wakeApiIfNeeded(timeoutMs = 90000): Promise<boolean> {
  try {
    await apiRequest<{ status?: string }>("/health", {
      method: "GET",
      auth: false,
      timeoutMs,
    });
    return true;
  } catch {
    return false;
  }
}

export const api = {
  get: <T>(path: string, opts?: Omit<RequestOptions, "method" | "body">) =>
    apiRequest<T>(path, { ...opts, method: "GET" }),
  post: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, "method" | "body">) =>
    apiRequest<T>(path, { ...opts, method: "POST", body }),
  put: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, "method" | "body">) =>
    apiRequest<T>(path, { ...opts, method: "PUT", body }),
  patch: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, "method" | "body">) =>
    apiRequest<T>(path, { ...opts, method: "PATCH", body }),
  delete: <T>(path: string, opts?: Omit<RequestOptions, "method" | "body">) =>
    apiRequest<T>(path, { ...opts, method: "DELETE" }),
  upload: <T>(path: string, formData: FormData, opts?: Omit<RequestOptions, "method" | "formData">) =>
    apiRequest<T>(path, { ...opts, method: "POST", formData }),
  uploadWithProgress,
  wakeApiIfNeeded,
};

export function buildQuery(params: Record<string, string | number | boolean | undefined | null>) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    q.set(key, String(value));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}
