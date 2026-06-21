// Inspector review queue for wholesaler/retailer per-drug authorizations.
// Backend endpoint /v1/inspector/drug-authorizations returns authorizations
// in the caller's district only (admins see all). Shares the admin page.
export { default } from "@/app/admin/drug-authorizations/page"
