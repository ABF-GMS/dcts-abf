import { create } from "zustand"
import { persist } from "zustand/middleware"
import type { FirmProfile, AuthTokens } from "@/types"
import { api, apiGet, apiPost } from "@/lib/api"
import { clearQueryCache } from "@/lib/queryCache"

interface AuthState {
  accessToken: string | null
  idToken: string | null
  refreshToken: string | null
  profile: FirmProfile | null
  isHydrated: boolean

  signIn: (email: string, password: string) => Promise<{ redirectTo: string }>
  signOut: () => void
  fetchProfile: () => Promise<FirmProfile>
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
        // Anything cached belongs to whoever was signed in before. Query keys
        // are constants, not scoped to a firm, so a leftover entry would be
        // served to this user as their own data.
        clearQueryCache()
        const tokens = await apiPost<AuthTokens>("/v1/auth/token", { email, password })
        localStorage.setItem("access_token", tokens.access_token)
        document.cookie = `access_token=${tokens.access_token}; path=/; max-age=${60 * 60 * 24 * 7}; SameSite=Lax`
        set({
          accessToken: tokens.access_token,
          idToken: tokens.id_token,
          refreshToken: tokens.refresh_token,
        })
        const profile = await get().fetchProfile()
        const redirectTo =
          profile.node_type === "ADMIN" ? "/admin" :
          profile.node_type === "INSPECTOR" ? "/inspector" :
          "/dashboard"
        document.cookie = `node_type=${profile.node_type}; path=/; max-age=${60 * 60 * 24 * 7}; SameSite=Lax`
        return { redirectTo }
      },

      signOut: () => {
        const token = localStorage.getItem("access_token")
        if (token) {
          void api.post("/v1/auth/logout", undefined, {
            headers: { Authorization: `Bearer ${token}` },
          }).catch(() => undefined)
        }
        localStorage.removeItem("access_token")
        document.cookie = "access_token=; path=/; max-age=0"
        document.cookie = "node_type=; path=/; max-age=0"
        // Tokens alone are not enough: the fetched data has to go too, or the
        // next person to sign in on this browser sees this firm's stock,
        // transactions and identity until each query refetches.
        clearQueryCache()
        set({ accessToken: null, idToken: null, refreshToken: null, profile: null })
      },

      fetchProfile: async () => {
        const profile = await apiGet<FirmProfile>("/v1/firms/me")
        set({ profile })
        return profile
      },

      hydrate: () => {
        const { accessToken } = get()
        if (accessToken) {
          localStorage.setItem("access_token", accessToken)
          document.cookie = `access_token=${accessToken}; path=/; max-age=${60 * 60 * 24 * 7}; SameSite=Lax`
        }
        const { profile } = get()
        if (profile?.node_type) {
          document.cookie = `node_type=${profile.node_type}; path=/; max-age=${60 * 60 * 24 * 7}; SameSite=Lax`
        }
        set({ isHydrated: true })
      },
    }),
    {
      name: "dcts-auth",
      partialize: (state) => ({
        accessToken: state.accessToken,
        idToken: state.idToken,
        refreshToken: state.refreshToken,
      }),
    }
  )
)
