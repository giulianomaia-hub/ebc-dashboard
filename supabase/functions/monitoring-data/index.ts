import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': Deno.env.get('PORTAL_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
function escapePromRegex(value: string) { return value.replace(/[\\.*+?^${}()|[\]]/g, '\\$&') }
type Field = { name: string; labels?: Record<string,string>; type?: string; config?: { displayName?: string; unit?: string } }
type Frame = { schema?: { fields?: Field[] }; data?: { values?: unknown[][] } }
type QueryResult = { results?: Record<string, { frames?: Frame[]; error?: string }> }
type TraceRow = { traceId: string; startTime: number; durationMs: number; error: boolean }
function jaegerRows(frames: Frame[]): TraceRow[] {
  const rows: TraceRow[] = []
  for (const frame of frames) {
    const fields = frame.schema?.fields ?? []
    const columns = frame.data?.values ?? []
    const normalized = (value: string) => value.toLowerCase().replace(/[\s_()-]/g, '')
    const idx = (names: string[]) => fields.findIndex(f => names.includes(normalized(f.name)) || names.includes(normalized(f.config?.displayName ?? '')))
    const idI = idx(['traceid'])
    const timeI = idx(['starttime', 'time'])
    const durI = idx(['duration', 'durationus', 'durationµs', 'durationms'])
    const errorI = idx(['error', 'iserror'])
    const n = Math.max(0, ...columns.map(c => c?.length ?? 0))
    for (let i = 0; i < n; i++) {
      const rawId = idI >= 0 ? columns[idI]?.[i] : undefined
      if (rawId == null || String(rawId).length === 0) continue
      const rawTime = timeI >= 0 ? columns[timeI]?.[i] : undefined
      const rawDuration = durI >= 0 ? columns[durI]?.[i] : undefined
      let startTime = typeof rawTime === 'string' && !/^\d+(\.\d+)?$/.test(rawTime)
        ? Date.parse(rawTime)
        : Number(rawTime)
      if (Number.isFinite(startTime)) {
        startTime = startTime > 1e17 ? startTime / 1e6 : startTime > 1e14 ? startTime / 1000 : startTime > 1e11 ? startTime : startTime * 1000
      }
      let durationMs = Number(rawDuration)
      if (!Number.isFinite(durationMs) && typeof rawDuration === 'string') {
        const match = rawDuration.trim().match(/^([0-9]+(?:\.[0-9]+)?)\s*(ns|µs|us|ms|s)?$/i)
        if (match) {
          const amount = Number(match[1]), unit = (match[2] ?? fields[durI]?.config?.unit ?? 'µs').toLowerCase()
          durationMs = unit === 'ns' ? amount / 1e6 : unit === 'ms' ? amount : unit === 's' ? amount * 1000 : amount / 1000
        }
      } else if (Number.isFinite(durationMs)) {
        const unit = (fields[durI]?.config?.unit ?? '').toLowerCase()
        durationMs = unit === 'ns' ? durationMs / 1e6 : unit === 'ms' ? durationMs : unit === 's' ? durationMs * 1000 : durationMs / 1000
      }
      if (!Number.isFinite(startTime) || !Number.isFinite(durationMs)) continue
      const rawError = errorI >= 0 ? columns[errorI]?.[i] : false
      rows.push({ traceId: String(rawId), startTime, durationMs, error: rawError === true || String(rawError).toLowerCase() === 'true' })
    }
  }
  return rows
}
function traceTimeline(rows: TraceRow[], range: string) {
  const bucketMs = range === '24h' ? 15 * 60_000 : range === '6h' ? 5 * 60_000 : 60_000
  const buckets = new Map<number, number[]>()
  for (const row of rows) { const t = Math.floor(row.startTime / bucketMs) * bucketMs; if (!buckets.has(t)) buckets.set(t, []); buckets.get(t)!.push(row.durationMs) }
  return [...buckets.entries()].sort((a,b)=>a[0]-b[0]).map(([time, ds]) => ({ time, averageMs: ds.reduce((a,b)=>a+b,0)/ds.length, maxMs: Math.max(...ds) }))
}
function framesFor(result: QueryResult, refId: string): Frame[] { return result.results?.[refId]?.frames ?? [] }
function values(frame: Frame) {
  const fields=frame.schema?.fields??[], data=frame.data?.values??[]
  const ti=fields.findIndex(f=>f.name.toLowerCase()==='time')
  let vi=fields.findIndex((f,i)=>i!==ti&&(f.name==='Value'||f.type==='number'))
  if(vi<0)vi=fields.length-1
  return { fields, times:data[ti]??[], nums:data[vi]??[], vi, ti }
}
function lastValue(frames: Frame[]): number | null {
  for(const frame of frames){const v=values(frame).nums;for(let i=v.length-1;i>=0;i--){const n=Number(v[i]);if(Number.isFinite(n))return n}}
  return null
}
function points(frames: Frame[]) {
  const out:{time:number;value:number}[]=[]
  for(const frame of frames){const v=values(frame);v.nums.forEach((x,i)=>{const n=Number(x);if(Number.isFinite(n))out.push({time:Number(v.times[i]??Date.now()),value:n})})}
  return out
}
function frameLabels(frame: Frame): Record<string, string> {
  const v = values(frame)
  // No formato DataFrame do Grafana, os labels da série normalmente ficam
  // associados ao campo numérico (Value), não necessariamente ao primeiro campo.
  return v.fields[v.vi]?.labels
    ?? v.fields.find(f => f.labels && Object.keys(f.labels).length > 0)?.labels
    ?? {}
}
function displaySeriesName(labels: Record<string, string>, fallback = 'serviço') {
  const image = labels.image
  const imageName = image?.split('/').pop()?.replace(/:.*/, '')
  return labels.app || imageName || labels.container || labels.name || labels.job || fallback
}
function seriesByName(frames: Frame[]) {
  return frames.map(frame => {
    const v = values(frame)
    const labels = frameLabels(frame)
    const name = displaySeriesName(labels, v.fields[v.vi]?.name || 'serviço')
    const n = Number(v.nums.at(-1))
    return { name, value: Number.isFinite(n) ? n : 0 }
  }).sort((a, b) => b.value - a.value)
}
function timeSeries(frames: Frame[]) {
  const map = new Map<number, Map<string, number>>()
  for (const frame of frames) {
    const v = values(frame)
    const labels = frameLabels(frame)
    const name = displaySeriesName(labels, v.fields[v.vi]?.name || 'serviço')
    v.nums.forEach((x, i) => {
      const n = Number(x), t = Number(v.times[i])
      if (Number.isFinite(n) && Number.isFinite(t)) {
        if (!map.has(t)) map.set(t, new Map())
        map.get(t)!.set(name, n)
      }
    })
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0])
    .map(([time, m]) => ({ time, series: [...m.entries()].map(([name, value]) => ({ name, value })) }))
}
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405)
  try {
    const authHeader=req.headers.get('Authorization')
    if(!authHeader?.startsWith('Bearer '))return json({error:'Autenticação necessária.'},401)
    const supabaseUrl=Deno.env.get('SUPABASE_URL')!,anonKey=Deno.env.get('SUPABASE_ANON_KEY')!
    const userClient=createClient(supabaseUrl,anonKey,{global:{headers:{Authorization:authHeader}}})
    const {data:userData,error:userError}=await userClient.auth.getUser()
    if(userError||!userData.user)return json({error:'Sessão inválida ou expirada.'},401)
    const {data:access,error:accessError}=await userClient.from('portal_access').select('enabled').eq('user_id',userData.user.id).maybeSingle()
    if(accessError||access?.enabled!==true)return json({error:'Seu usuário ainda não está autorizado a consultar o monitoramento.'},403)
    const grafanaUrl=Deno.env.get('GRAFANA_URL'),grafanaToken=Deno.env.get('GRAFANA_SERVICE_ACCOUNT_TOKEN'),datasourceUid=Deno.env.get('GRAFANA_DATASOURCE_UID')??'prometheus'
    if(!grafanaUrl||!grafanaToken)return json({error:'Integração Grafana ainda não configurada no backend.'},503)
    const body=await req.json().catch(()=>({}))
    if (body?.action === 'infrastructure-report') {
      const startMs = Date.parse(String(body.start ?? ''))
      const endMs = Date.parse(String(body.end ?? ''))
      const nowMs = Date.now()
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || endMs > nowMs + 60_000) {
        return json({ error: 'Informe um período válido, com início anterior ao fim e sem datas futuras.' }, 400)
      }
      const periodMs = endMs - startMs
      if (periodMs < 60 * 60_000 || periodMs > 30 * 24 * 60 * 60_000) {
        return json({ error: 'O período do relatório deve ser de no mínimo 1 hora e no máximo 30 dias.' }, 400)
      }
      const hours = Math.max(1, Math.ceil(periodMs / 3_600_000))
      const totalMinutes = Math.max(60, Math.ceil(periodMs / 60_000))
      const windowRange = `${Math.floor(totalMinutes / 60)}h${totalMinutes % 60}m`
      const base = grafanaUrl.replace(/\/$/,'')
      const reportQueries = [
        {refId:'CPU',datasource:{type:'prometheus',uid:datasourceUid},expr:`avg_over_time((100 - avg by (instance) (rate(node_cpu_seconds_total{job=\"node-exporter\",mode=\"idle\"}[5m])) * 100)[${windowRange}:5m])`,instant:true,range:false,format:'time_series'},
        {refId:'MEM',datasource:{type:'prometheus',uid:datasourceUid},expr:`avg_over_time(((1 - (node_memory_MemAvailable_bytes{job=\"node-exporter\"} / node_memory_MemTotal_bytes{job=\"node-exporter\"})) * 100)[${windowRange}:5m])`,instant:true,range:false,format:'time_series'},
        {refId:'DISK',datasource:{type:'prometheus',uid:datasourceUid},expr:`avg_over_time(((1 - (node_filesystem_avail_bytes{job=\"node-exporter\",mountpoint=\"/\"} / node_filesystem_size_bytes{job=\"node-exporter\",mountpoint=\"/\"})) * 100)[${windowRange}:5m])`,instant:true,range:false,format:'time_series'},
        {refId:'REQ',datasource:{type:'prometheus',uid:datasourceUid},expr:`avg_over_time((sum(rate(http_server_duration_milliseconds_count[5m])) or sum(rate(http_server_request_duration_seconds_count[5m])))[${windowRange}:5m])`,instant:true,range:false,format:'time_series'},
        {refId:'ERR',datasource:{type:'prometheus',uid:datasourceUid},expr:`avg_over_time((100 * (sum(rate(http_server_duration_milliseconds_count{http_status_code=~\"5..\"}[5m])) or sum(rate(http_server_request_duration_seconds_count{http_response_status_code=~\"5..\"}[5m]))) / (sum(rate(http_server_duration_milliseconds_count[5m])) or sum(rate(http_server_request_duration_seconds_count[5m]))))[${windowRange}:5m])`,instant:true,range:false,format:'time_series'},
        {refId:'P95',datasource:{type:'prometheus',uid:datasourceUid},expr:`max_over_time(((histogram_quantile(0.95, sum by (le) (rate(http_server_duration_milliseconds_bucket[5m]))) or (1000 * histogram_quantile(0.95, sum by (le) (rate(http_server_request_duration_seconds_bucket[5m])))))[${windowRange}:5m]))`,instant:true,range:false,format:'time_series'},
        {refId:'P99',datasource:{type:'prometheus',uid:datasourceUid},expr:`max_over_time(((histogram_quantile(0.99, sum by (le) (rate(http_server_duration_milliseconds_bucket[5m]))) or (1000 * histogram_quantile(0.99, sum by (le) (rate(http_server_request_duration_seconds_bucket[5m])))))[${windowRange}:5m]))`,instant:true,range:false,format:'time_series'},
        {refId:'SVC_UP',datasource:{type:'prometheus',uid:datasourceUid},expr:`avg_over_time(probe_success{job=\"blackbox-interno\"}[${windowRange}]) * 100`,instant:true,range:false,format:'time_series'},
        {refId:'SVC_MIN',datasource:{type:'prometheus',uid:datasourceUid},expr:`min_over_time(probe_success{job=\"blackbox-interno\"}[${windowRange}])`,instant:true,range:false,format:'time_series'},
        {refId:'CONTAINERS',datasource:{type:'prometheus',uid:datasourceUid},expr:`max_over_time((count(count by (id) (container_last_seen{job=\"cadvisor\",image!=\"\",id!=\"/\"} > time() - 120))[${windowRange}:5m])`,instant:true,range:false,format:'time_series'},
        {refId:'RX',datasource:{type:'prometheus',uid:datasourceUid},expr:`avg_over_time((sum(rate(node_network_receive_bytes_total{job=\"node-exporter\",device!=\"lo\"}[5m])))[${windowRange}:5m])`,instant:true,range:false,format:'time_series'},
        {refId:'TX',datasource:{type:'prometheus',uid:datasourceUid},expr:`avg_over_time((sum(rate(node_network_transmit_bytes_total{job=\"node-exporter\",device!=\"lo\"}[5m])))[${windowRange}:5m])`,instant:true,range:false,format:'time_series'}
      ]
      const reportResponse = await fetch(`${base}/api/ds/query`, {method:'POST',headers:{Authorization:`Bearer ${grafanaToken}`,'Content-Type':'application/json'},body:JSON.stringify({from:String(startMs),to:String(endMs),queries:reportQueries})})
      if (!reportResponse.ok) {
        const detail = await reportResponse.text()
        console.error('Grafana report query failed', reportResponse.status, detail.slice(0,3000))
        return json({error:`Falha ao consultar o histórico no Prometheus (HTTP ${reportResponse.status}).`},502)
      }
      const reportResult = await reportResponse.json() as QueryResult
      const reportValue = (ref:string) => seriesByName(framesFor(reportResult,ref)).map(row=>({name:row.name,value:Number.isFinite(row.value)?row.value:null}))
      const serviceUptime = reportValue('SVC_UP')
      const serviceMinimum = new Map(reportValue('SVC_MIN').map(row=>[row.name,row.value]))
      const services = serviceUptime.map(row=>({name:row.name,availability:row.value,hadOutage:serviceMinimum.get(row.name) === 0,estimatedDowntimeHours:row.value==null?null:((100-row.value)/100)*(periodMs/3_600_000)}))
      const metric = (ref:string) => { const rows=reportValue(ref); return rows.length ? rows.reduce((sum,row)=>sum+(row.value??0),0)/rows.length : null }
      return json({report:{start:new Date(startMs).toISOString(),end:new Date(endMs).toISOString(),generatedAt:new Date().toISOString(),periodHours:hours,metrics:{cpuAverage:metric('CPU'),memoryAverage:metric('MEM'),diskAverage:metric('DISK'),requestsPerSecondAverage:metric('REQ'),http5xxAverage:metric('ERR'),latencyP95Maximum:metric('P95'),latencyP99Maximum:metric('P99'),containersMaximum:metric('CONTAINERS'),networkReceiveBytesPerSecond:metric('RX'),networkTransmitBytesPerSecond:metric('TX')},services,serviceCount:services.length,servicesWithOutage:services.filter(x=>x.hadOutage).length,queryErrors:Object.entries(reportResult.results??{}).filter(([,v])=>v.error).map(([k,v])=>({query:k,error:v.error}))}})
    }
    const rawImage=typeof body.imageFilter==='string'?body.imageFilter.trim().slice(0,80):''
    const rawService=typeof body.service==='string'?body.service.trim().slice(0,100):''
    const imageRegex=rawImage?`.*${escapePromRegex(rawImage)}.*`:'.*'
    const serviceRegex=rawService?escapePromRegex(rawService):'.+'
    const range=body.range==='6h'?'6h':body.range==='24h'?'24h':'1h'
    const duration=range==='24h'?24:range==='6h'?6:1
    const now=Date.now(),from=now-duration*60*60*1000,step=range==='24h'?300000:range==='6h'?60000:15000
    const common=(expr:string,refId:string,instant=true)=>({refId,datasource:{type:'prometheus',uid:datasourceUid},expr,instant,range:!instant,format:'time_series',intervalMs:step,maxDataPoints:500})
    const reqExpr='(sum by (job) (rate(http_server_duration_milliseconds_count{job=~"'+serviceRegex+'"}[5m]))) or (sum by (job) (rate(http_server_request_duration_seconds_count{job=~"'+serviceRegex+'"}[5m])))'
    const errExpr='100 * ((sum by (job) (rate(http_server_duration_milliseconds_count{job=~"'+serviceRegex+'",http_status_code=~"5.."}[5m]))) or (sum by (job) (rate(http_server_request_duration_seconds_count{job=~"'+serviceRegex+'",http_response_status_code=~"5.."}[5m])))) / ((sum by (job) (rate(http_server_duration_milliseconds_count{job=~"'+serviceRegex+'"}[5m]))) or (sum by (job) (rate(http_server_request_duration_seconds_count{job=~"'+serviceRegex+'"}[5m]))))'
    const p95='(histogram_quantile(0.95, sum by (job, le) (rate(http_server_duration_milliseconds_bucket{job=~"'+serviceRegex+'"}[5m])))) or (1000 * histogram_quantile(0.95, sum by (job, le) (rate(http_server_request_duration_seconds_bucket{job=~"'+serviceRegex+'"}[5m]))))'
    const p99='(histogram_quantile(0.99, sum by (job, le) (rate(http_server_duration_milliseconds_bucket{job=~"'+serviceRegex+'"}[5m])))) or (1000 * histogram_quantile(0.99, sum by (job, le) (rate(http_server_request_duration_seconds_bucket{job=~"'+serviceRegex+'"}[5m]))))'
    const queries=[
      common('100 - (avg by (instance) (rate(node_cpu_seconds_total{job="node-exporter",mode="idle"}[5m])) * 100)','A'),
      common('(1 - (node_memory_MemAvailable_bytes{job="node-exporter"} / node_memory_MemTotal_bytes{job="node-exporter"})) * 100','B'),
      common('(1 - (node_filesystem_avail_bytes{job="node-exporter",mountpoint="/"} / node_filesystem_size_bytes{job="node-exporter",mountpoint="/"})) * 100','C'),
      common(`count(count by (id) (container_last_seen{job="cadvisor",image=~"${imageRegex}",image!="",id!="/"} > time() - 120))`,'D'),
      common('rate(node_network_receive_bytes_total{job="node-exporter",device!="lo"}[5m])','E',false),
      common('rate(node_network_transmit_bytes_total{job="node-exporter",device!="lo"}[5m])','F',false),
      // Mesmas expressões PromQL fornecidas pelo usuário para os painéis do Grafana.
      common(`topk(10, label_replace(sum by (image) (rate(container_cpu_usage_seconds_total{job="cadvisor", image=~"${imageRegex}"}[5m])) * 100, "app", "$1", "image", ".*/([^/:]+):.*"))`,'G'),
      common(`topk(10, label_replace(sum by (image) (container_memory_usage_bytes{job="cadvisor", image=~"${imageRegex}"}), "app", "$1", "image", ".*/([^/:]+):.*"))`,'H'),
      common(`label_replace(sum by (image) (container_memory_usage_bytes{job="cadvisor", image=~"${imageRegex}"}), "app", "$1", "image", ".*/([^/:]+):.*")`,'I'),
      common(`label_replace(sum by (image) (rate(container_cpu_usage_seconds_total{job="cadvisor", image=~"${imageRegex}"}[5m])) * 100, "app", "$1", "image", ".*/([^/:]+):.*")`,'J'),
      common(`sum(${reqExpr})`,'K'),
      common(`100 * sum((sum by (job) (rate(http_server_duration_milliseconds_count{job=~"${serviceRegex}",http_status_code=~"5.."}[5m]))) or (sum by (job) (rate(http_server_request_duration_seconds_count{job=~"${serviceRegex}",http_response_status_code=~"5.."}[5m])))) / sum((sum by (job) (rate(http_server_duration_milliseconds_count{job=~"${serviceRegex}"}[5m]))) or (sum by (job) (rate(http_server_request_duration_seconds_count{job=~"${serviceRegex}"}[5m]))))`,'L'),
      common(reqExpr,'M',false),common(errExpr,'N',false),common(p95,'O',false),common(p99,'P',false),
      // Disponibilidade dos serviços internos: mesma consulta do painel Grafana.
      common('max by (app) (probe_success{job="blackbox-interno"})','Q')
    ]
    // Consulta Prometheus isoladamente: uma falha no Jaeger não pode derrubar
    // os indicadores de infraestrutura.
    const grafanaBase = grafanaUrl.replace(/\/$/,'')
    const response = await fetch(`${grafanaBase}/api/ds/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${grafanaToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: String(from), to: String(now), queries })
    })
    if (!response.ok) {
      const detail = await response.text()
      console.error('Grafana Prometheus query failed', response.status, detail.slice(0, 4000))
      return json({ error: `Falha na consulta Prometheus (HTTP ${response.status}).` }, 502)
    }
    const result = await response.json() as QueryResult
    for (const [ref, item] of Object.entries(result.results ?? {})) {
      if (item?.error) console.error(`Grafana Prometheus ${ref}:`, item.error)
    }

    // Jaeger é consultado separadamente do Prometheus. Quando o portal está
    // em "Todos os serviços", descobrimos os serviços no próprio datasource
    // e executamos a busca para cada um, pois a variável $service do Grafana
    // não é expandida automaticamente pela API.
    let jaegerUid: string | null = null
    let traceQueryFailed = false
    try {
      const dsResponse = await fetch(`${grafanaBase}/api/datasources`, {
        headers: { Authorization: `Bearer ${grafanaToken}` }
      })
      if (!dsResponse.ok) {
        console.error('Grafana datasource discovery failed', dsResponse.status, (await dsResponse.text()).slice(0, 2000))
        traceQueryFailed = true
      } else {
        const sources = await dsResponse.json() as { uid?: string; type?: string; name?: string }[]
        jaegerUid = sources.find(ds => ds.type === 'jaeger')?.uid ?? null
      }
    } catch (e) {
      console.error('Não foi possível localizar a fonte Jaeger:', e)
      traceQueryFailed = true
    }

    if (jaegerUid) {
      try {
        let serviceNamesForJaeger: string[] = rawService ? [rawService] : []
        if (!rawService) {
          const servicesUrl = `${grafanaBase}/api/datasources/proxy/uid/${encodeURIComponent(jaegerUid)}/api/services`
          const servicesResponse = await fetch(servicesUrl, {
            headers: { Authorization: `Bearer ${grafanaToken}`, Accept: 'application/json' }
          })
          const servicesText = await servicesResponse.text()
          if (!servicesResponse.ok) {
            console.error('Jaeger service discovery failed', servicesResponse.status, servicesText.slice(0, 4000))
            throw new Error(`Não foi possível listar serviços Jaeger (HTTP ${servicesResponse.status}).`)
          }
          const servicesPayload = JSON.parse(servicesText) as unknown
          const serviceList = Array.isArray(servicesPayload)
            ? servicesPayload
            : (servicesPayload as { data?: unknown[]; services?: unknown[] })?.data
              ?? (servicesPayload as { services?: unknown[] })?.services
              ?? []
          serviceNamesForJaeger = serviceList
            .map(item => typeof item === 'string' ? item : (item as { name?: string })?.name)
            .filter((name): name is string => typeof name === 'string' && name.length > 0)
        }

        if (!serviceNamesForJaeger.length) {
          throw new Error('O datasource Jaeger não retornou serviços para consulta.')
        }

        // Consulta geral sem filtro para total e latências; consulta separada
        // com error=true para contar apenas traces com erro.
        const jaegerQueries = serviceNamesForJaeger.flatMap((serviceName, index) => ([
          {
            refId: `T${index}`,
            datasource: { type: 'jaeger', uid: jaegerUid },
            queryType: 'search',
            service: serviceName,
            operation: '',
            tags: '',
            minDuration: '',
            maxDuration: '',
            limit: 100
          },
          {
            refId: `E${index}`,
            datasource: { type: 'jaeger', uid: jaegerUid },
            queryType: 'search',
            service: serviceName,
            operation: '',
            tags: 'error=true',
            minDuration: '',
            maxDuration: '',
            limit: 100
          }
        ]))

        const jaegerResponse = await fetch(`${grafanaBase}/api/ds/query`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${grafanaToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: String(from), to: String(now), queries: jaegerQueries })
        })
        const jaegerText = await jaegerResponse.text()
        if (!jaegerResponse.ok) {
          console.error('Grafana Jaeger query failed', jaegerResponse.status, jaegerText.slice(0, 4000))
          throw new Error(`Consulta Jaeger falhou (HTTP ${jaegerResponse.status}).`)
        }

        const jaegerResult = JSON.parse(jaegerText) as QueryResult
        const traceFrames: Frame[] = []
        const errorFrames: Frame[] = []
        for (let i = 0; i < serviceNamesForJaeger.length; i++) {
          const traceResult = jaegerResult.results?.[`T${i}`]
          const errorResult = jaegerResult.results?.[`E${i}`]
          if (traceResult?.error) {
            console.error(`Grafana Jaeger T${i} (${serviceNamesForJaeger[i]}):`, traceResult.error)
            throw new Error(`Falha na busca de traces do serviço ${serviceNamesForJaeger[i]}.`)
          }
          if (errorResult?.error) {
            console.error(`Grafana Jaeger E${i} (${serviceNamesForJaeger[i]}):`, errorResult.error)
            throw new Error(`Falha na busca de erros do serviço ${serviceNamesForJaeger[i]}.`)
          }
          traceFrames.push(...(traceResult?.frames ?? []))
          errorFrames.push(...(errorResult?.frames ?? []))
        }
        result.results = {
          ...(result.results ?? {}),
          T: { frames: traceFrames },
          E2: { frames: errorFrames }
        }
      } catch (e) {
        console.error('Jaeger query failed:', e)
        traceQueryFailed = true
      }
    } else {
      console.warn('Fonte Jaeger não encontrada no Grafana; painel de traces ficará indisponível.')
      traceQueryFailed = true
    }

    const rx=points(framesFor(result,'E')),tx=points(framesFor(result,'F')),rxMap=new Map(rx.map(p=>[p.time,p.value])),txMap=new Map(tx.map(p=>[p.time,p.value]))
    const times=[...new Set([...rxMap.keys(),...txMap.keys()])].sort((a,b)=>a-b)
    const memoryMap=new Map(seriesByName(framesFor(result,'I')).map(x=>[x.name,x.value])),cpuMap=new Map(seriesByName(framesFor(result,'J')).map(x=>[x.name,x.value]))
    const names=[...new Set([...memoryMap.keys(),...cpuMap.keys()])]
    const serviceNames=[...new Set(['M','N','O','P'].flatMap(ref=>seriesByName(framesFor(result,ref)).map(x=>x.name)))].sort()
    const traceRows = jaegerRows(framesFor(result,'T'))
    const errorTraceRows = jaegerRows(framesFor(result,'E2'))
    const uniqueTraces = [...new Map(traceRows.map(row => [row.traceId, row])).values()]
    const uniqueErrors = new Set(errorTraceRows.map(row => row.traceId))
    const traceDurations = uniqueTraces.map(row => row.durationMs).filter(Number.isFinite)
    traceQueryFailed = traceQueryFailed || Boolean(result.results?.['T']?.error || result.results?.['E2']?.error)
    const traces = jaegerUid && !traceQueryFailed ? {
      total: uniqueTraces.length,
      averageMs: traceDurations.length ? traceDurations.reduce((a,b)=>a+b,0)/traceDurations.length : null,
      maxMs: traceDurations.length ? Math.max(...traceDurations) : null,
      errorCount: uniqueErrors.size,
      timeline: traceTimeline(uniqueTraces, range),
      limit: 100
    } : null
    return json({
      generatedAt:new Date().toISOString(),refreshSeconds:60,cpu:lastValue(framesFor(result,'A')),memory:lastValue(framesFor(result,'B')),disk:lastValue(framesFor(result,'C')),containers:lastValue(framesFor(result,'D')),
      network:times.map(time=>({time,rx:rxMap.get(time)??0,tx:txMap.get(time)??0})),
      cpuByImage:seriesByName(framesFor(result,'G')),memoryByImage:seriesByName(framesFor(result,'H')).map(x=>({...x,value:x.value/1024/1024})),
      table:names.map(name=>({name,memory:memoryMap.get(name)??0,cpu:cpuMap.get(name)??0})).sort((a,b)=>b.memory-a.memory),
      requestsPerSecond:lastValue(framesFor(result,'K')),errorRate:lastValue(framesFor(result,'L')),services:serviceNames,
      requestsByService:timeSeries(framesFor(result,'M')),errorsByService:timeSeries(framesFor(result,'N')),latencyP95:timeSeries(framesFor(result,'O')),latencyP99:timeSeries(framesFor(result,'P')),traces,traceSourceAvailable:Boolean(jaegerUid),traceQueryFailed,
      internalServices:seriesByName(framesFor(result,'Q')).map(item=>({name:item.name,status:Number.isFinite(item.value)?item.value:null}))
    })
  } catch(error) { console.error(error); return json({error:'Erro interno ao consultar o monitoramento.'},500) }
})
