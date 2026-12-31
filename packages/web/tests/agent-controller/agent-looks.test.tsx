import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tintClass } from '@/components/knowledge/tint';
import {
  apartLooks,
  BODIES,
  BODY_COLORS,
  type Color,
  FACES,
  LOOKS,
  seatLook,
} from '@/components/monitor/agent-face';

// Agent shapes and colors that never repeat (bead mastra-chat-kit-m7r.11).

const linear = (hex: string) =>
  [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
const times = (m: number[][], c: number[]) =>
  m.map((row) => row.reduce((sum, k, i) => sum + k * (c[i] ?? 0), 0));
const clip = (c: number[]) => c.map((v) => Math.min(1, Math.max(0, v)));

/** OKLab (Ottosson), times 100: a distance of 2 is just visible. */
const lab = (rgb: number[]) =>
  times(
    [
      [0.2104542553, 0.793617785, -0.0040720468],
      [1.9779984951, -2.428592205, 0.4505937099],
      [0.0259040371, 0.7827717662, -0.808675766],
    ],
    times(
      [
        [0.4122214708, 0.5363325363, 0.0514459929],
        [0.2119034982, 0.6806995451, 0.1073969566],
        [0.0883024619, 0.2817188376, 0.6299787005],
      ],
      rgb,
    ).map(Math.cbrt),
  ).map((v) => v * 100);

/** Full red and green color blindness (Machado, Oliveira and Fernandes, 2009). */
const BLIND = [
  [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
];
const apart = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - (b[i] ?? 0)));

describe('the twelve colors', () => {
  it.each(['light', 'dark'] as const)('stay apart, also for color-blind eyes, in %s', (theme) => {
    const colors = Object.entries(BODY_COLORS).map(([name, c]) => ({
      name,
      rgb: linear(c[theme]),
    }));
    expect(colors).toHaveLength(12);
    colors.forEach((a, i) => {
      for (const b of colors.slice(i + 1)) {
        const pair = `${a.name} and ${b.name}`;
        expect(apart(lab(a.rgb), lab(b.rgb)), pair).toBeGreaterThan(15);
        for (const m of BLIND) {
          const seen = (c: number[]) => lab(clip(times(m, c)));
          expect(apart(seen(a.rgb), seen(b.rgb)), `${pair}, color-blind`).toBeGreaterThan(6);
        }
      }
    });
  });
});

describe('looks', () => {
  const looks = Array.from({ length: LOOKS }, (_, seat) => seatLook(seat));

  it('gives 144 agents 144 pairs of shape and color', () => {
    expect(new Set(looks.map((l) => `${l.shape} ${l.color}`)).size).toBe(144);
  });

  it('repeats neither shape nor color within a dozen', () => {
    for (let from = 0; from < LOOKS; from += 12) {
      const dozen = looks.slice(from, from + 12);
      expect(new Set(dozen.map((l) => l.shape)).size).toBe(12);
      expect(new Set(dozen.map((l) => l.color)).size).toBe(12);
    }
  });

  it('repeats neither among twelve agents drawn together, whichever they are', () => {
    for (let seed = 0; seed < 200; seed++) {
      const some = Array.from({ length: 12 }, (_, i) => seatLook((seed * 37 + i * i * 13) % LOOKS));
      const apart = apartLooks(some);
      expect(new Set(apart.map((l) => l.shape)).size).toBe(12);
      expect(new Set(apart.map((l) => l.color)).size).toBe(12);
      // The first agent to have a color or shape keeps it.
      some.forEach(({ shape, color }, i) => {
        if (some.findIndex((l) => l.shape === shape) === i) expect(apart[i]?.shape).toBe(shape);
        if (some.findIndex((l) => l.color === color) === i) expect(apart[i]?.color).toBe(color);
      });
    }
  });

  it('has the same colors for the surfaces of the knowledge page', () => {
    for (const [name, { light, dark }] of Object.entries(BODY_COLORS)) {
      expect(tintClass(name as Color)).toBe(`[--tint:${light}] dark:[--tint:${dark}]`);
    }
  });

  it('fits the open eyes inside every shape', () => {
    for (const { shape } of looks.slice(0, 12)) {
      const { path, faceY } = BODIES.get(shape) ?? { path: '', faceY: 0 };
      const body = [...path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [
        Number(m[1]),
        Number(m[2]),
      ]);
      const inside = (x: number, y: number) =>
        body.reduce((odd, [ax = 0, ay = 0], i) => {
          const [bx = 0, by = 0] = body[(i + 1) % body.length] ?? [];
          return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !odd : odd;
        }, false);
      const [scale, drop] = FACES[shape] ?? [1, faceY];
      // Two upright strokes with round ends: x is 32 out, y runs from -20 to 6, 19 wide.
      for (const side of [-32, 32]) {
        for (let turn = 0; turn < 16; turn++) {
          const angle = (turn / 16) * 2 * Math.PI;
          const x = side + 9.5 * Math.cos(angle);
          const y = (Math.sin(angle) < 0 ? -20 : 6) + 9.5 * Math.sin(angle);
          expect(inside(x * scale, y * scale + drop), `${shape} at ${x}, ${y}`).toBe(true);
        }
      }
    }
  });
});

describe('an agent on screen', () => {
  // The saved seats are kept for the page, so each case starts with fresh modules.
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());
  const face = async (agentId: string) => {
    const { AgentFace } = await import('@/components/monitor/agent-face');
    return render(<AgentFace agentId={agentId} />).container;
  };
  const answer = (seats: Record<string, number>) => vi.fn(async () => Response.json({ seats }));

  it("knows the kit's own agents without asking", async () => {
    const fetch = answer({});
    vi.stubGlobal('fetch', fetch);
    expect((await face('chat')).innerHTML).toContain(BODY_COLORS.violet.className);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('takes the saved look of any other agent, asking once for all of them', async () => {
    const fetch = answer({ billing: 6, courier: 7 });
    vi.stubGlobal('fetch', fetch);
    const billing = await face('billing');
    const courier = await face('courier');
    await waitFor(() => {
      expect(billing.innerHTML).toContain(BODY_COLORS[seatLook(6).color].className);
      expect(courier.innerHTML).toContain(BODY_COLORS[seatLook(7).color].className);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps a steady look from the id when the server saves no seats', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    const first = (await face('billing')).innerHTML;
    expect(first).toMatch(/text-\[#/);
    expect((await face('billing')).innerHTML).toBe(first);
  });
});
