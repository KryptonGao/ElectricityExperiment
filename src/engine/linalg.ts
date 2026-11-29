/**
 * Dense linear algebra helpers for the MNA solver.
 * Circuits built in a classroom have at most a few hundred unknowns,
 * so a dense LU factorisation with partial pivoting is both fast and robust.
 */

export class DenseMatrix {
  readonly n: number;
  readonly data: Float64Array;

  constructor(n: number) {
    this.n = n;
    this.data = new Float64Array(n * n);
  }

  get(r: number, c: number): number {
    return this.data[r * this.n + c];
  }

  add(r: number, c: number, v: number): void {
    this.data[r * this.n + c] += v;
  }

  clone(): DenseMatrix {
    const m = new DenseMatrix(this.n);
    m.data.set(this.data);
    return m;
  }
}

export class SingularMatrixError extends Error {
  constructor(public readonly row: number) {
    super(`Matrix is singular at row ${row}`);
  }
}

/**
 * Solves A·x = b in place using Gaussian elimination with partial pivoting.
 * `A` and `b` are consumed (overwritten). Returns x.
 */
export function solveLinearSystem(A: DenseMatrix, b: Float64Array): Float64Array {
  const n = A.n;
  const a = A.data;
  const x = new Float64Array(n);
  if (n === 0) return x;

  // Scale reference for the singularity threshold.
  let maxAbs = 0;
  for (let i = 0; i < a.length; i++) maxAbs = Math.max(maxAbs, Math.abs(a[i]));
  const eps = Math.max(maxAbs, 1) * 1e-18;

  for (let k = 0; k < n; k++) {
    let piv = k;
    let best = Math.abs(a[k * n + k]);
    for (let r = k + 1; r < n; r++) {
      const v = Math.abs(a[r * n + k]);
      if (v > best) {
        best = v;
        piv = r;
      }
    }
    if (best <= eps) throw new SingularMatrixError(k);
    if (piv !== k) {
      for (let c = k; c < n; c++) {
        const t = a[k * n + c];
        a[k * n + c] = a[piv * n + c];
        a[piv * n + c] = t;
      }
      const tb = b[k];
      b[k] = b[piv];
      b[piv] = tb;
    }
    const pivot = a[k * n + k];
    for (let r = k + 1; r < n; r++) {
      const f = a[r * n + k] / pivot;
      if (f === 0) continue;
      a[r * n + k] = 0;
      for (let c = k + 1; c < n; c++) a[r * n + c] -= f * a[k * n + c];
      b[r] -= f * b[k];
    }
  }

  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < n; c++) s -= a[r * n + c] * x[c];
    x[r] = s / a[r * n + r];
  }
  return x;
}
