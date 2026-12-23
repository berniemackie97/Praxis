/** Calls `draw` once a frame until `duration` has passed; the result stops it early. */
export function animate(duration: number, draw: (elapsed: number) => void): () => void {
  const start = performance.now();
  let id = 0;
  const tick = () => {
    const elapsed = Math.min(duration, performance.now() - start);
    draw(elapsed);
    if (elapsed < duration) id = requestAnimationFrame(tick);
  };
  tick();
  return () => cancelAnimationFrame(id);
}
