import axios, { AxiosError } from "axios"

export const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000",
  headers: { "Content-Type": "application/json" },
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
  (error: AxiosError<{ error?: { code: string; message: string; field?: string } }>) => {
    // Normalise backend error envelope into a plain JS Error so callers
    // can do catch(e) and read e.message without digging into AxiosError
    const backendError = error.response?.data?.error
    if (backendError) {
      const enriched = new Error(backendError.message) as Error & {
        code: string
        field?: string
        status: number
      }
      enriched.code = backendError.code
      enriched.field = backendError.field
      enriched.status = error.response!.status
      return Promise.reject(enriched)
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
