import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const configured = Boolean(supabaseUrl && supabaseAnonKey)
export const supabase = configured ? createClient(supabaseUrl!, supabaseAnonKey!) : null

export type Point = { time: number; value: number; name?: string }
export type MonitoringData = {
  generatedAt: string
  refreshSeconds: number
  cpu: number | null
  memory: number | null
  disk: number | null
  containers: number | null
  network: { time: number; rx: number; tx: number }[]
  cpuByImage: { name: string; value: number }[]
  memoryByImage: { name: string; value: number }[]
  table: { name: string; memory: number; cpu: number }[]
  requestsPerSecond: number
  errorRate: number
  requestsByService: { time: number; series: { name: string; value: number }[] }[]
  errorsByService: { time: number; series: { name: string; value: number }[] }[]
  latencyP95: { time: number; series: { name: string; value: number }[] }[]
  latencyP99: { time: number; series: { name: string; value: number }[] }[]
  traces: { total: number; averageMs: number | null; maxMs: number | null; errorCount: number; limit: number; timeline: { time: number; averageMs: number; maxMs: number }[] } | null
  traceSourceAvailable: boolean
  traceQueryFailed: boolean
  services: string[]
  internalServices: { name: string; status: number | null }[]
}
export type RangeKey = '1h' | '6h' | '24h'
export type MonitoringRequest = { imageFilter?: string; service?: string; range?: RangeKey }

export async function loadMonitoring(options: MonitoringRequest = {}): Promise<MonitoringData> {
  if (!supabase) throw new Error('Configure as variáveis do Supabase para habilitar o portal.')
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('Sua sessão expirou. Entre novamente.')
  const { data, error } = await supabase.functions.invoke('monitoring-data', {
    body: { imageFilter: options.imageFilter ?? '', service: options.service ?? '', range: options.range ?? '1h' },
    headers: { Authorization: `Bearer ${session.access_token}` },
  })
  if (error) throw new Error(error.message || 'Falha ao consultar o monitoramento.')
  if (data?.error) throw new Error(data.error)
  return data as MonitoringData
}


export type InfrastructureReport = {
  start: string; end: string; generatedAt: string; periodHours: number;
  metrics: { cpuAverage:number|null; memoryAverage:number|null; diskAverage:number|null; requestsPerSecondAverage:number|null; http5xxAverage:number|null; latencyP95Maximum:number|null; latencyP99Maximum:number|null; containersMaximum:number|null; networkReceiveBytesPerSecond:number|null; networkTransmitBytesPerSecond:number|null };
  services: { name:string; availability:number|null; hadOutage:boolean; estimatedDowntimeHours:number|null }[];
  serviceCount:number; servicesWithOutage:number; queryErrors:{query:string;error:string}[];
}
export async function loadInfrastructureReport(start:string,end:string):Promise<InfrastructureReport>{
  if(!supabase) throw new Error('Relatórios exigem conexão autenticada com o Supabase.')
  const {data:{session}}=await supabase.auth.getSession()
  if(!session) throw new Error('Sua sessão expirou. Entre novamente.')
  const {data,error}=await supabase.functions.invoke('monitoring-data',{body:{action:'infrastructure-report',start,end},headers:{Authorization:`Bearer ${session.access_token}`}})
  if(error) throw new Error(error.message||'Falha ao gerar relatório.')
  if(data?.error) throw new Error(data.error)
  return data.report as InfrastructureReport
}
