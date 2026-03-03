import React, { useMemo, useState } from 'react'
import {
  ModelName,
  PropellantName,
  Params,
  OperatingPoint,
  defaultOperatingPoint,
  defaultParams,
  computeLocal,
  sobolViaApi,
  SobolResult,
} from './models'

const API_DEFAULT = 'http://127.0.0.1:8000'

function num(n: number): string {
  if (!isFinite(n)) return '—'
  if (Math.abs(n) >= 1000) return n.toFixed(1)
  if (Math.abs(n) >= 10) return n.toFixed(2)
  return n.toFixed(3)
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card">
      <div className="cardTitle">{title}</div>
      {children}
    </div>
  )
}

function SliderRow(props: {
  label: string
  value: number
  setValue: (v: number) => void
  min: number
  max: number
  step?: number
  hint?: string
}) {
  const { label, value, setValue, min, max, step = 0.1, hint } = props
  return (
    <div className="row">
      <div className="rowLabel">
        <div className="rowLabelMain">{label}</div>
        {hint ? <div className="rowHint">{hint}</div> : null}
      </div>
      <input
        className="slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => setValue(parseFloat(e.target.value))}
      />
      <input
        className="numInput"
        type="number"
        value={value}
        step={step}
        min={min}
        max={max}
        onChange={(e) => setValue(parseFloat(e.target.value || '0'))}
      />
    </div>
  )
}

function StackedBar({ values }: { values: { label: string; value: number }[] }) {
  const total = values.reduce((s, v) => s + Math.max(0, v.value), 0)
  const W = 520
  const H = 22
  let x = 0

  return (
    <div>
      <svg width={W} height={H} role="img" aria-label="stacked bar">
        {values.map((v, i) => {
          const w = total > 0 ? (Math.max(0, v.value) / total) * W : 0
          const rect = <rect key={i} x={x} y={0} width={w} height={H} rx={6} ry={6} />
          x += w
          return rect
        })}
      </svg>
      <div className="legend">
        {values.map((v, i) => (
          <div className="legendItem" key={i}>
            <span className="dot" />
            <span className="legendLabel">{v.label}</span>
            <span className="legendVal">{num(v.value)} W</span>
          </div>
        ))}
        <div className="legendItem">
          <span className="legendLabel">Total</span>
          <span className="legendVal">{num(total)} W</span>
        </div>
      </div>
      <div className="tiny">(Bar segments use browser default SVG paint order; numbers are authoritative.)</div>
    </div>
  )
}

function SobolBars({ title, data }: { title: string; data: Record<string, number> }) {
  const items = Object.entries(data)
    .filter(([, v]) => isFinite(v))
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))

  const max = Math.max(1e-9, ...items.map(([, v]) => Math.abs(v)))

  return (
    <div>
      <div className="subTitle">{title}</div>
      <div className="sobolGrid">
        {items.map(([k, v]) => (
          <div className="sobolRow" key={k}>
            <div className="sobolName">{k}</div>
            <div className="sobolBarWrap">
              <div className="sobolBar" style={{ width: `${(Math.abs(v) / max) * 100}%` }} />
            </div>
            <div className="sobolVal">{v.toFixed(4)}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function App() {
  const [model, setModel] = useState<ModelName>('Warner')
  const [propellant, setPropellant] = useState<PropellantName>('Xenon')
  const [apiBase, setApiBase] = useState(API_DEFAULT)

  const [op, setOp] = useState<OperatingPoint>(defaultOperatingPoint())
  const [p, setP] = useState<Params>(defaultParams())

  const out = useMemo(() => computeLocal(model, propellant, op, p), [model, propellant, op, p])

  const stacked = [
    { label: 'Beam', value: out.Pbeam },
    { label: 'Wall', value: out.Pwall },
    { label: 'Anode', value: out.Panode },
    { label: 'Rad', value: out.Prad },
    { label: 'Ion', value: out.Pion },
  ]

  // Sobol UI
  const [sobolN, setSobolN] = useState(512)
  const [sobolRes, setSobolRes] = useState<SobolResult | null>(null)
  const [sobolErr, setSobolErr] = useState<string | null>(null)
  const [sobolLoading, setSobolLoading] = useState(false)

  const warnerDefaultNames = ['c_beam', 'Ti_p', 'Te_p', 'phi_nc', 'a_wall', 'Ti_w', 'Te_w', 'Te_a', 'psi_i']
  const warnerDefaultBounds: [number, number][] = [
    [0.1, 0.99],
    [1.0, 5.0],
    [1.0, 5.0],
    [10.0, 20.0],
    [0.1, 0.99],
    [1.0, 5.0],
    [5.0, 27.0],
    [5.0, 27.0],
    [1.0, 5.0],
  ]

  async function runSobol() {
    setSobolErr(null)
    setSobolRes(null)
    setSobolLoading(true)
    try {
      const res = await sobolViaApi(apiBase, model, propellant, op, warnerDefaultNames, warnerDefaultBounds, sobolN, p)
      setSobolRes(res)
    } catch (e: any) {
      setSobolErr(e?.message ?? String(e))
    } finally {
      setSobolLoading(false)
    }
  }

  return (
    <div className="page">
      <header className="header">
        <div>
          <div className="h1">Power Loss Dashboard</div>
          <div className="subtitle">Warner vs Katz & Goebel (K&G) — interactive power partition + Sobol GSA (backend)</div>
        </div>
        <div className="headerRight">
          <div className="pill">Local compute</div>
        </div>
      </header>

      <div className="grid">
        <Section title="Mode">
          <div className="row">
            <div className="rowLabel"><div className="rowLabelMain">Model</div></div>
            <select className="select" value={model} onChange={(e) => setModel(e.target.value as ModelName)}>
              <option value="Warner">Warner</option>
              <option value="KG-Approx">K&G (Approx: 48.5·Iiw·Te)</option>
              <option value="KG-Exact">K&G (Exact wall model)</option>
            </select>
          </div>

          <div className="row">
            <div className="rowLabel"><div className="rowLabelMain">Propellant</div></div>
            <select className="select" value={propellant} onChange={(e) => setPropellant(e.target.value as PropellantName)}>
              <option value="Xenon">Xenon</option>
              <option value="Krypton">Krypton</option>
              <option value="H2O">H2O (placeholder Vi)</option>
            </select>
          </div>

          <div className="row">
            <div className="rowLabel">
              <div className="rowLabelMain">API base</div>
              <div className="rowHint">Only used for Sobol button</div>
            </div>
            <input className="textInput" value={apiBase} onChange={(e) => setApiBase(e.target.value)} />
          </div>
        </Section>

        <Section title="Operating point">
          <SliderRow label="Vd [V]" value={op.Vd} setValue={(Vd) => setOp({ ...op, Vd })} min={50} max={800} step={5} />
          <SliderRow label="Pd [W]" value={op.Pd} setValue={(Pd) => setOp({ ...op, Pd })} min={100} max={10000} step={50} />
          <SliderRow label="Isp [s]" value={op.Isp} setValue={(Isp) => setOp({ ...op, Isp })} min={500} max={3500} step={10} />
          <div className="tiny">Derived: Id = Pd/Vd</div>
        </Section>

        <Section title="Key parameters">
          <SliderRow label="c_beam = Ib/Id" value={p.c_beam} setValue={(c_beam) => setP({ ...p, c_beam })} min={0.05} max={0.99} step={0.01} />
          <SliderRow label="a_wall = Iw/Ib" value={p.a_wall} setValue={(a_wall) => setP({ ...p, a_wall })} min={0.01} max={0.99} step={0.01} />
          <SliderRow label="Te_w [eV]" value={p.Te_w} setValue={(Te_w) => setP({ ...p, Te_w })} min={1} max={60} step={0.5} />
          <SliderRow label="Ti_w [eV]" value={p.Ti_w} setValue={(Ti_w) => setP({ ...p, Ti_w })} min={0.2} max={10} step={0.1} />
          <SliderRow label="Te_a [eV]" value={p.Te_a} setValue={(Te_a) => setP({ ...p, Te_a })} min={0.5} max={40} step={0.5} />
          <SliderRow label="phi_nc [V~eV]" value={p.phi_nc} setValue={(phi_nc) => setP({ ...p, phi_nc })} min={0} max={40} step={0.5} />
          <SliderRow label="psi_i (rad factor)" value={p.psi_i} setValue={(psi_i) => setP({ ...p, psi_i })} min={0} max={10} step={0.1} />

          {model === 'KG-Approx' ? (
            <SliderRow
              label="K&G: Iiw factor"
              hint="Use 0.5 to test 'ion current to wall should be half' note"
              value={p.kg_Iiw_factor}
              setValue={(kg_Iiw_factor) => setP({ ...p, kg_Iiw_factor })}
              min={0}
              max={1.5}
              step={0.05}
            />
          ) : null}

          {model === 'KG-Exact' ? (
            <div className="kgExact">
              <div className="tiny">K&G exact wall model knobs</div>
              <SliderRow label="eta_b" value={p.kg_eta_b} setValue={(kg_eta_b) => setP({ ...p, kg_eta_b })} min={0.1} max={0.99} step={0.01} />
              <SliderRow label="eta_v" value={p.kg_eta_v} setValue={(kg_eta_v) => setP({ ...p, kg_eta_v })} min={0.1} max={1.0} step={0.01} />
              <SliderRow label="n_e [m^-3]" value={p.kg_n_e} setValue={(kg_n_e) => setP({ ...p, kg_n_e })} min={1e15} max={5e18} step={1e15} />
              <SliderRow label="eps_eV" value={p.kg_eps_eV} setValue={(kg_eps_eV) => setP({ ...p, kg_eps_eV })} min={0.5} max={20} step={0.5} />
            </div>
          ) : null}
        </Section>

        <Section title="Power partition (instant)">
          <StackedBar values={stacked} />
          <div className="kv">
            <div className="kvRow"><span>Ptotal</span><span>{num(out.Ptotal)} W</span></div>
            <div className="kvRow"><span>Balance error (Ptotal - Pd)</span><span className={Math.abs(out.balanceErr) > 1e-6 ? 'warn' : ''}>{num(out.balanceErr)} W</span></div>
          </div>
          {out.meta ? (
            <details className="details">
              <summary>Intermediate values</summary>
              <pre className="pre">{JSON.stringify(out.meta, null, 2)}</pre>
            </details>
          ) : null}
        </Section>

        <Section title="Sobol sensitivity (backend)">
          <div className="tiny">Runs SALib Saltelli sampling on Ptotal. Defaults match your Warner bounds (edit in code if you want KG-specific bounds).</div>
          <div className="row">
            <div className="rowLabel"><div className="rowLabelMain">Base N</div><div className="rowHint">Use powers of 2 (512, 1024, ...)</div></div>
            <input className="numInput" type="number" value={sobolN} step={128} min={128} max={8192} onChange={(e) => setSobolN(parseInt(e.target.value || '512', 10))} />
            <button className="btn" onClick={runSobol} disabled={sobolLoading}>Run Sobol</button>
          </div>

          {sobolLoading ? <div className="tiny">Running… (depends on N)</div> : null}
          {sobolErr ? <div className="err">{sobolErr}</div> : null}

          {sobolRes ? (
            <div>
              <div className="tiny">Evaluations: {sobolRes.n_evals.toLocaleString()}</div>
              <SobolBars title="S1 (first-order)" data={sobolRes.S1} />
              <div style={{ height: 14 }} />
              <SobolBars title="ST (total-order)" data={sobolRes.ST} />
            </div>
          ) : null}
        </Section>

        <Section title="Reset">
          <button className="btn" onClick={() => { setOp(defaultOperatingPoint()); setP(defaultParams()); }}>Reset all sliders</button>
          <div className="tiny">Tip: If you want results to match your MATLAB scripts exactly, set the same constants/assumptions (especially for KG exact: n_e, geometry, and gamma(T)).</div>
        </Section>
      </div>

      <footer className="footer">Built for quick model intuition + debugging (energy balance, wall loss sensitivity, and the “Iiw/2” toggle).</footer>
    </div>
  )
}
