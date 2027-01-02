/** A Fourier transform of `size` points, a power of two, done in place. */
export function makeTransform(size: number) {
  const half = size / 2;
  const cosines = Float64Array.from({ length: half }, (_, i) => Math.cos((2 * Math.PI * i) / size));
  const sines = Float64Array.from({ length: half }, (_, i) => Math.sin((2 * Math.PI * i) / size));
  return (re: Float64Array, im: Float64Array, inverse = false) => {
    for (let i = 1, j = 0; i < size; i++) {
      let bit = half;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        const x = re[i]!;
        const y = im[i]!;
        re[i] = re[j]!;
        im[i] = im[j]!;
        re[j] = x;
        im[j] = y;
      }
    }
    for (let length = 2; length <= size; length <<= 1) {
      const reach = length >> 1;
      const stride = size / length;
      for (let start = 0; start < size; start += length)
        for (let k = 0; k < reach; k++) {
          const c = cosines[k * stride]!;
          const s = inverse ? sines[k * stride]! : -sines[k * stride]!;
          const a = start + k;
          const b = a + reach;
          const x = re[b]! * c - im[b]! * s;
          const y = re[b]! * s + im[b]! * c;
          re[b] = re[a]! - x;
          im[b] = im[a]! - y;
          re[a]! += x;
          im[a]! += y;
        }
    }
    if (inverse)
      for (let i = 0; i < size; i++) {
        re[i]! /= size;
        im[i]! /= size;
      }
  };
}
