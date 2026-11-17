import { apiGet } from "@/lib/api"
import type {
  FlowchartResponse,
  NodeType,
  StakeholderListResponse,
  HeatMetric,
  HeatPeriod,
  HeatmapResponse,
  ScheduleClass,
  StakeholderResponse,
} from "@/types"

function qs(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v))
  }
  const s = p.toString()
  return s ? `?${s}` : ""
}

/** Admin-only monitoring views: flowchart, heat map and stakeholder page. */
export const analysisApi = {
  flowchart: (params: {
    from_date: string
    to_date: string
    manufacturer_id?: string
    drug_code?: string
    /** The manufacturer's own batch number. Matched exactly, ignoring case. */
    batch_no?: string
  }) => apiGet<FlowchartResponse>(`/v1/admin/flowchart${qs(params)}`),

  heatmap: (params: {
    metric: HeatMetric
    period: HeatPeriod
    as_of?: string
    drug_code?: string
    schedule_class?: ScheduleClass
    /** Only with period="custom", and then all four are required. */
    current_from?: string
    current_to?: string
    compare_from?: string
    compare_to?: string
  }) => apiGet<HeatmapResponse>(`/v1/admin/heatmap${qs(params)}`),

  /** Picker source for both the flowchart and stakeholder views. */
  stakeholders: (params?: { node_type?: NodeType }) =>
    apiGet<StakeholderListResponse>(`/v1/admin/stakeholders${qs(params ?? {})}`),

  stakeholder: (nodeId: string, params?: { drug_code?: string }) =>
    apiGet<StakeholderResponse>(
      `/v1/admin/stakeholders/${nodeId}${qs(params ?? {})}`,
    ),
}
