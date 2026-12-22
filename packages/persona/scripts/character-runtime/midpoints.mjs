// midpointCandidates(uv, corners, mids, k, tol) -> Map(midId -> [[cornerA, cornerB], ...])
// uv: typed array packed x,y per vertex index. For every mid id, takes its k nearest corners
// (KD-tree) and returns every pair whose average lies within tol (absolute, per axis) of the mid.
// Pairs are sorted by increasing mean Euclidean distance of the two corners to the mid (shortest
// candidate edge first), ties broken by midpoint residual. Mids with no match map to [].
// All maths is float64 with no bitwise ops; corner ids are deduplicated, so pairs are unique.
export function midpointCandidates(uv, corners, mids, k, tol) {
  const ids = Array.from(new Set(corners)), n = ids.length;
  const px = new Float64Array(n), py = new Float64Array(n);
  const ord = new Uint32Array(n), axis = new Uint8Array(n);
  for (let i = 0; i < n; i++) { px[i] = uv[2 * ids[i]]; py[i] = uv[2 * ids[i] + 1]; ord[i] = i; }

  // Implicit balanced KD-tree: the node of range [lo,hi) sits at its middle slot of ord.
  const build = (lo, hi) => {
    if (hi - lo < 2) return;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = lo; i < hi; i++) {
      const p = ord[i];
      if (px[p] < x0) x0 = px[p]; if (px[p] > x1) x1 = px[p];
      if (py[p] < y0) y0 = py[p]; if (py[p] > y1) y1 = py[p];
    }
    const m = Math.floor((lo + hi) / 2), ax = y1 - y0 > x1 - x0 ? 1 : 0, c = ax ? py : px;
    axis[m] = ax;
    let l = lo, r = hi - 1;
    while (l < r) { // quickselect the median along the split axis
      const pv = c[ord[Math.floor((l + r) / 2)]];
      let i = l, j = r;
      while (i <= j) {
        while (c[ord[i]] < pv) i++;
        while (c[ord[j]] > pv) j--;
        if (i <= j) { const t = ord[i]; ord[i] = ord[j]; ord[j] = t; i++; j--; }
      }
      if (m <= j) r = j; else if (m >= i) l = i; else break;
    }
    build(lo, m); build(m + 1, hi);
  };
  build(0, n);

  // k-nearest query; results are kept sorted ascending by squared distance in nd/ni.
  const kk = Math.max(0, Math.min(Math.floor(k), n));
  const nd = new Float64Array(kk), ni = new Uint32Array(kk), rd = new Float64Array(kk);
  let cnt = 0, qx = 0, qy = 0, self = -1;
  const search = (lo, hi) => {
    if (lo >= hi) return;
    const m = Math.floor((lo + hi) / 2), p = ord[m];
    const dx = qx - px[p], dy = qy - py[p], d = dx * dx + dy * dy;
    if (ids[p] !== self && (cnt < kk || d < nd[kk - 1])) {
      let j = cnt < kk ? cnt++ : kk - 1;
      while (j > 0 && nd[j - 1] > d) { nd[j] = nd[j - 1]; ni[j] = ni[j - 1]; j--; }
      nd[j] = d; ni[j] = p;
    }
    const delta = axis[m] ? dy : dx;
    if (delta < 0) {
      search(lo, m);
      if (cnt < kk || delta * delta <= nd[kk - 1]) search(m + 1, hi);
    } else {
      search(m + 1, hi);
      if (cnt < kk || delta * delta <= nd[kk - 1]) search(lo, m);
    }
  };

  const out = new Map(), t2 = 2 * tol;
  // If (a+b)/2 is within tol of the mid per axis, then | |a-m| - |b-m| | <= 2*sqrt(2)*tol,
  // so with neighbours sorted by distance only a narrow band of partners needs testing.
  const slack = 2 * Math.SQRT2 * tol * (1 + 1e-9) + 1e-300;
  for (let q = 0; q < mids.length; q++) {
    const mid = mids[q];
    if (out.has(mid)) continue;
    qx = uv[2 * mid]; qy = uv[2 * mid + 1]; self = mid; cnt = 0;
    if (kk > 1) search(0, n);
    for (let i = 0; i < cnt; i++) rd[i] = Math.sqrt(nd[i]);
    const found = [];
    for (let i = 0; i < cnt; i++) {
      const a = ni[i];
      for (let j = i + 1; j < cnt && rd[j] - rd[i] <= slack; j++) {
        const b = ni[j];
        const ex = Math.abs(px[a] + px[b] - 2 * qx), ey = Math.abs(py[a] + py[b] - 2 * qy);
        if (ex <= t2 && ey <= t2) found.push([(rd[i] + rd[j]) / 2, Math.hypot(ex, ey), ids[a], ids[b]]);
      }
    }
    found.sort((u, v) => u[0] - v[0] || u[1] - v[1]);
    out.set(mid, found.map((f) => [f[2], f[3]]));
  }
  return out;
}
