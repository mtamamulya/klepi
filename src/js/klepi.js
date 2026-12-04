// Klepi: maskot klepon. Semua digambar sebagai SVG inline (tanpa file gambar, hemat memori).
// mood: happy | cheer | sleepy | worried | focus | proud

let gid = 0;

const EYES = {
  happy: `
    <ellipse cx="47" cy="70" rx="4.2" ry="5.2" fill="#1E3D2B"/>
    <ellipse cx="73" cy="70" rx="4.2" ry="5.2" fill="#1E3D2B"/>
    <circle cx="48.6" cy="68" r="1.5" fill="#fff"/>
    <circle cx="74.6" cy="68" r="1.5" fill="#fff"/>
    <path d="M55 79 q5 5 10 0" stroke="#1E3D2B" stroke-width="2.6" fill="none" stroke-linecap="round"/>`,
  cheer: `
    <path d="M42 71 q5 -7 10 0" stroke="#1E3D2B" stroke-width="3" fill="none" stroke-linecap="round"/>
    <path d="M68 71 q5 -7 10 0" stroke="#1E3D2B" stroke-width="3" fill="none" stroke-linecap="round"/>
    <path d="M53 77 q7 10 14 0 z" fill="#8A4B2A" stroke="#1E3D2B" stroke-width="2.2" stroke-linejoin="round"/>
    <path d="M57 81 q3 2.5 6 0" fill="#F28AA5"/>`,
  sleepy: `
    <path d="M42 71 q5 4 10 0" stroke="#1E3D2B" stroke-width="2.6" fill="none" stroke-linecap="round"/>
    <path d="M68 71 q5 4 10 0" stroke="#1E3D2B" stroke-width="2.6" fill="none" stroke-linecap="round"/>
    <ellipse cx="60" cy="81" rx="3" ry="2.4" fill="#1E3D2B"/>
    <g class="kp-z" fill="#5F7A68" font-family="Fredoka, sans-serif" font-weight="600">
      <text x="88" y="40" font-size="12">z</text>
      <text x="97" y="29" font-size="9">z</text>
    </g>`,
  worried: `
    <ellipse cx="47" cy="71" rx="3.8" ry="4.6" fill="#1E3D2B"/>
    <ellipse cx="73" cy="71" rx="3.8" ry="4.6" fill="#1E3D2B"/>
    <path d="M41 62 l9 -3" stroke="#1E3D2B" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M79 62 l-9 -3" stroke="#1E3D2B" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M54 82 q3 -3 6 0 q3 3 6 0" stroke="#1E3D2B" stroke-width="2.4" fill="none" stroke-linecap="round"/>
    <path d="M90 56 q4 7 0 10 q-4 -3 0 -10z" fill="#9FD3F0" stroke="#5FA8CF" stroke-width="1"/>`,
  focus: `
    <ellipse cx="47" cy="71" rx="4" ry="4.6" fill="#1E3D2B"/>
    <ellipse cx="73" cy="71" rx="4" ry="4.6" fill="#1E3D2B"/>
    <path d="M40 61 l10 3" stroke="#1E3D2B" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M80 61 l-10 3" stroke="#1E3D2B" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M55 81 h10" stroke="#1E3D2B" stroke-width="2.6" stroke-linecap="round"/>`,
  proud: `
    <path d="M42 70 q5 -6 10 0" stroke="#1E3D2B" stroke-width="3" fill="none" stroke-linecap="round"/>
    <path d="M68 70 q5 -6 10 0" stroke="#1E3D2B" stroke-width="3" fill="none" stroke-linecap="round"/>
    <path d="M54 78 q6 7 12 0" stroke="#1E3D2B" stroke-width="2.6" fill="none" stroke-linecap="round"/>
    <path d="M95 30 l2.4 5 5.4 .7 -4 3.8 1 5.3 -4.8 -2.6 -4.8 2.6 1 -5.3 -4 -3.8 5.4 -.7z" fill="#F5C543" stroke="#C99A1E" stroke-width="1" stroke-linejoin="round"/>`,
};

export function klepiSVG(mood = 'happy', { size = 120, leaf = true, drip = null, className = '' } = {}) {
  const id = `kp${++gid}`;
  const eyes = EYES[mood] || EYES.happy;
  const showDrip = drip ?? (mood === 'cheer' || mood === 'proud');
  return `
<svg class="klepi ${className} klepi--${mood}" width="${size}" height="${size}" viewBox="0 0 120 120" role="img" aria-label="Klepi">
  <defs>
    <radialGradient id="${id}b" cx="38%" cy="34%" r="72%">
      <stop offset="0" stop-color="#9BDCA6"/>
      <stop offset=".55" stop-color="#4FA86B"/>
      <stop offset="1" stop-color="#2E7546"/>
    </radialGradient>
  </defs>
  ${leaf ? `
  <path d="M8 104 C30 88 90 88 114 100 C92 114 30 116 8 104z" fill="#3E8E52"/>
  <path d="M12 104 C44 98 80 98 110 101" stroke="#2C6B3D" stroke-width="1.6" fill="none" stroke-linecap="round"/>` : ''}
  <ellipse cx="60" cy="103" rx="30" ry="4.5" fill="#1E3D2B" opacity=".18"/>
  <g class="kp-body">
    <circle cx="60" cy="66" r="37" fill="url(#${id}b)"/>
    <path d="M27 56 C29 36 46 27 60 27 C76 27 92 37 93 56
             C88 52 85 57 80 53 C76 50 72 56 67 52 C63 49 59 55 54 51
             C49 48 46 55 41 52 C36 49 33 56 27 56z" fill="#FFFDF7"/>
    <g stroke="#E6DCC4" stroke-width="1.6" stroke-linecap="round">
      <path d="M44 38 l4 2"/><path d="M58 33 l5 -1"/><path d="M71 38 l3 3"/>
      <path d="M52 44 l-3 2"/><path d="M66 45 l4 -1"/><path d="M80 47 l2 2"/><path d="M37 47 l3 -2"/>
    </g>
    <ellipse cx="38" cy="79" rx="6.5" ry="4" fill="#F28AA5" opacity=".75"/>
    <ellipse cx="82" cy="79" rx="6.5" ry="4" fill="#F28AA5" opacity=".75"/>
    ${eyes}
    ${showDrip ? `<path d="M92 72 q3 9 -1 13 q-5 -2 -2 -9 z" fill="#8A4B2A"/><circle cx="90.6" cy="78" r="1" fill="#C98B5E"/>` : ''}
  </g>
</svg>`;
}

// Ikon kecil Klepi tanpa daun, untuk logo dan widget.
export const klepiMini = (mood = 'happy', size = 36) => klepiSVG(mood, { size, leaf: false });
