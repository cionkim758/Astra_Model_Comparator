from __future__ import annotations

from typing import Literal, Dict, Any, List

import numpy as np
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

# SALib is optional at runtime unless /sobol is called
try:
    from SALib.sample import saltelli
    from SALib.analyze import sobol
except Exception:
    saltelli = None
    sobol = None

app = FastAPI(title="Power Loss Dashboard API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------
# Physics / Models
# ---------------------------

E_CHARGE = 1.602176634e-19  # C
K_B = 1.380649e-23          # J/K
M_E = 9.10938356e-31        # kg
G0 = 9.80665                # m/s^2


def propellant_db() -> Dict[str, Dict[str, float]]:
    amu = 1.66053906660e-27
    return {
        "Xenon": {"Mi_kg": 131.293 * amu, "Vi_eV": 12.1298437},
        "Krypton": {"Mi_kg": 83.798 * amu, "Vi_eV": 13.9996},
        "H2O": {"Mi_kg": 18.01528 * amu, "Vi_eV": 12.62},  # placeholder
    }


def warner_partition(op: dict, p: dict, prop: dict) -> dict:
    """Matches compare_powerloss_models.m -> modelWarner.

    Notes:
      - Ionization energy Vi is included in Pbeam and Pwall terms (per Warner code).
      - Pion bucket is set to 0 to avoid double counting.
    """

    Id = op["Id"]
    Pd = op["Pd"]
    Mi = prop["Mi_kg"]
    Vi = prop["Vi_eV"]

    Ib = p["c_beam"] * Id
    Iw = p["a_wall"] * Ib

    # Beam: ions + electrons
    Pip = (0.5 * Mi * (op["vex"] ** 2) + (5.0 / 2.0) * E_CHARGE * p["Ti_p"] + E_CHARGE * Vi) * (Ib / E_CHARGE)
    Pep = ((5.0 / 2.0) * E_CHARGE * p["Te_p"] + E_CHARGE * p["phi_nc"]) * (Ib / E_CHARGE)
    Pbeam = Pip + Pep

    # Walls
    vB = np.sqrt(E_CHARGE * p["Te_w"] / Mi)
    phi_sw = -0.5 * p["Te_w"] * np.log(2 * np.pi * M_E / Mi)

    Piw = (E_CHARGE * Vi + (5.0 / 2.0) * E_CHARGE * p["Ti_w"] + 0.5 * Mi * (vB ** 2) + E_CHARGE * phi_sw) * (Iw / E_CHARGE)
    Pew = 2.0 * p["Te_w"] * Iw
    Pwall = Piw + Pew

    # Anode
    Panode = 2.0 * p["Te_a"] * Id

    # Radiation
    Prad = (p["psi_i"] * E_CHARGE * Vi) * ((Ib + Iw) / E_CHARGE)

    Pion = 0.0

    Ptotal = float(Pbeam + Pwall + Panode + Prad + Pion)
    balanceErr = float(Ptotal - Pd)

    return {
        "Pbeam": float(Pbeam),
        "Pwall": float(Pwall),
        "Panode": float(Panode),
        "Prad": float(Prad),
        "Pion": float(Pion),
        "Ptotal": float(Ptotal),
        "balanceErr": float(balanceErr),
        "meta": {
            "Ib": float(Ib),
            "Iw": float(Iw),
            "phi_sw": float(phi_sw),
            "vB": float(vB),
        },
    }


def kg_partition_exact(op: dict, p: dict, prop: dict) -> dict:
    """Matches KG_power_model.m (detailed K&G wall model).

    Important differences vs the simplified 48.5*Iiw*Te approximation:
      - Uses SEE yield gamma(T) and sheath potential log term.
      - Uses n_e and wall area A.

    Here we compute Pbeam directly as eta_b*eta_v*Id*Vd like the .m file.
    """

    Id = op["Id"]
    Vd = op["Vd"]
    Pd = op["Pd"]

    # Efficiencies
    eta_b = p["kg_eta_b"]
    eta_v = p["kg_eta_v"]

    # Geometry / collection area
    r_i = p["kg_r_i"]
    r_0 = p["kg_r_0"]
    A_i = 2.0 * np.pi * (r_i ** 2)
    A_0 = 2.0 * np.pi * (r_0 ** 2)
    A = A_i + A_0

    # Beam
    Pbeam = eta_b * eta_v * Id * Vd

    # Anode
    Panode = 2.0 * p["Te_a"] * Id

    # Ionization bucket (as in KG_power_model.m)
    u = prop["Vi_eV"]
    Pion = (1.0 + eta_b) * Id * u

    # Wall model
    TeV = p["Te_w"]
    kT_J = TeV * E_CHARGE

    a = p["kg_a"]
    b = p["kg_b"]
    Gamma_2pb = p["kg_Gamma_2pb"]

    gamma_yield = Gamma_2pb * a * (TeV ** b)

    arg_log = (1.0 - gamma_yield) * np.sqrt((2.0 * prop["Mi_kg"]) / (np.pi * M_E))

    if gamma_yield < 1.0 and arg_log > 0.0:
        phi_s = -TeV * np.log(arg_log)
    else:
        phi_s = p["kg_phi_s_fallback"]

    n_e = p["kg_n_e"]
    eps_eV = p["kg_eps_eV"]

    term1 = (kT_J / E_CHARGE) ** (3.0 / 2.0) * np.sqrt(E_CHARGE / (2.0 * np.pi * M_E)) * np.exp(phi_s / TeV)
    term2 = 0.5 * np.sqrt(kT_J / prop["Mi_kg"]) * ((eps_eV - phi_s) * E_CHARGE)

    Pwall = n_e * E_CHARGE * A * (term1 + term2)

    # Radiation bucket: optional in this K&G script (wasn't computed there).
    # To keep parity with your compare script, we include the same Prad expression.
    Ib = eta_b * Id
    Iw = p["a_wall"] * Ib
    Prad = (p["psi_i"] * E_CHARGE * u) * ((Ib + Iw) / E_CHARGE)

    Ptotal = float(Pbeam + Panode + Pion + Pwall + Prad)
    balanceErr = float(Ptotal - Pd)

    return {
        "Pbeam": float(Pbeam),
        "Pwall": float(Pwall),
        "Panode": float(Panode),
        "Prad": float(Prad),
        "Pion": float(Pion),
        "Ptotal": float(Ptotal),
        "balanceErr": float(balanceErr),
        "meta": {
            "gamma_yield": float(gamma_yield),
            "phi_s": float(phi_s),
            "A": float(A),
            "Ib": float(Ib),
            "Iw": float(Iw),
        },
    }


def kg_partition_approx(op: dict, p: dict, prop: dict) -> dict:
    """Matches compare_powerloss_models.m -> modelKG approximation."""

    Id = op["Id"]
    Pd = op["Pd"]

    Ib = p["c_beam"] * Id

    # Ion current to wall estimate; meeting note suggested sometimes half.
    Iiw = p["kg_Iiw_factor"] * p["a_wall"] * Ib

    Pwall = 48.5 * Iiw * p["Te_w"]
    Panode = 2.0 * Id * p["Te_a"]

    Vi = prop["Vi_eV"]
    Iw = p["a_wall"] * Ib
    Prad = (p["psi_i"] * E_CHARGE * Vi) * ((Ib + Iw) / E_CHARGE)

    Pion = 0.0
    Pbeam = Pd - (Pwall + Panode + Prad + Pion)

    Ptotal = float(Pbeam + Pwall + Panode + Prad + Pion)
    balanceErr = float(Ptotal - Pd)

    return {
        "Pbeam": float(Pbeam),
        "Pwall": float(Pwall),
        "Panode": float(Panode),
        "Prad": float(Prad),
        "Pion": float(Pion),
        "Ptotal": float(Ptotal),
        "balanceErr": float(balanceErr),
        "meta": {
            "Ib": float(Ib),
            "Iiw": float(Iiw),
        },
    }


# ---------------------------
# API Schemas
# ---------------------------

ModelName = Literal["Warner", "KG-Approx", "KG-Exact"]


class OperatingPoint(BaseModel):
    Vd: float = Field(300.0, description="Discharge voltage [V]")
    Pd: float = Field(1350.0, description="Discharge power [W]")
    Isp: float = Field(1600.0, description="Specific impulse [s]")


class Params(BaseModel):
    # Shared
    c_beam: float = 0.70
    a_wall: float = 0.30
    phi_nc: float = 15.0
    psi_i: float = 3.0
    Te_p: float = 3.0
    Ti_p: float = 3.0
    Te_w: float = 20.0
    Ti_w: float = 3.0
    Te_a: float = 10.0

    # KG approx
    kg_Iiw_factor: float = 1.0  # set to 0.5 if you want the "half" toggle

    # KG exact knobs (defaults match KG_power_model.m)
    kg_eta_b: float = 0.7
    kg_eta_v: float = 0.95
    kg_r_i: float = 0.1
    kg_r_0: float = 0.07
    kg_a: float = 0.150
    kg_b: float = 0.549
    kg_Gamma_2pb: float = 1.38
    kg_phi_s_fallback: float = 3.0
    kg_n_e: float = 1.6e17
    kg_eps_eV: float = 3.0


class ComputeRequest(BaseModel):
    model: ModelName
    propellant: str
    op: OperatingPoint = OperatingPoint()
    params: Params = Params()


class SobolRequest(BaseModel):
    model: ModelName
    propellant: str
    op: OperatingPoint = OperatingPoint()

    # bounds for sensitivity (Warner-style by default)
    names: List[str]
    bounds: List[List[float]]
    N: int = Field(1024, description="Base sample size (Saltelli). Use powers of 2.")

    # fixed params (values for non-varied params)
    fixed: Params = Params()


@app.get("/health")
def health() -> dict:
    return {"ok": True}


@app.post("/compute")
def compute(req: ComputeRequest) -> dict:
    props = propellant_db()
    if req.propellant not in props:
        return {"error": f"Unknown propellant '{req.propellant}'."}

    op = req.op.model_dump()
    op["Id"] = op["Pd"] / op["Vd"]
    op["vex"] = op["Isp"] * G0

    p = req.params.model_dump()
    prop = props[req.propellant]

    if req.model == "Warner":
        out = warner_partition(op, p, prop)
    elif req.model == "KG-Approx":
        out = kg_partition_approx(op, p, prop)
    else:
        out = kg_partition_exact(op, p, prop)

    return {"op": op, "params": p, "prop": prop, "out": out}


@app.post("/sobol")
def sobol_endpoint(req: SobolRequest) -> dict:
    if saltelli is None or sobol is None:
        return {"error": "SALib is not installed. Install requirements.txt and retry."}

    props = propellant_db()
    if req.propellant not in props:
        return {"error": f"Unknown propellant '{req.propellant}'."}

    op = req.op.model_dump()
    op["Id"] = op["Pd"] / op["Vd"]
    op["vex"] = op["Isp"] * G0

    prop = props[req.propellant]

    names = req.names
    bounds = req.bounds

    problem = {
        "num_vars": len(names),
        "names": names,
        "bounds": bounds,
    }

    X = saltelli.sample(problem, req.N, calc_second_order=False)

    # Evaluate
    Y = np.zeros(X.shape[0])
    fixed = req.fixed.model_dump()

    for i in range(X.shape[0]):
        p = dict(fixed)
        for j, nm in enumerate(names):
            p[nm] = float(X[i, j])

        if req.model == "Warner":
            out = warner_partition(op, p, prop)
        elif req.model == "KG-Approx":
            out = kg_partition_approx(op, p, prop)
        else:
            out = kg_partition_exact(op, p, prop)

        Y[i] = out["Ptotal"]

    Si = sobol.analyze(problem, Y, calc_second_order=False, print_to_console=False)

    return {
        "problem": problem,
        "N": req.N,
        "n_evals": int(Y.shape[0]),
        "S1": {names[i]: float(Si["S1"][i]) for i in range(len(names))},
        "ST": {names[i]: float(Si["ST"][i]) for i in range(len(names))},
    }
