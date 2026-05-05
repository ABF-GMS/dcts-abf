import { create } from "zustand"
import { persist } from "zustand/middleware"
import type { FirmProfile, AuthTokens } from "@/types"
import { apiGet, apiPost } from "@/lib/api"

interface AuthState {
  accessToken: string | null
  idToken: string | null
  refreshToken: string | null
  profile: FirmProfile | null
  isHydrated: boolean

  signIn: (email: string, password: string) => Promise<void>
  signOut: () => void
  fetchProfile: () => Promise<void>
  hydrate: () => void
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      accessToken: null,
      idToken: null,
      refreshToken: null,
      profile: null,
      isHydrated: false,

      signIn: async (email, password) => {
        const tokens = await apiPost<AuthTokens>("/v1/auth/token", {
          email,
          password,
        })
        // Persist tokens in localStorage (for axios interceptor)
        // and in a cookie (for Next.js middleware route protection)
        localStorage.setItem("access_token", tokens.access_token)
        document.cookie = `access_token=${tokens.access_token}; path=/; max-age=${60 * 60 * 24 * 7}; SameSite=Lax`
        set({
          accessToken: tokens.access_token,
          idToken: tokens.id_token,
          refreshToken: tokens.refresh_token,
        })
        // Load profile immediately after sign-in
        await get().fetchProfile()
      },

      signOut: () => {
        localStorage.removeItem("access_token")
        document.cookie = "access_token=; path=/; max-age=0"
        set({ accessToken: null, idToken: null, refreshToken: null, profile: null })
      },

      fetchProfile: async () => {
        const profile = await apiGet<FirmProfile>("/v1/firms/me")
        set({ profile })
      },

      hydrate: () => {
        // Called once on mount; zustand-persist already rehydrated tokens.
        // Sync the raw localStorage key that axios reads and ensure cookie exists.
        const { accessToken } = get()
        if (accessToken) {
          localStorage.setItem("access_token", accessToken)
          document.cookie = `access_token=${accessToken}; path=/; max-age=${60 * 60 * 24 * 7}; SameSite=Lax`
        }
        set({ isHydrated: true })
      },
    }),
    {
      name: "dcts-auth",
      // Only persist tokens — profile is always re-fetched on mount
      partialize: (state) => ({
        accessToken: state.accessToken,
        idToken: state.idToken,
        refreshToken: state.refreshToken,
      }),
    }
  )
)
