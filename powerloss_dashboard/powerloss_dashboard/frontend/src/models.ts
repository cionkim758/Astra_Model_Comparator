export type ModelName = 'Warner' | 'KG-Approx' | 'KG-Exact'
export type PropellantName = 'Xenon' | 'Krypton' | 'H2O'

export type OperatingPoint = {
  Vd: number
  Pd: number
  Isp: number
}

export type Params = {
  // Shared
  c_beam: number
  a_wall: number
  phi_nc: number
  psi_i: number
  Te_p: number
  Ti_p: number
  Te_w: number
  Ti_w: number
  Te_a: number

  // KG approx
  kg_Iiw_factor: number

  // KG exact knobs
  kg_eta_b: number
  kg_eta_v: number
  kg_r_i: number
  kg_r_0: number
  kg_a: number
  kg_b: number
  kg_Gamma_2pb: number
  kg_phi_s_fallback: number
  kg_n_e: number
  kg_eps_eV: number
}

export type ModelOut = {
  Pbeam: number
  Pwall: number
  Panode: number
  Prad: number
  Pion: number
  Ptotal: number
  balanceErr: number
  meta?: Record<string, number>
}

const E = 1.602176634e-19
const KB = 1.380649e-23
const ME = 9.10938356e-31
const G0 = 9.80665

export function defaultOperatingPoint(): OperatingPoint {
  return { Vd: 300, Pd: 1350, Isp: 1600 }
}

export function defaultParams(): Params {
  return {
    c_beam: 0.70,
    a_wall: 0.30,
    phi_nc: 15.0,
    psi_i: 3.0,
    Te_p: 3.0,
    Ti_p: 3.0,
    Te_w: 20.0,
    Ti_w: 3.0,
    Te_a: 10.0,

    kg_Iiw_factor: 1.0,

    kg_eta_b: 0.70,
    kg_eta_v: 0.95,
    kg_r_i: 0.10,
    kg_r_0: 0.07,
    kg_a: 0.150,
    kg_b: 0.549,
    kg_Gamma_2pb: 1.38,
    kg_phi_s_fallback: 3.0,
    kg_n_e: 1.6e17,
    kg_eps_eV: 3.0,
  }
}

export function propellants(): Record<PropellantName, { Mi_kg: number; Vi_eV: number }> {
  const amu = 1.66053906660e-27
  return {
    Xenon: { Mi_kg: 131.293 * amu, Vi_eV: 12.1298437 },
    Krypton: { Mi_kg: 83.798 * amu, Vi_eV: 13.9996 },
    H2O: { Mi_kg: 18.01528 * amu, Vi_eV: 12.62 }, // placeholder
  }
}

function warnerPartition(op: OperatingPoint, p: Params, prop: { Mi_kg: number; Vi_eV: number }): ModelOut {
  const Id = op.Pd / op.Vd
  const vex = op.Isp * G0
  const Mi = prop.Mi_kg
  const Vi = prop.Vi_eV

  const Ib = p.c_beam * Id
  const Iw = p.a_wall * Ib

  // Beam
  const Pip = (0.5 * Mi * vex * vex + (5 / 2) * E * p.Ti_p + E * Vi) * (Ib / E)
  const Pep = ((5 / 2) * E * p.Te_p + E * p.phi_nc) * (Ib / E)
  const Pbeam = Pip + Pep

  // Walls
  const vB = Math.sqrt((E * p.Te_w) / Mi)
  const phi_sw = -0.5 * p.Te_w * Math.log((2 * Math.PI * ME) / Mi)

  const Piw = (E * Vi + (5 / 2) * E * p.Ti_w + 0.5 * Mi * vB * vB + E * phi_sw) * (Iw / E)
  const Pew = 2 * p.Te_w * Iw
  const Pwall = Piw + Pew

  // Anode
  const Panode = 2 * p.Te_a * Id

  // Radiation
  const Prad = (p.psi_i * E * Vi) * ((Ib + Iw) / E)

  const Pion = 0
  const Ptotal = Pbeam + Pwall + Panode + Prad + Pion
  const balanceErr = Ptotal - op.Pd

  return {
    Pbeam,
    Pwall,
    Panode,
    Prad,
    Pion,
    Ptotal,
    balanceErr,
    meta: { Ib, Iw, phi_sw, vB },
  }
}

function kgApproxPartition(op: OperatingPoint, p: Params, prop: { Mi_kg: number; Vi_eV: number }): ModelOut {
  const Id = op.Pd / op.Vd
  const Vi = prop.Vi_eV

  const Ib = p.c_beam * Id
  const Iw = p.a_wall * Ib
  const Iiw = p.kg_Iiw_factor * p.a_wall * Ib

  const Pwall = 48.5 * Iiw * p.Te_w
  const Panode = 2 * Id * p.Te_a
  const Prad = (p.psi_i * E * Vi) * ((Ib + Iw) / E)
  const Pion = 0

  // Close energy balance by defining beam as remainder
  const Pbeam = op.Pd - (Pwall + Panode + Prad + Pion)
  const Ptotal = Pbeam + Pwall + Panode + Prad + Pion
  const balanceErr = Ptotal - op.Pd

  return { Pbeam, Pwall, Panode, Prad, Pion, Ptotal, balanceErr, meta: { Ib, Iw, Iiw } }
}

function kgExactPartition(op: OperatingPoint, p: Params, prop: { Mi_kg: number; Vi_eV: number }): ModelOut {
  const Id = op.Pd / op.Vd
  const Vd = op.Vd
  const u = prop.Vi_eV
  const Mi = prop.Mi_kg

  const eta_b = p.kg_eta_b
  const eta_v = p.kg_eta_v

  // Geometry
  const A_i = 2 * Math.PI * p.kg_r_i ** 2
  const A_0 = 2 * Math.PI * p.kg_r_0 ** 2
  const A = A_i + A_0

  // Beam, anode, ionization (as in KG_power_model.m)
  const Pbeam = eta_b * eta_v * Id * Vd
  const Panode = 2 * p.Te_a * Id
  const Pion = (1 + eta_b) * Id * u

  // Wall power
  const TeV = p.Te_w
  const kT_J = TeV * E

  const gamma_yield = p.kg_Gamma_2pb * p.kg_a * TeV ** p.kg_b
  const arg_log = (1 - gamma_yield) * Math.sqrt((2 * Mi) / (Math.PI * ME))

  let phi_s: number
  if (gamma_yield < 1 && arg_log > 0) phi_s = -TeV * Math.log(arg_log)
  else phi_s = p.kg_phi_s_fallback

  const term1 = (kT_J / E) ** (3 / 2) * Math.sqrt(E / (2 * Math.PI * ME)) * Math.exp(phi_s / TeV)
  const term2 = 0.5 * Math.sqrt(kT_J / Mi) * ((p.kg_eps_eV - phi_s) * E)

  const Pwall = p.kg_n_e * E * A * (term1 + term2)

  // Radiation bucket (kept consistent with your compare script)
  const Ib = eta_b * Id
  const Iw = p.a_wall * Ib
  const Prad = (p.psi_i * E * u) * ((Ib + Iw) / E)

  const Ptotal = Pbeam + Panode + Pion + Pwall + Prad
  const balanceErr = Ptotal - op.Pd

  return {
    Pbeam,
    Pwall,
    Panode,
    Prad,
    Pion,
    Ptotal,
    balanceErr,
    meta: { gamma_yield, phi_s, A, Ib, Iw },
  }
}

export function computeLocal(model: ModelName, propellant: PropellantName, op: OperatingPoint, p: Params): ModelOut {
  const prop = propellants()[propellant]
  if (model === 'Warner') return warnerPartition(op, p, prop)
  if (model === 'KG-Approx') return kgApproxPartition(op, p, prop)
  return kgExactPartition(op, p, prop)
}

export async function computeViaApi(apiBase: string, model: ModelName, propellant: PropellantName, op: OperatingPoint, p: Params): Promise<ModelOut> {
  const res = await fetch(`${apiBase}/compute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, propellant, op, params: p }),
  })
  if (!res.ok) throw new Error(`API error: ${res.status}`)
  const data = await res.json()
  return data.out as ModelOut
}

export type SobolResult = { S1: Record<string, number>; ST: Record<string, number>; N: number; n_evals: number }

export async function sobolViaApi(
  apiBase: string,
  model: ModelName,
  propellant: PropellantName,
  op: OperatingPoint,
  names: string[],
  bounds: [number, number][],
  N: number,
  fixed: Params
): Promise<SobolResult> {
  const res = await fetch(`${apiBase}/sobol`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, propellant, op, names, bounds, N, fixed }),
  })
  if (!res.ok) throw new Error(`API error: ${res.status}`)
  const data = await res.json()
  if (data.error) throw new Error(data.error)
  return { S1: data.S1, ST: data.ST, N: data.N, n_evals: data.n_evals }
}
