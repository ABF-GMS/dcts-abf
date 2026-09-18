import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios"
import { localizeApiError, translateMessage, type MessageParams } from "@/i18n/client"
import { describeFieldIssue, type ApiError, type ApiFieldIssue } from "@/lib/errors"

interface BackendErrorBody {
  error?: {
    code: string
    message: string
    field?: string
    params?: MessageParams
    errors?: ApiFieldIssue[]
  }
  meta?: { request_id?: string }
}

export const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8101",
  headers: { 
    "Content-Type": "application/json",
  },
})

// Attach Bearer token from localStorage on every request
api.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    const token = localStorage.getItem("access_token")
    if (token) {
      config.headers.Authorization = `Bearer ${token}`
    }
  }
  return config
})

// Unwrap the { success, data, error } envelope
api.interceptors.response.use(
  (response) => {
    // Pass raw response through — callers destructure .data themselves
    return response
  },
  async (error: AxiosError<BackendErrorBody>) => {
    const originalRequest = error.config as
      | (InternalAxiosRequestConfig & { _retry?: boolean })
      | undefined

    // ── Token Refresh Logic ──
    // If we get a 401 and haven't tried refreshing yet
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
      originalRequest._retry = true

      try {
        const authDataStr = localStorage.getItem("dcts-auth")
        if (authDataStr) {
          const authData = JSON.parse(authDataStr)
          const refreshToken = authData?.state?.refreshToken

          if (refreshToken) {
            // Call the refresh endpoint
            const res = await axios.post<{ data: { access_token: string, id_token: string } }>(
              `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8101"}/v1/auth/refresh`,
              { refresh_token: refreshToken }
            )

            const { access_token, id_token } = res.data.data

            // 1. Update localStorage access_token directly
            localStorage.setItem("access_token", access_token)

            // 2. Update the cookie for Next.js middleware
            document.cookie = `access_token=${access_token}; path=/; max-age=${60 * 60 * 24 * 7}; SameSite=Lax`

            // 3. Update the persisted Zustand store directly to avoid circular dependency
            authData.state.accessToken = access_token
            authData.state.idToken = id_token
            localStorage.setItem("dcts-auth", JSON.stringify(authData))

            // 4. Retry the original request with the new token
            originalRequest.headers.Authorization = `Bearer ${access_token}`
            return api(originalRequest)
          }
        }
      } catch (refreshError) {
        // If refresh fails (e.g. refresh token is also expired), clear everything and kick to login
        localStorage.removeItem("access_token")
        localStorage.removeItem("dcts-auth")
        document.cookie = "access_token=; path=/; max-age=0"
        document.cookie = "node_type=; path=/; max-age=0"
        window.location.href = "/sign-in"
        return Promise.reject(refreshError)
      }
    }

    // Normalise backend error envelope into a plain JS Error so callers
    // can do catch(e) and read e.message without digging into AxiosError
    const backendError = error.response?.data?.error
    if (backendError) {
      const fieldIssues = backendError.errors ?? []
      // A validation error's own message names the raw field; phrase the
      // first failed field for people instead.
      const message =
        backendError.code === "VALIDATION_ERROR" && fieldIssues.length
          ? describeFieldIssue(fieldIssues[0])
          : localizeApiError(backendError.code, backendError.message, backendError.params)
      const enriched = new Error(message) as ApiError
      enriched.code = backendError.code
      enriched.field = backendError.field
      enriched.status = error.response!.status
      enriched.params = backendError.params
      enriched.errors = fieldIssues
      enriched.reference = error.response?.data?.meta?.request_id
      return Promise.reject(enriched)
    }
    if (!error.response && error.config) {
      // Request never reached the server (offline, DNS, server down, CORS).
      const offline = new Error(
        translateMessage("apiErrors.NETWORK_ERROR") ??
          "Couldn't reach the server. Check your internet connection and try again.",
      ) as ApiError
      offline.code = "NETWORK_ERROR"
      offline.status = 0
      return Promise.reject(offline)
    }
    return Promise.reject(error)
  }
)

// ─── Typed helpers ─────────────────────────────────────────────────────────

export interface ApiData<T> {
  success: boolean
  data: T
  meta: { request_id: string; timestamp: string }
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await api.get<ApiData<T>>(path)
  return res.data.data
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  const res = await api.post<ApiData<T>>(path, body)
  return res.data.data
}

export async function apiPut<T>(path: string, body?: unknown): Promise<T> {
  const res = await api.put<ApiData<T>>(path, body)
  return res.data.data
}

export async function apiDelete<T>(path: string): Promise<T> {
  const res = await api.delete<ApiData<T>>(path)
  return res.data.data
}

export async function apiPatch<T>(path: string, body?: unknown): Promise<T> {
  const res = await api.patch<ApiData<T>>(path, body)
  return res.data.data
}
