import { redirect } from "next/navigation"

// Root path bounces to sign-in; middleware redirects to /dashboard
// if the user already has a valid token cookie.
export default function RootPage() {
  redirect("/sign-in")
}
