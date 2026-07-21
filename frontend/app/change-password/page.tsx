"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { toast } from "sonner"
import { ArrowLeft, KeyRound, Loader2 } from "lucide-react"

import { apiPost } from "@/lib/api"
import { useAuthStore } from "@/store/auth"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { LanguageSwitcher } from "@/components/LanguageSwitcher"
import { useTranslations } from "next-intl"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

type FormValues = {
  current_password: string
  new_password: string
  confirm_password: string
}

function roleHome(nodeType: string | undefined) {
  if (nodeType === "ADMIN") return "/admin"
  if (nodeType === "INSPECTOR") return "/inspector"
  return "/dashboard"
}

export default function ChangePasswordPage() {
  const t = useTranslations("auth")
  const tCommon = useTranslations("common")
  const router = useRouter()
  const profile = useAuthStore((s) => s.profile)
  const accessToken = useAuthStore((s) => s.accessToken)
  const [loading, setLoading] = useState(false)
  const schema = useMemo(() => z
    .object({
      current_password: z.string().min(8, t("currentRequired")),
      new_password: z
        .string()
        .min(8, t("minimumEight"))
        .regex(/[A-Z]/, t("uppercaseRequired"))
        .regex(/[a-z]/, t("lowercaseRequired"))
        .regex(/[0-9]/, t("numberRequired")),
      confirm_password: z.string().min(8, t("confirmRequired")),
    })
    .refine((d) => d.new_password === d.confirm_password, {
      path: ["confirm_password"],
      message: t("passwordMismatch"),
    })
    .refine((d) => d.new_password !== d.current_password, {
      path: ["new_password"],
      message: t("passwordMustDiffer"),
    }), [t])

  const backHref = roleHome(profile?.node_type)

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema) })

  const onSubmit = async (values: FormValues) => {
    if (!accessToken) {
      router.replace("/sign-in")
      return
    }
    setLoading(true)
    try {
      await apiPost("/v1/auth/change-password", {
        current_password: values.current_password,
        new_password: values.new_password,
      })
      toast.success(t("passwordChanged"))
      reset()
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : t("changePasswordFailed")
      toast.error(message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="relative min-h-screen flex items-center justify-center bg-slate-50 px-4 py-12">
      <div className="absolute right-4 top-4"><LanguageSwitcher /></div>
      <div className="w-full max-w-md space-y-4">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3 w-3" />
          {tCommon("back")}
        </Link>

        <Card>
          <CardHeader className="pb-4">
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-lg bg-slate-900 flex items-center justify-center">
                <KeyRound className="h-4 w-4 text-white" />
              </div>
              <div>
                <CardTitle>{t("changePasswordTitle")}</CardTitle>
                <CardDescription>
                  {t("changePasswordDescription")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                handleSubmit(onSubmit)(e)
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor="current_password">{t("currentPassword")}</Label>
                <Input
                  id="current_password"
                  type="password"
                  autoComplete="current-password"
                  {...register("current_password")}
                />
                {errors.current_password && (
                  <p className="text-xs text-destructive">
                    {errors.current_password.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="new_password">{t("newPassword")}</Label>
                <Input
                  id="new_password"
                  type="password"
                  autoComplete="new-password"
                  {...register("new_password")}
                />
                {errors.new_password && (
                  <p className="text-xs text-destructive">
                    {errors.new_password.message}
                  </p>
                )}
                <p className="text-[11px] text-muted-foreground">
                  {t("passwordHint")}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="confirm_password">{t("confirmPassword")}</Label>
                <Input
                  id="confirm_password"
                  type="password"
                  autoComplete="new-password"
                  {...register("confirm_password")}
                />
                {errors.confirm_password && (
                  <p className="text-xs text-destructive">
                    {errors.confirm_password.message}
                  </p>
                )}
              </div>

              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    {t("updating")}
                  </>
                ) : (
                  t("updatePassword")
                )}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
