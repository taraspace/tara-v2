export function makePressureField() {
  let areaSum = new Float64Array(0);
  let loadSum = new Float64Array(0);

  return function pressureField(surface, triangles, traction, out) {
    const count = out.length;
    if (areaSum.length < count) {
      areaSum = new Float64Array(count);
      loadSum = new Float64Array(count);
    } else {
      areaSum.fill(0, 0, count);
      loadSum.fill(0, 0, count);
    }

    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i];
      const b = triangles[i + 1];
      const c = triangles[i + 2];
      const p = 3 * a;
      const q = 3 * b;
      const r = 3 * c;

      const ux = surface[q] - surface[p];
      const uy = surface[q + 1] - surface[p + 1];
      const uz = surface[q + 2] - surface[p + 2];
      const vx = surface[r] - surface[p];
      const vy = surface[r + 1] - surface[p + 1];
      const vz = surface[r + 2] - surface[p + 2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;

      // Each corner gets one third of the triangle area. The common
      // factor of 1/6 cancels when we divide by the accumulated weight.
      const weight = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (weight === 0) continue;
      const load = weight * ((traction[a] + traction[b] + traction[c]) / 3);
      areaSum[a] += weight;
      areaSum[b] += weight;
      areaSum[c] += weight;
      loadSum[a] += load;
      loadSum[b] += load;
      loadSum[c] += load;
    }

    for (let i = 0; i < count; i++) {
      out[i] = areaSum[i] > 0 ? loadSum[i] / areaSum[i] : 0;
    }
    return out;
  };
}
