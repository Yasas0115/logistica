export const c = {
  bg: '#F2F1EC',
  card: '#FFFFFF',
  ink: '#0F172A',
  sub: '#5B6472',
  line: '#E3E1D9',
  orange: '#F26A1B',
  orangeDark: '#D9570D',
  orangeSoft: '#FDEBDD',
  teal: '#0F766E',
  tealSoft: '#DDF1EA',
  amber: '#B45309',
  amberSoft: '#FDF0D5',
  red: '#B91C1C',
  redSoft: '#FBE4E4',
  blue: '#1D4ED8',
  blueSoft: '#E3ECFD',
} as const;

export type Tone = 'neutral' | 'ok' | 'warn' | 'bad' | 'info' | 'brand';

export const toneColors: Record<Tone, { fg: string; bg: string }> = {
  neutral: { fg: c.sub, bg: '#EAE8E0' },
  ok: { fg: c.teal, bg: c.tealSoft },
  warn: { fg: c.amber, bg: c.amberSoft },
  bad: { fg: c.red, bg: c.redSoft },
  info: { fg: c.blue, bg: c.blueSoft },
  brand: { fg: c.orangeDark, bg: c.orangeSoft },
};
