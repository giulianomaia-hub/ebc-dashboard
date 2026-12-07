import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Clock3, LayoutDashboard, LogOut, RefreshCw, Server, ShieldCheck, Wifi, Activity, Gauge as GaugeIcon, ShieldCheck as StatusIcon, Pause, Play, SkipForward, FileText, ArrowLeft, Printer, CalendarDays } from 'lucide-react'
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis, Bar, BarChart, Line, LineChart } from 'recharts'
import { configured, loadMonitoring, loadInfrastructureReport, supabase, type MonitoringData, type RangeKey, type InfrastructureReport } from './lib'

const REFRESH_MS = 60_000
const TAB_ROTATION_MS = 30_000
const bytes = (n: number) => n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(0)} MB` : `${n.toFixed(0)} B`
const pct = (n: number | null) => n == null ? '—' : `${n.toFixed(1)}%`
const localDateValue = (date: Date) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const part = (type: string) => parts.find(p => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}
const dateOnlyNumber = (value: string) => {
  const [year, month, day] = value.split('-').map(Number)
  return Date.UTC(year, month - 1, day)
}
const localDateStartIso = (value: string) => { const [y,m,d]=value.split('-').map(Number); return new Date(y,m-1,d,0,0,0,0).toISOString() }
const localDateEndIso = (value: string) => { const [y,m,d]=value.split('-').map(Number); return new Date(y,m-1,d,23,59,59,999).toISOString() }

function Gauge({ title, value, detail, max = 100 }: { title: string; value: number | null; detail: string; max?: number }) {
  const v = value == null ? 0 : Math.max(0, Math.min(value, max))
  const ratio = v / max
  const color = ratio >= .8 ? '#f2495c' : ratio >= .65 ? '#f2cc0c' : '#73bf69'
  const circumference = 2 * Math.PI * 48
  const arc = Math.PI * 48
  const dash = ratio * arc
  return <div className="gauge-card">
    <div className="gauge-title">{title}</div>
    <svg className="gauge-svg" viewBox="0 0 120 78" role="img" aria-label={`${title}: ${value == null ? 'sem dados' : value.toFixed(1) + '%'}`}>
      <path d="M 12 66 A 48 48 0 0 1 108 66" fill="none" stroke="#292d32" strokeWidth="5" />
      <path d="M 12 66 A 48 48 0 0 1 108 66" fill="none" stroke="#73bf69" strokeWidth="5" pathLength={100} strokeDasharray="65 100" opacity=".95"/>
      <path d="M 12 66 A 48 48 0 0 1 108 66" fill="none" stroke="#f2cc0c" strokeWidth="5" pathLength={100} strokeDasharray="17 100" strokeDashoffset="-65"/>
      <path d="M 12 66 A 48 48 0 0 1 108 66" fill="none" stroke="#f2495c" strokeWidth="5" pathLength={100} strokeDasharray="8 100" strokeDashoffset="-82"/>
      <path d="M 12 66 A 48 48 0 0 1 108 66" fill="none" stroke={color} strokeWidth="5" pathLength={100} strokeDasharray={`${ratio * 100} 100`} />
      <text x="60" y="58" textAnchor="middle" className="gauge-value" fill={value == null ? '#8b949e' : color}>{pct(value)}</text>
    </svg>
    <div className="gauge-detail">{detail}</div>
  </div>
}

function Metric({ title, value, detail }: { title: string; value: string; detail: string }) {
  return <div className="metric-card"><div className="metric-top"><span>{title}</span></div><div className="metric-value">{value}</div><div className="metric-bottom">{detail}</div></div>
}

function Login({ onDemo }: { onDemo: () => void }) {
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    if (!supabase) { setError('O portal ainda não está configurado. Consulte as variáveis do Supabase.'); setBusy(false); return }
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) setError(error.message)
    setBusy(false)
  }
  return <main className="login-shell"><div className="login-card"><img className="login-brand-logo" src="/assets/atlantis-infra-monitor.png" alt="Atlantis - Infra Monitor"/><div className="eyebrow">MONITORAMENTO DE INFRAESTRUTURA</div><h1>Bem-vindo</h1><p className="muted">Entre para consultar os indicadores operacionais.</p><form onSubmit={submit}><label>E-mail<input type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="seu.email@empresa.com"/></label><label>Senha<input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Sua senha"/></label>{error && <div className="error"><AlertCircle size={16}/>{error}</div>}<button className="primary full" disabled={busy}>{busy?'Validando…':'Entrar no portal'}</button></form><div className="secure-note"><ShieldCheck size={15}/> Acesso restrito a usuários autorizados</div>{!configured && <button className="text-button" onClick={onDemo}>Visualizar prévia do portal (sem dados reais)</button>}</div><div className="login-foot">Atlantis - Infra Monitor</div></main>
}

function TracePanel({ traces, sourceAvailable, queryFailed }: { traces: MonitoringData['traces']; sourceAvailable: boolean; queryFailed: boolean }) {
  const rows = (traces?.timeline ?? []).map(p => ({
    label: new Date(p.time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
    averageMs: p.averageMs,
    maxMs: p.maxMs,
  }))
  const metric = (title: string, value: string, unit: string, tone: string) => <div className={`trace-kpi ${tone}`}><span>{title}</span><strong>{value}</strong><small>{unit}</small></div>
  return <div className="panel chart-panel trace-panel">
    <div className="panel-title"><div><strong>Visão geral de traces</strong><span>Jaeger · filtros de Tags do Grafana · período selecionado</span></div><Activity size={18}/></div>
    {!sourceAvailable ? <div className="trace-unavailable">Fonte de dados Jaeger não encontrada no Grafana. Cadastre uma fonte do tipo Jaeger para habilitar estes indicadores.</div> : queryFailed ? <div className="trace-unavailable">A consulta ao Jaeger falhou. Verifique as permissões da conta técnica e os filtros de Tags no Grafana.</div> : <>
      <div className="trace-kpis">
        {metric('Total de traces', traces ? String(traces.total) : '—', `resultados · limite ${traces?.limit ?? 100}`, 'blue')}
        {metric('Latência média', traces?.averageMs == null ? '—' : traces.averageMs.toFixed(2), 'ms', 'green')}
        {metric('Latência máxima', traces?.maxMs == null ? '—' : traces.maxMs.toFixed(2), 'ms', 'green')}
        {metric('Traces com erro', traces ? String(traces.errorCount) : '—', 'error=true', 'red')}
      </div>
      <div className="trace-chart"><ResponsiveContainer width="100%" height="100%"><LineChart data={rows} margin={{ top: 5, right: 8, bottom: 0, left: -14 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#263449" vertical={false}/>
        <XAxis dataKey="label" stroke="#7d8ba1" tickLine={false} axisLine={false} tick={{ fontSize: 9 }}/>
        <YAxis stroke="#7d8ba1" tickLine={false} axisLine={false} tick={{ fontSize: 9 }}/>
        <Tooltip contentStyle={{background:'#171b20',border:'1px solid #343a40',borderRadius:4,color:'#e8eef7',fontSize:10}}/>
        <Legend verticalAlign="bottom" align="center" iconType="plainline" iconSize={6} height={24} wrapperStyle={{fontSize:9,lineHeight:'12px',paddingTop:2}} />
        <Line type="monotone" dataKey="averageMs" name="Latência média (ms)" stroke="#5794f2" dot={false} strokeWidth={2}/>
        <Line type="monotone" dataKey="maxMs" name="Latência máxima (ms)" stroke="#73bf69" dot={false} strokeWidth={2}/>
      </LineChart></ResponsiveContainer></div>
      <div className="trace-note">Cálculo sobre os traces retornados pelo Jaeger (até 100 por consulta). O total é a quantidade de traces distintos encontrados no período.</div>
    </>}
  </div>
}

function InternalServicesPanel({ services, loading, demo }: { services: MonitoringData['internalServices']; loading: boolean; demo: boolean }) {
  const [filter, setFilter] = useState<'all'|'up'|'down'|'unknown'>('all')
  const [search, setSearch] = useState('')
  const up = services.filter(s => s.status === 1).length
  const down = services.filter(s => s.status === 0).length
  const noData = services.filter(s => s.status !== 0 && s.status !== 1).length
  const ordered = [...services].sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'))
  const visible = ordered.filter(item => {
    const state = item.status === 1 ? 'up' : item.status === 0 ? 'down' : 'unknown'
    return (filter === 'all' || state === filter) && item.name.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR'))
  })
  return <>
    <div className="internal-summary compact">
      <div className="internal-summary-card"><span>Monitorados</span><strong>{services.length}</strong></div>
      <div className="internal-summary-card good"><span>No ar</span><strong>{up}</strong></div>
      <div className="internal-summary-card bad"><span>Fora do ar</span><strong>{down}</strong></div>
      <div className="internal-summary-card neutral"><span>Sem dados</span><strong>{noData}</strong></div>
    </div>
    <div className="panel internal-services-panel">
      <div className="panel-title"><div><strong>Disponibilidade dos serviços internos</strong><span>Verificação no ambiente interno · atualização a cada 60 segundos</span></div><ShieldCheck size={18}/></div>
      <div className="internal-toolbar">
        <div className="internal-filter-group" role="group" aria-label="Filtrar serviços">
          {([{key:'all',label:`Todos (${services.length})`},{key:'up',label:`No ar (${up})`},{key:'down',label:`Fora do ar (${down})`},{key:'unknown',label:`Sem dados (${noData})`}] as const).map(option =>
            <button type="button" key={option.key} className={`internal-filter ${filter===option.key?'active':''}`} onClick={()=>setFilter(option.key)}>{option.label}</button>
          )}
        </div>
        <label className="internal-search"><span className="sr-only">Buscar serviço</span><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar serviço..." /></label>
      </div>
      {loading && !services.length ? <div className="internal-empty">Carregando estado dos serviços…</div> : !services.length ? <div className="internal-empty">Nenhum serviço retornado pela consulta Prometheus <code>probe_success</code>.</div> : !visible.length ? <div className="internal-empty">Nenhum serviço corresponde ao filtro selecionado.</div> : <div className="internal-service-list">{visible.map(item=>{
        const state = item.status === 1 ? 'up' : item.status === 0 ? 'down' : 'unknown'
        const label = state === 'up' ? 'NO AR' : state === 'down' ? 'FORA DO AR' : 'SEM DADOS'
        const detail = state === 'up' ? 'Serviço respondendo' : state === 'down' ? 'Falha na verificação interna' : 'Métrica indisponível'
        return <div className={`internal-service-row ${state}`} key={item.name}><span className="internal-row-dot"/><strong>{item.name}</strong><span className="internal-row-detail">{detail}</span><span className="internal-row-state">{label}</span></div>
      })}</div>}
      <div className="internal-note">Teste feito diretamente em cada serviço, dentro do servidor. Se um site público cair, mas o serviço interno continuar verde, o problema pode estar no caminho de acesso (Cloudflare ou proxy), e não na aplicação.{demo ? ' Prévia visual com dados fictícios.' : ''}</div>
    </div>
  </>
}

function Dashboard({ demo = false, onLogout }: { demo?: boolean; onLogout: () => void }) {
  const [data,setData] = useState<MonitoringData|null>(null)
  const [rotationEnabled,setRotationEnabled] = useState(true)
  const [reportMode,setReportMode] = useState(false)
  const [reportStart,setReportStart] = useState(()=>localDateValue(new Date(Date.now()-24*60*60*1000)))
  const [reportEnd,setReportEnd] = useState(()=>localDateValue(new Date()))
  const reportStartInputRef = useRef<HTMLInputElement>(null)
  const reportEndInputRef = useRef<HTMLInputElement>(null)
  const openDatePicker = (input: HTMLInputElement | null) => {
    if (!input) return
    try { if (typeof input.showPicker === 'function') input.showPicker(); else input.focus() }
    catch { input.focus() }
  }
  const [reportData,setReportData] = useState<InfrastructureReport|null>(null), [reportBusy,setReportBusy] = useState(false), [reportError,setReportError] = useState('')
  const [loading,setLoading] = useState(true), [error,setError] = useState(''), [imageFilter,setImageFilter] = useState(''), [service,setService] = useState(''), [range,setRange] = useState<RangeKey>('1h'), [tab,setTab] = useState<'overview'|'performance'|'internal'>('overview'), [lastUpdate,setLastUpdate] = useState<Date|null>(null), [busy,setBusy] = useState(false)
  const demoData: MonitoringData = useMemo(()=>({generatedAt:new Date().toISOString(),refreshSeconds:60,cpu:1.22,memory:26.3,disk:51.8,containers:18,network:Array.from({length:18},(_,i)=>({time:Date.now()-(17-i)*60000,rx:120000+i*17000,tx:80000+Math.sin(i/2)*40000})),cpuByImage:[{name:'api-gateway',value:22},{name:'backend',value:18},{name:'worker',value:12},{name:'frontend',value:7},{name:'redis',value:3}],memoryByImage:[{name:'backend',value:780},{name:'postgres',value:620},{name:'worker',value:410},{name:'api-gateway',value:280},{name:'redis',value:160}],table:[{name:'backend',memory:780*1024**2,cpu:18},{name:'postgres',memory:620*1024**2,cpu:11},{name:'worker',memory:410*1024**2,cpu:12},{name:'api-gateway',memory:280*1024**2,cpu:22}],requestsPerSecond:42.7,errorRate:0.35,requestsByService:Array.from({length:18},(_,i)=>({time:Date.now()-(17-i)*60000,series:[{name:'api-gateway',value:18+i*.4},{name:'backend',value:12+i*.2}]})),errorsByService:[],latencyP95:Array.from({length:18},(_,i)=>({time:Date.now()-(17-i)*60000,series:[{name:'api-gateway',value:85+i*2},{name:'backend',value:120+i*1.5}]})),latencyP99:Array.from({length:18},(_,i)=>({time:Date.now()-(17-i)*60000,series:[{name:'api-gateway',value:180+i*3},{name:'backend',value:260+i*2}]})),traces:{total:25,averageMs:9.23,maxMs:45,errorCount:0,limit:100,timeline:Array.from({length:18},(_,i)=>({time:Date.now()-(17-i)*60000,averageMs:8+i%4,maxMs:20+(i%5)*5}))},traceSourceAvailable:true,traceQueryFailed:false,services:['api-gateway','backend','worker'],internalServices:[{name:'Acessibilidade',status:1},{name:'Orquestrador de interatividade',status:1},{name:'Streaming de vídeo',status:1},{name:'Keycloak',status:1},{name:'Busca',status:1},{name:'Reconhecimento facial',status:1},{name:'WhatsApp (Evolution)',status:1},{name:'Catálogo de vídeos (VOD)',status:1},{name:'Perguntas e comentários',status:1},{name:'Dados abertos',status:1},{name:'Análise de dados',status:1},{name:'Transcrição ao vivo',status:1},{name:'Recomendação',status:1},{name:'Chat',status:1},{name:'Autenticação',status:1},{name:'Dados legislativos',status:1},{name:'Enquetes (votação)',status:1},{name:'Configuração da TV (config-api)',status:1},{name:'Painel do produtor',status:1},{name:'Notificações',status:1},{name:'Enquetes (gestão)',status:1},{name:'Debates',status:1},{name:'App da TV',status:1}]}),[])
  const refresh = useCallback(async()=>{
    setBusy(true); setError('')
    try { const result = demo ? demoData : await loadMonitoring({imageFilter,service,range}); setData(result); setLastUpdate(new Date()) }
    catch(e){setError(e instanceof Error?e.message:'Não foi possível carregar os indicadores.')}
    finally{setBusy(false);setLoading(false)}
  },[demo,demoData,imageFilter,service,range])
  useEffect(()=>{void refresh();const id=window.setInterval(()=>void refresh(),REFRESH_MS);return()=>window.clearInterval(id)},[refresh])
  useEffect(()=>{
    if(!rotationEnabled || reportMode) return
    const id=window.setInterval(()=>setTab(current=>current==='overview'?'performance':current==='performance'?'internal':'overview'),TAB_ROTATION_MS)
    return()=>window.clearInterval(id)
  },[rotationEnabled,tab,reportMode])
  const generateReport = async()=>{
    setReportBusy(true);setReportError('');setReportData(null)
    try {
      if(demo) throw new Error('A geração de relatórios históricos exige dados reais e sessão autenticada; não está disponível na prévia.')
      if(!reportStart || !reportEnd) throw new Error('Selecione as datas inicial e final.')
      const startIso=localDateStartIso(reportStart)
      const endIso=localDateEndIso(reportEnd)
      const startMs=Date.parse(startIso), endMs=Date.parse(endIso)
      if(!Number.isFinite(startMs)||!Number.isFinite(endMs)||endMs<=startMs) throw new Error('A data inicial deve ser anterior ou igual à data final.')
      // A data final pode ser hoje; compare apenas a data civil, não o timestamp de 23:59.
      if(dateOnlyNumber(reportEnd)>dateOnlyNumber(localDateValue(new Date()))) throw new Error('A data final não pode ser futura.')
      if(endMs-startMs>30*24*60*60*1000) throw new Error('O período máximo permitido é de 30 dias.')
      const result=await loadInfrastructureReport(startIso,endIso)
      setReportData(result)
    } catch(e){setReportError(e instanceof Error?e.message:'Não foi possível gerar o relatório.')}
    finally{setReportBusy(false)}
  }
  const reportMetric=(label:string,value:number|null,suffix='')=>({label,value:value==null?'Sem dados':`${value.toFixed(2)}${suffix}`})
  const chart = (series: {time:number;series:{name:string;value:number}[]}[]) => series.map(p=>Object.assign({label:new Date(p.time).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})},...p.series.map(s=>({[s.name]:s.value}))))
  const network = data?.network.map(p=>({...p,label:new Date(p.time).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})})) || []
  const seriesNames = data?.services || []
  const lineChart = (title:string, subtitle:string, rows:{time:number;series:{name:string;value:number}[]}[]) => <div className="panel chart-panel"><div className="panel-title"><div><strong>{title}</strong><span>{subtitle}</span></div><Activity size={18}/></div><div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><LineChart data={chart(rows)}><CartesianGrid strokeDasharray="3 3" stroke="#263449" vertical={false}/><XAxis dataKey="label" stroke="#7d8ba1" tickLine={false} axisLine={false}/><YAxis stroke="#7d8ba1" tickLine={false} axisLine={false}/><Tooltip contentStyle={{background:'#171b20',border:'1px solid #343a40',borderRadius:4,color:'#e8eef7'}}/><Legend verticalAlign="bottom" align="center" iconType="plainline" iconSize={6} height={30} wrapperStyle={{ fontSize: 9, lineHeight: "13px", paddingTop: 4 }} />{(rows[0]?.series||[]).map((s,i)=><Line key={s.name} type="monotone" dataKey={s.name} name={s.name} stroke={['#73bf69','#5794f2','#ff9830','#b877d9','#f2495c'][i%5]} dot={false} strokeWidth={2}/>)}</LineChart></ResponsiveContainer></div></div>
  return <div className="app-shell"><aside className="sidebar"><div className="side-brand"><img className="side-brand-logo" src="/assets/atlantis-infra-monitor.png" alt="Atlantis - Infra Monitor"/></div><div className="nav-label">MONITORAMENTO</div><button className={`nav-item ${tab==='overview'?'active':''}`} onClick={()=>setTab('overview')}><LayoutDashboard size={18}/>Visão geral</button><button className={`nav-item ${tab==='performance'?'active':''}`} onClick={()=>setTab('performance')}><GaugeIcon size={18}/>Desempenho e Confiabilidade</button><button className={`nav-item ${tab==='internal'?'active':''}`} onClick={()=>setTab('internal')}><StatusIcon size={18}/>Serviços Internos</button><div className="sidebar-bottom"><div className="secure-pill"><ShieldCheck size={15}/> Ambiente restrito</div><div className="user-mini"><div className="avatar">E</div><div><strong>Usuário autorizado</strong><span>{demo?'Modo de demonstração':'Sessão autenticada'}</span></div><button title="Sair" onClick={onLogout} className="icon-button"><LogOut size={17}/></button></div></div></aside><main className="main-area"><header className="topbar"><div><div className="breadcrumb">Portal <span>/</span> Monitoramento</div><h1>{tab==='overview'?'Visão geral':tab==='performance'?'Desempenho e Confiabilidade':'Serviços Internos'}</h1></div><div className="top-actions"><button className="rotation-button report-open-button" type="button" onClick={()=>setReportMode(true)}><FileText size={15}/><span>Relatórios</span></button><div className="rotation-indicator" title="Alterna entre as três abas a cada 30 segundos"><span className={rotationEnabled?"rotation-dot active":"rotation-dot"}/><span>Rotação {rotationEnabled?"ativa":"pausada"} · 30s</span></div><button className="rotation-button" type="button" onClick={()=>setRotationEnabled(v=>!v)} title={rotationEnabled?"Pausar rotação automática":"Ativar rotação automática"} aria-label={rotationEnabled?"Pausar rotação automática":"Ativar rotação automática"}>{rotationEnabled?<Pause size={15}/>:<Play size={15}/>}<span>{rotationEnabled?"Pausar":"Rotacionar"}</span></button><button className="rotation-button next-tab-button" type="button" onClick={()=>setTab(current=>current==='overview'?'performance':current==='performance'?'internal':'overview')} title="Próxima aba" aria-label="Próxima aba"><SkipForward size={15}/></button><div className="live-indicator"><span/> Atualização a cada 60s</div><button className="refresh-button" onClick={()=>void refresh()} disabled={busy}><RefreshCw size={16} className={busy?'spin':''}/> Atualizar</button></div></header><section className={`content ${reportMode?'report-content':''}`}>{reportMode ? <>
    <div className="report-toolbar"><button className="rotation-button" onClick={()=>{setReportMode(false);setReportData(null);setReportError('')}}><ArrowLeft size={16}/> Voltar ao dashboard</button><button className="refresh-button" disabled={!reportData} onClick={()=>window.print()}><Printer size={16}/> Imprimir / Salvar PDF</button></div>
    <div className="page-intro"><div><div className="eyebrow">ATLANTIS · INFRA MONITOR</div><h2>Relatório de Infraestrutura</h2><p>Selecione o período para consolidar disponibilidade, capacidade e confiabilidade.</p></div></div>
    <div className="panel report-filter-panel"><div className="report-date-fields"><label>Data inicial<div className="date-picker-control"><input ref={reportStartInputRef} type="date" value={reportStart} max={localDateValue(new Date())} onChange={e=>setReportStart(e.target.value)} aria-label="Data inicial do relatório"/><button type="button" className="date-picker-trigger" onClick={()=>openDatePicker(reportStartInputRef.current)} aria-label="Abrir calendário da data inicial" title="Abrir calendário"><CalendarDays size={18}/></button></div></label><label>Data final<div className="date-picker-control"><input ref={reportEndInputRef} type="date" value={reportEnd} min={reportStart || undefined} max={localDateValue(new Date())} onChange={e=>setReportEnd(e.target.value)} aria-label="Data final do relatório"/><button type="button" className="date-picker-trigger" onClick={()=>openDatePicker(reportEndInputRef.current)} aria-label="Abrir calendário da data final" title="Abrir calendário"><CalendarDays size={18}/></button></div></label><button className="refresh-button" onClick={()=>void generateReport()} disabled={reportBusy}>{reportBusy?'Consultando histórico…':'Gerar relatório'}</button></div><div className="report-hint">Selecione pelo calendário ou digite a data. O período considera o dia inicial a partir de 00:00 e o dia final até 23:59 (horário de Brasília), limitado a 30 dias. A disponibilidade é calculada com as amostras históricas retidas no Prometheus.</div>{reportError&&<div className="error-banner"><AlertCircle size={18}/><span>{reportError}</span></div>}</div>
    {reportData&&<div className="report-document"><div className="report-document-head"><div className="eyebrow">ATLANTIS · INFRA MONITOR</div><h1>Relatório de Acompanhamento da Infraestrutura</h1><p>Período: {new Date(reportData.start).toLocaleString('pt-BR')} até {new Date(reportData.end).toLocaleString('pt-BR')}</p><p>Emitido em {new Date(reportData.generatedAt).toLocaleString('pt-BR')}</p></div>
      <h3>1. Resumo executivo</h3><div className="report-kpis">{[reportMetric('CPU média',reportData.metrics.cpuAverage,'%'),reportMetric('Memória média',reportData.metrics.memoryAverage,'%'),reportMetric('Disco médio',reportData.metrics.diskAverage,'%'),reportMetric('Serviços monitorados',reportData.serviceCount,''),reportMetric('Serviços com indisponibilidade',reportData.servicesWithOutage,'')].map(x=><div className="report-kpi"><span>{x.label}</span><strong>{x.value}</strong></div>)}</div>
      <h3>2. Disponibilidade dos serviços internos</h3><div className="table-scroll"><table><thead><tr><th>Serviço</th><th>Disponibilidade estimada</th><th>Indisponibilidade estimada</th><th>Falha detectada</th></tr></thead><tbody>{reportData.services.map(x=><tr key={x.name}><td>{x.name}</td><td>{x.availability==null?'Sem dados':`${x.availability.toFixed(2)}%`}</td><td>{x.estimatedDowntimeHours==null?'Sem dados':`${x.estimatedDowntimeHours.toFixed(2)} h`}</td><td>{x.availability==null?'Sem dados':x.hadOutage?'Sim':'Não detectada'}</td></tr>)}</tbody></table></div>
      <h3>3. Desempenho e confiabilidade</h3><div className="table-scroll"><table><thead><tr><th>Indicador</th><th>Resultado do período</th></tr></thead><tbody>{[reportMetric('Requisições por segundo · média',reportData.metrics.requestsPerSecondAverage,' req/s'),reportMetric('Erros HTTP 5xx · média',reportData.metrics.http5xxAverage,'%'),reportMetric('Latência p95 · máximo observado',reportData.metrics.latencyP95Maximum,' ms'),reportMetric('Latência p99 · máximo observado',reportData.metrics.latencyP99Maximum,' ms'),reportMetric('Containers · máximo observado',reportData.metrics.containersMaximum,''),reportMetric('Rede recebida · média',reportData.metrics.networkReceiveBytesPerSecond,' B/s'),reportMetric('Rede transmitida · média',reportData.metrics.networkTransmitBytesPerSecond,' B/s')].map(x=><tr><td>{x.label}</td><td>{x.value}</td></tr>)}</tbody></table></div>
      <h3>4. Observações e qualidade dos dados</h3><p>Os indicadores representam agregações das séries históricas disponíveis no Prometheus no período selecionado. “Falha detectada” indica que ao menos uma amostra de probe_success foi igual a zero. Ausência de amostras não deve ser interpretada como disponibilidade.</p>{reportData.queryErrors.length>0&&<div className="error-banner"><AlertCircle size={18}/><div><strong>Consultas com falha</strong>{reportData.queryErrors.map(e=><p>{e.query}: {e.error}</p>)}</div></div>}<p className="report-footnote">Fonte: Grafana / Prometheus. Jaeger não é incluído nesta primeira versão do relatório. A disponibilidade depende da retenção e frequência de coleta do Prometheus.</p>
    </div>}
  </> : <><div className="page-intro"><div><div className="eyebrow">ATLANTIS · INFRA MONITOR</div><h2>{tab==='overview'?'Visão geral':tab==='performance'?'Desempenho e Confiabilidade':'Serviços Internos'}</h2><p>{tab==='overview'?'Acompanhamento de infraestrutura virtual e containers.':tab==='performance'?'Indicadores de tráfego, erros e latência das aplicações.':'Disponibilidade dos serviços verificada diretamente no ambiente interno.'}</p></div><div className="update-info"><Clock3 size={15}/> {lastUpdate?`Atualizado às ${lastUpdate.toLocaleTimeString('pt-BR')}`:'Aguardando dados'}</div></div>{demo&&<div className="demo-banner"><AlertCircle size={17}/> Prévia visual: valores fictícios, sem conexão com o Grafana.</div>}{error&&<div className="error-banner"><AlertCircle size={18}/><div><strong>Não foi possível carregar os indicadores</strong><span>{error}</span></div><button onClick={()=>void refresh()}>Tentar novamente</button></div>}
  {tab==='overview' ? <><div className="section-heading"><div><h3>VM (node-exporter)</h3><span>Recursos computacionais e disponibilidade</span></div><span className="source-tag"><span/> PROMETHEUS</span></div><div className="gauge-grid"><Gauge title="CPU da VM" value={data?.cpu??null} detail="Utilização do processador"/><Gauge title="Memória da VM" value={data?.memory??null} detail="Memória em uso"/><Gauge title="Disco da VM (/)" value={data?.disk??null} detail="Ocupação do filesystem"/><Metric title="Containers rodando" value={data?.containers==null?'—':String(data.containers)} detail="Containers identificados"/></div><div className="section-heading second"><div><h3>Tráfego de rede</h3><span>Recebimento e transmissão da VM</span></div></div><div className="panel chart-panel"><div className="panel-title"><div><strong>Rede da VM</strong><span>Taxa de transferência · bytes/s</span></div><Wifi size={18}/></div><div className="chart-wrap">{loading&&!data?<div className="loading">Carregando métricas…</div>:<ResponsiveContainer width="100%" height="100%"><AreaChart data={network}><defs><linearGradient id="rxFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#35b8a6" stopOpacity={.28}/><stop offset="100%" stopColor="#35b8a6" stopOpacity={0}/></linearGradient></defs><CartesianGrid strokeDasharray="3 3" stroke="#263449" vertical={false}/><XAxis dataKey="label" stroke="#7d8ba1"/><YAxis stroke="#7d8ba1"/><Tooltip/><Area type="monotone" dataKey="rx" name="Recebido" stroke="#35b8a6" fill="url(#rxFill)"/><Area type="monotone" dataKey="tx" name="Enviado" stroke="#7298ef" fillOpacity={.08}/><Legend verticalAlign="bottom" align="center" iconType="plainline" iconSize={6} height={30} wrapperStyle={{ fontSize: 9, lineHeight: "13px", paddingTop: 4 }} /></AreaChart></ResponsiveContainer>}</div></div><div className="section-heading second"><div><h3>Consumo por container</h3><span>Ranking das imagens com maior utilização</span></div><input className="filter-input" value={imageFilter} onChange={e=>setImageFilter(e.target.value)} placeholder="Filtrar imagem…" aria-label="Filtrar imagem"/></div><div className="two-columns"><div className="panel"><div className="panel-title"><div><strong>CPU por imagem</strong><span>Top 10</span></div><Server size={18}/></div><div className="bar-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={(data?.cpuByImage ?? []) as {name:string;value:number}[]} layout="vertical"><CartesianGrid stroke="#263449" horizontal={false}/><XAxis type="number" stroke="#7d8ba1"/><YAxis type="category" dataKey="name" width={105} stroke="#aab6c8"/><Tooltip/><Bar dataKey="value" name="CPU %" fill="#73bf69" radius={[0,3,3,0]}/></BarChart></ResponsiveContainer></div></div><div className="panel"><div className="panel-title"><div><strong>Memória por imagem</strong><span>Top 10 · MB</span></div><Server size={18}/></div><div className="bar-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={data?.memoryByImage ?? []} layout="vertical" margin={{left:8,right:20}}><CartesianGrid stroke="#263449" horizontal={false}/><XAxis type="number" stroke="#7d8ba1"/><YAxis type="category" dataKey="name" width={105} stroke="#aab6c8"/><Tooltip/><Bar dataKey="value" name="Memória MB" fill="#7298ef" radius={[0,3,3,0]}/></BarChart></ResponsiveContainer></div></div></div><div className="panel table-panel"><div className="panel-title"><div><strong>Uso atual por imagem</strong><span>Consumo instantâneo dos containers</span></div><Server size={18}/></div><div className="table-scroll"><table><thead><tr><th>Container / imagem</th><th>Memória utilizada</th><th>CPU</th></tr></thead><tbody>{(data?.table||[]).map((r,i)=><tr key={r.name+i}><td>{r.name}</td><td>{bytes(r.memory)}</td><td>{r.cpu.toFixed(2)}%</td></tr>)}</tbody></table></div></div></> :
  tab==='performance' ? <><div className="performance-controls"><label>Serviço<select value={service} onChange={e=>setService(e.target.value)}><option value="">Todos os serviços</option>{seriesNames.map(s=><option key={s} value={s}>{s}</option>)}</select></label><label>Período<select value={range} onChange={e=>setRange(e.target.value as RangeKey)}><option value="1h">Última 1 hora</option><option value="6h">Últimas 6 horas</option><option value="24h">Últimas 24 horas</option></select></label></div><div className="metrics-grid performance-kpis"><Metric title="Requisições por segundo" value={data?.requestsPerSecond==null?'—':data.requestsPerSecond.toFixed(2)} detail="Total de todas as aplicações"/><Metric title="Erros HTTP 5xx" value={pct(data?.errorRate??null)} detail="Percentual sobre o total de requisições"/></div><div className="two-columns">{lineChart('Requisições/s por serviço','Taxa de requisições por aplicação',data?.requestsByService||[])}<TracePanel traces={data?.traces ?? null} sourceAvailable={Boolean(data?.traceSourceAvailable)} queryFailed={Boolean(data?.traceQueryFailed)}/>{lineChart('Latência p95 por serviço','Percentil 95 · milissegundos',data?.latencyP95||[])}{lineChart('Latência p99 por serviço','Percentil 99 · milissegundos',data?.latencyP99||[])}</div></> : <InternalServicesPanel services={data?.internalServices ?? []} loading={loading} demo={demo}/>}
  <footer className="footer"><span>Atlantis - Infra Monitor</span><span>Fontes: Grafana / Prometheus / Jaeger · Atualização automática: 60 segundos</span></footer></>}</section></main></div>
}

export default function App(){
  const [session,setSession]=useState<boolean|null>(null),[demo,setDemo]=useState(false)
  useEffect(()=>{if(!supabase){setSession(false);return}supabase.auth.getSession().then(({data})=>setSession(Boolean(data.session)));const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,s)=>setSession(Boolean(s)));return()=>subscription.unsubscribe()},[])
  const logout=async()=>{setDemo(false);await supabase?.auth.signOut();setSession(false)}
  if(demo)return <Dashboard demo onLogout={logout}/>
  if(session===null)return <div className="loading-screen">Carregando portal…</div>
  if(!session)return <Login onDemo={()=>setDemo(true)}/>
  return <Dashboard onLogout={logout}/>
}
