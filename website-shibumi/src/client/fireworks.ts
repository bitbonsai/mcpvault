const canvas = document.querySelector<HTMLCanvasElement>('[data-component="new-year"] canvas');
if (canvas) {
  const ctx = canvas.getContext('2d');
  if (ctx) fireworks(canvas, ctx);
}

function fireworks(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const colors = ['#b88aff', '#ffbd69', '#ff82cd', '#83baff'];
  // Seconds after the first launch, distance from the left edge, height, palette.
  const show = [[0, .11, .45, 0], [.35, .9, .4, 1], [.95, .19, .62, 1],
    [1.32, .82, .62, 2], [1.92, .05, .29, 3], [2.26, .95, .38, 0],
    [2.7, .16, .45, 2], [2.87, .84, .32, 3], [3.15, .06, .55, 1], [3.22, .94, .59, 1]] as const;
  const shells = show.map(([delay, x, y, color]) => ({ delay, x, y, color: colors[color]!,
    sparks: Array.from({ length: 125 }, (_, i) => {
      const angle = Math.random() * Math.PI * 2;
      const speed = 16 + Math.random() ** .65 * 74;
      return { dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed,
        life: .64 + Math.random() * .95, size: .45 + Math.random() * 1.15,
        color: i % 5 ? colors[color]! : '#fff3cc' };
    }),
  }));

  function glow(x: number, y: number, radius: number, color: string) {
    const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, color);
    light.addColorStop(1, color + '00');
    ctx.fillStyle = light;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  function draw(time: number) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    for (const shell of shells) {
      const t = time - shell.delay;
      if (t < -.24 || t > 1.6) continue;
      const x = w * shell.x, y = h * shell.y;
      if (t < 0) {
        const top = y - t * h * 3;
        ctx.globalAlpha = 1;
        glow(x, top, 5, '#fff0bd');
        for (let i = 0; i < 16; i++) {
          ctx.globalAlpha = 1 - i / 16;
          ctx.fillStyle = shell.color;
          ctx.fillRect(x + Math.sin(i), top + i * 2, 1.5, 1.5);
        }
        continue;
      }
      ctx.globalAlpha = .5 * Math.exp(-t * 3);
      glow(x, y, 100, shell.color);
      ctx.globalAlpha = Math.exp(-t * 15);
      glow(x, y, 28, '#fff8ef');
      // Trace each spark backwards along its flight, slowing as it falls.
      for (const spark of shell.sparks) {
        if (t > spark.life) continue;
        const opacity = (1 - (t / spark.life) ** 2) * (.8 + .2 * Math.sin(spark.dx + 28 * t));
        ctx.fillStyle = spark.color;
        for (let i = 0; i < 16; i++) {
          const age = t - i * .012;
          if (age < 0) break;
          const distance = 1 - Math.exp(-3.3 * age);
          const px = x + spark.dx * distance;
          const py = y + spark.dy * distance * .78 + 38 * age * age;
          ctx.globalAlpha = opacity * (1 - i / 16) ** 2;
          ctx.fillRect(px, py, spark.size, spark.size);
          if (!i && spark.size > 1.2) {
            ctx.globalAlpha = opacity * .45;
            glow(px, py, 3.5, spark.color);
            ctx.fillStyle = spark.color;
          }
        }
      }
    }
  }

  let frame = 0;
  function play() {
    cancelAnimationFrame(frame);
    const scale = Math.min(devicePixelRatio, 2);
    canvas.width = canvas.clientWidth * scale;
    canvas.height = canvas.clientHeight * scale;
    ctx.scale(scale, scale);
    if (reduced.matches) return draw(.71);
    const start = performance.now();
    function tick(now: number) {
      const elapsed = (now - start) / 1000;
      draw(elapsed - .15);
      if (elapsed < 5) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
  }
  new ResizeObserver(play).observe(canvas);
  reduced.addEventListener('change', play);
  canvas.parentElement!.addEventListener('pointerenter', play);
}
