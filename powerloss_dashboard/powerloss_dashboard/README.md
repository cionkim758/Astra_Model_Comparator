# Power Loss Dashboard (Warner vs K&G)

This repo is an interactive webpage + small Python API for:
- Instant power partition (beam / wall / anode / radiation / ionization)
- Quick debugging of energy balance
- **Sobol global sensitivity** using SALib (click button)

It’s based directly on your MATLAB exports:
- `Warner.m`
- `KG_power_model.m`
- `compare_powerloss_models.m`
- `Sensitivity_Warner.m`

## Folder structure
- `frontend/` — Vite + React + TypeScript UI (instant compute in-browser)
- `backend/` — FastAPI + SALib (Sobol endpoint)

---

## 1) Run the backend (Sobol)

From `backend/`:

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

Check:
- http://127.0.0.1:8000/health

## 2) Run the frontend (webpage)

From `frontend/`:

```bash
npm install
npm run dev
```

Open:
- http://127.0.0.1:5173

---

## Notes / assumptions

### Warner model
Implements the same partition used in your `compare_powerloss_models.m` `modelWarner()` function.
- Ionization energy `Vi` is included in beam + wall ion terms.
- `Pion = 0` to avoid double counting.

### K&G models
You can switch between:
- **KG-Approx**: `Pwall = 48.5 * Iiw * Te_w` (your compare script)
- **KG-Exact**: the wall model from `KG_power_model.m` (SEE yield + sheath)

### “Iiw should be half” toggle
In KG-Approx mode there is a slider **K&G: Iiw factor**.
- Set it to **0.5** to test that assumption.

### Sobol bounds
The Sobol button uses the Warner-style bounds from `Sensitivity_Warner.m`.
You can edit them in `frontend/src/App.tsx`.

---

## Next upgrades (easy)
- Add “match MATLAB SPT-100 constants” preset selector
- Import your real datasets (CSV) and overlay measured totals
- Add an “Ionization cost model” tab and show `Pion` explicitly
- Add export button (CSV + PNG)

